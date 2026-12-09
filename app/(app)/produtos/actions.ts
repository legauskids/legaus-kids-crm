"use server";

import { revalidatePath } from "next/cache";
import { requireModulo, requireUser } from "@/lib/auth/guards";
import { enviarProdutoPorWhatsApp, enviarProdutosPdfPorWhatsApp } from "@/lib/server/produto-envio";
import { salvarCatalogoLinha } from "@/lib/server/catalogo-linha";
import { adicionarFotosAplicacao, removerFotoAplicacao } from "@/lib/server/produto-aplicacao";
import type { FormatoEnvioProduto } from "@/lib/utils/produto-envio";
import {
  criarProduto,
  atualizarProduto,
  excluirProduto,
  atualizarPrecoProduto,
  aplicarPrecoEmMassa,
  atualizarFotoProduto,
  type CampoPrecoProduto,
} from "@/lib/server/produtos";
import { criarProdutoSchema, atualizarProdutoSchema } from "@/lib/validators/produto";
import { reaisParaCentavos } from "@/lib/utils/money";

export type ProdutoFormState = { error?: string; success?: boolean };

export async function criarProdutoAction(
  _prevState: ProdutoFormState,
  formData: FormData,
): Promise<ProdutoFormState> {
  await requireUser();
  const parsed = criarProdutoSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }

  const foto = formData.get("foto");
  if (foto instanceof File && foto.size > 0 && !foto.type.startsWith("image/")) {
    return { error: "O arquivo da foto precisa ser uma imagem." };
  }

  const produto = await criarProduto({
    nome: parsed.data.nome,
    codigo: parsed.data.codigo || null,
    categoria: parsed.data.categoria,
    descricao: parsed.data.descricao || null,
    imagemUrl: parsed.data.imagemUrl || null,
    valorCentavos: parsed.data.valorReais != null ? reaisParaCentavos(parsed.data.valorReais) : null,
  });

  if (foto instanceof File && foto.size > 0) {
    const buffer = Buffer.from(await foto.arrayBuffer());
    await atualizarFotoProduto(produto.id, buffer);
  }

  revalidatePath("/produtos");
  revalidatePath("/cadastros");
  return { success: true };
}

export async function atualizarProdutoAction(
  _prevState: ProdutoFormState,
  formData: FormData,
): Promise<ProdutoFormState> {
  await requireUser();
  const parsed = atualizarProdutoSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }

  await atualizarProduto(parsed.data.produtoId, {
    nome: parsed.data.nome,
    codigo: parsed.data.codigo || null,
    categoria: parsed.data.categoria,
    descricao: parsed.data.descricao || null,
    imagemUrl: parsed.data.imagemUrl || null,
    valorCentavos: parsed.data.valorReais != null ? reaisParaCentavos(parsed.data.valorReais) : null,
    ativo: parsed.data.ativo === "true",
  });

  revalidatePath("/produtos");
  revalidatePath("/cadastros");
  return { success: true };
}

export async function uploadFotoProdutoAction(
  produtoId: string,
  formData: FormData,
): Promise<{ imagemUrl: string } | { error: string }> {
  await requireUser();
  const arquivo = formData.get("foto");
  if (!(arquivo instanceof File) || arquivo.size === 0) {
    return { error: "Escolha uma foto." };
  }
  if (!arquivo.type.startsWith("image/")) {
    return { error: "O arquivo precisa ser uma imagem." };
  }

  const buffer = Buffer.from(await arquivo.arrayBuffer());
  const imagemUrl = await atualizarFotoProduto(produtoId, buffer);

  revalidatePath("/produtos");
  revalidatePath("/cadastros");
  return { imagemUrl };
}

export async function excluirProdutoAction(produtoId: string): Promise<void> {
  await requireUser();
  await excluirProduto(produtoId);
  revalidatePath("/produtos");
  revalidatePath("/cadastros");
}

const CAMPOS_PRECO_VALIDOS = new Set<CampoPrecoProduto>([
  "custoCompraCentavos",
  "freteCustoCentavos",
  "ipiPercentual",
  "outrosPercentual",
  "quantidadeReferencia",
  "markupPercentual",
  "impostoPercentual",
  "instalacaoCentavos",
]);

export async function atualizarPrecoProdutoAction(
  produtoId: string,
  campo: CampoPrecoProduto,
  valor: number | null,
): Promise<{ valorCentavos: number | null } | { error: string }> {
  await requireUser();
  if (!CAMPOS_PRECO_VALIDOS.has(campo)) {
    return { error: "Campo inválido." };
  }
  if (valor != null && !Number.isFinite(valor)) {
    return { error: "Valor inválido." };
  }

  // Sem revalidatePath aqui de propósito: a planilha já mantém o estado
  // otimista no cliente por linha editada, e um revalidate a cada blur de
  // célula fazia o Next.js reidratar a árvore de Server Components e
  // sobrescrever a edição em andamento com dado ainda não sincronizado.
  const produto = await atualizarPrecoProduto(produtoId, campo, valor);
  return { valorCentavos: produto.valorCentavos };
}

/** Renomeia direto na Lista de preços. Sem revalidatePath pelo mesmo motivo das células de preço acima. */
export async function renomearProdutoAction(produtoId: string, nome: string): Promise<{ ok: true } | { error: string }> {
  await requireUser();
  const limpo = nome.trim().replace(/\s+/g, " ");
  if (!limpo) return { error: "O nome do produto não pode ficar vazio." };
  if (limpo.length > 200) return { error: "Nome muito longo (máximo 200 caracteres)." };
  await atualizarProduto(produtoId, { nome: limpo });
  return { ok: true };
}

export async function aplicarPrecoEmMassaAction(
  categoria: string,
  campo: CampoPrecoProduto,
  valor: number | null,
): Promise<{ ok: true } | { error: string }> {
  await requireUser();
  if (!CAMPOS_PRECO_VALIDOS.has(campo)) {
    return { error: "Campo inválido." };
  }
  if (valor != null && !Number.isFinite(valor)) {
    return { error: "Valor inválido." };
  }

  await aplicarPrecoEmMassa(categoria, campo, valor);
  return { ok: true };
}

/** Manda o produto (card ou PDF) pelo WhatsApp — entra na fila do whatsapp-service. */
export async function enviarProdutoWhatsAppAction(input: {
  produtoId: string;
  telefone: string;
  formato: FormatoEnvioProduto;
  ocultarValor: boolean;
  mensagem?: string;
  nomeContato?: string;
}): Promise<{ ok: true; para: string } | { error: string }> {
  await requireModulo("produtos");
  if (input.formato !== "CARD" && input.formato !== "PDF") return { error: "Formato inválido." };
  try {
    const r = await enviarProdutoPorWhatsApp(input);
    revalidatePath("/atendimento");
    return { ok: true, para: `${r.nome} — ${r.telefoneFormatado}` };
  } catch (erro) {
    return { error: erro instanceof Error ? erro.message : "Não foi possível enviar agora." };
  }
}

/** Vários produtos selecionados num PDF só, pelo WhatsApp; catalogo = a linha, no catálogo dela. */
export async function enviarProdutosPdfWhatsAppAction(input: {
  produtoIds: string[];
  telefone: string;
  ocultarValor: boolean;
  mensagem?: string;
  nomeContato?: string;
  catalogo?: string;
}): Promise<{ ok: true; para: string } | { error: string }> {
  await requireModulo("produtos");
  try {
    const r = await enviarProdutosPdfPorWhatsApp(input);
    revalidatePath("/atendimento");
    return { ok: true, para: `${r.nome} — ${r.telefoneFormatado}` };
  } catch (erro) {
    return { error: erro instanceof Error ? erro.message : "Não foi possível enviar agora." };
  }
}

/** Catálogo da linha: a lista na ordem da tela e quem fica de fora (pedido de 2026-12-09). */
export async function salvarCatalogoLinhaAction(
  categoria: string,
  itens: { id: string; noCatalogo: boolean }[],
): Promise<{ ok: true } | { error: string }> {
  await requireModulo("produtos");
  if (!categoria.trim() || !Array.isArray(itens)) return { error: "Dados inválidos." };
  try {
    await salvarCatalogoLinha(categoria, itens.map((i) => ({ id: String(i.id), noCatalogo: Boolean(i.noCatalogo) })));
    revalidatePath("/produtos");
    revalidatePath("/cadastros");
    return { ok: true };
  } catch (erro) {
    return { error: erro instanceof Error ? erro.message : "Não foi possível salvar o catálogo." };
  }
}

/** Foto de aplicação (o produto instalado), uma por chamada pra ficar abaixo do limite de envio — 2026-12-09. */
export async function adicionarFotoAplicacaoAction(
  produtoId: string,
  formData: FormData,
): Promise<{ id: string } | { error: string }> {
  await requireModulo("produtos");
  const arquivo = formData.get("foto");
  if (!(arquivo instanceof File) || arquivo.size === 0) return { error: "Escolha uma foto." };
  if (!arquivo.type.startsWith("image/")) return { error: "O arquivo precisa ser uma imagem." };
  try {
    const { ids } = await adicionarFotosAplicacao(produtoId, [Buffer.from(await arquivo.arrayBuffer())]);
    revalidatePath("/produtos");
    revalidatePath("/cadastros");
    return { id: ids[0] };
  } catch (erro) {
    return { error: erro instanceof Error ? erro.message : "Não consegui guardar a foto." };
  }
}

export async function removerFotoAplicacaoAction(fotoId: string): Promise<{ ok: true }> {
  await requireModulo("produtos");
  await removerFotoAplicacao(fotoId);
  revalidatePath("/produtos");
  revalidatePath("/cadastros");
  return { ok: true };
}
