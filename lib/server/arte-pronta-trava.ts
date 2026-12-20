import "server-only";
import { prisma } from "@/lib/db";

// Arte pronta (2026-12-20, ver lib/server/arte-pronta.ts): a imagem sai
// exatamente como veio. As funções do Marketing que redesenham as artes ou
// mexem nas fotos chamam esta trava antes. Fica separada pra não puxar o
// Telegram (e o agente) pra dentro do Marketing.

const MENSAGEM_NAO_EDITA = "Esse post é de arte pronta: ela sai exatamente como veio e o CRM não redesenha. Pra mudar, mande uma arte nova.";

/** Trava das funções que redesenham as artes ou mexem nas fotos de um post. */
export async function exigirArteEditavel(postagemId: string): Promise<void> {
  const p = await prisma.postagem.findUnique({ where: { id: postagemId }, select: { artePronta: true } });
  if (p?.artePronta) throw new Error(MENSAGEM_NAO_EDITA);
}

/** O mesmo, partindo da arte (editor de uma arte só). */
export async function exigirArteEditavelPelaArte(arteId: string): Promise<void> {
  const a = await prisma.postagemArte.findUnique({ where: { id: arteId }, select: { postagem: { select: { artePronta: true } } } });
  if (a?.postagem.artePronta) throw new Error(MENSAGEM_NAO_EDITA);
}
