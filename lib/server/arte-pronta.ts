import "server-only";
import crypto from "node:crypto";
import sharp from "sharp";
import type { Prisma, StatusPostagem } from "@prisma/client";
import { prisma } from "@/lib/db";
import { URL_BASE } from "@/lib/constants/app";
import { destinatarioDosAvisos } from "@/lib/server/push-bancario";
import { enviarArquivoTelegram, enviarRespostaTelegram, telegramConfigurado } from "@/lib/server/telegram";
import {
  avisoDeArteProntaAgendada,
  dadosDaArtePronta,
  medidasParaPublicar,
  mimeDaImagem,
  problemaDaArtePronta,
  type FormatoArtePronta,
} from "@/lib/utils/arte-pronta";

// Arte pronta no Marketing (pedido de 2026-12-20). O Marcos aprova a arte no
// chat do Claude Duet; a sessão dele na nuvem manda a imagem pra
// /api/integracoes/marketing/arte-pronta com o token só dela, e o post entra
// JÁ AGENDADO (decisão do Marcos). Ele recebe a imagem no Telegram com o botão
// "Cancelar agendamento". A arte sai exatamente como veio: sem correção de
// cor, sem título/selos/logo, e o CRM não redesenha (lib/server/arte-pronta-trava.ts).

export const ID_TOKEN_CLAUDE_DUET = "claude-duet";

function hashDoToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/** Gera um token novo pro Claude Duet (o anterior para na hora). Só o hash fica no banco: o token aparece uma vez. */
export async function gerarTokenClaudeDuet(userId: string): Promise<string> {
  const token = `lkduet_${crypto.randomBytes(32).toString("base64url")}`;
  const hash = hashDoToken(token);
  await prisma.tokenIntegracao.upsert({
    where: { id: ID_TOKEN_CLAUDE_DUET },
    create: { id: ID_TOKEN_CLAUDE_DUET, hash, criadoPorId: userId },
    update: { hash, criadoPorId: userId, criadoEm: new Date(), ultimoUsoEm: null },
  });
  return token;
}

export async function desligarTokenClaudeDuet(): Promise<void> {
  await prisma.tokenIntegracao.deleteMany({ where: { id: ID_TOKEN_CLAUDE_DUET } });
}

export function situacaoTokenClaudeDuet() {
  return prisma.tokenIntegracao.findUnique({ where: { id: ID_TOKEN_CLAUDE_DUET }, select: { criadoEm: true, ultimoUsoEm: true } });
}

/** `Authorization: Bearer <token>` com o token do Claude Duet que está ligado. */
export async function tokenClaudeDuetConfere(request: Request): Promise<boolean> {
  const cabecalho = request.headers.get("authorization") ?? "";
  const token = cabecalho.startsWith("Bearer ") ? cabecalho.slice(7).trim() : "";
  if (!token) return false;
  const achado = await prisma.tokenIntegracao.findUnique({ where: { hash: hashDoToken(token) }, select: { id: true } });
  if (achado?.id !== ID_TOKEN_CLAUDE_DUET) return false;
  await prisma.tokenIntegracao.update({ where: { id: ID_TOKEN_CLAUDE_DUET }, data: { ultimoUsoEm: new Date() } }).catch(() => {});
  return true;
}

export type ArteProntaRecebida = {
  bytes: Buffer;
  formato: FormatoArtePronta;
  agendadaPara: Date;
  legenda: string | null;
  titulo: string | null;
  sha256Informado: string | null;
};

export type ArteProntaCriada = {
  ok: true;
  jaExistia: boolean;
  postagemId: string;
  numero: number;
  status: StatusPostagem;
  agendadaPara: Date | null;
  formato: FormatoArtePronta;
  jpeg: Buffer | null;
  legenda: string | null;
};

/** Status em que a mesma imagem conta como "já mandada" (reenvio depois de uma falha de rede não duplica). */
const JA_MANDADA: StatusPostagem[] = ["AGENDADO", "PUBLICANDO", "PUBLICADO"];

export async function criarArtePronta(r: ArteProntaRecebida, agora = new Date()): Promise<ArteProntaCriada | { ok: false; erro: string }> {
  const sha = crypto.createHash("sha256").update(r.bytes).digest("hex");
  if (r.sha256Informado && r.sha256Informado.toLowerCase() !== sha) {
    return { ok: false, erro: `O SHA-256 não bate: a imagem que chegou tem ${sha}. Mande de novo.` };
  }
  let meta: Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;
  try {
    meta = await sharp(r.bytes).metadata();
  } catch {
    return { ok: false, erro: "Não consegui abrir a imagem — mande um PNG, JPEG ou WebP." };
  }
  const largura = meta.width ?? 0;
  const altura = meta.height ?? 0;
  const mime = mimeDaImagem(meta.format);
  const problema = problemaDaArtePronta({ formato: r.formato, mime, bytes: r.bytes.length, largura, altura, agendadaPara: r.agendadaPara, legenda: r.legenda, agora });
  if (problema || !mime) return { ok: false, erro: problema ?? "Formato de imagem não aceito." };

  const marca = `SHA-256 ${sha}`;
  const existente = await prisma.postagem.findFirst({
    where: { artePronta: true, contexto: { contains: marca }, status: { in: JA_MANDADA } },
    orderBy: { criadoEm: "desc" },
    select: { id: true, numero: true, status: true, agendadaPara: true, tipo: true, legenda: true },
  });
  if (existente) {
    return {
      ok: true,
      jaExistia: true,
      postagemId: existente.id,
      numero: existente.numero,
      status: existente.status,
      agendadaPara: existente.agendadaPara,
      formato: existente.tipo === "STORY_INSTAGRAM" ? "STORY" : "FEED",
      jpeg: null,
      legenda: existente.legenda,
    };
  }

  // O Instagram só aceita JPEG pela API: o máximo de qualidade, sem subamostrar a cor (texto fica nítido).
  const medidas = medidasParaPublicar(largura, altura);
  let imagem = sharp(r.bytes);
  if (medidas.largura !== largura) imagem = imagem.resize(medidas.largura, medidas.altura);
  const jpeg = await imagem.flatten({ background: "#ffffff" }).jpeg({ quality: 97, chromaSubsampling: "4:4:4" }).toBuffer();

  const autor = (await destinatarioDosAvisos()) ?? (await prisma.user.findFirst({ where: { isAdmin: true }, orderBy: { createdAt: "asc" }, select: { id: true } }));
  if (!autor) return { ok: false, erro: "O CRM não tem administrador pra ficar como autor do post." };

  const dataEnvio = agora.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
  const post = await prisma.$transaction(async (tx) => {
    const p = await tx.postagem.create({
      data: {
        tipo: r.formato === "STORY" ? "STORY_INSTAGRAM" : "FEED_INSTAGRAM",
        // Story: tipo que sai só em story (sem legenda); feed: tipo com legenda. O que vale na tela é artePronta.
        conteudo: r.formato === "STORY" ? "INSTALACAO" : "PRODUTO",
        status: "AGENDADO",
        agendadaPara: r.agendadaPara,
        artePronta: true,
        publicarNoInstagram: true,
        publicarNoFacebook: false,
        legenda: r.formato === "FEED" ? r.legenda : null,
        headline: r.titulo ?? (r.formato === "STORY" ? "Story pronto" : "Post pronto"),
        produto: r.titulo,
        contexto: `Arte pronta enviada pelo Claude Duet em ${dataEnvio}. ${marca}. Publicar exatamente como veio.`,
        textos: { titulo: ["", r.titulo ?? ""], selos: [], argumentos: [], preco: null, local: null } as Prisma.InputJsonValue,
        criadoPorId: autor.id,
      },
    });
    const foto = await tx.postagemImagem.create({
      data: { postagemId: p.id, ordem: 0, imagemOriginal: new Uint8Array(r.bytes), imagemOriginalMime: mime, imagemTratada: null, largura, altura },
    });
    await tx.postagemArte.create({
      data: {
        postagemId: p.id,
        ordem: 0,
        formato: r.formato,
        dados: dadosDaArtePronta(foto.id, medidas.largura, medidas.altura) as unknown as Prisma.InputJsonValue,
        // O JPEG já pronto: imagemDaArte entrega ele pra Meta sem redesenhar.
        imagem: new Uint8Array(jpeg),
        renderizadaEm: new Date(),
      },
    });
    return p;
  });

  return {
    ok: true,
    jaExistia: false,
    postagemId: post.id,
    numero: post.numero,
    status: post.status,
    agendadaPara: post.agendadaPara,
    formato: r.formato,
    jpeg,
    legenda: post.legenda,
  };
}

export function linkDoPost(postagemId: string): string {
  return `${URL_BASE}/marketing/${postagemId}`;
}

/** A imagem e o aviso no Telegram do Marcos, com o botão de cancelar. Devolve o que aconteceu (não derruba a criação). */
export async function avisarArteProntaAgendada(c: ArteProntaCriada): Promise<string> {
  if (!c.jpeg || !c.agendadaPara) return "sem aviso (post que já existia)";
  if (!telegramConfigurado()) return "não avisei: o Telegram não está configurado no CRM";
  const destino = await destinatarioDosAvisos();
  if (!destino?.telegramId) return "não avisei: nenhum administrador com o Telegram ligado";
  try {
    await enviarArquivoTelegram(destino.telegramId, { bytes: c.jpeg, nome: `arte-pronta-${c.numero}.jpg`, mime: "image/jpeg" });
    await enviarRespostaTelegram(destino.telegramId, {
      mensagem: avisoDeArteProntaAgendada({ numero: c.numero, formato: c.formato, agendadaPara: c.agendadaPara, link: linkDoPost(c.postagemId), legenda: c.legenda }),
      botoes: [[{ texto: "Cancelar agendamento", dados: `apc:${c.postagemId}` }]],
    });
    return "enviado";
  } catch (erro) {
    return `não avisei: ${erro instanceof Error ? erro.message : "erro desconhecido"}`;
  }
}

/** Botão "Cancelar agendamento" do Telegram: o post volta pra aprovado (igual ao botão do Marketing). */
export async function cancelarAgendamentoDaArtePronta(postagemId: string): Promise<string> {
  const r = await prisma.postagem.updateMany({ where: { id: postagemId, artePronta: true, status: "AGENDADO" }, data: { status: "APROVADO", agendadaPara: null } });
  const p = await prisma.postagem.findUnique({ where: { id: postagemId }, select: { numero: true, status: true } });
  if (!p) return "Esse post não existe mais.";
  if (r.count === 1) return `Agendamento cancelado: o post nº ${p.numero} não vai sair. Ele continua no Marketing, aprovado — dá pra agendar de novo por lá.`;
  if (p.status === "PUBLICADO") return `O post nº ${p.numero} já foi publicado — não dá mais pra cancelar por aqui.`;
  if (p.status === "PUBLICANDO") return `O post nº ${p.numero} está saindo agora — confira no Marketing daqui a pouco.`;
  return `O post nº ${p.numero} já não está agendado.`;
}

/** Situação de um post de arte pronta (o Claude Duet confere se saiu). */
export async function situacaoDaArtePronta(numero: number) {
  const p = await prisma.postagem.findUnique({
    where: { numero },
    select: { id: true, numero: true, artePronta: true, tipo: true, status: true, agendadaPara: true, publicadaEm: true, erroPublicacao: true, publicacao: true },
  });
  if (!p?.artePronta) return null;
  return {
    numero: p.numero,
    formato: p.tipo === "STORY_INSTAGRAM" ? "STORY" : "FEED",
    status: p.status,
    agendadaPara: p.agendadaPara?.toISOString() ?? null,
    publicadaEm: p.publicadaEm?.toISOString() ?? null,
    erro: p.erroPublicacao,
    instagram: (p.publicacao as { instagram?: unknown } | null)?.instagram ?? null,
    link: linkDoPost(p.id),
  };
}
