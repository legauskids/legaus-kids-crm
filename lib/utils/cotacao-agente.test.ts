import { describe, expect, it } from "vitest";
import { pareceRespostaDeDespesa } from "./despesa-agente";
import { escolherPreco, fonteDoCusto, mensagemResumoCotacao, mesmaUnidade, totaisDaCotacao, type CotacaoDaCalculadora, type PrecoDaBase } from "./cotacao-agente";

const hoje = "2026-12-01";
const preco = (p: Partial<PrecoDaBase>): PrecoDaBase => ({
  descricao: "Piso emborrachado 15mm 50x50 preto",
  observacao: null,
  unidade: "m²",
  precoUnitarioCentavos: 8990,
  fornecedor: "Borrachas Sul",
  numero: 1,
  data: "2026-11-20",
  vencida: false,
  ...p,
});

const BASE: PrecoDaBase[] = [
  preco({}),
  preco({ fornecedor: "Piso Fácil", precoUnitarioCentavos: 7900, data: "2026-08-10", vencida: true, numero: 2 }),
  preco({ descricao: "Piso emborrachado 20mm 50x50 preto", precoUnitarioCentavos: 10900 }),
  preco({ descricao: "Escorregador duplo 3m", unidade: "un", precoUnitarioCentavos: 217680, fornecedor: "Fundisa", numero: 3 }),
];

describe("preço da base", () => {
  it("o mais recente e válido entre os mais parecidos; medida tem que bater", () => {
    expect(escolherPreco(["piso emborrachado 15mm"], BASE)?.fornecedor).toBe("Borrachas Sul");
    expect(escolherPreco(["piso emborrachado 20mm"], BASE)?.precoUnitarioCentavos).toBe(10900);
    expect(escolherPreco(["piso emborrachado 25mm"], BASE)).toBeNull();
    expect(escolherPreco(["grama sintética 20mm"], BASE)).toBeNull();
  });
  it("3 de 4 palavras vale; menos que isso, pergunta", () => {
    expect(escolherPreco(["piso emborrachado 15mm verde"], BASE)?.precoUnitarioCentavos).toBe(8990);
    expect(escolherPreco(["piso vinílico 15mm"], BASE)).toBeNull();
    expect(escolherPreco(["piso de borracha 15mm"], BASE)?.precoUnitarioCentavos).toBe(8990);
    expect(escolherPreco(["piso vinílico 15mm", "piso emborrachado 15mm"], BASE)?.precoUnitarioCentavos).toBe(8990);
  });
  it("fornecedor pedido: só os dele", () => {
    expect(escolherPreco(["piso emborrachado 15mm"], BASE, "Piso Facil")?.precoUnitarioCentavos).toBe(7900);
    expect(escolherPreco(["escorregador duplo"], BASE, "Borrachas")).toBeNull();
  });
  it("de onde veio o custo e o mais barato", () => {
    const veio = fonteDoCusto("Piso emborrachado 15mm", 8990, BASE);
    expect(veio.fonte?.fornecedor).toBe("Borrachas Sul");
    expect(veio.maisBarato?.fornecedor).toBe("Piso Fácil");
    expect(fonteDoCusto("Piso emborrachado 15mm", 9500, BASE).fonte).toBeNull();
    expect(fonteDoCusto("Grama", 4500, BASE)).toEqual({ fonte: null, maisBarato: null });
  });
  it("unidade igual escrita diferente", () => {
    expect(mesmaUnidade("m²", "m2")).toBe(true);
    expect(mesmaUnidade("un", "unid.")).toBe(true);
    expect(mesmaUnidade("m²", "rolo")).toBe(false);
    expect(mesmaUnidade(null, "rolo")).toBe(true);
  });
});

const item = (nome: string, quantidade: number, custoUnitarioCentavos: number) => ({
  nome,
  quantidade,
  custoUnitarioCentavos,
  antecipacaoIcmsPercentual: 0,
  freteCentavos: 0,
  instalacaoCentavos: 0,
  markup: 1.9,
  impostoPercentual: 7,
});

const OUTROS: CotacaoDaCalculadora = {
  numero: 12,
  titulo: "Playground Escola Arco-Íris",
  tipo: "OUTROS",
  itens: [item("Piso emborrachado 15mm", 50, 8990), item("Grama sintética 20mm", 100, 0), item("Cola PU", 2, 15000)],
  maoDeObra: [],
  markup: 1.9,
  adicionalCentavos: 0,
  instalacaoPercentual: 5,
  freteKm: 0,
  fretePrecoPorKmCentavos: 500,
  impostoCentavos: 0,
};

describe("totais e resumo da cotação", () => {
  it("Outros soma item por item, como a tela", () => {
    const t = totaisDaCotacao({ ...OUTROS, itens: [item("Piso", 50, 8990)] });
    expect(t.custoItensCentavos).toBe(449500);
    expect(t.vendaCentavos).toBe(854050);
    expect(t.impostoCentavos).toBe(59784);
    expect(t.lucroCentavos).toBe(854050 - 449500 - 59784);
  });

  it("resumo: custo com o fornecedor, sem preço pedido, valor informado, totais e link", () => {
    const m = mensagemResumoCotacao(OUTROS, { base: BASE, hoje, link: "https://crm/x", cabecalho: "criada" });
    expect(m).toContain("🧮 Cotação nº 12 criada — *Playground Escola Arco-Íris*");
    expect(m).toContain("1. Piso emborrachado 15mm — 50 m² × R$ 89,90/m² = *R$ 4.495,00*");
    expect(m).toContain('   🏭 Borrachas Sul · 20/11/2026 (há 11 dias) · "Piso emborrachado 15mm 50x50 preto"');
    expect(m).toContain("   💡 Mais barato: Piso Fácil, R$ 79,00/m² (10/08/2026)");
    expect(m).toContain("2. Grama sintética 20mm — 100 × ❓ *sem preço*");
    expect(m).toContain("3. Cola PU — 2 × R$ 150,00 = *R$ 300,00*\n   ✍️ valor informado");
    expect(m).toContain("💰 Custo dos itens: R$ 4.795,00");
    expect(m).toContain("🏷️ Preço de venda: *R$ 9.110,50* (markup 1,9)");
    expect(m).toContain("🧾 Imposto (7%):");
    expect(m).toContain("— sem os itens sem preço");
    expect(m).toContain("❓ Não achei preço na base de: 2. Grama sintética 20mm.");
    expect(m).toContain('o item 2 custa 45 o m²');
    expect(m).toContain("📂 Cadastros → Cotações: https://crm/x");
    // A trava do agente não pode achar que é resumo de despesa.
    expect(pareceRespostaDeDespesa(m)).toBe(false);
  });

  it("Playground: só os itens com quantidade e o resumo único", () => {
    const m = mensagemResumoCotacao(
      { ...OUTROS, tipo: "PLAYGROUND", itens: [item("Escorregador duplo 3m", 1, 217680), item("Caracol", 0, 450000)], maoDeObra: [{ label: "Mão de obra", valorCentavos: 100000 }] },
      { base: BASE, hoje, link: "l" },
    );
    expect(m).toContain("🧮 Cotação nº 12 — *Playground Escola Arco-Íris* (Playground)");
    expect(m).toContain("1. Escorregador duplo 3m — 1 un × R$ 2.176,80/un");
    expect(m).not.toContain("Caracol");
    expect(m).toContain("👷 Mão de obra: R$ 1.000,00");
    expect(m).toContain("🏷️ Total pro cliente:");
  });

  it("Kidplay: mão de obra de cada um, adicional, frete, instalação e imposto do resumo", () => {
    const m = mensagemResumoCotacao(
      {
        ...OUTROS,
        tipo: "KIDPLAY",
        itens: [item("Rede", 10, 2000)],
        maoDeObra: [
          { label: "Mão de obra TL", valorCentavos: 50000 },
          { label: "Mão de obra Estofador", valorCentavos: 30000 },
        ],
        adicionalCentavos: 10000,
        freteKm: 100,
        impostoCentavos: 15000,
      },
      { base: BASE, hoje, link: "l" },
    );
    expect(m).toContain("👷 Mão de obra: R$ 800,00 (TL R$ 500,00 · Estofador R$ 300,00)");
    expect(m).toContain("➕ Adicional: R$ 100,00");
    expect(m).toContain("🔧 Instalação (5%): R$ 100,00");
    expect(m).toContain("🚚 Frete (100 km × R$ 5,00): R$ 500,00");
    expect(m).toContain("🧾 Imposto: R$ 150,00");
    expect(m).toContain("🏷️ Total pro cliente: *R$ 2.600,00* (markup 1,9)");
  });
});
