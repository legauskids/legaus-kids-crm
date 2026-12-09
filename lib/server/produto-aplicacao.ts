import "server-only";
import sharp from "sharp";
import { prisma } from "@/lib/db";
import { MAX_FOTOS_APLICACAO } from "@/lib/utils/produto-aplicacao";

// Fotos de aplicação do produto (o piso instalado, o espaço pronto), até 3 —
// pedido de 2026-12-09. Vão no catálogo e na ficha em PDF, abaixo da foto
// principal (lib/server/pdf/produto-pdf.tsx).

/** Guarda as fotos no fim da lista do produto, já reduzidas. Passar do limite não guarda nenhuma. */
export async function adicionarFotosAplicacao(produtoId: string, fotos: Buffer[]): Promise<{ ids: string[]; total: number }> {
  const atuais = await prisma.produtoFotoAplicacao.findMany({ where: { produtoId }, select: { ordem: true } });
  if (atuais.length + fotos.length > MAX_FOTOS_APLICACAO) {
    throw new Error(
      `O produto já tem ${atuais.length} foto(s) de aplicação e o máximo é ${MAX_FOTOS_APLICACAO} — tire alguma antes ou troque todas.`,
    );
  }
  const reduzidas = await Promise.all(
    fotos.map((foto) =>
      sharp(foto)
        .rotate()
        .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 85 })
        .toBuffer(),
    ),
  ).catch(() => {
    throw new Error("Não consegui ler a imagem — mande em JPG ou PNG.");
  });
  let ordem = Math.max(-1, ...atuais.map((f) => f.ordem));
  const criadas = await prisma.$transaction(
    reduzidas.map((bytes) =>
      prisma.produtoFotoAplicacao.create({ data: { produtoId, ordem: ++ordem, bytes: new Uint8Array(bytes) }, select: { id: true } }),
    ),
  );
  return { ids: criadas.map((c) => c.id), total: atuais.length + criadas.length };
}

/** Tira as fotos pedidas (pelas posições, 1 = a primeira) ou todas. */
export async function removerFotosAplicacao(produtoId: string, posicoes?: number[]): Promise<number> {
  const fotos = await prisma.produtoFotoAplicacao.findMany({ where: { produtoId }, orderBy: { ordem: "asc" }, select: { id: true } });
  const ids = posicoes?.length ? posicoes.map((p) => fotos[p - 1]?.id).filter((id): id is string => Boolean(id)) : fotos.map((f) => f.id);
  const { count } = await prisma.produtoFotoAplicacao.deleteMany({ where: { id: { in: ids } } });
  return count;
}

export async function removerFotoAplicacao(fotoId: string): Promise<void> {
  await prisma.produtoFotoAplicacao.deleteMany({ where: { id: fotoId } });
}

export function buscarFotoAplicacao(fotoId: string) {
  return prisma.produtoFotoAplicacao.findUnique({ where: { id: fotoId }, select: { bytes: true, mime: true } });
}

export function contarFotosAplicacao(produtoId: string) {
  return prisma.produtoFotoAplicacao.count({ where: { produtoId } });
}
