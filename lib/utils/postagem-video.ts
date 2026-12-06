// Vídeos nos posts do Marketing (pedido de 2026-12-05). Regras puras e
// testáveis: limites do envio, o que o ffmpeg conta do arquivo, o trecho que
// entra (até 60 s — limite do story e do carrossel do Instagram) e o filtro
// que põe o vídeo na caixa da arte, com a marca por cima. Quem roda o ffmpeg
// é lib/server/ffmpeg.ts.

import { CORES_MARCA, recorteDaFoto, type FotoArte } from "./postagem-arte";

/** Partes de 3 MB: o limite de envio da Vercel é ~4,5 MB por chamada. */
export const TAMANHO_PARTE_VIDEO = 3 * 1024 * 1024;
export const MAIOR_VIDEO = 300 * 1024 * 1024;
/** Story e item de carrossel do Instagram: de 3 a 60 s. */
export const DURACAO_MAXIMA_S = 60;
export const DURACAO_MINIMA_S = 3;

export function partesDoVideo(tamanho: number): number {
  return Math.max(1, Math.ceil(tamanho / TAMANHO_PARTE_VIDEO));
}

/** Tamanho exato da parte `indice` (a última é menor). 0 = índice fora do arquivo. */
export function tamanhoDaParteDoVideo(tamanho: number, indice: number): number {
  if (!Number.isInteger(indice) || indice < 0 || indice >= partesDoVideo(tamanho)) return 0;
  return Math.min(TAMANHO_PARTE_VIDEO, tamanho - indice * TAMANHO_PARTE_VIDEO);
}

const EXTENSOES_VIDEO = /\.(mp4|mov|m4v|3gp|webm|mkv|avi)$/i;

export function ehVideo(mime: string | null | undefined, nome?: string | null): boolean {
  return Boolean(mime?.startsWith("video/")) || EXTENSOES_VIDEO.test(nome ?? "");
}

export function problemaDoVideo(tamanho: number): string | null {
  if (!Number.isFinite(tamanho) || tamanho <= 0) return "está vazio";
  if (tamanho > MAIOR_VIDEO) return `passa de ${MAIOR_VIDEO / 1024 / 1024} MB`;
  return null;
}

export type InfoDoVideo = { duracaoSeg: number | null; temSom: boolean; hdr: boolean };

/** O que o `ffmpeg -i` conta do arquivo (o ffmpeg-static não traz o ffprobe). */
export function lerInfoDoFfmpeg(saida: string): InfoDoVideo {
  const d = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(saida);
  const duracaoSeg = d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : null;
  const linhaVideo = saida.split("\n").find((l) => /Stream #\d+:\d+.*Video:/.test(l)) ?? "";
  return {
    duracaoSeg: duracaoSeg && duracaoSeg > 0 ? Math.round(duracaoSeg * 100) / 100 : null,
    temSom: /Stream #\d+:\d+.*Audio:/.test(saida),
    // HLG (iPhone) ou PQ: sem conversão, a cor sai "lavada" no vídeo comum.
    hdr: /arib-std-b67|smpte2084/.test(linhaVideo),
  };
}

export type TrechoDoVideo = { inicio: number; duracao: number };

/**
 * O trecho que entra: do início escolhido até o fim escolhido (sem fim, até o
 * fim do vídeo), no máximo 60 s. Início que não deixa 3 s volta pro começo.
 */
export function trechoDoVideo(v: { duracaoSeg: number | null; inicioSeg: number; fimSeg: number | null }): TrechoDoVideo {
  const total = v.duracaoSeg ?? DURACAO_MAXIMA_S;
  const arred = (n: number) => Math.round(n * 100) / 100;
  let inicio = Math.max(0, Number.isFinite(v.inicioSeg) ? v.inicioSeg : 0);
  if (inicio > total - Math.min(DURACAO_MINIMA_S, total)) inicio = 0;
  const fim = Math.min(total, v.fimSeg && v.fimSeg > inicio ? v.fimSeg : total, inicio + DURACAO_MAXIMA_S);
  return { inicio: arred(inicio), duracao: arred(Math.max(fim - inicio, Math.min(DURACAO_MINIMA_S, total - inicio))) };
}

/** "0:05 a 0:20 (15 s)" */
export function textoDoTrecho(t: TrechoDoVideo): string {
  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  return `${mmss(t.inicio)} a ${mmss(t.inicio + t.duracao)} (${Math.round(t.duracao)} s)`;
}

/** De onde vem o som do vídeo da arte. */
export type SomDoVideo = "original" | "mudo" | "musica";

export function somDoVideo(v: { temSom: boolean; semSom: boolean }, temMusica: boolean): SomDoVideo {
  if (temMusica) return "musica";
  return v.semSom || !v.temSom ? "mudo" : "original";
}

/**
 * Versão do vídeo montado de uma arte: muda quando o desenho da arte, a
 * música, o trecho ou o som mudam (aí o MP4 é refeito).
 */
export function chaveDoVideoDaArte(p: { versaoArte: number; musicaId: string | null; video?: { id: string; inicioSeg: number; fimSeg: number | null; semSom: boolean } | null }): string {
  const v = p.video ? `${p.video.id}:${p.video.inicioSeg}:${p.video.fimSeg ?? ""}:${p.video.semSom ? 1 : 0}` : "";
  return `${p.versaoArte}|${p.musicaId ?? ""}|${v}`;
}

/** Converte HDR (HLG/PQ) pra vídeo comum, com zscale (se o ffmpeg tiver). */
const TONEMAP = "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv";

const par = (n: number) => Math.max(2, n + (n % 2));
const hex = (cor: string) => `0x${cor.replace("#", "")}`;

/**
 * Filtro do ffmpeg da arte em vídeo: o vídeo (entrada 0) entra na caixa da
 * foto com o mesmo recorte da arte parada (recorteDaFoto: ponto focal e zoom
 * do editor; zoom < 1 = inteiro, com o próprio vídeo desfocado no fundo), vai
 * pro fundo verde-azulado da arte e recebe por cima a marca (entrada 1: PNG
 * com o título, os selos, a logo e um buraco na caixa). Sai em [v].
 */
export function filtroDaArteEmVideo(p: { w: number; h: number; foto: FotoArte; video: { largura: number; altura: number }; hdr: boolean; tonemap: boolean }): string {
  const r = recorteDaFoto(p.video, p.foto);
  const rw = par(r.rw);
  const rh = par(r.rh);
  const cw = Math.min(r.w, rw);
  const ch = Math.min(r.h, rh);
  const left = Math.max(0, Math.min(r.left, rw - cw));
  const top = Math.max(0, Math.min(r.top, rh - ch));
  const cor = p.hdr && p.tonemap ? `,${TONEMAP}` : "";
  const [x0, y0] = p.foto.box.map(Math.round);
  const etapas = r.preenche
    ? [`[0:v]fps=30,scale=${rw}:${rh}:flags=bicubic,crop=${cw}:${ch}:${left}:${top},setsar=1${cor},format=yuv420p[foto]`]
    : [
        `[0:v]fps=30,split=2[a][b]`,
        `[a]scale=${r.w}:${r.h}:force_original_aspect_ratio=increase,crop=${r.w}:${r.h},boxblur=24:2,setsar=1[fundo]`,
        `[b]scale=${rw}:${rh}:flags=bicubic,crop=${cw}:${ch}:${left}:${top},setsar=1[nitida]`,
        `[fundo][nitida]overlay=${r.dx}:${r.dy}${cor},format=yuv420p[foto]`,
      ];
  return [
    ...etapas,
    `[foto]pad=${p.w}:${p.h}:${x0}:${y0}:color=${hex(CORES_MARCA.teal)}[base]`,
    `[base][1:v]overlay=0:0:format=auto,format=yuv420p[v]`,
  ].join(";");
}
