import { NextResponse } from "next/server";
import { requireApiOuSessaoUser } from "@/lib/auth/api-token";
import { moduloPermitido } from "@/lib/auth/permissoes";
import { assinaturaConfere } from "@/lib/server/cripto";
import { FINALIDADE_LEITURA, guardarParteDoVideo, iniciarVideoDoPost, videoChegouInteiro } from "@/lib/server/postagem-video";
import { lerVideoAqui } from "@/lib/server/postagem-video-ffmpeg";
import { ehVideo } from "@/lib/utils/postagem-video";

// Vídeo de um post do Marketing (pedido de 2026-12-05), em 3 passos, porque
// a Vercel não aceita mais de ~4,5 MB por chamada:
//   POST ?post=…&nome=…&mime=…&tamanho=…&ordem=…  abre o envio
//   PUT  ?video=…&indice=…  (corpo = a parte, 3 MB)  uma parte
//   POST ?ler=…  o ffmpeg lê o vídeo inteiro (duração, som, HDR) e tira o
//                quadro que entra nas artes — também chamado pelo agente,
//                com link assinado (servicoDeVideo).
export const maxDuration = 120;

function erro(mensagem: string, status = 400) {
  return NextResponse.json({ error: mensagem }, { status });
}

async function podeMexer(request: Request): Promise<Response | null> {
  try {
    const usuario = await requireApiOuSessaoUser(request);
    return moduloPermitido(usuario, "marketing") ? null : erro("Sem acesso ao Marketing.", 403);
  } catch (naoAutenticado) {
    return naoAutenticado as Response;
  }
}

export async function POST(request: Request) {
  const url = new URL(request.url);
  const ler = url.searchParams.get("ler");
  if (ler) {
    const exp = Number(url.searchParams.get("exp"));
    const assinado = Number.isFinite(exp) && exp * 1000 > Date.now() && assinaturaConfere(`${ler}.${exp}`, url.searchParams.get("sig") ?? "", FINALIDADE_LEITURA);
    if (!assinado) {
      const negado = await podeMexer(request);
      if (negado) return negado;
    }
    if (!(await videoChegouInteiro(ler))) return erro("O vídeo não chegou inteiro — mande de novo.");
    try {
      await lerVideoAqui(ler);
      return NextResponse.json({ ok: true });
    } catch (e) {
      console.error(`[videos] leitura de ${ler}: ${e instanceof Error ? e.message : e}`);
      return erro(e instanceof Error && e.message.startsWith("Não reconheci") ? e.message : "Não consegui ler esse vídeo — tente outro arquivo (MP4 ou MOV).", 422);
    }
  }

  const negado = await podeMexer(request);
  if (negado) return negado;
  const postagemId = url.searchParams.get("post") ?? "";
  const nome = url.searchParams.get("nome") ?? "video.mp4";
  const mime = url.searchParams.get("mime") ?? "";
  if (!ehVideo(mime, nome)) return erro("Esse arquivo não é vídeo.");
  try {
    const v = await iniciarVideoDoPost(postagemId, { nome, mime: mime || "video/mp4", tamanho: Number(url.searchParams.get("tamanho")), ordem: Number(url.searchParams.get("ordem")) || 0 });
    return NextResponse.json({ ok: true, id: v.id, partes: v.partesTotal });
  } catch (e) {
    return erro(e instanceof Error ? e.message : "Não consegui começar o envio do vídeo.");
  }
}

export async function PUT(request: Request) {
  const negado = await podeMexer(request);
  if (negado) return negado;
  const url = new URL(request.url);
  try {
    await guardarParteDoVideo(url.searchParams.get("video") ?? "", Number(url.searchParams.get("indice")), Buffer.from(await request.arrayBuffer()));
    return NextResponse.json({ ok: true });
  } catch (e) {
    return erro(e instanceof Error ? e.message : "Uma parte do vídeo não chegou.");
  }
}
