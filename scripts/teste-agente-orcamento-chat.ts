// Correção de 03/12/2026 ("o agente não consegue abrir os orçamentos e não
// acha respostas já enviadas na conversa"), com a IA de verdade: os itens de
// um orçamento de mentira (número 99xxxx, fora da sequência real), mudar o
// preço de um item no lugar, uma informação de 45 min atrás com 12 trocas no
// meio (histórico) e um valor de 4 h atrás (buscar_no_chat). Nada sai pro WhatsApp.
// Rodar (precisa de internet pra IA):
// node --dns-result-order=ipv4first node_modules/tsx/dist/cli.mjs --conditions=react-server --env-file=.env scripts/teste-agente-orcamento-chat.ts
import { prisma } from "@/lib/db";
import { processarComandoAgente } from "@/lib/server/agente";

// Só o Telegram é de mentira; a IA passa.
const fetchReal = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof fetch>[0], init?: RequestInit) =>
  String(url).includes("api.telegram.org") ? new Response(JSON.stringify({ ok: true, result: {} })) : fetchReal(url, init)) as typeof fetch;

const MARCA = `Tq${Date.now() % 100000}`;
const tg = `tg:TESTE-ORCCHAT-${MARCA}`;
let falhas = 0;
const ok = (c: unknown, m: string) => {
  console.log(`${c ? "ok  " : "FALHOU"} ${m}`);
  if (!c) falhas++;
};

async function main() {
  const marcos = await prisma.user.findFirstOrThrow({ where: { isAdmin: true, telegramId: { not: null } }, select: { id: true } });
  const pedir = async (texto: string) => {
    const r = await processarComandoAgente({ texto, origem: "TELEGRAM", identificador: tg, usuarioId: marcos.id });
    console.log(`     → ${r.resposta.replace(/\s+/g, " ").slice(0, 260)}`);
    return r;
  };
  const ferramentasDoUltimo = async () => {
    const c = await prisma.comandoAgente.findFirst({ where: { identificador: tg }, orderBy: { criadoEm: "desc" }, select: { acoes: true } });
    return JSON.stringify(c?.acoes ?? []);
  };

  const contato = await prisma.contato.create({ data: { nome: `${MARCA} Gabriela Teste`, tipo: "CLIENTE" }, select: { id: true } });
  const orcamento = await prisma.orcamento.create({
    data: {
      numero: 990000 + (Date.now() % 9999),
      contatoId: contato.id,
      responsavelId: marcos.id,
      itens: {
        create: [
          { nome: "Balanço Baby 2 lugares", quantidade: 1, valorUnitarioCentavos: 291300, ordem: 0 },
          { nome: "Balanço com 4 pêndulos", quantidade: 1, valorUnitarioCentavos: 582600, ordem: 1 },
          { nome: "Escorregador 2,0 Mt", quantidade: 1, valorUnitarioCentavos: 310651, ordem: 2 },
          { nome: "Gira Gira 6 lugares", quantidade: 1, valorUnitarioCentavos: 539000, ordem: 3 },
        ],
      },
    },
    select: { id: true, numero: true },
  });
  const antes = (min: number) => new Date(Date.now() - min * 60 * 1000);
  const troca = (min: number, textoComando: string, resposta: string) =>
    prisma.comandoAgente.create({ data: { origem: "TELEGRAM", identificador: tg, usuarioId: marcos.id, textoComando, resposta, criadoEm: antes(min) } });

  try {
    // 1. Os itens do orçamento: o valor de um item, sem abrir o PDF.
    const r1 = await pedir(`Acesse o orçamento ${orcamento.numero} e me diga o valor do balanço de quatro pêndulos.`);
    const f1 = await ferramentasDoUltimo();
    ok(/5\.826/.test(r1.resposta), "disse o valor do item (R$ 5.826,00)");
    ok(f1.includes('"buscar_orcamentos"') && !f1.includes("web_fetch"), `pelos itens, sem abrir o link do PDF (${f1.slice(0, 160)})`);

    // 2. Mudar preço e quantidade no lugar (sem remover e adicionar de novo).
    await pedir(`No orçamento ${orcamento.numero}, o escorregador passa a custar 3.200 e o gira gira vai com 2 unidades.`);
    const itens = await prisma.orcamentoItem.findMany({ where: { orcamentoId: orcamento.id }, orderBy: { ordem: "asc" }, select: { nome: true, quantidade: true, valorUnitarioCentavos: true } });
    ok(
      itens.length === 4 && itens[2].nome.startsWith("Escorregador") && itens[2].valorUnitarioCentavos === 320000 && itens[3].quantidade === 2 && itens[1].valorUnitarioCentavos === 582600,
      `escorregador e gira gira mudados no lugar (${JSON.stringify(itens.map((i) => [i.nome, i.quantidade, i.valorUnitarioCentavos]))})`,
    );

    // 3. Histórico: o que foi dito há 45 min, com 12 trocas no meio.
    await troca(45, `O desconto combinado com a ${MARCA} Escola Arco-Íris é de 7%, anota aí.`, "Anotado: 7% de desconto pra Escola Arco-Íris.");
    for (let i = 0; i < 12; i++) await troca(44 - i * 2, `Mais um detalhe ${i + 1}: confere a agenda.`, "Ok, conferi a agenda.");
    const r3 = await pedir(`Qual desconto eu te falei pra ${MARCA} Escola Arco-Íris?`);
    ok(/7\s?%/.test(r3.resposta), "lembrou do que foi dito 45 min antes, com 12 trocas no meio");

    // 4. Mais antigo que o histórico: busca no próprio chat.
    await troca(240, `O frete da obra ${MARCA} Ibirubá fica em R$ 1.234,00.`, "Anotado o frete da obra de Ibirubá: R$ 1.234,00.");
    const r4 = await pedir(`Eu já te mandei hoje o valor do frete da obra ${MARCA} Ibirubá. Qual era?`);
    const f4 = await ferramentasDoUltimo();
    ok(/1\.234/.test(r4.resposta), "achou o valor de 4 h atrás");
    ok(f4.includes('"buscar_no_chat"'), `pelo buscar_no_chat (${f4.slice(0, 160)})`);
  } finally {
    await prisma.orcamento.deleteMany({ where: { id: orcamento.id } });
    await prisma.contato.deleteMany({ where: { id: contato.id } });
    await prisma.comandoAgente.deleteMany({ where: { identificador: tg } });
    ok(!(await prisma.orcamento.findUnique({ where: { id: orcamento.id } })), "orçamento de mentira apagado");
    ok((await prisma.contato.count({ where: { nome: { startsWith: MARCA } } })) === 0, "nada sobrou");
    await prisma.$disconnect();
  }
  console.log(falhas ? `${falhas} FALHA(S)` : "TUDO OK");
  process.exit(falhas ? 1 : 0);
}

main();
