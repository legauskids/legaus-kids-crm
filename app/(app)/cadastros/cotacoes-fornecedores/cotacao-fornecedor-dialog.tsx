"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { diaBrasilia } from "@/lib/utils/brasilia";
import { centavosParaTexto, textoParaCentavos } from "@/lib/utils/despesas";
import type { CotacaoManual } from "@/lib/utils/cotacao-fornecedor";
import type { CotacaoFornecedorVM } from "@/lib/server/cotacoes-fornecedores";
import { salvarCotacaoFornecedorAction } from "@/app/(app)/cadastros/cotacoes-fornecedores/actions";

// Cadastrar preços de fornecedor na mão (pedido de 2026-12-01: a base de
// preços que o agente usa pra montar as cotações) ou editar uma cotação já
// salva — inclusive as lidas de foto/PDF, pra corrigir item a item.

type Linha = {
  chave: number;
  descricao: string;
  unidade: string;
  quantidade: string;
  preco: string;
  /** Total que veio do documento: vale enquanto a quantidade e o preço não mudarem. */
  totalCentavos: number | null;
  observacao: string | null;
};

let proximaChave = 0;
const linhaVazia = (): Linha => ({ chave: proximaChave++, descricao: "", unidade: "", quantidade: "", preco: "", totalCentavos: null, observacao: null });

function numeroTexto(n: number | null): string {
  return n === null ? "" : n.toLocaleString("pt-BR", { maximumFractionDigits: 3, useGrouping: false });
}

function lerNumero(texto: string): number | null {
  const t = texto.trim().replace(/\./g, "").replace(",", ".");
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}

function lerReais(texto: string): number | null {
  return texto.trim() ? textoParaCentavos(texto) : null;
}

export function CotacaoFornecedorDialog({
  open,
  onOpenChange,
  cotacao,
  fornecedores,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Sem cotação = cadastro novo. */
  cotacao?: CotacaoFornecedorVM | null;
  fornecedores: string[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [fornecedor, setFornecedor] = useState(cotacao?.fornecedorNome ?? "");
  const [titulo, setTitulo] = useState(cotacao?.titulo ?? "");
  const [data, setData] = useState(cotacao?.data ?? diaBrasilia(new Date()));
  const [validade, setValidade] = useState(cotacao?.validade ?? "");
  const [frete, setFrete] = useState(cotacao?.frete ?? "");
  const [prazoEntrega, setPrazoEntrega] = useState(cotacao?.prazoEntrega ?? "");
  const [pagamento, setPagamento] = useState(cotacao?.pagamento ?? "");
  const [impostos, setImpostos] = useState(cotacao?.impostos ?? "");
  const [observacoes, setObservacoes] = useState(cotacao?.observacoes ?? "");
  const [total, setTotal] = useState(cotacao?.totalCentavos != null ? centavosParaTexto(cotacao.totalCentavos) : "");
  const [linhas, setLinhas] = useState<Linha[]>(() =>
    cotacao?.itens.length
      ? cotacao.itens.map((i) => ({
          chave: proximaChave++,
          descricao: i.descricao,
          unidade: i.unidade ?? "",
          quantidade: numeroTexto(i.quantidade),
          preco: i.precoUnitarioCentavos !== null ? centavosParaTexto(i.precoUnitarioCentavos) : "",
          totalCentavos: i.totalCentavos,
          observacao: i.observacao,
        }))
      : [linhaVazia(), linhaVazia(), linhaVazia()],
  );

  function mudar(chave: number, campo: "descricao" | "unidade" | "quantidade" | "preco", valor: string) {
    setLinhas((atuais) =>
      atuais.map((l) => (l.chave !== chave ? l : { ...l, [campo]: valor, ...(campo === "quantidade" || campo === "preco" ? { totalCentavos: null } : {}) })),
    );
  }

  function salvar() {
    setErro(null);
    const itens: CotacaoManual["itens"] = [];
    for (const [n, l] of linhas.entries()) {
      const quantidade = lerNumero(l.quantidade);
      const preco = lerReais(l.preco);
      if (Number.isNaN(quantidade)) return setErro(`Item ${n + 1}: quantidade inválida.`);
      if (Number.isNaN(preco)) return setErro(`Item ${n + 1}: preço inválido (use 89,90).`);
      itens.push({ descricao: l.descricao, unidade: l.unidade || null, quantidade, precoUnitarioCentavos: preco, totalCentavos: l.totalCentavos, observacao: l.observacao });
    }
    const totalCentavos = lerReais(total);
    if (Number.isNaN(totalCentavos)) return setErro("Total inválido (use 1.234,56).");
    startTransition(async () => {
      const r = await salvarCotacaoFornecedorAction(cotacao?.id ?? null, {
        titulo: titulo || null,
        fornecedorNome: fornecedor,
        data,
        validade: validade || null,
        frete: frete || null,
        prazoEntrega: prazoEntrega || null,
        pagamento: pagamento || null,
        impostos: impostos || null,
        observacoes: observacoes || null,
        totalCentavos,
        itens,
      }).catch(() => ({ error: "Não foi possível salvar agora — confira a internet e tente de novo.", numero: undefined }));
      if (r.error) return setErro(r.error);
      toast.success(cotacao ? `Cotação nº ${r.numero} atualizada.` : `Cotação nº ${r.numero} salva na base de preços.`);
      onOpenChange(false);
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] grid-cols-1 overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{cotacao ? `Editar cotação de fornecedor nº ${cotacao.numero}` : "Cadastrar preços de fornecedor"}</DialogTitle>
          <DialogDescription>Os produtos e preços daqui formam a base que o agente usa pra montar as cotações.</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 gap-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="grid min-w-0 gap-1 text-xs font-medium text-muted-foreground">
              Fornecedor
              <Input value={fornecedor} onChange={(e) => setFornecedor(e.target.value)} list="fornecedores-cadastrados" placeholder="Ex.: Borrachas Sul" autoFocus={!cotacao} />
              <datalist id="fornecedores-cadastrados">
                {fornecedores.map((f) => (
                  <option key={f} value={f} />
                ))}
              </datalist>
            </label>
            <label className="grid min-w-0 gap-1 text-xs font-medium text-muted-foreground">
              Nome da cotação (opcional)
              <Input value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder="Automático: fornecedor · produto · mês" />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="grid min-w-0 gap-1 text-xs font-medium text-muted-foreground">
              Data da cotação
              <Input type="date" value={data} onChange={(e) => setData(e.target.value)} />
            </label>
            <label className="grid min-w-0 gap-1 text-xs font-medium text-muted-foreground">
              Válida até (opcional)
              <Input type="date" value={validade} onChange={(e) => setValidade(e.target.value)} />
            </label>
          </div>

          <div className="grid gap-1.5">
            <div className="hidden grid-cols-[minmax(0,1fr)_4.5rem_4.5rem_6.5rem_2rem] gap-1.5 text-xs font-medium text-muted-foreground sm:grid">
              <span>Produto (com medida)</span>
              <span>Unid.</span>
              <span>Qtd.</span>
              <span>Preço unit. (R$)</span>
              <span />
            </div>
            {linhas.map((l, n) => (
              <div key={l.chave} className="grid grid-cols-6 gap-1.5 rounded-md border p-1.5 sm:grid-cols-[minmax(0,1fr)_4.5rem_4.5rem_6.5rem_2rem] sm:border-0 sm:p-0">
                <Input
                  className="order-1 col-span-5 min-w-0 sm:col-span-1"
                  value={l.descricao}
                  onChange={(e) => mudar(l.chave, "descricao", e.target.value)}
                  placeholder={n === 0 ? "Ex.: Piso emborrachado 15mm 50x50 preto" : "Produto"}
                  aria-label={`Produto do item ${n + 1}`}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="order-2 col-span-1 justify-self-end sm:order-5"
                  onClick={() => setLinhas((atuais) => (atuais.length > 1 ? atuais.filter((x) => x.chave !== l.chave) : [linhaVazia()]))}
                  aria-label={`Tirar o item ${n + 1}`}
                >
                  <X className="size-4" />
                </Button>
                <Input
                  className="order-3 col-span-2 min-w-0 sm:order-2 sm:col-span-1"
                  value={l.unidade}
                  onChange={(e) => mudar(l.chave, "unidade", e.target.value)}
                  placeholder="m², un"
                  aria-label={`Unidade do item ${n + 1}`}
                />
                <Input
                  className="order-4 col-span-2 min-w-0 sm:order-3 sm:col-span-1"
                  value={l.quantidade}
                  onChange={(e) => mudar(l.chave, "quantidade", e.target.value)}
                  inputMode="decimal"
                  placeholder="Qtd."
                  aria-label={`Quantidade do item ${n + 1}`}
                />
                <Input
                  className="order-5 col-span-2 min-w-0 sm:order-4 sm:col-span-1"
                  value={l.preco}
                  onChange={(e) => mudar(l.chave, "preco", e.target.value)}
                  inputMode="decimal"
                  placeholder="0,00"
                  aria-label={`Preço unitário do item ${n + 1}`}
                />
                {l.totalCentavos !== null && !l.preco.trim() && (
                  <p className="order-6 col-span-6 text-xs text-muted-foreground sm:col-span-5">Total do documento: R$ {centavosParaTexto(l.totalCentavos)}</p>
                )}
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => setLinhas((atuais) => [...atuais, linhaVazia()])}>
              <Plus className="size-4" />
              Mais um produto
            </Button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="grid min-w-0 gap-1 text-xs font-medium text-muted-foreground">
              Frete
              <Input value={frete} onChange={(e) => setFrete(e.target.value)} placeholder="CIF, FOB…" />
            </label>
            <label className="grid min-w-0 gap-1 text-xs font-medium text-muted-foreground">
              Prazo de entrega
              <Input value={prazoEntrega} onChange={(e) => setPrazoEntrega(e.target.value)} placeholder="15 dias" />
            </label>
            <label className="grid min-w-0 gap-1 text-xs font-medium text-muted-foreground">
              Pagamento
              <Input value={pagamento} onChange={(e) => setPagamento(e.target.value)} placeholder="28 dias" />
            </label>
            <label className="grid min-w-0 gap-1 text-xs font-medium text-muted-foreground">
              Impostos
              <Input value={impostos} onChange={(e) => setImpostos(e.target.value)} placeholder="IPI incluso" />
            </label>
            <label className="grid min-w-0 gap-1 text-xs font-medium text-muted-foreground">
              Total da cotação (opcional)
              <Input value={total} onChange={(e) => setTotal(e.target.value)} inputMode="decimal" placeholder="0,00" />
            </label>
          </div>
          <label className="grid gap-1 text-xs font-medium text-muted-foreground">
            Observações
            <Textarea value={observacoes} onChange={(e) => setObservacoes(e.target.value)} rows={2} />
          </label>
          {erro && <p className="text-sm text-destructive">{erro}</p>}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancelar
          </Button>
          <Button onClick={salvar} disabled={pending}>
            {pending && <Loader2 className="size-4 animate-spin" />}
            Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
