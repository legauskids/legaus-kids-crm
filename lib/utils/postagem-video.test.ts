import { describe, expect, it } from "vitest";
import { feedDoFacebook, itensDaPublicacao, type ArteParaPublicar } from "./meta-publicacao";
import { LOGO_REELS, montarArtes, sanitizarDadosArte, slidesDasFotos, type DadosArte, type FotoDoPost } from "./postagem-arte";
import {
  chaveDoVideoDaArte,
  ehVideo,
  filtroDaArteEmVideo,
  lerInfoDoFfmpeg,
  partesDoVideo,
  problemaDoVideo,
  somDoVideo,
  tamanhoDaParteDoVideo,
  textoDoTrecho,
  trechoDoVideo,
  TAMANHO_PARTE_VIDEO,
} from "./postagem-video";

// Vídeos nos posts do Marketing (pedido de 2026-12-05).

const deitada = (id: string): FotoDoPost => ({ id, largura: 1600, altura: 1200 });
const emPe = (id: string): FotoDoPost => ({ id, largura: 1200, altura: 1600 });
const video = (id: string): FotoDoPost => ({ id, largura: 1080, altura: 1920, video: true });
const pedido = { titulo: ["Entrega de", "Kidplay"] as [string, string], selos: ["Diversão Garantida"] };
const fotosDe = (dados: DadosArte) => dados.fotos.map((f) => f.imagemId);

describe("montarArtes com vídeo", () => {
  it("um vídeo sozinho vira uma arte em pé só (Reels + story), com a logo acima da legenda do Reels", () => {
    const artes = montarArtes({ ...pedido, conteudo: "ENTREGA", fotos: [video("v1")] });
    expect(artes).toHaveLength(1);
    expect(artes[0].formato).toBe("STORY");
    expect(fotosDe(artes[0].dados)).toEqual(["v1"]);
    const logo = artes[0].dados.elementos.find((e) => e.tipo === "logo");
    expect(logo).toMatchObject({ larg: LOGO_REELS.larg, base: LOGO_REELS.base });
    expect(montarArtes({ ...pedido, conteudo: "PRODUTO", fotos: [video("v1")] })).toHaveLength(1);
  });

  it("entrega com fotos e vídeo: capa é foto, o vídeo vai sozinho logo depois da capa e é o story", () => {
    const artes = montarArtes({ ...pedido, conteudo: "ENTREGA", fotos: [deitada("f1"), video("v1"), emPe("f2"), deitada("f3"), deitada("f4")] });
    expect(fotosDe(artes[0].dados)).toEqual(["f2"]);
    expect(fotosDe(artes[1].dados)).toEqual(["v1"]);
    expect(fotosDe(artes[2].dados)).toEqual(["f1", "f3"]);
    const story = artes.at(-1);
    expect(story?.formato).toBe("STORY");
    expect(fotosDe(story!.dados)).toEqual(["v1"]);
  });

  it("um slide por foto: tudo na ordem em que veio, vídeo também", () => {
    const { slides } = slidesDasFotos([emPe("capa"), deitada("f1"), video("v1"), deitada("f2")], "capa", 1);
    expect(slides.map(fotosDe)).toEqual([["f1"], ["v1"], ["f2"]]);
  });

  it("só vídeos (2 ou mais): o primeiro é capa e story", () => {
    const artes = montarArtes({ ...pedido, conteudo: "ENTREGA", fotos: [video("v1"), video("v2")] });
    expect(artes.map((a) => [a.formato, fotosDe(a.dados)])).toEqual([
      ["FEED", ["v1"]],
      ["FEED", ["v2"]],
      ["STORY", ["v1"]],
    ]);
  });

  it("instalação com vídeo: o story é o vídeo", () => {
    const artes = montarArtes({ ...pedido, conteudo: "INSTALACAO", fotos: [emPe("f1"), video("v1")] });
    expect(artes.map((a) => fotosDe(a.dados))).toEqual([["v1"]]);
  });

  it("vídeo não entra em slide de 2 fotos pelo editor", () => {
    const slide = slidesDasFotos([emPe("capa"), deitada("f1"), deitada("f2")], "capa", 2).slides[0];
    const enviada = { ...slide, fotos: [{ ...slide.fotos[0], imagemId: "v1" }, slide.fotos[1]] };
    expect(fotosDe(sanitizarDadosArte(slide, enviada, ["f1", "f2", "v1"], undefined, ["v1"]))).toEqual(["f1", "f2"]);
    const capa = montarArtes({ ...pedido, conteudo: "PRODUTO", fotos: [emPe("f1")] })[0].dados;
    expect(fotosDe(sanitizarDadosArte(capa, { ...capa, fotos: [{ ...capa.fotos[0], imagemId: "v1" }] }, ["f1", "v1"], undefined, ["v1"]))).toEqual(["v1"]);
  });
});

describe("envio e leitura do vídeo", () => {
  it("partes de 3 MB, a última menor", () => {
    const tamanho = 2 * TAMANHO_PARTE_VIDEO + 10;
    expect(partesDoVideo(tamanho)).toBe(3);
    expect(tamanhoDaParteDoVideo(tamanho, 2)).toBe(10);
    expect(tamanhoDaParteDoVideo(tamanho, 3)).toBe(0);
    expect(problemaDoVideo(301 * 1024 * 1024)).toMatch(/300 MB/);
    expect(problemaDoVideo(0)).toMatch(/vazio/);
  });

  it("reconhece vídeo pelo tipo ou pela extensão", () => {
    expect(ehVideo("video/quicktime")).toBe(true);
    expect(ehVideo("application/octet-stream", "IMG_0001.MOV")).toBe(true);
    expect(ehVideo("image/jpeg", "foto.jpg")).toBe(false);
  });

  it("lê duração, som e HDR do que o ffmpeg imprime (iPhone em HLG)", () => {
    const saida = `Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'IMG_1234.MOV':
  Duration: 00:01:12.48, start: 0.000000, bitrate: 11023 kb/s
  Stream #0:0[0x1](und): Video: hevc (Main 10) (hvc1 / 0x31637668), yuv420p10le(tv, bt2020nc/bt2020/arib-std-b67), 1920x1080, 10876 kb/s, 29.98 fps (default)
      Side data:
        displaymatrix: rotation of -90.00 degrees
  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz, stereo, fltp, 125 kb/s (default)`;
    expect(lerInfoDoFfmpeg(saida)).toEqual({ duracaoSeg: 72.48, temSom: true, hdr: true });
    expect(lerInfoDoFfmpeg("Duration: 00:00:09.00\n  Stream #0:0: Video: h264 (High), yuv420p(tv, bt709), 1080x1920")).toEqual({ duracaoSeg: 9, temSom: false, hdr: false });
  });

  it("trecho: até 60 s, do início escolhido; início que não deixa 3 s volta pro começo", () => {
    expect(trechoDoVideo({ duracaoSeg: 72.48, inicioSeg: 0, fimSeg: null })).toEqual({ inicio: 0, duracao: 60 });
    expect(trechoDoVideo({ duracaoSeg: 72.48, inicioSeg: 5, fimSeg: 20 })).toEqual({ inicio: 5, duracao: 15 });
    expect(trechoDoVideo({ duracaoSeg: 72.48, inicioSeg: 30, fimSeg: null })).toEqual({ inicio: 30, duracao: 42.48 });
    expect(trechoDoVideo({ duracaoSeg: 10, inicioSeg: 9, fimSeg: null })).toEqual({ inicio: 0, duracao: 10 });
    expect(trechoDoVideo({ duracaoSeg: 10, inicioSeg: 2, fimSeg: 3 })).toEqual({ inicio: 2, duracao: 3 });
    expect(textoDoTrecho({ inicio: 5, duracao: 15 })).toBe("0:05 a 0:20 (15 s)");
  });

  it("som: música troca o som; sem som ou vídeo mudo = silêncio", () => {
    expect(somDoVideo({ temSom: true, semSom: false }, false)).toBe("original");
    expect(somDoVideo({ temSom: true, semSom: true }, false)).toBe("mudo");
    expect(somDoVideo({ temSom: false, semSom: false }, false)).toBe("mudo");
    expect(somDoVideo({ temSom: true, semSom: false }, true)).toBe("musica");
  });

  it("a versão do vídeo muda com o desenho, a música, o trecho e o som", () => {
    const base = { versaoArte: 1, musicaId: null, video: { id: "v", inicioSeg: 0, fimSeg: null, semSom: false } };
    const chave = chaveDoVideoDaArte(base);
    expect(chaveDoVideoDaArte({ ...base, versaoArte: 2 })).not.toBe(chave);
    expect(chaveDoVideoDaArte({ ...base, musicaId: "m" })).not.toBe(chave);
    expect(chaveDoVideoDaArte({ ...base, video: { ...base.video, inicioSeg: 5 } })).not.toBe(chave);
    expect(chaveDoVideoDaArte({ ...base, video: { ...base.video, semSom: true } })).not.toBe(chave);
  });
});

describe("filtroDaArteEmVideo", () => {
  const foto = { imagemId: "v1", box: [32, 32, 1048, 1888] as [number, number, number, number], fx: 0.5, fy: 0.5, zoom: 1 };

  it("vídeo em pé cobrindo a caixa do story: recorta no centro e põe a marca por cima", () => {
    const f = filtroDaArteEmVideo({ w: 1080, h: 1920, foto, video: { largura: 1080, altura: 1920 }, hdr: false, tonemap: true });
    expect(f).toContain("scale=1044:1856");
    expect(f).toContain("crop=1016:1856:14:0");
    expect(f).toContain("pad=1080:1920:32:32:color=0x0AA99E");
    expect(f).toContain("[base][1:v]overlay=0:0");
    expect(f).not.toContain("tonemap");
  });

  it("vídeo deitado com zoom < 1: inteiro, com o próprio vídeo desfocado no fundo", () => {
    const f = filtroDaArteEmVideo({ w: 1080, h: 1920, foto: { ...foto, zoom: 0.1 }, video: { largura: 1920, altura: 1080 }, hdr: false, tonemap: true });
    expect(f).toContain("split=2");
    expect(f).toContain("boxblur");
    expect(f).toMatch(/\[fundo\]\[nitida\]overlay=0:\d+/);
  });

  it("HDR: converte as cores só no vídeo (a marca por cima fica com as cores certas)", () => {
    const f = filtroDaArteEmVideo({ w: 1080, h: 1920, foto, video: { largura: 1080, altura: 1920 }, hdr: true, tonemap: true });
    expect(f.indexOf("tonemap")).toBeLessThan(f.indexOf("[foto]pad"));
    expect(filtroDaArteEmVideo({ w: 1080, h: 1920, foto, video: { largura: 1080, altura: 1920 }, hdr: true, tonemap: false })).not.toContain("tonemap");
  });
});

describe("publicação com vídeo", () => {
  const a = (id: string, formato: "FEED" | "STORY", video = false): ArteParaPublicar => ({ id, formato, video });

  it("arte em pé só, com vídeo e legenda: é o Reels do feed e o story", () => {
    const r = itensDaPublicacao([a("s", "STORY", true)], true);
    expect(r.feed.map((x) => x.id)).toEqual(["s"]);
    expect(r.stories.map((x) => x.id)).toEqual(["s"]);
    expect(r.reels).toBe(true);
    // Instalação/TBT (sem legenda): só story.
    expect(itensDaPublicacao([a("s", "STORY", true)], false).feed).toEqual([]);
  });

  it("carrossel com vídeo não é Reels; story de foto continua foto", () => {
    const r = itensDaPublicacao([a("c", "FEED"), a("v", "FEED", true), a("s", "STORY")], true);
    expect(r.reels).toBe(false);
    expect(r.feed).toHaveLength(2);
    expect(itensDaPublicacao([a("v", "FEED", true), a("s", "STORY", true)], true).reels).toBe(true);
  });

  it("Facebook: só vídeo vai como vídeo; misturado vão só as fotos, com aviso", () => {
    expect(feedDoFacebook([a("v", "FEED", true)])).toEqual({ fotos: [], video: a("v", "FEED", true), aviso: null });
    const misturado = feedDoFacebook([a("c", "FEED"), a("v", "FEED", true)]);
    expect(misturado.fotos.map((x) => x.id)).toEqual(["c"]);
    expect(misturado.video).toBeNull();
    expect(misturado.aviso).toMatch(/só as fotos/);
    expect(feedDoFacebook([a("v1", "FEED", true), a("v2", "FEED", true)]).aviso).toMatch(/primeiro vídeo/);
  });
});
