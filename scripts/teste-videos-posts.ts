// Vídeos nos posts do Marketing (pedido de 2026-12-05), de ponta a ponta com
// o banco de verdade e a Meta e o Telegram SIMULADOS — nada sai no Instagram,
// no Facebook nem no Telegram. O ffmpeg roda aqui (no servidor ele roda nas
// rotas com o binário: servicoDeVideo é trocado pela chamada direta).
//   1. Envio em partes (como a tela), leitura do vídeo, artes, MP4 com a marca,
//      vídeo servido em pedaços (Range), trecho/som e mudança na arte.
//   2. Publicação: carrossel com vídeo + story em vídeo + Página só com as
//      fotos; e um vídeo sozinho = Reels + story + vídeo na Página.
//   3. Telegram: vídeo com o pedido na legenda vira post (IA de verdade, uns
//      centavos), e o vídeo com a marca chega no chat quando fica pronto.
//   4. Telegram: álbum com foto (pedido na legenda) e um vídeo que demora a
//      baixar — o post espera o vídeo e sai com os dois.
// Posts de teste com número 99xxxx (fora da sequência real), menos o do
// Telegram, que é criado pelo agente. Apaga tudo no fim. Rodar:
// node --dns-result-order=ipv4first node_modules/tsx/dist/cli.mjs --conditions=react-server --env-file=.env scripts/teste-videos-posts.ts
process.env.TELEGRAM_BOT_TOKEN = "123:token-de-teste";
process.env.TELEGRAM_ALLOWED_IDS = "7366553763";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import caminhoFfmpeg from "ffmpeg-static";
import { prisma } from "@/lib/db";
import { adicionarFoto, montarArtesDaPostagem, salvarDadosArte } from "@/lib/server/marketing";
import { publicarPostagem, reivindicarParaPublicar } from "@/lib/server/meta-publicacao";
import {
  ajustarVideoDoPost,
  artesEmVideo,
  guardarParteDoVideo,
  iniciarVideoDoPost,
  servicoDeVideo,
  urlPublicaDoVideo,
  videoChegouInteiro,
  videoMontado,
} from "@/lib/server/postagem-video";
import { garantirVideoDaArte, lerVideoAqui } from "@/lib/server/postagem-video-ffmpeg";
import { processarUpdateTelegram } from "@/lib/server/telegram";
import { GET as rotaDoVideo } from "@/app/api/imagem/arte-video/[id]/route";
import type { DadosArte, ElementoLogo } from "@/lib/utils/postagem-arte";
import type { PublicacaoMeta } from "@/lib/utils/meta-publicacao";
import { TAMANHO_PARTE_VIDEO } from "@/lib/utils/postagem-video";

let falhas = 0;
const ok = (c: unknown, m: string) => {
  console.log(`${c ? "ok  " : "FALHOU"} ${m}`);
  if (!c) falhas++;
};

// ---------- ffmpeg aqui no lugar das rotas ----------
servicoDeVideo.ler = lerVideoAqui;
servicoDeVideo.montar = async (arteId: string) => (await garantirVideoDaArte(arteId, 280_000)) === "pronto";

// ---------- Meta e Telegram de mentira ----------
type Chamada = { metodo: string; host: string; caminho: string; p: Record<string, string> };
const graph: Chamada[] = [];
const telegram: { metodo: string; corpo: unknown }[] = [];
let seq = 0;
const arquivosTelegram: Record<string, Buffer> = {};
/** Download lento (ms) de um arquivo do Telegram — como um vídeo grande. */
const atrasoDoDownload: Record<string, number> = {};
const fetchReal = globalThis.fetch;
const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });
globalThis.fetch = (async (entrada: string | URL | Request, init?: RequestInit) => {
  const url = new URL(String(entrada));
  if (url.host === "api.telegram.org") {
    if (url.pathname.includes("/file/bot")) {
      const nome = url.pathname.split("/").pop() as string;
      if (atrasoDoDownload[nome]) await new Promise((r) => setTimeout(r, atrasoDoDownload[nome]));
      return new Response(new Uint8Array(arquivosTelegram[nome]));
    }
    const metodo = url.pathname.split("/").pop() as string;
    if (metodo === "getFile") return json({ ok: true, result: { file_path: `videos/${JSON.parse(String(init?.body)).file_id}` } });
    telegram.push({ metodo, corpo: init?.body instanceof FormData ? Object.fromEntries([...init.body.entries()].map(([k, v]) => [k, typeof v === "string" ? v : `[arquivo ${v.size} bytes]`])) : JSON.parse(String(init?.body ?? "{}")) });
    return json({ ok: true, result: { message_id: 1 } });
  }
  if (url.host === "graph.facebook.com" || url.host === "graph-video.facebook.com") {
    const metodo = init?.method ?? "GET";
    const p = Object.fromEntries(metodo === "GET" ? url.searchParams : new URLSearchParams(String(init?.body ?? "")));
    const caminho = url.pathname.replace(/^\/v\d+\.\d+/, "");
    graph.push({ metodo, host: url.host, caminho, p });
    if (caminho === "/IG1/media" && metodo === "POST") return json({ id: `cont-${++seq}` });
    if (caminho === "/IG1/media_publish") return json({ id: `igpost-${++seq}` });
    if (caminho === "/PAG1/photos") return json({ id: `foto-${++seq}` });
    if (caminho === "/PAG1/feed") return json({ id: `PAG1_post-${++seq}` });
    if (caminho === "/PAG1/videos") return json({ id: `video-${++seq}` });
    if (p.fields === "status_code") return json({ status_code: "FINISHED" });
    if (p.fields === "permalink") return json({ permalink: `https://instagram.com/p/${caminho.slice(1)}` });
    if (p.fields === "permalink_url") return json({ permalink_url: `/legaus/${caminho.slice(1)}` });
    return json({ id: caminho.slice(1) });
  }
  return fetchReal(entrada, init);
}) as typeof fetch;
const CONEXAO = { paginaId: "PAG1", paginaNome: "Legaus Kids (teste)", token: "TOKEN-TESTE", instagramId: "IG1", instagramUsuario: "legauskids", podeFacebook: true };

// ---------- arquivos de teste ----------
const ff = caminhoFfmpeg as string;
const pasta = fs.mkdtempSync(path.join(os.tmpdir(), "teste-videos-posts-"));
function gerarVideo(nome: string, args: string[]): Buffer {
  const saida = path.join(pasta, nome);
  execFileSync(ff, ["-hide_banner", "-loglevel", "error", "-y", ...args, saida]);
  return fs.readFileSync(saida);
}
function infoDoMp4(mp4: Buffer): { duracao: number; w: number; h: number; som: boolean } {
  const arq = path.join(pasta, `conferir-${Date.now()}.mp4`);
  fs.writeFileSync(arq, mp4);
  let t = "";
  try {
    execFileSync(ff, ["-hide_banner", "-i", arq], { stdio: "pipe" });
  } catch (e) {
    t = String((e as { stderr?: Buffer }).stderr ?? "");
  }
  const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(t);
  const dim = / (\d{3,4})x(\d{3,4})[ ,]/.exec(t.split("\n").find((l) => l.includes("Video:")) ?? "");
  return { duracao: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0, w: Number(dim?.[1]), h: Number(dim?.[2]), som: /Audio: aac/.test(t) && !/anullsrc/.test(t) };
}

/** Lê o MP4 da arte pela rota, inteiro ou um pedaço (Range). */
async function baixar(arteId: string, faixa?: string): Promise<Response> {
  return rotaDoVideo(new Request(urlPublicaDoVideo(arteId), faixa ? { headers: { Range: faixa } } : undefined), { params: Promise.resolve({ id: arteId }) });
}

const numeroDeTeste = () => 990000 + Math.floor(Math.random() * 9000);

async function main() {
  const marcos = await prisma.user.findFirstOrThrow({ where: { username: "marcos" }, select: { id: true } });
  const postsCriados: string[] = [];
  const updates: number[] = [];
  // Vídeo em pé de 8 s com som, ~8 MB (3 partes de 3 MB).
  const videoEmPe = gerarVideo("em-pe.mp4", ["-f", "lavfi", "-i", "testsrc2=s=1080x1920:r=30:d=8", "-f", "lavfi", "-i", "sine=f=440:d=8", "-c:v", "libx264", "-b:v", "8M", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest"]);
  const fotoEmPe = await sharp({ create: { width: 1200, height: 1600, channels: 3, background: { r: 120, g: 180, b: 90 } } }).jpeg().toBuffer();

  try {
    // ============ 1. Envio em partes, leitura, artes e MP4 ============
    const post = await prisma.postagem.create({
      data: { numero: numeroDeTeste(), conteudo: "ENTREGA", status: "RASCUNHO", produto: "Kidplay", textos: { titulo: ["Entrega de", "Kidplay"], selos: ["Diversão Garantida"] }, legenda: "Teste com vídeo #LegausKids", criadoPorId: marcos.id },
      select: { id: true },
    });
    postsCriados.push(post.id);
    await adicionarFoto(post.id, fotoEmPe, "image/jpeg", 0);
    const v = await iniciarVideoDoPost(post.id, { nome: "obra.mp4", mime: "video/mp4", tamanho: videoEmPe.length, ordem: 1 });
    ok(v.partesTotal === Math.ceil(videoEmPe.length / TAMANHO_PARTE_VIDEO) && v.partesTotal >= 2, `vídeo de ${(videoEmPe.length / 1024 / 1024).toFixed(1)} MB em ${v.partesTotal} partes de 3 MB`);
    const parteErrada = await guardarParteDoVideo(v.id, 0, videoEmPe.subarray(0, 100)).then(() => null, (e: Error) => e.message);
    ok(parteErrada && /incompleta/.test(parteErrada), "parte com tamanho errado é recusada");
    for (let i = 0; i < v.partesTotal; i++) await guardarParteDoVideo(v.id, i, videoEmPe.subarray(i * TAMANHO_PARTE_VIDEO, (i + 1) * TAMANHO_PARTE_VIDEO));
    ok(await videoChegouInteiro(v.id), "o vídeo chegou inteiro");
    await lerVideoAqui(v.id);
    const lido = await prisma.postagemVideo.findUniqueOrThrow({ where: { id: v.id }, select: { duracaoSeg: true, temSom: true, processadoEm: true, imagem: { select: { ordem: true, largura: true, altura: true } } } });
    ok(lido.duracaoSeg === 8 && lido.temSom && lido.processadoEm, `leu o vídeo: ${lido.duracaoSeg} s, com som`);
    ok(lido.imagem?.largura === 1080 && lido.imagem.altura === 1920 && lido.imagem.ordem === 1, "o quadro do vídeo entrou no post como item 2 (em pé)");

    await montarArtesDaPostagem(post.id);
    const artes = await prisma.postagemArte.findMany({ where: { postagemId: post.id }, orderBy: { ordem: "asc" }, select: { id: true, formato: true, dados: true } });
    const emVideo = await artesEmVideo(post.id);
    ok(artes.length === 3 && emVideo.map((a) => a.ordem).join() === "1,2", `capa (foto), slide do vídeo e story do vídeo; em vídeo: artes ${emVideo.map((a) => a.ordem + 1).join(" e ")}`);
    ok(emVideo.every((a) => !a.pronto), "os MP4 ainda não estão montados");

    const t0 = Date.now();
    const slide = emVideo[0].arteId;
    const estado = await garantirVideoDaArte(slide, 280_000);
    ok(estado === "pronto", `slide em vídeo montado (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    const guardado = await videoMontado(slide);
    ok(guardado && guardado.partesTotal >= 1, `MP4 guardado em ${guardado?.partesTotal} parte(s), ${((guardado?.tamanho ?? 0) / 1024 / 1024).toFixed(1)} MB`);
    const pedaco = await baixar(slide, "bytes=0-99");
    ok(pedaco.status === 206 && (await pedaco.arrayBuffer()).byteLength === 100 && pedaco.headers.get("content-range") === `bytes 0-99/${guardado?.tamanho}`, "pedaço do vídeo (Range) — o iPhone precisa");
    const fim = await baixar(slide, `bytes=${(guardado?.tamanho ?? 0) - 10}-`);
    ok(fim.status === 206 && (await fim.arrayBuffer()).byteLength === 10, "o fim do vídeo (últimos 10 bytes) vem da última parte");
    const inteiro = Buffer.from(await (await baixar(slide)).arrayBuffer());
    const info = infoDoMp4(inteiro);
    ok(inteiro.length === guardado?.tamanho && info.w === 1080 && info.h === 1350 && Math.abs(info.duracao - 8) < 0.3, `MP4 inteiro pela rota: ${info.w}×${info.h}, ${info.duracao} s`);

    // Trecho e som: muda a versão e o MP4 é refeito.
    const ajuste = await ajustarVideoDoPost(v.id, { inicioSeg: 2, fimSeg: 6, semSom: true });
    ok(ajuste.trecho === "0:02 a 0:06 (4 s)", `trecho: ${ajuste.trecho}`);
    ok(!(await artesEmVideo(post.id)).find((a) => a.arteId === slide)?.pronto, "mudou o trecho: o vídeo fica desatualizado");
    await garantirVideoDaArte(slide, 280_000);
    const curto = infoDoMp4(Buffer.from(await (await baixar(slide)).arrayBuffer()));
    ok(Math.abs(curto.duracao - 4) < 0.3, `refeito com o trecho: ${curto.duracao} s`);
    const errado = await ajustarVideoDoPost(v.id, { inicioSeg: 5, fimSeg: 3 }).then(() => null, (e: Error) => e.message);
    ok(errado && /depois do início/.test(errado), "fim antes do início é recusado");

    // Mexer na arte (logo) também refaz o vídeo.
    const dadosSlide = artes[1].dados as unknown as DadosArte;
    await salvarDadosArte(slide, { ...dadosSlide, elementos: dadosSlide.elementos.map((e) => (e.tipo === "logo" ? ({ ...e, larg: (e as ElementoLogo).larg + 40 } as ElementoLogo) : e)) });
    ok(!(await artesEmVideo(post.id)).find((a) => a.arteId === slide)?.pronto, "mexeu na logo: o vídeo fica desatualizado");

    // ============ 2. Publicação (Meta simulada) ============
    await prisma.postagem.update({ where: { id: post.id }, data: { status: "APROVADO" } });
    ok(await reivindicarParaPublicar(post.id, ["APROVADO"]), "post aprovado vai pra publicação");
    const r = await publicarPostagem(post.id, { conexao: CONEXAO });
    console.log(`     ${r.mensagem.replace(/\n/g, " | ")}`);
    const midia = graph.filter((c) => c.caminho === "/IG1/media" && c.metodo === "POST");
    const itemVideo = midia.find((c) => c.p.media_type === "VIDEO");
    ok(midia.some((c) => c.p.image_url && c.p.is_carousel_item) && itemVideo?.p.is_carousel_item === "true" && /arte-video/.test(itemVideo.p.video_url ?? ""), "carrossel: a foto como imagem e o vídeo como item VIDEO (link do MP4)");
    ok(midia.some((c) => c.p.media_type === "CAROUSEL") && midia.some((c) => c.p.media_type === "STORIES" && /arte-video/.test(c.p.video_url ?? "")), "carrossel publicado e story em vídeo");
    ok(graph.some((c) => c.caminho === "/PAG1/feed") && !graph.some((c) => c.caminho === "/PAG1/videos"), "Página: só as fotos (não aceita foto e vídeo juntos)");
    const depois = await prisma.postagem.findUniqueOrThrow({ where: { id: post.id }, select: { status: true, erroPublicacao: true, publicacao: true } });
    ok(depois.status === "PUBLICADO" && /só as fotos/.test(depois.erroPublicacao ?? ""), `publicado, com o aviso da Página (${depois.erroPublicacao})`);
    ok((await artesEmVideo(post.id)).every((a) => a.pronto), "os vídeos desatualizados foram montados antes de ir pra Meta");

    // Um vídeo sozinho: Reels + story, e vídeo na Página.
    graph.length = 0;
    const reels = await prisma.postagem.create({
      data: { numero: numeroDeTeste(), conteudo: "ENTREGA", status: "RASCUNHO", produto: "Playground", textos: { titulo: ["Entrega de", "Playground"], selos: [] }, legenda: "Reels de teste #LegausKids", criadoPorId: marcos.id },
      select: { id: true },
    });
    postsCriados.push(reels.id);
    const v2 = await iniciarVideoDoPost(reels.id, { nome: "reels.mp4", mime: "video/mp4", tamanho: videoEmPe.length, ordem: 0 });
    for (let i = 0; i < v2.partesTotal; i++) await guardarParteDoVideo(v2.id, i, videoEmPe.subarray(i * TAMANHO_PARTE_VIDEO, (i + 1) * TAMANHO_PARTE_VIDEO));
    await lerVideoAqui(v2.id);
    await montarArtesDaPostagem(reels.id);
    const artesReels = await prisma.postagemArte.findMany({ where: { postagemId: reels.id }, select: { formato: true } });
    ok(artesReels.length === 1 && artesReels[0].formato === "STORY", "um vídeo só: uma arte em pé");
    await prisma.postagem.update({ where: { id: reels.id }, data: { status: "APROVADO" } });
    await reivindicarParaPublicar(reels.id, ["APROVADO"]);
    const r2 = await publicarPostagem(reels.id, { conexao: CONEXAO });
    console.log(`     ${r2.mensagem.replace(/\n/g, " | ")}`);
    const m2 = graph.filter((c) => c.caminho === "/IG1/media" && c.metodo === "POST");
    ok(m2.some((c) => c.p.media_type === "REELS" && c.p.share_to_feed === "true" && c.p.caption?.includes("Reels de teste")), "feed: Reels com a legenda, aparecendo no feed");
    ok(m2.some((c) => c.p.media_type === "STORIES" && c.p.video_url), "e o mesmo vídeo no story");
    const fb = graph.find((c) => c.caminho === "/PAG1/videos");
    ok(fb?.host === "graph-video.facebook.com" && /arte-video/.test(fb.p.file_url ?? "") && fb.p.description?.includes("Reels de teste"), "Página: vídeo com a legenda (pelo endereço de vídeo da Meta)");
    const pub2 = (await prisma.postagem.findUniqueOrThrow({ where: { id: reels.id }, select: { status: true, publicacao: true } })) as { status: string; publicacao: PublicacaoMeta };
    ok(pub2.status === "PUBLICADO" && pub2.publicacao.instagram?.feedId && pub2.publicacao.instagram.storyIds?.length === 1 && pub2.publicacao.facebook?.postId, "publicado: Reels, story e Página");

    // ============ 3. Telegram: vídeo com pedido na legenda ============
    const base = 980000000 + Math.floor(Math.random() * 100000);
    arquivosTelegram["video-1"] = gerarVideo("telegram.mp4", ["-f", "lavfi", "-i", "testsrc2=s=720x1280:r=30:d=6", "-f", "lavfi", "-i", "sine=f=330:d=6", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest"]);
    const de = { id: 7366553763, first_name: "Marcos" };
    const inicio = new Date();
    updates.push(base);
    telegram.length = 0;
    const t1 = Date.now();
    await processarUpdateTelegram({
      update_id: base,
      message: { message_id: base, from: de, chat: { id: 7366553763, type: "private" }, video: { file_id: "video-1", file_size: arquivosTelegram["video-1"].length, mime_type: "video/mp4" }, caption: "faz o post de entrega do Kidplay com esse vídeo" },
    });
    const segundos = (Date.now() - t1) / 1000;
    const respostas = telegram.filter((t) => t.metodo === "sendMessage").map((t) => String((t.corpo as { text?: string }).text ?? ""));
    respostas.forEach((m) => console.log(`     < ${m.replace(/\s+/g, " ").slice(0, 300)}`));
    const doTelegram = await prisma.postagem.findFirst({
      where: { criadoPorId: marcos.id, criadoEm: { gte: inicio }, id: { notIn: postsCriados } },
      select: { id: true, numero: true, avisoTelegram: true, legenda: true, _count: { select: { videos: true } }, artes: { select: { id: true, formato: true } } },
    });
    if (doTelegram) postsCriados.push(doTelegram.id);
    ok(doTelegram?._count.videos === 1 && doTelegram.artes.length === 1 && doTelegram.artes[0].formato === "STORY", `vídeo do Telegram virou post #${doTelegram?.numero} (Reels + story)`);
    ok(segundos < 100, `cabe no tempo do webhook (${segundos.toFixed(1)} s)`);
    ok(respostas.some((m) => /#\d+/.test(m)) && !respostas.some((m) => /v[íi]deo.{0,40}j[áa] (est[áa]|ficou) pront/i.test(m)), "respondeu com o número do post, sem dizer que o vídeo já está pronto");
    ok(telegram.some((t) => t.metodo === "sendPhoto"), "a arte (quadro com a marca) foi pro chat na hora");
    ok(doTelegram?.avisoTelegram === "7366553763", "o post ficou marcado pra mandar o vídeo pronto no chat");
    const memoria = await prisma.comandoAgente.count({ where: { externalId: `tg:${base}`, anexoArquivo: { not: null } } });
    ok(memoria === 0, "o vídeo usado saiu da memória da conversa");
    // A montagem em segundo plano (aqui: o servicoDeVideo trocado, que já pode ter começado) manda o vídeo no chat.
    // Quem espera vê "pronto" um instante antes de quem montou mandar no chat: espera o envio também.
    if (doTelegram) {
      await garantirVideoDaArte(doTelegram.artes[0].id, 280_000);
      for (let i = 0; i < 60; i++) {
        const aviso = (await prisma.postagem.findUnique({ where: { id: doTelegram.id }, select: { avisoTelegram: true } }))?.avisoTelegram;
        if (telegram.some((t) => t.metodo === "sendVideo") && !aviso) break;
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    const enviado = telegram.find((t) => t.metodo === "sendVideo");
    ok(enviado && /Post #\d+/.test(String((enviado.corpo as { caption?: string }).caption)), `o vídeo com a marca chegou no chat (${String((enviado?.corpo as { caption?: string } | undefined)?.caption ?? "nada")})`);
    ok(doTelegram && !(await prisma.postagem.findUnique({ where: { id: doTelegram.id }, select: { avisoTelegram: true } }))?.avisoTelegram, "com todos os vídeos prontos, para de avisar");

    // ============ 4. Telegram: álbum com foto (pedido na legenda) e vídeo que demora a baixar ============
    // Com os 3,5 s fixos de antes, o post saía sem o vídeo (ainda baixando).
    const base2 = base + 10;
    arquivosTelegram["foto-album"] = fotoEmPe;
    arquivosTelegram["video-album"] = arquivosTelegram["video-1"];
    atrasoDoDownload["video-album"] = 6000;
    const inicio2 = new Date();
    const grupo = `album-${base2}`;
    const doAlbum = [
      { update_id: base2 + 1, message: { message_id: base2 + 1, from: de, chat: { id: 7366553763, type: "private" }, media_group_id: grupo, photo: [{ file_id: "foto-album", file_size: fotoEmPe.length }], caption: "faz o post de entrega do Kidplay com a foto e o vídeo" } },
      { update_id: base2 + 2, message: { message_id: base2 + 2, from: de, chat: { id: 7366553763, type: "private" }, media_group_id: grupo, video: { file_id: "video-album", file_size: arquivosTelegram["video-album"].length, mime_type: "video/mp4" } } },
    ];
    updates.push(base2 + 1, base2 + 2);
    telegram.length = 0;
    const t2 = Date.now();
    await Promise.all(doAlbum.map((u, i) => new Promise((r) => setTimeout(r, i * 150)).then(() => processarUpdateTelegram(u))));
    const segundos2 = (Date.now() - t2) / 1000;
    const respostas2 = telegram.filter((t) => t.metodo === "sendMessage").map((t) => String((t.corpo as { text?: string }).text ?? ""));
    respostas2.forEach((m) => console.log(`     < ${m.replace(/\s+/g, " ").slice(0, 300)}`));
    const misto = await prisma.postagem.findFirst({
      where: { criadoPorId: marcos.id, criadoEm: { gte: inicio2 }, id: { notIn: postsCriados } },
      select: { id: true, numero: true, _count: { select: { videos: true, imagens: true } }, artes: { select: { id: true } } },
    });
    if (misto) postsCriados.push(misto.id);
    ok(misto?._count.videos === 1 && misto._count.imagens === 2, `álbum foto + vídeo lento virou post #${misto?.numero} com os dois (${misto?._count.imagens ?? 0} itens, ${misto?._count.videos ?? 0} vídeo)`);
    ok(respostas2.length === 1, `respondeu uma vez só (${respostas2.length})`);
    ok(segundos2 < 55, `cabe no tempo do Telegram (${segundos2.toFixed(1)} s)`);
    const videoNaMemoria = await prisma.comandoAgente.count({ where: { externalId: `tg:${base2 + 2}`, anexoArquivo: { not: null } } });
    ok(videoNaMemoria === 0, "o vídeo do álbum saiu da memória da conversa");
    // Deixa a montagem em segundo plano terminar antes de apagar o post.
    if (misto) for (const a of await artesEmVideo(misto.id)) await garantirVideoDaArte(a.arteId, 280_000);
    for (let i = 0; i < 60 && misto && (await prisma.postagem.findUnique({ where: { id: misto.id }, select: { avisoTelegram: true } }))?.avisoTelegram; i++) await new Promise((r) => setTimeout(r, 500));
  } finally {
    for (const id of postsCriados) await prisma.postagem.deleteMany({ where: { id } });
    if (updates.length) await prisma.comandoAgente.deleteMany({ where: { externalId: { in: updates.map((u) => `tg:${u}`) } } });
    const sobrou = await prisma.postagemVideo.count({ where: { postagemId: { in: postsCriados } } });
    ok(sobrou === 0, "posts, vídeos e partes de teste apagados");
    // O post do Telegram gastou um número da sequência: volta ao último post de verdade (como teste-agente-tela).
    await prisma.$executeRawUnsafe(`SELECT setval(pg_get_serial_sequence('"Postagem"', 'numero'), COALESCE((SELECT MAX(numero) FROM "Postagem"), 1), (SELECT COUNT(*) > 0 FROM "Postagem"))`);
    fs.rmSync(pasta, { recursive: true, force: true });
    await prisma.$disconnect();
  }
  console.log(falhas ? `\n${falhas} FALHA(S)` : "\nTUDO OK");
  process.exit(falhas ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
