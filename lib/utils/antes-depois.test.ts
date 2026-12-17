import { describe, expect, it } from "vitest";
import { dividirArte, resumoDasArtes } from "./marketing-agente";
import {
  LOGO_PROPORCAO,
  MARGEM_STORY,
  alturaTextoEstimada,
  caixasDaDivisao,
  divisaoDaArte,
  dividirFotos,
  montarArtes,
  rotulosAntesDepois,
  sanitizarDadosArte,
  textoNovo,
  type AlvoFoto,
  type DadosArte,
  type ElementoLogo,
  type ElementoTexto,
  type FotoDoPost,
} from "./postagem-arte";

// Antes e depois (pedido do Marcos de 2026-12-17: "arte com 2 fotos lado a
// lado (antes/depois) nos posts"): a arte divide em 2 fotos lado a lado ou
// empilhadas, com os textos "Antes" e "Depois".

const fotos: FotoDoPost[] = [
  { id: "a", largura: 1200, altura: 1600 },
  { id: "b", largura: 1200, altura: 1600 },
  { id: "c", largura: 1600, altura: 1200 },
  { id: "v", largura: 1080, altura: 1920, video: true },
];
const ids = fotos.map((f) => f.id);
const videos = ["v"];
const story = montarArtes({ conteudo: "INSTALACAO", fotos: fotos.slice(0, 2), titulo: ["Instalação de", "Grama"], selos: [] })[0].dados;
const textos = (d: DadosArte) => d.elementos.filter((e): e is ElementoTexto => e.tipo === "texto");
const topoDaLogo = (d: DadosArte) => {
  const logo = d.elementos.find((e): e is ElementoLogo => e.tipo === "logo")!;
  return logo.base - logo.larg * LOGO_PROPORCAO;
};

describe("caixasDaDivisao", () => {
  it("lado a lado: duas colunas iguais com o espaço do padrão entre elas", () => {
    expect(caixasDaDivisao(1080, 1920, "lado")).toEqual([
      [32, 32, 532, 1888],
      [548, 32, 1048, 1888],
    ]);
  });
  it("empilhadas são as mesmas caixas dos slides do carrossel", () => {
    const artes = montarArtes({ conteudo: "ENTREGA", fotos: fotos.slice(0, 3), titulo: ["Entrega de", "Playground"], selos: [] });
    const slide = artes.find((a) => a.formato === "FEED" && a.dados.fotos.length === 2)!.dados;
    expect(slide.fotos.map((f) => f.box)).toEqual(caixasDaDivisao(1080, 1350, "empilhadas"));
    expect(divisaoDaArte(slide)).toBe("empilhadas");
    expect(divisaoDaArte(artes[0].dados)).toBe("uma");
  });
});

describe("dividirFotos e rotulosAntesDepois", () => {
  const alvo: AlvoFoto = [0.2, 0.3, 0.8, 0.9];
  const base: DadosArte = { ...story, fotos: [{ ...story.fotos[0], fx: 0.4, alvo }] };

  it("a 1ª foto fica à esquerda com o ponto focal e o alvo; o zoom volta a 1", () => {
    const d = dividirFotos({ ...base, fotos: [{ ...base.fotos[0], zoom: 0.6 }] }, "STORY", "lado", ["a", "b"]);
    expect(divisaoDaArte(d)).toBe("lado");
    expect(d.fotos[0]).toMatchObject({ imagemId: "a", fx: 0.4, zoom: 1, alvo });
    expect(d.fotos[1]).toMatchObject({ imagemId: "b", fx: 0.5, fy: 0.5, zoom: 1 });
    expect(textos(d)).toHaveLength(0);
  });

  it("story: “Antes” e “Depois” centralizados em cada foto, acima da logo e fora da faixa dos botões", () => {
    const d = rotulosAntesDepois(dividirFotos(base, "STORY", "lado", ["a", "b"]), "STORY")!;
    const [antes, depois] = textos(d);
    expect(antes).toMatchObject({ t: "Antes", fundo: "branco", cor: "teal", alinhar: "centro" });
    expect(depois).toMatchObject({ t: "Depois", fundo: "laranja", cor: "branco", alinhar: "centro" });
    d.fotos.forEach((f, i) => {
      const t = textos(d)[i];
      expect(t.x).toBeGreaterThanOrEqual(f.box[0]);
      expect(t.x + t.larg).toBeLessThanOrEqual(f.box[2]);
      expect(t.y + alturaTextoEstimada(t)).toBeLessThanOrEqual(topoDaLogo(d));
      expect(t.y + alturaTextoEstimada(t)).toBeLessThanOrEqual(1920 - MARGEM_STORY);
    });
    expect(d.elementos.at(-1)?.tipo).toBe("logo");
    // De novo não duplica.
    expect(textos(rotulosAntesDepois(d, "STORY")!)).toHaveLength(2);
  });

  it("os rótulos acompanham as fotos (empilhadas) e saem quando volta pra 1 foto", () => {
    const lado = rotulosAntesDepois(dividirFotos(base, "STORY", "lado", ["a", "b"]), "STORY")!;
    const empilhadas = dividirFotos(lado, "STORY", "empilhadas", ["a", "b"]);
    const [antes, depois] = textos(empilhadas);
    expect(antes.y).toBeGreaterThanOrEqual(empilhadas.fotos[0].box[1]);
    expect(antes.y + alturaTextoEstimada(antes)).toBeLessThanOrEqual(empilhadas.fotos[0].box[3]);
    expect(depois.y).toBeGreaterThanOrEqual(empilhadas.fotos[1].box[1]);
    const uma = dividirFotos(empilhadas, "STORY", "uma", ["a"]);
    expect(uma.fotos).toHaveLength(1);
    expect(textos(uma)).toHaveLength(0);
  });

  it("sem lugar pros dois (já tem 2 textos), não põe", () => {
    let d = dividirFotos(base, "STORY", "lado", ["a", "b"]);
    for (const t of ["Um", "Dois"]) d = { ...d, elementos: [...d.elementos, { ...textoNovo(d, "STORY", t), id: t }] };
    expect(rotulosAntesDepois(d, "STORY")).toBeNull();
  });
});

describe("sanitizarDadosArte — divisão das fotos", () => {
  it("aceita trocar pra lado a lado e de volta pra 1 foto", () => {
    const lado = dividirFotos(story, "STORY", "lado", ["a", "b"]);
    const salva = sanitizarDadosArte(story, lado, ids, undefined, videos);
    expect(salva.fotos.map((f) => [f.imagemId, f.box])).toEqual([
      ["a", [32, 32, 532, 1888]],
      ["b", [548, 32, 1048, 1888]],
    ]);
    const volta = sanitizarDadosArte(salva, dividirFotos(salva, "STORY", "uma", ["b"]), ids, undefined, videos);
    expect(volta.fotos.map((f) => [f.imagemId, f.box])).toEqual([["b", [32, 32, 1048, 1888]]]);
  });

  it("caixa fora do padrão, foto que não é do post ou vídeo dividido: fica como estava", () => {
    const lado = dividirFotos(story, "STORY", "lado", ["a", "b"]);
    const torta = { ...lado, fotos: lado.fotos.map((f) => ({ ...f, box: [0, 0, 700, 1920] as [number, number, number, number] })) };
    for (const enviada of [torta, { ...lado, fotos: [lado.fotos[0], { ...lado.fotos[1], imagemId: "x" }] }, { ...lado, fotos: [lado.fotos[0], { ...lado.fotos[1], imagemId: "v" }] }]) {
      expect(sanitizarDadosArte(story, enviada, ids, undefined, videos).fotos.map((f) => f.box)).toEqual([[32, 32, 1048, 1888]]);
    }
  });

  it("invertendo as fotos, onde estão os brinquedos vai junto com cada foto", () => {
    const alvoA: AlvoFoto = [0.1, 0.1, 0.5, 0.5];
    const guardada = { ...dividirFotos(story, "STORY", "lado", ["a", "b"]) };
    guardada.fotos[0] = { ...guardada.fotos[0], alvo: alvoA };
    const invertida = { ...guardada, fotos: guardada.fotos.map((f, i) => ({ ...guardada.fotos[1 - i], box: f.box })) };
    const salva = sanitizarDadosArte(guardada, invertida, ids, undefined, videos);
    expect(salva.fotos.map((f) => f.imagemId)).toEqual(["b", "a"]);
    expect(salva.fotos[1].alvo).toEqual(alvoA);
    expect(salva.fotos[0].alvo).toBeUndefined();
  });
});

describe("dividirArte — assistente do Marketing", () => {
  it("antes e depois lado a lado com as fotos 1 e 2: conta o antes → depois", () => {
    const r = dividirArte(story, "STORY", { divisao: "lado", fotos: [1, 2], antesDepois: true }, fotos);
    if (!r.ok) throw new Error(r.erro);
    expect(r.feito).toContain("ERA 1 foto (inteira: foto 1) → FICOU 2 fotos lado a lado (esquerda: foto 1, direita: foto 2)");
    expect(r.feito).toContain('"Antes" (esquerda) e "Depois" (direita)');
    expect(textos(r.dados).map((t) => t.t)).toEqual(["Antes", "Depois"]);
    const resumo = resumoDasArtes([{ ordem: 0, formato: "STORY", dados: r.dados }], fotos);
    expect(resumo[0].divisao).toBe("2 fotos lado a lado (esquerda: foto 1, direita: foto 2)");
  });

  it("sem dizer as fotos: fica a da arte e entra a próxima do post; a ordem pedida manda", () => {
    const r = dividirArte(story, "STORY", { divisao: "empilhadas" }, fotos);
    expect(r.ok && r.dados.fotos.map((f) => f.imagemId)).toEqual(["a", "b"]);
    const inv = dividirArte(story, "STORY", { divisao: "lado", fotos: [2, 1] }, fotos);
    expect(inv.ok && inv.dados.fotos.map((f) => f.imagemId)).toEqual(["b", "a"]);
  });

  it("recusa: foto que não existe, vídeo, post de 1 foto só", () => {
    expect(dividirArte(story, "STORY", { divisao: "lado", fotos: [1, 9] }, fotos)).toMatchObject({ ok: false, erro: "O post não tem a foto 9." });
    expect(dividirArte(story, "STORY", { divisao: "lado", fotos: [1, 4] }, fotos)).toMatchObject({ ok: false });
    expect(dividirArte(story, "STORY", { divisao: "lado" }, fotos.slice(0, 1))).toMatchObject({ ok: false });
  });
});
