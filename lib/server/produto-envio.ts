import "server-only";
import { prisma } from "@/lib/db";
import { URL_BASE } from "@/lib/constants/app";
import { encontrarOuCriarConversaPorTelefone, registrarMensagem } from "@/lib/server/conversas";
import { telefoneLegivel, telefonePadraoBR } from "@/lib/utils/telefone";
import {
  LIMITE_PRODUTOS_PDF,
  NOME_ARQUIVO_PRODUTOS,
  caminhoArquivoProduto,
  caminhoArquivoProdutos,
  nomeArquivoProduto,
  textoEnvioProduto,
  textoEnvioProdutos,
  type FormatoEnvioProduto,
} from "@/lib/utils/produto-envio";
import { nomeArquivoCatalogo } from "@/lib/utils/catalogo-linha";

// Envio de um produto do catálogo pelo WhatsApp, em card ou PDF, direto da
// tela de Produtos (pedido do Marcos de 2026-10-14). Entra na fila normal do
// whatsapp-service — número sem WhatsApp não "envia" calado (ver
// lib/server/falha-envio.ts). Pra quem mandar: lib/server/destinatarios.ts.

export async function enviarProdutoPorWhatsApp(input: {
  produtoId: string;
  telefone: string;
  formato: FormatoEnvioProduto;
  ocultarValor: boolean;
  mensagem?: string | null;
  nomeContato?: string | null;
}): Promise<{ telefoneFormatado: string; nome: string }> {
  const produto = await prisma.produto.findUnique({ where: { id: input.produtoId }, select: { id: true, nome: true } });
  if (!produto) throw new Error("Produto não encontrado.");
  const telefone = telefonePadraoBR(input.telefone);
  if (telefone.length < 12) throw new Error("Telefone inválido — informe com DDD.");

  // Contato já cadastrado (até no outro formato, com/sem o 9) é reaproveitado.
  const conversa = await encontrarOuCriarConversaPorTelefone({ telefone, nomeContato: input.nomeContato ?? undefined });
  await registrarMensagem({
    conversaId: conversa.id,
    texto: textoEnvioProduto(produto, input.formato, input.mensagem),
    direcao: "SAIDA",
    origem: "SISTEMA",
    anexoUrl: `${URL_BASE}${caminhoArquivoProduto(produto.id, input.formato, input.ocultarValor)}`,
    anexoNome: nomeArquivoProduto(produto.nome, input.formato),
    anexoMimetype: input.formato === "PDF" ? "application/pdf" : "image/jpeg",
  });
  const contato = await prisma.contato.findUnique({ where: { id: conversa.contatoId }, select: { nome: true, telefone: true } });
  return { telefoneFormatado: telefoneLegivel(contato?.telefone ?? telefone), nome: contato?.nome ?? telefoneLegivel(telefone) };
}

/**
 * Vários produtos num PDF só (um por página), pelo WhatsApp — pedido de
 * 2026-10-15. catalogo = a linha, quando é o catálogo dela (2026-12-09).
 */
export async function enviarProdutosPdfPorWhatsApp(input: {
  produtoIds: string[];
  telefone: string;
  ocultarValor: boolean;
  mensagem?: string | null;
  nomeContato?: string | null;
  catalogo?: string | null;
}): Promise<{ telefoneFormatado: string; nome: string; quantidade: number }> {
  const ids = [...new Set(input.produtoIds)];
  if (ids.length === 0) throw new Error("Escolha pelo menos um produto.");
  if (ids.length > LIMITE_PRODUTOS_PDF) throw new Error(`No máximo ${LIMITE_PRODUTOS_PDF} produtos por PDF.`);
  const encontrados = await prisma.produto.findMany({ where: { id: { in: ids } }, select: { id: true, nome: true } });
  const porId = new Map(encontrados.map((p) => [p.id, p]));
  const produtos = ids.map((id) => porId.get(id)).filter((p): p is { id: string; nome: string } => Boolean(p));
  if (produtos.length === 0) throw new Error("Produto não encontrado.");
  const telefone = telefonePadraoBR(input.telefone);
  if (telefone.length < 12) throw new Error("Telefone inválido — informe com DDD.");

  const conversa = await encontrarOuCriarConversaPorTelefone({ telefone, nomeContato: input.nomeContato ?? undefined });
  await registrarMensagem({
    conversaId: conversa.id,
    texto: textoEnvioProdutos(produtos, input.mensagem, input.catalogo),
    direcao: "SAIDA",
    origem: "SISTEMA",
    anexoUrl: `${URL_BASE}${caminhoArquivoProdutos(produtos.map((p) => p.id), input.ocultarValor, input.catalogo)}`,
    anexoNome: input.catalogo
      ? nomeArquivoCatalogo(input.catalogo)
      : produtos.length === 1
        ? nomeArquivoProduto(produtos[0].nome, "PDF")
        : NOME_ARQUIVO_PRODUTOS,
    anexoMimetype: "application/pdf",
  });
  const contato = await prisma.contato.findUnique({ where: { id: conversa.contatoId }, select: { nome: true, telefone: true } });
  return { telefoneFormatado: telefoneLegivel(contato?.telefone ?? telefone), nome: contato?.nome ?? telefoneLegivel(telefone), quantidade: produtos.length };
}
