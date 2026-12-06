import { faixaPedida } from "@/lib/utils/musicas-story";

/**
 * Resposta de áudio/vídeo que atende pedido por pedaços (Range → 206): o
 * Safari do iPhone não toca a mídia sem isso.
 */
export function respostaDeMidia(request: Request, conteudo: Buffer, tipo: string): Response {
  const total = conteudo.length;
  const faixa = faixaPedida(request.headers.get("range"), total);
  if (faixa === "invalida") return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${total}` } });
  const base = { "Content-Type": tipo, "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=600" };
  if (!faixa) return new Response(new Uint8Array(conteudo), { headers: { ...base, "Content-Length": String(total) } });
  const parte = conteudo.subarray(faixa.inicio, faixa.fim + 1);
  return new Response(new Uint8Array(parte), {
    status: 206,
    headers: { ...base, "Content-Length": String(parte.length), "Content-Range": `bytes ${faixa.inicio}-${faixa.fim}/${total}` },
  });
}

/**
 * A mesma coisa, com a mídia guardada no banco em partes do mesmo tamanho
 * (vídeos dos posts, 2026-12-05): vai em stream, lendo só as partes da faixa
 * pedida — resposta comum acima de ~4,5 MB a Vercel recusa.
 */
export function respostaDeMidiaEmPartes(
  request: Request,
  midia: { total: number; tamanhoParte: number; lerParte: (indice: number) => Promise<Uint8Array | null> },
  tipo: string,
  extras: Record<string, string> = {},
): Response {
  const { total, tamanhoParte } = midia;
  const faixa = faixaPedida(request.headers.get("range"), total);
  if (faixa === "invalida") return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${total}` } });
  const inicio = faixa ? faixa.inicio : 0;
  const fim = faixa ? faixa.fim : total - 1;
  let indice = Math.floor(inicio / tamanhoParte);
  const ultima = Math.floor(fim / tamanhoParte);
  const corpo = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (indice > ultima) {
        controller.close();
        return;
      }
      const bytes = await midia.lerParte(indice);
      if (!bytes) {
        controller.error(new Error(`Parte ${indice} não existe.`));
        return;
      }
      const comeco = indice * tamanhoParte;
      controller.enqueue(bytes.subarray(Math.max(0, inicio - comeco), Math.min(bytes.length, fim - comeco + 1)));
      indice++;
    },
  });
  const base = { "Content-Type": tipo, "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=600", "Content-Length": String(fim - inicio + 1), ...extras };
  return faixa
    ? new Response(corpo, { status: 206, headers: { ...base, "Content-Range": `bytes ${inicio}-${fim}/${total}` } })
    : new Response(corpo, { headers: base });
}
