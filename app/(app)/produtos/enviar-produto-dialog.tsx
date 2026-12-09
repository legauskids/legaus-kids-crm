"use client";

import { useState, useTransition } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { CampoDestinatario, useDestinatario } from "@/components/shared/destinatario-whatsapp";
import {
  Check,
  FileText,
  Image as ImageIcon,
  MessageCircle,
} from "lucide-react";
import {
  enviarProdutosPdfWhatsAppAction,
  enviarProdutoWhatsAppAction,
} from "@/app/(app)/produtos/actions";
import {
  LIMITE_PRODUTOS_PDF,
  caminhoArquivoProduto,
  caminhoArquivoProdutos,
  textoEnvioProduto,
  textoEnvioProdutos,
  type FormatoEnvioProduto,
} from "@/lib/utils/produto-envio";
import type { ProdutoVM } from "@/app/(app)/produtos/produtos-shell";
import { tituloCatalogo } from "@/lib/utils/catalogo-linha";

/**
 * Mandar produtos do catálogo pelo WhatsApp (pedidos do Marcos de
 * 2026-10-14 e 15): um produto em card (imagem) ou PDF (ficha); vários
 * produtos selecionados num PDF só, um por página. catalogo = a linha,
 * quando é o catálogo dela (2026-12-09): dá nome ao PDF e à mensagem.
 */
export function EnviarProdutoDialog({
  produtos,
  catalogo,
  onOpenChange,
}: {
  produtos: ProdutoVM[];
  catalogo?: string | null;
  onOpenChange: (open: boolean) => void;
}) {
  const [formato, setFormato] = useState<FormatoEnvioProduto>("CARD");
  const [mostrarPreco, setMostrarPreco] = useState(true);
  const destinatario = useDestinatario();
  const [mensagem, setMensagem] = useState("");
  const [pending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);

  if (produtos.length === 0) return null;

  const varios = produtos.length > 1 || Boolean(catalogo);
  const produto = produtos[0];
  const formatoFinal: FormatoEnvioProduto = varios ? "PDF" : formato;
  const ocultarValor = !mostrarPreco;
  const escolha = destinatario.escolha;
  const acimaDoLimite = produtos.length > LIMITE_PRODUTOS_PDF;
  const podeEnviar = Boolean(escolha) && !pending && !acimaDoLimite;
  const arquivo = varios
    ? caminhoArquivoProdutos(
        produtos.map((p) => p.id),
        ocultarValor,
        catalogo,
      )
    : caminhoArquivoProduto(produto.id, formatoFinal, ocultarValor);
  const textoPadrao = varios
    ? textoEnvioProdutos(produtos, null, catalogo)
    : textoEnvioProduto(produto, formatoFinal);

  function enviar() {
    if (!escolha) return;
    setErro(null);
    setSucesso(null);
    startTransition(async () => {
      const comum = {
        telefone: escolha.telefone,
        ocultarValor,
        mensagem: mensagem.trim() || undefined,
        nomeContato: escolha.nome,
      };
      const r = await (varios
        ? enviarProdutosPdfWhatsAppAction({
            ...comum,
            produtoIds: produtos.map((p) => p.id),
            catalogo: catalogo ?? undefined,
          })
        : enviarProdutoWhatsAppAction({
            ...comum,
            produtoId: produto.id,
            formato: formatoFinal,
          })
      ).catch(() => ({ error: "Não foi possível enviar agora — confira a internet e tente de novo." }));
      if ("error" in r) setErro(r.error);
      else setSucesso(`Entrou na fila do WhatsApp para ${r.para}.`);
    });
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <MessageCircle className="size-4" />
            Enviar pelo WhatsApp
          </DialogTitle>
        </DialogHeader>

        {varios ? (
          <div className="-mt-2 space-y-1">
            <p className="text-sm text-muted-foreground">
              {catalogo ? `${tituloCatalogo(catalogo)}: ` : ""}
              {produtos.length} {produtos.length === 1 ? "produto" : "produtos"} num PDF só, um por página, nesta ordem:
            </p>
            <ol className="max-h-28 list-decimal overflow-y-auto rounded-md border bg-muted/30 py-1.5 pl-8 pr-2 text-sm">
              {produtos.map((p) => (
                <li key={p.id} className="truncate">
                  {p.nome}
                </li>
              ))}
            </ol>
            {acimaDoLimite && (
              <p className="text-sm text-destructive">
                No máximo {LIMITE_PRODUTOS_PDF} produtos por PDF — tire alguns
                da seleção.
              </p>
            )}
          </div>
        ) : (
          <p className="-mt-2 text-sm text-muted-foreground">{produto.nome}</p>
        )}

        <div className="space-y-2">
          {!varios && (
            <>
              <Label>Formato</Label>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    {
                      valor: "CARD",
                      rotulo: "Card (imagem)",
                      Icone: ImageIcon,
                    },
                    { valor: "PDF", rotulo: "PDF (ficha)", Icone: FileText },
                  ] as const
                ).map(({ valor, rotulo, Icone }) => (
                  <Button
                    key={valor}
                    type="button"
                    variant={formato === valor ? "default" : "outline"}
                    onClick={() => setFormato(valor)}
                  >
                    <Icone className="size-4" />
                    {rotulo}
                  </Button>
                ))}
              </div>
            </>
          )}
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={mostrarPreco}
              onCheckedChange={(v) => setMostrarPreco(v === true)}
            />
            Mostrar {varios ? "os preços" : "o preço"}
          </label>
        </div>

        <div className="rounded-md border bg-muted/30 p-2">
          {formatoFinal === "CARD" ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={arquivo}
              src={arquivo}
              alt={`Card de ${produto.nome}`}
              className="mx-auto max-h-64 rounded"
            />
          ) : (
            <a
              href={arquivo}
              target="_blank"
              rel="noreferrer"
              className="flex items-center justify-center gap-2 py-6 text-sm text-primary hover:underline"
            >
              <FileText className="size-5" />
              Ver o PDF que vai ser enviado
            </a>
          )}
        </div>

        <div className="space-y-2">
          <Label htmlFor="destino-produto">Para</Label>
          <CampoDestinatario id="destino-produto" estado={destinatario} />
        </div>

        <div className="space-y-2">
          <Label htmlFor="mensagem-produto">Mensagem (opcional)</Label>
          <Textarea
            id="mensagem-produto"
            value={mensagem}
            onChange={(e) => setMensagem(e.target.value)}
            placeholder={textoPadrao}
            rows={2}
          />
        </div>

        {erro && <p className="text-sm text-destructive">{erro}</p>}
        {sucesso && (
          <p className="flex items-center gap-1.5 text-sm text-success">
            <Check className="size-4" />
            {sucesso}
          </p>
        )}

        <DialogFooter>
          <Button type="button" onClick={enviar} disabled={!podeEnviar}>
            {pending
              ? "Enviando..."
              : varios
                ? `Enviar PDF com ${produtos.length} produtos`
                : `Enviar ${formatoFinal === "PDF" ? "PDF" : "card"}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
