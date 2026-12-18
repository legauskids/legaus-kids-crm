"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, ChevronRight, ListPlus, Plus, Trash2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { centavosParaReais } from "@/lib/utils/money";
import {
  calcularCotacao,
  calcularItemPorItem,
  flangeParaAjustar,
  quantidadeDoServico,
  totalDoServico,
  valorDaMaoDeObra,
  type MaoDeObraItem,
  type ServicoMaoDeObra,
} from "@/lib/utils/cotacao-precificacao";
import {
  atualizarTituloCotacaoAction,
  atualizarCampoResumoCotacaoAction,
  atualizarMaoDeObraCotacaoAction,
  salvarServicosMaoDeObraAction,
  carregarServicosPadraoMaoDeObraAction,
  criarItemCotacaoAction,
  atualizarItemCotacaoAction,
  excluirItemCotacaoAction,
  excluirCotacaoAction,
} from "@/app/(app)/cadastros/cotacoes/actions";
import type { CampoResumoCotacao, CampoItemCotacao } from "@/lib/server/cotacoes";

const TIPO_LABEL: Record<string, string> = {
  PLAYGROUND: "Playground",
  KIDPLAY: "Kidplay",
  BRINQUEDOS: "Brinquedos",
  OUTROS: "Outros",
};

// Tipos que calculam por item (cada linha com seu próprio markup/frete/
// instalação/imposto) em vez de um resumo único pro projeto inteiro.
const TIPOS_POR_ITEM = new Set(["OUTROS"]);

const SECAO_PADRAO_POR_ITEM = "Itens";

export type ItemVM = {
  id: string;
  secao: string;
  nome: string;
  quantidade: number;
  custoUnitarioCentavos: number;
  ordem: number;
  antecipacaoIcmsPercentual: number;
  freteCentavos: number;
  instalacaoCentavos: number;
  markup: number;
  impostoPercentual: number;
};

export type CotacaoDetalheVM = {
  id: string;
  numero: number;
  tipo: string;
  titulo: string;
  itens: ItemVM[];
  maoDeObra: MaoDeObraItem[];
  /** Mãos de obra com lista padrão de serviços (botão "Usar a lista padrão"). */
  maosDeObraComListaPadrao: string[];
  markup: number;
  adicionalCentavos: number;
  instalacaoPercentual: number;
  /** Playground novo: instalação = torres × este valor (nulo = o % de antes). */
  instalacaoPorTorreCentavos: number | null;
  freteKm: number;
  fretePrecoPorKmCentavos: number;
  impostoCentavos: number;
  /** Imposto em % do total cobrado (nulo = o valor em reais digitado de antes). */
  impostoPercentual: number | null;
  /** Playground novo: o preço sai deste resultado líquido em % (nulo = markup, como antes). */
  resultadoPercentual: number | null;
  criadoPorNome: string;
  criadoEm: string;
};

function CelulaTexto({ valor, onSalvar, className }: { valor: string; onSalvar: (novo: string) => void; className?: string }) {
  const [texto, setTexto] = useState(valor);
  return (
    <input
      value={texto}
      onChange={(e) => setTexto(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
      onBlur={() => {
        if (texto.trim() === "") {
          setTexto(valor);
          return;
        }
        if (texto === valor) return;
        onSalvar(texto);
      }}
      className={cn(
        "h-7 w-full rounded border border-transparent bg-transparent px-1.5 text-xs outline-none transition-colors hover:border-input focus:border-ring focus:bg-background",
        className,
      )}
    />
  );
}

function CelulaNumero({
  valor,
  onSalvar,
  tipo = "numero",
  largura = "w-24",
}: {
  valor: number;
  onSalvar: (novo: number) => void;
  tipo?: "reais" | "numero";
  largura?: string;
}) {
  const paraTexto = (v: number) => (tipo === "reais" ? String(v / 100) : String(v));
  const [texto, setTexto] = useState(paraTexto(valor));

  return (
    <input
      type="number"
      step="0.01"
      value={texto}
      onChange={(e) => setTexto(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
      onBlur={() => {
        const bruto = texto.trim() === "" ? 0 : Number(texto);
        if (Number.isNaN(bruto)) {
          setTexto(paraTexto(valor));
          return;
        }
        const novo = tipo === "reais" ? Math.round(bruto * 100) : bruto;
        if (novo === valor) {
          setTexto(paraTexto(valor));
          return;
        }
        // Fora de transição: os totais (e a mão de obra que soma pelos itens)
        // mudam na hora; a gravação segue por trás. Dentro de startTransition a
        // tela esperava a resposta do servidor (1 a 2 s) pra mostrar a conta.
        onSalvar(novo);
      }}
      className={cn(
        largura,
        "h-7 rounded border border-transparent bg-transparent px-1.5 text-right text-xs tabular-nums outline-none transition-colors hover:border-input focus:border-ring focus:bg-background",
      )}
    />
  );
}

function LinhaResumo({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

function LinhaResumoCalculada({ label, valorCentavos, destaque }: { label: string; valorCentavos: number; destaque?: boolean }) {
  return (
    <div className={cn("flex items-center justify-between gap-3 py-1.5", destaque && "border-t pt-2")}>
      <span className={cn("text-xs", destaque ? "font-semibold text-foreground" : "text-muted-foreground")}>{label}</span>
      <span className={cn("text-xs tabular-nums", destaque ? "font-semibold" : "text-foreground")}>{centavosParaReais(valorCentavos)}</span>
    </div>
  );
}

/**
 * Uma mão de obra do resumo, com a lista de serviços escondida: clicando no
 * nome, abre. Cada serviço multiplica a quantidade do item ligado a ele (os
 * itens são só material). Sem lista, é o campo digitado de sempre; com lista,
 * o total é automático e o digitado vira "valor avulso", somado por cima.
 * A lista vem agrupada pela seção do item; de início, só os serviços dos
 * itens já lançados (com quantidade), com a opção de ver todos.
 */
function MaoDeObraComLista({
  m,
  itens,
  secoes,
  temListaPadrao,
  onSalvarAvulso,
  onSalvarServicos,
  onCarregarPadrao,
}: {
  m: MaoDeObraItem;
  itens: ItemVM[];
  secoes: [string, ItemVM[]][];
  temListaPadrao: boolean;
  onSalvarAvulso: (valorCentavos: number) => void;
  onSalvarServicos: (servicos: ServicoMaoDeObra[]) => void;
  onCarregarPadrao: () => Promise<void>;
}) {
  const [aberto, setAberto] = useState(false);
  const [verTodos, setVerTodos] = useState<boolean | null>(null);
  const [carregando, startCarregar] = useTransition();
  const servicos = m.servicos ?? [];
  const temLista = servicos.length > 0;

  const itemDoServico = (s: ServicoMaoDeObra) => (s.itemId ? itens.find((i) => i.id === s.itemId) : undefined);
  const lancados = servicos.filter((s) => (itemDoServico(s)?.quantidade ?? 0) > 0);
  const somando = servicos.filter((s) => totalDoServico(s, itens) > 0).length;
  // Sem escolha ainda: os dos itens lançados, se houver; senão, todos.
  const mostrarTodos = verTodos ?? lancados.length === 0;
  const visiveis = mostrarTodos ? servicos : lancados;

  // Agrupa pela seção do item ligado, na ordem da planilha; sem item, no fim.
  const ordemDoItem = new Map(secoes.flatMap(([, itensDaSecao]) => itensDaSecao).map((i, n) => [i.id, n]));
  const grupos: [string, ServicoMaoDeObra[]][] = [];
  for (const s of [...visiveis].sort((a, b) => (ordemDoItem.get(a.itemId ?? "") ?? 1e9) - (ordemDoItem.get(b.itemId ?? "") ?? 1e9))) {
    const secao = itemDoServico(s)?.secao ?? "Sem item ligado";
    const grupo = grupos.find(([nome]) => nome === secao);
    if (grupo) grupo[1].push(s);
    else grupos.push([secao, [s]]);
  }

  function mudar(id: string, mudanca: Partial<ServicoMaoDeObra>) {
    onSalvarServicos(servicos.map((s) => (s.id === id ? { ...s, ...mudanca } : s)));
  }

  return (
    <div className="py-1.5">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setAberto((v) => !v)}
          className="flex min-w-0 items-center gap-1 text-left text-xs text-muted-foreground hover:text-foreground"
          title={aberto ? "Fechar a lista de serviços" : "Abrir a lista de serviços"}
        >
          <ChevronRight className={cn("size-3.5 shrink-0 transition-transform", aberto && "rotate-90")} />
          <span className="truncate">{m.label}</span>
          {somando > 0 && <span className="rounded bg-muted px-1 text-[10px] tabular-nums">{somando}</span>}
        </button>
        {temLista ? (
          <span className="text-xs tabular-nums text-foreground">{centavosParaReais(valorDaMaoDeObra(m, itens))}</span>
        ) : (
          <CelulaNumero valor={m.valorCentavos} onSalvar={onSalvarAvulso} tipo="reais" largura="w-24" />
        )}
      </div>

      {aberto && (
        <div className="mt-1.5 space-y-1.5 rounded-md border bg-muted/30 p-2">
          {temLista && (
            <div className="flex gap-1 text-[11px]">
              <button
                type="button"
                onClick={() => setVerTodos(false)}
                className={cn("rounded px-1.5 py-0.5", !mostrarTodos ? "bg-background font-medium text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground")}
              >
                Dos itens lançados ({lancados.length})
              </button>
              <button
                type="button"
                onClick={() => setVerTodos(true)}
                className={cn("rounded px-1.5 py-0.5", mostrarTodos ? "bg-background font-medium text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground")}
              >
                Todos ({servicos.length})
              </button>
            </div>
          )}
          {servicos.length === 0 && (
            <p className="text-[11px] text-muted-foreground">
              Nenhum serviço ainda. Cada serviço soma o valor dele vezes a quantidade do item ligado.
            </p>
          )}
          {temLista && visiveis.length === 0 && (
            <p className="text-[11px] text-muted-foreground">Nenhum item com serviço lançado ainda — a mão de obra soma sozinha quando lançar.</p>
          )}
          {/* Altura limitada: a lista rola por dentro e o resto do resumo (totais, resultado) continua à vista. */}
          <div className="max-h-[55vh] space-y-1.5 overflow-y-auto pr-0.5">
            {grupos.map(([secao, doGrupo]) => (
              <div key={secao} className="space-y-1">
                <p className="pt-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{secao}</p>
                {doGrupo.map((s) => {
                  const quantidade = quantidadeDoServico(s, itens);
                  const itemExiste = itemDoServico(s) !== undefined;
                  const ligado = s.ativo !== false;
                  return (
                    <div key={s.id} className={cn("rounded border bg-background p-1.5", !ligado && "opacity-60")}>
                      <div className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={ligado}
                          onChange={(e) => mudar(s.id, { ativo: e.target.checked })}
                          className="size-3.5 shrink-0 accent-primary"
                          title={ligado ? "Ligado: soma na mão de obra. Clique pra desligar." : "Desligado: não soma. Clique pra ligar."}
                        />
                        <CelulaTexto valor={s.nome} onSalvar={(nome) => mudar(s.id, { nome })} className="font-medium" />
                        <button
                          type="button"
                          onClick={() => onSalvarServicos(servicos.filter((x) => x.id !== s.id))}
                          className="shrink-0 rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                          title="Tirar o serviço da lista"
                        >
                          <Trash2 className="size-3" />
                        </button>
                      </div>
                      <div className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground">
                        <select
                          value={itemExiste ? (s.itemId ?? "") : ""}
                          onChange={(e) => mudar(s.id, { itemId: e.target.value || null })}
                          className={cn(
                            "h-7 min-w-0 flex-1 rounded border bg-background px-1 text-[11px] outline-none focus:border-ring",
                            !itemExiste && "border-warning text-muted-foreground",
                          )}
                          title="O item da cotação que dá a quantidade"
                        >
                          <option value="">Ligar a qual item?</option>
                          {secoes.map(([secaoDoItem, itensDaSecao]) => (
                            <optgroup key={secaoDoItem} label={secaoDoItem}>
                              {itensDaSecao.map((i) => (
                                <option key={i.id} value={i.id}>
                                  {i.nome}
                                </option>
                              ))}
                            </optgroup>
                          ))}
                        </select>
                        <span className="shrink-0 tabular-nums">{quantidade.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} ×</span>
                        <CelulaNumero valor={s.valorCentavos} onSalvar={(valorCentavos) => mudar(s.id, { valorCentavos })} tipo="reais" largura="w-16" />
                        <span
                          className={cn(
                            "w-[4.75rem] shrink-0 text-right text-xs tabular-nums",
                            ligado && quantidade > 0 ? "font-medium text-foreground" : "text-muted-foreground",
                          )}
                        >
                          {ligado ? centavosParaReais(totalDoServico(s, itens)) : "desligado"}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setVerTodos(true);
                onSalvarServicos([...servicos, { id: crypto.randomUUID(), nome: "Novo serviço", valorCentavos: 0, itemId: null, ativo: true }]);
              }}
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <Plus className="size-3.5" />
              Serviço
            </button>
            {temListaPadrao && servicos.length === 0 && (
              <button
                type="button"
                disabled={carregando}
                onClick={() => startCarregar(onCarregarPadrao)}
                className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
              >
                {carregando ? <Loader2 className="size-3.5 animate-spin" /> : <ListPlus className="size-3.5" />}
                Usar a lista padrão
              </button>
            )}
          </div>

          {temLista && (
            <div className="flex items-center justify-between gap-3 border-t pt-1.5">
              <span className="text-[11px] text-muted-foreground">Valor avulso (somado à lista)</span>
              <CelulaNumero valor={m.valorCentavos} onSalvar={onSalvarAvulso} tipo="reais" largura="w-24" />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function CotacaoEditor({ cotacao: inicial }: { cotacao: CotacaoDetalheVM }) {
  const router = useRouter();
  const modoPorItem = TIPOS_POR_ITEM.has(inicial.tipo);
  const [titulo, setTitulo] = useState(inicial.titulo);
  const [itens, setItens] = useState(inicial.itens);
  const [maoDeObra, setMaoDeObra] = useState(inicial.maoDeObra);
  const [markup, setMarkup] = useState(inicial.markup);
  const [adicionalCentavos, setAdicionalCentavos] = useState(inicial.adicionalCentavos);
  const [instalacaoPercentual, setInstalacaoPercentual] = useState(inicial.instalacaoPercentual);
  const [instalacaoPorTorreCentavos, setInstalacaoPorTorreCentavos] = useState(inicial.instalacaoPorTorreCentavos);
  const [freteKm, setFreteKm] = useState(inicial.freteKm);
  const [fretePrecoPorKmCentavos, setFretePrecoPorKmCentavos] = useState(inicial.fretePrecoPorKmCentavos);
  const [impostoCentavos, setImpostoCentavos] = useState(inicial.impostoCentavos);
  const [impostoPercentual, setImpostoPercentual] = useState(inicial.impostoPercentual);
  const [resultadoPercentual, setResultadoPercentual] = useState(inicial.resultadoPercentual);
  const [novaSecao, setNovaSecao] = useState("");
  const [excluindo, startExcluir] = useTransition();

  const secoes = useMemo(() => {
    const mapa = new Map<string, ItemVM[]>();
    for (const item of [...itens].sort((a, b) => a.ordem - b.ordem)) {
      if (!mapa.has(item.secao)) mapa.set(item.secao, []);
      mapa.get(item.secao)!.push(item);
    }
    return [...mapa.entries()];
  }, [itens]);

  const resultado = useMemo(
    () =>
      calcularCotacao({
        itens: itens.map((i) => ({ id: i.id, secao: i.secao, nome: i.nome, quantidade: i.quantidade, custoUnitarioCentavos: i.custoUnitarioCentavos })),
        maoDeObra,
        markup,
        adicionalCentavos,
        instalacaoPercentual,
        instalacaoPorTorreCentavos,
        freteKm,
        fretePrecoPorKmCentavos,
        impostoCentavos,
        impostoPercentual,
        resultadoPercentual,
      }),
    [itens, maoDeObra, markup, adicionalCentavos, instalacaoPercentual, instalacaoPorTorreCentavos, freteKm, fretePrecoPorKmCentavos, impostoCentavos, impostoPercentual, resultadoPercentual],
  );

  const resultadosPorItem = useMemo(() => {
    const mapa = new Map<string, ReturnType<typeof calcularItemPorItem>>();
    for (const item of itens) {
      mapa.set(
        item.id,
        calcularItemPorItem({
          quantidade: item.quantidade,
          custoUnitarioCentavos: item.custoUnitarioCentavos,
          antecipacaoIcmsPercentual: item.antecipacaoIcmsPercentual,
          freteCentavos: item.freteCentavos,
          instalacaoCentavos: item.instalacaoCentavos,
          markup: item.markup,
          impostoPercentual: item.impostoPercentual,
        }),
      );
    }
    return mapa;
  }, [itens]);

  const totaisPorItem = useMemo(() => {
    let totalCentavos = 0;
    let vendaCentavos = 0;
    let impostoCentavos = 0;
    let custoFinalCentavos = 0;
    let lucroCentavos = 0;
    for (const r of resultadosPorItem.values()) {
      totalCentavos += r.totalCentavos;
      vendaCentavos += r.vendaCentavos;
      impostoCentavos += r.impostoCentavos;
      custoFinalCentavos += r.custoFinalCentavos;
      lucroCentavos += r.lucroCentavos;
    }
    const percentualLucro = vendaCentavos > 0 ? (lucroCentavos / vendaCentavos) * 100 : 0;
    return { totalCentavos, vendaCentavos, impostoCentavos, custoFinalCentavos, lucroCentavos, percentualLucro };
  }, [resultadosPorItem]);

  function salvarItem(id: string, campo: CampoItemCotacao, valor: string | number) {
    const antes = itens.find((i) => i.id === id);
    let novos = itens.map((i) => (i.id === id ? { ...i, [campo]: valor } : i));
    // Regra das flanges (2026-12-18): mexeu num tubo de ligação, a flange acompanha — 2 por tubo.
    const depois = novos.find((i) => i.id === id);
    const ajuste = !modoPorItem && antes && depois && campo !== "custoUnitarioCentavos" ? flangeParaAjustar(novos, [antes, depois]) : null;
    if (ajuste) {
      novos = novos.map((i) => (i.id === ajuste.flange.id ? { ...i, quantidade: ajuste.quantidade } : i));
      atualizarItemCotacaoAction(ajuste.flange.id, "quantidade", ajuste.quantidade);
    }
    setItens(novos);
    atualizarItemCotacaoAction(id, campo, valor);
  }

  async function adicionarItem(secao: string) {
    const { id } = await criarItemCotacaoAction(inicial.id, secao);
    setItens((atual) => [
      ...atual,
      {
        id,
        secao,
        nome: "Novo item",
        quantidade: 0,
        custoUnitarioCentavos: 0,
        ordem: atual.length,
        antecipacaoIcmsPercentual: 0,
        freteCentavos: 0,
        instalacaoCentavos: 0,
        markup: 1.9,
        impostoPercentual: 7,
      },
    ]);
  }

  async function excluirItem(id: string) {
    setItens((atual) => atual.filter((i) => i.id !== id));
    await excluirItemCotacaoAction(id);
  }

  async function adicionarSecao() {
    const nome = novaSecao.trim();
    if (!nome) return;
    setNovaSecao("");
    await adicionarItem(nome);
  }

  function salvarMaoDeObra(indice: number, valorCentavos: number) {
    setMaoDeObra((atual) => atual.map((m, i) => (i === indice ? { ...m, valorCentavos } : m)));
    atualizarMaoDeObraCotacaoAction(inicial.id, indice, valorCentavos);
  }

  function salvarServicos(indice: number, servicos: ServicoMaoDeObra[]) {
    setMaoDeObra((atual) => atual.map((m, i) => (i === indice ? { ...m, servicos } : m)));
    salvarServicosMaoDeObraAction(inicial.id, indice, servicos);
  }

  async function carregarServicosPadrao(indice: number) {
    const servicos = await carregarServicosPadraoMaoDeObraAction(inicial.id, indice);
    setMaoDeObra((atual) => atual.map((m, i) => (i === indice ? { ...m, servicos } : m)));
  }

  function campoResumo<T extends number>(setter: (v: T) => void, campo: CampoResumoCotacao) {
    return (valor: T) => {
      setter(valor);
      atualizarCampoResumoCotacaoAction(inicial.id, campo, valor);
    };
  }

  function excluirCotacao() {
    if (!confirm("Excluir essa cotação? Não dá pra desfazer.")) return;
    startExcluir(async () => {
      await excluirCotacaoAction(inicial.id);
      router.push("/cadastros");
    });
  }

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="border-b bg-card px-6 py-3.5 shadow-xs">
        <Link href="/cadastros" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-3.5" />
          Cadastros
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs font-medium text-muted-foreground">
            #{String(inicial.numero).padStart(4, "0")} · {TIPO_LABEL[inicial.tipo] ?? inicial.tipo}
          </span>
          <input
            value={titulo}
            onChange={(e) => setTitulo(e.target.value)}
            onBlur={() => {
              if (titulo.trim() === "") {
                setTitulo(inicial.titulo);
                return;
              }
              if (titulo !== inicial.titulo) atualizarTituloCotacaoAction(inicial.id, titulo);
            }}
            className="min-w-64 flex-1 rounded border border-transparent bg-transparent px-1 text-lg font-bold tracking-tight text-foreground outline-none hover:border-input focus:border-ring focus:bg-background"
          />
          <Button variant="ghost" size="sm" className="text-destructive" disabled={excluindo} onClick={excluirCotacao}>
            {excluindo ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
            Excluir cotação
          </Button>
        </div>
      </div>

      <div className="grid flex-1 grid-cols-1 gap-4 p-6 xl:grid-cols-[1fr_360px]">
        {modoPorItem ? (
          <div className="space-y-3">
            <Card className="overflow-hidden py-0">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="border-b text-left text-[10px] uppercase tracking-wide text-muted-foreground">
                      <th className="px-3 py-2 font-medium">Item</th>
                      <th className="w-20 px-2 py-2 text-right font-medium">Qtd.</th>
                      <th className="w-24 px-2 py-2 text-right font-medium">Valor unit.</th>
                      <th className="w-24 px-2 py-2 text-right font-medium">Total</th>
                      <th className="w-20 px-2 py-2 text-right font-medium">Antecip. ICMS %</th>
                      <th className="w-20 px-2 py-2 text-right font-medium">Frete</th>
                      <th className="w-24 px-2 py-2 text-right font-medium">Instalação</th>
                      <th className="w-16 px-2 py-2 text-right font-medium">Markup</th>
                      <th className="w-24 px-2 py-2 text-right font-medium">Venda</th>
                      <th className="w-16 px-2 py-2 text-right font-medium">Imposto %</th>
                      <th className="w-24 px-2 py-2 text-right font-medium">Custo final</th>
                      <th className="w-24 px-3 py-2 text-right font-medium">Lucro</th>
                      <th className="w-16 px-2 py-2 text-right font-medium">%</th>
                      <th className="w-8 px-2 py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {[...itens]
                      .sort((a, b) => a.ordem - b.ordem)
                      .map((item) => {
                        const r = resultadosPorItem.get(item.id)!;
                        return (
                          <tr key={item.id} className="border-b last:border-b-0">
                            <td className="min-w-40 px-2 py-1">
                              <CelulaTexto valor={item.nome} onSalvar={(v) => salvarItem(item.id, "nome", v)} />
                            </td>
                            <td className="px-2 py-1">
                              <CelulaNumero valor={item.quantidade} onSalvar={(v) => salvarItem(item.id, "quantidade", v)} largura="w-16" />
                            </td>
                            <td className="px-2 py-1">
                              <CelulaNumero
                                valor={item.custoUnitarioCentavos}
                                onSalvar={(v) => salvarItem(item.id, "custoUnitarioCentavos", v)}
                                tipo="reais"
                                largura="w-20"
                              />
                            </td>
                            <td className="px-2 py-1.5 text-right tabular-nums text-muted-foreground">{centavosParaReais(r.totalCentavos)}</td>
                            <td className="px-2 py-1">
                              <CelulaNumero
                                valor={item.antecipacaoIcmsPercentual}
                                onSalvar={(v) => salvarItem(item.id, "antecipacaoIcmsPercentual", v)}
                                largura="w-16"
                              />
                            </td>
                            <td className="px-2 py-1">
                              <CelulaNumero valor={item.freteCentavos} onSalvar={(v) => salvarItem(item.id, "freteCentavos", v)} tipo="reais" largura="w-16" />
                            </td>
                            <td className="px-2 py-1">
                              <CelulaNumero
                                valor={item.instalacaoCentavos}
                                onSalvar={(v) => salvarItem(item.id, "instalacaoCentavos", v)}
                                tipo="reais"
                                largura="w-20"
                              />
                            </td>
                            <td className="px-2 py-1">
                              <CelulaNumero valor={item.markup} onSalvar={(v) => salvarItem(item.id, "markup", v)} largura="w-14" />
                            </td>
                            <td className="px-2 py-1.5 text-right font-medium tabular-nums">{centavosParaReais(r.vendaCentavos)}</td>
                            <td className="px-2 py-1">
                              <CelulaNumero valor={item.impostoPercentual} onSalvar={(v) => salvarItem(item.id, "impostoPercentual", v)} largura="w-14" />
                            </td>
                            <td className="px-2 py-1.5 text-right tabular-nums text-muted-foreground">{centavosParaReais(r.custoFinalCentavos)}</td>
                            <td
                              className={cn("px-3 py-1.5 text-right font-medium tabular-nums", r.lucroCentavos >= 0 ? "text-success" : "text-destructive")}
                            >
                              {centavosParaReais(r.lucroCentavos)}
                            </td>
                            <td className={cn("px-2 py-1.5 text-right tabular-nums", r.lucroCentavos >= 0 ? "text-success" : "text-destructive")}>
                              {r.percentualLucro.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%
                            </td>
                            <td className="px-1 py-1 text-center">
                              <button
                                type="button"
                                onClick={() => excluirItem(item.id)}
                                className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                                title="Excluir linha"
                              >
                                <Trash2 className="size-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
              <div className="border-t px-3 py-1.5">
                <button
                  type="button"
                  onClick={() => adicionarItem(SECAO_PADRAO_POR_ITEM)}
                  className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <Plus className="size-3.5" />
                  Inserir item
                </button>
              </div>
            </Card>
          </div>
        ) : (
          <div className="space-y-3">
            {secoes.map(([secao, itensDaSecao]) => (
              <Card key={secao} className="overflow-hidden py-0">
                <div className="border-b bg-muted/40 px-4 py-2 text-sm font-semibold">{secao}</div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-b text-left text-[10px] uppercase tracking-wide text-muted-foreground">
                        <th className="px-3 py-2 font-medium">Item</th>
                        <th className="w-24 px-2 py-2 text-right font-medium">Quantidade</th>
                        <th className="w-28 px-2 py-2 text-right font-medium">Custo unit.</th>
                        <th className="w-28 px-3 py-2 text-right font-medium">Custo total</th>
                        <th className="w-8 px-2 py-2" />
                      </tr>
                    </thead>
                    <tbody>
                      {itensDaSecao.map((item) => (
                        <tr key={item.id} className="border-b last:border-b-0">
                          <td className="px-2 py-1">
                            <CelulaTexto valor={item.nome} onSalvar={(v) => salvarItem(item.id, "nome", v)} />
                          </td>
                          <td className="px-2 py-1">
                            <CelulaNumero
                              key={`q-${item.quantidade}`}
                              valor={item.quantidade}
                              onSalvar={(v) => salvarItem(item.id, "quantidade", v)}
                              largura="w-20"
                            />
                          </td>
                          <td className="px-2 py-1">
                            <CelulaNumero
                              valor={item.custoUnitarioCentavos}
                              onSalvar={(v) => salvarItem(item.id, "custoUnitarioCentavos", v)}
                              tipo="reais"
                              largura="w-24"
                            />
                          </td>
                          <td className="px-3 py-1.5 text-right tabular-nums text-muted-foreground">
                            {centavosParaReais(Math.round(item.quantidade * item.custoUnitarioCentavos))}
                          </td>
                          <td className="px-1 py-1 text-center">
                            <button
                              type="button"
                              onClick={() => excluirItem(item.id)}
                              className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                              title="Excluir linha"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="border-t px-3 py-1.5">
                  <button
                    type="button"
                    onClick={() => adicionarItem(secao)}
                    className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <Plus className="size-3.5" />
                    Inserir item
                  </button>
                </div>
              </Card>
            ))}

            <Card className="p-3">
              <div className="flex items-center gap-2">
                <input
                  value={novaSecao}
                  onChange={(e) => setNovaSecao(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") adicionarSecao();
                  }}
                  placeholder="Nome da nova seção (ex: Torre, Descidas...)"
                  className="h-8 flex-1 rounded-md border bg-background px-2 text-sm outline-none focus:border-ring"
                />
                <Button size="sm" variant="outline" onClick={adicionarSecao} disabled={!novaSecao.trim()}>
                  <Plus className="size-3.5" />
                  Nova seção
                </Button>
              </div>
            </Card>
          </div>
        )}

        <div className="xl:sticky xl:top-0 xl:self-start">
          <Card>
            <CardContent className="p-4">
              {modoPorItem ? (
                <>
                  <h2 className="mb-2 text-sm font-semibold text-foreground">Totais do projeto</h2>
                  <p className="mb-2 text-[11px] text-muted-foreground">
                    Cada item já calcula seu próprio markup, frete, instalação e imposto — aqui é só a soma de tudo.
                  </p>
                  <LinhaResumoCalculada label="Total (custo material)" valorCentavos={totaisPorItem.totalCentavos} />
                  <LinhaResumoCalculada label="Venda" valorCentavos={totaisPorItem.vendaCentavos} destaque />
                  <LinhaResumoCalculada label="Imposto" valorCentavos={totaisPorItem.impostoCentavos} />
                  <LinhaResumoCalculada label="Custo final" valorCentavos={totaisPorItem.custoFinalCentavos} />
                  <div
                    className={cn(
                      "flex items-center justify-between border-t pt-2",
                      totaisPorItem.lucroCentavos >= 0 ? "text-success" : "text-destructive",
                    )}
                  >
                    <span className="text-xs font-semibold">Lucro</span>
                    <span className="text-xs font-semibold tabular-nums">{centavosParaReais(totaisPorItem.lucroCentavos)}</span>
                  </div>
                  <div className={cn("flex items-center justify-between", totaisPorItem.lucroCentavos >= 0 ? "text-success" : "text-destructive")}>
                    <span className="text-xs font-semibold">Percentual</span>
                    <span className="text-xs font-semibold tabular-nums">
                      {totaisPorItem.percentualLucro.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <h2 className="mb-2 text-sm font-semibold text-foreground">Resumo e margem</h2>

                  {maoDeObra.map((m, indice) => (
                    <MaoDeObraComLista
                      key={m.label}
                      m={m}
                      itens={itens}
                      secoes={secoes}
                      temListaPadrao={inicial.maosDeObraComListaPadrao.includes(m.label)}
                      onSalvarAvulso={(v) => salvarMaoDeObra(indice, v)}
                      onSalvarServicos={(servicos) => salvarServicos(indice, servicos)}
                      onCarregarPadrao={() => carregarServicosPadrao(indice)}
                    />
                  ))}

                  <LinhaResumoCalculada label="Total materiais" valorCentavos={resultado.totalMateriaisCentavos} />
                  <LinhaResumoCalculada label="Total mão de obra" valorCentavos={resultado.totalMaoDeObraCentavos} />

                  {resultadoPercentual === null && (
                    <>
                      <LinhaResumo label="Markup (multiplicador)">
                        <CelulaNumero valor={markup} onSalvar={campoResumo(setMarkup, "markup")} largura="w-20" />
                      </LinhaResumo>
                      <LinhaResumoCalculada label="Preço venda calculado" valorCentavos={resultado.precoVendaCalculadoCentavos} />

                      <LinhaResumo label="Adicional">
                        <CelulaNumero valor={adicionalCentavos} onSalvar={campoResumo(setAdicionalCentavos, "adicionalCentavos")} tipo="reais" largura="w-24" />
                      </LinhaResumo>
                      <LinhaResumoCalculada label="Preço de venda total" valorCentavos={resultado.precoDeVendaTotalCentavos} />
                    </>
                  )}

                  {instalacaoPorTorreCentavos !== null ? (
                    // Playground (pedido de 2026-12-18): torres × valor por torre, já em reais.
                    <div className="flex items-center justify-between gap-3 py-1.5">
                      <span className="text-xs text-muted-foreground">
                        Instalação: {resultado.torres.toLocaleString("pt-BR")} {resultado.torres === 1 ? "torre" : "torres"} ×
                      </span>
                      <div className="flex items-center gap-1">
                        <CelulaNumero
                          valor={instalacaoPorTorreCentavos}
                          onSalvar={campoResumo<number>(setInstalacaoPorTorreCentavos, "instalacaoPorTorreCentavos")}
                          tipo="reais"
                          largura="w-20"
                        />
                        <span className="w-24 text-right text-xs tabular-nums text-foreground">{centavosParaReais(resultado.valorInstalacaoCentavos)}</span>
                      </div>
                    </div>
                  ) : (
                    <LinhaResumo label="Instalação (%)">
                      <CelulaNumero
                        valor={instalacaoPercentual}
                        onSalvar={campoResumo(setInstalacaoPercentual, "instalacaoPercentual")}
                        largura="w-20"
                      />
                    </LinhaResumo>
                  )}
                  {resultadoPercentual === null && (
                    <LinhaResumoCalculada label="Preço venda com instalação" valorCentavos={resultado.precoVendaComInstalacaoCentavos} />
                  )}

                  <LinhaResumo label="Frete — Km">
                    <CelulaNumero valor={freteKm} onSalvar={campoResumo(setFreteKm, "freteKm")} largura="w-20" />
                  </LinhaResumo>
                  <LinhaResumo label="Frete — preço/Km">
                    <CelulaNumero
                      valor={fretePrecoPorKmCentavos}
                      onSalvar={campoResumo(setFretePrecoPorKmCentavos, "fretePrecoPorKmCentavos")}
                      tipo="reais"
                      largura="w-24"
                    />
                  </LinhaResumo>
                  <LinhaResumoCalculada label="Valor frete" valorCentavos={resultado.valorFreteCentavos} />

                  {impostoPercentual !== null ? (
                    // % do total cobrado do cliente, com o valor em reais ao lado; entra nos custos.
                    <div className="flex items-center justify-between gap-3 py-1.5">
                      <span className="text-xs text-muted-foreground">Imposto (% do total)</span>
                      <div className="flex items-center gap-1">
                        <CelulaNumero valor={impostoPercentual} onSalvar={campoResumo<number>(setImpostoPercentual, "impostoPercentual")} largura="w-14" />
                        <span className="text-xs text-muted-foreground">%</span>
                        <span className="w-24 text-right text-xs tabular-nums text-foreground">{centavosParaReais(resultado.impostoCentavos)}</span>
                      </div>
                    </div>
                  ) : (
                    <LinhaResumo label="Imposto (R$)">
                      <CelulaNumero valor={impostoCentavos} onSalvar={campoResumo(setImpostoCentavos, "impostoCentavos")} tipo="reais" largura="w-24" />
                    </LinhaResumo>
                  )}

                  <LinhaResumoCalculada label="Total de custos" valorCentavos={resultado.totalDeCustosCentavos} />

                  {resultadoPercentual !== null && (
                    // Pedido de 2026-12-18: o preço sai do resultado líquido desejado, depois de todas as despesas.
                    <>
                      <div className="flex items-center justify-between gap-3 border-t py-1.5 pt-2">
                        <span className="text-xs text-muted-foreground">Resultado líquido desejado</span>
                        <div className="flex items-center gap-1">
                          <CelulaNumero valor={resultadoPercentual} onSalvar={campoResumo<number>(setResultadoPercentual, "resultadoPercentual")} largura="w-14" />
                          <span className="text-xs text-muted-foreground">%</span>
                        </div>
                      </div>
                      {resultado.resultadoImpossivel ? (
                        <p className="py-1.5 text-xs text-destructive">Resultado + imposto chegam a 100%: não tem preço que feche. Diminua o resultado desejado.</p>
                      ) : (
                        <div className="flex items-center justify-between gap-3 py-1.5">
                          <span className="text-xs text-muted-foreground">
                            Preço de venda calculado
                            {resultado.markupEquivalente !== null && (
                              <span className="block text-[11px]">
                                equivale a markup {resultado.markupEquivalente.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </span>
                            )}
                          </span>
                          <span className="text-xs tabular-nums text-foreground">{centavosParaReais(resultado.precoVendaCalculadoCentavos)}</span>
                        </div>
                      )}
                      <LinhaResumo label="Adicional (+ ou − desconto)">
                        <CelulaNumero valor={adicionalCentavos} onSalvar={campoResumo(setAdicionalCentavos, "adicionalCentavos")} tipo="reais" largura="w-24" />
                      </LinhaResumo>
                    </>
                  )}
                  <LinhaResumoCalculada label="Total (cobrado do cliente)" valorCentavos={resultado.totalCentavos} destaque />

                  <div className={cn("flex items-center justify-between border-t pt-2", resultado.resultadoCentavos >= 0 ? "text-success" : "text-destructive")}>
                    <span className="text-xs font-semibold">Resultado</span>
                    <span className="text-xs font-semibold tabular-nums">{centavosParaReais(resultado.resultadoCentavos)}</span>
                  </div>
                  <div className={cn("flex items-center justify-between", resultado.resultadoCentavos >= 0 ? "text-success" : "text-destructive")}>
                    <span className="text-xs font-semibold">Percentual</span>
                    <span className="text-xs font-semibold tabular-nums">
                      {resultado.percentualLucro.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%
                    </span>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
