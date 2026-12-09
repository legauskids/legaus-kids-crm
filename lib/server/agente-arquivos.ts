import "server-only";
import { prisma } from "@/lib/db";
import { gerarCardProdutoBuffer } from "@/lib/server/produto-cards";
import { imagemDaArte } from "@/lib/server/marketing";
import { filtroContasDaUrl } from "@/lib/utils/contas-pagar";
import { tituloCatalogo } from "@/lib/utils/catalogo-linha";

// Arquivo que o agente entrega pra QUEM PEDIU, no próprio canal da conversa
// (pedido de 2026-10-14). No Telegram não existe "o WhatsApp de quem pediu":
// "manda aqui pra eu ver" o orçamento caía no telefone do CLIENTE do
// orçamento — o PDF do #22 foi duas vezes pra cliente. Agora a ferramenta só
// anota o arquivo aqui e o adaptador do Telegram manda ele no chat.

export type ArquivoParaEnviar =
  | { tipo: "orcamento-pdf"; orcamentoId: string }
  | { tipo: "card-produto"; produtoId: string; ocultarValor?: boolean }
  // Arte de um post do Marketing (desenhada pelo servidor) — 2026-10-21.
  | { tipo: "arte-post"; arteId: string; legenda?: string }
  // Relatório de contas a pagar em PDF; filtro = parâmetros da URL da aba (2026-11-24).
  | { tipo: "contas-pagar-pdf"; filtro: string }
  // Contrato e apresentação do orçamento em PDF (2026-12-01).
  | { tipo: "contrato-pdf"; contratoId: string }
  | { tipo: "apresentacao-pdf"; orcamentoId: string }
  // Vários produtos num PDF só, o catálogo (2026-12-02); catalogo = a linha (2026-12-09).
  | { tipo: "produtos-pdf"; produtoIds: string[]; ocultarValor?: boolean; catalogo?: string };

export type ArquivoGerado = { bytes: Buffer; nome: string; mime: string; legenda?: string };

export async function gerarArquivoParaEnviar(arquivo: ArquivoParaEnviar): Promise<ArquivoGerado> {
  if (arquivo.tipo === "orcamento-pdf") {
    // Import dinâmico: o @react-pdf só carrega quando um PDF é gerado de verdade.
    const { gerarPdfOrcamento } = await import("@/lib/server/pdf/orcamento-pdf");
    const { buffer, nomeArquivo } = await gerarPdfOrcamento(arquivo.orcamentoId);
    return { bytes: buffer, nome: nomeArquivo, mime: "application/pdf" };
  }
  if (arquivo.tipo === "contas-pagar-pdf") {
    const { gerarPdfContasPagar } = await import("@/lib/server/pdf/contas-pagar-pdf");
    const filtro = filtroContasDaUrl(Object.fromEntries(new URLSearchParams(arquivo.filtro)));
    const { buffer, nomeArquivo } = await gerarPdfContasPagar(filtro);
    return { bytes: buffer, nome: nomeArquivo, mime: "application/pdf", legenda: "Relatório de contas a pagar" };
  }
  if (arquivo.tipo === "contrato-pdf") {
    const { gerarPdfContrato } = await import("@/lib/server/pdf/contrato-pdf");
    const { buffer, nomeArquivo } = await gerarPdfContrato(arquivo.contratoId);
    return { bytes: buffer, nome: nomeArquivo, mime: "application/pdf" };
  }
  if (arquivo.tipo === "apresentacao-pdf") {
    const { gerarPdfApresentacao } = await import("@/lib/server/apresentacao");
    const { buffer, nomeArquivo } = await gerarPdfApresentacao(arquivo.orcamentoId);
    return { bytes: buffer, nome: nomeArquivo, mime: "application/pdf" };
  }
  if (arquivo.tipo === "produtos-pdf") {
    const { gerarPdfProdutos } = await import("@/lib/server/pdf/produto-pdf");
    const { buffer, nomeArquivo } = await gerarPdfProdutos(arquivo.produtoIds, { ocultarValor: arquivo.ocultarValor, catalogo: arquivo.catalogo });
    return { bytes: buffer, nome: nomeArquivo, mime: "application/pdf", legenda: arquivo.catalogo ? `${tituloCatalogo(arquivo.catalogo)} (${arquivo.produtoIds.length} produtos)` : undefined };
  }
  if (arquivo.tipo === "arte-post") {
    const arte = await imagemDaArte(arquivo.arteId);
    if (!arte) throw new Error("Arte do post não encontrada.");
    return { bytes: arte.buffer, nome: `legaus-post-${arte.numero}-${String(arte.ordem + 1).padStart(2, "0")}.jpg`, mime: "image/jpeg", legenda: arquivo.legenda };
  }
  const produto = await prisma.produto.findUnique({ where: { id: arquivo.produtoId }, select: { nome: true } });
  const bytes = await gerarCardProdutoBuffer(arquivo.produtoId, { ocultarValor: arquivo.ocultarValor });
  return { bytes, nome: `${produto?.nome ?? "produto"}.jpg`, mime: "image/jpeg", legenda: produto?.nome };
}
