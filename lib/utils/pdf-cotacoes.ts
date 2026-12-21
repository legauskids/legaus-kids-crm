import type { TipoCotacao } from "@prisma/client";

// PDF pro cliente com os produtos de várias cotações (pedido de 2026-12-21):
// a ficha de cada produto (foto e descrição da lista de preços), com o valor
// que a cotação dá hoje — sem mexer no preço do produto.

export const LIMITE_COTACOES_PDF = 20;

/** "56, 57,58" -> [56, 57, 58], na ordem e sem repetir; nulo se vier algo que não é número. */
export function lerNumerosDeCotacao(texto: string | null): number[] | null {
  const partes = (texto ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (partes.length === 0 || partes.some((p) => !/^\d{1,9}$/.test(p))) return null;
  return [...new Set(partes.map(Number))];
}

const semAcento = (texto: string) =>
  texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
const soLetrasENumeros = (texto: string) => semAcento(texto).replace(/[^a-z0-9]/g, "");

/**
 * O produto da cotação: o de mesmo nome ("Playground PL-002"); senão, o do
 * código que está no título (PL-002). Nulo se não achar ou se achar mais de um.
 */
export function produtoDaCotacao<P extends { nome: string; codigo: string | null }>(titulo: string, produtos: P[]): P | null {
  const mesmoNome = produtos.filter((p) => semAcento(p.nome) === semAcento(titulo));
  if (mesmoNome.length === 1) return mesmoNome[0];
  if (mesmoNome.length > 1) return null;
  const codigos = (titulo.match(/\b[A-Za-z]{1,5}-?\d{1,5}\b/g) ?? []).map(soLetrasENumeros);
  const peloCodigo = produtos.filter((p) => p.codigo && codigos.includes(soLetrasENumeros(p.codigo)));
  return peloCodigo.length === 1 ? peloCodigo[0] : null;
}

const NOME_DO_TIPO: Record<TipoCotacao, string> = {
  PLAYGROUND: "playgrounds",
  KIDPLAY: "kidplays",
  BRINQUEDOS: "brinquedos",
  OUTROS: "produtos",
};

/** "playgrounds-legaus-kids.pdf" quando todas são do mesmo tipo; senão "produtos-legaus-kids.pdf". */
export function nomeArquivoDasCotacoes(tipos: TipoCotacao[]): string {
  const unicos = [...new Set(tipos)];
  return `${unicos.length === 1 ? NOME_DO_TIPO[unicos[0]] : "produtos"}-legaus-kids.pdf`;
}
