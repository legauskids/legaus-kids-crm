import { requireApiOuSessaoUser } from "@/lib/auth/api-token";
import { moduloPermitido } from "@/lib/auth/permissoes";
import { gerarPdfDasCotacoes } from "@/lib/server/pdf/cotacoes-pdf";
import { lerNumerosDeCotacao } from "@/lib/utils/pdf-cotacoes";

export const maxDuration = 120;

/**
 * PDF pro cliente com o produto de cada cotação (?numeros=56,57,58), um por
 * página, com o valor que a cotação dá hoje (pedido de 2026-12-21). Abre no
 * navegador (no celular também) pra mandar pelo WhatsApp; ?baixar=1 baixa.
 * Sem login: no navegador vai pro login; fora dele, 401.
 */
export async function GET(request: Request) {
  let usuario;
  try {
    usuario = await requireApiOuSessaoUser(request);
  } catch (naoAutenticado) {
    if ((request.headers.get("accept") ?? "").includes("text/html")) {
      return Response.redirect(new URL("/login", request.url), 302);
    }
    return naoAutenticado as Response;
  }
  // As cotações ficam em Cadastros, que usa a permissão de Contatos.
  if (!moduloPermitido(usuario, "contatos")) {
    return Response.json({ error: "Sem acesso às cotações." }, { status: 403 });
  }

  const url = new URL(request.url);
  const numeros = lerNumerosDeCotacao(url.searchParams.get("numeros"));
  if (!numeros) {
    return Response.json({ error: "Diga os números das cotações, assim: ?numeros=56,57,58" }, { status: 400 });
  }

  try {
    const { buffer, nomeArquivo } = await gerarPdfDasCotacoes(numeros);
    const modo = url.searchParams.has("baixar") ? "attachment" : "inline";
    return new Response(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${modo}; filename="${nomeArquivo}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (erro) {
    return Response.json({ error: erro instanceof Error ? erro.message : "Falha ao gerar o PDF." }, { status: 400 });
  }
}
