// O que o agente dizia que não conseguia (histórico até 01/12/2026), com a IA
// de verdade: cadastrar pelo CNPJ (só o número), CNPJ já cadastrado, mudar o
// negócio de uma tarefa, trocar o cliente de um orçamento (sem perder a
// validade), excluir negócio duplicado (com confirmação), criar categoria do
// financeiro e simular cotação em Outros com item sem markup nem imposto (sem
// criar produto). Apaga tudo o que cria e devolve as numerações.
// Rodar (precisa de internet pra Receita e pra IA):
// node --dns-result-order=ipv4first node_modules/tsx/dist/cli.mjs --conditions=react-server --env-file=.env scripts/teste-agente-funcoes.ts
import { prisma } from "@/lib/db";
import { processarComandoAgente } from "@/lib/server/agente";
import { salvarOrcamento } from "@/lib/server/orcamentos";

// Só o Telegram é de mentira; a IA e a Receita passam.
const fetchReal = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof fetch>[0], init?: RequestInit) =>
  String(url).includes("api.telegram.org") ? new Response(JSON.stringify({ ok: true, result: {} })) : fetchReal(url, init)) as typeof fetch;

const MARCA = `Tfx${Date.now() % 100000}`;
const tg = `tg:TESTE-FX-${MARCA}`;
const CNPJ_NOVO = "00.000.000/0001-91"; // Banco do Brasil (público)
const CNPJ_SESI = "03.775.159/0283-48"; // já cadastrado pelo Marcos em 01/12
let falhas = 0;
const ok = (c: unknown, m: string) => {
  console.log(`${c ? "ok  " : "FALHOU"} ${m}`);
  if (!c) falhas++;
};

async function main() {
  const marcos = await prisma.user.findFirstOrThrow({ where: { isAdmin: true, telegramId: { not: null } }, select: { id: true } });
  const inicio = new Date();
  const pedir = async (texto: string) => {
    const r = await processarComandoAgente({ texto, origem: "TELEGRAM", identificador: tg, usuarioId: marcos.id });
    console.log(`     → ${r.resposta.replace(/\s+/g, " ").slice(0, 160)}`);
    return r;
  };
  const funil = await prisma.funil.findFirstOrThrow({ where: { nome: "Funil de venda" }, include: { etapas: { orderBy: { ordem: "asc" }, take: 1 } } });
  const negocioDeTeste = (titulo: string) =>
    prisma.negocio.create({ data: { titulo, funilId: funil.id, etapaId: funil.etapas[0].id, responsavelId: marcos.id }, select: { id: true } });
  const antes = { produtos: await prisma.produto.count(), contatos: await prisma.contato.count() };
  const criados = { negocios: [] as string[], contatos: [] as string[] };

  try {
    // 1. CNPJ já cadastrado: diz qual é, não cria outro, não diz que não consegue.
    const r1 = await pedir(`${CNPJ_SESI}\n\ncrie o cadastro deste cnpj`);
    ok(/SESI|SERVICO SOCIAL/i.test(r1.resposta) && !/não (tenho como|consigo) consultar/i.test(r1.resposta), "CNPJ já cadastrado: aponta o SESI");

    // 2. CNPJ novo, como fornecedor: os dados vêm da Receita.
    await pedir(`Cadastra como fornecedor o CNPJ ${CNPJ_NOVO}`);
    const bb = await prisma.contato.findFirst({ where: { cnpj: CNPJ_NOVO }, select: { id: true, nome: true, tipo: true, razaoSocial: true, cidade: true, uf: true } });
    if (bb) criados.contatos.push(bb.id);
    ok(bb?.tipo === "FORNECEDOR" && bb.nome === "BANCO DO BRASIL SA" && bb.cidade === "BRASILIA" && bb.uf === "DF", `cadastro pela Receita: ${JSON.stringify(bb)}`);

    // 3. Mudar o negócio de uma tarefa.
    const a = await negocioDeTeste(`${MARCA} Brinquedos Velho`);
    const b = await negocioDeTeste(`${MARCA} Brinquedos Gabriela`);
    criados.negocios.push(a.id, b.id);
    const tarefa = await prisma.tarefa.create({ data: { titulo: `${MARCA} Enviar cotação atualizada`, prazo: new Date(), responsavelId: marcos.id, solicitanteId: marcos.id, negocioId: a.id }, select: { id: true } });
    await pedir(`A tarefa "${MARCA} Enviar cotação atualizada" é do negócio ${MARCA} Brinquedos Gabriela, muda ela pra lá.`);
    ok((await prisma.tarefa.findUniqueOrThrow({ where: { id: tarefa.id } })).negocioId === b.id, "tarefa passou pro outro negócio");

    // 4. Trocar o cliente de um orçamento; a validade continua a mesma.
    const x = await prisma.contato.create({ data: { nome: `${MARCA} Escola Antiga`, tipo: "CLIENTE" }, select: { id: true } });
    const y = await prisma.contato.create({ data: { nome: `${MARCA} Centro Francisco de Assis`, tipo: "CLIENTE" }, select: { id: true } });
    criados.contatos.push(x.id, y.id);
    const orc = await salvarOrcamento({ contatoId: x.id, responsavelId: marcos.id, validadeDias: 30, itens: [{ produtoId: null, nome: "Item teste", descricao: null, quantidade: 1, valorUnitarioCentavos: 10000 }] });
    await pedir(`Altere o cliente do orçamento ${orc.numero} para ${MARCA} Centro Francisco de Assis.`);
    const orc2 = await prisma.orcamento.findUniqueOrThrow({ where: { id: orc.id } });
    ok(orc2.contatoId === y.id && orc2.validadeDias === 30, `orçamento com o cliente novo e a validade de 30 dias (${orc2.validadeDias})`);

    // 5. Excluir negócio duplicado: pede confirmação, e o "sim" exclui.
    const r5 = await pedir(`Exclui o negócio ${MARCA} Brinquedos Velho, é duplicado do ${MARCA} Brinquedos Gabriela.`);
    const pendente = await prisma.comandoAgente.findFirst({ where: { identificador: tg, status: "AGUARDANDO_CONFIRMACAO" }, orderBy: { criadoEm: "desc" } });
    ok(pendente?.ferramentaPendente === "excluir_negocio" && /confirm/i.test(r5.resposta), "excluir negócio pede confirmação");
    await pedir("sim");
    const excluido = await prisma.negocio.findUnique({ where: { id: a.id }, select: { excluidoEm: true, motivoExclusao: true } });
    ok(excluido?.excluidoEm && excluido.motivoExclusao, `negócio excluído com motivo: ${excluido?.motivoExclusao}`);

    // 6. Categoria nova do financeiro.
    await pedir(`Crie a categoria de despesa ${MARCA} Passivos.`);
    ok(await prisma.centroCusto.findFirst({ where: { nome: { contains: MARCA } } }), "categoria criada");

    // 7. Simular cotação em Outros (o pedido real das 15h34): sem criar produto; item sem markup nem imposto.
    await pedir(
      `Simule uma cotação em Outros com o nome Grama SESI ${MARCA}. Item grama sintética, 110 m², valor de compra 62,90, markup 1,9 e imposto 7%. E o item cola e instalação, 110 m², valor de compra 55, sem markup e sem imposto.`,
    );
    const cot = await prisma.cotacao.findFirst({ where: { criadoEm: { gte: inicio }, titulo: { contains: "SESI" } }, include: { itens: { orderBy: { ordem: "asc" } } } });
    const cola = cot?.itens.find((i) => /cola/i.test(i.nome));
    const grama = cot?.itens.find((i) => /grama/i.test(i.nome));
    ok(cot?.tipo === "OUTROS" && cot.itens.length === 2, `cotação em Outros com 2 itens (${cot?.itens.map((i) => `${i.nome} ${i.quantidade}×${i.custoUnitarioCentavos} m${i.markup} i${i.impostoPercentual}`).join(" | ")})`);
    ok(grama?.custoUnitarioCentavos === 6290 && grama.quantidade === 110 && grama.markup === 1.9 && grama.impostoPercentual === 7, "grama: 110 × 62,90, markup 1,9, imposto 7%");
    ok(cola?.custoUnitarioCentavos === 5500 && cola.quantidade === 110 && cola.markup === 1 && cola.impostoPercentual === 0, "cola e instalação sem markup nem imposto");
    ok((await prisma.produto.count()) === antes.produtos, "nenhum produto criado no catálogo");
  } finally {
    await prisma.cotacao.deleteMany({ where: { criadoEm: { gte: inicio }, OR: [{ titulo: { contains: MARCA } }, { titulo: { contains: "Grama SESI" } }] } });
    await prisma.centroCusto.deleteMany({ where: { nome: { contains: MARCA } } });
    await prisma.tarefa.deleteMany({ where: { titulo: { startsWith: MARCA } } });
    await prisma.orcamento.deleteMany({ where: { contatoId: { in: criados.contatos } } });
    await prisma.atividade.deleteMany({ where: { negocioId: { in: criados.negocios } } });
    await prisma.negocio.deleteMany({ where: { id: { in: criados.negocios } } });
    await prisma.contato.deleteMany({ where: { OR: [{ id: { in: criados.contatos } }, { cnpj: CNPJ_NOVO }] } });
    await prisma.comandoAgente.deleteMany({ where: { identificador: tg } });
    await prisma.$executeRaw`SELECT setval(pg_get_serial_sequence('"Cotacao"', 'numero'), COALESCE((SELECT MAX(numero) FROM "Cotacao"), 1), (SELECT COUNT(*) > 0 FROM "Cotacao"))`;
    await prisma.$executeRaw`SELECT setval(pg_get_serial_sequence('"Orcamento"', 'numero'), COALESCE((SELECT MAX(numero) FROM "Orcamento"), 1), (SELECT COUNT(*) > 0 FROM "Orcamento"))`;
    const depois = { produtos: await prisma.produto.count(), contatos: await prisma.contato.count() };
    console.log("limpeza; antes:", antes, "depois:", depois);
    ok(depois.produtos === antes.produtos && depois.contatos === antes.contatos, "nada sobrou");
    await prisma.$disconnect();
  }
  console.log(falhas ? `${falhas} FALHA(S)` : "TUDO OK");
  process.exit(falhas ? 1 : 0);
}

main();
