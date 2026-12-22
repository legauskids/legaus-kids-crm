"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireModulo } from "@/lib/auth/guards";
import {
  atualizarContaFinanceira,
  criarContaFinanceira,
  excluirLancamentoManual,
  lancarNaConta,
  transferirEntreContas,
} from "@/lib/server/contas-financeiras";

// Contas e saldos (pedido do Marcos de 2026-12-21): cadastro das contas,
// lançamento à mão e transferência entre contas.

export type AcaoContaFinanceiraState = { error?: string; success?: boolean };

function mensagemDeErro(erro: unknown, padrao: string): string {
  if (typeof erro === "object" && erro !== null && "code" in erro && erro.code === "P2002") return "Já existe uma conta com esse nome.";
  if (erro instanceof z.ZodError) return padrao;
  return erro instanceof Error ? erro.message : padrao;
}

function revalidar() {
  revalidatePath("/financeiro");
}

const contaSchema = z.object({
  nome: z.string().max(200),
  tipo: z.enum(["BANCO", "CAIXA"]),
  banco: z.string().max(100).nullish(),
  titular: z.string().max(200).nullish(),
  cnpjTitular: z.string().max(30).nullish(),
  agencia: z.string().max(30).nullish(),
  numeroConta: z.string().max(40).nullish(),
  saldoInicialCentavos: z.number().int(),
  saldoInicialDia: z.string().nullish(),
  ativa: z.boolean().optional(),
});

export async function salvarContaFinanceiraAction(id: string | null, dados: z.input<typeof contaSchema>): Promise<AcaoContaFinanceiraState> {
  await requireModulo("financeiro");
  try {
    const validos = contaSchema.parse(dados);
    if (id) await atualizarContaFinanceira(id, validos);
    else await criarContaFinanceira(validos);
    revalidar();
    return { success: true };
  } catch (erro) {
    return { error: mensagemDeErro(erro, "Não consegui salvar a conta.") };
  }
}

const lancamentoSchema = z.object({
  contaId: z.string().min(1),
  tipo: z.enum(["ENTRADA", "SAIDA"]),
  dia: z.string(),
  valorCentavos: z.number().int(),
  descricao: z.string().max(500),
  negocioId: z.string().nullish(),
});

export async function lancarNaContaAction(dados: z.input<typeof lancamentoSchema>): Promise<AcaoContaFinanceiraState> {
  const user = await requireModulo("financeiro");
  try {
    await lancarNaConta(lancamentoSchema.parse(dados), user.id);
    revalidar();
    return { success: true };
  } catch (erro) {
    return { error: mensagemDeErro(erro, "Não consegui lançar.") };
  }
}

const transferenciaSchema = z.object({
  origemId: z.string().min(1),
  destinoId: z.string().min(1),
  dia: z.string(),
  valorCentavos: z.number().int(),
  observacao: z.string().max(200).nullish(),
});

export async function transferirEntreContasAction(dados: z.input<typeof transferenciaSchema>): Promise<AcaoContaFinanceiraState> {
  const user = await requireModulo("financeiro");
  try {
    await transferirEntreContas(transferenciaSchema.parse(dados), user.id);
    revalidar();
    return { success: true };
  } catch (erro) {
    return { error: mensagemDeErro(erro, "Não consegui registrar a transferência.") };
  }
}

export async function excluirLancamentoManualAction(transacaoId: string): Promise<AcaoContaFinanceiraState> {
  await requireModulo("financeiro");
  try {
    await excluirLancamentoManual(transacaoId);
    revalidar();
    return { success: true };
  } catch (erro) {
    return { error: mensagemDeErro(erro, "Não consegui apagar o lançamento.") };
  }
}
