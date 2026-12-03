// 5ª leva do agente (03/12/2026), com a IA de verdade: cotação de Kidplay
// (linhas pelo nome, mão de obra, adicional, frete, imposto e excluir), a
// apresentação de um orçamento de mentira (ver, mudar texto, tirar página,
// informações adicionais, recomeçar) e apagar uma opinião numa reunião de
// mentira em 2027. Tudo marcado e apagado no fim; nada sai pro WhatsApp.
// Rodar (precisa de internet pra IA):
// node --dns-result-order=ipv4first node_modules/tsx/dist/cli.mjs --conditions=react-server --env-file=.env scripts/teste-agente-quinta.ts
import { prisma } from "@/lib/db";
import { processarComandoAgente } from "@/lib/server/agente";
import { normalizarPaginas } from "@/lib/utils/apresentacao";
import type { MaoDeObraItem } from "@/lib/utils/cotacao-precificacao";

// Só o Telegram é de mentira; a IA passa.
const fetchReal = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof fetch>[0], init?: RequestInit) =>
  String(url).includes("api.telegram.org") ? new Response(JSON.stringify({ ok: true, result: {} })) : fetchReal(url, init)) as typeof fetch;

const MARCA = `Tq${Date.now() % 100000}`;
const tg = `tg:TESTE-QUINTA-${MARCA}`;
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

  const contato = await prisma.contato.create({ data: { nome: `${MARCA} Escola Teste`, tipo: "CLIENTE" }, select: { id: true } });
  // Números altos e explícitos: não gastam a sequência dos orçamentos e cotações de verdade.
  const NUMERO = 990000 + (Date.now() % 9999);
  const cotacao = await prisma.cotacao.create({
    data: {
      numero: NUMERO,
      tipo: "KIDPLAY",
      titulo: `${MARCA} Kidplay teste`,
      criadoPorId: marcos.id,
      maoDeObra: [
        { label: "Mão de obra TL", valorCentavos: 0 },
        { label: "Mão de obra Estofador", valorCentavos: 0 },
      ],
      itens: {
        create: [
          { secao: "Estrutura", nome: "Barra de Ferro", quantidade: 0, custoUnitarioCentavos: 12500, ordem: 0 },
          { secao: "Estrutura", nome: "Isotubos", quantidade: 0, custoUnitarioCentavos: 2500, ordem: 1 },
          { secao: "Estrutura", nome: "Rede", quantidade: 0, custoUnitarioCentavos: 2000, ordem: 2 },
          { secao: "Obstáculos", nome: "Túnel de Fitas", quantidade: 0, custoUnitarioCentavos: 60000, ordem: 3 },
        ],
      },
    },
    select: { id: true, numero: true },
  });
  const orcamento = await prisma.orcamento.create({
    data: {
      numero: NUMERO,
      contatoId: contato.id,
      responsavelId: marcos.id,
      itens: { create: [{ nome: `${MARCA} Kidplay 3x3`, quantidade: 1, valorUnitarioCentavos: 1500000 }] },
    },
    select: { id: true, numero: true },
  });
  const dia = new Date("2027-03-16T13:00:00.000Z");
  const reuniao = await prisma.reuniao.create({
    data: {
      tipo: "SEMANAL",
      titulo: `${MARCA} Reunião teste`,
      data: dia,
      periodoInicio: dia,
      periodoFim: dia,
      proximoInicio: dia,
      proximoFim: dia,
      criadoPorId: marcos.id,
      itensPauta: {
        create: [
          {
            titulo: `${MARCA} frete das entregas`,
            opinioes: {
              create: [
                { autorId: marcos.id, texto: `${MARCA} acho que a transportadora do Paulo é melhor` },
                { autorId: marcos.id, texto: `${MARCA} também dá pra testar a entrega própria` },
              ],
            },
          },
        ],
      },
    },
    select: { id: true },
  });

  try {
    // 1. Cotação de Kidplay: linhas da lista pelo nome e o resumo único.
    await pedir(`Na cotação nº ${cotacao.numero}, põe 10 de Rede e 4 Barras de Ferro.`);
    const linhas = await prisma.cotacaoItem.findMany({ where: { cotacaoId: cotacao.id, quantidade: { gt: 0 } }, select: { nome: true, quantidade: true } });
    const qtd = (nome: string) => linhas.find((l) => l.nome === nome)?.quantidade;
    ok(qtd("Rede") === 10 && qtd("Barra de Ferro") === 4 && linhas.length === 2, `linhas da lista pelo nome (${JSON.stringify(linhas)})`);

    await pedir(`Na cotação nº ${cotacao.numero}: mão de obra do TL 500 e do estofador 300, adicional de 100 reais, frete de 100 km e imposto de 150 reais.`);
    const c1 = await prisma.cotacao.findUniqueOrThrow({ where: { id: cotacao.id } });
    const mao = c1.maoDeObra as unknown as MaoDeObraItem[];
    ok(
      mao.find((m) => m.label === "Mão de obra TL")?.valorCentavos === 50000 && mao.find((m) => m.label === "Mão de obra Estofador")?.valorCentavos === 30000,
      `mão de obra de cada um (${JSON.stringify(mao)})`,
    );
    ok(
      c1.adicionalCentavos === 10000 && c1.freteKm === 100 && c1.impostoCentavos === 15000,
      `resumo: adicional, frete e imposto (${c1.adicionalCentavos}, ${c1.freteKm} km, ${c1.impostoCentavos})`,
    );

    await pedir(`Apaga a cotação nº ${cotacao.numero}.`);
    const p1 = await pendente();
    ok(p1?.ferramentaPendente === "excluir_cotacao", `excluir cotação pede confirmação (${p1?.descricaoPendente})`);
    await pedir("sim");
    ok(!(await prisma.cotacao.findUnique({ where: { id: cotacao.id } })), "cotação apagada");

    // 2. Apresentação do orçamento de mentira.
    await pedir(`Quais páginas tem a apresentação do orçamento ${orcamento.numero}?`);
    ok(await usouNoUltimo("apresentacao_orcamento"), "ver a apresentação pelo apresentacao_orcamento");

    const paginas = async () => normalizarPaginas((await prisma.apresentacaoOrcamento.findUnique({ where: { orcamentoId: orcamento.id } }))?.paginas) ?? [];
    await pedir(`Na apresentação do orçamento ${orcamento.numero}, muda o título da capa para "${MARCA} Parquinho novo".`);
    const capa = (await paginas()).find((p) => p.tipo === "capa");
    ok(capa?.tipo === "capa" && capa.titulo === `${MARCA} Parquinho novo`, `título da capa (${capa?.tipo === "capa" ? capa.titulo : "sem capa"})`);

    await pedir(`Tira a página do Ecossistema de produção da apresentação do orçamento ${orcamento.numero}.`);
    const eco = (await paginas()).find((p) => p.tipo === "ecossistema");
    ok(eco && !eco.incluir, `página do ecossistema fora do PDF (incluir=${eco?.incluir})`);

    await pedir(`Acrescenta na apresentação do orçamento ${orcamento.numero} uma página de informações adicionais com o título "Prazo de instalação" e o texto "${MARCA} A instalação leva 3 dias úteis."`);
    const todas = await paginas();
    const info = todas.findIndex((p) => p.tipo === "informacoes" && p.texto.includes(MARCA));
    const contatoPag = todas.findIndex((p) => p.tipo === "contato");
    ok(info >= 0 && (contatoPag < 0 || info === contatoPag - 1), `informações adicionais antes do Contato (página ${info + 1} de ${todas.length})`);
    ok(capa && (await paginas()).find((p) => p.tipo === "capa")?.incluir, "a capa continua como estava");

    await pedir(`Recomeça a apresentação do orçamento ${orcamento.numero} do modelo padrão.`);
    const p2 = await pendente();
    ok(p2?.ferramentaPendente === "apresentacao_orcamento", `recomeçar pede confirmação (${p2?.descricaoPendente})`);
    await pedir("sim");
    ok(!(await prisma.apresentacaoOrcamento.findUnique({ where: { orcamentoId: orcamento.id } })), "apresentação de volta ao padrão");

    // 3. Apagar uma opinião da pauta, pelo trecho.
    await pedir(`Na reunião de 16/03/2027, apaga a minha opinião do item 1 que fala da entrega própria.`);
    const opinioes = await prisma.opiniaoPauta.findMany({ where: { item: { reuniaoId: reuniao.id } }, select: { texto: true } });
    ok(opinioes.length === 1 && opinioes[0].texto.includes("Paulo"), `só a opinião da entrega própria saiu (${JSON.stringify(opinioes.map((o) => o.texto))})`);
  } finally {
    await prisma.cotacao.deleteMany({ where: { OR: [{ id: cotacao.id }, { titulo: { contains: MARCA } }] } });
    await prisma.orcamento.deleteMany({ where: { id: orcamento.id } });
    await prisma.reuniao.deleteMany({ where: { OR: [{ id: reuniao.id }, { titulo: { contains: MARCA } }] } });
    await prisma.contato.deleteMany({ where: { id: contato.id } });
    await prisma.comandoAgente.deleteMany({ where: { identificador: tg } });
    ok((await prisma.contato.count({ where: { nome: { startsWith: MARCA } } })) === 0, "nada sobrou");
    ok(!(await prisma.orcamento.findUnique({ where: { id: orcamento.id } })), "orçamento de mentira apagado");
    await prisma.$disconnect();
  }
  console.log(falhas ? `${falhas} FALHA(S)` : "TUDO OK");
  process.exit(falhas ? 1 : 0);
}

main();
