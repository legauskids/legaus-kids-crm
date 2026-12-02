import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { URL_BASE } from "@/lib/constants/app";
import { buscarCotacoesSimilar } from "@/lib/server/busca-similar";
import { diaBrasilia } from "@/lib/utils/brasilia";
import { campoDeTexto } from "@/lib/utils/cotacao-fornecedor";
import { escolherPreco, mesmaUnidade, mensagemResumoCotacao, type OpcoesResumo, type PrecoDaBase } from "@/lib/utils/cotacao-agente";
import type { MaoDeObraItem } from "@/lib/utils/cotacao-precificacao";

// O agente monta a cotação da calculadora (Cadastros → Cotações) com o custo
// da base de preços — pedido de 2026-12-01. Sempre no modo "por item"
// (Outros): cada linha com o seu markup e imposto, como na planilha
// Outros-Cotação. Playground e Kidplay, com a lista padrão, seguem na tela.

const SECAO_DO_AGENTE = "Itens";
const MARKUP_PADRAO = 1.9;
const IMPOSTO_PADRAO = 7;
/** Sem o número, o agente mexe na última cotação de quem pede, se for de até 1 dia atrás. */
const JANELA_ULTIMA_MS = 24 * 60 * 60 * 1000;

/** A base de preços: todos os itens com preço das cotações de fornecedores. */
export async function carregarBasePrecos(): Promise<PrecoDaBase[]> {
  const itens = await prisma.cotacaoFornecedorItem.findMany({
    where: { precoUnitarioCentavos: { not: null } },
    select: {
      descricao: true,
      observacao: true,
      unidade: true,
      precoUnitarioCentavos: true,
      cotacao: { select: { numero: true, fornecedorNome: true, data: true, validade: true } },
    },
    take: 20000,
  });
  const hoje = diaBrasilia(new Date());
  return itens.map((i) => ({
    descricao: i.descricao,
    observacao: i.observacao,
    unidade: i.unidade,
    precoUnitarioCentavos: i.precoUnitarioCentavos as number,
    fornecedor: i.cotacao.fornecedorNome,
    numero: i.cotacao.numero,
    data: diaBrasilia(i.cotacao.data),
    vencida: i.cotacao.validade !== null && diaBrasilia(i.cotacao.validade) < hoje,
  }));
}

/** Um item como o agente pediu: o produto, a quantidade e, se foi dito, o custo ou o fornecedor. */
export type ItemPedido = {
  descricao: string;
  quantidade?: number | null;
  unidade?: string | null;
  /** Em reais — só quando a pessoa disse o valor. */
  custoUnitario?: number | null;
  /** Outros jeitos de escrever o produto, pra achar na base. */
  termosBusca?: string[] | null;
  /** Usar o preço desse fornecedor. */
  fornecedor?: string | null;
  /** Só deste item (ex.: instalação sem markup = 1, sem imposto = 0). */
  markup?: number | null;
  impostoPercentual?: number | null;
};

type ItemCalculado = { nome: string; quantidade: number; custoUnitarioCentavos: number; markup?: number; impostoPercentual?: number };

/** Markup é o multiplicador da planilha (1,9); "190%" vira 1,9. */
function markupValido(v: number | null | undefined): number | undefined {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return undefined;
  return v >= 10 ? v / 100 : v;
}

function impostoValido(v: number | null | undefined): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 100 ? v : undefined;
}

/** O custo do item: o informado, ou o da base (do fornecedor pedido, se tiver); sem nenhum, 0 = sem preço. */
function calcularItem(p: ItemPedido, base: PrecoDaBase[], posicao: number, avisos: string[]): ItemCalculado | null {
  const nome = campoDeTexto(p.descricao)?.slice(0, 200);
  if (!nome) return null;
  const quantidade = typeof p.quantidade === "number" && Number.isFinite(p.quantidade) && p.quantidade > 0 ? p.quantidade : 1;
  const proprios = { markup: markupValido(p.markup), impostoPercentual: impostoValido(p.impostoPercentual) };
  if (typeof p.custoUnitario === "number" && Number.isFinite(p.custoUnitario) && p.custoUnitario > 0) {
    return { nome, quantidade, custoUnitarioCentavos: Math.round(p.custoUnitario * 100), ...proprios };
  }
  const termos = [nome, ...(p.termosBusca ?? []).filter((t) => typeof t === "string" && t.trim())];
  let preco = escolherPreco(termos, base, p.fornecedor);
  if (!preco && p.fornecedor?.trim()) {
    preco = escolherPreco(termos, base);
    if (preco) avisos.push(`Item ${posicao}: não achei "${nome}" nas cotações de ${p.fornecedor}; usei o preço de ${preco.fornecedor}.`);
  }
  if (preco && !mesmaUnidade(preco.unidade, p.unidade)) {
    avisos.push(`Item ${posicao}: o preço da base é por ${preco.unidade}, e a quantidade pedida está em ${p.unidade} — confira.`);
  }
  return { nome, quantidade, custoUnitarioCentavos: preco?.precoUnitarioCentavos ?? 0, ...proprios };
}

const INCLUIR_ITENS = { itens: { orderBy: { ordem: "asc" } } } satisfies Prisma.CotacaoInclude;
type CotacaoComItens = Prisma.CotacaoGetPayload<{ include: typeof INCLUIR_ITENS }>;

export type ResultadoCotacaoAgente = { mensagem: string; cotacaoId: string | null };

function resumir(c: CotacaoComItens, base: PrecoDaBase[], opcoes: Pick<OpcoesResumo, "cabecalho" | "avisos">): string {
  return mensagemResumoCotacao(
    { ...c, maoDeObra: c.maoDeObra as unknown as MaoDeObraItem[] },
    { base, hoje: diaBrasilia(new Date()), link: `${URL_BASE}/cadastros/cotacoes/${c.id}`, ...opcoes },
  );
}

/** "Faz uma cotação de 50 m² de piso 15mm e 3 escorregadores": cria a cotação com o custo da base; o que faltar, o resumo pede. */
export async function criarCotacaoDoAgente(input: {
  titulo: string;
  itens: ItemPedido[];
  markup?: number | null;
  impostoPercentual?: number | null;
  usuarioId: string;
}): Promise<ResultadoCotacaoAgente> {
  const base = await carregarBasePrecos();
  const avisos: string[] = [];
  const itens = input.itens.map((p, n) => calcularItem(p, base, n + 1, avisos)).filter((i): i is ItemCalculado => i !== null);
  if (!itens.length) return { mensagem: "Não entendi os itens da cotação. Me diga cada produto com a quantidade (ex.: 50 m² de piso emborrachado 15mm).", cotacaoId: null };
  const markup = markupValido(input.markup) ?? MARKUP_PADRAO;
  const impostoPercentual = impostoValido(input.impostoPercentual) ?? IMPOSTO_PADRAO;
  const cotacao = await prisma.cotacao.create({
    data: {
      tipo: "OUTROS",
      titulo: campoDeTexto(input.titulo)?.slice(0, 200) || "Cotação do agente",
      maoDeObra: [],
      criadoPorId: input.usuarioId,
      itens: { create: itens.map((i, ordem) => ({ ...i, secao: SECAO_DO_AGENTE, ordem, markup: i.markup ?? markup, impostoPercentual: i.impostoPercentual ?? impostoPercentual })) },
    },
    include: INCLUIR_ITENS,
  });
  console.log(`[cotacao-agente] nº ${cotacao.numero}: ${itens.length} item(ns), ${itens.filter((i) => !i.custoUnitarioCentavos).length} sem preço`);
  return { mensagem: resumir(cotacao, base, { cabecalho: "criada", avisos }), cotacaoId: cotacao.id };
}

/** A cotação pelo número; sem número, a última de quem pede (até 1 dia). */
async function cotacaoAlvo(usuarioId: string, numero?: number | null): Promise<CotacaoComItens | null> {
  if (numero) return prisma.cotacao.findUnique({ where: { numero }, include: INCLUIR_ITENS });
  return prisma.cotacao.findFirst({
    where: { criadoPorId: usuarioId, atualizadoEm: { gte: new Date(Date.now() - JANELA_ULTIMA_MS) } },
    orderBy: { atualizadoEm: "desc" },
    include: INCLUIR_ITENS,
  });
}

export type MudancaDeItem = {
  /** Nº do item no resumo (1, 2, 3…). */
  item: number;
  custoUnitario?: number | null;
  quantidade?: number | null;
  descricao?: string | null;
  remover?: boolean | null;
  markup?: number | null;
  impostoPercentual?: number | null;
};

/** "O item 2 custa 45", "tira o 3", "põe mais 2 bancos", "markup 2": muda e devolve o resumo atualizado. Só na cotação do modo por item. */
export async function ajustarCotacaoDoAgente(input: {
  usuarioId: string;
  numero?: number | null;
  itens?: MudancaDeItem[] | null;
  adicionarItens?: ItemPedido[] | null;
  markup?: number | null;
  impostoPercentual?: number | null;
  titulo?: string | null;
}): Promise<ResultadoCotacaoAgente> {
  const cotacao = await cotacaoAlvo(input.usuarioId, input.numero);
  if (!cotacao) return { mensagem: input.numero ? `Não achei a cotação nº ${input.numero}.` : "Não achei cotação sua de hoje — me diga o número.", cotacaoId: null };
  if (cotacao.tipo !== "OUTROS") {
    return { mensagem: `A cotação nº ${cotacao.numero} é de ${cotacao.tipo.toLowerCase()}, com a lista padrão da planilha — ajuste na tela: ${URL_BASE}/cadastros/cotacoes/${cotacao.id}`, cotacaoId: cotacao.id };
  }
  const base = await carregarBasePrecos();
  const avisos: string[] = [];
  const markupAtual = cotacao.itens[0]?.markup ?? MARKUP_PADRAO;
  const impostoAtual = cotacao.itens[0]?.impostoPercentual ?? IMPOSTO_PADRAO;
  const markup = markupValido(input.markup) ?? null;
  const impostoPercentual = impostoValido(input.impostoPercentual) ?? null;

  await prisma.$transaction(async (tx) => {
    for (const m of input.itens ?? []) {
      const atual = cotacao.itens[m.item - 1];
      if (!atual) {
        avisos.push(`Não tem item ${m.item} na cotação (vai de 1 a ${cotacao.itens.length}).`);
        continue;
      }
      if (m.remover) {
        await tx.cotacaoItem.delete({ where: { id: atual.id } });
        continue;
      }
      const dados: Prisma.CotacaoItemUpdateInput = {};
      const nome = campoDeTexto(m.descricao)?.slice(0, 200);
      if (nome && nome !== atual.nome) {
        dados.nome = nome;
        // Produto trocado sem valor dito: o preço volta a sair da base.
        if (!(typeof m.custoUnitario === "number" && m.custoUnitario > 0)) dados.custoUnitarioCentavos = escolherPreco([nome], base)?.precoUnitarioCentavos ?? 0;
      }
      if (typeof m.custoUnitario === "number" && Number.isFinite(m.custoUnitario) && m.custoUnitario >= 0) dados.custoUnitarioCentavos = Math.round(m.custoUnitario * 100);
      if (typeof m.quantidade === "number" && Number.isFinite(m.quantidade) && m.quantidade > 0) dados.quantidade = m.quantidade;
      const markupDoItem = markupValido(m.markup);
      const impostoDoItem = impostoValido(m.impostoPercentual);
      if (markupDoItem !== undefined) dados.markup = markupDoItem;
      if (impostoDoItem !== undefined) dados.impostoPercentual = impostoDoItem;
      if (Object.keys(dados).length) await tx.cotacaoItem.update({ where: { id: atual.id }, data: dados });
    }
    const novos = (input.adicionarItens ?? [])
      .map((p, n) => calcularItem(p, base, cotacao.itens.length + n + 1, avisos))
      .filter((i): i is ItemCalculado => i !== null);
    const ordem = Math.max(-1, ...cotacao.itens.map((i) => i.ordem)) + 1;
    if (novos.length) {
      await tx.cotacaoItem.createMany({
        data: novos.map((i, n) => ({ ...i, cotacaoId: cotacao.id, secao: SECAO_DO_AGENTE, ordem: ordem + n, markup: i.markup ?? markup ?? markupAtual, impostoPercentual: i.impostoPercentual ?? impostoPercentual ?? impostoAtual })),
      });
    }
    if (markup !== null || impostoPercentual !== null) {
      await tx.cotacaoItem.updateMany({ where: { cotacaoId: cotacao.id }, data: { ...(markup !== null ? { markup } : {}), ...(impostoPercentual !== null ? { impostoPercentual } : {}) } });
    }
    const titulo = campoDeTexto(input.titulo)?.slice(0, 200);
    // Sempre atualiza: é o atualizadoEm que faz desta a "última cotação" de quem pede.
    await tx.cotacao.update({ where: { id: cotacao.id }, data: titulo ? { titulo } : { atualizadoEm: new Date() } });
  });

  const atualizada = await prisma.cotacao.findUniqueOrThrow({ where: { id: cotacao.id }, include: INCLUIR_ITENS });
  return { mensagem: resumir(atualizada, base, { cabecalho: "ajustada", avisos }), cotacaoId: atualizada.id };
}

/** Resumo de uma cotação pronta (qualquer tipo): pelo número, pelo nome ou a última de quem pede. */
export async function resumoCotacaoDoAgente(input: { usuarioId: string; numero?: number | null; termo?: string | null }): Promise<ResultadoCotacaoAgente> {
  const porNome = !input.numero && input.termo?.trim() ? (await buscarCotacoesSimilar(input.termo, 1))[0] : undefined;
  const cotacao = porNome
    ? await prisma.cotacao.findUnique({ where: { id: porNome.id }, include: INCLUIR_ITENS })
    : await cotacaoAlvo(input.usuarioId, input.numero);
  if (!cotacao) return { mensagem: "Não achei essa cotação — me diga o número (está na lista de Cadastros → Cotações).", cotacaoId: null };
  return { mensagem: resumir(cotacao, await carregarBasePrecos(), { cabecalho: "resumo" }), cotacaoId: cotacao.id };
}
