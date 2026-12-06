"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Clapperboard, ClipboardPaste, ImagePlus, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { concluirPostagemAction, criarPostagemAction, enviarFotoAction } from "@/app/(app)/marketing/actions";
import { ROTULO_CONTEUDO, type ConteudoPostagem } from "@/lib/utils/postagem-arte";
import { DURACAO_MAXIMA_S, TAMANHO_PARTE_VIDEO, ehVideo, problemaDoVideo } from "@/lib/utils/postagem-video";

type NegocioVM = { id: string; titulo: string; cliente: string | null; cidade: string | null };

const CONTEUDOS = Object.keys(ROTULO_CONTEUDO) as ConteudoPostagem[];
const SAIDA: Record<ConteudoPostagem, string> = {
  ENTREGA: "Carrossel 4:5 (capa + slides com 1 ou 2 fotos; vídeo vai sozinho no slide) e 1 story — um vídeo só, sem foto, vira Reels + story",
  INSTALACAO: "Só story",
  TBT: "Só story",
  PRODUTO: "Feed 4:5 e story, com o preço no selo",
  BENEFICIOS: "Carrossel: capa + 1 slide por argumento",
};
/** Capa + 9 slides de 2 fotos = o máximo de um carrossel. */
const MAX_FOTOS = 19;
const MAX_VIDEOS = 10;
const LIMITE_ENVIO = 4 * 1024 * 1024;

const ehArquivoDeVideo = (f: File) => ehVideo(f.type, f.name);

/**
 * Vídeo (pedido de 2026-12-05): vai em partes de 3 MB (o limite de envio da
 * Vercel é ~4,5 MB) e, no fim, o servidor lê o vídeo e tira o quadro das artes.
 */
async function enviarVideo(postId: string, arquivo: File, ordem: number, progresso: (pct: number) => void): Promise<string | null> {
  const problema = problemaDoVideo(arquivo.size);
  if (problema) return `o vídeo ${problema}`;
  const base = "/api/marketing/videos";
  const abrir = await fetch(
    `${base}?${new URLSearchParams({ post: postId, nome: arquivo.name || "video.mp4", mime: arquivo.type || "video/mp4", tamanho: String(arquivo.size), ordem: String(ordem) })}`,
    { method: "POST" },
  ).catch(() => null);
  const aberto = (await abrir?.json().catch(() => null)) as { id?: string; partes?: number; error?: string } | null;
  if (!abrir?.ok || !aberto?.id) return aberto?.error ?? "não consegui começar o envio";
  const partes = aberto.partes ?? 1;
  for (let i = 0; i < partes; i++) {
    const corpo = arquivo.slice(i * TAMANHO_PARTE_VIDEO, (i + 1) * TAMANHO_PARTE_VIDEO);
    let r: Response | null = null;
    // Rede de celular cai: cada parte tenta 3 vezes.
    for (let tentativa = 0; tentativa < 3 && !r?.ok; tentativa++) {
      r = await fetch(`${base}?video=${aberto.id}&indice=${i}`, { method: "PUT", body: corpo }).catch(() => null);
    }
    if (!r?.ok) return ((await r?.json().catch(() => null)) as { error?: string } | null)?.error ?? "a internet caiu no meio do envio";
    progresso(Math.round(((i + 1) / partes) * 100));
  }
  const ler = await fetch(`${base}?ler=${aberto.id}`, { method: "POST" }).catch(() => null);
  if (!ler?.ok) return ((await ler?.json().catch(() => null)) as { error?: string } | null)?.error ?? "não consegui ler o vídeo";
  return null;
}

/** Reduz no próprio aparelho pra 2160 px (JPEG) antes de mandar — foto de celular passa do limite de envio. */
async function reduzir(arquivo: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(arquivo, { imageOrientation: "from-image" });
    const escala = Math.min(1, 2160 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * escala);
    canvas.height = Math.round(bitmap.height * escala);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.9));
    if (blob) return blob;
  } catch {
    // Formato que o navegador não abre (ex.: HEIC no computador): manda como veio.
  }
  return arquivo;
}

export function NovoPostForm({ negocios }: { negocios: NegocioVM[] }) {
  const router = useRouter();
  const entrada = useRef<HTMLInputElement>(null);
  const [conteudo, setConteudo] = useState<ConteudoPostagem>("ENTREGA");
  const [produto, setProduto] = useState("Playground");
  const [negocioId, setNegocioId] = useState("");
  const [cliente, setCliente] = useState("");
  const [cidade, setCidade] = useState("");
  const [preco, setPreco] = useState("");
  const [argumentos, setArgumentos] = useState("");
  const [contexto, setContexto] = useState("");
  const [local, setLocal] = useState("");
  const [fotosPorSlide, setFotosPorSlide] = useState<1 | 2>(2);
  const [fotos, setFotos] = useState<File[]>([]);
  const [progresso, setProgresso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const previas = useMemo(() => fotos.map((f) => URL.createObjectURL(f)), [fotos]);
  useEffect(() => () => previas.forEach((u) => URL.revokeObjectURL(u)), [previas]);

  function escolherNegocio(id: string) {
    setNegocioId(id);
    const n = negocios.find((x) => x.id === id);
    if (n?.cliente && !cliente) setCliente(n.cliente);
    if (n?.cidade && !cidade) setCidade(n.cidade);
  }

  const adicionar = useCallback((lista: FileList | File[] | null) => {
    if (!lista) return;
    const midias = Array.from(lista).filter((f) => f.type.startsWith("image/") || /\.(heic|heif)$/i.test(f.name) || ehArquivoDeVideo(f));
    if (midias.length === 0) return;
    setFotos((atuais) => {
      let novas = [...atuais, ...midias];
      if (novas.filter(ehArquivoDeVideo).length > MAX_VIDEOS) {
        setErro(`No máximo ${MAX_VIDEOS} vídeos por post — fiquei com os primeiros.`);
        let videos = 0;
        novas = novas.filter((f) => !ehArquivoDeVideo(f) || ++videos <= MAX_VIDEOS);
      }
      if (novas.length > MAX_FOTOS) setErro(`No máximo ${MAX_FOTOS} fotos e vídeos por post — fiquei com os primeiros.`);
      return novas.slice(0, MAX_FOTOS);
    });
  }, []);

  // Colar com Ctrl+V em qualquer lugar da tela (foto copiada do WhatsApp, do
  // navegador, um print) — pedido do Marcos de 2026-10-21: antes só dava pra
  // escolher na galeria.
  const ocupadoRef = useRef(false);
  useEffect(() => {
    function colar(e: ClipboardEvent) {
      if (ocupadoRef.current) return;
      const imagens = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith("image/"));
      if (imagens.length === 0) return;
      e.preventDefault();
      adicionar(imagens);
    }
    window.addEventListener("paste", colar);
    return () => window.removeEventListener("paste", colar);
  }, [adicionar]);

  /** Botão "Colar" (celular não tem Ctrl+V): lê as imagens da área de transferência. */
  async function colarDaAreaDeTransferencia() {
    setErro(null);
    try {
      const itens = await navigator.clipboard.read();
      const imagens: File[] = [];
      for (const item of itens) {
        const tipo = item.types.find((t) => t.startsWith("image/"));
        if (tipo) {
          const blob = await item.getType(tipo);
          imagens.push(new File([blob], `colada-${Date.now()}-${imagens.length + 1}.${tipo.split("/")[1] || "png"}`, { type: tipo }));
        }
      }
      if (imagens.length === 0) setErro("Não tem imagem copiada agora — copie a foto (segure em cima dela → Copiar) e toque em Colar de novo.");
      else adicionar(imagens);
    } catch {
      setErro("Este navegador não deixou ler a área de transferência — no computador, use Ctrl+V nesta tela.");
    }
  }

  async function criar() {
    setErro(null);
    if (fotos.length === 0) return setErro("Escolha as fotos ou os vídeos da obra.");
    setProgresso("Criando o post...");
    const r = await criarPostagemAction({ conteudo, produto, cliente, cidade, negocioId, preco, argumentos, contexto, local, fotosPorSlide });
    if (!r.ok) {
      setProgresso(null);
      return setErro(r.error);
    }
    for (let i = 0; i < fotos.length; i++) {
      if (ehArquivoDeVideo(fotos[i])) {
        setProgresso(`Enviando vídeo (${i + 1} de ${fotos.length})...`);
        const problema = await enviarVideo(r.id, fotos[i], i, (pct) => setProgresso(pct < 100 ? `Enviando vídeo (${i + 1} de ${fotos.length}): ${pct}%` : `Lendo o vídeo (${i + 1} de ${fotos.length})...`));
        if (problema) {
          setProgresso(null);
          return setErro(`Item ${i + 1}: ${problema}.`);
        }
        continue;
      }
      setProgresso(`Enviando foto ${i + 1} de ${fotos.length}...`);
      const reduzida = await reduzir(fotos[i]);
      if (reduzida.size > LIMITE_ENVIO) {
        setProgresso(null);
        return setErro(`A foto ${i + 1} é grande demais e o navegador não conseguiu reduzir. Tire um print dela ou mande em JPG.`);
      }
      const fd = new FormData();
      fd.append("foto", reduzida, `foto-${i + 1}.jpg`);
      fd.append("ordem", String(i));
      const envio = await enviarFotoAction(r.id, fd);
      if (!envio.ok) {
        setProgresso(null);
        return setErro(`Foto ${i + 1}: ${envio.error}`);
      }
    }
    setProgresso("Montando as artes e escrevendo a legenda...");
    const fim = await concluirPostagemAction(r.id);
    if (!fim.ok) {
      setProgresso(null);
      return setErro(fim.error);
    }
    router.push(`/marketing/${r.id}`);
  }

  const ocupado = progresso !== null;
  useEffect(() => {
    ocupadoRef.current = ocupado;
  }, [ocupado]);
  const [arrastando, setArrastando] = useState(false);

  return (
    <div className="mx-auto w-full max-w-2xl space-y-5 p-4 sm:p-6">
      <div className="space-y-2">
        <Label>Tipo de post</Label>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {CONTEUDOS.map((c) => (
            <Button key={c} type="button" variant={conteudo === c ? "default" : "outline"} className="h-auto whitespace-normal py-2" onClick={() => setConteudo(c)} disabled={ocupado}>
              {ROTULO_CONTEUDO[c]}
            </Button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">Sai: {SAIDA[conteudo]}.</p>
      </div>

      {conteudo !== "BENEFICIOS" && conteudo !== "INSTALACAO" && (
        <div className="space-y-1.5">
          <Label htmlFor="produto">O que é (vai no título)</Label>
          <Input id="produto" value={produto} onChange={(e) => setProduto(e.target.value)} placeholder="Playground, Gangorra, Casinha..." disabled={ocupado} />
        </div>
      )}

      {conteudo === "ENTREGA" && (
        <div className="space-y-1.5">
          <Label>Fotos em cada slide do carrossel</Label>
          <div className="grid grid-cols-2 gap-2">
            {([2, 1] as const).map((n) => (
              <Button key={n} type="button" variant={fotosPorSlide === n ? "default" : "outline"} onClick={() => setFotosPorSlide(n)} disabled={ocupado}>
                {n === 2 ? "2 fotos (empilhadas)" : "1 foto (slide inteiro)"}
              </Button>
            ))}
          </div>
        </div>
      )}

      {conteudo === "PRODUTO" && (
        <div className="space-y-1.5">
          <Label htmlFor="preco">Preço (vai no selo laranja)</Label>
          <Input id="preco" value={preco} onChange={(e) => setPreco(e.target.value)} placeholder="R$ 18.893,04" disabled={ocupado} />
        </div>
      )}

      {conteudo === "BENEFICIOS" && (
        <div className="space-y-1.5">
          <Label htmlFor="argumentos">Argumentos — um por linha, cada um vira um slide</Label>
          <Textarea id="argumentos" value={argumentos} onChange={(e) => setArgumentos(e.target.value)} rows={4} placeholder={"Fabricação própria\nGarantia de 5 anos\nInstalação em todo o RS"} disabled={ocupado} />
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="negocio">Negócio (opcional)</Label>
          <select
            id="negocio"
            value={negocioId}
            onChange={(e) => escolherNegocio(e.target.value)}
            disabled={ocupado}
            className="h-9 w-full rounded-md border bg-background px-2 text-sm"
          >
            <option value="">Sem negócio</option>
            {negocios.map((n) => (
              <option key={n.id} value={n.id}>
                {n.titulo}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cliente">Cliente (opcional)</Label>
          <Input id="cliente" value={cliente} onChange={(e) => setCliente(e.target.value)} disabled={ocupado} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cidade">Cidade (opcional)</Label>
          <Input id="cidade" value={cidade} onChange={(e) => setCidade(e.target.value)} disabled={ocupado} />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="local">Local da obra (opcional — vira um selo com pino)</Label>
          <Input id="local" value={local} onChange={(e) => setLocal(e.target.value)} placeholder="Ex.: Bob's Vacaria" disabled={ocupado} />
        </div>
        <p className="text-xs text-muted-foreground sm:col-span-2">Cliente, cidade e local só aparecem se você preencher — a IA não inventa.</p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="contexto">Observações pra legenda (opcional)</Label>
        <Textarea id="contexto" value={contexto} onChange={(e) => setContexto(e.target.value)} rows={2} placeholder="Ex.: torre com escorregador e tubo, balanço duplo" disabled={ocupado} />
      </div>

      <div
        className={`space-y-2 rounded-lg ${arrastando ? "outline-2 outline-offset-4 outline-dashed outline-primary" : ""}`}
        onDragOver={(e) => {
          if (ocupado || !e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setArrastando(true);
        }}
        onDragLeave={() => setArrastando(false)}
        onDrop={(e) => {
          e.preventDefault();
          setArrastando(false);
          if (!ocupado) adicionar(e.dataTransfer.files);
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <Label>Fotos e vídeos ({fotos.length})</Label>
          {fotos.length < MAX_FOTOS && !ocupado && (
            <Button type="button" variant="outline" size="sm" onClick={colarDaAreaDeTransferencia}>
              <ClipboardPaste className="size-4" />
              Colar
            </Button>
          )}
        </div>
        <input ref={entrada} type="file" accept="image/*,video/*" multiple className="hidden" onChange={(e) => adicionar(e.target.files)} />
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {previas.map((url, i) => (
            <div key={url} className="relative aspect-square overflow-hidden rounded-lg border bg-muted">
              {ehArquivoDeVideo(fotos[i]) ? (
                <video src={url} muted playsInline preload="metadata" className="size-full object-cover" />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={url} alt={`Foto ${i + 1}`} className="size-full object-cover" />
              )}
              <span className="absolute top-1 left-1 flex items-center gap-1 rounded bg-black/60 px-1.5 text-xs text-white">
                {ehArquivoDeVideo(fotos[i]) && <Clapperboard className="size-3" />}
                {i + 1}
              </span>
              {!ocupado && (
                <button
                  type="button"
                  aria-label="Tirar foto"
                  className="absolute top-1 right-1 rounded-full bg-black/60 p-0.5 text-white"
                  onClick={() => setFotos(fotos.filter((_, j) => j !== i))}
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
          ))}
          {fotos.length < MAX_FOTOS && !ocupado && (
            <button
              type="button"
              onClick={() => entrada.current?.click()}
              className="flex aspect-square flex-col items-center justify-center gap-1 rounded-lg border border-dashed text-xs text-muted-foreground hover:bg-muted"
            >
              <ImagePlus className="size-5" />
              Adicionar
            </button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          Escolha da galeria, cole (Ctrl+V ou o botão Colar) ou arraste as fotos e os vídeos pra cá. A primeira foto em pé vira a capa; as deitadas vão de 2 em 2
          nos slides. Vídeo (até 300 MB) vai sozinho no slide, com a marca por cima, e o primeiro vídeo é o story; entra até {DURACAO_MAXIMA_S} s de cada um
          (o trecho você escolhe depois, na tela do post).
        </p>
      </div>

      {erro && <p className="text-sm text-destructive">{erro}</p>}

      <Button type="button" className="w-full" size="lg" onClick={criar} disabled={ocupado}>
        {ocupado ? (
          <>
            <Loader2 className="size-4 animate-spin" />
            {progresso}
          </>
        ) : (
          "Criar as artes"
        )}
      </Button>
    </div>
  );
}
