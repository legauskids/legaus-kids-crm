import { describe, expect, it } from "vitest";
import { acharNaLinha, moverParaFrente, nomeArquivoCatalogo, ordenarCatalogo, tituloCatalogo } from "./catalogo-linha";

// Nomes reais da linha Pisos em 09/12/2026.
const pisos = [
  "Adesivo PU Bicomponente 5kg (A+B)",
  "Cola de contato - grama por m2",
  "Grama Euro Garden 22mm",
  "Grama Sintética Soft Grass 12mm",
  "Grama Sintética SoftGrass 20mm",
  "Piso Monolítico EPDM",
  "Piso de Borracha Ossinho",
  "Piso emborrachado - E.V.A",
  "Piso emborrachado - E.V.A alfabeto",
  "Placa de Tatame EVA",
].map((nome, i) => ({ id: `p${i}`, nome, ordemCatalogo: null as number | null }));

const nomes = (lista: { nome: string }[]) => lista.map((p) => p.nome);

describe("ordenarCatalogo", () => {
  it("sem ordem escolhida, vai por nome", () => {
    expect(nomes(ordenarCatalogo([pisos[5], pisos[0], pisos[2]]))).toEqual([pisos[0].nome, pisos[2].nome, pisos[5].nome]);
  });
  it("a ordem escolhida vem primeiro e o produto novo vai pro fim", () => {
    const lista = [
      { ...pisos[0], ordemCatalogo: 1 },
      { ...pisos[5], ordemCatalogo: 0 },
      { ...pisos[2], ordemCatalogo: null },
    ];
    expect(nomes(ordenarCatalogo(lista))).toEqual([pisos[5].nome, pisos[0].nome, pisos[2].nome]);
  });
});

describe("acharNaLinha", () => {
  it("pelo id ou pelo nome igual, sem acento nem maiúscula", () => {
    expect(nomes(acharNaLinha(pisos, "p6"))).toEqual(["Piso de Borracha Ossinho"]);
    expect(nomes(acharNaLinha(pisos, "piso monolitico epdm"))).toEqual(["Piso Monolítico EPDM"]);
  });
  it("o nome igual ganha do que só contém as palavras", () => {
    expect(nomes(acharNaLinha(pisos, "Piso emborrachado - E.V.A"))).toEqual(["Piso emborrachado - E.V.A"]);
  });
  it("pelas palavras, com plural simples", () => {
    expect(nomes(acharNaLinha(pisos, "as gramas"))).toEqual([
      "Cola de contato - grama por m2",
      "Grama Euro Garden 22mm",
      "Grama Sintética Soft Grass 12mm",
      "Grama Sintética SoftGrass 20mm",
    ]);
    expect(nomes(acharNaLinha(pisos, "grama sintética"))).toHaveLength(2);
    expect(nomes(acharNaLinha(pisos, "piso eva"))).toEqual(["Piso emborrachado - E.V.A", "Piso emborrachado - E.V.A alfabeto"]);
    expect(nomes(acharNaLinha(pisos, "tatame"))).toEqual(["Placa de Tatame EVA"]);
  });
  it("não acha nada com termo vazio ou que não existe", () => {
    expect(acharNaLinha(pisos, "  ")).toEqual([]);
    expect(acharNaLinha(pisos, "de")).toEqual([]);
    expect(acharNaLinha(pisos, "balanço")).toEqual([]);
  });
});

describe("moverParaFrente", () => {
  it("os pedidos vão pra frente na ordem dada, o resto fica como estava", () => {
    expect(moverParaFrente(["a", "b", "c", "d"], ["c", "a"])).toEqual(["c", "a", "b", "d"]);
  });
  it("ignora id repetido ou de fora", () => {
    expect(moverParaFrente(["a", "b"], ["b", "b", "x"])).toEqual(["b", "a"]);
  });
});

describe("nome do catálogo", () => {
  it("título e arquivo", () => {
    expect(tituloCatalogo("Pisos")).toBe("Catálogo Pisos");
    expect(nomeArquivoCatalogo("Linha Rotomoldados")).toBe("catalogo-linha-rotomoldados-legaus-kids.pdf");
    expect(nomeArquivoCatalogo("Mobiliário")).toBe("catalogo-mobiliario-legaus-kids.pdf");
  });
});
