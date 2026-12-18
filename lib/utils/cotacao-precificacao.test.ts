import { describe, expect, it } from "vitest";
import { calcularCotacao, flangeParaAjustar, flangesDosTubos, quantidadeDeTorres, totalDoServico, valorDaMaoDeObra, type MaoDeObraItem } from "./cotacao-precificacao";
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

  it("instalação por torre e imposto em % do total (Playground novo)", () => {
    const base = {
      itens: [
        { id: "torre", secao: "Torre", nome: "Madeira Plástica com Patamar", quantidade: 3, custoUnitarioCentavos: 100000 },
        // Telhado vai em cima da torre: não conta como torre.
        { id: "telhado", secao: "Torre", nome: "Telhado com Ferro", quantidade: 3, custoUnitarioCentavos: 0 },
      ],
      maoDeObra: [],
      markup: 2,
      adicionalCentavos: 0,
      instalacaoPercentual: 5,
      freteKm: 10,
      fretePrecoPorKmCentavos: 500,
      impostoCentavos: 99999,
    };
    expect(quantidadeDeTorres(base.itens)).toBe(3);
    const r = calcularCotacao({ ...base, instalacaoPorTorreCentavos: 70000, impostoPercentual: 7 });
    // venda 3.000 × 2 = 6.000; instalação 3 × 700 = 2.100; frete 50; total 8.150
    expect(r.torres).toBe(3);
    expect(r.valorInstalacaoCentavos).toBe(210000);
    expect(r.totalCentavos).toBe(815000);
    // imposto 7% de 8.150 = 570,50 — no lugar do digitado, e descontado do resultado
    expect(r.impostoCentavos).toBe(57050);
    expect(r.totalDeCustosCentavos).toBe(300000 + 57050 + 5000);
    expect(r.resultadoCentavos).toBe(815000 - 362050);
    // Cotação antiga (campos nulos): % de instalação e imposto digitado, como antes.
    const antiga = calcularCotacao({ ...base, instalacaoPorTorreCentavos: null, impostoPercentual: null });
    expect(antiga.valorInstalacaoCentavos).toBe(30000);
    expect(antiga.impostoCentavos).toBe(99999);
  });

  it("preço pelo resultado líquido: instalação é custo e sobram 30% depois de tudo", () => {
    const entrada = {
      itens: [
        { id: "torre", secao: "Torre", nome: "Madeira Plástica com Patamar", quantidade: 3, custoUnitarioCentavos: 100000 },
        { id: "telhado", secao: "Torre", nome: "Telhado com Ferro", quantidade: 3, custoUnitarioCentavos: 0 },
      ],
      maoDeObra: [],
      markup: 1.9,
      adicionalCentavos: 0,
      instalacaoPercentual: 5,
      instalacaoPorTorreCentavos: 70000,
      freteKm: 10,
      fretePrecoPorKmCentavos: 500,
      impostoCentavos: 0,
      impostoPercentual: 7,
      resultadoPercentual: 30,
    };
    const r = calcularCotacao(entrada);
    // custos sem imposto: material 3.000 + instalação 2.100 + frete 50 = 5.150; ÷ (1 − 30% − 7%) = 8.174,60
    expect(r.valorInstalacaoCentavos).toBe(210000);
    expect(r.precoVendaCalculadoCentavos).toBe(817460);
    expect(r.totalCentavos).toBe(817460);
    expect(r.impostoCentavos).toBe(57222);
    // A instalação entra nos custos (não é somada ao preço por fora).
    expect(r.totalDeCustosCentavos).toBe(300000 + 210000 + 5000 + 57222);
    expect(r.resultadoCentavos).toBe(245238);
    expect(r.percentualLucro).toBeCloseTo(30, 2);
    expect(r.markupEquivalente).toBeCloseTo(817460 / 300000, 6);
    expect(r.resultadoImpossivel).toBe(false);

    // O adicional mexe no total e o resultado mostra o efeito (desconto de R$ 100 → abaixo de 30%).
    const comDesconto = calcularCotacao({ ...entrada, adicionalCentavos: -10000 });
    expect(comDesconto.totalCentavos).toBe(807460);
    expect(comDesconto.percentualLucro).toBeLessThan(30);
    expect(comDesconto.resultadoCentavos).toBe(807460 - (300000 + 210000 + 5000 + Math.round(807460 * 0.07)));

    // Resultado + imposto ≥ 100%: não há preço que feche.
    const impossivel = calcularCotacao({ ...entrada, resultadoPercentual: 93 });
    expect(impossivel.resultadoImpossivel).toBe(true);
    expect(impossivel.precoVendaCalculadoCentavos).toBe(0);

    // Sem resultado desejado (todas as cotações de antes): o markup continua mandando.
    expect(calcularCotacao({ ...entrada, resultadoPercentual: null }).precoVendaCalculadoCentavos).toBe(570000);
  });

  it("regra das flanges: 2 por tubo de ligação", () => {
    const itens = [
      { id: "reto", secao: "Conexão", nome: "Tubo Reto", quantidade: 1 },
      { id: "curvo", secao: "Conexão", nome: "Tubo Curvo", quantidade: 1 },
      { id: "flange", secao: "Conexão", nome: "Flange Unidade", quantidade: 0 },
      // Escorregador Tubo é descida, não tubo de ligação.
      { id: "tobogã", secao: "Descidas", nome: "Escorregador Tubo", quantidade: 1 },
      { id: "ponte", secao: "Conexão", nome: "Ponte Reta", quantidade: 1 },
    ];
    expect(flangesDosTubos(itens)).toBe(4);
    // Mexeu num tubo: a flange vai pra 2 por tubo.
    expect(flangeParaAjustar(itens, [itens[0]])).toEqual({ flange: itens[2], quantidade: 4 });
    // Mexeu em outra coisa: a flange fica como está (pode ter sido ajustada à mão).
    expect(flangeParaAjustar(itens, [itens[3], itens[4]])).toBeNull();
    // Já certa: nada a mudar.
    expect(flangeParaAjustar(itens.map((i) => (i.id === "flange" ? { ...i, quantidade: 4 } : i)), [itens[0]])).toBeNull();
    // Tubo zerado: flange zera.
    const semTubo = itens.map((i) => (i.id === "reto" || i.id === "curvo" ? { ...i, quantidade: 0 } : i.id === "flange" ? { ...i, quantidade: 4 } : i));
    expect(flangeParaAjustar(semTubo, [semTubo[0]])?.quantidade).toBe(0);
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
