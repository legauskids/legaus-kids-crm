import { describe, expect, it } from "vitest";
import { lerNumerosDeCotacao, nomeArquivoDasCotacoes, produtoDaCotacao } from "./pdf-cotacoes";

describe("lerNumerosDeCotacao", () => {
  it("lê a lista na ordem e sem repetir", () => {
    expect(lerNumerosDeCotacao("56, 57,58,60 ,55,57")).toEqual([56, 57, 58, 60, 55]);
  });
  it("recusa vazio ou o que não é número", () => {
    expect(lerNumerosDeCotacao(null)).toBeNull();
    expect(lerNumerosDeCotacao("")).toBeNull();
    expect(lerNumerosDeCotacao("56,abc")).toBeNull();
    expect(lerNumerosDeCotacao("56,-1")).toBeNull();
  });
});

describe("produtoDaCotacao", () => {
  const produtos = [
    { id: "a", nome: "Playground PL-002", codigo: "PL-002" },
    { id: "b", nome: "Playground PL-010", codigo: "PL-010" },
    { id: "c", nome: "Gangorra Dupla", codigo: "GA-01" },
  ];
  it("acha pelo mesmo nome, sem ligar pra maiúscula e espaço", () => {
    expect(produtoDaCotacao("  playground   pl-010 ", produtos)?.id).toBe("b");
  });
  it("acha pelo código do título quando o nome é outro", () => {
    expect(produtoDaCotacao("Cotação PL002 revisada", produtos)?.id).toBe("a");
  });
  it("não chuta: sem produto ou com dois do mesmo nome", () => {
    expect(produtoDaCotacao("Playground PL-099", produtos)).toBeNull();
    expect(produtoDaCotacao("Playground PL-002", [...produtos, { id: "d", nome: "Playground PL-002", codigo: null }])).toBeNull();
  });
});

describe("nomeArquivoDasCotacoes", () => {
  it("dá nome pelo tipo quando todas são iguais", () => {
    expect(nomeArquivoDasCotacoes(["PLAYGROUND", "PLAYGROUND"])).toBe("playgrounds-legaus-kids.pdf");
    expect(nomeArquivoDasCotacoes(["PLAYGROUND", "KIDPLAY"])).toBe("produtos-legaus-kids.pdf");
  });
});
