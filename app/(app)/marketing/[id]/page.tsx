import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { requireModulo } from "@/lib/auth/guards";
import { buscarPostagem, SO_STORY, textosDaPostagem } from "@/lib/server/marketing";
import { historicoDoAssistente } from "@/lib/server/marketing-agente";
import { resumoDaConexao } from "@/lib/server/meta";
import { opcoesDeMusica } from "@/lib/server/musicas-story";
import { artesEmVideo, videosDoPost } from "@/lib/server/postagem-video";
import { textoDoTrecho, trechoDoVideo } from "@/lib/utils/postagem-video";
import { PERMISSAO_FACEBOOK, type PublicacaoMeta } from "@/lib/utils/meta-publicacao";
import { Badge } from "@/components/ui/badge";
import { ROTULO_CONTEUDO } from "@/lib/utils/postagem-arte";
import { ROTULO_STATUS_POSTAGEM, VARIANTE_STATUS_POSTAGEM } from "@/app/(app)/marketing/rotulos";
import { PostDetalhe } from "@/app/(app)/marketing/[id]/post-detalhe";

// Refazer as artes, pedir outra legenda à IA e conversar com o assistente
// (que olha as artes e ajusta) levam alguns segundos; "Publicar agora"
// publica em segundo plano (after) e pode levar até uns minutos na Meta.
export const maxDuration = 300;

/** Muda quando a legenda, o status, os textos, a música ou alguma arte mudam. */
function versaoDoPost(p: { legenda: string | null; status: string; textos: unknown; agendadaPara: Date | null; musicaId: string | null; artes: { atualizadoEm: Date }[] }): string {
  const texto = `${p.legenda ?? ""}|${p.status}|${p.agendadaPara?.getTime() ?? ""}|${JSON.stringify(p.textos)}|${p.musicaId ?? ""}|${p.artes.map((a) => a.atualizadoEm.getTime()).join(".")}`;
  let hash = 0;
  for (let i = 0; i < texto.length; i++) hash = (hash * 31 + texto.charCodeAt(i)) | 0;
  return String(hash);
}

export default async function PostPage({ params }: { params: Promise<{ id: string }> }) {
  await requireModulo("marketing");
  const { id } = await params;
  const [p, historico, conexao, musicas, emVideo, videos] = await Promise.all([
    buscarPostagem(id),
    historicoDoAssistente(id),
    resumoDaConexao(),
    opcoesDeMusica(),
    artesEmVideo(id),
    videosDoPost(id),
  ]);
  if (!p) notFound();
  // MP4 de cada arte em vídeo (vídeo do post ou story com música) — quem está logado abre sem link assinado;
  // a chave no link faz o navegador pegar o vídeo novo quando ele muda.
  const videoDaArte = new Map(
    emVideo.map((a) => [
      a.arteId,
      { url: `/api/imagem/arte-video/${a.arteId}?m=${encodeURIComponent(a.chave)}`, doPost: Boolean(a.videoId), pronto: a.pronto, montando: a.montando, erro: a.erro },
    ]),
  );
  // Prévia do story de foto com a música (os vídeos do post já aparecem nas artes).
  const previasVideo = p.artes
    .filter((a) => videoDaArte.has(a.id) && !videoDaArte.get(a.id)?.doPost)
    .map((a) => ({ arteId: a.id, url: videoDaArte.get(a.id)?.url ?? "", poster: `/api/imagem/postagem-arte/${a.id}?v=${a.atualizadoEm.getTime()}` }));

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="border-b bg-card px-4 py-3.5 shadow-xs sm:px-6">
        <Link href="/marketing" className="mb-1 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ChevronLeft className="size-4" />
          Marketing
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-bold tracking-tight text-foreground">
            Post #{p.numero} · {p.artePronta ? "Arte pronta" : ROTULO_CONTEUDO[p.conteudo]}
          </h1>
          <Badge variant={VARIANTE_STATUS_POSTAGEM[p.status]}>{ROTULO_STATUS_POSTAGEM[p.status]}</Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          {[p.produto, p.cliente, p.cidade, p.negocio?.titulo].filter(Boolean).join(" · ") || "Sem cliente informado"} · criado por {p.criadoPor.nome} em{" "}
          {p.criadoEm.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}
        </p>
      </div>
      <PostDetalhe
        // O assistente pode trocar a legenda, os textos e as artes: quando muda algo, a tela recomeça com o que está no banco.
        key={versaoDoPost(p)}
        historico={historico.flatMap((h) => [
          { id: `${h.id}-p`, de: "voce" as const, texto: h.textoComando },
          ...(h.resposta ? [{ id: `${h.id}-r`, de: "claude" as const, texto: h.resposta }] : []),
        ])}
        post={{
          id: p.id,
          numero: p.numero,
          conteudo: p.conteudo,
          artePronta: p.artePronta,
          status: p.status,
          legenda: p.legenda ?? "",
          temLegenda: !SO_STORY.includes(p.conteudo),
          textos: textosDaPostagem(p),
          artes: p.artes.map((a) => ({ id: a.id, ordem: a.ordem, formato: a.formato, versao: a.atualizadoEm.getTime(), video: videoDaArte.get(a.id) ?? null })),
          videos: videos.map((v, i) => ({
            id: v.id,
            n: i + 1,
            nome: v.nome,
            imagemId: v.imagemId,
            duracaoSeg: v.duracaoSeg,
            inicioSeg: v.inicioSeg,
            fimSeg: v.fimSeg,
            semSom: v.semSom,
            temSom: v.temSom,
            trecho: textoDoTrecho(trechoDoVideo(v)),
          })),
          musicaId: p.musicaId,
          musicas,
          previasVideo,
          publicacao: {
            status: p.status,
            agendadaPara: p.agendadaPara?.toISOString() ?? null,
            publicadaEm: p.publicadaEm?.toISOString() ?? null,
            publicarNoInstagram: p.publicarNoInstagram,
            publicarNoFacebook: p.publicarNoFacebook,
            publicacao: (p.publicacao as PublicacaoMeta | null) ?? null,
            erroPublicacao: p.erroPublicacao,
          },
        }}
        conexao={
          conexao
            ? {
                paginaNome: conexao.paginaNome,
                instagramUsuario: conexao.instagramUsuario,
                temInstagram: Boolean(conexao.instagramId),
                podeFacebook: conexao.permissoes.includes(PERMISSAO_FACEBOOK),
                erro: conexao.erro,
              }
            : null
        }
      />
    </div>
  );
}
