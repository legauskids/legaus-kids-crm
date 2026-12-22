import { describe, expect, it } from "vitest";
import {
  contaParaOExtrato,
  dataDoLancamento,
  mesmaContaBancaria,
  paresComLancamentosManuais,
  saldoDaConta,
  validarLancamento,
} from "./contas-financeiras";
import { parseOfx } from "./ofx-parser";

describe("dataDoLancamento", () => {
  it("grava ao meio-dia de Brasília, no mesmo dia", () => {
    expect(dataDoLancamento("2026-12-21").toISOString()).toBe("2026-12-21T15:00:00.000Z");
  });
  it("recusa data que não existe", () => {
    expect(() => dataDoLancamento("2026-02-30")).toThrow("Data inválida.");
    expect(() => dataDoLancamento("21/12/2026")).toThrow("Data inválida.");
  });
});

describe("saldoDaConta", () => {
  it("soma as entradas e tira as saídas do saldo inicial", () => {
    expect(
      saldoDaConta(0, [
        { tipo: "ENTRADA", valorCentavos: 2422500 },
        { tipo: "SAIDA", valorCentavos: 300000 },
      ]),
    ).toBe(2122500);
    expect(saldoDaConta(10000, [])).toBe(10000);
  });
});

describe("validarLancamento", () => {
  const base = { tipo: "ENTRADA" as const, dia: "2026-12-21", valorCentavos: 2422500, descricao: "  Recebimento   KidPlay Argentina " };
  it("limpa a descrição", () => {
    expect(validarLancamento(base, "2026-12-21")).toBe("Recebimento KidPlay Argentina");
  });
  it("recusa valor zero, data no futuro e descrição vazia", () => {
    expect(() => validarLancamento({ ...base, valorCentavos: 0 }, "2026-12-21")).toThrow("valor maior que zero");
    expect(() => validarLancamento({ ...base, dia: "2026-12-22" }, "2026-12-21")).toThrow("depois de hoje");
    expect(() => validarLancamento({ ...base, descricao: "   " }, "2026-12-21")).toThrow("descrição");
  });
});

describe("mesmaContaBancaria", () => {
  it("ignora máscara, zeros à esquerda e o dígito grudado", () => {
    expect(mesmaContaBancaria("12345-6", "0000123456")).toBe(true);
    expect(mesmaContaBancaria("12345", "123456")).toBe(true);
    expect(mesmaContaBancaria("12345", "99999")).toBe(false);
    expect(mesmaContaBancaria(null, "12345")).toBe(false);
  });
});

describe("paresComLancamentosManuais", () => {
  const dia = (d: string) => new Date(`${d}T12:00:00-03:00`);
  it("reconhece o lançamento manual de mesmo valor até 3 dias depois", () => {
    const pares = paresComLancamentosManuais(
      [
        { indice: 0, data: dia("2026-12-22"), tipo: "ENTRADA", valorCentavos: 300000 },
        { indice: 1, data: dia("2026-12-22"), tipo: "SAIDA", valorCentavos: 300000 },
      ],
      [{ id: "m1", data: dia("2026-12-21"), tipo: "ENTRADA", valorCentavos: 300000 }],
    );
    expect([...pares]).toEqual([[0, "m1"]]);
  });
  it("não casa fora da janela nem com valor diferente", () => {
    const manuais = [{ id: "m1", data: dia("2026-12-21"), tipo: "ENTRADA" as const, valorCentavos: 300000 }];
    expect(paresComLancamentosManuais([{ indice: 0, data: dia("2026-12-26"), tipo: "ENTRADA", valorCentavos: 300000 }], manuais).size).toBe(0);
    expect(paresComLancamentosManuais([{ indice: 0, data: dia("2026-12-21"), tipo: "ENTRADA", valorCentavos: 300001 }], manuais).size).toBe(0);
  });
  it("cada manual casa com uma linha só, a mais próxima", () => {
    const pares = paresComLancamentosManuais(
      [
        { indice: 0, data: dia("2026-12-24"), tipo: "ENTRADA", valorCentavos: 300000 },
        { indice: 1, data: dia("2026-12-21"), tipo: "ENTRADA", valorCentavos: 300000 },
      ],
      [{ id: "m1", data: dia("2026-12-21"), tipo: "ENTRADA", valorCentavos: 300000 }],
    );
    expect([...pares]).toEqual([[1, "m1"]]);
  });
});

describe("parseOfx — conta do extrato", () => {
  it("lê banco, agência e número da conta", () => {
    const ofx = `<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKACCTFROM>
<BANKID>748
<BRANCHID>0101
<ACCTID>123456
<ACCTTYPE>CHECKING
</BANKACCTFROM><BANKTRANLIST>
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20261221
<TRNAMT>3000.00
<FITID>abc
<MEMO>DEPOSITO
</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
    const extrato = parseOfx(ofx);
    expect(extrato.conta).toEqual({ bancoId: "748", agencia: "0101", numero: "123456" });
    expect(extrato.transacoes).toHaveLength(1);
  });
  it("sem o bloco da conta, fica tudo vazio", () => {
    expect(parseOfx("<STMTTRN><DTPOSTED>20261221<TRNAMT>-1.00</STMTTRN>").conta).toEqual({ bancoId: null, agencia: null, numero: null });
  });
});

describe("contaParaOExtrato", () => {
  const sicredi = { id: "s", nome: "Sicredi (Goldlog)", banco: "Sicredi", numeroConta: null };
  const infinite = { id: "i", nome: "InfinitePay Legaus", banco: "InfinitePay", numeroConta: "777" };
  const contas = [sicredi, infinite];
  it("usa a escolhida", () => {
    expect(contaParaOExtrato(contas, { bancoId: "748", numero: "123" }, "i")).toEqual({ conta: infinite, motivo: "escolhida" });
  });
  it("recusa a escolhida quando o número é de outra conta", () => {
    expect(() => contaParaOExtrato(contas, { bancoId: null, numero: "777" }, "s")).toThrow("é da conta InfinitePay Legaus");
  });
  it("acha pelo número, depois pelo banco, depois a primeira", () => {
    expect(contaParaOExtrato(contas, { bancoId: "748", numero: "0777" }).motivo).toBe("numero");
    expect(contaParaOExtrato(contas, { bancoId: "0748", numero: "123" })).toEqual({ conta: sicredi, motivo: "banco" });
    expect(contaParaOExtrato([infinite, sicredi], { bancoId: null, numero: null })).toEqual({ conta: infinite, motivo: "padrao" });
  });
});
