// Fotos de aplicação do produto (o piso instalado, o espaço pronto), pedido do
// Marcos de 2026-12-09: "não só ter a imagem do piso individual, mas umas duas
// ou três imagens de aplicação com espaços prontos". Puro e testável.

export const MAX_FOTOS_APLICACAO = 3;

/** Rota pública da foto (como a foto do produto: aparece no PDF e no catálogo). */
export function caminhoFotoAplicacao(id: string): string {
  return `/api/imagem/produto-aplicacao/${id}`;
}

/**
 * Quantas das fotos recentes (da mais nova pra mais velha) chegaram juntas,
 * como um álbum: cada uma até `intervaloMs` depois da anterior.
 */
export function quantasChegaramJuntas(recebidas: Date[], intervaloMs: number): number {
  if (recebidas.length === 0) return 0;
  let n = 1;
  while (n < recebidas.length && recebidas[n - 1].getTime() - recebidas[n].getTime() <= intervaloMs) n++;
  return n;
}
