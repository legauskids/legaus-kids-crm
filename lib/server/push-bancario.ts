import "server-only";
import crypto from "node:crypto";
import { Prisma, type ContaBancaria } from "@prisma/client";
import { prisma } from "@/lib/db";
import { criarDespesa } from "@/lib/server/despesas";
import { carregarCadastrosDespesa, pedirConfirmacao, type RespostaDespesa } from "@/lib/server/despesa-agente";
import { perguntarPagamentoDaDespesa } from "@/lib/server/conta-pagamento";
import { diaBrasilia, somarDias } from "@/lib/utils/brasilia";
import { dataDaDespesa, ROTULO_CONTA } from "@/lib/utils/despesas";
import { botoesDeParecida, montarDespesaDaMensagem, negociosParecidos, resolverNegocio } from "@/lib/utils/despesa-agente";
import { semVendaComPosVenda } from "@/lib/utils/negocio-pos-venda";
import { botoesDeEntrada, lerPushSicredi, negocioDoAviso, parteDoNegocio, sugestoesDeEntrada, type PushLido } from "@/lib/utils/push-sicredi";
import { lerPushInfinitePay } from "@/lib/utils/push-infinitepay";
import { contaPropriaDoPush, type ContaPropria } from "@/lib/utils/contas-proprias";
import type { PedidoBotao } from "@/lib/utils/agente-canal";

// Push dos apps do Sicredi e da InfinitePay encaminhado pelo MacroDroid do
// celular do Marcos (pedido de 2026-10-07; InfinitePay em 2026-10-08, com a
// etiqueta da conta de origem). Toda pergunta vai pro Telegram dele, nunca
// pro WhatsApp (que a Dani também vê):
// - SAÍDA: vira despesa esperando confirmação (origem PUSH) com os botões
//   de sempre; se já existe uma despesa do mesmo valor perto dessa data
//   (áudio, comprovante ou outro push), pergunta se é a mesma e junta.
// - ENTRADA: pergunta de qual negócio é; a resposta fica no AvisoBancario e
//   a conciliação pré-seleciona esse negócio quando o extrato chegar.
// - Pix entre as contas da própria empresa (Sicredi, InfinitePay Legaus e
//   InfinitePay Idezza — 2026-10-17): só fica registrado como movimentação
//   entre contas (status TRANSFERENCIA), sem despesa e sem pergunta.
// Este arquivo não fala com o Telegram: devolve a mensagem e quem envia é
// a rota (app/api/push/*, via lib/server/push-http.ts).

/**
 * Chave que o MacroDroid manda no header Authorization. Derivada do
 * SESSION_SECRET (sem variável nova), ou PUSH_SICREDI_TOKEN se existir.
 * Só abre esta rota — não dá acesso a mais nada do CRM.
 */
export function tokenPush(): string {
  const proprio = process.env.PUSH_SICREDI_TOKEN?.trim();
  if (proprio) return proprio;
  const segredo = process.env.SESSION_SECRET;
  if (!segredo) throw new Error("SESSION_SECRET não configurado.");
  return crypto.createHmac("sha256", segredo).update("push-sicredi").digest("hex").slice(0, 40);
}

export function tokenPushConfere(header: string | null): boolean {
  const recebido = (header ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!recebido) return false;
  const esperado = Buffer.from(tokenPush());
  const veio = Buffer.from(recebido);
  return veio.length === esperado.length && crypto.timingSafeEqual(veio, esperado);
}

/** Quem recebe as perguntas do push: o administrador com Telegram ligado (hoje, o Marcos). */
export async function destinatarioDosAvisos() {
  return prisma.user.findFirst({
    where: { isAdmin: true, telegramId: { not: null } },
    orderBy: { createdAt: "asc" },
    select: { id: true, nome: true, telegramId: true },
  });
}

function reais(centavos: number): string {
  return (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }).replace(/\s/g, " ");
}

function quando(data: Date): string {
  return data.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).replace(",", "");
}

export type ResultadoPush =
  | { status: "ignorado" | "duplicado" | "sem-destino" }
  | { status: "registrado"; avisoId: string; chatId: string; resposta: RespostaDespesa };

/** Janela em que a mesma notificação sem data/hora (InfinitePay) é tratada como repetida. */
const JANELA_REPETIDO_SEM_HORA_MS = 3 * 60 * 1000;

const LEITURA: Record<ContaBancaria, typeof lerPushSicredi> = { SICREDI: lerPushSicredi, INFINITEPAY: lerPushInfinitePay };

export async function processarPushBancario(input: { conta?: ContaBancaria; titulo: string | null; texto: string }): Promise<ResultadoPush> {
  const conta = input.conta ?? "SICREDI";
  const lido = LEITURA[conta](input.titulo, input.texto);
  if (!lido) {
    console.log(`[push] ${conta} ignorado: não é movimentação.`);
    return { status: "ignorado" };
  }
  const destino = await destinatarioDosAvisos();
  if (!destino?.telegramId) {
    console.warn("[push] nenhum administrador com Telegram ligado — push não registrado.");
    return { status: "sem-destino" };
  }

  // O MacroDroid manda de novo quando a notificação é atualizada. Com
  // data/hora no texto (Sicredi), o texto igual já é o mesmo push. Sem
  // (InfinitePay), dois Pix iguais da mesma pessoa têm o mesmo texto: só é
  // repetido se chegar em até 3 minutos.
  if (!lido.dataHora) {
    const repetido = await prisma.avisoBancario.findFirst({
      where: { conta, texto: input.texto, criadoEm: { gte: new Date(Date.now() - JANELA_REPETIDO_SEM_HORA_MS) } },
      select: { id: true },
    });
    if (repetido) return { status: "duplicado" };
  }
  const hash = crypto
    .createHash("sha256")
    .update(lido.dataHora ? `${input.titulo ?? ""}\n${input.texto}` : `${conta}\n${input.texto}\n${new Date().toISOString()}`)
    .digest("hex");
  const dataHora = lido.dataHora ? new Date(`${lido.dataHora}-03:00`) : new Date();
  const propria = contaPropriaDoPush(lido.contraparte, lido.documento);
  let aviso;
  try {
    aviso = await prisma.avisoBancario.create({
      data: {
        hash,
        conta,
        ...(propria && { status: "TRANSFERENCIA" as const }),
        direcao: lido.direcao,
        valorCentavos: lido.valorCentavos,
        contraparte: lido.contraparte,
        documento: lido.documento,
        banco: lido.banco,
        dataHora,
        titulo: input.titulo,
        texto: input.texto,
      },
    });
  } catch (erro) {
    // O MacroDroid manda de novo quando a notificação é atualizada.
    if (erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === "P2002") return { status: "duplicado" };
    throw erro;
  }

  const identificador = `tg:${destino.telegramId}`;
  const resposta = propria
    ? await avisoDeTransferencia(aviso.id, conta, lido, dataHora, propria)
    : lido.direcao === "SAIDA"
      ? await avisoDeSaida(aviso.id, conta, lido, dataHora, destino.id, identificador)
      : await avisoDeEntrada(aviso.id, conta, lido, dataHora);
  return { status: "registrado", avisoId: aviso.id, chatId: destino.telegramId, resposta };
}

/** As duas pontas da mesma transferência (saída numa conta, entrada na outra) chegam com até isso de diferença. */
const JANELA_OUTRA_PONTA_MS = 30 * 60 * 1000;

async function avisoDeTransferencia(avisoId: string, conta: ContaBancaria, lido: PushLido, dataHora: Date, propria: ContaPropria): Promise<RespostaDespesa> {
  const outraPonta = await prisma.avisoBancario.findFirst({
    where: {
      id: { not: avisoId },
      status: "TRANSFERENCIA",
      direcao: lido.direcao === "SAIDA" ? "ENTRADA" : "SAIDA",
      valorCentavos: lido.valorCentavos,
      dataHora: { gte: new Date(dataHora.getTime() - JANELA_OUTRA_PONTA_MS), lte: new Date(dataHora.getTime() + JANELA_OUTRA_PONTA_MS) },
    },
    select: { conta: true },
  });
  const quem = lido.contraparte ?? propria.nome;
  // "do Sicredi" / "da InfinitePay"
  const artigo = (c: ContaBancaria) => (c === "SICREDI" ? "o" : "a");
  const movimento =
    lido.direcao === "SAIDA"
      ? `saiu d${artigo(conta)} ${ROTULO_CONTA[conta]} para ${quem}`
      : `entrou n${artigo(conta)} ${ROTULO_CONTA[conta]} vindo de ${quem}`;
  return {
    mensagem:
      `🔁 *Movimentação entre contas* · *${reais(lido.valorCentavos)}* ${movimento} (${quando(dataHora)}).\nNão conta como receita nem despesa.` +
      (outraPonta ? `\nÉ a outra ponta da transferência que já chegou pel${artigo(outraPonta.conta)} ${ROTULO_CONTA[outraPonta.conta]}.` : ""),
  };
}

async function avisoDeSaida(
  avisoId: string,
  conta: ContaBancaria,
  lido: PushLido,
  dataHora: Date,
  usuarioId: string,
  identificador: string,
): Promise<RespostaDespesa> {
  const dia = diaBrasilia(dataHora);
  const cadastros = await carregarCadastrosDespesa();
  // Só o nome de quem recebeu entra na dedução da categoria: o resto do
  // texto ("Banco Cooperativo Sicredi", "Pix") puxaria "Tarifas bancárias".
  const montada = montarDespesaDaMensagem({
    texto: lido.contraparte ?? "",
    origem: "PUSH",
    hoje: diaBrasilia(new Date()),
    extracao: { valor: lido.valorCentavos / 100, fornecedor: lido.contraparte ?? "", data: dia, descricao: lido.mensagem },
    ...cadastros,
  });

  // Mesmo gasto já lançado por áudio, comprovante ou outro push: mesmo valor
  // e até 3 dias de diferença. Nome não conta — o Pix traz a razão social, o
  // áudio traz o apelido ("posto do Vaccari") — por isso é uma pergunta.
  const parecida = await prisma.despesa.findFirst({
    where: {
      valorCentavos: lido.valorCentavos,
      data: { gte: dataDaDespesa(somarDias(dia, -3)), lte: dataDaDespesa(somarDias(dia, 3)) },
    },
    orderBy: { criadoEm: "desc" },
    select: { id: true, fornecedor: true, data: true, valorCentavos: true },
  });

  const despesa = await criarDespesa({
    ...montada.dados,
    origem: "PUSH",
    registradaPorId: usuarioId,
    rascunho: true,
    textoOriginal: [lido.contraparte, lido.documento, lido.banco, lido.mensagem].filter(Boolean).join(" · ") || null,
    extracao: {
      push: lido,
      avisoId,
      decisao: { categoriaDeclarada: false, centroDeclarado: false },
      centroDeclarado: false,
    } as unknown as Prisma.InputJsonValue,
    telefoneOrigem: identificador,
  });
  await prisma.avisoBancario.update({ where: { id: avisoId }, data: { despesaId: despesa.id } });

  const meio = lido.meio === "PIX" ? "Pix" : "Pagamento";
  const intro = `🔔 *${ROTULO_CONTA[conta]}* · ${meio} de *${reais(lido.valorCentavos)}* para ${lido.contraparte ?? "?"} (${quando(dataHora)}).`;
  // Com o valor de uma conta a pagar aberta (2026-11-23): pergunta primeiro se
  // é o pagamento dela; "Não é" segue para a confirmação normal da despesa.
  const pagamento = parecida ? null : await perguntarPagamentoDaDespesa(despesa.id, identificador);
  if (pagamento) return { mensagem: `${intro}\n\n${pagamento.mensagem}`, botoes: pagamento.botoes };
  if (parecida) {
    const diaParecida = diaBrasilia(parecida.data).split("-").reverse().slice(0, 2).join("/");
    return {
      mensagem: `${intro}\n\n⚠️ Parece a despesa já lançada: *${reais(parecida.valorCentavos)}* — ${parecida.fornecedor || "sem fornecedor"} (${diaParecida}). É o mesmo gasto?`,
      botoes: botoesDeParecida(despesa.id, parecida.id),
    };
  }
  return pedirConfirmacao(despesa.id, identificador, `${intro} O que foi? Confira:`);
}

/** Negócios que podem receber uma entrada: sem os perdidos (os excluídos o lib/db já tira), venda e pós-venda contados uma vez. */
async function negociosParaEntrada() {
  const negocios = await prisma.negocio.findMany({
    select: { id: true, titulo: true, valorCentavos: true, contato: { select: { nome: true } }, etapa: { select: { tipo: true } } },
    orderBy: { updatedAt: "desc" },
    take: 200,
  });
  return semVendaComPosVenda(
    negocios
      .filter((n) => n.etapa?.tipo !== "PERDIDO")
      .map((n) => ({ id: n.id, titulo: n.titulo, valorCentavos: n.valorCentavos, contatoNome: n.contato?.nome ?? null })),
  );
}

async function avisoDeEntrada(avisoId: string, conta: ContaBancaria, lido: PushLido, dataHora: Date): Promise<RespostaDespesa> {
  // A mensagem do Pix costuma dizer do que é ("2ª parcela playground escola X").
  const pista = [lido.contraparte, lido.mensagem].filter(Boolean).join(" ");
  const sugestoes = sugestoesDeEntrada({ valorCentavos: lido.valorCentavos, pista }, await negociosParaEntrada());
  return {
    mensagem: `💰 *${ROTULO_CONTA[conta]}* · ${lido.meio === "PIX" ? "Pix recebido" : "Recebimento"}: *${reais(lido.valorCentavos)}*${lido.contraparte ? ` de ${lido.contraparte}` : ""} (${quando(dataHora)}).${lido.mensagem ? `\n💬 "${lido.mensagem}"` : ""}\nDe qual negócio é? Se não estiver nos botões, mande o nome do negócio por texto ou áudio. Fica anotado pra conciliação sugerir quando o extrato chegar.`,
    botoes: botoesDeEntrada(avisoId, sugestoes),
  };
}

function anotado(aviso: { valorCentavos: number; contraparte: string | null }, negocio: { titulo: string; valorCentavos: number }): string {
  const parte = parteDoNegocio(aviso.valorCentavos, negocio.valorCentavos);
  const deQuanto = parte && parte < 100 ? ` (${parte}% dos ${reais(negocio.valorCentavos)} do negócio)` : "";
  return `✅ Anotado: *${reais(aviso.valorCentavos)}* de ${aviso.contraparte ?? "?"} é do negócio *${negocio.titulo}*${deQuanto}. Quando o extrato chegar, a conciliação já sugere esse negócio.`;
}

/** Toque nos botões da entrada ("é desse negócio" / "outro negócio" / "não é de negócio"). Só vale na conversa de quem recebe os avisos. */
export async function responderBotaoAviso(pedido: PedidoBotao, identificador: string): Promise<RespostaDespesa | null> {
  if (pedido.tipo !== "aviso-negocio" && pedido.tipo !== "aviso-ignorar" && pedido.tipo !== "aviso-outro") return null;
  const destino = await destinatarioDosAvisos();
  if (!destino?.telegramId || identificador !== `tg:${destino.telegramId}`) return null;
  const aviso = await prisma.avisoBancario.findUnique({ where: { id: pedido.avisoId } });
  if (!aviso) return { mensagem: "Esse aviso não existe mais." };

  if (pedido.tipo === "aviso-ignorar") {
    await prisma.avisoBancario.update({ where: { id: aviso.id }, data: { status: "IGNORADO", negocioId: null } });
    return { mensagem: "Ok, fica sem negócio — na conciliação você classifica como quiser." };
  }
  if (pedido.tipo === "aviso-outro") {
    // Atualizar o aviso é o que faz o nome que vier na próxima mensagem cair
    // nele (vincularEntradaPorTexto pega o pendente mexido por último).
    await prisma.avisoBancario.update({ where: { id: aviso.id }, data: { status: "PENDENTE", negocioId: null } });
    return { mensagem: `De qual negócio é o Pix de *${reais(aviso.valorCentavos)}* de ${aviso.contraparte ?? "?"}? Mande o nome do negócio por texto ou áudio.` };
  }
  const negocio = await prisma.negocio.findUnique({ where: { id: pedido.negocioId }, select: { id: true, titulo: true, valorCentavos: true } });
  if (!negocio) return { mensagem: "Não achei mais esse negócio." };
  await prisma.avisoBancario.update({ where: { id: aviso.id }, data: { status: "RESPONDIDO", negocioId: negocio.id } });
  return { mensagem: anotado(aviso, negocio) };
}

/** Até quantos dias atrás um recebimento avisado pode ser ligado a um negócio pela conversa. */
const DIAS_ENTRADA_PELA_CONVERSA = 15;

/**
 * "Esse Pix é da entrada do negócio X" por texto ou áudio (pedido de
 * 2026-12-01): liga o recebimento avisado a um negócio, igual ao botão. Sem
 * valor, vale o recebimento sem negócio mexido por último (o mais novo, ou o
 * do "Outro negócio" tocado agora); com valor, pode trocar o negócio de um
 * que já foi respondido. Nome que empata entre negócios vira botões.
 */
export async function vincularEntradaPorTexto(input: { negocioId?: string; negocioBusca?: string; valorCentavos?: number }): Promise<RespostaDespesa> {
  const desde = new Date(Date.now() - DIAS_ENTRADA_PELA_CONVERSA * 86_400_000);
  const avisos = await prisma.avisoBancario.findMany({
    where: {
      direcao: "ENTRADA",
      criadoEm: { gte: desde },
      ...(input.valorCentavos ? { valorCentavos: input.valorCentavos, status: { not: "TRANSFERENCIA" } } : { status: "PENDENTE" }),
    },
    orderBy: { atualizadoEm: "desc" },
    take: 10,
  });
  const aviso = avisos.find((a) => a.status === "PENDENTE") ?? avisos[0];
  if (!aviso) {
    return {
      mensagem: input.valorCentavos
        ? `Não achei recebimento de *${reais(input.valorCentavos)}* avisado nos últimos ${DIAS_ENTRADA_PELA_CONVERSA} dias.`
        : `Não tem recebimento esperando negócio nos últimos ${DIAS_ENTRADA_PELA_CONVERSA} dias. Se for um que já foi respondido, me diga o valor.`,
    };
  }

  const negocios = await negociosParaEntrada();
  let negocio = input.negocioId ? (negocios.find((n) => n.id === input.negocioId) ?? null) : null;
  if (!negocio && input.negocioBusca) negocio = resolverNegocio(input.negocioBusca, negocios);
  if (!negocio) {
    const parecidos = input.negocioBusca ? negociosParecidos(input.negocioBusca, negocios, 5) : [];
    const doPix = `o Pix de *${reais(aviso.valorCentavos)}* de ${aviso.contraparte ?? "?"}`;
    if (!parecidos.length) return { mensagem: `Não achei o negócio "${input.negocioBusca ?? ""}" pra ${doPix}. Mande o nome como está no CRM.` };
    const sugestoes = parecidos.map((n) => ({ id: n.id, titulo: n.titulo, parte: parteDoNegocio(aviso.valorCentavos, n.valorCentavos) }));
    return { mensagem: `Qual destes é ${doPix}?`, botoes: botoesDeEntrada(aviso.id, sugestoes) };
  }

  await prisma.avisoBancario.update({ where: { id: aviso.id }, data: { status: "RESPONDIDO", negocioId: negocio.id } });
  const outros = await prisma.avisoBancario.count({ where: { direcao: "ENTRADA", status: "PENDENTE", criadoEm: { gte: desde } } });
  return { mensagem: anotado(aviso, negocio) + (outros ? `\nAinda tem ${outros} recebimento(s) sem negócio.` : "") };
}

/**
 * Pra conciliação: linha de ENTRADA do extrato -> negócio que o Marcos disse
 * no push (mesmo valor, até 2 dias). Só pré-seleciona; conciliar continua
 * esperando o clique.
 */
export async function negociosDosAvisos(linhas: { id: string; dia: string; valorCentavos: number; tipo: "ENTRADA" | "SAIDA" }[]): Promise<Map<string, string>> {
  const entradas = linhas.filter((l) => l.tipo === "ENTRADA");
  const mapa = new Map<string, string>();
  if (!entradas.length) return mapa;
  const dias = entradas.map((l) => l.dia).sort();
  const avisos = await prisma.avisoBancario.findMany({
    where: {
      direcao: "ENTRADA",
      status: "RESPONDIDO",
      negocioId: { not: null },
      valorCentavos: { in: [...new Set(entradas.map((l) => l.valorCentavos))] },
      dataHora: { gte: dataDaDespesa(somarDias(dias[0], -3)), lte: dataDaDespesa(somarDias(dias[dias.length - 1], 3)) },
    },
    select: { negocioId: true, valorCentavos: true, dataHora: true },
  });
  const vm = avisos.map((a) => ({ negocioId: a.negocioId as string, valorCentavos: a.valorCentavos, dia: diaBrasilia(a.dataHora) }));
  for (const l of entradas) {
    const negocioId = negocioDoAviso(l, vm);
    if (negocioId) mapa.set(l.id, negocioId);
  }
  return mapa;
}
