"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeftRight, Banknote, Landmark, Pencil, Plus, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { centavosParaReais } from "@/lib/utils/money";
import { centavosParaTexto, textoParaCentavos } from "@/lib/utils/despesas";
import { dataBR } from "@/lib/utils/contas-pagar";
import { ROTULO_TIPO_CONTA, type TipoContaFinanceira } from "@/lib/utils/contas-financeiras";
import {
  excluirLancamentoManualAction,
  lancarNaContaAction,
  salvarContaFinanceiraAction,
  transferirEntreContasAction,
} from "@/app/(app)/financeiro/contas-financeiras-actions";

export type ContaFinanceiraVM = {
  id: string;
  nome: string;
  tipo: TipoContaFinanceira;
  banco: string | null;
  titular: string | null;
  cnpjTitular: string | null;
  agencia: string | null;
  numeroConta: string | null;
  ativa: boolean;
  saldoInicialCentavos: number;
  saldoInicialDia: string | null;
  entradasCentavos: number;
  saidasCentavos: number;
  saldoCentavos: number;
  quantidadeLancamentos: number;
  pendentesConciliacao: number;
  ultimoExtratoEm: string | null;
  extratoAteDia: string | null;
  ultimoLancamentoDia: string | null;
};

export type MovimentoContaVM = {
  id: string;
  dia: string;
  descricao: string;
  valorCentavos: number;
  tipo: "ENTRADA" | "SAIDA";
  status: "NAO_CONCILIADA" | "CONCILIADA" | "IGNORADA" | "TRANSFERENCIA";
  origem: "EXTRATO" | "MANUAL";
  vistoNoExtrato: boolean;
  transferenciaCom: string | null;
  lancadaPorNome: string | null;
  destinos: string[];
};

export type ProjetoContaVM = { id: string; titulo: string; contatoNome: string | null; funilNome: string | null };

const ROTULO_STATUS: Record<MovimentoContaVM["status"], string> = {
  NAO_CONCILIADA: "Pendente na conciliação",
  CONCILIADA: "Conciliada",
  IGNORADA: "Ignorada",
  TRANSFERENCIA: "Entre contas",
};

function Valor({ centavos, tipo, className }: { centavos: number; tipo: "ENTRADA" | "SAIDA"; className?: string }) {
  return (
    <span className={cn("font-bold tabular-nums", tipo === "ENTRADA" ? "text-success" : "text-destructive", className)}>
      {tipo === "ENTRADA" ? "+" : "-"}
      {centavosParaReais(centavos)}
    </span>
  );
}

function Campo({ rotulo, children, className }: { rotulo: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cn("grid min-w-0 gap-1 text-xs font-medium text-muted-foreground", className)}>
      {rotulo}
      {children}
    </label>
  );
}

const CLASSE_SELECT = "h-9 w-full min-w-0 rounded-md border bg-background px-2 text-sm text-foreground";

/** Roda a ação, mostra o erro no diálogo ou fecha com toast e atualiza a tela. */
function useEnvio(onSucesso: () => void) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  function enviar(acao: () => Promise<{ error?: string }>, mensagem: string) {
    setErro(null);
    startTransition(async () => {
      const r = await acao().catch(() => ({ error: "Não foi possível salvar agora — confira a internet e tente de novo." }));
      if (r.error) {
        setErro(r.error);
        return;
      }
      toast.success(mensagem);
      onSucesso();
      router.refresh();
    });
  }
  return { pending, erro, setErro, enviar };
}

export function ContasFinanceirasTab({
  contas,
  contaSelecionadaId,
  movimentos,
  projetos,
  hoje,
}: {
  contas: ContaFinanceiraVM[];
  contaSelecionadaId: string | null;
  movimentos: MovimentoContaVM[];
  projetos: ProjetoContaVM[];
  hoje: string;
}) {
  const [editando, setEditando] = useState<ContaFinanceiraVM | "nova" | null>(null);
  const [lancando, setLancando] = useState(false);
  const [transferindo, setTransferindo] = useState(false);
  const ativas = contas.filter((c) => c.ativa);
  const selecionada = contas.find((c) => c.id === contaSelecionadaId) ?? null;

  return (
    <div className="flex-1 space-y-5 p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Contas e saldos</h2>
          <p className="text-xs text-muted-foreground">
            O saldo de cada conta é o saldo inicial mais as entradas menos as saídas lançadas nela, do extrato ou à mão. Lançamento à mão no
            banco não duplica quando o extrato chega: a importação reconhece o mesmo valor em até 3 dias.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => setLancando(true)} disabled={ativas.length === 0}>
            <Plus className="size-3.5" />
            Lançar
          </Button>
          <Button size="sm" variant="outline" onClick={() => setTransferindo(true)} disabled={ativas.length < 2}>
            <ArrowLeftRight className="size-3.5" />
            Transferir entre contas
          </Button>
          <Button size="sm" variant="outline" onClick={() => setEditando("nova")}>
            <Plus className="size-3.5" />
            Nova conta
          </Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {contas.map((c) => (
          <CartaoConta key={c.id} conta={c} selecionada={c.id === contaSelecionadaId} onEditar={() => setEditando(c)} />
        ))}
      </div>

      {selecionada && <MovimentosDaConta conta={selecionada} movimentos={movimentos} />}

      {editando && (
        <ContaDialog conta={editando === "nova" ? null : editando} hoje={hoje} open onOpenChange={(aberto) => !aberto && setEditando(null)} />
      )}
      {lancando && (
        <LancamentoDialog
          contas={ativas}
          contaInicialId={selecionada?.ativa ? selecionada.id : (ativas[0]?.id ?? "")}
          projetos={projetos}
          hoje={hoje}
          open
          onOpenChange={setLancando}
        />
      )}
      {transferindo && (
        <TransferenciaDialog
          contas={ativas}
          origemInicialId={selecionada?.ativa ? selecionada.id : (ativas[0]?.id ?? "")}
          hoje={hoje}
          open
          onOpenChange={setTransferindo}
        />
      )}
    </div>
  );
}

function CartaoConta({ conta, selecionada, onEditar }: { conta: ContaFinanceiraVM; selecionada: boolean; onEditar: () => void }) {
  const Icone = conta.tipo === "CAIXA" ? Banknote : Landmark;
  const detalheBanco = [conta.banco, conta.agencia && `ag. ${conta.agencia}`, conta.numeroConta && `c/c ${conta.numeroConta}`].filter(Boolean).join(" · ");
  return (
    <div className={cn("relative rounded-xl border bg-card p-4 transition-colors", selecionada && "border-primary ring-1 ring-primary", !conta.ativa && "opacity-60")}>
      <Link href={`/financeiro?aba=contas&conta=${conta.id}`} className="absolute inset-0 rounded-xl" aria-label={`Ver lançamentos de ${conta.nome}`} />
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Icone className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <p className="truncate font-semibold">{conta.nome}</p>
        </div>
        <Button variant="ghost" size="icon" className="relative z-10 -mr-2 -mt-1 size-7" onClick={onEditar} aria-label={`Editar ${conta.nome}`}>
          <Pencil className="size-3.5" />
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {ROTULO_TIPO_CONTA[conta.tipo]}
        {detalheBanco && ` · ${detalheBanco}`}
        {!conta.ativa && " · desativada"}
      </p>
      <p className={cn("mt-3 text-2xl font-bold tabular-nums", conta.saldoCentavos < 0 && "text-destructive")}>{centavosParaReais(conta.saldoCentavos)}</p>
      <p className="text-xs text-muted-foreground">
        {conta.saldoInicialDia
          ? `Saldo inicial de ${centavosParaReais(conta.saldoInicialCentavos)} em ${dataBR(conta.saldoInicialDia)}`
          : conta.quantidadeLancamentos > 0 && conta.tipo === "BANCO"
            ? "Sem saldo inicial: é só a soma dos lançamentos no CRM"
            : `${conta.quantidadeLancamentos} lançamento(s)`}
      </p>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        {conta.ultimoExtratoEm && <span>Extrato até {conta.extratoAteDia ? dataBR(conta.extratoAteDia) : "—"}</span>}
        {conta.pendentesConciliacao > 0 && <span className="font-medium text-warning">{conta.pendentesConciliacao} pendente(s) na conciliação</span>}
      </div>
    </div>
  );
}

function MovimentosDaConta({ conta, movimentos }: { conta: ContaFinanceiraVM; movimentos: MovimentoContaVM[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function apagar(m: MovimentoContaVM) {
    const aviso = m.transferenciaCom
      ? `Apagar a transferência de ${centavosParaReais(m.valorCentavos)}? Sai das duas contas (${conta.nome} e ${m.transferenciaCom}).`
      : `Apagar o lançamento de ${centavosParaReais(m.valorCentavos)} de ${dataBR(m.dia)}?`;
    if (!window.confirm(aviso)) return;
    startTransition(async () => {
      const r = await excluirLancamentoManualAction(m.id).catch(() => ({ error: "Não foi possível apagar agora." }));
      if (r.error) toast.error(r.error);
      else {
        toast.success("Lançamento apagado.");
        router.refresh();
      }
    });
  }

  return (
    <section className="rounded-xl border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
        <h3 className="text-sm font-semibold">Lançamentos — {conta.nome}</h3>
        <span className="text-xs text-muted-foreground">
          Entradas {centavosParaReais(conta.entradasCentavos)} · Saídas {centavosParaReais(conta.saidasCentavos)}
        </span>
      </div>
      {movimentos.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">Nenhum lançamento nessa conta ainda.</p>
      ) : (
        <div className="divide-y">
          {movimentos.map((m) => (
            <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
              <div className="min-w-0 flex-1">
                <p className="truncate">
                  <span className="font-semibold">{dataBR(m.dia)}</span> {m.descricao}
                </p>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  <Badge variant={m.origem === "MANUAL" ? "secondary" : "outline"} className="h-5 px-1.5 text-[11px]">
                    {m.origem === "EXTRATO" ? "Extrato" : m.vistoNoExtrato ? "À mão · apareceu no extrato" : "À mão"}
                  </Badge>
                  <span className={cn(m.status === "NAO_CONCILIADA" && "font-medium text-warning")}>{ROTULO_STATUS[m.status]}</span>
                  {m.destinos.length > 0 && <span>· {m.destinos.join(", ")}</span>}
                  {m.lancadaPorNome && <span>· lançado por {m.lancadaPorNome}</span>}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <Valor centavos={m.valorCentavos} tipo={m.tipo} />
                {m.origem === "MANUAL" && !m.vistoNoExtrato && (
                  <Button variant="ghost" size="icon" className="size-7" disabled={pending} onClick={() => apagar(m)} aria-label="Apagar lançamento">
                    <Trash2 className="size-3.5" />
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function ContaDialog({
  conta,
  hoje,
  open,
  onOpenChange,
}: {
  conta: ContaFinanceiraVM | null;
  hoje: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [nome, setNome] = useState(conta?.nome ?? "");
  const [tipo, setTipo] = useState<TipoContaFinanceira>(conta?.tipo ?? "BANCO");
  const [banco, setBanco] = useState(conta?.banco ?? "");
  const [titular, setTitular] = useState(conta?.titular ?? "");
  const [cnpj, setCnpj] = useState(conta?.cnpjTitular ?? "");
  const [agencia, setAgencia] = useState(conta?.agencia ?? "");
  const [numero, setNumero] = useState(conta?.numeroConta ?? "");
  const [saldoTexto, setSaldoTexto] = useState(conta ? centavosParaTexto(conta.saldoInicialCentavos) : "0,00");
  const [saldoDia, setSaldoDia] = useState(conta?.saldoInicialDia ?? "");
  const [ativa, setAtiva] = useState(conta?.ativa ?? true);
  const { pending, erro, setErro, enviar } = useEnvio(() => onOpenChange(false));

  function salvar() {
    const saldoInicialCentavos = saldoTexto.trim() === "" ? 0 : textoParaCentavos(saldoTexto);
    if (Number.isNaN(saldoInicialCentavos)) {
      setErro("Saldo inicial inválido — use por exemplo 0 ou 1.234,56.");
      return;
    }
    enviar(
      () =>
        salvarContaFinanceiraAction(conta?.id ?? null, {
          nome,
          tipo,
          banco,
          titular,
          cnpjTitular: cnpj,
          agencia,
          numeroConta: numero,
          saldoInicialCentavos,
          saldoInicialDia: saldoDia || null,
          ativa,
        }),
      conta ? "Conta salva." : "Conta criada.",
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] grid-cols-1 overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{conta ? `Editar ${conta.nome}` : "Nova conta"}</DialogTitle>
          <DialogDescription>Agência, número e CNPJ ajudam o CRM a achar a conta sozinho quando chega um extrato.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <Campo rotulo="Nome" className="col-span-2">
            <Input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Sicredi Legaus" />
          </Campo>
          <Campo rotulo="Tipo">
            <select value={tipo} onChange={(e) => setTipo(e.target.value as TipoContaFinanceira)} className={CLASSE_SELECT}>
              <option value="BANCO">{ROTULO_TIPO_CONTA.BANCO}</option>
              <option value="CAIXA">{ROTULO_TIPO_CONTA.CAIXA}</option>
            </select>
          </Campo>
          {tipo === "BANCO" ? (
            <Campo rotulo="Banco">
              <Input value={banco} onChange={(e) => setBanco(e.target.value)} placeholder="Ex.: Sicredi" />
            </Campo>
          ) : (
            <div />
          )}
          <Campo rotulo="Titular" className="col-span-2">
            <Input value={titular} onChange={(e) => setTitular(e.target.value)} placeholder="Razão social" />
          </Campo>
          <Campo rotulo="CNPJ do titular">
            <Input value={cnpj} onChange={(e) => setCnpj(e.target.value)} inputMode="numeric" />
          </Campo>
          {tipo === "BANCO" && (
            <>
              <Campo rotulo="Agência">
                <Input value={agencia} onChange={(e) => setAgencia(e.target.value)} inputMode="numeric" />
              </Campo>
              <Campo rotulo="Número da conta">
                <Input value={numero} onChange={(e) => setNumero(e.target.value)} inputMode="numeric" />
              </Campo>
            </>
          )}
          <Campo rotulo="Saldo inicial (R$)">
            <Input value={saldoTexto} onChange={(e) => setSaldoTexto(e.target.value)} inputMode="decimal" />
          </Campo>
          <Campo rotulo="No começo do dia">
            <Input type="date" value={saldoDia} max={hoje} onChange={(e) => setSaldoDia(e.target.value)} />
          </Campo>
          <p className="col-span-2 text-xs text-muted-foreground">
            Com o dia preenchido, só entram no saldo os lançamentos a partir dele. Vazio, entram todos.
          </p>
          {conta && (
            <label className="col-span-2 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={ativa} onChange={(e) => setAtiva(e.target.checked)} />
              Conta ativa (desativada não aparece para lançar nem para importar extrato)
            </label>
          )}
        </div>
        {erro && <p className="text-xs text-destructive">{erro}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancelar
          </Button>
          <Button onClick={salvar} disabled={pending}>
            {pending ? "Salvando..." : "Salvar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function LancamentoDialog({
  contas,
  contaInicialId,
  projetos,
  hoje,
  open,
  onOpenChange,
}: {
  contas: ContaFinanceiraVM[];
  contaInicialId: string;
  projetos: ProjetoContaVM[];
  hoje: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [contaId, setContaId] = useState(contaInicialId);
  const [tipo, setTipo] = useState<"ENTRADA" | "SAIDA">("ENTRADA");
  const [dia, setDia] = useState(hoje);
  const [valorTexto, setValorTexto] = useState("");
  const [descricao, setDescricao] = useState("");
  const [busca, setBusca] = useState("");
  const [negocioId, setNegocioId] = useState("");
  const { pending, erro, setErro, enviar } = useEnvio(() => onOpenChange(false));

  const projetosFiltrados = useMemo(() => {
    const termo = busca
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .trim();
    if (!termo) return projetos;
    return projetos.filter((p) =>
      `${p.titulo} ${p.contatoNome ?? ""}`
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .toLowerCase()
        .includes(termo),
    );
  }, [busca, projetos]);
  const negocioEscolhido = projetos.find((p) => p.id === negocioId);

  function lancar() {
    const valorCentavos = textoParaCentavos(valorTexto);
    if (Number.isNaN(valorCentavos) || valorCentavos <= 0) {
      setErro("Valor inválido — use por exemplo 96 ou 1.234,56.");
      return;
    }
    enviar(
      () => lancarNaContaAction({ contaId, tipo, dia, valorCentavos, descricao, negocioId: tipo === "ENTRADA" && negocioId ? negocioId : null }),
      tipo === "ENTRADA" && negocioId ? "Entrada lançada e ligada ao negócio." : "Lançado — ficou pendente na conciliação para dizer de onde é.",
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] grid-cols-1 overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Lançar numa conta</DialogTitle>
          <DialogDescription>Dinheiro que entrou ou saiu e ainda não está em nenhum extrato — o caixa em dinheiro, por exemplo.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <Campo rotulo="Conta">
            <select value={contaId} onChange={(e) => setContaId(e.target.value)} className={CLASSE_SELECT}>
              {contas.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome}
                </option>
              ))}
            </select>
          </Campo>
          <div className="grid gap-1 text-xs font-medium text-muted-foreground">
            <span id="tipo-lancamento">Tipo</span>
            <div className="flex gap-1" role="group" aria-labelledby="tipo-lancamento">
              {(["ENTRADA", "SAIDA"] as const).map((t) => (
                <Button
                  key={t}
                  type="button"
                  size="sm"
                  variant={tipo === t ? "default" : "outline"}
                  aria-pressed={tipo === t}
                  className="flex-1"
                  onClick={() => setTipo(t)}
                >
                  {t === "ENTRADA" ? "Entrada" : "Saída"}
                </Button>
              ))}
            </div>
          </div>
          <Campo rotulo="Data">
            <Input type="date" value={dia} max={hoje} onChange={(e) => setDia(e.target.value)} />
          </Campo>
          <Campo rotulo="Valor (R$)">
            <Input value={valorTexto} onChange={(e) => setValorTexto(e.target.value)} inputMode="decimal" placeholder="Ex.: 24.225,00" />
          </Campo>
          <Campo rotulo="Descrição" className="col-span-2">
            <Input value={descricao} onChange={(e) => setDescricao(e.target.value)} placeholder="Ex.: Recebimento KidPlay Argentina" />
          </Campo>
          {tipo === "ENTRADA" ? (
            <div className="col-span-2 grid min-w-0 gap-1.5">
              <Campo rotulo="Negócio de onde veio (opcional)">
                <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar pelo nome do negócio ou do cliente" />
              </Campo>
              <select
                value={negocioId}
                onChange={(e) => setNegocioId(e.target.value)}
                className={cn(CLASSE_SELECT, "w-full min-w-0")}
                aria-label="Negócio de onde veio"
              >
                <option value="">Sem negócio — classifico depois na conciliação</option>
                {negocioEscolhido && !projetosFiltrados.includes(negocioEscolhido) && (
                  <option value={negocioEscolhido.id}>{rotuloProjeto(negocioEscolhido)}</option>
                )}
                {projetosFiltrados.map((p) => (
                  <option key={p.id} value={p.id}>
                    {rotuloProjeto(p)}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <p className="col-span-2 text-xs text-muted-foreground">A saída fica pendente na Conciliação bancária para você dizer de qual despesa é.</p>
          )}
        </div>
        {erro && <p className="text-xs text-destructive">{erro}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancelar
          </Button>
          <Button onClick={lancar} disabled={pending || !contaId}>
            {pending ? "Lançando..." : "Lançar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function rotuloProjeto(p: ProjetoContaVM): string {
  return [p.titulo, p.contatoNome, p.funilNome].filter(Boolean).join(" · ");
}

function TransferenciaDialog({
  contas,
  origemInicialId,
  hoje,
  open,
  onOpenChange,
}: {
  contas: ContaFinanceiraVM[];
  origemInicialId: string;
  hoje: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [origemId, setOrigemId] = useState(origemInicialId);
  const [destinoId, setDestinoId] = useState(contas.find((c) => c.id !== origemInicialId)?.id ?? "");
  const [dia, setDia] = useState(hoje);
  const [valorTexto, setValorTexto] = useState("");
  const [observacao, setObservacao] = useState("");
  const { pending, erro, setErro, enviar } = useEnvio(() => onOpenChange(false));

  function transferir() {
    const valorCentavos = textoParaCentavos(valorTexto);
    if (Number.isNaN(valorCentavos) || valorCentavos <= 0) {
      setErro("Valor inválido — use por exemplo 96 ou 1.234,56.");
      return;
    }
    enviar(() => transferirEntreContasAction({ origemId, destinoId, dia, valorCentavos, observacao }), "Transferência registrada.");
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] grid-cols-1 overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Transferir entre contas</DialogTitle>
          <DialogDescription>Sai de uma conta e entra na outra. Não é receita nem despesa: fica fora do resultado.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <Campo rotulo="De">
            <select value={origemId} onChange={(e) => setOrigemId(e.target.value)} className={CLASSE_SELECT}>
              {contas.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome}
                </option>
              ))}
            </select>
          </Campo>
          <Campo rotulo="Para">
            <select value={destinoId} onChange={(e) => setDestinoId(e.target.value)} className={CLASSE_SELECT}>
              {contas.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome}
                </option>
              ))}
            </select>
          </Campo>
          <Campo rotulo="Data">
            <Input type="date" value={dia} max={hoje} onChange={(e) => setDia(e.target.value)} />
          </Campo>
          <Campo rotulo="Valor (R$)">
            <Input value={valorTexto} onChange={(e) => setValorTexto(e.target.value)} inputMode="decimal" placeholder="Ex.: 3.000,00" />
          </Campo>
          <Campo rotulo="Observação (opcional)" className="col-span-2">
            <Input value={observacao} onChange={(e) => setObservacao(e.target.value)} placeholder="Ex.: depósito no Sicredi" />
          </Campo>
        </div>
        {erro && <p className="text-xs text-destructive">{erro}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancelar
          </Button>
          <Button onClick={transferir} disabled={pending || !origemId || !destinoId}>
            {pending ? "Registrando..." : "Transferir"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
