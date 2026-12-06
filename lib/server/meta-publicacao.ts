import "server-only";
import type { Prisma, StatusPostagem } from "@prisma/client";
import { prisma } from "@/lib/db";
import { URL_BASE } from "@/lib/constants/app";
import { assinar } from "@/lib/server/cripto";
import { imagemDaArte, SO_STORY } from "@/lib/server/marketing";
import { ErroMeta, GRAPH_VIDEO, graph, obterConexao, verificarConexao, type ConexaoAtiva } from "@/lib/server/meta";
import { artesEmVideo, servicoDeVideo, urlPublicaDoVideo, type ArteEmVideo } from "@/lib/server/postagem-video";
import { destinatarioDosAvisos } from "@/lib/server/push-bancario";
import { enviarRespostaTelegram } from "@/lib/server/telegram";
import {
  feedDoFacebook,
  itensDaPublicacao,
  MAX_IMAGENS_CARROSSEL,
  nadaPendente,
  partesPendentes,
  type ArteParaPublicar,
  type PublicacaoMeta,
} from "@/lib/utils/meta-publicacao";
import type { ConteudoPostagem } from "@prisma/client";

// Publica um post aprovado na Meta (etapa 3, aprovada em 2026-10-21):
// Instagram (carrossel ou foto única no feed + story) e Página do Facebook
// (post com as fotos do carrossel). A Meta baixa cada JPEG por um link
// público assinado que vale 2 h (/api/imagem/arte-publica). O que já saiu
// fica salvo em Postagem.publicacao a cada parte: "tentar de novo" só refaz
// o que falhou. Nada é publicado sem o post estar aprovado — quem decide é o
// Marcos, no botão (ou agendando).
// Vídeos (2026-12-05): arte com vídeo sai como MP4 (/api/imagem/arte-video) —
// feed de um vídeo só vira Reels, carrossel leva o vídeo como item, story
// sai em vídeo, e a Página recebe o vídeo (ou só as fotos, se misturado).

const FINALIDADE_LINK = "arte-publica";
const VALIDADE_LINK_S = 2 * 60 * 60;

export function urlPublicaDaArte(arteId: string): string {
  const exp = Math.floor(Date.now() / 1000) + VALIDADE_LINK_S;
  return `${URL_BASE}/api/imagem/arte-publica/${arteId}?exp=${exp}&sig=${assinar(`${arteId}.${exp}`, FINALIDADE_LINK)}`;
}

export { FINALIDADE_LINK };
export { FINALIDADE_VIDEO, urlPublicaDoVideo } from "@/lib/server/postagem-video";

/** As artes do post como vão ser publicadas: quais saem em vídeo (MP4) e o que vai pro feed e pro story. */
export function planoDaPublicacao(artes: { id: string; formato: "FEED" | "STORY" }[], emVideo: ArteEmVideo[], conteudo: ConteudoPostagem) {
  const video = new Set(emVideo.map((a) => a.arteId));
  const lista: ArteParaPublicar[] = artes.map((a) => ({ id: a.id, formato: a.formato, video: video.has(a.id) }));
  return itensDaPublicacao(lista, !SO_STORY.includes(conteudo));
}

/** O MP4 da arte já montado antes de dar o link pra Meta (ela não espera o ffmpeg) — e erro com motivo claro. */
async function linkDoVideoPronto(arteId: string, nome: string): Promise<string> {
  if (!(await servicoDeVideo.montar(arteId, 200_000))) {
    throw new Error(`O vídeo ${nome} ainda não ficou pronto — espere uns minutos e toque em Tentar de novo.`);
  }
  return urlPublicaDoVideo(arteId);
}

/** Passa o post pra PUBLICANDO se ele estiver num dos estados pedidos (vale como trava contra publicar duas vezes). */
export async function reivindicarParaPublicar(postagemId: string, de: StatusPostagem[]): Promise<boolean> {
  const r = await prisma.postagem.updateMany({ where: { id: postagemId, status: { in: de } }, data: { status: "PUBLICANDO", erroPublicacao: null } });
  return r.count === 1;
}

const APROVADOS: StatusPostagem[] = ["APROVADO", "AGENDADO", "ERRO"];

/**
 * O story foi postado à mão pelo celular, com música do Instagram (a API não
 * põe música — pedido de 2026-10-29). Fica registrado e o CRM não publica o
 * story de novo; se não sobrar nada (post só de story, ou feed já publicado),
 * o post vira PUBLICADO e sai do agendamento.
 */
export async function registrarStoryPeloCelular(postagemId: string): Promise<{ ok: true; terminou: boolean } | { ok: false; error: string }> {
  const post = await prisma.postagem.findUnique({
    where: { id: postagemId },
    select: { status: true, conteudo: true, publicacao: true, publicarNoInstagram: true, publicarNoFacebook: true, artes: { orderBy: { ordem: "asc" }, select: { id: true, formato: true } } },
  });
  if (!post) return { ok: false, error: "Post não encontrado." };
  if (!APROVADOS.includes(post.status)) {
    const motivo = { PUBLICANDO: "O post está sendo publicado agora — espere terminar.", PUBLICADO: "Esse post já está publicado." } as Partial<Record<StatusPostagem, string>>;
    return { ok: false, error: motivo[post.status] ?? "Aprove o post antes de postar o story." };
  }
  const plano = planoDaPublicacao(post.artes, await artesEmVideo(postagemId), post.conteudo);
  const feed = plano.feed.length;
  const story = plano.stories.length;
  if (story === 0) return { ok: false, error: "Esse post não tem story." };

  const anterior: PublicacaoMeta = (post.publicacao as PublicacaoMeta | null) ?? {};
  const feito: PublicacaoMeta = { ...anterior, instagram: { ...anterior.instagram, storyPeloCelularEm: new Date().toISOString() } };
  const terminou = nadaPendente(partesPendentes({ feed, story }, { instagram: post.publicarNoInstagram, facebook: post.publicarNoFacebook && feed > 0 }, feito));
  const r = await prisma.postagem.updateMany({
    where: { id: postagemId, status: post.status },
    data: {
      publicacao: feito as unknown as Prisma.InputJsonValue,
      ...(terminou && { status: "PUBLICADO" as const, publicadaEm: new Date(), agendadaPara: null, erroPublicacao: null }),
    },
  });
  if (r.count !== 1) return { ok: false, error: "O post mudou enquanto isso — recarregue a página." };
  return { ok: true, terminou };
}

const esperar =(ms: number) => new Promise((ok) => setTimeout(ok, ms));

/** Acesso expirado/revogado (código 190): as outras partes vão falhar igual — para na primeira. */
const acessoCaiu = (e: unknown) => e instanceof ErroMeta && e.codigo === 190;

/** O Instagram processa o contêiner antes de publicar: espera ficar pronto (imagem costuma ser na hora; vídeo leva mais). */
async function esperarConteiner(id: string, token: string, video = false): Promise<void> {
  const midia = video ? "o vídeo" : "a imagem";
  for (let i = 0; i < (video ? 90 : 15); i++) {
    const r = await graph<{ status_code?: string }>(`/${id}`, { fields: "status_code", access_token: token });
    if (r.status_code === "FINISHED" || r.status_code === undefined) return;
    if (r.status_code === "ERROR" || r.status_code === "EXPIRED") throw new Error(`O Instagram não aceitou ${midia} (${r.status_code}).`);
    await esperar(2000);
  }
  throw new Error(`O Instagram demorou demais pra processar ${midia} — tente de novo.`);
}

/** Um item do feed: o link do JPEG ou do MP4 (vídeo). */
type ItemDoFeed = { url: string; video: boolean };

async function publicarFeedInstagram(conexao: ConexaoAtiva, itens: ItemDoFeed[], legenda: string): Promise<{ id: string; link: string | null }> {
  const ig = conexao.instagramId as string;
  const token = conexao.token;
  let conteiner: string;
  const unico = itens.length === 1 ? itens[0] : null;
  if (unico?.video) {
    // Vídeo sozinho no feed é Reels (o tipo VIDEO não existe mais na API).
    conteiner = (await graph<{ id: string }>(`/${ig}/media`, { media_type: "REELS", video_url: unico.url, caption: legenda, share_to_feed: "true", access_token: token }, "POST")).id;
  } else if (unico) {
    conteiner = (await graph<{ id: string }>(`/${ig}/media`, { image_url: unico.url, caption: legenda, access_token: token }, "POST")).id;
  } else {
    const filhos: { id: string; video: boolean }[] = [];
    for (const item of itens.slice(0, MAX_IMAGENS_CARROSSEL)) {
      const fonte = item.video ? { media_type: "VIDEO", video_url: item.url } : { image_url: item.url };
      filhos.push({ id: (await graph<{ id: string }>(`/${ig}/media`, { ...fonte, is_carousel_item: "true", access_token: token }, "POST")).id, video: item.video });
    }
    for (const filho of filhos) await esperarConteiner(filho.id, token, filho.video);
    conteiner = (await graph<{ id: string }>(`/${ig}/media`, { media_type: "CAROUSEL", children: filhos.map((f) => f.id).join(","), caption: legenda, access_token: token }, "POST")).id;
  }
  await esperarConteiner(conteiner, token, Boolean(unico?.video));
  const publicado = await graph<{ id: string }>(`/${ig}/media_publish`, { creation_id: conteiner, access_token: token }, "POST");
  const link = await graph<{ permalink?: string }>(`/${publicado.id}`, { fields: "permalink", access_token: token })
    .then((r) => r.permalink ?? null)
    .catch(() => null);
  return { id: publicado.id, link };
}

async function publicarStoryInstagram(conexao: ConexaoAtiva, midia: { imagem: string } | { video: string }): Promise<string> {
  const ig = conexao.instagramId as string;
  const fonte = "video" in midia ? { video_url: midia.video } : { image_url: midia.imagem };
  const conteiner = (await graph<{ id: string }>(`/${ig}/media`, { ...fonte, media_type: "STORIES", access_token: conexao.token }, "POST")).id;
  await esperarConteiner(conteiner, conexao.token, "video" in midia);
  return (await graph<{ id: string }>(`/${ig}/media_publish`, { creation_id: conteiner, access_token: conexao.token }, "POST")).id;
}

async function publicarNaPagina(conexao: ConexaoAtiva, urls: string[], legenda: string): Promise<{ id: string; link: string | null }> {
  const fotos: string[] = [];
  for (const url of urls.slice(0, MAX_IMAGENS_CARROSSEL)) {
    fotos.push((await graph<{ id: string }>(`/${conexao.paginaId}/photos`, { url, published: "false", access_token: conexao.token }, "POST")).id);
  }
  const parametros: Record<string, string> = { message: legenda, access_token: conexao.token };
  fotos.forEach((id, i) => (parametros[`attached_media[${i}]`] = JSON.stringify({ media_fbid: id })));
  const post = await graph<{ id: string }>(`/${conexao.paginaId}/feed`, parametros, "POST");
  const link = await graph<{ permalink_url?: string }>(`/${post.id}`, { fields: "permalink_url", access_token: conexao.token })
    .then((r) => r.permalink_url ?? null)
    .catch(() => null);
  return { id: post.id, link };
}

/** Vídeo na Página (2026-12-05): a Meta baixa o MP4 pelo link e publica depois de processar. */
async function publicarVideoNaPagina(conexao: ConexaoAtiva, url: string, legenda: string): Promise<{ id: string; link: string | null }> {
  const video = await graph<{ id: string }>(`/${conexao.paginaId}/videos`, { file_url: url, description: legenda, access_token: conexao.token }, "POST", GRAPH_VIDEO);
  const link = await graph<{ permalink_url?: string }>(`/${video.id}`, { fields: "permalink_url", access_token: conexao.token })
    .then((r) => (r.permalink_url ? new URL(r.permalink_url, "https://www.facebook.com").toString() : null))
    .catch(() => null);
  return { id: video.id, link };
}

async function avisarNoTelegram(mensagem: string): Promise<void> {
  try {
    const destino = await destinatarioDosAvisos();
    if (destino?.telegramId) await enviarRespostaTelegram(destino.telegramId, { mensagem });
  } catch (erro) {
    console.error(`[meta] não consegui avisar no Telegram: ${erro instanceof Error ? erro.message : erro}`);
  }
}

/**
 * Publica o que falta do post (que já deve estar em PUBLICANDO — ver
 * reivindicarParaPublicar). Termina em PUBLICADO ou ERRO, salvando cada parte
 * que saiu, e avisa no Telegram.
 */
export async function publicarPostagem(
  postagemId: string,
  /** Só pros testes: a conexão (de mentira) no lugar da guardada no banco. */
  opcoes: { conexao?: ConexaoAtiva } = {},
): Promise<{ ok: boolean; mensagem: string }> {
  const post = await prisma.postagem.findUniqueOrThrow({
    where: { id: postagemId },
    select: {
      numero: true,
      conteudo: true,
      legenda: true,
      publicacao: true,
      publicarNoInstagram: true,
      publicarNoFacebook: true,
      musicaId: true,
      artes: { orderBy: { ordem: "asc" }, select: { id: true, formato: true } },
    },
  });
  const feito: PublicacaoMeta = (post.publicacao as PublicacaoMeta | null) ?? {};
  const salvar = () => prisma.postagem.update({ where: { id: postagemId }, data: { publicacao: feito as unknown as Prisma.InputJsonValue } });
  const falhas: string[] = [];
  const saiu: string[] = [];
  // Avisos que não impedem o post de ficar publicado (ex.: na Página foram só as fotos).
  const avisos: string[] = [];

  try {
    const conexao = opcoes.conexao ?? (await obterConexao());
    if (!conexao) throw new Error("O CRM não está conectado à Meta — conecte em Configurações → Instagram e Facebook.");
    const { feed, stories, reels } = planoDaPublicacao(post.artes, await artesEmVideo(postagemId), post.conteudo);
    // Na Página vai o feed: post só de story não vai pro Facebook.
    const destinos = { instagram: post.publicarNoInstagram && Boolean(conexao.instagramId), facebook: post.publicarNoFacebook && conexao.podeFacebook && feed.length > 0 };
    const pendente = partesPendentes({ feed: feed.length, story: stories.length }, destinos, feito);
    if (post.publicarNoInstagram && !conexao.instagramId) falhas.push("Instagram: a Página conectada não tem Instagram ligado");
    if (post.publicarNoFacebook && feed.length > 0 && !conexao.podeFacebook) falhas.push("Facebook: falta a permissão pages_manage_posts no app (passo 4.9)");
    if (!destinos.instagram && !destinos.facebook) throw new Error(falhas.join(" · ") || "Nenhuma rede marcada pra publicar.");

    // A Meta baixa as imagens e os vídeos na hora: desenha e monta antes pra ela não esperar.
    for (const arte of post.artes) await imagemDaArte(arte.id);
    const nomeDaArte = (a: ArteParaPublicar) => `da arte ${post.artes.findIndex((x) => x.id === a.id) + 1}`;
    const linkDa = async (a: ArteParaPublicar) => (a.video ? linkDoVideoPronto(a.id, nomeDaArte(a)) : urlPublicaDaArte(a.id));
    const legenda = post.legenda ?? "";

    if (pendente.instagramFeed) {
      try {
        const itens: ItemDoFeed[] = [];
        for (const a of feed.slice(0, MAX_IMAGENS_CARROSSEL)) itens.push({ url: await linkDa(a), video: a.video });
        const r = await publicarFeedInstagram(conexao, itens, legenda);
        feito.instagram = { ...feito.instagram, feedId: r.id, feedLink: r.link ?? undefined };
        await salvar();
        saiu.push(`Instagram (${reels ? "Reels" : feed.length > 1 ? `carrossel de ${Math.min(feed.length, MAX_IMAGENS_CARROSSEL)}` : "foto"})`);
      } catch (e) {
        if (acessoCaiu(e)) throw e;
        falhas.push(`Instagram feed: ${e instanceof Error ? e.message : e}`);
      }
    }
    if (pendente.instagramStory) {
      for (const [i, arte] of stories.entries()) {
        if (feito.instagram?.storyIds?.[i]) continue;
        try {
          // Story em vídeo: o vídeo do post com a marca, ou a arte parada com a música.
          const midia = arte.video ? { video: await linkDoVideoPronto(arte.id, "do story") } : { imagem: urlPublicaDaArte(arte.id) };
          const id = await publicarStoryInstagram(conexao, midia);
          feito.instagram = { ...feito.instagram, storyIds: [...(feito.instagram?.storyIds ?? []), id] };
          await salvar();
          saiu.push(arte.video ? (post.musicaId ? "story do Instagram (vídeo com música)" : "story do Instagram (vídeo)") : "story do Instagram");
        } catch (e) {
          if (acessoCaiu(e)) throw e;
          falhas.push(`Story: ${e instanceof Error ? e.message : e}`);
          break;
        }
      }
    }
    if (pendente.facebook) {
      try {
        const fb = feedDoFacebook(feed);
        const r = fb.video
          ? await publicarVideoNaPagina(conexao, await linkDa(fb.video), legenda)
          : await publicarNaPagina(conexao, await Promise.all(fb.fotos.map((a) => urlPublicaDaArte(a.id))), legenda);
        feito.facebook = { postId: r.id, link: r.link ?? undefined };
        await salvar();
        saiu.push(fb.video ? "Página do Facebook (vídeo)" : "Página do Facebook");
        if (fb.aviso) avisos.push(`Facebook: ${fb.aviso}`);
      } catch (e) {
        if (acessoCaiu(e)) throw e;
        falhas.push(`Facebook: ${e instanceof Error ? e.message : e}`);
      }
    }

    const restante = partesPendentes({ feed: feed.length, story: stories.length }, destinos, feito);
    const tudoCerto = nadaPendente(restante) && !falhas.some((f) => !f.startsWith("Facebook: falta") && !f.startsWith("Instagram: a Página"));
    falhas.push(...avisos);
    await prisma.postagem.update({
      where: { id: postagemId },
      data: tudoCerto
        ? { status: "PUBLICADO", publicadaEm: new Date(), agendadaPara: null, erroPublicacao: falhas.length ? falhas.join(" · ") : null }
        : { status: "ERRO", erroPublicacao: falhas.join(" · ") || "A publicação não terminou." },
    });
    const link = [feito.instagram?.feedLink, feito.facebook?.link].filter(Boolean).join("\n");
    const mensagem = tudoCerto
      ? `✅ Post #${post.numero} publicado${saiu.length ? `: ${saiu.join(", ")}` : ""}.${link ? `\n${link}` : ""}${falhas.length ? `\n⚠️ ${falhas.join(" · ")}` : ""}`
      : `⚠️ Post #${post.numero}: a publicação não terminou.${saiu.length ? ` Saiu: ${saiu.join(", ")}.` : ""}\n${falhas.join("\n")}\nAbra o post no CRM e toque em Tentar de novo (só refaz o que falhou).`;
    await avisarNoTelegram(mensagem);
    return { ok: tudoCerto, mensagem };
  } catch (e) {
    const motivo = e instanceof Error ? e.message : "Falha desconhecida.";
    // Configurações → Instagram e Facebook passa a mostrar a conexão com problema.
    if (acessoCaiu(e)) await prisma.conexaoMeta.updateMany({ where: { id: "principal" }, data: { erro: motivo, verificadoEm: new Date() } });
    await prisma.postagem.update({ where: { id: postagemId }, data: { status: "ERRO", erroPublicacao: motivo, publicacao: feito as unknown as Prisma.InputJsonValue } });
    const mensagem = `⚠️ Post #${post.numero} não foi publicado${saiu.length ? ` por inteiro (saiu: ${saiu.join(", ")})` : ""}: ${motivo}`;
    await avisarNoTelegram(mensagem);
    return { ok: false, mensagem };
  }
}

const PRAZO_RELOGIO_MS = 200_000;
/** PUBLICANDO por mais que isso = a publicação caiu no meio (função cortada). */
const PUBLICANDO_TRAVADO_MS = 15 * 60 * 1000;
const VERIFICAR_CONEXAO_MS = 20 * 60 * 60 * 1000;

/**
 * Chamado a cada minuto pelo relógio (o whatsapp-service do servidor da
 * Legaus): publica os agendados que venceram, destrava publicação que caiu
 * e testa a conexão uma vez por dia (avisa no Telegram se caiu).
 */
export async function rodarRelogioDePublicacao(): Promise<{ publicados: number; erros: number; verificou: boolean; montouVideo: boolean }> {
  const inicio = Date.now();
  await prisma.postagem.updateMany({
    where: { status: "PUBLICANDO", atualizadoEm: { lt: new Date(Date.now() - PUBLICANDO_TRAVADO_MS) } },
    data: { status: "ERRO", erroPublicacao: "A publicação foi interrompida no meio — confira no Instagram/Facebook o que saiu e toque em Tentar de novo." },
  });

  let publicados = 0;
  let erros = 0;
  const vencidos = await prisma.postagem.findMany({ where: { status: "AGENDADO", agendadaPara: { lte: new Date() } }, orderBy: { agendadaPara: "asc" }, select: { id: true } });
  for (const { id } of vencidos) {
    if (Date.now() - inicio > PRAZO_RELOGIO_MS) break;
    // Vídeo ainda sem montar: monta agora e publica na próxima volta do relógio.
    const faltando = (await artesEmVideo(id)).find((a) => !a.pronto);
    // (Se a montagem deu erro, segue: a publicação tenta mais uma vez e, falhando, o post vai pra ERRO com o motivo.)
    if (faltando && !faltando.erro) {
      await servicoDeVideo.montar(faltando.arteId, Math.max(10_000, PRAZO_RELOGIO_MS - (Date.now() - inicio)));
      continue;
    }
    if (!(await reivindicarParaPublicar(id, ["AGENDADO"]))) continue;
    const r = await publicarPostagem(id);
    if (r.ok) publicados++;
    else erros++;
  }
  const videos = Date.now() - inicio < 60_000 ? await montarUmVideoPendente(PRAZO_RELOGIO_MS - (Date.now() - inicio)) : false;

  let verificou = false;
  const conexao = await prisma.conexaoMeta.findUnique({ where: { id: "principal" }, select: { verificadoEm: true, erro: true } });
  if (conexao && (!conexao.verificadoEm || Date.now() - conexao.verificadoEm.getTime() > VERIFICAR_CONEXAO_MS)) {
    verificou = true;
    const r = await verificarConexao();
    if (!r.ok && !conexao.erro) await avisarNoTelegram(`⚠️ A conexão do CRM com o Instagram/Facebook caiu: ${r.erro}\nReconecte em Configurações → Instagram e Facebook.`);
  }
  return { publicados, erros, verificou, montouVideo: videos };
}

/** Posts com vídeo mexidos nos últimos dias que ainda não saíram. */
const AINDA_NAO_SAIU: StatusPostagem[] = ["RASCUNHO", "AGUARDANDO_APROVACAO", "APROVADO", "AGENDADO", "ERRO"];

/**
 * A cada volta do relógio, monta um vídeo de post que ficou pra trás (mudou
 * e ninguém pediu ainda, ou a montagem em segundo plano caiu) — assim ele
 * está pronto na hora de aprovar e de publicar. Um por vez (ver
 * reivindicarMontagem).
 */
async function montarUmVideoPendente(prazoMs: number): Promise<boolean> {
  const posts = await prisma.postagem.findMany({
    where: {
      status: { in: AINDA_NAO_SAIU },
      atualizadoEm: { gte: new Date(Date.now() - 14 * 24 * 60 * 60 * 1000) },
      OR: [{ videos: { some: {} } }, { musicaId: { not: null } }],
    },
    orderBy: { atualizadoEm: "desc" },
    take: 10,
    select: { id: true },
  });
  for (const { id } of posts) {
    // Montagem que deu erro não fica tentando a cada minuto: espera alguém mexer no post.
    const pendente = (await artesEmVideo(id)).find((a) => !a.pronto && !a.montando && !a.erro);
    if (pendente) return servicoDeVideo.montar(pendente.arteId, Math.max(10_000, prazoMs));
  }
  return false;
}
