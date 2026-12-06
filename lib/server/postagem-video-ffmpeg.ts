import "server-only";
import { prisma } from "@/lib/db";
import { lerVideoDoPost, montarVideoDaArte, montarVideoStory, temConversaoHdr } from "@/lib/server/ffmpeg";
import { imagemDaArte } from "@/lib/server/marketing";
import { renderizarSobreposicao } from "@/lib/server/postagem-render";
import {
  artesEmVideo,
  bytesDoVideoMontado,
  estadoDaArteEmVideo,
  falhaNaMontagem,
  gravadorDoOriginal,
  guardarVideoMontado,
  registrarLeituraDoVideo,
  reivindicarMontagem,
} from "@/lib/server/postagem-video";
import { enviarArquivoTelegram } from "@/lib/server/telegram";
import type { DadosArte } from "@/lib/utils/postagem-arte";
import { chaveDoVideoDaArte, filtroDaArteEmVideo, somDoVideo, trechoDoVideo } from "@/lib/utils/postagem-video";

// O trabalho com ffmpeg dos vídeos dos posts (pedido de 2026-12-05) e do
// story com música (2026-10-29). Só as rotas com o binário importam este
// arquivo (api/imagem/arte-video e api/marketing/videos — ver next.config.ts);
// o resto do CRM chama essas rotas (servicoDeVideo em postagem-video.ts).

/** Lê o vídeo que chegou inteiro e cria o quadro dele no post. */
export async function lerVideoAqui(videoId: string): Promise<void> {
  const info = await lerVideoDoPost(gravadorDoOriginal(videoId));
  await registrarLeituraDoVideo(videoId, info);
}

/** Monta o MP4 da arte (o vídeo com a marca, ou a arte parada com a música) e guarda. */
async function montarAqui(arteId: string): Promise<void> {
  // O JPEG primeiro: a versão do desenho (renderizadaEm) entra na chave.
  const imagem = await imagemDaArte(arteId);
  if (!imagem) throw new Error("Arte não encontrada.");
  const arte = await prisma.postagemArte.findUniqueOrThrow({
    where: { id: arteId },
    select: {
      formato: true,
      dados: true,
      renderizadaEm: true,
      atualizadoEm: true,
      postagem: {
        select: {
          musicaId: true,
          musica: { select: { audio: true, duracaoSeg: true } },
          imagens: {
            where: { videoId: { not: null } },
            select: { id: true, largura: true, altura: true, video: { select: { id: true, inicioSeg: true, fimSeg: true, semSom: true, temSom: true, hdr: true, duracaoSeg: true } } },
          },
        },
      },
    },
  });
  const dados = arte.dados as unknown as DadosArte;
  const post = arte.postagem;
  const foto = dados.fotos.find((f) => post.imagens.some((i) => i.id === f.imagemId));
  const quadro = foto ? post.imagens.find((i) => i.id === foto.imagemId) : undefined;
  const video = quadro?.video ?? null;
  const chave = chaveDoVideoDaArte({ versaoArte: (arte.renderizadaEm ?? arte.atualizadoEm).getTime(), musicaId: post.musicaId, video });
  const musica = post.musica ? Buffer.from(post.musica.audio) : null;

  let mp4: Buffer;
  if (foto && quadro && video) {
    mp4 = await montarVideoDaArte({
      gravarOriginal: gravadorDoOriginal(video.id),
      sobreposicao: await renderizarSobreposicao(dados, quadro.id),
      filtro: filtroDaArteEmVideo({ w: dados.w, h: dados.h, foto, video: { largura: quadro.largura ?? 1, altura: quadro.altura ?? 1 }, hdr: video.hdr, tonemap: await temConversaoHdr() }),
      trecho: trechoDoVideo(video),
      som: somDoVideo(video, Boolean(musica)),
      musica,
    });
  } else if (arte.formato === "STORY" && musica && post.musica) {
    mp4 = await montarVideoStory(imagem.buffer, musica, post.musica.duracaoSeg);
  } else {
    throw new Error("Essa arte não sai em vídeo.");
  }
  await guardarVideoMontado(arteId, chave, mp4);
}

const esperar = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/**
 * Deixa o MP4 da arte em dia: pronto, monta agora (se ninguém está montando)
 * ou espera quem está montando, até o prazo. "nao" = a arte não sai em vídeo.
 */
export async function garantirVideoDaArte(arteId: string, prazoMs: number): Promise<"pronto" | "nao" | "ocupado"> {
  const fim = Date.now() + prazoMs;
  for (let montagens = 0; ; ) {
    const estado = await estadoDaArteEmVideo(arteId);
    if (!estado) return "nao";
    if (estado.pronto) return "pronto";
    if (montagens < 2 && (await reivindicarMontagem(arteId, estado.chave))) {
      montagens++;
      try {
        await montarAqui(arteId);
      } catch (e) {
        const motivo = e instanceof Error ? e.message : String(e);
        console.error(`[video] arte ${arteId}: ${motivo}`);
        await falhaNaMontagem(arteId, motivo);
        throw e;
      }
      await avisarNoTelegram(arteId).catch((e) => console.error(`[video] aviso no Telegram: ${e instanceof Error ? e.message : e}`));
      continue;
    }
    if (Date.now() > fim) return "ocupado";
    await esperar(3000);
  }
}

/**
 * Post pedido pelo Telegram (Postagem.avisoTelegram): cada vídeo com a marca
 * vai pro chat quando fica pronto; com todos prontos, para de mandar.
 */
async function avisarNoTelegram(arteId: string): Promise<void> {
  const arte = await prisma.postagemArte.findUnique({ where: { id: arteId }, select: { ordem: true, formato: true, postagemId: true, postagem: { select: { numero: true, avisoTelegram: true } } } });
  const chat = arte?.postagem.avisoTelegram;
  if (!arte || !chat) return;
  const todas = await artesEmVideo(arte.postagemId);
  const esta = todas.find((a) => a.arteId === arteId);
  if (!esta?.videoId) return;
  const bytes = await bytesDoVideoMontado(arteId);
  if (!bytes) return;
  const emPe = arte.formato === "STORY";
  const qual = emPe ? (todas.length === 1 ? "Reels e story" : "story") : arte.ordem === 0 ? "capa" : `slide ${arte.ordem + 1}`;
  await enviarArquivoTelegram(chat, {
    bytes,
    nome: `legaus-post-${arte.postagem.numero}-${arte.ordem + 1}.mp4`,
    mime: "video/mp4",
    legenda: `🎬 Post #${arte.postagem.numero} — vídeo com a marca (${qual}) pronto. A aprovação é no CRM.`,
  });
  // updateMany: o post pode ter sido apagado enquanto o vídeo montava.
  if (todas.every((a) => a.pronto || !a.videoId)) await prisma.postagem.updateMany({ where: { id: arte.postagemId }, data: { avisoTelegram: null } });
}
