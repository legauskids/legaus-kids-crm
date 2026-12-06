"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Check, Clapperboard, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ajustarVideoAction } from "@/app/(app)/marketing/actions";
import { DURACAO_MAXIMA_S } from "@/lib/utils/postagem-video";

// Vídeos do post (pedido de 2026-12-05): o trecho que entra (até 60 s — o
// limite do story e do carrossel do Instagram) e o som. Mudou, o vídeo com a
// marca é montado de novo em segundo plano (uns 1 a 2 min).

export type VideoDoPostVM = {
  id: string;
  n: number;
  nome: string;
  imagemId: string | null;
  duracaoSeg: number | null;
  inicioSeg: number;
  fimSeg: number | null;
  semSom: boolean;
  temSom: boolean;
  trecho: string;
};

const segundos = (s: number | null) => (s === null ? "?" : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`);

function VideoDoPost({ video, comMusica, bloqueado }: { video: VideoDoPostVM; comMusica: boolean; bloqueado: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [inicio, setInicio] = useState(String(video.inicioSeg || 0));
  const [fim, setFim] = useState(video.fimSeg === null ? "" : String(video.fimSeg));
  const [semSom, setSemSom] = useState(video.semSom);
  const mudou = Number(inicio || 0) !== video.inicioSeg || (fim.trim() ? Number(fim) : null) !== video.fimSeg || semSom !== video.semSom;

  function salvar() {
    const i = Number(inicio.replace(",", ".") || 0);
    const f = fim.trim() ? Number(fim.replace(",", ".")) : null;
    if (!Number.isFinite(i) || (f !== null && !Number.isFinite(f))) return toast.error("Use números em segundos (ex.: 5 e 20).");
    startTransition(async () => {
      const r = await ajustarVideoAction(video.id, { inicioSeg: i, fimSeg: f, semSom });
      if (!r.ok) return void toast.error(r.error);
      toast.success(`Vídeo ${video.n}: ${r.trecho}${r.voltouPraRevisao ? " — o post voltou pra revisão." : ""}. O vídeo com a marca está sendo montado de novo.`);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-wrap gap-3 rounded-lg border p-3">
      {video.imagemId && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`/api/imagem/postagem-imagem/${video.imagemId}`} alt={`Vídeo ${video.n}`} className="h-24 w-24 shrink-0 rounded-md border bg-muted object-cover" />
      )}
      <div className="min-w-56 flex-1 space-y-2">
        <p className="text-sm">
          <span className="font-medium">Vídeo {video.n}</span> <span className="text-muted-foreground">· {segundos(video.duracaoSeg)} no total · entra {video.trecho}</span>
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-28 space-y-1">
            <Label htmlFor={`ini-${video.id}`} className="text-xs">
              Começa em (s)
            </Label>
            <Input id={`ini-${video.id}`} inputMode="decimal" value={inicio} onChange={(e) => setInicio(e.target.value)} disabled={pending || bloqueado} />
          </div>
          <div className="w-28 space-y-1">
            <Label htmlFor={`fim-${video.id}`} className="text-xs">
              Termina em (s)
            </Label>
            <Input id={`fim-${video.id}`} inputMode="decimal" value={fim} onChange={(e) => setFim(e.target.value)} placeholder="até o fim" disabled={pending || bloqueado} />
          </div>
          <label className="flex h-9 items-center gap-2 text-sm">
            <input type="checkbox" checked={semSom} onChange={(e) => setSemSom(e.target.checked)} disabled={pending || bloqueado || !video.temSom || comMusica} />
            Sem som
          </label>
          <Button size="sm" variant="outline" onClick={salvar} disabled={pending || bloqueado || !mudou}>
            {pending ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
            Salvar
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {comMusica ? "A música escolhida no post toca no lugar do som do vídeo. " : !video.temSom ? "Esse vídeo não tem som. " : ""}
          No máximo {DURACAO_MAXIMA_S} s por vídeo (limite do Instagram pra story e carrossel).
        </p>
      </div>
    </div>
  );
}

export function VideosDoPost({ videos, comMusica, bloqueado }: { videos: VideoDoPostVM[]; comMusica: boolean; bloqueado: boolean }) {
  if (videos.length === 0) return null;
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <Clapperboard className="size-4 text-primary" />
        Vídeos do post
      </h2>
      {videos.map((v) => (
        <VideoDoPost key={v.id} video={v} comMusica={comMusica} bloqueado={bloqueado} />
      ))}
      <p className="text-xs text-muted-foreground">
        Título, selos e logo vão por cima do vídeo, como nas fotos — pra mexer neles ou no enquadramento, use Ajustar na arte. O vídeo com a marca leva uns 1 a 2
        minutos pra ficar pronto depois de cada mudança.
      </p>
    </section>
  );
}
