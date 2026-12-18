import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { URL_BASE } from "@/lib/constants/app";
import { buscarCotacoesSimilar } from "@/lib/server/busca-similar";
import { diaBrasilia } from "@/lib/utils/brasilia";
import { campoDeTexto, normalizarBusca } from "@/lib/utils/cotacao-fornecedor";
import { escolherPreco, itensUsados, mesmaUnidade, mensagemResumoCotacao, type OpcoesResumo, type PrecoDaBase } from "@/lib/utils/cotacao-agente";
import { flangeParaAjustar, type MaoDeObraItem } from "@/lib/utils/cotacao-precificacao";

// O agente monta a cotação da calculadora (Cadastros → Cotações) com o custo
// da base de preços — pedido de 2026-12-01. Sempre no modo "por item"
// (Outros): cada linha com o seu markup e imposto, como na planilha
// Outros-Cotação. Playground e Kidplay (lista padrão e resumo único) o agente
// ajusta desde 2026-12-03: linhas pelo nome, mão de obra, frete, instalação.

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
  /** Reais, na linha (só Outros). */
  frete?: number | null;
  instalacao?: number | null;
};

/** O resumo único de Playground/Kidplay/Brinquedos, como os campos da tela. Valores em reais. */
export type AjusteDoResumo = {
  adicional?: number | null;
  instalacaoPercentual?: number | null;
  /** Playground novo: reais por torre. */
  instalacaoPorTorre?: number | null;
  freteKm?: number | null;
  fretePorKm?: number | null;
  imposto?: number | null;
  /** Playground novo: o resultado líquido desejado, em % do total (o preço sai daqui). */
  resultadoPercentual?: number | null;
};

/** Linha da lista padrão pelo nome ("2 escorregadores duplos", "o coqueiro custa 400"). */
export type LinhaDaLista = { nome: string; quantidade?: number | null; custoUnitario?: number | null };

export type AjusteMaoDeObra = { nome?: string | null; valor: number };

function naoNegativo(v: number | null | undefined): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined;
}

const PALAVRAS_DA_MAO_DE_OBRA = new Set(["mao", "de", "obra", "do", "da", "o", "a"]);
const palavras = (texto: string) => normalizarBusca(texto).split(" ").filter(Boolean);

/** "Mão de obra TL" pelo pedido "a do TL"; com um campo só, é ele. */
function indiceDaMaoDeObra(lista: MaoDeObraItem[], nome: string | null | undefined): number {
  if (lista.length === 1) return 0;
  const pedido = new Set(palavras(nome ?? ""));
  return lista.findIndex((m) => {
    const chave = palavras(m.label).filter((p) => !PALAVRAS_DA_MAO_DE_OBRA.has(p));
    return chave.length > 0 && chave.every((p) => pedido.has(p));
  });
}

/** A linha da lista pelo nome: igual, senão a única que tem todas as palavras do pedido. */
function linhaPeloNome<T extends { nome: string }>(itens: T[], nome: string): T | T[] | null {
  const alvo = normalizarBusca(nome);
  const iguais = itens.filter((i) => normalizarBusca(i.nome) === alvo);
  if (iguais.length === 1) return iguais[0];
  const pedido = palavras(nome);
  const parecidas = itens.filter((i) => {
    const doItem = palavras(i.nome);
    return pedido.every((p) => doItem.some((d) => d.startsWith(p) || p.startsWith(d)));
  });
  if (parecidas.length === 1) return parecidas[0];
  return parecidas.length ? parecidas : null;
}

/**
 * "O item 2 custa 45", "tira o 3", "põe mais 2 bancos", "markup 2": muda e devolve o resumo atualizado.
 * Outros: cada linha com o seu markup, imposto, frete e instalação. Playground/Kidplay/Brinquedos
 * (pedido de 2026-12-03): linhas da lista padrão pelo nome, mão de obra e o resumo único.
 */
export async function ajustarCotacaoDoAgente(input: {
  usuarioId: string;
  numero?: number | null;
  itens?: MudancaDeItem[] | null;
  adicionarItens?: ItemPedido[] | null;
  linhas?: LinhaDaLista[] | null;
  maoDeObra?: AjusteMaoDeObra[] | null;
  resumo?: AjusteDoResumo | null;
  markup?: number | null;
  impostoPercentual?: number | null;
  titulo?: string | null;
}): Promise<ResultadoCotacaoAgente> {
  const cotacao = await cotacaoAlvo(input.usuarioId, input.numero);
  if (!cotacao) return { mensagem: input.numero ? `Não achei a cotação nº ${input.numero}.` : "Não achei cotação sua de hoje — me diga o número.", cotacaoId: null };
  const porItem = cotacao.tipo === "OUTROS";
  const base = await carregarBasePrecos();
  const avisos: string[] = [];
  const markupAtual = cotacao.itens[0]?.markup ?? MARKUP_PADRAO;
  const impostoAtual = cotacao.itens[0]?.impostoPercentual ?? IMPOSTO_PADRAO;
  const markup = markupValido(input.markup) ?? null;
  const impostoPercentual = impostoValido(input.impostoPercentual) ?? null;
  // A numeração do resumo: em Outros, todos os itens; nas outras, só os com quantidade.
  const usados = itensUsados(cotacao);
  const dadosDaCotacao: Prisma.CotacaoUpdateInput = {};
  // Na lista padrão, "põe 10 de Rede" é a linha que já existe: só ganha a quantidade.
  const linhasPedidas: LinhaDaLista[] = [...(input.linhas ?? [])];
  const itensNovos: ItemPedido[] = [];
  for (const p of input.adicionarItens ?? []) {
    const nome = campoDeTexto(p.descricao);
    if (!porItem && nome && linhaPeloNome(cotacao.itens, nome)) linhasPedidas.push({ nome, quantidade: p.quantidade ?? 1, custoUnitario: p.custoUnitario });
    else itensNovos.push(p);
  }

  if (!porItem) {
    // Desde 2026-12-18 as cotações novas têm imposto em % do total e instalação por torre (Playground);
    // as de antes seguem com imposto em reais e instalação em %.
    const impostoEmPercentual = cotacao.impostoPercentual !== null;
    const instalacaoPorTorre = cotacao.instalacaoPorTorreCentavos !== null;
    // Playground novo: o preço sai do resultado líquido desejado, não do markup.
    const peloResultado = cotacao.resultadoPercentual !== null;
    if (impostoPercentual !== null) {
      if (impostoEmPercentual) dadosDaCotacao.impostoPercentual = impostoPercentual;
      else avisos.push("Nessa cotação o imposto é um valor em reais no resumo — me diga quanto.");
    }
    if (input.itens?.some((m) => m.markup != null || m.impostoPercentual != null)) avisos.push("Nessa cotação o markup é um só, o do resumo.");
    if (input.itens?.some((m) => m.frete != null || m.instalacao != null)) avisos.push("Nessa cotação frete e instalação vão no resumo (km do frete e % da instalação).");
    if (markup !== null) {
      if (peloResultado) avisos.push(`Nessa cotação o preço sai do resultado líquido desejado (${cotacao.resultadoPercentual}%), não do markup — me diga o % de resultado.`);
      else dadosDaCotacao.markup = markup;
    }
    const r = input.resumo ?? {};
    const resultado = naoNegativo(r.resultadoPercentual);
    if (resultado !== undefined) {
      if (!peloResultado) avisos.push("Nessa cotação o preço sai do markup — me diga o markup.");
      else if (resultado + (cotacao.impostoPercentual ?? 0) >= 100) avisos.push("Resultado mais imposto chegam a 100%: não tem preço que feche.");
      else dadosDaCotacao.resultadoPercentual = resultado;
    }
    const adicional = naoNegativo(r.adicional);
    const instalacao = naoNegativo(r.instalacaoPercentual);
    const porTorre = naoNegativo(r.instalacaoPorTorre);
    const freteKm = naoNegativo(r.freteKm);
    const fretePorKm = naoNegativo(r.fretePorKm);
    const imposto = naoNegativo(r.imposto);
    if (adicional !== undefined) dadosDaCotacao.adicionalCentavos = Math.round(adicional * 100);
    if (instalacao !== undefined) {
      if (instalacaoPorTorre) avisos.push(`Nessa cotação a instalação é por torre (R$ ${((cotacao.instalacaoPorTorreCentavos ?? 0) / 100).toLocaleString("pt-BR")} cada) — me diga o valor por torre.`);
      else dadosDaCotacao.instalacaoPercentual = instalacao;
    }
    if (porTorre !== undefined) {
      if (instalacaoPorTorre) dadosDaCotacao.instalacaoPorTorreCentavos = Math.round(porTorre * 100);
      else avisos.push("Nessa cotação a instalação é um % do preço de venda — me diga o %.");
    }
    if (freteKm !== undefined) dadosDaCotacao.freteKm = freteKm;
    if (fretePorKm !== undefined) dadosDaCotacao.fretePrecoPorKmCentavos = Math.round(fretePorKm * 100);
    if (imposto !== undefined) {
      if (impostoEmPercentual) avisos.push(`Nessa cotação o imposto é ${cotacao.impostoPercentual}% do total cobrado — me diga o %.`);
      else dadosDaCotacao.impostoCentavos = Math.round(imposto * 100);
    }
    if (input.maoDeObra?.length) {
      const lista = [...(cotacao.maoDeObra as unknown as MaoDeObraItem[])];
      for (const m of input.maoDeObra) {
        const valor = naoNegativo(m.valor);
        if (valor === undefined) continue;
        const i = indiceDaMaoDeObra(lista, m.nome);
        if (i < 0) {
          avisos.push(lista.length ? `Mão de obra: diga qual — ${lista.map((x) => x.label).join(" ou ")}.` : "Essa cotação não tem campo de mão de obra.");
          continue;
        }
        lista[i] = { ...lista[i], valorCentavos: Math.round(valor * 100) };
      }
      dadosDaCotacao.maoDeObra = lista;
    }
  } else if (input.resumo && Object.values(input.resumo).some((v) => v != null)) {
    avisos.push('Na cotação por item, frete e instalação vão em cada item ("o frete do item 2 é 300").');
  } else if (input.maoDeObra?.length) {
    avisos.push("A cotação por item não tem mão de obra separada — entra como um item.");
  }

  // Regra das flanges (2026-12-18): os tubos de ligação mexidos aqui fazem a flange acompanhar (2 por tubo).
  const tubosMexidos: NonNullable<typeof cotacao>["itens"] = [];
  await prisma.$transaction(async (tx) => {
    for (const m of input.itens ?? []) {
      const atual = usados[m.item - 1];
      if (!atual) {
        avisos.push(usados.length ? `Não tem item ${m.item} na cotação (vai de 1 a ${usados.length}).` : `Não tem item ${m.item}: a cotação ainda não tem itens.`);
        continue;
      }
      if (m.remover) {
        // Na lista padrão a linha fica (só zera a quantidade); o que o agente incluiu sai.
        if (porItem || atual.secao === SECAO_DO_AGENTE) await tx.cotacaoItem.delete({ where: { id: atual.id } });
        else await tx.cotacaoItem.update({ where: { id: atual.id }, data: { quantidade: 0 } });
        tubosMexidos.push(atual);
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
      if (porItem) {
        const markupDoItem = markupValido(m.markup);
        const impostoDoItem = impostoValido(m.impostoPercentual);
        const frete = naoNegativo(m.frete);
        const instalacao = naoNegativo(m.instalacao);
        if (markupDoItem !== undefined) dados.markup = markupDoItem;
        if (impostoDoItem !== undefined) dados.impostoPercentual = impostoDoItem;
        if (frete !== undefined) dados.freteCentavos = Math.round(frete * 100);
        if (instalacao !== undefined) dados.instalacaoCentavos = Math.round(instalacao * 100);
      }
      if (Object.keys(dados).length) {
        await tx.cotacaoItem.update({ where: { id: atual.id }, data: dados });
        tubosMexidos.push(atual);
      }
    }
    for (const l of linhasPedidas) {
      if (porItem) {
        avisos.push(`"${l.nome}": na cotação por item, diga o número do item.`);
        continue;
      }
      const achada = linhaPeloNome(cotacao.itens, l.nome);
      if (!achada) {
        avisos.push(`Não achei "${l.nome}" na lista da cotação. Se for item novo, diga "inclui ${l.nome}" com a quantidade.`);
        continue;
      }
      if (Array.isArray(achada)) {
        avisos.push(`"${l.nome}" pode ser ${achada.slice(0, 5).map((i) => i.nome).join(", ")} — diga qual.`);
        continue;
      }
      const dados: Prisma.CotacaoItemUpdateInput = {};
      const quantidade = naoNegativo(l.quantidade);
      const custo = naoNegativo(l.custoUnitario);
      if (quantidade !== undefined) dados.quantidade = quantidade;
      if (custo !== undefined) dados.custoUnitarioCentavos = Math.round(custo * 100);
      if (Object.keys(dados).length) {
        await tx.cotacaoItem.update({ where: { id: achada.id }, data: dados });
        tubosMexidos.push(achada);
      }
    }
    if (!porItem && tubosMexidos.length) {
      const itensAgora = await tx.cotacaoItem.findMany({ where: { cotacaoId: cotacao.id }, select: { id: true, secao: true, nome: true, quantidade: true } });
      const ajuste = flangeParaAjustar(itensAgora, tubosMexidos);
      if (ajuste) await tx.cotacaoItem.update({ where: { id: ajuste.flange.id }, data: { quantidade: ajuste.quantidade } });
    }
    const novos = itensNovos
      .map((p, n) => calcularItem(p, base, usados.length + n + 1, avisos))
      .filter((i): i is ItemCalculado => i !== null);
    const ordem = Math.max(-1, ...cotacao.itens.map((i) => i.ordem)) + 1;
    if (novos.length) {
      await tx.cotacaoItem.createMany({
        data: novos.map((i, n) => ({
          nome: i.nome,
          quantidade: i.quantidade,
          custoUnitarioCentavos: i.custoUnitarioCentavos,
          cotacaoId: cotacao.id,
          secao: SECAO_DO_AGENTE,
          ordem: ordem + n,
          ...(porItem ? { markup: i.markup ?? markup ?? markupAtual, impostoPercentual: i.impostoPercentual ?? impostoPercentual ?? impostoAtual } : {}),
        })),
      });
    }
    if (porItem && (markup !== null || impostoPercentual !== null)) {
      await tx.cotacaoItem.updateMany({ where: { cotacaoId: cotacao.id }, data: { ...(markup !== null ? { markup } : {}), ...(impostoPercentual !== null ? { impostoPercentual } : {}) } });
    }
    const titulo = campoDeTexto(input.titulo)?.slice(0, 200);
    if (titulo) dadosDaCotacao.titulo = titulo;
    // Sempre atualiza: é o atualizadoEm que faz desta a "última cotação" de quem pede.
    await tx.cotacao.update({ where: { id: cotacao.id }, data: { ...dadosDaCotacao, atualizadoEm: new Date() } });
  });

  const atualizada = await prisma.cotacao.findUniqueOrThrow({ where: { id: cotacao.id }, include: INCLUIR_ITENS });
  return { mensagem: resumir(atualizada, base, { cabecalho: "ajustada", avisos }), cotacaoId: atualizada.id };
}

/** Apaga a cotação da calculadora (os itens vão junto). */
export async function excluirCotacaoDoAgente(numero: number): Promise<{ numero: number; titulo: string } | null> {
  const cotacao = await prisma.cotacao.findUnique({ where: { numero }, select: { id: true, numero: true, titulo: true } });
  if (!cotacao) return null;
  await prisma.cotacao.delete({ where: { id: cotacao.id } });
  return { numero: cotacao.numero, titulo: cotacao.titulo };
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
