// Catálogo em PDF de uma linha de produtos (= categoria), pedido do Marcos de
// 2026-12-09: "deixe editável e com a possibilidade de escolher ou excluir os
// itens que vão para o catálogo". Fica salvo no próprio produto (noCatalogo e
// ordemCatalogo). Puro e testável.

type ItemDoCatalogo = { nome: string; ordemCatalogo: number | null };

/** A ordem escolhida primeiro; quem não tem posição (produto novo) vai pro fim, por nome. */
export function ordenarCatalogo<T extends ItemDoCatalogo>(produtos: T[]): T[] {
  return [...produtos].sort((a, b) => {
    if (a.ordemCatalogo != null && b.ordemCatalogo != null) return a.ordemCatalogo - b.ordemCatalogo;
    if (a.ordemCatalogo != null) return -1;
    if (b.ordemCatalogo != null) return 1;
    return a.nome.localeCompare(b.nome, "pt-BR");
  });
}

const PALAVRAS_VAZIAS = new Set(["a", "o", "as", "os", "de", "da", "do", "das", "dos", "e", "com", "em", "no", "na"]);

/** "Piso emborrachado - E.V.A" -> "piso emborrachado eva". */
function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Produtos da linha que o pedido aponta: o id, o nome igual ou todos os que
 * têm as palavras dele ("gramas" acha as 4 gramas, "piso eva" os 2 de E.V.A).
 */
export function acharNaLinha<T extends { id: string; nome: string }>(produtos: T[], termo: string): T[] {
  const porId = produtos.find((p) => p.id === termo.trim());
  if (porId) return [porId];
  const alvo = normalizar(termo);
  if (!alvo) return [];
  const igual = produtos.filter((p) => normalizar(p.nome) === alvo);
  if (igual.length > 0) return igual;
  const palavras = alvo.split(" ").filter((w) => !PALAVRAS_VAZIAS.has(w));
  if (palavras.length === 0) return [];
  return produtos.filter((p) => {
    const nome = ` ${normalizar(p.nome)} `;
    // Plural simples: "gramas" também acha "grama".
    return palavras.every((w) => nome.includes(w) || (w.length > 3 && w.endsWith("s") && nome.includes(w.slice(0, -1))));
  });
}

/** Os ids pedidos vão pra frente, na ordem dada; o resto continua como estava. */
export function moverParaFrente(ordem: string[], primeiros: string[]): string[] {
  const frente = [...new Set(primeiros)].filter((id) => ordem.includes(id));
  return [...frente, ...ordem.filter((id) => !frente.includes(id))];
}

export function tituloCatalogo(linha: string): string {
  return `Catálogo ${linha}`;
}

/** "Linha Rotomoldados" -> "catalogo-linha-rotomoldados-legaus-kids.pdf". */
export function nomeArquivoCatalogo(linha: string): string {
  return `catalogo-${normalizar(linha).replace(/ /g, "-") || "produtos"}-legaus-kids.pdf`;
}
