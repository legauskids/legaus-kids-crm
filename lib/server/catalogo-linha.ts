import "server-only";
import { prisma } from "@/lib/db";
import { acharNaLinha, moverParaFrente, ordenarCatalogo } from "@/lib/utils/catalogo-linha";

// Catálogo em PDF de uma linha de produtos (= categoria), pedido do Marcos de
// 2026-12-09. A escolha fica no produto: noCatalogo (dentro/fora) e
// ordemCatalogo (posição). Tela: catalogo-linha-dialog.tsx; agente:
// catalogo_linha e enviar_cards_produtos_whatsapp com linha.

const SELECT_ITEM = {
  id: true,
  nome: true,
  valorCentavos: true,
  imagemUrl: true,
  noCatalogo: true,
  ordemCatalogo: true,
  _count: { select: { fotosAplicacao: true } },
} as const;

/** Os produtos ativos da linha na ordem do catálogo, dentro e fora dele. */
export async function itensDaLinha(categoria: string) {
  const produtos = await prisma.produto.findMany({ where: { categoria, ativo: true }, select: SELECT_ITEM });
  return ordenarCatalogo(produtos);
}

/** Os ids que vão no PDF da linha, na ordem. */
export async function idsDoCatalogo(categoria: string): Promise<string[]> {
  return (await itensDaLinha(categoria)).filter((p) => p.noCatalogo).map((p) => p.id);
}

/** Grava a lista na ordem dada (posição = índice) e quem fica de fora. Ids de outra linha são ignorados. */
export async function salvarCatalogoLinha(categoria: string, itens: { id: string; noCatalogo: boolean }[]): Promise<void> {
  const daLinha = new Set((await prisma.produto.findMany({ where: { categoria }, select: { id: true } })).map((p) => p.id));
  const validos = itens.filter((item) => daLinha.has(item.id));
  await prisma.$transaction(
    validos.map((item, posicao) =>
      prisma.produto.update({ where: { id: item.id }, data: { noCatalogo: item.noCatalogo, ordemCatalogo: posicao } }),
    ),
  );
}

export type MudancasCatalogo = { tirar?: string[]; incluir?: string[]; primeiros?: string[]; ultimos?: string[] };

/**
 * Mudança pedida ao agente ("tira as gramas do catálogo de pisos", "põe o
 * EPDM primeiro"). Cada pedido é um id ou um trecho do nome (acharNaLinha).
 */
export async function ajustarCatalogoLinha(categoria: string, mudancas: MudancasCatalogo) {
  const itens = await itensDaLinha(categoria);
  const dentro = new Map(itens.map((p) => [p.id, p.noCatalogo]));
  const nomePorId = new Map(itens.map((p) => [p.id, p.nome]));
  const naoAchados: string[] = [];
  const achar = (termos: string[] | undefined) =>
    (termos ?? []).flatMap((termo) => {
      const achados = acharNaLinha(itens, termo);
      if (achados.length === 0) naoAchados.push(termo);
      return achados.map((p) => p.id);
    });

  const tirar = achar(mudancas.tirar).filter((id) => dentro.get(id));
  const incluir = achar(mudancas.incluir).filter((id) => !dentro.get(id));
  for (const id of tirar) dentro.set(id, false);
  for (const id of incluir) dentro.set(id, true);
  const primeiros = achar(mudancas.primeiros);
  const ultimos = achar(mudancas.ultimos);
  let ordem = moverParaFrente(itens.map((p) => p.id), primeiros);
  ordem = [...ordem.filter((id) => !ultimos.includes(id)), ...ultimos.filter((id, i) => ultimos.indexOf(id) === i)];

  const mudouOrdem = primeiros.length > 0 || ultimos.length > 0;
  if (tirar.length > 0 || incluir.length > 0 || mudouOrdem) {
    await salvarCatalogoLinha(categoria, ordem.map((id) => ({ id, noCatalogo: dentro.get(id) ?? true })));
  }
  const nomes = (ids: string[]) => [...new Set(ids)].map((id) => nomePorId.get(id) ?? id);
  return { tirados: nomes(tirar), incluidos: nomes(incluir), movidos: nomes([...primeiros, ...ultimos]), naoAchados };
}
