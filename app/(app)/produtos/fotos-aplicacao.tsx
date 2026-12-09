"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ImagePlus, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { reduzirImagem } from "@/lib/utils/reduzir-imagem";
import { MAX_FOTOS_APLICACAO, caminhoFotoAplicacao } from "@/lib/utils/produto-aplicacao";
import { adicionarFotoAplicacaoAction, removerFotoAplicacaoAction } from "@/app/(app)/produtos/actions";

/**
 * Fotos de aplicação do produto (o piso instalado, o espaço pronto), até 3 —
 * pedido do Marcos de 2026-12-09. Vão no catálogo e na ficha em PDF, abaixo
 * da foto principal. Cada foto sobe sozinha, já reduzida no aparelho.
 */
export function FotosAplicacao({ produtoId, iniciais }: { produtoId: string; iniciais: string[] }) {
  const router = useRouter();
  const [fotos, setFotos] = useState(iniciais);
  const [confirmando, setConfirmando] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);
  const livres = MAX_FOTOS_APLICACAO - fotos.length;

  function adicionar(arquivos: File[]) {
    setErro(null);
    const imagens = arquivos.filter((a) => a.type.startsWith("image/"));
    if (imagens.length === 0) return;
    if (imagens.length > livres) {
      setErro(`Cabem mais ${livres} — o máximo é ${MAX_FOTOS_APLICACAO} fotos de aplicação.`);
      return;
    }
    startTransition(async () => {
      for (const arquivo of imagens) {
        const form = new FormData();
        form.append("foto", await reduzirImagem(arquivo, 2000), "aplicacao.jpg");
        const r = await adicionarFotoAplicacaoAction(produtoId, form).catch(() => ({
          error: "Não consegui enviar a foto — confira a internet e tente de novo.",
        }));
        if ("error" in r) {
          setErro(r.error);
          break;
        }
        setFotos((atual) => [...atual, r.id]);
      }
      router.refresh();
    });
  }

  function remover(id: string) {
    setErro(null);
    setConfirmando(null);
    startTransition(async () => {
      await removerFotoAplicacaoAction(id);
      setFotos((atual) => atual.filter((f) => f !== id));
      router.refresh();
    });
  }

  return (
    <div className="space-y-2">
      <Label>Fotos de aplicação</Label>
      <p className="text-[11px] text-muted-foreground">
        O produto instalado, o espaço pronto: até {MAX_FOTOS_APLICACAO} fotos, que entram no catálogo e na ficha em PDF.
      </p>
      <div className="grid grid-cols-3 gap-2">
        {fotos.map((id) => (
          <div key={id} className="relative aspect-[4/3] overflow-hidden rounded-md border bg-muted/30">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={caminhoFotoAplicacao(id)} alt="Foto de aplicação" className="size-full object-cover" />
            {confirmando === id ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-background/85 p-1">
                <Button type="button" size="sm" variant="destructive" className="h-6 px-2 text-[11px]" onClick={() => remover(id)}>
                  Remover
                </Button>
                <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-[11px]" onClick={() => setConfirmando(null)}>
                  Cancelar
                </Button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmando(id)}
                disabled={pending}
                aria-label="Remover foto de aplicação"
                className="absolute right-1 top-1 rounded-full bg-background/90 p-0.5 shadow-sm hover:bg-background"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>
        ))}
        {livres > 0 && (
          <button
            type="button"
            disabled={pending}
            onClick={() => inputRef.current?.click()}
            className={cn(
              "flex aspect-[4/3] flex-col items-center justify-center gap-1 rounded-md border border-dashed text-muted-foreground transition-colors hover:border-primary hover:text-primary",
              pending && "opacity-60",
            )}
          >
            {pending ? <Loader2 className="size-4 animate-spin" /> : <ImagePlus className="size-4" />}
            <span className="text-[11px] font-medium">{pending ? "Enviando..." : "Adicionar"}</span>
          </button>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          adicionar(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
      {erro && <p className="text-xs text-destructive">{erro}</p>}
    </div>
  );
}
