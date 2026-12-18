import { describe, expect, it } from "vitest";
import { calcularCotacao, totalDoServico, valorDaMaoDeObra, type MaoDeObraItem } from "./cotacao-precificacao";
import { mensagemResumoCotacao, type CotacaoDaCalculadora } from "./cotacao-agente";

const itens = [
  { id: "torre", quantidade: 2, custoUnitarioCentavos: 150000 },
  { id: "telhado", quantidade: 0, custoUnitarioCentavos: 80000 },
];

const patamar = { id: "s1", nome: "Montagem do patamar (assoalho)", valorCentavos: 45000, itemId: "torre" };

describe("lista de serviços da mão de obra", () => {
  it("cada serviço é o valor vezes a quantidade do item ligado", () => {
    expect(totalDoServico(patamar, itens)).toBe(90000);
    expect(totalDoServico({ ...patamar, itemId: "telhado" }, itens)).toBe(0);
    // Sem item, ou item apagado: não soma.
    expect(totalDoServico({ ...patamar, itemId: null }, itens)).toBe(0);
    expect(totalDoServico({ ...patamar, itemId: "apagado" }, itens)).toBe(0);
  });

  it("serviço desligado (pintura de escorregador que não é de fibra) não soma", () => {
    expect(totalDoServico({ ...patamar, ativo: false }, itens)).toBe(0);
    expect(totalDoServico({ ...patamar, ativo: true }, itens)).toBe(90000);
    const m: MaoDeObraItem = { label: "Mão de obra TL/Leandro", valorCentavos: 0, servicos: [patamar, { ...patamar, id: "s2", ativo: false }] };
    expect(valorDaMaoDeObra(m, itens)).toBe(90000);
  });

  it("o total da mão de obra é o avulso mais a lista", () => {
    const m: MaoDeObraItem = { label: "Mão de obra TL/Leandro", valorCentavos: 10000, servicos: [patamar] };
    expect(valorDaMaoDeObra(m, itens)).toBe(100000);
    // Sem lista (cotações antigas), fica só o digitado.
    expect(valorDaMaoDeObra({ label: "Mão de obra TL/Leandro", valorCentavos: 288200 }, itens)).toBe(288200);
  });

  it("entra no preço de venda e nos custos da cotação", () => {
    const r = calcularCotacao({
      itens,
      maoDeObra: [{ label: "Mão de obra TL/Leandro", valorCentavos: 0, servicos: [patamar] }],
      markup: 2,
      adicionalCentavos: 0,
      instalacaoPercentual: 0,
      freteKm: 0,
      fretePrecoPorKmCentavos: 0,
      impostoCentavos: 0,
    });
    expect(r.totalMateriaisCentavos).toBe(300000);
    expect(r.totalMaoDeObraCentavos).toBe(90000);
    expect(r.precoVendaCalculadoCentavos).toBe(780000);
    expect(r.totalDeCustosCentavos).toBe(390000);
  });

  it("o resumo do agente mostra a mão de obra com a lista", () => {
    const c: CotacaoDaCalculadora = {
      numero: 40,
      titulo: "Playground Escola",
      tipo: "PLAYGROUND",
      itens: [{ id: "torre", nome: "Madeira Plástica com Patamar", quantidade: 2, custoUnitarioCentavos: 150000, antecipacaoIcmsPercentual: 0, freteCentavos: 0, instalacaoCentavos: 0, markup: 1.9, impostoPercentual: 7 }],
      maoDeObra: [{ label: "Mão de obra TL/Leandro", valorCentavos: 0, servicos: [patamar] }],
      markup: 1.9,
      adicionalCentavos: 0,
      instalacaoPercentual: 0,
      freteKm: 0,
      fretePrecoPorKmCentavos: 0,
      impostoCentavos: 0,
    };
    expect(mensagemResumoCotacao(c, { base: [], hoje: "2026-12-17", link: "l" })).toContain("👷 Mão de obra: R$ 900,00");
  });
});
