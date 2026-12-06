import { requireApiOuSessaoUser } from "@/lib/auth/api-token";
import { assinaturaConfere } from "@/lib/server/cripto";
import { FINALIDADE_VIDEO, parteDoVideoMontado, videoMontado } from "@/lib/server/postagem-video";
import { garantirVideoDaArte } from "@/lib/server/postagem-video-ffmpeg";
import { respostaDeMidiaEmPartes } from "@/lib/server/resposta-midia";
import { TAMANHO_PARTE_VIDEO } from "@/lib/utils/postagem-video";

// MP4 de uma arte por link TEMPORÁRIO e assinado (2 h), como o JPEG em
// /api/imagem/arte-publica: o story com música (2026-10-29) e, desde
// 2026-12-05, as artes com vídeo do post (o vídeo com a marca por cima). A
// Meta baixa daqui na publicação, a tela do post usa pra prévia (quem está
// logado também abre sem o link) e o CRM chama pra montar em segundo plano.
// Monta na primeira vez (ffmpeg, até uns 2 min num vídeo de 60 s) e guarda
// em partes; quem chega enquanto outra chamada monta espera ela terminar.
export const maxDuration = 300;

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const url = new URL(request.url);
  const exp = Number(url.searchParams.get("exp"));
  const sig = url.searchParams.get("sig") ?? "";
  const valido = Number.isFinite(exp) && exp * 1000 > Date.now() && assinaturaConfere(`${id}.${exp}`, sig, FINALIDADE_VIDEO);
  if (!valido) {
    try {
      await requireApiOuSessaoUser(request);
    } catch {
      return new Response("Não encontrado.", { status: 404 });
    }
  }
  try {
    const estado = await garantirVideoDaArte(id, 270_000);
    if (estado === "nao") return new Response("Não encontrado.", { status: 404 });
    const video = estado === "pronto" ? await videoMontado(id) : null;
    if (!video) return new Response("O vídeo ainda está sendo montado — tente de novo em alguns minutos.", { status: 503, headers: { "Retry-After": "60" } });
    const extras: Record<string, string> = url.searchParams.has("baixar") ? { "Content-Disposition": `attachment; filename="legaus-arte-${id}.mp4"` } : {};
    return respostaDeMidiaEmPartes(request, { total: video.tamanho, tamanhoParte: TAMANHO_PARTE_VIDEO, lerParte: (i) => parteDoVideoMontado(id, i) }, "video/mp4", extras);
  } catch (e) {
    console.error(`[arte-video] arte ${id}: ${e instanceof Error ? e.message : e}`);
    return new Response("Não consegui montar o vídeo.", { status: 500 });
  }
}
