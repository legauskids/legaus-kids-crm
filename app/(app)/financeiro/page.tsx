import Link from "next/link";
import { cn } from "@/lib/utils";
import { requireModulo } from "@/lib/auth/guards";
import { getPainelFinanceiro } from "@/lib/server/financeiro";
import { getModeloContratoAtivo, listarContratos, listarNegociosParaSeletor, CAMPOS_MODELO_CONTRATO } from "@/lib/server/contratos";
import { listImportacoes, listNegociosParaConciliacao, getPainelConciliacao } from "@/lib/server/conciliacao-bancaria";
import { candidatosDaLinha, fornecedorDaDescricao, motivoDoPar, negocioSugeridoParaEntrada } from "@/lib/utils/pares-despesa";
import {
  listContatosParaNotaFiscal,
  listNegociosParaNotaFiscal,
  listOrcamentosParaNotaFiscal,
  listNotasFiscais,
  focusNfeConfigurado,
} from "@/lib/server/nota-fiscal";
import { FinanceiroKpis } from "@/app/(app)/financeiro/financeiro-kpis";
import { FaturamentoChart } from "@/app/(app)/financeiro/faturamento-chart";
import { PipelinePosVenda } from "@/app/(app)/financeiro/pipeline-pos-venda";
import { PendenciasPosVenda } from "@/app/(app)/financeiro/pendencias-pos-venda";
import { RankingClientes } from "@/app/(app)/financeiro/ranking-clientes";
import { ContratosTab } from "@/app/(app)/financeiro/contratos-tab";
import { ConciliacaoTab } from "@/app/(app)/financeiro/conciliacao-tab";
import { NotasFiscaisTab } from "@/app/(app)/financeiro/notas-fiscais-tab";
import { SimulacaoTab } from "@/app/(app)/financeiro/simulacao-tab";
import { listSimulacoes } from "@/lib/server/simulacao-financeira";
import { listCentrosCusto, listCentrosGerais } from "@/lib/server/centros-custo";
import { listDespesas, listNegociosParaDespesa, resumoDespesas } from "@/lib/server/despesas";
import { filtroDaUrl, type FiltroDespesas } from "@/lib/utils/despesas";
import { diaBrasilia, inicioDoDiaBrasilia, somarDias } from "@/lib/utils/brasilia";
import { DespesasTab } from "@/app/(app)/financeiro/despesas-tab";
import { ContasPagarTab } from "@/app/(app)/financeiro/contas-pagar-tab";
import { listarContasPagar, listarRascunhosConta, resumoContasPagar } from "@/lib/server/contas-pagar";
import { filtroContasDaUrl, type FiltroContas } from "@/lib/utils/contas-pagar";
import { getDashboardFinanceiro, resolverPeriodoFinanceiro } from "@/lib/server/resultado-financeiro";
import { sugerirCentroCusto } from "@/lib/utils/centro-custo";
import { negociosDosAvisos } from "@/lib/server/push-bancario";
import { prisma } from "@/lib/db";
import { DashboardFinanceiroTab } from "@/app/(app)/financeiro/dashboard-financeiro-tab";
import { CentrosCustoTab } from "@/app/(app)/financeiro/centros-custo-tab";
import { ContasFinanceirasTab } from "@/app/(app)/financeiro/contas-financeiras-tab";
import { listarContasComSaldo, listarContasDeBanco, listarMovimentosDaConta } from "@/lib/server/contas-financeiras";

const ABAS = [
  { id: "visao-geral", label: "Visão geral", href: "/financeiro" },
  { id: "dashboard", label: "Dashboard financeiro", href: "/financeiro?aba=dashboard" },
  { id: "contas", label: "Contas e saldos", href: "/financeiro?aba=contas" },
  { id: "despesas", label: "Despesas", href: "/financeiro?aba=despesas" },
  { id: "contas-pagar", label: "Contas a pagar", href: "/financeiro?aba=contas-pagar" },
  { id: "conciliacao", label: "Conciliação bancária", href: "/financeiro?aba=conciliacao" },
  { id: "centros-custo", label: "Categorias e centros", href: "/financeiro?aba=centros-custo" },
  { id: "contratos", label: "Contratos", href: "/financeiro?aba=contratos" },
  { id: "notas-fiscais", label: "Notas fiscais", href: "/financeiro?aba=notas-fiscais" },
  { id: "simulacao", label: "Simulação", href: "/financeiro?aba=simulacao" },
] as const;

export default async function FinanceiroPage({
  searchParams,
}: {
  searchParams: Promise<{
    aba?: string;
    conta?: string;
    resolvidos?: string;
    filtroDespesa?: string;
    mes?: string;
    ano?: string;
    // Contas a pagar (lib/utils/contas-pagar.ts → filtroContasDaUrl).
    situacao?: string;
    de?: string;
    ate?: string;
    categoria?: string;
    centro?: string;
    fornecedor?: string;
  }>;
}) {
  await requireModulo("financeiro");
  const parametros = await searchParams;
  const { aba, resolvidos, filtroDespesa, mes, ano } = parametros;
  const abaAtual = ABAS.find((a) => a.id === aba)?.id ?? "visao-geral";

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="border-b bg-card px-6 py-3.5 shadow-xs">
        <h1 className="text-xl font-bold tracking-tight text-foreground">Financeiro</h1>
        <p className="text-sm text-muted-foreground">
          Resultado de caixa por projeto e centro de custo, despesas, contas a pagar, faturamento, conciliação bancária, contratos e notas fiscais.
        </p>
        <div className="mt-3 flex flex-wrap gap-1">
          {ABAS.map((a) => (
            <Link
              key={a.id}
              href={a.href}
              className={cn(
                "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                abaAtual === a.id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted",
              )}
            >
              {a.label}
            </Link>
          ))}
        </div>
      </div>

      {abaAtual === "dashboard" && <DashboardFinanceiroTabData mes={mes} ano={ano} />}
      {abaAtual === "contas" && <ContasFinanceirasTabData contaId={parametros.conta} />}
      {abaAtual === "despesas" && <DespesasTabData filtro={filtroDaUrl(filtroDespesa)} />}
      {abaAtual === "contas-pagar" && <ContasPagarTabData filtro={filtroContasDaUrl(parametros)} />}
      {abaAtual === "conciliacao" && <ConciliacaoTabData resolvidosTodos={resolvidos === "todos"} />}
      {abaAtual === "centros-custo" && <CentrosCustoTabData />}
      {abaAtual === "contratos" && <ContratosTabData />}
      {abaAtual === "notas-fiscais" && <NotasFiscaisTabData />}
      {abaAtual === "simulacao" && <SimulacaoTabData />}
      {abaAtual === "visao-geral" && <VisaoGeral />}
    </div>
  );
}

async function DashboardFinanceiroTabData({ mes, ano }: { mes?: string; ano?: string }) {
  const periodo = resolverPeriodoFinanceiro({ mes, ano });
  const dados = await getDashboardFinanceiro(periodo);
  return <DashboardFinanceiroTab periodo={periodo} dados={dados} />;
}

async function ContasFinanceirasTabData({ contaId }: { contaId?: string }) {
  const [contas, negocios] = await Promise.all([
    listarContasComSaldo(),
    prisma.negocio.findMany({
      select: { id: true, titulo: true, contato: { select: { nome: true } }, etapa: { select: { funil: { select: { nome: true } } } } },
      orderBy: { updatedAt: "desc" },
      take: 300,
    }),
  ]);
  const selecionada = contas.find((c) => c.id === contaId) ?? contas.find((c) => c.ativa) ?? contas[0] ?? null;
  const movimentos = selecionada ? await listarMovimentosDaConta(selecionada.id) : [];
  return (
    <ContasFinanceirasTab
      contas={contas}
      contaSelecionadaId={selecionada?.id ?? null}
      movimentos={movimentos}
      projetos={negocios.map((n) => ({ id: n.id, titulo: n.titulo, contatoNome: n.contato?.nome ?? null, funilNome: n.etapa?.funil?.nome ?? null }))}
      hoje={diaBrasilia(new Date())}
    />
  );
}

async function CentrosCustoTabData() {
  const [centros, totais, centrosGerais, despesasPorCentro] = await Promise.all([
    listCentrosCusto({ incluirInativos: true }),
    prisma.rateioTransacao.groupBy({ by: ["centroCustoId"], where: { centroCustoId: { not: null } }, _sum: { valorCentavos: true } }),
    listCentrosGerais({ incluirInativos: true }),
    prisma.despesa.groupBy({ by: ["centroGeralId"], where: { centroGeralId: { not: null } }, _count: true }),
  ]);
  const totalPorCentro = new Map(totais.map((t) => [t.centroCustoId, t._sum.valorCentavos ?? 0]));
  const quantidadePorCentroGeral = new Map(despesasPorCentro.map((d) => [d.centroGeralId, d._count]));
  return (
    <CentrosCustoTab
      centros={centros.map((c) => ({
        id: c.id,
        nome: c.nome,
        tipo: c.tipo,
        palavrasChave: c.palavrasChave,
        ativo: c.ativo,
        centroGeralPadraoId: c.centroGeralPadraoId,
        totalRateadoCentavos: totalPorCentro.get(c.id) ?? 0,
      }))}
      centrosGerais={centrosGerais.map((g) => ({ id: g.id, nome: g.nome, ativo: g.ativo, quantidadeDespesas: quantidadePorCentroGeral.get(g.id) ?? 0 }))}
    />
  );
}

async function DespesasTabData({ filtro }: { filtro: FiltroDespesas }) {
  const [despesas, resumo, categorias, centrosGerais, negocios] = await Promise.all([
    listDespesas(filtro),
    resumoDespesas(),
    listCentrosCusto(),
    listCentrosGerais(),
    listNegociosParaDespesa(),
  ]);
  return (
    <DespesasTab
      filtroAtual={filtro}
      hoje={diaBrasilia(new Date())}
      resumo={resumo}
      categorias={categorias.filter((c) => c.tipo === "DESPESA").map((c) => ({ id: c.id, nome: c.nome, centroGeralPadraoId: c.centroGeralPadraoId }))}
      centrosGerais={centrosGerais.map((g) => ({ id: g.id, nome: g.nome }))}
      projetos={negocios.map((n) => ({ id: n.id, titulo: n.titulo, contatoNome: n.contato?.nome ?? null }))}
      despesas={despesas.map((d) => ({
        id: d.id,
        dia: diaBrasilia(d.data),
        valorCentavos: d.valorCentavos,
        fornecedor: d.fornecedor,
        descricao: d.descricao,
        status: d.status,
        origem: d.origem,
        categoriaId: d.categoriaId,
        categoriaNome: d.categoria?.nome ?? null,
        centroGeralId: d.centroGeralId,
        centroGeralNome: d.centroGeral?.nome ?? null,
        negocioId: d.negocioId,
        negocioTitulo: d.negocio?.titulo ?? null,
        contatoNome: d.negocio?.contato?.nome ?? null,
        transacaoDia: d.transacao ? diaBrasilia(d.transacao.data) : null,
        transacaoDescricao: d.transacao?.descricao ?? null,
        temAnexo: d.anexoMime !== null,
        anexoMime: d.anexoMime,
        textoOriginal: d.textoOriginal,
        registradaPorNome: d.registradaPor.nome,
        contaBancaria: d.avisosBancarios[0]?.conta ?? null,
      }))}
    />
  );
}

async function ContasPagarTabData({ filtro }: { filtro: FiltroContas }) {
  const hoje = diaBrasilia(new Date());
  // listarContasPagar cria antes os meses que faltam das contas fixas — o resumo vem depois para já contar com eles.
  const contas = await listarContasPagar(filtro);
  const [rascunhos, resumo, categorias, centrosGerais, negocios] = await Promise.all([
    listarRascunhosConta(),
    resumoContasPagar(hoje),
    listCentrosCusto(),
    listCentrosGerais(),
    listNegociosParaDespesa(),
  ]);
  return (
    <ContasPagarTab
      contas={contas}
      rascunhos={rascunhos}
      resumo={resumo}
      filtro={filtro}
      hoje={hoje}
      categorias={categorias.filter((c) => c.tipo === "DESPESA").map((c) => ({ id: c.id, nome: c.nome, centroGeralPadraoId: c.centroGeralPadraoId }))}
      centrosGerais={centrosGerais.map((g) => ({ id: g.id, nome: g.nome }))}
      projetos={negocios.map((n) => ({ id: n.id, titulo: n.titulo, contatoNome: n.contato?.nome ?? null }))}
    />
  );
}

async function VisaoGeral() {
  const dados = await getPainelFinanceiro();
  return (
    <div className="flex-1 space-y-5 p-6">
      <FinanceiroKpis
        faturamentoMesAtualCentavos={dados.faturamentoMesAtualCentavos}
        variacaoPercentual={dados.variacaoPercentual}
        ticketMedioCentavos={dados.ticketMedioCentavos}
        negociosGanhosJanelaQtd={dados.negociosGanhosJanelaQtd}
        pipelinePosVendaValorTotalCentavos={dados.pipelinePosVendaValorTotalCentavos}
        pendenciasQtd={dados.pendenciasPosVenda.length}
      />

      <div className="grid gap-5 lg:grid-cols-2">
        <FaturamentoChart faturamentoPorMes={dados.faturamentoPorMes} />
        <PipelinePosVenda etapas={dados.pipelinePosVenda} />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <PendenciasPosVenda pendencias={dados.pendenciasPosVenda} />
        <RankingClientes clientes={dados.rankingClientes} />
      </div>
    </div>
  );
}

async function ContratosTabData() {
  const [modelo, contratos, negocios] = await Promise.all([
    getModeloContratoAtivo(),
    listarContratos(),
    listarNegociosParaSeletor(),
  ]);

  return (
    <ContratosTab
      modeloConteudo={modelo.conteudo}
      camposDisponiveis={CAMPOS_MODELO_CONTRATO}
      contratos={contratos.map((c) => ({
        id: c.id,
        numero: c.numero,
        status: c.status,
        criadoEm: c.criadoEm.toISOString(),
        negocioTitulo: c.negocio.titulo,
        contatoNome: c.negocio.contato?.nome ?? null,
        empresaEmissora: c.empresaEmissora,
      }))}
      negociosParaSeletor={negocios.map((n) => ({ id: n.id, titulo: n.titulo, contatoNome: n.contato?.nome ?? null }))}
    />
  );
}

async function ConciliacaoTabData({ resolvidosTodos }: { resolvidosTodos: boolean }) {
  const resolvidosDesde = resolvidosTodos ? null : inicioDoDiaBrasilia(somarDias(diaBrasilia(new Date()), -90));
  const [painel, importacoes, negocios, categorias, centrosGerais, contasDeBanco] = await Promise.all([
    getPainelConciliacao(resolvidosDesde),
    listImportacoes(),
    listNegociosParaConciliacao(),
    listCentrosCusto(),
    listCentrosGerais(),
    listarContasDeBanco(),
  ]);
  const projetos = negocios.map((n) => ({ id: n.id, titulo: n.titulo, valorCentavos: n.valorCentavos, contatoNome: n.contato?.nome ?? null }));
  // Entrada que o Marcos já disse no push do banco de qual negócio é.
  const negocioDoPush = await negociosDosAvisos(
    painel.pendentes.map((t) => ({ id: t.id, dia: diaBrasilia(t.data), valorCentavos: t.valorCentavos, tipo: t.tipo })),
  );

  type DespesaDoPainel = (typeof painel.despesas)[number];
  const despesaVM = (d: Omit<DespesaDoPainel, "dia">) => ({
    id: d.id,
    dia: diaBrasilia(d.data),
    valorCentavos: d.valorCentavos,
    fornecedor: d.fornecedor,
    origem: d.origem,
    categoriaNome: d.categoria?.nome ?? null,
    centroNome: d.negocio?.titulo ?? d.centroGeral?.nome ?? null,
    ehProjeto: Boolean(d.negocioId),
  });
  type LinhaDoPainel = (typeof painel.pendentes)[number];
  const linhaVM = (t: LinhaDoPainel) => ({
    id: t.id,
    dia: diaBrasilia(t.data),
    descricao: t.descricao,
    valorCentavos: t.valorCentavos,
    tipo: t.tipo,
    contaNome: t.conta?.nome ?? null,
    rateios: t.rateios.map((r) => ({
      id: r.id,
      valorCentavos: r.valorCentavos,
      negocioId: r.negocioId,
      negocioTitulo: r.negocio?.titulo ?? null,
      centroCustoId: r.centroCustoId,
      centroCustoNome: r.centroCusto?.nome ?? null,
      centroGeralId: r.centroGeralId,
      centroGeralNome: r.centroGeral?.nome ?? null,
    })),
  });

  return (
    <ConciliacaoTab
      resolvidosTodos={resolvidosTodos}
      contasDeBanco={contasDeBanco}
      categorias={categorias.map((c) => ({ id: c.id, nome: c.nome, tipo: c.tipo, centroGeralPadraoId: c.centroGeralPadraoId }))}
      centrosGerais={centrosGerais.map((g) => ({ id: g.id, nome: g.nome }))}
      projetos={projetos}
      pendentes={painel.pendentes.map((t) => {
        const linha = linhaVM(t);
        const rejeitadas = new Set(t.paresRejeitados.map((p) => p.despesaId));
        const candidatos = candidatosDaLinha(linha, painel.despesas, rejeitadas);
        return {
          ...linha,
          candidatos: candidatos.map((c) => ({ despesa: despesaVM(c.despesa), motivo: motivoDoPar(c, candidatos.length) })),
          sugestaoCategoriaId: sugerirCentroCusto(t.descricao, t.tipo, categorias)?.id ?? null,
          sugestaoNegocioId: negocioDoPush.get(t.id) ?? negocioSugeridoParaEntrada(linha, projetos)?.id ?? null,
          fornecedorSugerido: fornecedorDaDescricao(t.descricao),
        };
      })}
      resolvidos={painel.resolvidos.map((t) => ({
        ...linhaVM(t),
        status: t.status === "IGNORADA" || t.status === "TRANSFERENCIA" ? t.status : ("CONCILIADA" as const),
        despesa: t.despesa ? despesaVM(t.despesa) : null,
      }))}
      importacoes={importacoes.map((i) => ({
        id: i.id,
        nomeArquivo: i.nomeArquivo,
        importadoEm: i.importadoEm.toISOString(),
        importadoPorNome: i.importadoPor.nome,
        contaNome: i.conta?.nome ?? null,
        quantidadeTransacoes: i.quantidadeTransacoes,
        naoConciliadas: i._count.transacoes,
      }))}
    />
  );
}

async function NotasFiscaisTabData() {
  const [contatos, negocios, orcamentos, notasFiscais] = await Promise.all([
    listContatosParaNotaFiscal(),
    listNegociosParaNotaFiscal(),
    listOrcamentosParaNotaFiscal(),
    listNotasFiscais(),
  ]);

  return (
    <NotasFiscaisTab
      focusNfeConfigurado={focusNfeConfigurado()}
      contatos={contatos}
      negocios={negocios
        .filter((n) => n.contatoId !== null)
        .map((n) => ({ id: n.id, contatoId: n.contatoId as string, titulo: n.titulo, produto: n.produto, descricao: n.descricao, valorCentavos: n.valorCentavos }))}
      orcamentos={orcamentos
        .filter((o) => o.contatoId !== null)
        .map((o) => ({ id: o.id, contatoId: o.contatoId as string, numero: o.numero, descontoCentavos: o.descontoCentavos, itens: o.itens }))}
      notasFiscais={notasFiscais.map((n) => ({
        id: n.id,
        status: n.status,
        numero: n.numero,
        motivoRejeicao: n.motivoRejeicao,
        valorTotalCentavos: n.valorTotalCentavos,
        criadaEm: n.criadaEm.toISOString(),
        contatoNome: n.contato.nome,
        origemLabel: n.negocio ? n.negocio.titulo : n.orcamento ? `Orçamento #${String(n.orcamento.numero).padStart(4, "0")}` : null,
        temXml: n.xmlBytes !== null,
        temDanfe: n.danfeBytes !== null,
      }))}
    />
  );
}

async function SimulacaoTabData() {
  const simulacoes = await listSimulacoes();
  return (
    <SimulacaoTab
      simulacoes={simulacoes.map((s) => ({
        id: s.id,
        descricao: s.descricao,
        valorCentavos: s.valorCentavos,
        tipo: s.tipo,
        data: s.data ? s.data.toISOString() : null,
      }))}
    />
  );
}
