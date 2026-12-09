"use client";

import { useMemo, useState, useTransition } from "react";
import {
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
  arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Check, FileText, GripVertical, ImageOff, Send } from "lucide-react";
import { cn } from "@/lib/utils";
import { centavosParaReais } from "@/lib/utils/money";
import { ordenarCatalogo, tituloCatalogo } from "@/lib/utils/catalogo-linha";
import { LIMITE_PRODUTOS_PDF, caminhoArquivoProdutos } from "@/lib/utils/produto-envio";
import { salvarCatalogoLinhaAction } from "@/app/(app)/produtos/actions";
import type { ProdutoVM } from "@/app/(app)/produtos/produtos-shell";

type Item = { produto: ProdutoVM; noCatalogo: boolean };

const assinatura = (itens: Item[]) => itens.map((i) => `${i.produto.id}:${i.noCatalogo ? 1 : 0}`).join(",");

/**
 * Catálogo em PDF de uma linha (pedido do Marcos de 2026-12-09): marcar o que
 * entra, arrastar pra mudar a ordem e salvar. Enviar manda a lista como está
 * na tela, salva ou não.
 */
export function CatalogoLinhaDialog({
  categoria,
  produtos,
  onOpenChange,
  onEnviar,
}: {
  categoria: string;
  produtos: ProdutoVM[];
  onOpenChange: (open: boolean) => void;
  onEnviar: (produtos: ProdutoVM[]) => void;
}) {
  const [itens, setItens] = useState<Item[]>(() =>
    ordenarCatalogo(produtos.filter((p) => p.ativo)).map((produto) => ({ produto, noCatalogo: produto.noCatalogo })),
  );
  const [salvo, setSalvo] = useState(() => assinatura(itens));
  const [pending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const escolhidos = useMemo(() => itens.filter((i) => i.noCatalogo).map((i) => i.produto), [itens]);
  const mudou = assinatura(itens) !== salvo;
  const acimaDoLimite = escolhidos.length > LIMITE_PRODUTOS_PDF;

  function mudar(novos: Item[]) {
    setItens(novos);
    setAviso(null);
  }

  function alternar(id: string) {
    mudar(itens.map((i) => (i.produto.id === id ? { ...i, noCatalogo: !i.noCatalogo } : i)));
  }

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const de = itens.findIndex((i) => i.produto.id === active.id);
    const para = itens.findIndex((i) => i.produto.id === over.id);
    mudar(arrayMove(itens, de, para));
  }

  function salvar() {
    setErro(null);
    startTransition(async () => {
      const r = await salvarCatalogoLinhaAction(
        categoria,
        itens.map((i) => ({ id: i.produto.id, noCatalogo: i.noCatalogo })),
      ).catch(() => ({ error: "Não foi possível salvar agora — confira a internet e tente de novo." }));
      if ("error" in r) setErro(r.error);
      else {
        setSalvo(assinatura(itens));
        setAviso("Catálogo salvo.");
      }
    });
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileText className="size-4" />
            {tituloCatalogo(categoria)}
          </DialogTitle>
          <DialogDescription>
            Marque o que entra no PDF e arraste pela alça pra mudar a ordem.
            Produto novo da linha entra sozinho, no fim. As fotos de aplicação
            ficam em Editar produto.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="font-medium">
            {escolhidos.length} de {itens.length} no catálogo
          </span>
          <div className="flex gap-1">
            <Button type="button" size="sm" variant="ghost" onClick={() => mudar(itens.map((i) => ({ ...i, noCatalogo: true })))}>
              Marcar todos
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => mudar(itens.map((i) => ({ ...i, noCatalogo: false })))}>
              Desmarcar todos
            </Button>
          </div>
        </div>

        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
          {itens.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Nenhum produto ativo nesta linha.</p>
          ) : (
            <DndContext id={`catalogo-${categoria}`} sensors={sensors} onDragEnd={handleDragEnd}>
              <SortableContext items={itens.map((i) => i.produto.id)} strategy={verticalListSortingStrategy}>
                <ul className="space-y-1.5">
                  {itens.map((item) => (
                    <LinhaDoCatalogo
                      key={item.produto.id}
                      item={item}
                      posicao={item.noCatalogo ? escolhidos.indexOf(item.produto) + 1 : null}
                      onAlternar={() => alternar(item.produto.id)}
                    />
                  ))}
                </ul>
              </SortableContext>
            </DndContext>
          )}
        </div>

        {acimaDoLimite && (
          <p className="text-sm text-destructive">
            No máximo {LIMITE_PRODUTOS_PDF} produtos por PDF — desmarque alguns.
          </p>
        )}
        {mudou && (
          <p className="text-xs text-muted-foreground">
            A lista mudou. Salvar guarda pra próxima vez (inclusive pro agente); Enviar manda como está na tela.
          </p>
        )}
        {erro && <p className="text-sm text-destructive">{erro}</p>}
        {aviso && (
          <p className="flex items-center gap-1.5 text-sm text-success">
            <Check className="size-4" />
            {aviso}
          </p>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="outline" asChild>
            <a
              href={caminhoArquivoProdutos(escolhidos.map((p) => p.id), false, categoria)}
              target="_blank"
              rel="noreferrer"
              aria-disabled={escolhidos.length === 0 || acimaDoLimite}
              className={cn((escolhidos.length === 0 || acimaDoLimite) && "pointer-events-none opacity-50")}
            >
              <FileText className="size-4" />
              Ver PDF
            </a>
          </Button>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" onClick={salvar} disabled={!mudou || pending}>
              {pending ? "Salvando..." : "Salvar"}
            </Button>
            <Button
              type="button"
              onClick={() => onEnviar(escolhidos)}
              disabled={escolhidos.length === 0 || acimaDoLimite}
            >
              <Send className="size-4" />
              Enviar pelo WhatsApp
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function LinhaDoCatalogo({
  item,
  posicao,
  onAlternar,
}: {
  item: Item;
  posicao: number | null;
  onAlternar: () => void;
}) {
  const { produto, noCatalogo } = item;
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: produto.id });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <li
      ref={setNodeRef}
      style={style}
      className={cn(
        "flex items-center gap-2 rounded-md border bg-background p-1.5 pr-3",
        !noCatalogo && "bg-muted/40",
      )}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={`Arrastar ${produto.nome}`}
        className="cursor-grab touch-none p-1 text-muted-foreground active:cursor-grabbing"
      >
        <GripVertical className="size-4" />
      </button>
      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
        <Checkbox checked={noCatalogo} onCheckedChange={onAlternar} aria-label={`${produto.nome} no catálogo`} />
        <span className="w-5 shrink-0 text-right text-xs font-semibold tabular-nums text-muted-foreground">
          {posicao ?? ""}
        </span>
        <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded bg-muted/50">
          {produto.imagemUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={produto.imagemUrl} alt="" className={cn("size-full object-contain", !noCatalogo && "opacity-50")} loading="lazy" />
          ) : (
            <ImageOff className="size-4 text-muted-foreground/50" />
          )}
        </span>
        <span className={cn("min-w-0 flex-1", !noCatalogo && "text-muted-foreground line-through decoration-muted-foreground/50")}>
          <span className="line-clamp-2 text-sm leading-snug">{produto.nome}</span>
          <span className="mt-0.5 flex flex-wrap gap-1">
            {produto.valorCentavos == null && (
              <Badge variant="outline" className="h-4 px-1 text-[10px] font-normal text-warning">
                Sem preço
              </Badge>
            )}
            {!produto.imagemUrl && (
              <Badge variant="outline" className="h-4 px-1 text-[10px] font-normal text-warning">
                Sem foto
              </Badge>
            )}
            {produto.fotosAplicacao.length > 0 && (
              <Badge variant="outline" className="h-4 px-1 text-[10px] font-normal">
                {produto.fotosAplicacao.length} de aplicação
              </Badge>
            )}
          </span>
        </span>
        <span className="hidden shrink-0 text-xs font-semibold text-success sm:block">
          {produto.valorCentavos != null ? centavosParaReais(produto.valorCentavos) : ""}
        </span>
      </label>
    </li>
  );
}
