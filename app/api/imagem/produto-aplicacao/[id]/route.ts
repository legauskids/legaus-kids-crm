import { buscarFotoAplicacao } from "@/lib/server/produto-aplicacao";

// Foto de aplicação do produto (2026-12-09). Sem autenticação, como a foto do
// produto (/api/imagem/produto): é material de divulgação. Cada foto tem id
// próprio e não muda, então o cache pode ser longo.
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const foto = await buscarFotoAplicacao(id);
  if (!foto) {
    return Response.json({ error: "Foto não encontrada." }, { status: 404 });
  }

  return new Response(new Uint8Array(foto.bytes), {
    headers: {
      "Content-Type": foto.mime,
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}
