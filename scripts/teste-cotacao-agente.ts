// Base de preços e cotação da calculadora pelo agente (pedido de 2026-12-01):
// cadastrar e editar preços de fornecedor na tela, montar a cotação com o
// custo da base, item sem preço pedido de volta, ajustar (valor informado,
// tirar, incluir, markup) e o resumo. Com --com-ia, a IA de verdade monta a
// cotação, completa o valor que faltava e pede o resumo no WhatsApp (com a
// Dani, que não tem WhatsApp gravado: nada é mandado). Apaga tudo o que cria
// e devolve a numeração.
// Rodar:
// node --dns-result-order=ipv4first node_modules/tsx/dist/cli.mjs --conditions=react-server --env-file=.env scripts/teste-cotacao-agente.ts [--com-ia]
import { prisma } from "@/lib/db";
import { processarComandoAgente } from "@/lib/server/agente";
import { ajustarCotacaoDoAgente, criarCotacaoDoAgente, resumoCotacaoDoAgente } from "@/lib/server/cotacoes-agente";
import { salvarCotacaoFornecedorManual } from "@/lib/server/cotacoes-fornecedores";
import { validarCotacaoManual, type CotacaoManual } from "@/lib/utils/cotacao-fornecedor";

// Só o Telegram é de mentira; a IA (--com-ia) passa.
const fetchReal = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof fetch>[0], init?: RequestInit) =>
  String(url).includes("api.telegram.org") ? new Response(JSON.stringify({ ok: true, result: {} })) : fetchReal(url, init)) as typeof fetch;

const COM_IA = process.argv.includes("--com-ia");
// Palavra com número: na busca da base ela tem que bater exata, então só acha os itens do teste.
const MARCA = `Tca${Date.now() % 100000}`;
const tg = `tg:TESTE-CA-${MARCA}`;
let falhas = 0;
const ok = (c: unknown, m: string) => {
  console.log(`${c ? "ok  " : "FALHOU"} ${m}`);
  if (!c) falhas++;
};

function manual(itens: CotacaoManual["itens"]): CotacaoManual {
  return { titulo: null, fornecedorNome: `${MARCA} Borrachas`, data: "2026-11-28", validade: "2026-12-28", frete: "CIF", prazoEntrega: null, pagamento: null, impostos: "IPI incluso", observacoes: null, totalCentavos: null, itens };
}

async function main() {
  const marcos = await prisma.user.findFirstOrThrow({ where: { isAdmin: true, telegramId: { not: null } }, select: { id: true } });
  const inicio = new Date();
  // A IA tira a marca do teste dos nomes ("Parque Teste"): as cotações dela são achadas pela hora e pelo nome.
  const daIa = { criadoEm: { gte: inicio }, titulo: { contains: "Parque Teste" } };
  const antes = { cotacoes: await prisma.cotacao.count(), fornecedores: await prisma.cotacaoFornecedor.count(), mensagens: await prisma.mensagem.count({ where: { texto: { contains: MARCA } } }) };
  console.log("antes:", antes);

  try {
    // 1. Preços cadastrados na tela: o fornecedor entra no cadastro.
    const v1 = validarCotacaoManual(
      manual([
        { descricao: `${MARCA} piso emborrachado 15mm 50x50`, unidade: "m²", quantidade: null, precoUnitarioCentavos: 8990 },
        { descricao: `${MARCA} escorregador duplo 3m`, unidade: "un", quantidade: null, precoUnitarioCentavos: 217680 },
      ]),
    );
    if ("erro" in v1) throw new Error(v1.erro);
    const salva = await salvarCotacaoFornecedorManual({ dados: v1.dados, usuarioId: marcos.id });
    const c1 = await prisma.cotacaoFornecedor.findUniqueOrThrow({ where: { id: salva.id }, include: { itens: { orderBy: { ordem: "asc" } }, fornecedor: true } });
    ok(c1.origem === "MANUAL" && c1.itens.length === 2 && c1.fornecedor?.tipo === "FORNECEDOR" && c1.titulo.startsWith(`${MARCA} Borrachas · ${MARCA} piso`), `cadastro na tela: ${c1.titulo}`);

    // 2. Editar na tela: troca os itens, mantém o número.
    const v2 = validarCotacaoManual({
      ...manual([
        { descricao: `${MARCA} piso emborrachado 15mm 50x50`, unidade: "m²", quantidade: null, precoUnitarioCentavos: 9500 },
        { descricao: `${MARCA} escorregador duplo 3m`, unidade: "un", quantidade: null, precoUnitarioCentavos: 217680 },
      ]),
      titulo: c1.titulo,
    });
    if ("erro" in v2) throw new Error(v2.erro);
    const editada = await salvarCotacaoFornecedorManual({ id: salva.id, dados: v2.dados, usuarioId: marcos.id });
    const c2 = await prisma.cotacaoFornecedor.findUniqueOrThrow({ where: { id: salva.id }, include: { itens: { orderBy: { ordem: "asc" } } } });
    ok(editada.numero === salva.numero && c2.itens.length === 2 && c2.itens[0].precoUnitarioCentavos === 9500 && c2.fornecedorId === c1.fornecedorId, "editar troca o preço e mantém número e fornecedor");

    // 3. Cotação com o custo da base; o que não tem preço fica pedido; o valor dito vale.
    const r3 = await criarCotacaoDoAgente({
      titulo: `${MARCA} Playground Escola`,
      itens: [
        { descricao: `${MARCA} piso emborrachado 15mm`, quantidade: 50, unidade: "m²" },
        { descricao: `${MARCA} grama sintética 20mm`, quantidade: 100, unidade: "m²" },
        { descricao: `${MARCA} escorregador duplo`, quantidade: 2, unidade: "rolo" },
        { descricao: `${MARCA} cola PU`, quantidade: 3, custoUnitario: 150 },
      ],
      usuarioId: marcos.id,
    });
    const cot = await prisma.cotacao.findUniqueOrThrow({ where: { id: r3.cotacaoId! }, include: { itens: { orderBy: { ordem: "asc" } } } });
    ok(cot.tipo === "OUTROS" && cot.itens.map((i) => i.custoUnitarioCentavos).join() === "9500,0,217680,15000", `custos: ${cot.itens.map((i) => i.custoUnitarioCentavos).join()}`);
    ok(cot.itens.every((i) => i.markup === 1.9 && i.impostoPercentual === 7), "markup 1,9 e imposto 7% em todos");
    ok(r3.mensagem.includes(`🏭 ${MARCA} Borrachas · 28/11/2026`) && r3.mensagem.includes("✍️ valor informado"), "resumo diz de onde veio cada custo");
    ok(r3.mensagem.includes(`❓ Não achei preço na base de: 2. ${MARCA} grama sintética 20mm.`), "pede o preço que falta");
    ok(r3.mensagem.includes("o preço da base é por un, e a quantidade pedida está em rolo"), "avisa unidade diferente");

    // 4. Ajustar: valor informado, tirar, incluir (sem preço), markup de todos.
    const r4 = await ajustarCotacaoDoAgente({
      usuarioId: marcos.id,
      itens: [{ item: 2, custoUnitario: 45 }, { item: 4, remover: true }],
      adicionarItens: [{ descricao: `${MARCA} banco de concreto`, quantidade: 2 }],
      markup: 2,
    });
    const aj = await prisma.cotacao.findUniqueOrThrow({ where: { id: cot.id }, include: { itens: { orderBy: { ordem: "asc" } } } });
    ok(aj.itens.map((i) => `${i.nome.replace(`${MARCA} `, "")}:${i.custoUnitarioCentavos}`).join("|") === "piso emborrachado 15mm:9500|grama sintética 20mm:4500|escorregador duplo:217680|banco de concreto:0", `ajuste: ${aj.itens.map((i) => i.custoUnitarioCentavos).join()}`);
    ok(aj.itens.every((i) => i.markup === 2), "markup 2 em todos, inclusive no novo");
    ok(r4.mensagem.startsWith(`✏️ Cotação nº ${cot.numero} atualizada`) && r4.mensagem.includes(`4. ${MARCA} banco de concreto`) && r4.mensagem.includes("❓ Não achei preço"), "resumo atualizado pede o preço do novo");
    const r4b = await ajustarCotacaoDoAgente({ usuarioId: marcos.id, numero: cot.numero, itens: [{ item: 9, custoUnitario: 1 }] });
    ok(r4b.mensagem.includes("⚠️ Não tem item 9 na cotação (vai de 1 a 4)."), "item que não existe avisa");

    // 5. Resumo pelo número e pelo nome.
    ok((await resumoCotacaoDoAgente({ usuarioId: marcos.id, numero: cot.numero })).mensagem.startsWith(`🧮 Cotação nº ${cot.numero} — *${MARCA} Playground Escola*`), "resumo pelo número");
    ok((await resumoCotacaoDoAgente({ usuarioId: marcos.id, termo: `${MARCA} Playground` })).cotacaoId === cot.id, "resumo pelo nome");

    if (COM_IA) {
      // 6. A IA monta a cotação: o custo vem da base e o que falta é pedido.
      const pedido = `Faz uma cotação pro ${MARCA} Parque Teste: 40 m² de ${MARCA} piso emborrachado 15mm, 80 m² de ${MARCA} grama sintética 20mm e 1 ${MARCA} escorregador duplo.`;
      const r6 = await processarComandoAgente({ texto: pedido, origem: "TELEGRAM", identificador: tg, usuarioId: marcos.id });
      const nova = await prisma.cotacao.findFirst({ where: daIa, include: { itens: { orderBy: { ordem: "asc" } } }, orderBy: { criadoEm: "desc" } });
      ok(nova && nova.itens.length === 3, `IA criou a cotação com 3 itens (${nova?.itens.map((i) => `${i.nome}:${i.custoUnitarioCentavos}`).join(" | ")})`);
      const custos = new Map(nova?.itens.map((i) => [i.nome.toLowerCase().includes("grama") ? "grama" : i.nome.toLowerCase().includes("piso") ? "piso" : "escorregador", i.custoUnitarioCentavos]));
      ok(custos.get("piso") === 9500 && custos.get("grama") === 0 && custos.get("escorregador") === 217680, "custos da base; grama sem preço (não inventou)");
      ok(r6.resposta.includes("❓ Não achei preço na base"), `resposta pede o preço: ${r6.resposta.split("\n")[0]}`);

      // 7. O valor que faltava, dito depois.
      const r7 = await processarComandoAgente({ texto: "A grama custa 38 reais o metro.", origem: "TELEGRAM", identificador: tg, usuarioId: marcos.id });
      const completa = nova ? await prisma.cotacao.findUniqueOrThrow({ where: { id: nova.id }, include: { itens: true } }) : null;
      ok(completa?.itens.find((i) => i.nome.toLowerCase().includes("grama"))?.custoUnitarioCentavos === 3800, `valor dito completa a cotação: ${r7.resposta.split("\n")[0]}`);

      // 8. Resumo no WhatsApp pedido pelo Telegram — com a Dani, sem WhatsApp gravado: não manda nada, avisa.
      const dani = await prisma.user.findFirst({ where: { isAdmin: false }, select: { id: true, canaisAgente: true } });
      if (dani && nova) {
        const r8 = await processarComandoAgente({ texto: `Manda o resumo da cotação ${nova.numero} no meu WhatsApp.`, origem: "TELEGRAM", identificador: `${tg}d`, usuarioId: dani.id });
        ok(r8.resposta.includes(`Cotação nº ${nova.numero}`) && r8.resposta.includes("Não mandei no WhatsApp"), `resumo com envio pro WhatsApp tentado: ${r8.resposta.split("\n").at(-1)}`);
      }
    }
  } finally {
    const cotacoes = await prisma.cotacao.deleteMany({ where: { OR: [{ titulo: { contains: MARCA } }, daIa] } });
    const fornecedores = await prisma.cotacaoFornecedor.deleteMany({ where: { fornecedorNome: { startsWith: MARCA } } });
    const contatos = await prisma.contato.deleteMany({ where: { nome: { startsWith: MARCA } } });
    const comandos = await prisma.comandoAgente.deleteMany({ where: { identificador: { startsWith: tg } } });
    // A numeração volta pra seguir a última que sobrou.
    await prisma.$executeRaw`SELECT setval(pg_get_serial_sequence('"Cotacao"', 'numero'), COALESCE((SELECT MAX(numero) FROM "Cotacao"), 1), (SELECT COUNT(*) > 0 FROM "Cotacao"))`;
    await prisma.$executeRaw`SELECT setval(pg_get_serial_sequence('"CotacaoFornecedor"', 'numero'), COALESCE((SELECT MAX(numero) FROM "CotacaoFornecedor"), 1), (SELECT COUNT(*) > 0 FROM "CotacaoFornecedor"))`;
    const depois = { cotacoes: await prisma.cotacao.count(), fornecedores: await prisma.cotacaoFornecedor.count(), mensagens: await prisma.mensagem.count({ where: { texto: { contains: MARCA } } }) };
    console.log(`limpeza: ${cotacoes.count} cotações, ${fornecedores.count} cotações de fornecedor, ${contatos.count} fornecedores, ${comandos.count} comandos; depois:`, depois);
    ok(depois.cotacoes === antes.cotacoes && depois.fornecedores === antes.fornecedores, "nada sobrou");
    ok(depois.mensagens === 0, "nenhuma mensagem de WhatsApp mandada");
    await prisma.$disconnect();
  }
  console.log(falhas ? `${falhas} FALHA(S)` : "TUDO OK");
  process.exit(falhas ? 1 : 0);
}

main();
