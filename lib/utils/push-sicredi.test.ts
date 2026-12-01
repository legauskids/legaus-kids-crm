import { describe, expect, it } from "vitest";
import { lerBotao } from "./agente-canal";
import { botoesDeEntrada, lerPushSicredi, negocioDoAviso, pareceMovimentacao, parteDoNegocio, sugestoesDeEntrada } from "./push-sicredi";

describe("lerPushSicredi", () => {
  it("Pix enviado, notificação completa (print do Marcos, 07/10/2026)", () => {
    const texto = [
      "Você pagou um Pix no valor de R$ 0,01",
      "Marcos Zancan CPF ###.598.010-##",
      "Banco Cooperativo Sicredi S.a.",
      "07/10/2026 - 10:27:48",
      "Aproveite todas vantagens do Pix no Sicredi.",
    ].join("\n");
    expect(lerPushSicredi("Sicredi Pix", texto)).toEqual({
      direcao: "SAIDA",
      valorCentavos: 1,
      contraparte: "Marcos Zancan",
      documento: "###.598.010-##",
      banco: "Banco Cooperativo Sicredi S.a.",
      mensagem: null,
      dataHora: "2026-10-07T10:27:48",
      meio: "PIX",
    });
  });

  it("valor com milhar e CNPJ", () => {
    const texto = "Você pagou um Pix no valor de R$ 1.839,15\nNC Rotomoldagem Ltda CNPJ ##.123.456/0001-##\nBanco do Brasil S.A.\n05/10/2026 - 08:01:02";
    expect(lerPushSicredi("Sicredi Pix", texto)).toMatchObject({ valorCentavos: 183915, contraparte: "NC Rotomoldagem Ltda", documento: "##.123.456/0001-##", banco: "Banco do Brasil S.A." });
  });

  it("Pix recebido vira entrada", () => {
    const r = lerPushSicredi("Sicredi Pix", "Você recebeu um Pix no valor de R$ 6.500,00\nEscola Arco Iris CNPJ ##.111.222/0001-##\nItaú Unibanco S.A.\n06/10/2026 - 14:00:00");
    expect(r).toMatchObject({ direcao: "ENTRADA", valorCentavos: 650000, contraparte: "Escola Arco Iris" });
  });

  it("só a primeira linha (notificação recolhida): direção e valor, sem o resto", () => {
    expect(lerPushSicredi("Sicredi Pix", "Você pagou um Pix no valor de R$ 66,00")).toEqual({
      direcao: "SAIDA",
      valorCentavos: 6600,
      contraparte: null,
      documento: null,
      banco: null,
      mensagem: null,
      dataHora: null,
      meio: "PIX",
    });
  });

  it("pushes reais de 08/10/2026, como o MacroDroid mandou (título na primeira linha)", () => {
    const enviado = [
      "Sicredi Pix",
      "Você pagou um Pix no valor de R$ 0,03",
      "Marcos Zancan CPF ###.598.010-##",
      "Banco Cooperativo Sicredi S.a.",
      "08/10/2026 - 09:33:48",
      "Aproveite todas vantagens do Pix no Sicredi.",
    ].join("\n");
    expect(lerPushSicredi(null, enviado)).toMatchObject({ direcao: "SAIDA", valorCentavos: 3, contraparte: "Marcos Zancan", banco: "Banco Cooperativo Sicredi S.a.", mensagem: null, dataHora: "2026-10-08T09:33:48" });
    const recebido = [
      "Sicredi Pix",
      "Você recebeu um Pix no valor de R$ 0,02",
      "Marcos Zancan",
      "Banco Cooperativo Sicredi S.a.",
      "teste recebimento",
      "08/10/2026 - 10:11:26",
      "Aproveite todas vantagens do Pix no Sicredi.",
    ].join("\n");
    expect(lerPushSicredi(null, recebido)).toEqual({
      direcao: "ENTRADA",
      valorCentavos: 2,
      contraparte: "Marcos Zancan",
      documento: null,
      banco: "Banco Cooperativo Sicredi S.a.",
      mensagem: "teste recebimento",
      dataHora: "2026-10-08T10:11:26",
      meio: "PIX",
    });
  });

  it("banco da outra ponta com 'Crédito' no nome não vira entrada (push real de 09/10/2026)", () => {
    const texto =
      "Sicredi Pix\nVocê pagou um Pix no valor de R$ 150,00\n56.658.463 Gilvani Tozin Da Silva CNPJ 56.658.463/0001-08\nCooperativa De Crédito E Investimento Com Interação Solidária Essência - Cresol Essência\n09/10/2026 - 10:58:40\nAproveite todas vantagens do Pix no Sicredi.";
    expect(lerPushSicredi(null, texto)).toMatchObject({ direcao: "SAIDA", valorCentavos: 15000, documento: "56.658.463/0001-08" });
    const recebido = texto.replace("Você pagou", "Você recebeu");
    expect(lerPushSicredi(null, recebido)).toMatchObject({ direcao: "ENTRADA" });
  });

  it("propaganda ou aviso sem movimentação não é lido", () => {
    expect(lerPushSicredi("Sicredi", "Aproveite todas vantagens do Pix no Sicredi.")).toBeNull();
    expect(lerPushSicredi("Sicredi", "Seu limite foi atualizado para R$ 5.000,00")).toBeNull();
  });
});

describe("botoesDeEntrada e negocioDoAviso", () => {
  it("um negócio por linha, título longo cortado, 'outro negócio' e 'não é de negócio' no fim", () => {
    const b = botoesDeEntrada("av1", [{ id: "n1", titulo: "Playground Escola Arco-Íris" }, { id: "n2", titulo: "x".repeat(60) }]);
    expect(b.map((l) => l[0].dados)).toEqual(["an:av1:n1", "an:av1:n2", "ao:av1", "ax:av1"]);
    expect(b[1][0].texto.length).toBe(48);
    expect(lerBotao(b[2][0].dados)).toEqual({ tipo: "aviso-outro", avisoId: "av1" });
  });
  it("a parte do valor vai no botão sem passar do tamanho", () => {
    const b = botoesDeEntrada("av1", [{ id: "n1", titulo: "Grama Escola Tres de Maio", parte: 50 }, { id: "n2", titulo: "y".repeat(60), parte: 30 }]);
    expect(b[0][0].texto).toBe("Grama Escola Tres de Maio · 50%");
    expect(b[1][0].texto.length).toBe(48);
    expect(b[1][0].texto.endsWith("… · 30%")).toBe(true);
  });
  it("aviso respondido pré-seleciona o negócio da entrada do extrato", () => {
    const avisos = [
      { negocioId: "longe", valorCentavos: 650000, dia: "2026-10-01" },
      { negocioId: "perto", valorCentavos: 650000, dia: "2026-10-06" },
      { negocioId: "outro-valor", valorCentavos: 100, dia: "2026-10-07" },
    ];
    expect(negocioDoAviso({ dia: "2026-10-07", valorCentavos: 650000, tipo: "ENTRADA" }, avisos)).toBe("perto");
    expect(negocioDoAviso({ dia: "2026-10-20", valorCentavos: 650000, tipo: "ENTRADA" }, avisos)).toBeNull();
    expect(negocioDoAviso({ dia: "2026-10-07", valorCentavos: 650000, tipo: "SAIDA" }, avisos)).toBeNull();
  });
});

describe("sugestões de negócio pra entrada (caso de 01/12/2026)", () => {
  it("parte redonda do valor do negócio, com até R$ 1 de diferença", () => {
    expect(parteDoNegocio(254200, 508400)).toBe(50);
    expect(parteDoNegocio(508400, 508400)).toBe(100);
    expect(parteDoNegocio(597071, 1990238)).toBe(30);
    expect(parteDoNegocio(597200, 1990238)).toBeNull();
    expect(parteDoNegocio(254200, 0)).toBeNull();
    expect(parteDoNegocio(600000, 500000)).toBeNull();
  });
  it("o negócio de que o Pix é metade aparece antes dos nomes parecidos com quem pagou", () => {
    const negocios = [
      { id: "ijui", titulo: "Kidplay Escola Ijuí", valorCentavos: 0, contatoNome: null },
      { id: "sm", titulo: "Playground Santa Maria", valorCentavos: 0, contatoNome: null },
      { id: "rosa", titulo: "Playground Praça Santa Rosa", valorCentavos: 2699900, contatoNome: null },
      { id: "livramento", titulo: "Playground Santana do Livramento", valorCentavos: 1920238, contatoNome: null },
      { id: "recente", titulo: "Brinquedos Gabriela Ibirubá", valorCentavos: 0, contatoNome: null },
      { id: "tres-de-maio", titulo: "Grama Escola Tres de Maio", valorCentavos: 508400, contatoNome: "Elisete" },
    ];
    const s = sugestoesDeEntrada({ valorCentavos: 254200, pista: "Circulo De Pais E Mestres Da Escola Municipal De Educacao Infantil Santa Rita" }, negocios);
    expect(s[0]).toEqual({ id: "tres-de-maio", titulo: "Grama Escola Tres de Maio", parte: 50 });
    expect(s).toHaveLength(6);
    expect(new Set(s.map((n) => n.id)).size).toBe(6);
  });
  it("mesmo valor vem primeiro; sem pista completa com os mais recentes", () => {
    const negocios = [
      { id: "a", titulo: "A", valorCentavos: 0, contatoNome: null },
      { id: "b", titulo: "B", valorCentavos: 100000, contatoNome: null },
      { id: "c", titulo: "C", valorCentavos: 50000, contatoNome: null },
    ];
    expect(sugestoesDeEntrada({ valorCentavos: 50000, pista: "" }, negocios).map((n) => [n.id, n.parte])).toEqual([["c", 100], ["b", 50], ["a", null]]);
  });
});

describe("pareceMovimentacao (push não entendido vira aviso, 17/10/2026)", () => {
  it("valor em reais ou palavra de movimentação", () => {
    expect(pareceMovimentacao("Pix enviado com sucesso! ✅", "")).toBe(true);
    expect(pareceMovimentacao(null, "Você fez um Pix no valor de R$ 0,02")).toBe(true);
    expect(pareceMovimentacao("Venda", "Venda de R$ 10,00 no crédito")).toBe(true);
  });
  it("propaganda do app continua ignorada calada", () => {
    expect(pareceMovimentacao("InfinitePay", "Confira as novidades do app!")).toBe(false);
    expect(pareceMovimentacao("Sicredi", "Use o Pix com segurança.")).toBe(false);
  });
});
