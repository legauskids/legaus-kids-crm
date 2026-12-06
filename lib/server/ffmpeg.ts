import "server-only";
import { spawn } from "node:child_process";
import { constants } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import caminhoFfmpeg from "ffmpeg-static";
import { DURACAO_TRECHO_S } from "@/lib/utils/musicas-story";
import { lerInfoDoFfmpeg, type InfoDoVideo, type SomDoVideo, type TrechoDoVideo } from "@/lib/utils/postagem-video";

// ffmpeg (pacote ffmpeg-static) pras músicas dos stories (pedido de
// 2026-10-29): corta o trecho da música e monta o vídeo do story (arte +
// música). Desde 2026-12-05 também lê os vídeos dos posts e monta o vídeo de
// cada arte com a marca por cima. O binário (~80 MB) só vai no pacote das
// rotas que importam este arquivo — ver next.config.ts. Não importar de
// página nem de action.

let binarioPronto: Promise<string> | null = null;

async function executavel(caminho: string): Promise<boolean> {
  try {
    await fs.access(caminho, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function binario(): Promise<string> {
  binarioPronto ??= (async () => {
    const origem = caminhoFfmpeg;
    if (!origem) throw new Error("O ffmpeg não está disponível neste servidor.");
    if (await executavel(origem)) return origem;
    // Na Vercel o arquivo pode chegar sem permissão de execução: usa uma cópia no /tmp.
    const copia = path.join(os.tmpdir(), "ffmpeg-legaus");
    if (!(await executavel(copia))) {
      await fs.copyFile(origem, copia);
      await fs.chmod(copia, 0o755);
    }
    return copia;
  })().catch((e) => {
    binarioPronto = null;
    throw e;
  });
  return binarioPronto;
}

/** Roda o ffmpeg e devolve o código de saída e o fim do que ele escreveu (o `-i` sozinho "falha" de propósito). */
async function executar(args: string[], cwd: string, prazoMs: number): Promise<{ codigo: number | null; saida: string }> {
  const bin = await binario();
  return new Promise((ok, falha) => {
    const proc = spawn(bin, ["-hide_banner", ...args], { cwd });
    let saida = "";
    proc.stderr.on("data", (d) => {
      saida = (saida + d).slice(-20000);
    });
    proc.stdout.on("data", (d) => {
      saida = (saida + d).slice(-20000);
    });
    const relogio = setTimeout(() => {
      proc.kill("SIGKILL");
      falha(new Error("O ffmpeg demorou demais."));
    }, prazoMs);
    proc.on("error", (e) => {
      clearTimeout(relogio);
      falha(e);
    });
    proc.on("close", (codigo) => {
      clearTimeout(relogio);
      ok({ codigo, saida });
    });
  });
}

function erroDoFfmpeg(codigo: number | null, saida: string): Error {
  return new Error(`ffmpeg saiu com código ${codigo}: ${saida.trim().split("\n").slice(-2).join(" | ")}`);
}

/** Entrada gravada na pasta temporária: os bytes, ou quem grava (vídeo grande vem do banco em partes). */
type Entrada = Buffer | ((caminho: string) => Promise<void>);

/** Numa pasta temporária: grava as entradas, faz o trabalho e apaga tudo no fim. */
async function naPasta<T>(entradas: Record<string, Entrada>, trabalho: (pasta: string) => Promise<T>): Promise<T> {
  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), "legaus-ffmpeg-"));
  try {
    for (const [nome, conteudo] of Object.entries(entradas)) {
      const caminho = path.join(pasta, nome);
      if (Buffer.isBuffer(conteudo)) await fs.writeFile(caminho, conteudo);
      else await conteudo(caminho);
    }
    return await trabalho(pasta);
  } finally {
    await fs.rm(pasta, { recursive: true, force: true }).catch(() => {});
  }
}

/** Roda o ffmpeg numa pasta temporária: grava as entradas, executa e devolve o arquivo de saída. */
function rodarFfmpeg(entradas: Record<string, Entrada>, args: string[], saida: string, prazoMs = 90_000): Promise<Buffer> {
  return naPasta(entradas, async (pasta) => {
    const r = await executar(["-loglevel", "error", "-y", ...args], pasta, prazoMs);
    if (r.codigo !== 0) throw erroDoFfmpeg(r.codigo, r.saida);
    return fs.readFile(path.join(pasta, saida));
  });
}

const AUDIO_AAC = ["-c:a", "aac", "-b:a", "128k", "-ar", "44100", "-ac", "2"];

/** Trecho que veio do navegador (WAV já cortado) → AAC (.m4a) com fade de entrada e de saída. */
export function codificarTrechoMusica(wav: Buffer, duracaoSeg: number): Promise<Buffer> {
  const duracao = Math.min(duracaoSeg, DURACAO_TRECHO_S);
  const fadeSaida = Math.min(1.5, duracao / 3);
  return rodarFfmpeg(
    { "trecho.wav": wav },
    [
      "-i", "trecho.wav",
      "-t", duracao.toFixed(2),
      "-af", `afade=t=in:st=0:d=0.3,afade=t=out:st=${(duracao - fadeSaida).toFixed(2)}:d=${fadeSaida.toFixed(2)}`,
      ...AUDIO_AAC,
      "-movflags", "+faststart",
      "trecho.m4a",
    ],
    "trecho.m4a",
  );
}

/** Vídeo no formato que o Instagram pede: MP4, H.264 4:2:0, 30 fps, GOP fechado, AAC 44,1 kHz, índice no começo. */
const VIDEO_INSTAGRAM = ["-c:v", "libx264", "-preset", "veryfast", "-profile:v", "high", "-level", "4.1", "-r", "30", "-flags", "+cgop", "-movflags", "+faststart"];

/**
 * Vídeo do story: a arte (JPEG 1080×1920) parada durante o trecho da música.
 * No formato que o Instagram pede pra story: MP4, H.264 4:2:0, 30 fps, GOP
 * fechado, AAC 44,1 kHz, índice no começo (faststart).
 */
export function montarVideoStory(arte: Buffer, musica: Buffer, duracaoSeg: number): Promise<Buffer> {
  return rodarFfmpeg(
    { "arte.jpg": arte, "musica.m4a": musica },
    [
      "-loop", "1", "-framerate", "30", "-i", "arte.jpg",
      "-i", "musica.m4a",
      "-map", "0:v", "-map", "1:a",
      "-vf", "scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:color=white,format=yuv420p",
      ...VIDEO_INSTAGRAM, "-tune", "stillimage", "-crf", "23", "-g", "150",
      "-c:a", "copy",
      "-t", Math.min(duracaoSeg, DURACAO_TRECHO_S).toFixed(2),
      "story.mp4",
    ],
    "story.mp4",
    120_000,
  );
}

// ---------------------------------------------------------------------------
// Vídeos dos posts (pedido de 2026-12-05).

let zscale: Promise<boolean> | null = null;

/** O ffmpeg tem o zscale (converte HDR pra cor comum)? A versão do servidor pode não ter. */
export function temConversaoHdr(): Promise<boolean> {
  zscale ??= naPasta({}, async (pasta) => / zscale /.test((await executar(["-filters"], pasta, 20_000)).saida)).catch(() => false);
  return zscale;
}

const CONVERSAO_HDR = "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p";

/**
 * Lê o vídeo que chegou: duração, se tem som, se é HDR — e um quadro (JPEG,
 * já de pé e com a cor comum) que entra nas artes e no editor como foto.
 */
export async function lerVideoDoPost(gravarOriginal: (caminho: string) => Promise<void>): Promise<InfoDoVideo & { quadro: Buffer }> {
  const converter = await temConversaoHdr();
  return naPasta({ "original.video": gravarOriginal }, async (pasta) => {
    const leitura = await executar(["-i", "original.video"], pasta, 60_000);
    const info = lerInfoDoFfmpeg(leitura.saida);
    if (info.duracaoSeg === null || !/Stream #\d+:\d+.*Video:/.test(leitura.saida)) throw new Error("Não reconheci esse arquivo como vídeo.");
    const momento = Math.min(1, info.duracaoSeg * 0.3).toFixed(2);
    const filtro = [info.hdr && converter ? CONVERSAO_HDR : "", "scale='min(iw,2160)':'min(ih,2160)':force_original_aspect_ratio=decrease"].filter(Boolean).join(",");
    const r = await executar(["-loglevel", "error", "-y", "-ss", momento, "-i", "original.video", "-frames:v", "1", "-vf", filtro, "-q:v", "2", "quadro.jpg"], pasta, 60_000);
    if (r.codigo !== 0) throw erroDoFfmpeg(r.codigo, r.saida);
    return { ...info, quadro: await fs.readFile(path.join(pasta, "quadro.jpg")) };
  });
}

/**
 * O vídeo de uma arte: o trecho do vídeo original na caixa da foto (filtro de
 * filtroDaArteEmVideo), com a marca (PNG) por cima e o som escolhido. MP4
 * pronto pro Instagram (Reels, story e item de carrossel).
 */
export function montarVideoDaArte(p: {
  gravarOriginal: (caminho: string) => Promise<void>;
  sobreposicao: Buffer;
  filtro: string;
  trecho: TrechoDoVideo;
  som: SomDoVideo;
  musica?: Buffer | null;
}): Promise<Buffer> {
  const duracao = p.trecho.duracao.toFixed(2);
  const entradas: Record<string, Entrada> = { "original.video": p.gravarOriginal, "marca.png": p.sobreposicao };
  let audio: string[];
  let mapaAudio: string;
  let filtroAudio = "";
  if (p.som === "musica" && p.musica) {
    entradas["musica.m4a"] = p.musica;
    audio = ["-stream_loop", "-1", "-i", "musica.m4a"];
    const fade = Math.min(1.5, p.trecho.duracao / 3);
    filtroAudio = `;[2:a]atrim=0:${duracao},afade=t=out:st=${(p.trecho.duracao - fade).toFixed(2)}:d=${fade.toFixed(2)}[a]`;
    mapaAudio = "[a]";
  } else if (p.som === "original") {
    audio = [];
    filtroAudio = `;[0:a:0]aresample=44100,apad[a]`;
    mapaAudio = "[a]";
  } else {
    // Sem som: uma faixa de silêncio (vídeo sem faixa de áudio às vezes é recusado).
    audio = ["-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100"];
    mapaAudio = "2:a";
  }
  return rodarFfmpeg(
    entradas,
    [
      "-ss", p.trecho.inicio.toFixed(2), "-t", duracao, "-i", "original.video",
      "-loop", "1", "-framerate", "30", "-i", "marca.png",
      ...audio,
      "-filter_complex", `${p.filtro}${filtroAudio}`,
      "-map", "[v]", "-map", mapaAudio,
      ...VIDEO_INSTAGRAM, "-crf", "23", "-maxrate", "4500k", "-bufsize", "9000k", "-g", "60", "-keyint_min", "60", "-sc_threshold", "0",
      ...AUDIO_AAC,
      "-t", duracao,
      "arte.mp4",
    ],
    "arte.mp4",
    280_000,
  );
}
