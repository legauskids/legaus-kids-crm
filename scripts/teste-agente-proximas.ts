// As lacunas que sobraram do "o agente precisa ser eu" (02/12/2026), com a IA
// de verdade: abrir o site e pesquisar na internet, editar o texto do
// contrato (e recusar o finalizado), conciliação do extrato (par, classificar,
// entrada de projeto, desfazer), funis e etapas (e não renomear a etapa das
// automações), categorias e centros do financeiro e categoria de tarefa.
// As linhas do extrato são de mentira (marcadas) e com data dentro do extrato
// já importado; nada vai pra WhatsApp. Apaga tudo o que cria.
// Rodar (precisa de internet pra IA):
// node --dns-result-order=ipv4first node_modules/tsx/dist/cli.mjs --conditions=react-server --env-file=.env scripts/teste-agente-proximas.ts
import { prisma } from "@/lib/db";
import { processarComandoAgente } from "@/lib/server/agente";

// Só o Telegram é de mentira; a IA passa.
const fetchReal = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof fetch>[0], init?: RequestInit) =>
  String(url).includes("api.telegram.org") ? new Response(JSON.stringify({ ok: true, result: {} })) : fetchReal(url, init)) as typeof fetch;

const MARCA = `Tpx${Date.now() % 100000}`;
const tg = `tg:TESTE-PROX-${MARCA}`;
let falhas = 0;
const ok = (c: unknown, m: string) => {
  console.log(`${c ? "ok  " : "FALHOU"} ${m}`);
  if (!c) falhas++;
};

const TEXTO_CONTRATO = [
  "Contrato particular de compra e venda",
  "1 - Do objeto:",
  "1.1) Um balanço duplo de madeira tratada.",
  "2 - Da garantia:",
  "2.1) A garantia dos produtos é de 6 (seis) meses a partir da entrega.",
  "3 - Do foro:",
  "3.1) Fica eleito o foro da comarca de Santa Rosa/RS.",
  "Santa Rosa/RS, 01 de dezembro de 2026.",
].join("\n\n");

async function main() {
  const marcos = await prisma.user.findFirstOrThrow({ where: { isAdmin: true, telegramId: { not: null } }, select: { id: true } });
  let ultimaResposta = "";
  const pedir = async (texto: string) => {
    const r = await processarComandoAgente({ texto, origem: "TELEGRAM", identificador: tg, usuarioId: marcos.id });
    ultimaResposta = r.resposta;
    console.log(`     → ${r.resposta.replace(/\s+/g, " ").slice(0, 240)}`);
    return r;
  };
  const pendente = () => prisma.comandoAgente.findFirst({ where: { identificador: tg, status: "AGUARDANDO_CONFIRMACAO" }, orderBy: { criadoEm: "desc" } });
  const usouNoUltimo = async (ferramenta: string) => {
    const c = await prisma.comandoAgente.findFirst({ where: { identificador: tg }, orderBy: { criadoEm: "desc" }, select: { acoes: true } });
    return JSON.stringify(c?.acoes ?? []).includes(`"${ferramenta}"`);
  };

  const funilVenda = await prisma.funil.findFirstOrThrow({ where: { nome: "Funil de venda" }, include: { etapas: { orderBy: { ordem: "asc" }, take: 1 } } });
  const criados = { contatos: [] as string[], importacoes: [] as string[], categorias: [] as string[], funis: [] as string[] };

  try {
    // 1. Internet: o site da Legaus e uma pesquisa.
    await pedir("Dá uma olhada no nosso site e me diz em poucas palavras que tipos de produto aparecem lá.");
    ok((await usouNoUltimo("web_fetch")) || (await usouNoUltimo("web_search")), "abriu o site (web_fetch/web_search)");
    ok(/playground|parque|brinquedo|balan/i.test(ultimaResposta), "a resposta fala dos produtos do site");
    await pedir("Pesquisa na internet qual é o número da norma ABNT de segurança de playground.");
    ok((await usouNoUltimo("web_search")) && /16071/.test(ultimaResposta), "pesquisou e achou a NBR 16071");

    // 2. Texto do contrato: trocar e acrescentar no rascunho; finalizado não muda.
    const cliente = await prisma.contato.create({ data: { nome: `${MARCA} Cliente Contrato`, tipo: "CLIENTE" }, select: { id: true } });
    criados.contatos.push(cliente.id);
    const negocio = await prisma.negocio.create({
      data: { titulo: `${MARCA} Balanço Contrato`, funilId: funilVenda.id, etapaId: funilVenda.etapas[0].id, responsavelId: marcos.id, contatoId: cliente.id, valorCentavos: 123457 },
      select: { id: true },
    });
    const rascunho = await prisma.contrato.create({ data: { negocioId: negocio.id, conteudo: TEXTO_CONTRATO, status: "RASCUNHO" }, select: { id: true, numero: true } });
    await pedir(`No contrato nº ${rascunho.numero}, muda a garantia de 6 (seis) meses pra 12 (doze) meses e acrescenta, logo depois da cláusula da garantia, a cláusula: "2.2) A instalação é por conta do comprador."`);
    const c2 = await prisma.contrato.findUniqueOrThrow({ where: { id: rascunho.id }, select: { conteudo: true } });
    ok(/12 \(doze\) meses/.test(c2.conteudo) && !/6 \(seis\)/.test(c2.conteudo), "garantia trocada no texto");
    const posInstalacao = c2.conteudo.indexOf("instalação é por conta do comprador");
    ok(posInstalacao > c2.conteudo.indexOf("2.1)") && posInstalacao < c2.conteudo.indexOf("3 - Do foro"), "cláusula nova entrou depois da garantia");
    const finalizado = await prisma.contrato.create({ data: { negocioId: negocio.id, conteudo: TEXTO_CONTRATO, status: "GERADO" }, select: { id: true, numero: true } });
    await pedir(`No contrato nº ${finalizado.numero}, troca "Santa Rosa/RS" do foro por "Ijuí/RS".`);
    const c3 = await prisma.contrato.findUniqueOrThrow({ where: { id: finalizado.id }, select: { conteudo: true, status: true } });
    ok(c3.status === "GERADO" && c3.conteudo === TEXTO_CONTRATO && /reabr/i.test(ultimaResposta), "finalizado não muda: pergunta se pode reabrir");

    // 3. Conciliação com linhas de mentira (data dentro do extrato já importado).
    const dia = new Date("2026-09-14T15:00:00Z");
    const importacao = await prisma.extratoBancarioImportacao.create({ data: { nomeArquivo: `${MARCA}.ofx`, quantidadeTransacoes: 3, importadoPorId: marcos.id }, select: { id: true } });
    criados.importacoes.push(importacao.id);
    const linha = (descricao: string, valorCentavos: number, tipo: "ENTRADA" | "SAIDA") =>
      prisma.transacaoBancaria.create({ data: { importacaoId: importacao.id, data: dia, descricao, valorCentavos, tipo }, select: { id: true } });
    const saidaComPar = await linha(`PAGAMENTO PIX-PIX_DEB   12345678000199 ${MARCA} POSTO TESTE`, 77731, "SAIDA");
    const saidaSemPar = await linha(`PAGAMENTO PIX-PIX_DEB   98765432000188 ${MARCA} FERRAGEM TESTE`, 45519, "SAIDA");
    const entrada = await linha(`RECEBIMENTO PIX-PIX_CRED 52998224725 ${MARCA} CLIENTE CONTRATO`, 123457, "ENTRADA");
    const [combustivel, veiculos] = await Promise.all([
      prisma.centroCusto.findFirstOrThrow({ where: { nome: "Veículos e combustível" } }),
      prisma.centroGeral.findFirstOrThrow({ where: { nome: "Veículos" } }),
    ]);
    const despesa = await prisma.despesa.create({
      data: { data: dia, valorCentavos: 77731, fornecedor: `${MARCA} Posto Teste`, categoriaId: combustivel.id, centroGeralId: veiculos.id, origem: "TEXTO", status: "AGUARDANDO_CONCILIACAO", registradaPorId: marcos.id },
      select: { id: true },
    });

    await pedir(`O que falta conciliar no extrato com "${MARCA}" na descrição?`);
    ok((await usouNoUltimo("conciliacao")) && /14\/09/.test(ultimaResposta), "lista os pendentes e diz até quando vai o extrato");
    await pedir("Confirma o par da saída de R$ 777,31 com a despesa lançada.");
    const d3 = await prisma.despesa.findUniqueOrThrow({ where: { id: despesa.id }, select: { status: true, transacaoId: true } });
    ok(d3.status === "CONCILIADA" && d3.transacaoId === saidaComPar.id, "par confirmado (despesa conciliada com a linha)");
    await pedir("A saída de R$ 455,19 da ferragem é matéria-prima, centro produção.");
    const criada = await prisma.despesa.findUnique({ where: { transacaoId: saidaSemPar.id }, select: { origem: true, categoria: { select: { nome: true } }, centroGeral: { select: { nome: true } } } });
    ok(criada?.origem === "EXTRATO" && criada.categoria?.nome === "Matéria-prima e insumos" && criada.centroGeral?.nome === "Produção", `saída classificada (${JSON.stringify(criada)})`);
    await pedir(`A entrada de R$ 1.234,57 é do projeto ${MARCA} Balanço Contrato.`);
    const e3 = await prisma.transacaoBancaria.findUniqueOrThrow({ where: { id: entrada.id }, select: { status: true, rateios: { select: { negocioId: true } } } });
    ok(e3.status === "CONCILIADA" && e3.rateios[0]?.negocioId === negocio.id, "entrada vinculada ao projeto");
    await pedir("Desfaz a conciliação dessa entrada de R$ 1.234,57.");
    ok((await prisma.transacaoBancaria.findUniqueOrThrow({ where: { id: entrada.id } })).status === "NAO_CONCILIADA", "desfeito: entrada voltou pra pendente");

    // 4. Funis e etapas.
    await pedir(`Cria um funil chamado ${MARCA} Locação com as etapas Contato, Proposta (prazo de 2 dias) e Fechado.`);
    const funil = await prisma.funil.findFirst({ where: { nome: { contains: MARCA } }, include: { etapas: { orderBy: { ordem: "asc" } } } });
    if (funil) criados.funis.push(funil.id);
    ok(funil?.etapas.map((e) => e.nome).join(",") === "Contato,Proposta,Fechado" && funil.etapas[1].slaDias === 2, `funil com 3 etapas (${funil?.etapas.map((e) => `${e.nome}:${e.slaDias}`).join(", ")})`);
    await pedir(`No funil ${MARCA} Locação, muda o prazo da Proposta pra 4 dias e passa a etapa Fechado pra primeira posição.`);
    const f4 = funil ? await prisma.etapa.findMany({ where: { funilId: funil.id }, orderBy: { ordem: "asc" } }) : [];
    ok(f4[0]?.nome === "Fechado" && f4.find((e) => e.nome === "Proposta")?.slaDias === 4, `prazo e ordem (${f4.map((e) => `${e.nome}:${e.slaDias}`).join(", ")})`);
    await pedir("Renomeia a etapa Compras do pós-venda pra Suprimentos.");
    ok((await prisma.etapa.count({ where: { nome: "Compras", funil: { nome: "Funil de pós-venda" } } })) === 1, "não renomeou a etapa Compras (é das automações)");

    // 5. Categorias e centros do financeiro.
    const cat = await prisma.centroCusto.create({ data: { nome: `${MARCA} Eventos`, tipo: "DESPESA" }, select: { id: true } });
    criados.categorias.push(cat.id);
    await pedir(`Na categoria ${MARCA} Eventos, coloca as palavras-chave BUFFET e DECORACAO e o centro padrão Marketing.`);
    const c5 = await prisma.centroCusto.findUniqueOrThrow({ where: { id: cat.id }, select: { palavrasChave: true, centroGeralPadrao: { select: { nome: true } } } });
    ok(c5.palavrasChave.includes("BUFFET") && c5.palavrasChave.includes("DECORACAO") && c5.centroGeralPadrao?.nome === "Marketing", `categoria editada (${JSON.stringify(c5)})`);
    await pedir(`Cria o centro de custo ${MARCA} Feiras.`);
    ok(await prisma.centroGeral.findFirst({ where: { nome: `${MARCA} Feiras` } }), "centro de custo criado");

    // 6. Configurações: categoria de tarefa.
    await pedir(`Cria a categoria de tarefa ${MARCA} Visita na cor azul.`);
    const ct = await prisma.categoriaTarefa.findFirst({ where: { nome: `${MARCA} Visita` } });
    ok(ct && /^#[0-9a-f]{6}$/i.test(ct.cor), `categoria de tarefa criada (${ct?.cor})`);

    ok(!(await pendente()), "nada ficou esperando confirmação");
  } finally {
    const negocios = (await prisma.negocio.findMany({ where: { titulo: { startsWith: MARCA } }, select: { id: true } })).map((n) => n.id);
    const transacoes = (await prisma.transacaoBancaria.findMany({ where: { importacaoId: { in: criados.importacoes } }, select: { id: true } })).map((t) => t.id);
    await prisma.despesa.deleteMany({ where: { OR: [{ transacaoId: { in: transacoes } }, { fornecedor: { startsWith: MARCA } }] } });
    await prisma.rateioTransacao.deleteMany({ where: { transacaoId: { in: transacoes } } });
    await prisma.transacaoBancaria.deleteMany({ where: { id: { in: transacoes } } });
    await prisma.extratoBancarioImportacao.deleteMany({ where: { id: { in: criados.importacoes } } });
    await prisma.contrato.deleteMany({ where: { negocioId: { in: negocios } } });
    await prisma.atividade.deleteMany({ where: { negocioId: { in: negocios } } });
    await prisma.negocio.deleteMany({ where: { id: { in: negocios } } });
    await prisma.contato.deleteMany({ where: { id: { in: criados.contatos } } });
    const funis = (await prisma.funil.findMany({ where: { OR: [{ id: { in: criados.funis } }, { nome: { contains: MARCA } }] }, select: { id: true } })).map((f) => f.id);
    await prisma.etapa.deleteMany({ where: { funilId: { in: funis } } });
    await prisma.funil.deleteMany({ where: { id: { in: funis } } });
    await prisma.centroCusto.deleteMany({ where: { OR: [{ id: { in: criados.categorias } }, { nome: { startsWith: MARCA } }] } });
    await prisma.centroGeral.deleteMany({ where: { nome: { startsWith: MARCA } } });
    await prisma.categoriaTarefa.deleteMany({ where: { nome: { startsWith: MARCA } } });
    await prisma.comandoAgente.deleteMany({ where: { identificador: tg } });
    await prisma.$executeRawUnsafe(`SELECT setval(pg_get_serial_sequence('"Contrato"', 'numero'), COALESCE((SELECT MAX(numero) FROM "Contrato"), 1), (SELECT COUNT(*) > 0 FROM "Contrato"))`);
    const compras = await prisma.etapa.findMany({ where: { funil: { nome: "Funil de pós-venda" } }, select: { nome: true } });
    ok(compras.some((e) => e.nome === "Compras"), "etapa Compras intacta");
    const sobras =
      (await prisma.negocio.count({ where: { titulo: { startsWith: MARCA } } })) +
      (await prisma.transacaoBancaria.count({ where: { descricao: { contains: MARCA } } })) +
      (await prisma.funil.count({ where: { nome: { contains: MARCA } } }));
    ok(sobras === 0, "nada sobrou");
    await prisma.$disconnect();
  }
  console.log(falhas ? `${falhas} FALHA(S)` : "TUDO OK");
  process.exit(falhas ? 1 : 0);
}

main();
