// O agente fazendo o que o Marcos faz na tela (pedido de 01/12/2026: "o
// agente precisa ser eu na frente do computador"), com a IA de verdade:
// checklist e aprovação de tarefa, Ganho com contrato (pergunta o que falta),
// corrigir e finalizar o contrato, pagamento identificado e concluir no
// pós-venda, resultado do financeiro, preço em massa e excluir produto,
// agendar e cancelar post (2027, nunca "agora"), nota interna, cancelar
// mensagem agendada, item de pauta e a apresentação do orçamento no chat.
// Nada vai pra WhatsApp de cliente nem pro Instagram; apaga tudo o que cria.
// Rodar (precisa de internet pra IA):
// node --dns-result-order=ipv4first node_modules/tsx/dist/cli.mjs --conditions=react-server --env-file=.env scripts/teste-agente-tela.ts
import { prisma } from "@/lib/db";
import { processarComandoAgente } from "@/lib/server/agente";
import { salvarOrcamento } from "@/lib/server/orcamentos";
import { encontrarOuCriarConversaPorTelefone } from "@/lib/server/conversas";
import { criarReuniao } from "@/lib/server/reunioes";

// Só o Telegram é de mentira; a IA passa.
const fetchReal = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof fetch>[0], init?: RequestInit) =>
  String(url).includes("api.telegram.org") ? new Response(JSON.stringify({ ok: true, result: {} })) : fetchReal(url, init)) as typeof fetch;

const MARCA = `Tte${Date.now() % 100000}`;
const tg = `tg:TESTE-TELA-${MARCA}`;
const TELEFONE_FALSO = `5599990${String(Date.now() % 100000).padStart(5, "0")}`;
let falhas = 0;
const ok = (c: unknown, m: string) => {
  console.log(`${c ? "ok  " : "FALHOU"} ${m}`);
  if (!c) falhas++;
};

async function main() {
  const marcos = await prisma.user.findFirstOrThrow({ where: { isAdmin: true, telegramId: { not: null } }, select: { id: true } });
  const inicio = new Date();
  let ultimaResposta = "";
  const pedir = async (texto: string) => {
    const r = await processarComandoAgente({ texto, origem: "TELEGRAM", identificador: tg, usuarioId: marcos.id });
    ultimaResposta = r.resposta;
    console.log(`     → ${r.resposta.replace(/\s+/g, " ").slice(0, 220)}`);
    return r;
  };
  const pendente = () => prisma.comandoAgente.findFirst({ where: { identificador: tg, status: "AGUARDANDO_CONFIRMACAO" }, orderBy: { criadoEm: "desc" } });
  const usou = async (ferramenta: string) =>
    (await prisma.comandoAgente.findMany({ where: { identificador: tg }, select: { acoes: true } })).some((c) => JSON.stringify(c.acoes ?? []).includes(`"${ferramenta}"`));

  const funil = await prisma.funil.findFirstOrThrow({ where: { nome: "Funil de venda" }, include: { etapas: { orderBy: { ordem: "asc" }, take: 1 } } });
  const criados = { contatos: [] as string[], produtos: [] as string[], tarefas: [] as string[], reunioes: [] as string[], postagens: [] as string[], conversas: [] as string[] };

  try {
    // 1. Checklist de tarefa: adicionar e marcar.
    const t1 = await prisma.tarefa.create({ data: { titulo: `${MARCA} Preparar obra`, prazo: new Date(), responsavelId: marcos.id, solicitanteId: marcos.id }, select: { id: true } });
    criados.tarefas.push(t1.id);
    await pedir(`Na tarefa "${MARCA} Preparar obra", coloca no checklist: comprar cola, separar ferramentas e ligar pro cliente.`);
    await pedir(`Marca "comprar cola" como feito na tarefa ${MARCA} Preparar obra.`);
    const itens = await prisma.itemChecklistTarefa.findMany({ where: { tarefaId: t1.id }, orderBy: { ordem: "asc" } });
    ok(itens.length === 3 && itens.filter((i) => i.concluido).length === 1 && /cola/i.test(itens.find((i) => i.concluido)?.texto ?? ""), `checklist da tarefa: ${itens.map((i) => `${i.concluido ? "✓" : "·"}${i.texto}`).join(" | ")}`);

    // 2. Aprovar tarefa.
    const t2 = await prisma.tarefa.create({ data: { titulo: `${MARCA} Revisar arte`, prazo: new Date(), responsavelId: marcos.id, solicitanteId: marcos.id, status: "APROVACAO" }, select: { id: true } });
    criados.tarefas.push(t2.id);
    await pedir(`Aprova a tarefa ${MARCA} Revisar arte.`);
    ok((await prisma.tarefa.findUniqueOrThrow({ where: { id: t2.id } })).status === "CONCLUIDA", "tarefa aprovada (concluída)");

    // 3. Ganho com contrato: falta CPF e pagamento → pergunta; depois confirma.
    const joana = await prisma.contato.create({
      data: { nome: `${MARCA} Joana Teste`, tipo: "CLIENTE", endereco: "Rua das Flores, 100", cidade: "Panambi", uf: "RS", telefone: TELEFONE_FALSO },
      select: { id: true },
    });
    criados.contatos.push(joana.id);
    const venda = await prisma.negocio.create({
      data: { titulo: `${MARCA} Balanço Joana`, funilId: funil.id, etapaId: funil.etapas[0].id, responsavelId: marcos.id, contatoId: joana.id, valorCentavos: 500000, produto: "Balanço duplo de madeira" },
      select: { id: true },
    });
    await pedir(`Fechamos o negócio ${MARCA} Balanço Joana, marca como ganho.`);
    const semMudar = await prisma.negocio.findUniqueOrThrow({ where: { id: venda.id }, select: { etapa: { select: { tipo: true } } } });
    ok(semMudar.etapa.tipo !== "GANHO" && /cpf/i.test(ultimaResposta) && /pagamento/i.test(ultimaResposta), "Ganho sem CPF e pagamento: pergunta os dois e não marca");
    await pedir("CPF 529.982.247-25, pagamento 50% de entrada no PIX e 50% na entrega.");
    const p3 = await pendente();
    ok(p3?.ferramentaPendente === "ganhar_negocio", `Ganho pede confirmação (${p3?.descricaoPendente?.slice(0, 160)})`);
    await pedir("sim");
    const ganho = await prisma.negocio.findUniqueOrThrow({ where: { id: venda.id }, select: { etapa: { select: { tipo: true } } } });
    const posVenda = await prisma.negocio.findFirst({ where: { titulo: { startsWith: `${MARCA} Balanço Joana` }, id: { not: venda.id } }, select: { id: true } });
    const contrato = posVenda ? await prisma.contrato.findFirst({ where: { negocioId: posVenda.id }, select: { id: true, status: true, dados: true } }) : null;
    const cadastro = await prisma.contato.findUniqueOrThrow({ where: { id: joana.id }, select: { representanteLegalCpf: true } });
    ok(ganho.etapa.tipo === "GANHO" && posVenda && contrato?.status === "RASCUNHO", "negócio Ganho, pós-venda e contrato em rascunho");
    ok(cadastro.representanteLegalCpf?.replace(/\D/g, "") === "52998224725", "o CPF dito foi pro cadastro");

    // 4. Corrigir e finalizar o contrato.
    await pedir(`No contrato do ${MARCA} Balanço Joana, muda a garantia pra 12 meses e finaliza.`);
    const c4 = contrato ? await prisma.contrato.findUniqueOrThrow({ where: { id: contrato.id }, select: { status: true, dados: true, conteudo: true } }) : null;
    ok(c4?.status === "GERADO" && (c4.dados as { garantiaMeses?: number } | null)?.garantiaMeses === 12 && /12 \(doze\) meses/.test(c4.conteudo), `contrato com 12 meses e finalizado (${c4?.status})`);

    // 5. Pagamento identificado e concluir (no pós-venda, mesmo título da venda).
    await pedir(`O pagamento do ${MARCA} Balanço Joana foi identificado, pode avançar pra compras.`);
    const pv5 = posVenda ? await prisma.negocio.findUniqueOrThrow({ where: { id: posVenda.id }, select: { etapa: { select: { nome: true } } } }) : null;
    ok(pv5?.etapa.nome === "Compras", `pós-venda em Compras (${pv5?.etapa.nome})`);
    await pedir(`Pode concluir o ${MARCA} Balanço Joana.`);
    const pv6 = posVenda ? await prisma.negocio.findUniqueOrThrow({ where: { id: posVenda.id }, select: { etapa: { select: { tipo: true } } } }) : null;
    ok(pv6?.etapa.tipo === "CONCLUIDO", "pós-venda concluído");

    // 6. Financeiro: resultado do mês.
    await pedir("Como foi o resultado de novembro de 2026?");
    ok((await usou("consultar_financeiro")) && /novembro/i.test(ultimaResposta), "resultado de novembro pelo consultar_financeiro");

    // 7. Preço em massa e excluir produto.
    const categoria = `${MARCA}Cat`;
    for (const nome of ["A", "B"]) {
      const p = await prisma.produto.create({ data: { nome: `${MARCA} Produto ${nome}`, categoria, custoCompraCentavos: 1000, quantidadeReferencia: 1, valorCentavos: 1000 }, select: { id: true } });
      criados.produtos.push(p.id);
    }
    await pedir(`Coloca markup de 100% em todos os produtos da categoria ${categoria}.`);
    ok((await pendente())?.ferramentaPendente === "preco_em_massa", "preço em massa pede confirmação");
    await pedir("sim");
    const precos = await prisma.produto.findMany({ where: { categoria }, select: { markupPercentual: true, valorCentavos: true } });
    ok(precos.length === 2 && precos.every((p) => p.markupPercentual === 100 && p.valorCentavos === 2000), `markup 100 e preço recalculado: ${JSON.stringify(precos)}`);
    await pedir(`Exclui o produto ${MARCA} Produto B do catálogo.`);
    ok((await pendente())?.ferramentaPendente === "excluir_produto", "excluir produto pede confirmação");
    await pedir("sim");
    ok((await prisma.produto.count({ where: { categoria } })) === 1, "produto excluído");

    // 8. Post: agendar pra 2027 e cancelar — nunca confirmar um "agora".
    const post = await prisma.postagem.create({ data: { criadoPorId: marcos.id, legenda: `${MARCA} teste`, status: "APROVADO" }, select: { id: true, numero: true } });
    criados.postagens.push(post.id);
    await pedir(`Agenda o post #${post.numero} pra 10/06/2027 às 10h.`);
    const p8 = await pendente();
    const soAgenda = p8?.ferramentaPendente === "publicar_post" && /agendar/i.test(p8.descricaoPendente ?? "") && !/agora/i.test(p8.descricaoPendente ?? "");
    ok(soAgenda, `agendar post pede confirmação (${p8?.descricaoPendente})`);
    await pedir(soAgenda ? "sim" : "não");
    const ag = await prisma.postagem.findUniqueOrThrow({ where: { id: post.id }, select: { status: true, agendadaPara: true } });
    ok(ag.status === "AGENDADO" && ag.agendadaPara?.getUTCFullYear() === 2027, `post agendado pra ${ag.agendadaPara?.toISOString()}`);
    await pedir(`Cancela o agendamento do post #${post.numero}.`);
    ok((await prisma.postagem.findUniqueOrThrow({ where: { id: post.id } })).status === "APROVADO", "agendamento cancelado");

    // 9. Nota interna e mensagem agendada (telefone falso, agendada pra 2027).
    const conversa = await encontrarOuCriarConversaPorTelefone({ telefone: TELEFONE_FALSO, nomeContato: `${MARCA} Joana Teste` });
    criados.conversas.push(conversa.id);
    const agendada = await prisma.mensagemAgendada.create({ data: { conversaId: conversa.id, texto: "Bom dia! Passando pra lembrar da instalação.", agendadaPara: new Date("2027-03-01T12:00:00Z"), criadaPorId: marcos.id } });
    await pedir(`Deixa uma nota interna na conversa da ${MARCA} Joana Teste: cliente prefere contato à tarde.`);
    ok(await prisma.notaInterna.findFirst({ where: { conversaId: conversa.id, texto: { contains: "tarde" } } }), "nota interna na conversa");
    await pedir(`Cancela a mensagem agendada pra ${MARCA} Joana Teste.`);
    ok((await prisma.mensagemAgendada.findUniqueOrThrow({ where: { id: agendada.id } })).status === "CANCELADA", "mensagem agendada cancelada");

    // 10. Item de pauta numa reunião de teste.
    const reuniao = await criarReuniao({ tipo: "SEMANAL", data: new Date("2027-01-11T13:00:00Z"), titulo: `${MARCA} Reunião` }, marcos.id);
    criados.reunioes.push(reuniao.id);
    await pedir("Põe na pauta da reunião do dia 11/01/2027: revisar os preços da grama.");
    ok(await prisma.itemPauta.findFirst({ where: { reuniaoId: reuniao.id, titulo: { contains: "grama", mode: "insensitive" } } }), "item na pauta");

    // 11. Apresentação do orçamento aqui no chat.
    const orc = await salvarOrcamento({ contatoId: joana.id, responsavelId: marcos.id, validadeDias: 15, itens: [{ produtoId: null, nome: "Balanço duplo", descricao: null, quantidade: 1, valorUnitarioCentavos: 500000 }] });
    const r11 = await pedir(`Me manda aqui a apresentação do orçamento ${orc.numero}.`);
    ok(r11.arquivos?.some((a) => a.tipo === "apresentacao-pdf"), `apresentação no chat (${JSON.stringify(r11.arquivos)})`);
    ok((await prisma.mensagem.count({ where: { conversaId: conversa.id, direcao: "SAIDA" } })) === 0, "nada saiu pro WhatsApp");
  } finally {
    const negocios = (await prisma.negocio.findMany({ where: { titulo: { startsWith: MARCA } }, select: { id: true } })).map((n) => n.id);
    const tarefas = (await prisma.tarefa.findMany({ where: { OR: [{ id: { in: criados.tarefas } }, { negocioId: { in: negocios } }] }, select: { id: true } })).map((t) => t.id);
    await prisma.lembrete.deleteMany({ where: { tarefaId: { in: tarefas } } });
    await prisma.tarefa.deleteMany({ where: { id: { in: tarefas } } });
    await prisma.contrato.deleteMany({ where: { negocioId: { in: negocios } } });
    await prisma.orcamento.deleteMany({ where: { contatoId: { in: criados.contatos } } });
    await prisma.itemChecklistNegocio.deleteMany({ where: { negocioId: { in: negocios } } });
    await prisma.atividade.deleteMany({ where: { negocioId: { in: negocios } } });
    await prisma.negocio.deleteMany({ where: { id: { in: negocios } } });
    await prisma.itemPauta.deleteMany({ where: { reuniaoId: { in: criados.reunioes } } });
    await prisma.reuniao.deleteMany({ where: { id: { in: criados.reunioes } } });
    await prisma.postagem.deleteMany({ where: { id: { in: criados.postagens } } });
    await prisma.produto.deleteMany({ where: { id: { in: criados.produtos } } });
    await prisma.mensagemAgendada.deleteMany({ where: { conversaId: { in: criados.conversas } } });
    await prisma.notaInterna.deleteMany({ where: { conversaId: { in: criados.conversas } } });
    await prisma.mensagem.deleteMany({ where: { conversaId: { in: criados.conversas } } });
    await prisma.conversa.deleteMany({ where: { id: { in: criados.conversas } } });
    await prisma.contato.deleteMany({ where: { OR: [{ id: { in: criados.contatos } }, { telefone: TELEFONE_FALSO }] } });
    await prisma.comandoAgente.deleteMany({ where: { identificador: tg } });
    for (const tabela of ["Contrato", "Orcamento", "Postagem"]) {
      await prisma.$executeRawUnsafe(`SELECT setval(pg_get_serial_sequence('"${tabela}"', 'numero'), COALESCE((SELECT MAX(numero) FROM "${tabela}"), 1), (SELECT COUNT(*) > 0 FROM "${tabela}"))`);
    }
    const sobras = await prisma.negocio.count({ where: { titulo: { startsWith: MARCA } } }) + (await prisma.contato.count({ where: { nome: { startsWith: MARCA } } }));
    ok(sobras === 0, `nada sobrou (desde ${inicio.toISOString()})`);
    await prisma.$disconnect();
  }
  console.log(falhas ? `${falhas} FALHA(S)` : "TUDO OK");
  process.exit(falhas ? 1 : 0);
}

main();
