import "server-only";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import type { TipoContaFinanceira } from "@prisma/client";
import { diaBrasilia, inicioDoDiaBrasilia } from "@/lib/utils/brasilia";
import { dataDoLancamento, saldoDaConta, soDigitos, validarLancamento } from "@/lib/utils/contas-financeiras";
import { gravarRateio, soltarDespesa } from "@/lib/server/conciliacao-bancaria";

// Contas da empresa (pedido do Marcos de 2026-12-21): os bancos e o caixa em
// dinheiro, com saldo, lançamento manual e transferência entre elas. O
// lançamento manual é uma TransacaoBancaria de origem MANUAL — entra na
// conciliação e no resultado como as linhas do extrato. Quando o extrato do
// banco chega com o mesmo lançamento, a importação reconhece e não duplica
// (lib/server/conciliacao-bancaria.ts → importarExtratoOfx).

export type DadosContaFinanceira = {
  nome: string;
  tipo: TipoContaFinanceira;
  banco?: string | null;
  titular?: string | null;
  cnpjTitular?: string | null;
  agencia?: string | null;
  numeroConta?: string | null;
  saldoInicialCentavos: number;
  /** "AAAA-MM-DD": o saldo inicial é o do começo desse dia. Vazio = conta todos os lançamentos. */
  saldoInicialDia?: string | null;
  ativa?: boolean;
};

function texto(valor: string | null | undefined): string | null {
  const limpo = (valor ?? "").trim().replace(/\s+/g, " ");
  return limpo || null;
}

function dadosParaGravar(dados: DadosContaFinanceira) {
  const nome = texto(dados.nome);
  if (!nome) throw new Error("Dê um nome para a conta.");
  if (nome.length > 60) throw new Error("O nome pode ter até 60 letras.");
  if (dados.tipo !== "BANCO" && dados.tipo !== "CAIXA") throw new Error("Diga se é banco ou caixa.");
  if (!Number.isInteger(dados.saldoInicialCentavos)) throw new Error("Saldo inicial inválido.");
  const cnpj = soDigitos(dados.cnpjTitular);
  if (cnpj && cnpj.length !== 14 && cnpj.length !== 11) throw new Error("O CNPJ (ou CPF) do titular precisa ter 14 (ou 11) números.");
  if (dados.saldoInicialDia) dataDoLancamento(dados.saldoInicialDia);
  const saldoInicialEm = dados.saldoInicialDia ? inicioDoDiaBrasilia(dados.saldoInicialDia) : null;
  const ehBanco = dados.tipo === "BANCO";
  return {
    nome,
    tipo: dados.tipo,
    banco: ehBanco ? texto(dados.banco) : null,
    titular: texto(dados.titular),
    cnpjTitular: cnpj,
    agencia: ehBanco ? texto(dados.agencia) : null,
    numeroConta: ehBanco ? texto(dados.numeroConta) : null,
    saldoInicialCentavos: dados.saldoInicialCentavos,
    saldoInicialEm,
    ativa: dados.ativa ?? true,
  };
}

export async function criarContaFinanceira(dados: DadosContaFinanceira) {
  const ultima = await prisma.contaFinanceira.findFirst({ orderBy: { ordem: "desc" }, select: { ordem: true } });
  return prisma.contaFinanceira.create({ data: { ...dadosParaGravar(dados), ordem: (ultima?.ordem ?? -1) + 1 } });
}

export async function atualizarContaFinanceira(id: string, dados: DadosContaFinanceira) {
  const conta = await prisma.contaFinanceira.findUnique({ where: { id }, select: { tipo: true, _count: { select: { importacoes: true } } } });
  if (!conta) throw new Error("Conta não encontrada.");
  if (conta.tipo === "BANCO" && dados.tipo === "CAIXA" && conta._count.importacoes > 0) {
    throw new Error("Essa conta já tem extrato importado — não dá para virar caixa.");
  }
  return prisma.contaFinanceira.update({ where: { id }, data: dadosParaGravar(dados) });
}

/** Todas as contas, com o saldo (saldo inicial + entradas − saídas desde o dia do saldo inicial) e o último extrato. */
export async function listarContasComSaldo() {
  const contas = await prisma.contaFinanceira.findMany({ orderBy: [{ ativa: "desc" }, { ordem: "asc" }, { nome: "asc" }] });
  return Promise.all(
    contas.map(async (c) => {
      const [somas, ultimaImportacao, ultimoLancamento, pendentes] = await Promise.all([
        prisma.transacaoBancaria.groupBy({
          by: ["tipo"],
          where: { contaId: c.id, ...(c.saldoInicialEm ? { data: { gte: c.saldoInicialEm } } : {}) },
          _sum: { valorCentavos: true },
          _count: true,
        }),
        prisma.extratoBancarioImportacao.findFirst({ where: { contaId: c.id }, orderBy: { importadoEm: "desc" }, select: { importadoEm: true, periodoFim: true } }),
        prisma.transacaoBancaria.findFirst({ where: { contaId: c.id }, orderBy: { data: "desc" }, select: { data: true } }),
        prisma.transacaoBancaria.count({ where: { contaId: c.id, status: "NAO_CONCILIADA" } }),
      ]);
      const entradas = somas.find((s) => s.tipo === "ENTRADA");
      const saidas = somas.find((s) => s.tipo === "SAIDA");
      return {
        id: c.id,
        nome: c.nome,
        tipo: c.tipo,
        banco: c.banco,
        titular: c.titular,
        cnpjTitular: c.cnpjTitular,
        agencia: c.agencia,
        numeroConta: c.numeroConta,
        ativa: c.ativa,
        saldoInicialCentavos: c.saldoInicialCentavos,
        saldoInicialDia: c.saldoInicialEm ? diaBrasilia(c.saldoInicialEm) : null,
        entradasCentavos: entradas?._sum.valorCentavos ?? 0,
        saidasCentavos: saidas?._sum.valorCentavos ?? 0,
        saldoCentavos: saldoDaConta(c.saldoInicialCentavos, [
          { tipo: "ENTRADA", valorCentavos: entradas?._sum.valorCentavos ?? 0 },
          { tipo: "SAIDA", valorCentavos: saidas?._sum.valorCentavos ?? 0 },
        ]),
        quantidadeLancamentos: (entradas?._count ?? 0) + (saidas?._count ?? 0),
        pendentesConciliacao: pendentes,
        ultimoExtratoEm: ultimaImportacao ? ultimaImportacao.importadoEm.toISOString() : null,
        extratoAteDia: ultimaImportacao?.periodoFim ? diaBrasilia(ultimaImportacao.periodoFim) : null,
        ultimoLancamentoDia: ultimoLancamento ? diaBrasilia(ultimoLancamento.data) : null,
      };
    }),
  );
}

/** Os lançamentos de uma conta, do mais novo para o mais antigo. */
export async function listarMovimentosDaConta(contaId: string, limite = 300) {
  const linhas = await prisma.transacaoBancaria.findMany({
    where: { contaId },
    orderBy: [{ data: "desc" }, { lancadaEm: "desc" }, { id: "desc" }],
    take: limite,
    select: {
      id: true,
      data: true,
      descricao: true,
      valorCentavos: true,
      tipo: true,
      status: true,
      origem: true,
      importacaoId: true,
      transferenciaId: true,
      lancadaPor: { select: { nome: true } },
      rateios: { select: { valorCentavos: true, negocio: { select: { titulo: true } }, centroCusto: { select: { nome: true } } }, orderBy: { valorCentavos: "desc" } },
      despesa: { select: { fornecedor: true } },
    },
  });
  const idsTransferencia = linhas.map((l) => l.transferenciaId).filter((id): id is string => Boolean(id));
  const outrasPontas = idsTransferencia.length
    ? await prisma.transacaoBancaria.findMany({
        where: { transferenciaId: { in: idsTransferencia }, contaId: { not: contaId } },
        select: { transferenciaId: true, conta: { select: { nome: true } } },
      })
    : [];
  const contaDaOutraPonta = new Map(outrasPontas.map((o) => [o.transferenciaId, o.conta?.nome ?? null]));
  return linhas.map((l) => ({
    id: l.id,
    dia: diaBrasilia(l.data),
    descricao: l.descricao,
    valorCentavos: l.valorCentavos,
    tipo: l.tipo,
    status: l.status,
    origem: l.origem,
    vistoNoExtrato: l.importacaoId !== null,
    transferenciaCom: l.transferenciaId ? (contaDaOutraPonta.get(l.transferenciaId) ?? null) : null,
    lancadaPorNome: l.lancadaPor?.nome ?? null,
    destinos: l.despesa ? [l.despesa.fornecedor] : l.rateios.map((r) => r.negocio?.titulo ?? r.centroCusto?.nome ?? "—"),
  }));
}

async function contaAtiva(contaId: string) {
  const conta = await prisma.contaFinanceira.findUnique({ where: { id: contaId } });
  if (!conta) throw new Error("Conta não encontrada.");
  if (!conta.ativa) throw new Error(`A conta ${conta.nome} está desativada.`);
  return conta;
}

export type DadosLancamentoManual = {
  contaId: string;
  tipo: "ENTRADA" | "SAIDA";
  dia: string;
  valorCentavos: number;
  descricao: string;
  /** Só na entrada: o negócio de onde veio o dinheiro (rateio de 100%, já conciliada). */
  negocioId?: string | null;
};

/**
 * Lançamento à mão numa conta. Entrada com negócio já entra conciliada no
 * negócio (aparece no resultado dele); sem negócio, e toda saída, fica
 * pendente na Conciliação bancária para dizer de onde é.
 */
export async function lancarNaConta(dados: DadosLancamentoManual, usuarioId: string) {
  const descricao = validarLancamento(dados, diaBrasilia(new Date()));
  if (dados.negocioId && dados.tipo !== "ENTRADA") throw new Error("O negócio vai só na entrada — a saída você classifica na Conciliação bancária.");
  await contaAtiva(dados.contaId);
  if (dados.negocioId) {
    const negocio = await prisma.negocio.findUnique({ where: { id: dados.negocioId }, select: { id: true, excluidoEm: true } });
    if (!negocio || negocio.excluidoEm) throw new Error("Negócio não encontrado.");
  }
  return prisma.$transaction(async (tx) => {
    const transacao = await tx.transacaoBancaria.create({
      data: {
        contaId: dados.contaId,
        origem: "MANUAL",
        lancadaPorId: usuarioId,
        lancadaEm: new Date(),
        data: dataDoLancamento(dados.dia),
        descricao,
        valorCentavos: dados.valorCentavos,
        tipo: dados.tipo,
      },
    });
    if (dados.negocioId) await gravarRateio(tx, transacao, [{ negocioId: dados.negocioId }], usuarioId);
    return transacao;
  });
}

export type DadosTransferencia = { origemId: string; destinoId: string; dia: string; valorCentavos: number; observacao?: string | null };

/** Dinheiro que passou de uma conta da empresa para outra: saída numa, entrada na outra, as duas fora do resultado. */
export async function transferirEntreContas(dados: DadosTransferencia, usuarioId: string) {
  if (dados.origemId === dados.destinoId) throw new Error("Escolha duas contas diferentes.");
  const [origem, destino] = await Promise.all([contaAtiva(dados.origemId), contaAtiva(dados.destinoId)]);
  const nota = texto(dados.observacao);
  validarLancamento({ tipo: "SAIDA", dia: dados.dia, valorCentavos: dados.valorCentavos, descricao: "transferência" }, diaBrasilia(new Date()));
  const comum = {
    origem: "MANUAL" as const,
    lancadaPorId: usuarioId,
    lancadaEm: new Date(),
    data: dataDoLancamento(dados.dia),
    valorCentavos: dados.valorCentavos,
    status: "TRANSFERENCIA" as const,
    conciliadaPorId: usuarioId,
    conciliadaEm: new Date(),
    transferenciaId: randomUUID(),
  };
  const sufixo = nota ? ` — ${nota}` : "";
  await prisma.transacaoBancaria.createMany({
    data: [
      { ...comum, contaId: origem.id, tipo: "SAIDA", descricao: `Transferência para ${destino.nome}${sufixo}`.slice(0, 200) },
      { ...comum, contaId: destino.id, tipo: "ENTRADA", descricao: `Transferência de ${origem.nome}${sufixo}`.slice(0, 200) },
    ],
  });
  return comum.transferenciaId;
}

/** Apaga um lançamento feito à mão (e a outra ponta, se for transferência). O que já apareceu no extrato não sai mais por aqui. */
export async function excluirLancamentoManual(transacaoId: string) {
  const transacao = await prisma.transacaoBancaria.findUnique({ where: { id: transacaoId }, select: { origem: true, transferenciaId: true } });
  if (!transacao) throw new Error("Lançamento não encontrado.");
  if (transacao.origem !== "MANUAL") throw new Error("Só dá para apagar lançamento feito à mão — o do extrato você resolve na Conciliação bancária.");
  const pontas = await prisma.transacaoBancaria.findMany({
    where: transacao.transferenciaId ? { transferenciaId: transacao.transferenciaId } : { id: transacaoId },
    select: { id: true, importacaoId: true },
  });
  if (pontas.some((p) => p.importacaoId !== null)) {
    throw new Error("Esse lançamento já apareceu no extrato do banco — não dá mais para apagar.");
  }
  await prisma.$transaction(async (tx) => {
    for (const p of pontas) await soltarDespesa(tx, p.id);
    await tx.transacaoBancaria.deleteMany({ where: { id: { in: pontas.map((p) => p.id) } } });
  });
  return pontas.length;
}

/** Contas de banco ativas, para escolher onde entra o extrato. */
export function listarContasDeBanco() {
  return prisma.contaFinanceira.findMany({ where: { ativa: true, tipo: "BANCO" }, orderBy: [{ ordem: "asc" }, { nome: "asc" }], select: { id: true, nome: true } });
}
