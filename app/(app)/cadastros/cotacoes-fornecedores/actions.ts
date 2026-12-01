"use server";

import { revalidatePath } from "next/cache";
import { requireModulo } from "@/lib/auth/guards";
import { excluirCotacaoFornecedor, salvarCotacaoFornecedorManual } from "@/lib/server/cotacoes-fornecedores";
import { validarCotacaoManual, type CotacaoManual } from "@/lib/utils/cotacao-fornecedor";

/** Aba Cotações de fornecedores (Cadastros): apagar, com itens e arquivos. */
export async function excluirCotacaoFornecedorAction(id: string): Promise<{ error?: string }> {
  await requireModulo("contatos");
  try {
    await excluirCotacaoFornecedor(id);
  } catch {
    return { error: "Não consegui apagar — atualize a tela e tente de novo." };
  }
  revalidatePath("/cadastros");
  return {};
}

/** Cadastrar preços de fornecedor na mão, ou editar uma cotação já salva (a base de preços do agente). */
export async function salvarCotacaoFornecedorAction(id: string | null, cotacao: CotacaoManual): Promise<{ error?: string; numero?: number }> {
  const user = await requireModulo("contatos");
  const validada = validarCotacaoManual(cotacao);
  if ("erro" in validada) return { error: validada.erro };
  try {
    const salva = await salvarCotacaoFornecedorManual({ id, dados: validada.dados, usuarioId: user.id });
    revalidatePath("/cadastros");
    return { numero: salva.numero };
  } catch (erro) {
    return { error: erro instanceof Error ? erro.message : "Não consegui salvar — tente de novo." };
  }
}
