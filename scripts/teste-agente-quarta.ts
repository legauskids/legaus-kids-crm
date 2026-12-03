// 4ª leva do agente (02/12/2026), com a IA de verdade: reuniões completas
// (numa reunião de mentira em 2027), meta de vendas (só a de junho/2027,
// restaurada no fim), simulação do caixa (lançamentos marcados; o "limpa" só
// até a confirmação), modelo do contrato (só até a confirmação — responde
// "não"), respostas rápidas, lista de posts e o catálogo de produtos em PDF
// (no chat e, pro cliente, só até a confirmação). Nada sai pro WhatsApp.
// Rodar (precisa de internet pra IA):
// node --dns-result-order=ipv4first node_modules/tsx/dist/cli.mjs --conditions=react-server --env-file=.env scripts/teste-agente-quarta.ts
import { prisma } from "@/lib/db";
import { processarComandoAgente } from "@/lib/server/agente";
import { getModeloContratoAtivo } from "@/lib/server/contratos";

// Só o Telegram é de mentira; a IA passa.
const fetchReal = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof fetch>[0], init?: RequestInit) =>
  String(url).includes("api.telegram.org") ? new Response(JSON.stringify({ ok: true, result: {} })) : fetchReal(url, init)) as typeof fetch;

const MARCA = `Tq${Date.now() % 100000}`;
const tg = `tg:TESTE-QUARTA-${MARCA}`;
const TELEFONE_FALSO = `5599991${String(Date.now() % 100000).padStart(5, "0")}`;
let falhas = 0;
const ok = (c: unknown, m: string) => {
  console.log(`${c ? "ok  " : "FALHOU"} ${m}`);
  if (!c) falhas++;
};

async function main() {
  const marcos = await prisma.user.findFirstOrThrow({ where: { isAdmin: true, telegramId: { not: null } }, select: { id: true } });
  const pedir = async (texto: string) => {
    const r = await processarComandoAgente({ texto, origem: "TELEGRAM", identificador: tg, usuarioId: marcos.id });
    console.log(`     → ${r.resposta.replace(/\s+/g, " ").slice(0, 240)}`);
    return r;
  };
  const pendente = () => prisma.comandoAgente.findFirst({ where: { identificador: tg, status: "AGUARDANDO_CONFIRMACAO" }, orderBy: { criadoEm: "desc" } });
  const usouNoUltimo = async (ferramenta: string) => {
    const c = await prisma.comandoAgente.findFirst({ where: { identificador: tg }, orderBy: { criadoEm: "desc" }, select: { acoes: true } });
    return JSON.stringify(c?.acoes ?? []).includes(`"${ferramenta}"`);
  };

  const contato = await prisma.contato.create({ data: { nome: `${MARCA} Joana Teste`, tipo: "CLIENTE", telefone: TELEFONE_FALSO }, select: { id: true } });
  const metaAntes = await prisma.meta.findUnique({ where: { mes_ano: { mes: 6, ano: 2027 } } });
  const modeloAntes = (await getModeloContratoAtivo()).conteudo;
  const simulacoesAntes = await prisma.simulacaoFinanceira.count();
  const tarefasDaReuniao: string[] = [];
  let reuniaoId: string | null = null;

  try {
    // 1. Reunião de mentira: criar, compromisso, item, anotação, excluir.
    await pedir(`Cria uma reunião semanal no dia 15/03/2027 às 10h com o título "${MARCA} Reunião teste".`);
    const reuniao = await prisma.reuniao.findFirst({ where: { titulo: { contains: MARCA } } });
    reuniaoId = reuniao?.id ?? null;
    ok(reuniao && reuniao.data.toISOString() === "2027-03-15T13:00:00.000Z", `reunião criada (${reuniao?.titulo}, ${reuniao?.data.toISOString()})`);

    await pedir(`Na reunião de 15/03/2027, o Marcos ficou de "${MARCA} mandar a cotação do SESI" até 12/03/2027.`);
    const compromissos = reuniaoId ? await prisma.tarefa.findMany({ where: { reuniaoId } }) : [];
    tarefasDaReuniao.push(...compromissos.map((t) => t.id));
    ok(compromissos.length === 1 && compromissos[0].prazo.toISOString() === "2027-03-12T21:00:00.000Z", `compromisso virou tarefa até 12/03 18h (${compromissos[0]?.titulo}, ${compromissos[0]?.prazo.toISOString()})`);

    await pedir(`Marca como feito o compromisso da cotação do SESI da reunião de 15/03/2027.`);
    ok((await prisma.tarefa.findUnique({ where: { id: compromissos[0]?.id ?? "" } }))?.status === "CONCLUIDA", "compromisso concluído");

    await pedir(`Põe na pauta da reunião de 15/03/2027 o assunto "${MARCA} frete das entregas".`);
    await pedir(`Na reunião de 15/03/2027, o item "${MARCA} frete das entregas" foi discutido. Decisão: usar a transportadora do Paulo.`);
    const item = reuniaoId ? await prisma.itemPauta.findFirst({ where: { reuniaoId, titulo: { contains: MARCA } } }) : null;
    ok(item?.status === "DISCUTIDO" && /paulo/i.test(item.decisao ?? ""), `item discutido com a decisão (${item?.status}, ${item?.decisao})`);

    await pedir(`Anota na reunião de 15/03/2027: ${MARCA} conferir o estoque de cola antes.`);
    const anotada = reuniaoId ? await prisma.reuniao.findUnique({ where: { id: reuniaoId } }) : null;
    ok(anotada?.anotacoes?.includes(MARCA), "anotação na reunião");

    await pedir(`O que ficou combinado na reunião de 15/03/2027?`);
    ok(await usouNoUltimo("reunioes"), "ver a reunião pelo reunioes");

    await pedir(`Exclui a reunião de 15/03/2027.`);
    ok((await pendente())?.ferramentaPendente === "reunioes", `excluir reunião pede confirmação (${(await pendente())?.descricaoPendente})`);
    await pedir("sim");
    ok(reuniaoId && !(await prisma.reuniao.findUnique({ where: { id: reuniaoId } })), "reunião excluída");
    ok((await prisma.tarefa.count({ where: { id: { in: tarefasDaReuniao } } })) === tarefasDaReuniao.length, "o compromisso continuou como tarefa");

    // 2. Meta de vendas.
    await pedir("Quanto falta pra bater a meta de vendas deste mês?");
    ok(await usouNoUltimo("meta_vendas"), "ver a meta pelo meta_vendas");
    await pedir("Define a meta de vendas de junho de 2027 em 150 mil.");
    ok((await prisma.meta.findUnique({ where: { mes_ano: { mes: 6, ano: 2027 } } }))?.valorAlvoCentavos === 15_000_000, "meta de junho/2027 = R$ 150.000");

    // 3. Simulação do caixa.
    await pedir(`Simula no caixa uma entrada de 12.345,67 no dia 20/03/2027 (${MARCA} venda teste) e uma saída de 2 mil (${MARCA} material).`);
    const sims = await prisma.simulacaoFinanceira.findMany({ where: { descricao: { contains: MARCA } } });
    ok(sims.length === 2 && sims.some((s) => s.tipo === "ENTRADA" && s.valorCentavos === 1_234_567) && sims.some((s) => s.tipo === "SAIDA" && s.valorCentavos === 200_000), `dois lançamentos na simulação (${sims.map((s) => `${s.tipo} ${s.valorCentavos}`).join(", ")})`);
    await pedir(`Tira da simulação o lançamento ${MARCA} material.`);
    ok((await prisma.simulacaoFinanceira.count({ where: { descricao: { contains: MARCA } } })) === 1, "lançamento removido da simulação");
    await pedir("Limpa a simulação do caixa inteira.");
    ok((await pendente())?.ferramentaPendente === "simulacao_caixa", `limpar a simulação pede confirmação (${(await pendente())?.descricaoPendente})`);
    await pedir("não");
    ok((await prisma.simulacaoFinanceira.count()) === simulacoesAntes + 1, "simulação intacta depois do não");

    // 4. Modelo do contrato: só até a confirmação.
    await pedir('No modelo do contrato, troca "renunciando expressamente a qualquer outro" por "renunciando a qualquer outro".');
    const p4 = await pendente();
    ok(p4?.ferramentaPendente === "modelo_contrato" && /MODELO/.test(p4.descricaoPendente ?? ""), `mudar o modelo pede confirmação (${p4?.descricaoPendente})`);
    await pedir("não");
    ok((await getModeloContratoAtivo()).conteudo === modeloAntes, "modelo do contrato intacto");

    // 5. Respostas rápidas.
    await pedir(`Cria uma resposta rápida pessoal chamada "${MARCA} horário" com o texto "Atendemos de segunda a sexta, das 8h às 18h."`);
    const resposta = await prisma.respostaRapida.findFirst({ where: { titulo: { contains: MARCA } } });
    ok(resposta?.escopo === "PESSOAL" && resposta.donoId === marcos.id, "resposta rápida pessoal criada");
    await pedir(`Exclui a resposta rápida ${MARCA} horário.`);
    ok((await pendente())?.ferramentaPendente === "respostas_rapidas", "excluir resposta rápida pede confirmação");
    await pedir("sim");
    ok((await prisma.respostaRapida.count({ where: { titulo: { contains: MARCA } } })) === 0, "resposta rápida excluída");

    // 6. Posts: só a lista.
    await pedir("Quais são os últimos posts do marketing e a situação de cada um?");
    ok(await usouNoUltimo("posts_marketing"), "lista de posts pelo posts_marketing");

    // 7. Catálogo em PDF: aqui no chat e pro cliente só até a confirmação. O PDF
    // em si não é gerado aqui: o @react-pdf não carrega no tsx (só no servidor),
    // e é o mesmo gerarPdfProdutos da rota /api/pdf/produtos da tela.
    const produtos = await prisma.produto.findMany({ where: { ativo: true }, orderBy: { nome: "asc" }, take: 2, select: { id: true, nome: true } });
    const r7 = await pedir(`Me manda aqui um PDF só com os produtos "${produtos[0].nome}" e "${produtos[1].nome}".`);
    const pdf = r7.arquivos?.find((a) => a.tipo === "produtos-pdf");
    ok(pdf?.tipo === "produtos-pdf" && produtos.every((p) => pdf.produtoIds.includes(p.id)), `PDF dos 2 produtos no chat (${JSON.stringify(r7.arquivos)})`);
    await pedir(`Manda esses dois produtos em PDF, num arquivo só, pra ${MARCA} Joana Teste.`);
    const p7 = await pendente();
    ok(p7?.ferramentaPendente === "enviar_cards_produtos_whatsapp" && /um PDF com 2/.test(p7.descricaoPendente ?? ""), `catálogo pro cliente pede confirmação (${p7?.descricaoPendente})`);
    await pedir("não");
    ok((await prisma.mensagem.count({ where: { conversa: { contatoId: contato.id }, direcao: "SAIDA" } })) === 0, "nada saiu pro WhatsApp");
  } finally {
    if (reuniaoId) await prisma.reuniao.deleteMany({ where: { id: reuniaoId } });
    await prisma.reuniao.deleteMany({ where: { titulo: { contains: MARCA } } });
    await prisma.tarefa.deleteMany({ where: { OR: [{ id: { in: tarefasDaReuniao } }, { titulo: { contains: MARCA } }] } });
    if (metaAntes) await prisma.meta.update({ where: { id: metaAntes.id }, data: { valorAlvoCentavos: metaAntes.valorAlvoCentavos } });
    else await prisma.meta.deleteMany({ where: { mes: 6, ano: 2027 } });
    await prisma.simulacaoFinanceira.deleteMany({ where: { descricao: { contains: MARCA } } });
    await prisma.respostaRapida.deleteMany({ where: { titulo: { contains: MARCA } } });
    const conversas = (await prisma.conversa.findMany({ where: { contatoId: contato.id }, select: { id: true } })).map((c) => c.id);
    await prisma.mensagem.deleteMany({ where: { conversaId: { in: conversas } } });
    await prisma.conversa.deleteMany({ where: { id: { in: conversas } } });
    await prisma.contato.deleteMany({ where: { OR: [{ id: contato.id }, { telefone: TELEFONE_FALSO }] } });
    await prisma.comandoAgente.deleteMany({ where: { identificador: tg } });
    ok((await getModeloContratoAtivo()).conteudo === modeloAntes, "modelo do contrato igual ao de antes");
    ok((await prisma.simulacaoFinanceira.count()) === simulacoesAntes, "simulação igual à de antes");
    ok((await prisma.contato.count({ where: { nome: { startsWith: MARCA } } })) === 0, "nada sobrou");
    await prisma.$disconnect();
  }
  console.log(falhas ? `${falhas} FALHA(S)` : "TUDO OK");
  process.exit(falhas ? 1 : 0);
}

main();
