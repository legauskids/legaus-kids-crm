import "server-only";
import sharp from "sharp";
import { prisma } from "@/lib/db";

// Foto recente da conversa com o agente (pedido do Marcos de 2026-10-13).
// Antes, a foto só valia na MESMA mensagem do pedido: foto mandada antes do
// texto, ou seguida de um "sim", se perdia e o agente pedia pra reenviar (8
// vezes numa tarde). Agora a foto de cada mensagem que não foi usada fica
// guardada no ComandoAgente dela por 30 minutos; ao ser usada, sai daqui.

export const JANELA_FOTO_MS = 30 * 60 * 1000;
/** Fotos não usadas somem do banco depois disso (só a cópia da conversa — a do produto fica). */
const GUARDA_MAXIMA_MS = 24 * 60 * 60 * 1000;

/** Guarda a foto da mensagem (reduzida) no registro dela e limpa as velhas de qualquer conversa. */
export async function guardarFotoDaConversa(comandoId: string, foto: Buffer): Promise<void> {
  let reduzida: Buffer;
  try {
    reduzida = await sharp(foto).rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
  } catch {
    return; // não é imagem que dê pra ler: não guarda
  }
  await prisma.comandoAgente.update({ where: { id: comandoId }, data: { anexoImagem: new Uint8Array(reduzida), anexoImagemMime: "image/jpeg" } });
  await prisma.comandoAgente.updateMany({
    where: { anexoImagem: { not: null }, criadoEm: { lt: new Date(Date.now() - GUARDA_MAXIMA_MS) } },
    data: { anexoImagem: null, anexoImagemMime: null },
  });
}

/** Fotos ainda não usadas desta conversa nos últimos 30 min, da mais recente pra mais antiga. */
export async function fotosRecentesDaConversa(identificador: string, limite = 3) {
  const linhas = await prisma.comandoAgente.findMany({
    where: { identificador, anexoImagem: { not: null }, criadoEm: { gte: new Date(Date.now() - JANELA_FOTO_MS) } },
    orderBy: { criadoEm: "desc" },
    take: limite,
    select: { id: true, criadoEm: true, anexoImagem: true },
  });
  return linhas.map((l) => ({ comandoId: l.id, recebidaEm: l.criadoEm, bytes: Buffer.from(l.anexoImagem as Uint8Array) }));
}

/** A foto foi usada (ex.: virou a foto de um produto): sai da memória da conversa. */
export async function esquecerFotoDaConversa(comandoId: string): Promise<void> {
  await prisma.comandoAgente.update({ where: { id: comandoId }, data: { anexoImagem: null, anexoImagemMime: null } });
}

// Arquivo de qualquer tipo da conversa (pedido de 2026-12-02: "permita enviar
// qualquer tipo de arquivo... áudio"): o PDF, o documento ou o próprio áudio
// gravado ficam no registro da mensagem por 30 min, como a foto, pra
// encaminhar ou agendar depois ("manda esse áudio pro João amanhã às 9").

/** Maior arquivo guardado (o Telegram não baixa mais de 20 MB pra bot — vídeo dos posts chega até esse tamanho). */
const MAIOR_ARQUIVO = 20 * 1024 * 1024;

export type TipoArquivo = "audio" | "imagem" | "video" | "pdf" | "documento";

export function tipoDoArquivo(mimetype: string): TipoArquivo {
  if (mimetype.startsWith("audio/")) return "audio";
  if (mimetype.startsWith("image/")) return "imagem";
  if (mimetype.startsWith("video/")) return "video";
  if (mimetype === "application/pdf") return "pdf";
  return "documento";
}

export type ArquivoSolto = { bytes: Buffer; mimetype: string; nome: string };

export async function guardarArquivoDaConversa(comandoId: string, arquivo: ArquivoSolto): Promise<void> {
  if (arquivo.bytes.length === 0 || arquivo.bytes.length > MAIOR_ARQUIVO) return;
  await prisma.comandoAgente.update({
    where: { id: comandoId },
    data: { anexoArquivo: new Uint8Array(arquivo.bytes), anexoArquivoMime: arquivo.mimetype, anexoArquivoNome: arquivo.nome },
  });
  await prisma.comandoAgente.updateMany({
    where: { anexoArquivo: { not: null }, criadoEm: { lt: new Date(Date.now() - GUARDA_MAXIMA_MS) } },
    data: { anexoArquivo: null, anexoArquivoMime: null, anexoArquivoNome: null },
  });
}

/** Fotos e arquivos desta conversa nos últimos 30 min, do mais recente pro mais antigo. */
export async function arquivosRecentesDaConversa(identificador: string, limite = 10): Promise<(ArquivoSolto & { recebidoEm: Date; tipo: TipoArquivo })[]> {
  const linhas = await prisma.comandoAgente.findMany({
    where: {
      identificador,
      criadoEm: { gte: new Date(Date.now() - JANELA_FOTO_MS) },
      OR: [{ anexoImagem: { not: null } }, { anexoArquivo: { not: null } }],
    },
    orderBy: { criadoEm: "desc" },
    take: limite,
    select: { criadoEm: true, anexoImagem: true, anexoImagemMime: true, anexoArquivo: true, anexoArquivoMime: true, anexoArquivoNome: true },
  });
  return linhas.flatMap((l) => {
    const arquivos: (ArquivoSolto & { recebidoEm: Date; tipo: TipoArquivo })[] = [];
    if (l.anexoArquivo) {
      const mimetype = l.anexoArquivoMime ?? "application/octet-stream";
      arquivos.push({ bytes: Buffer.from(l.anexoArquivo), mimetype, nome: l.anexoArquivoNome ?? "arquivo", recebidoEm: l.criadoEm, tipo: tipoDoArquivo(mimetype) });
    }
    if (l.anexoImagem) {
      arquivos.push({ bytes: Buffer.from(l.anexoImagem), mimetype: l.anexoImagemMime ?? "image/jpeg", nome: "foto.jpg", recebidoEm: l.criadoEm, tipo: "imagem" });
    }
    return arquivos;
  });
}

/** Só os vídeos desta conversa nos últimos 30 min (sem baixar as fotos e os outros arquivos), do mais recente pro mais antigo. */
export async function videosRecentesDaConversa(identificador: string, limite = 10): Promise<(ArquivoSolto & { recebidoEm: Date; comandoId: string })[]> {
  const linhas = await prisma.comandoAgente.findMany({
    where: { identificador, criadoEm: { gte: new Date(Date.now() - JANELA_FOTO_MS) }, anexoArquivo: { not: null }, anexoArquivoMime: { startsWith: "video/" } },
    orderBy: { criadoEm: "desc" },
    take: limite,
    select: { id: true, criadoEm: true, anexoArquivo: true, anexoArquivoMime: true, anexoArquivoNome: true },
  });
  return linhas.flatMap((l) =>
    l.anexoArquivo ? [{ bytes: Buffer.from(l.anexoArquivo), mimetype: l.anexoArquivoMime ?? "video/mp4", nome: l.anexoArquivoNome ?? "video.mp4", recebidoEm: l.criadoEm, comandoId: l.id }] : [],
  );
}

/** O arquivo foi usado (ex.: o vídeo virou post): sai da memória da conversa. */
export async function esquecerArquivoDaConversa(comandoId: string): Promise<void> {
  await prisma.comandoAgente.update({ where: { id: comandoId }, data: { anexoArquivo: null, anexoArquivoMime: null, anexoArquivoNome: null } });
}
