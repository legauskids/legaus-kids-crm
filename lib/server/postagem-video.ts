import "server-only";
import fs from "node:fs/promises";
import sharp from "sharp";
import { after } from "next/server";
import type { FormatoArte, StatusPostagem } from "@prisma/client";
import { prisma } from "@/lib/db";
import { URL_BASE } from "@/lib/constants/app";
import { assinar } from "@/lib/server/cripto";
import type { DadosArte } from "@/lib/utils/postagem-arte";
import {
  chaveDoVideoDaArte,
  partesDoVideo,
  problemaDoVideo,
  tamanhoDaParteDoVideo,
  textoDoTrecho,
  trechoDoVideo,
  TAMANHO_PARTE_VIDEO,
  type InfoDoVideo,
} from "@/lib/utils/postagem-video";

// Vídeos nos posts do Marketing (pedido de 2026-12-05) — a parte do banco.
// O vídeo chega em partes de 3 MB e fica guardado inteiro; o ffmpeg lê o
// vídeo (duração, som, HDR e um quadro, que entra nas artes como se fosse
// foto) e depois monta o MP4 de cada arte com a marca por cima. O ffmpeg só
// roda nas rotas que têm o binário (lib/server/postagem-video-ffmpeg.ts):
// daqui elas são chamadas por link assinado (servicoDeVideo). Este arquivo
// não importa o ffmpeg — pode ser usado de página, action e do agente.

/** Envio que ficou pela metade (tela fechada no meio) é apagado depois disso. */
const ENVIO_ABANDONADO_MS = 6 * 60 * 60 * 1000;
export const MAX_VIDEOS_POR_POST = 10;
/** Montagem que passou disso caiu no meio (função cortada): outra pode começar. */
const MONTAGEM_TRAVADA_MS = 8 * 60 * 1000;

export async function iniciarVideoDoPost(postagemId: string, meta: { nome: string; mime: string; tamanho: number; ordem: number }) {
  const nome = meta.nome.trim().slice(0, 200) || "video.mp4";
  const problema = problemaDoVideo(meta.tamanho);
  if (problema) throw new Error(`O vídeo "${nome}" ${problema}.`);
  const post = await prisma.postagem.findUnique({ where: { id: postagemId }, select: { _count: { select: { videos: true } } } });
  if (!post) throw new Error("Post não encontrado.");
  if (post._count.videos >= MAX_VIDEOS_POR_POST) throw new Error(`No máximo ${MAX_VIDEOS_POR_POST} vídeos por post.`);
  await prisma.postagemVideo.deleteMany({ where: { processadoEm: null, criadoEm: { lt: new Date(Date.now() - ENVIO_ABANDONADO_MS) } } });
  return prisma.postagemVideo.create({
    data: { postagemId, nome, mime: meta.mime || "video/mp4", tamanho: meta.tamanho, partesTotal: partesDoVideo(meta.tamanho), ordem: meta.ordem },
    select: { id: true, partesTotal: true },
  });
}

export async function guardarParteDoVideo(videoId: string, indice: number, bytes: Buffer): Promise<void> {
  const v = await prisma.postagemVideo.findUnique({ where: { id: videoId }, select: { tamanho: true, processadoEm: true } });
  if (!v || v.processadoEm) throw new Error("Esse envio não está mais aberto — mande o vídeo de novo.");
  const esperado = tamanhoDaParteDoVideo(v.tamanho, indice);
  if (esperado === 0 || bytes.length !== esperado) throw new Error("Uma parte do vídeo chegou incompleta — mande de novo.");
  const dados = new Uint8Array(bytes);
  await prisma.postagemVideoParte.upsert({ where: { videoId_indice: { videoId, indice } }, create: { videoId, indice, bytes: dados }, update: { bytes: dados } });
}

/** Vídeo que já está inteiro na memória (Telegram, WhatsApp): guarda em partes. */
export async function guardarVideoInteiro(postagemId: string, bytes: Buffer, meta: { nome: string; mime: string; ordem: number }): Promise<string> {
  const v = await iniciarVideoDoPost(postagemId, { ...meta, tamanho: bytes.length });
  for (let i = 0; i < v.partesTotal; i++) await guardarParteDoVideo(v.id, i, bytes.subarray(i * TAMANHO_PARTE_VIDEO, (i + 1) * TAMANHO_PARTE_VIDEO));
  return v.id;
}

export async function videoChegouInteiro(videoId: string): Promise<boolean> {
  const [v, partes] = await Promise.all([
    prisma.postagemVideo.findUnique({ where: { id: videoId }, select: { partesTotal: true } }),
    prisma.postagemVideoParte.count({ where: { videoId } }),
  ]);
  return Boolean(v) && partes === v?.partesTotal;
}

/** Grava o vídeo original num arquivo (pro ffmpeg), uma parte por vez — o vídeo pode ter 300 MB. */
export function gravadorDoOriginal(videoId: string) {
  return async (caminho: string) => {
    const v = await prisma.postagemVideo.findUniqueOrThrow({ where: { id: videoId }, select: { partesTotal: true } });
    const arquivo = await fs.open(caminho, "w");
    try {
      for (let indice = 0; indice < v.partesTotal; indice++) {
        const parte = await prisma.postagemVideoParte.findUnique({ where: { videoId_indice: { videoId, indice } }, select: { bytes: true } });
        if (!parte) throw new Error("O vídeo não chegou inteiro — mande de novo.");
        await arquivo.write(parte.bytes);
      }
    } finally {
      await arquivo.close();
    }
  };
}

/**
 * O que o ffmpeg leu do vídeo: guarda e cria (ou troca) o quadro do vídeo
 * no post — uma PostagemImagem ligada a ele, que as artes usam como foto.
 */
export async function registrarLeituraDoVideo(videoId: string, info: InfoDoVideo & { quadro: Buffer }): Promise<void> {
  const v = await prisma.postagemVideo.findUniqueOrThrow({ where: { id: videoId }, select: { postagemId: true, ordem: true, imagem: { select: { id: true } } } });
  const meta = await sharp(info.quadro).metadata();
  const quadro = new Uint8Array(info.quadro);
  const medidas = { largura: meta.width ?? 1, altura: meta.height ?? 1 };
  await prisma.$transaction([
    prisma.postagemVideo.update({
      where: { id: videoId },
      data: { duracaoSeg: info.duracaoSeg, temSom: info.temSom, hdr: info.hdr, ...medidas, processadoEm: new Date() },
    }),
    v.imagem
      ? prisma.postagemImagem.update({ where: { id: v.imagem.id }, data: { imagemOriginal: quadro, imagemTratada: quadro, imagemOriginalMime: "image/jpeg", ...medidas } })
      : prisma.postagemImagem.create({
          // O quadro não passa pelo tratamento de cor das fotos: tem que bater com o vídeo.
          data: { postagemId: v.postagemId, ordem: v.ordem, imagemOriginal: quadro, imagemTratada: quadro, imagemOriginalMime: "image/jpeg", ...medidas, videoId },
        }),
  ]);
}

// ---------------------------------------------------------------------------
// Chamadas às rotas que têm o ffmpeg, por link assinado (2 h). Os testes
// trocam por chamada direta (servicoDeVideo é um objeto de propósito).

/** Story com música (2026-10-29) e, desde 2026-12-05, toda arte em vídeo: o MP4 vai por link assinado. */
export const FINALIDADE_VIDEO = "arte-video";
export const FINALIDADE_LEITURA = "ler-video";
const VALIDADE_LINK_S = 2 * 60 * 60;

function assinatura(id: string, finalidade: string): string {
  const exp = Math.floor(Date.now() / 1000) + VALIDADE_LINK_S;
  return `exp=${exp}&sig=${assinar(`${id}.${exp}`, finalidade)}`;
}

/** `versao` só muda o link (o navegador não reaproveita o vídeo anterior). */
export function urlPublicaDoVideo(arteId: string, versao?: string | null): string {
  return `${URL_BASE}/api/imagem/arte-video/${arteId}?${assinatura(arteId, FINALIDADE_VIDEO)}${versao ? `&m=${encodeURIComponent(versao)}` : ""}`;
}

function urlDeLeitura(videoId: string): string {
  return `${URL_BASE}/api/marketing/videos?ler=${videoId}&${assinatura(videoId, FINALIDADE_LEITURA)}`;
}

export const servicoDeVideo = {
  /** O ffmpeg lê o vídeo que chegou inteiro (duração, som, HDR e o quadro). */
  async ler(videoId: string): Promise<void> {
    const r = await fetch(urlDeLeitura(videoId), { method: "POST", signal: AbortSignal.timeout(115_000) }).catch(() => null);
    if (!r?.ok) {
      const erro = ((await r?.json().catch(() => null)) as { error?: string } | null)?.error;
      throw new Error(erro ?? "Não consegui ler o vídeo agora — tente de novo.");
    }
  },
  /** Monta o MP4 da arte (ou espera quem já está montando). true = pronto. */
  async montar(arteId: string, prazoMs = 285_000): Promise<boolean> {
    const r = await fetch(urlPublicaDoVideo(arteId), { headers: { Range: "bytes=0-1" }, signal: AbortSignal.timeout(prazoMs) }).catch(() => null);
    return Boolean(r?.ok && (r.headers.get("content-type") ?? "").startsWith("video/"));
  },
};

/** Roda depois da resposta (after) dentro de uma requisição; fora dela (scripts), roda solto. */
export function emSegundoPlano(tarefa: () => Promise<unknown>): void {
  const segura = () => tarefa().catch((e) => console.error(`[video] ${e instanceof Error ? e.message : e}`));
  try {
    after(segura);
  } catch {
    void segura();
  }
}

// ---------------------------------------------------------------------------
// Estado do MP4 de cada arte.

export type VideoDoPost = {
  id: string;
  imagemId: string | null;
  nome: string;
  duracaoSeg: number | null;
  inicioSeg: number;
  fimSeg: number | null;
  semSom: boolean;
  temSom: boolean;
  hdr: boolean;
  processado: boolean;
};

const CAMPOS_VIDEO = { id: true, nome: true, duracaoSeg: true, inicioSeg: true, fimSeg: true, semSom: true, temSom: true, hdr: true, processadoEm: true } as const;

export type ArteEmVideo = {
  arteId: string;
  ordem: number;
  formato: FormatoArte;
  /** O vídeo do post nessa arte; null = story de foto com música. */
  videoId: string | null;
  chave: string;
  pronto: boolean;
  montando: boolean;
  erro: string | null;
};

/** As artes do post que saem em vídeo (com vídeo do post, ou story com música) e se o MP4 está em dia. */
export async function artesEmVideo(postagemId: string): Promise<ArteEmVideo[]> {
  const p = await prisma.postagem.findUnique({
    where: { id: postagemId },
    select: {
      musicaId: true,
      imagens: { where: { videoId: { not: null } }, select: { id: true, video: { select: { id: true, inicioSeg: true, fimSeg: true, semSom: true } } } },
      artes: {
        orderBy: { ordem: "asc" },
        select: {
          id: true,
          ordem: true,
          formato: true,
          dados: true,
          renderizadaEm: true,
          atualizadoEm: true,
          video: { select: { chave: true, partesTotal: true, montandoChave: true, montandoDesde: true, erro: true } },
        },
      },
    },
  });
  if (!p) return [];
  const quadros = new Map(p.imagens.map((i) => [i.id, i.video]));
  return p.artes.flatMap((a) => {
    const foto = (a.dados as unknown as DadosArte).fotos.find((f) => quadros.has(f.imagemId));
    const video = foto ? (quadros.get(foto.imagemId) ?? null) : null;
    if (!video && !(a.formato === "STORY" && p.musicaId)) return [];
    // A versão da arte é a do desenho (renderizadaEm): o atualizadoEm muda até quando o próprio desenho é guardado.
    const chave = chaveDoVideoDaArte({ versaoArte: (a.renderizadaEm ?? a.atualizadoEm).getTime(), musicaId: p.musicaId, video });
    const g = a.video;
    return [
      {
        arteId: a.id,
        ordem: a.ordem,
        formato: a.formato,
        videoId: video?.id ?? null,
        chave,
        pronto: Boolean(g && g.chave === chave && g.partesTotal > 0),
        montando: Boolean(g?.montandoDesde && Date.now() - g.montandoDesde.getTime() < MONTAGEM_TRAVADA_MS),
        // Só vale o erro desta versão: mexeu no post, tenta de novo.
        erro: g?.erro && g.montandoChave === chave ? g.erro : null,
      },
    ];
  });
}

export async function estadoDaArteEmVideo(arteId: string): Promise<ArteEmVideo | null> {
  const arte = await prisma.postagemArte.findUnique({ where: { id: arteId }, select: { postagemId: true } });
  return arte ? ((await artesEmVideo(arte.postagemId)).find((a) => a.arteId === arteId) ?? null) : null;
}

/**
 * Reserva a montagem do MP4 da arte. Uma montagem por vez no sistema todo: o
 * vídeo original vai pro disco temporário da Vercel (512 MB, dividido com as
 * outras chamadas da mesma máquina).
 */
export async function reivindicarMontagem(arteId: string, chave: string): Promise<boolean> {
  const limite = new Date(Date.now() - MONTAGEM_TRAVADA_MS);
  if (await prisma.postagemArteVideo.count({ where: { arteId: { not: arteId }, montandoDesde: { gt: limite } } })) return false;
  await prisma.postagemArteVideo.upsert({ where: { arteId }, create: { arteId, chave: "" }, update: {} });
  const r = await prisma.postagemArteVideo.updateMany({
    where: { arteId, OR: [{ montandoDesde: null }, { montandoDesde: { lt: limite } }] },
    data: { montandoChave: chave, montandoDesde: new Date(), erro: null },
  });
  return r.count === 1;
}

export async function guardarVideoMontado(arteId: string, chave: string, mp4: Buffer): Promise<void> {
  const total = partesDoVideo(mp4.length);
  await prisma.$transaction([
    prisma.postagemArteVideoParte.deleteMany({ where: { arteId } }),
    ...Array.from({ length: total }, (_, indice) =>
      prisma.postagemArteVideoParte.create({ data: { arteId, indice, bytes: new Uint8Array(mp4.subarray(indice * TAMANHO_PARTE_VIDEO, (indice + 1) * TAMANHO_PARTE_VIDEO)) } }),
    ),
    prisma.postagemArteVideo.update({
      where: { arteId },
      data: { chave, tamanho: mp4.length, partesTotal: total, video: null, montandoChave: null, montandoDesde: null, erro: null, criadoEm: new Date() },
    }),
  ]);
}

/** A montagem falhou: libera a vez e guarda o motivo (montandoChave fica = a versão que falhou). */
export async function falhaNaMontagem(arteId: string, erro: string): Promise<void> {
  await prisma.postagemArteVideo.updateMany({ where: { arteId }, data: { montandoDesde: null, erro: erro.slice(0, 500) } });
}

/** O MP4 pronto da arte, pra servir em partes. */
export async function videoMontado(arteId: string): Promise<{ tamanho: number; partesTotal: number } | null> {
  const v = await prisma.postagemArteVideo.findUnique({ where: { arteId }, select: { tamanho: true, partesTotal: true } });
  return v && v.partesTotal > 0 ? v : null;
}

export async function parteDoVideoMontado(arteId: string, indice: number): Promise<Uint8Array | null> {
  const p = await prisma.postagemArteVideoParte.findUnique({ where: { arteId_indice: { arteId, indice } }, select: { bytes: true } });
  return p?.bytes ?? null;
}

export async function bytesDoVideoMontado(arteId: string): Promise<Buffer | null> {
  const partes = await prisma.postagemArteVideoParte.findMany({ where: { arteId }, orderBy: { indice: "asc" }, select: { bytes: true } });
  return partes.length ? Buffer.concat(partes.map((p) => Buffer.from(p.bytes))) : null;
}

/** Monta, uma por vez, os MP4 do post que estão desatualizados (depois de uma mudança, em segundo plano). */
export async function montarVideosDoPost(postagemId: string): Promise<void> {
  for (const a of await artesEmVideo(postagemId)) {
    if (!a.pronto) await servicoDeVideo.montar(a.arteId).catch(() => false);
  }
}

// ---------------------------------------------------------------------------
// Vídeos do post na tela, no assistente e no agente.

export async function videosDoPost(postagemId: string): Promise<VideoDoPost[]> {
  const videos = await prisma.postagemVideo.findMany({ where: { postagemId }, orderBy: { ordem: "asc" }, select: { ...CAMPOS_VIDEO, imagem: { select: { id: true } } } });
  return videos.map(({ processadoEm, imagem, ...v }) => ({ ...v, imagemId: imagem?.id ?? null, processado: Boolean(processadoEm) }));
}

const VOLTA_PRA_REVISAO: StatusPostagem[] = ["APROVADO", "AGENDADO"];

/** Trecho (início/fim, em segundos) e som do vídeo. Post aprovado/agendado volta pra revisão: o vídeo mudou. */
export async function ajustarVideoDoPost(
  videoId: string,
  ajuste: { inicioSeg?: number | null; fimSeg?: number | null; semSom?: boolean },
): Promise<{ postagemId: string; trecho: string; voltouPraRevisao: boolean }> {
  const v = await prisma.postagemVideo.findUnique({ where: { id: videoId }, select: { postagemId: true, duracaoSeg: true, inicioSeg: true, fimSeg: true, postagem: { select: { status: true } } } });
  if (!v) throw new Error("Vídeo não encontrado.");
  if (v.postagem.status === "PUBLICANDO" || v.postagem.status === "PUBLICADO") throw new Error("Esse post já foi publicado (ou está saindo agora).");
  const numero = (n: number | null | undefined) => (typeof n === "number" && Number.isFinite(n) ? Math.max(0, Math.round(n * 10) / 10) : null);
  const inicioSeg = ajuste.inicioSeg === undefined ? v.inicioSeg : (numero(ajuste.inicioSeg) ?? 0);
  const fimSeg = ajuste.fimSeg === undefined ? v.fimSeg : numero(ajuste.fimSeg);
  if (fimSeg !== null && fimSeg <= inicioSeg) throw new Error("O fim do trecho tem que vir depois do início.");
  const voltouPraRevisao = VOLTA_PRA_REVISAO.includes(v.postagem.status);
  await prisma.$transaction([
    prisma.postagemVideo.update({ where: { id: videoId }, data: { inicioSeg, fimSeg, ...(ajuste.semSom !== undefined && { semSom: ajuste.semSom }) } }),
    ...(voltouPraRevisao ? [prisma.postagem.update({ where: { id: v.postagemId }, data: { status: "AGUARDANDO_APROVACAO", agendadaPara: null } })] : []),
  ]);
  return { postagemId: v.postagemId, trecho: textoDoTrecho(trechoDoVideo({ duracaoSeg: v.duracaoSeg, inicioSeg, fimSeg })), voltouPraRevisao };
}
