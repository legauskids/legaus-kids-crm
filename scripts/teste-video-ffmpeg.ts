// Vídeos nos posts (pedido de 2026-12-05) — o trabalho do ffmpeg, sem banco:
// gera vídeos de teste (em pé, deitado e longo, sem som, HDR do iPhone, girado
// pelo celular), lê cada um como o servidor lê, monta o vídeo da arte com a
// marca por cima e confere o MP4 (tamanho, duração, 30 fps, H.264/AAC) e se
// a marca no vídeo bate com a arte parada (mesmos pixels na logo e no título).
// Rodar:
// node --dns-result-order=ipv4first node_modules/tsx/dist/cli.mjs --conditions=react-server --env-file=.env scripts/teste-video-ffmpeg.ts
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import caminhoFfmpeg from "ffmpeg-static";
import { codificarTrechoMusica, lerVideoDoPost, montarVideoDaArte, temConversaoHdr } from "@/lib/server/ffmpeg";
import { renderizarArte, renderizarSobreposicao } from "@/lib/server/postagem-render";
import { montarArtes, type DadosArte, type FotoDoPost } from "@/lib/utils/postagem-arte";
import { filtroDaArteEmVideo, lerInfoDoFfmpeg, somDoVideo, trechoDoVideo } from "@/lib/utils/postagem-video";

const ff = caminhoFfmpeg as string;
const pasta = fs.mkdtempSync(path.join(os.tmpdir(), "teste-video-"));
let falhas = 0;
const ok = (c: unknown, m: string) => {
  console.log(`${c ? "ok  " : "FALHOU"} ${m}`);
  if (!c) falhas++;
};

function gerar(nome: string, args: string[]): string {
  const saida = path.join(pasta, nome);
  execFileSync(ff, ["-hide_banner", "-loglevel", "error", "-y", ...args, saida]);
  return saida;
}

/** O que o ffmpeg diz do MP4 montado. */
function infoDoMp4(mp4: Buffer) {
  const arq = path.join(pasta, `saida-${Date.now()}.mp4`);
  fs.writeFileSync(arq, mp4);
  let texto = "";
  try {
    execFileSync(ff, ["-hide_banner", "-i", arq], { stdio: "pipe" });
  } catch (e) {
    texto = String((e as { stderr?: Buffer }).stderr ?? "");
  }
  const dim = / (\d{3,4})x(\d{3,4})[ ,]/.exec(texto.split("\n").find((l) => l.includes("Video:")) ?? "");
  return {
    arq,
    ...lerInfoDoFfmpeg(texto),
    w: Number(dim?.[1]),
    h: Number(dim?.[2]),
    h264: /Video: h264 \(High\)/.test(texto),
    yuv420: /yuv420p\(/.test(texto),
    fps30: /\b30 fps\b/.test(texto),
    aac: /Audio: aac/.test(texto),
  };
}

/** Um quadro do MP4 (JPEG) no segundo pedido. */
function quadro(arq: string, s: number): Buffer {
  const saida = path.join(pasta, `q-${Date.now()}.png`);
  execFileSync(ff, ["-hide_banner", "-loglevel", "error", "-y", "-ss", String(s), "-i", arq, "-frames:v", "1", saida]);
  return fs.readFileSync(saida);
}

/** Diferença média (0–255) entre duas imagens numa região. */
async function diferenca(a: Buffer, b: Buffer, r: { left: number; top: number; width: number; height: number }): Promise<number> {
  const [x, y] = await Promise.all([a, b].map((i) => sharp(i).extract(r).removeAlpha().raw().toBuffer()));
  let soma = 0;
  for (let i = 0; i < x.length; i++) soma += Math.abs(x[i] - y[i]);
  return soma / x.length;
}

const gravador = (origem: string) => async (destino: string) => fs.copyFileSync(origem, destino);

async function montar(origem: string, dados: DadosArte, musica?: Buffer) {
  const info = await lerVideoDoPost(gravador(origem));
  const meta = await sharp(info.quadro).metadata();
  const quadroDim = { largura: meta.width ?? 1, altura: meta.height ?? 1 };
  const foto = dados.fotos[0];
  const inicio = Date.now();
  const video = { duracaoSeg: info.duracaoSeg, inicioSeg: 0, fimSeg: null, semSom: false, temSom: info.temSom };
  const mp4 = await montarVideoDaArte({
    gravarOriginal: gravador(origem),
    sobreposicao: await renderizarSobreposicao(dados, foto.imagemId),
    filtro: filtroDaArteEmVideo({ w: dados.w, h: dados.h, foto, video: quadroDim, hdr: info.hdr, tonemap: await temConversaoHdr() }),
    trecho: trechoDoVideo(video),
    som: somDoVideo(video, Boolean(musica)),
    musica,
  });
  const arteParada = await renderizarArte(dados, new Map([[foto.imagemId, info.quadro]]));
  return { info, quadroDim, mp4, segundos: (Date.now() - inicio) / 1000, arteParada };
}

const titulo: [string, string] = ["Entrega de", "Kidplay"];

async function main() {
  console.log(`ffmpeg: ${ff}\nzscale (HDR): ${await temConversaoHdr()}`);

  // 1. Em pé, 12 s, com som → Reels + story (uma arte em pé só).
  const emPe = gerar("em-pe.mp4", ["-f", "lavfi", "-i", "testsrc2=s=1080x1920:r=30:d=12", "-f", "lavfi", "-i", "sine=f=440:d=12", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest"]);
  {
    const fotos: FotoDoPost[] = [{ id: "v1", largura: 1080, altura: 1920, video: true }];
    const artes = montarArtes({ conteudo: "ENTREGA", fotos, titulo, selos: ["Diversão Garantida"] });
    ok(artes.length === 1 && artes[0].formato === "STORY", "um vídeo só vira uma arte em pé (Reels + story)");
    const r = await montar(emPe, artes[0].dados);
    const i = infoDoMp4(r.mp4);
    console.log(`     ${(r.mp4.length / 1024 / 1024).toFixed(1)} MB em ${r.segundos.toFixed(1)} s`);
    ok(r.info.duracaoSeg === 12 && r.info.temSom && !r.info.hdr, `leu o vídeo: 12 s, com som, sem HDR (${JSON.stringify({ d: r.info.duracaoSeg, som: r.info.temSom, hdr: r.info.hdr })})`);
    ok(r.quadroDim.largura === 1080 && r.quadroDim.altura === 1920, `quadro em pé 1080×1920 (${r.quadroDim.largura}×${r.quadroDim.altura})`);
    ok(i.w === 1080 && i.h === 1920 && i.h264 && i.yuv420 && i.fps30 && i.aac, `MP4 1080×1920, H.264 High 4:2:0, 30 fps, AAC (${JSON.stringify(i)})`);
    ok(Math.abs((i.duracaoSeg ?? 0) - 12) < 0.2, `duração 12 s (${i.duracaoSeg})`);
    // A marca no vídeo = a da arte parada: logo (embaixo) e título (em cima).
    const q = await sharp(quadro(i.arq, 1)).toBuffer();
    const logo = artes[0].dados.elementos.find((e) => e.tipo === "logo");
    const regiaoLogo = logo && logo.tipo === "logo" ? { left: Math.round(logo.cx - logo.larg / 2), top: Math.round(logo.base - logo.larg * 0.6), width: logo.larg, height: Math.round(logo.larg * 0.5) } : null;
    const dLogo = regiaoLogo ? await diferenca(q, r.arteParada, regiaoLogo) : 999;
    const dTitulo = await diferenca(q, r.arteParada, { left: 66, top: 250, width: 500, height: 200 });
    const dBorda = await diferenca(q, r.arteParada, { left: 0, top: 0, width: 1080, height: 20 });
    ok(dBorda < 6, `borda verde-azulada igual à arte (diferença ${dBorda.toFixed(1)})`);
    ok(dLogo < 25, `logo no mesmo lugar da arte (diferença média ${dLogo.toFixed(1)} de 255 — o vídeo por baixo muda)`);
    ok(dTitulo < 30, `título no mesmo lugar da arte (diferença média ${dTitulo.toFixed(1)})`);
    fs.copyFileSync(i.arq, path.join(pasta, "RESULTADO-reels.mp4"));
  }

  // 2. Deitado, 70 s, sem som → slide do carrossel 4:5; entra só 60 s, com faixa de silêncio.
  const longo = gerar("longo.mp4", ["-f", "lavfi", "-i", "testsrc2=s=1280x720:r=25:d=70", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "ultrafast"]);
  {
    const fotos: FotoDoPost[] = [
      { id: "f1", largura: 1200, altura: 1600 },
      { id: "v1", largura: 1280, altura: 720, video: true },
    ];
    const artes = montarArtes({ conteudo: "ENTREGA", fotos, titulo, selos: [] });
    const slide = artes.find((a) => a.formato === "FEED" && a.dados.fotos[0].imagemId === "v1");
    ok(slide && artes.at(-1)?.dados.fotos[0].imagemId === "v1", "foto + vídeo: o vídeo ganha slide próprio e é o story");
    const r = await montar(longo, slide!.dados);
    const i = infoDoMp4(r.mp4);
    console.log(`     ${(r.mp4.length / 1024 / 1024).toFixed(1)} MB em ${r.segundos.toFixed(1)} s (60 s de vídeo)`);
    ok(!r.info.temSom && r.info.duracaoSeg === 70, "leu: 70 s, sem som");
    ok(i.w === 1080 && i.h === 1350 && i.fps30, `slide 1080×1350, 30 fps (${i.w}×${i.h})`);
    ok(Math.abs((i.duracaoSeg ?? 0) - 60) < 0.3, `entrou só 60 s (${i.duracaoSeg})`);
    ok(i.aac, "tem faixa de áudio (silêncio) — vídeo sem áudio às vezes é recusado");
    ok(r.mp4.length < 40 * 1024 * 1024, `60 s cabem em menos de 40 MB (${(r.mp4.length / 1024 / 1024).toFixed(1)} MB)`);
  }

  // 3. Deitado no story com zoom < 1: inteiro, com o próprio vídeo desfocado no fundo.
  {
    const fotos: FotoDoPost[] = [{ id: "v1", largura: 1280, altura: 720, video: true }];
    const dados = montarArtes({ conteudo: "INSTALACAO", fotos, titulo: ["Instalação em", "Andamento"], selos: [] })[0].dados;
    dados.fotos[0] = { ...dados.fotos[0], zoom: 0.1 };
    const curto = gerar("curto.mp4", ["-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30:d=5", "-c:v", "libx264", "-pix_fmt", "yuv420p"]);
    const r = await montar(curto, dados);
    const i = infoDoMp4(r.mp4);
    ok(i.w === 1080 && i.h === 1920 && Math.abs((i.duracaoSeg ?? 0) - 5) < 0.2, `story com o vídeo inteiro (zoom < 1): ${i.w}×${i.h}, ${i.duracaoSeg} s`);
    fs.copyFileSync(i.arq, path.join(pasta, "RESULTADO-zoom.mp4"));
  }

  // 4. HDR do iPhone (HEVC 10 bits, HLG) e girado pelo celular (gravado deitado, metadado de 90°).
  {
    const deitado = gerar("hdr-deitado.mov", [
      "-f", "lavfi", "-i", "testsrc2=s=1920x1080:r=30:d=4",
      "-c:v", "libx265", "-pix_fmt", "yuv420p10le", "-x265-params", "log-level=error",
      "-color_primaries", "bt2020", "-color_trc", "arib-std-b67", "-colorspace", "bt2020nc", "-tag:v", "hvc1",
    ]);
    // Como o iPhone grava em pé: a imagem deitada com a rotação no arquivo (displaymatrix).
    const hdr = gerar("hdr.mov", ["-display_rotation", "90", "-i", deitado, "-c", "copy"]);
    const info = await lerVideoDoPost(gravador(hdr));
    const meta = await sharp(info.quadro).metadata();
    ok(info.hdr, "reconheceu o HDR (HLG)");
    ok((meta.height ?? 0) > (meta.width ?? 0), `quadro de pé (girado como no celular): ${meta.width}×${meta.height}`);
    const dados = montarArtes({ conteudo: "ENTREGA", fotos: [{ id: "v1", largura: meta.width ?? 1, altura: meta.height ?? 1, video: true }], titulo, selos: [] })[0].dados;
    const r = await montar(hdr, dados);
    const i = infoDoMp4(r.mp4);
    ok(i.w === 1080 && i.h === 1920 && i.yuv420 && i.h264, `HDR virou H.264 comum 4:2:0 (${i.w}×${i.h})`);
    fs.copyFileSync(i.arq, path.join(pasta, "RESULTADO-hdr.mp4"));
  }

  // 5. Música da biblioteca no lugar do som (repete o trecho de 15 s).
  {
    const wav = gerar("musica.wav", ["-f", "lavfi", "-i", "sine=f=660:d=15", "-ac", "2", "-ar", "44100"]);
    const musica = await codificarTrechoMusica(fs.readFileSync(wav), 15);
    const vinte = gerar("vinte.mp4", ["-f", "lavfi", "-i", "testsrc2=s=1080x1920:r=30:d=20", "-f", "lavfi", "-i", "sine=f=220:d=20", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest"]);
    const dados = montarArtes({ conteudo: "ENTREGA", fotos: [{ id: "v1", largura: 1080, altura: 1920, video: true }], titulo, selos: [] })[0].dados;
    const r = await montar(vinte, dados, musica);
    const i = infoDoMp4(r.mp4);
    ok(i.aac && Math.abs((i.duracaoSeg ?? 0) - 20) < 0.3, `com música: 20 s de vídeo com áudio (${i.duracaoSeg} s)`);
  }

  // 6. Arquivo que não é vídeo.
  {
    const falso = path.join(pasta, "falso.mp4");
    fs.writeFileSync(falso, "isso não é vídeo");
    const erro = await lerVideoDoPost(gravador(falso)).then(() => null, (e: Error) => e.message);
    ok(erro && /reconheci/.test(erro), `arquivo que não é vídeo é recusado com motivo (${erro})`);
  }

  console.log(`\nVídeos pra olhar: ${pasta}`);
  console.log(falhas ? `${falhas} FALHA(S)` : "TUDO OK");
  process.exit(falhas ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
