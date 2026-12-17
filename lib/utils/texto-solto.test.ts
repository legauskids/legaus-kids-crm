import { describe, expect, it } from "vitest";
import { aplicarAjuste, resumoDasArtes } from "./marketing-agente";
import {
  MARGEM_STORY,
  alturaTextoEstimada,
  limparTextoSolto,
  montarArtes,
  sanitizarDadosArte,
  textoNovo,
  type DadosArte,
  type ElementoTexto,
  type FotoDoPost,
} from "./postagem-arte";

// Textos soltos sobre as imagens (pedido do Marcos de 2026-12-17:
// "principalmente em story").

const fotos: FotoDoPost[] = [{ id: "a", largura: 900, altura: 1600 }];
const artes = montarArtes({ conteudo: "ENTREGA", fotos, titulo: ["Entrega de", "Playground"], selos: ["Diversão Garantida"] });
const capa = artes.find((a) => a.formato === "FEED")!.dados;
const story = artes.find((a) => a.formato === "STORY")!.dados;

const textos = (d: DadosArte) => d.elementos.filter((e): e is ElementoTexto => e.tipo === "texto");
function ok(r: ReturnType<typeof aplicarAjuste>): DadosArte {
  if (!r.ok) throw new Error(r.erro);
  return r.dados;
}

describe("limparTextoSolto", () => {
  it("maiúscula no começo, espaços arrumados, até 4 linhas e 160 caracteres", () => {
    expect(limparTextoSolto("  agende   sua visita!  ")).toBe("Agende sua visita!");
    expect(limparTextoSolto("a\r\n\r\nb\nc\nd\ne")).toBe("A\nb\nc\nd");
    expect(limparTextoSolto("x".repeat(300))).toHaveLength(160);
    expect(limparTextoSolto("   ")).toBe("");
  });
});

describe("textoNovo — onde o texto nasce", () => {
  it("story: o primeiro acima da logo e fora da faixa dos botões, em faixa laranja centralizada", () => {
    const t = textoNovo(story, "STORY", "agende sua visita!");
    expect(t).toMatchObject({ t: "Agende sua visita!", x: 66, larg: 948, cor: "branco", fundo: "laranja", fonte: "titulo", alinhar: "centro" });
    expect(t.y).toBeGreaterThan(MARGEM_STORY);
    expect(t.y + alturaTextoEstimada(t)).toBeLessThan(1920 - MARGEM_STORY);
  });
  it("o segundo vai embaixo do primeiro se couber antes da logo; senão, em cima", () => {
    const primeiro = textoNovo(story, "STORY", "Um");
    const comUm = { ...story, elementos: [primeiro, ...story.elementos] };
    const segundo = textoNovo(comUm, "STORY", "Dois");
    const logo = story.elementos.find((e) => e.tipo === "logo")!;
    const topoLogo = logo.tipo === "logo" ? logo.base - logo.larg * (1404 / 2203) : 0;
    if (segundo.y > primeiro.y) expect(segundo.y + alturaTextoEstimada(segundo)).toBeLessThanOrEqual(topoLogo);
    else expect(segundo.y + alturaTextoEstimada(segundo)).toBeLessThanOrEqual(primeiro.y);
  });
});

describe("sanitizarDadosArte — textos soltos", () => {
  it("guarda até 3, limpa o texto, limita medidas e cores, e a logo continua por cima", () => {
    const enviados: ElementoTexto[] = [1, 2, 3, 4].map((n) => ({
      id: `x${n}`,
      tipo: "texto",
      x: 5000,
      y: -10,
      larg: 9999,
      t: ` texto ${n} `,
      tam: 500,
      cor: "roxo" as never,
      fonte: "outra" as never,
      alinhar: "torto" as never,
      fundo: "laranja",
    }));
    const r = sanitizarDadosArte(story, { ...story, elementos: [...story.elementos, ...enviados] }, ["a"]);
    const t = textos(r);
    expect(t).toHaveLength(3);
    expect(t[0]).toMatchObject({ id: "texto1", t: "Texto 1", larg: 1016, x: 64, y: 0, tam: 120, cor: "branco", fonte: "titulo", alinhar: "centro", fundo: "laranja" });
    expect(r.elementos.at(-1)?.tipo).toBe("logo");
  });
  it("letra da mesma cor da faixa troca pra uma que aparece; texto vazio some", () => {
    const base = textoNovo(story, "STORY", "Oi");
    const r = sanitizarDadosArte(story, { ...story, elementos: [...story.elementos, { ...base, cor: "branco", fundo: "branco" }, { ...base, t: "  " }] }, ["a"]);
    expect(textos(r)).toHaveLength(1);
    expect(textos(r)[0]).toMatchObject({ cor: "escuro", fundo: "branco" });
  });
  it("sem fundo continua sem fundo", () => {
    const { fundo: _, ...semFundo } = textoNovo(capa, "FEED", "Sombra");
    void _;
    const r = sanitizarDadosArte(capa, { ...capa, elementos: [...capa.elementos, semFundo] }, ["a"]);
    expect(textos(r)[0].fundo).toBeUndefined();
  });
});

describe("aplicarAjuste — texto solto pelo assistente", () => {
  it("cria com o texto ditado, muda cor, faixa, fonte e posição, e tira", () => {
    const criado = aplicarAjuste(story, "STORY", { elemento: "texto1", texto: "agende sua visita!" }, fotos);
    expect(criado.ok && criado.feito).toContain('pôs o texto 1 "Agende sua visita!"');
    const d = ok(criado);
    expect(d.elementos.at(-1)?.tipo).toBe("logo");

    const mudado = aplicarAjuste(d, "STORY", { elemento: "texto1", cor: "laranja", fundo: "nenhum", fonte: "texto", dy: -100, tam: 72 }, fotos);
    expect(mudado.ok && mudado.feito).toMatch(/cor branco→laranja.*faixa laranja→nenhuma.*fonte titulo→texto/);
    const t = textos(ok(mudado))[0];
    expect(t).toMatchObject({ cor: "laranja", fonte: "texto", tam: 72, y: textos(d)[0].y - 100 });
    expect(t.fundo).toBeUndefined();

    const sem = ok(aplicarAjuste(ok(mudado), "STORY", { elemento: "texto1", remover: true }, fotos));
    expect(textos(sem)).toHaveLength(0);
  });
  it("centraliza a caixa e pede o texto pra criar", () => {
    const d = ok(aplicarAjuste(story, "STORY", { elemento: "texto1", texto: "Oi", larg: 500, centralizar: true }, fotos));
    expect(textos(d)[0]).toMatchObject({ larg: 500, x: 290, alinhar: "centro" });
    expect(aplicarAjuste(story, "STORY", { elemento: "texto1", tam: 40 }, fotos).ok).toBe(false);
  });
  it("com 3 textos, texto3 muda o que já existe (não nasce um 4º)", () => {
    let d = story;
    for (const n of [1, 2, 3]) d = ok(aplicarAjuste(d, "STORY", { elemento: `texto${n}` as "texto1", texto: `Frase ${n}` }, fotos));
    const quarto = aplicarAjuste(d, "STORY", { elemento: "texto3", texto: "Outra" }, fotos);
    expect(quarto.ok).toBe(true); // texto3 existe: muda o texto dele
    expect(textos(ok(quarto)).map((t) => t.t)).toEqual(["Frase 1", "Frase 2", "Outra"]);
  });
  it("o resumo das artes mostra os textos pro assistente", () => {
    const d = ok(aplicarAjuste(story, "STORY", { elemento: "texto1", texto: "Agende sua visita!" }, fotos));
    const [r] = resumoDasArtes([{ ordem: 0, formato: "STORY", dados: d }], fotos);
    expect(r.textos).toEqual([expect.objectContaining({ elemento: "texto1", texto: "Agende sua visita!", faixa: "laranja", fonte: "titulo" })]);
  });
});
