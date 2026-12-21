import "server-only";
import { prisma } from "@/lib/db";
import { EMPRESA } from "@/lib/constants/empresa";
import { gerarPdfProdutos } from "@/lib/server/pdf/produto-pdf";
import { totaisDaCotacao } from "@/lib/utils/cotacao-agente";
import type { MaoDeObraItem } from "@/lib/utils/cotacao-precificacao";
import { LIMITE_COTACOES_PDF, nomeArquivoDasCotacoes, produtoDaCotacao } from "@/lib/utils/pdf-cotacoes";

/**
 * PDF pro cliente com o produto de cada cotação, na ordem pedida (pedido de
 * 2026-12-21): a ficha do produto da lista de preços (foto, descrição) com o
 * valor final que a cotação mostra hoje, o mesmo da tela. Não muda o preço do
 * produto nem a cotação.
 */
export async function gerarPdfDasCotacoes(numeros: number[]): Promise<{ buffer: Buffer; nomeArquivo: string }> {
  if (numeros.length === 0) throw new Error("Nenhuma cotação escolhida.");
  if (numeros.length > LIMITE_COTACOES_PDF) throw new Error(`No máximo ${LIMITE_COTACOES_PDF} cotações por PDF.`);

  const [cotacoes, produtos] = await Promise.all([
    prisma.cotacao.findMany({ where: { numero: { in: numeros } }, include: { itens: { orderBy: { ordem: "asc" } } } }),
    prisma.produto.findMany({ where: { ativo: true }, select: { id: true, nome: true, codigo: true } }),
  ]);
  const porNumero = new Map(cotacoes.map((c) => [c.numero, c]));

  const ids: string[] = [];
  const valores = new Map<string, number>();
  for (const numero of numeros) {
    const c = porNumero.get(numero);
    if (!c) throw new Error(`Não achei a cotação nº ${numero}.`);
    const produto = produtoDaCotacao(c.titulo, produtos);
    if (!produto) throw new Error(`A cotação nº ${numero} ("${c.titulo}") não tem um produto com o mesmo nome na lista de preços.`);
    if (valores.has(produto.id)) throw new Error(`Duas cotações caem no mesmo produto (${produto.nome}).`);
    const { vendaCentavos } = totaisDaCotacao({ ...c, maoDeObra: c.maoDeObra as unknown as MaoDeObraItem[] });
    if (vendaCentavos <= 0) throw new Error(`A cotação nº ${numero} ("${c.titulo}") está sem valor.`);
    ids.push(produto.id);
    valores.set(produto.id, vendaCentavos);
  }

  const nomeArquivo = nomeArquivoDasCotacoes(cotacoes.map((c) => c.tipo));
  const tipo = nomeArquivo.replace(/-legaus-kids\.pdf$/, "");
  return gerarPdfProdutos(ids, {
    valores,
    nomeArquivo,
    titulo: `${tipo.charAt(0).toUpperCase()}${tipo.slice(1)} — ${EMPRESA.nomeFantasia}`,
  });
}
