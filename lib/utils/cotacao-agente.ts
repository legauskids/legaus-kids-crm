// Cotação da calculadora (Cadastros → Cotações) montada pelo agente — pedido
// de 2026-12-01: o custo de cada item sai da base de preços (os itens das
// cotações de fornecedores, cadastrados na tela, por foto/PDF ou por voz), o
// que não estiver lá o agente pergunta, e o resumo vai no WhatsApp ou no
// Telegram. Puro e testável; o banco fica em lib/server/cotacoes-agente.ts.

import { dataBR } from "./contas-pagar";
import { idadeDaCotacao, itensQueCombinam, mesmoFornecedor, normalizarBusca } from "./cotacao-fornecedor";
import { calcularCotacao, calcularItemPorItem, valorDaMaoDeObra, type MaoDeObraItem } from "./cotacao-precificacao";

/** Um item com preço da base (cotações de fornecedores). */
export type PrecoDaBase = {
  descricao: string;
  observacao: string | null;
  unidade: string | null;
  precoUnitarioCentavos: number;
  fornecedor: string;
  /** Nº da cotação de fornecedor. */
  numero: number;
  /** AAAA-MM-DD */
  data: string;
  vencida: boolean;
};

/** Parecido o bastante pra usar o preço sem perguntar: 3 de 4 palavras, e medida com número tem que bater. */
export const MINIMO_PRECO_AUTOMATICO = 0.75;

function doFornecedor(base: PrecoDaBase[], fornecedor: string): PrecoDaBase[] {
  const busca = normalizarBusca(fornecedor);
  return base.filter((p) => mesmoFornecedor(p.fornecedor, fornecedor) || normalizarBusca(p.fornecedor).includes(busca));
}

/**
 * Custo de um item pela base: entre os mais parecidos com o pedido (e
 * variações), o da cotação válida mais recente — preço vencido só se não
 * houver outro. Com fornecedor, só os dele.
 */
export function escolherPreco(termos: string[], base: PrecoDaBase[], fornecedor?: string | null): PrecoDaBase | null {
  const candidatos = fornecedor?.trim() ? doFornecedor(base, fornecedor) : base;
  const achados = itensQueCombinam(termos, candidatos, MINIMO_PRECO_AUTOMATICO);
  if (!achados.length) return null;
  const melhores = achados.filter((a) => a.pontos === achados[0].pontos).map((a) => a.item);
  return melhores.sort((a, b) => Number(a.vencida) - Number(b.vencida) || b.data.localeCompare(a.data))[0];
}

/**
 * De onde veio o custo de um item já salvo: o item da base com o nome
 * parecido e o mesmo preço (o mais recente). Sem um assim, o valor foi
 * informado. Junto, o mais barato entre os parecidos, se for menor.
 */
export function fonteDoCusto(nome: string, custoUnitarioCentavos: number, base: PrecoDaBase[]): { fonte: PrecoDaBase | null; maisBarato: PrecoDaBase | null } {
  const achados = itensQueCombinam([nome], base, MINIMO_PRECO_AUTOMATICO);
  if (!achados.length) return { fonte: null, maisBarato: null };
  const fonte = achados.filter((a) => a.item.precoUnitarioCentavos === custoUnitarioCentavos).sort((a, b) => b.item.data.localeCompare(a.item.data))[0]?.item ?? null;
  const parecidos = achados.filter((a) => a.pontos === achados[0].pontos).map((a) => a.item);
  const barato = parecidos.reduce<PrecoDaBase | null>((m, p) => (!m || p.precoUnitarioCentavos < m.precoUnitarioCentavos ? p : m), null);
  return { fonte, maisBarato: barato && custoUnitarioCentavos > 0 && barato.precoUnitarioCentavos < custoUnitarioCentavos ? barato : null };
}

/** "m²" e "m2", "un" e "unid." são a mesma unidade. */
export function mesmaUnidade(a: string | null | undefined, b: string | null | undefined): boolean {
  const n = (u: string) => normalizarBusca(u).replace(/[^a-z0-9]/g, "").replace(/^(un|und|unid|unidade|pc|pca|peca)s?$/, "un").replace(/^(m2|metro2|metroquadrado)$/, "m2");
  return !a?.trim() || !b?.trim() || n(a) === n(b);
}

export type TipoCotacaoCalculadora = "PLAYGROUND" | "KIDPLAY" | "BRINQUEDOS" | "OUTROS";

export type ItemDaCalculadora = {
  /** Liga o item à lista de serviços da mão de obra. */
  id?: string;
  /** Conta as torres do Playground (seção Torre). */
  secao?: string;
  nome: string;
  quantidade: number;
  custoUnitarioCentavos: number;
  antecipacaoIcmsPercentual: number;
  freteCentavos: number;
  instalacaoCentavos: number;
  markup: number;
  impostoPercentual: number;
};

export type CotacaoDaCalculadora = {
  numero: number;
  titulo: string;
  tipo: TipoCotacaoCalculadora;
  itens: ItemDaCalculadora[];
  maoDeObra: MaoDeObraItem[];
  markup: number;
  adicionalCentavos: number;
  instalacaoPercentual: number;
  instalacaoPorTorreCentavos?: number | null;
  freteKm: number;
  fretePrecoPorKmCentavos: number;
  impostoCentavos: number;
  impostoPercentual?: number | null;
  resultadoPercentual?: number | null;
};

/** Itens que entram na conta: em Outros, todos; nas outras (com a lista padrão da planilha), só os com quantidade. */
export function itensUsados<I extends ItemDaCalculadora>(c: { tipo: CotacaoDaCalculadora["tipo"]; itens: I[] }): I[] {
  return c.tipo === "OUTROS" ? c.itens : c.itens.filter((i) => i.quantidade > 0);
}

export type TotaisDaCotacao = {
  custoItensCentavos: number;
  vendaCentavos: number;
  impostoCentavos: number;
  lucroCentavos: number;
  percentualLucro: number;
  /** Só Playground/Kidplay/Brinquedos (resumo único do projeto). */
  maoDeObraCentavos?: number;
  instalacaoCentavos?: number;
  torres?: number;
  freteCentavos?: number;
};

/** Os totais como a tela mostra: Outros soma item por item; as outras usam o resumo único (calcularCotacao). */
export function totaisDaCotacao(c: CotacaoDaCalculadora): TotaisDaCotacao {
  if (c.tipo === "OUTROS") {
    const linhas = c.itens.map((i) => calcularItemPorItem(i));
    const soma = (f: (r: (typeof linhas)[number]) => number) => linhas.reduce((t, r) => t + f(r), 0);
    const venda = soma((r) => r.vendaCentavos);
    const lucro = soma((r) => r.lucroCentavos);
    return {
      custoItensCentavos: soma((r) => r.totalCentavos),
      vendaCentavos: venda,
      impostoCentavos: soma((r) => r.impostoCentavos),
      lucroCentavos: lucro,
      percentualLucro: venda > 0 ? (lucro / venda) * 100 : 0,
    };
  }
  const r = calcularCotacao(c);
  return {
    custoItensCentavos: r.totalMateriaisCentavos,
    vendaCentavos: r.totalCentavos,
    impostoCentavos: r.impostoCentavos,
    lucroCentavos: r.resultadoCentavos,
    percentualLucro: r.percentualLucro,
    maoDeObraCentavos: r.totalMaoDeObraCentavos,
    instalacaoCentavos: r.valorInstalacaoCentavos,
    torres: r.torres,
    freteCentavos: r.valorFreteCentavos,
  };
}

function reais(centavos: number): string {
  return (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }).replace(/\s/g, " ");
}

function numero(n: number): string {
  return n.toLocaleString("pt-BR", { maximumFractionDigits: 3 });
}

function percentual(n: number): string {
  return `${n.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
}

const MAX_ITENS_NO_RESUMO = 30;

export type OpcoesResumo = {
  base: PrecoDaBase[];
  hoje: string;
  link: string;
  cabecalho?: "criada" | "ajustada" | "resumo";
  avisos?: string[];
};

/**
 * O resumo que o agente manda (WhatsApp/Telegram): cada item com o custo e
 * de onde veio, os totais como na tela, o que falta preço (o agente pede) e o
 * link. Sem as palavras do resumo de despesa (a trava do agente as procura).
 */
export function mensagemResumoCotacao(c: CotacaoDaCalculadora, opcoes: OpcoesResumo): string {
  const nomeDoTipo = c.tipo === "OUTROS" ? "" : ` (${c.tipo.charAt(0)}${c.tipo.slice(1).toLowerCase()})`;
  const titulo = `*${c.titulo}*${nomeDoTipo}`;
  const linhas = [
    opcoes.cabecalho === "criada"
      ? `🧮 Cotação nº ${c.numero} criada — ${titulo}`
      : opcoes.cabecalho === "ajustada"
        ? `✏️ Cotação nº ${c.numero} atualizada — ${titulo}`
        : `🧮 Cotação nº ${c.numero} — ${titulo}`,
  ];
  const itens = itensUsados(c);
  const semPreco: string[] = [];
  itens.slice(0, MAX_ITENS_NO_RESUMO).forEach((i, n) => {
    const { fonte, maisBarato } = i.custoUnitarioCentavos > 0 ? fonteDoCusto(i.nome, i.custoUnitarioCentavos, opcoes.base) : { fonte: null, maisBarato: null };
    const unidade = fonte?.unidade ? ` ${fonte.unidade}` : "";
    if (i.custoUnitarioCentavos <= 0) {
      semPreco.push(`${n + 1}. ${i.nome}`);
      linhas.push(`${n + 1}. ${i.nome} — ${numero(i.quantidade)} × ❓ *sem preço*`);
      return;
    }
    linhas.push(
      `${n + 1}. ${i.nome} — ${numero(i.quantidade)}${unidade} × ${reais(i.custoUnitarioCentavos)}${fonte?.unidade ? `/${fonte.unidade}` : ""} = *${reais(Math.round(i.quantidade * i.custoUnitarioCentavos))}*`,
    );
    if (fonte) {
      const descricao = fonte.descricao.length > 60 ? `${fonte.descricao.slice(0, 59)}…` : fonte.descricao;
      const outroNome = normalizarBusca(fonte.descricao) !== normalizarBusca(i.nome) ? ` · "${descricao}"` : "";
      linhas.push(`   🏭 ${fonte.fornecedor} · ${dataBR(fonte.data)} (${idadeDaCotacao(fonte.data, opcoes.hoje)})${fonte.vencida ? " · VENCIDA" : ""}${outroNome}`);
    } else {
      linhas.push("   ✍️ valor informado");
    }
    if (maisBarato) linhas.push(`   💡 Mais barato: ${maisBarato.fornecedor}, ${reais(maisBarato.precoUnitarioCentavos)}${maisBarato.unidade ? `/${maisBarato.unidade}` : ""} (${dataBR(maisBarato.data)})`);
  });
  if (itens.length > MAX_ITENS_NO_RESUMO) linhas.push(`… e mais ${itens.length - MAX_ITENS_NO_RESUMO} itens (veja na tela).`);
  if (!itens.length) linhas.push("Sem itens ainda.");

  const t = totaisDaCotacao(c);
  linhas.push("");
  if (c.tipo === "OUTROS") {
    const markups = [...new Set(c.itens.map((i) => i.markup))];
    const impostos = [...new Set(c.itens.map((i) => i.impostoPercentual))];
    linhas.push(`💰 Custo dos itens: ${reais(t.custoItensCentavos)}`);
    linhas.push(`🏷️ Preço de venda: *${reais(t.vendaCentavos)}*${markups.length === 1 ? ` (markup ${numero(markups[0])})` : " (markup por item)"}`);
    linhas.push(`🧾 Imposto${impostos.length === 1 ? ` (${percentual(impostos[0])})` : ""}: ${reais(t.impostoCentavos)}`);
  } else {
    linhas.push(`💰 Materiais: ${reais(t.custoItensCentavos)}`);
    const maoDeObra = c.maoDeObra.map((m) => ({ label: m.label, valor: valorDaMaoDeObra(m, c.itens) })).filter((m) => m.valor > 0);
    const detalhe = maoDeObra.length > 1 ? ` (${maoDeObra.map((m) => `${m.label.replace(/^m[ãa]o de obra\s*/i, "")} ${reais(m.valor)}`).join(" · ")})` : "";
    if (t.maoDeObraCentavos) linhas.push(`👷 Mão de obra: ${reais(t.maoDeObraCentavos)}${detalhe}`);
    const peloResultado = c.resultadoPercentual != null;
    if (c.adicionalCentavos && !peloResultado) linhas.push(`➕ Adicional: ${reais(c.adicionalCentavos)}`);
    if (t.instalacaoCentavos) {
      const conta = c.instalacaoPorTorreCentavos != null ? `${numero(t.torres ?? 0)} ${t.torres === 1 ? "torre" : "torres"} × ${reais(c.instalacaoPorTorreCentavos)}` : percentual(c.instalacaoPercentual);
      linhas.push(`🔧 Instalação (${conta}): ${reais(t.instalacaoCentavos)}`);
    }
    if (t.freteCentavos) linhas.push(`🚚 Frete (${numero(c.freteKm)} km × ${reais(c.fretePrecoPorKmCentavos)}): ${reais(t.freteCentavos)}`);
    if (t.impostoCentavos) linhas.push(`🧾 Imposto${c.impostoPercentual != null ? ` (${percentual(c.impostoPercentual)})` : ""}: ${reais(t.impostoCentavos)}`);
    if (peloResultado) {
      // Playground novo: instalação, frete e imposto são custos e o preço sai do resultado desejado.
      if (c.adicionalCentavos) linhas.push(`➕ Adicional: ${reais(c.adicionalCentavos)}`);
      linhas.push(`🏷️ Total pro cliente: *${reais(t.vendaCentavos)}* (preço pra sobrar ${percentual(c.resultadoPercentual ?? 0)} líquido)`);
    } else {
      linhas.push(`🏷️ Total pro cliente: *${reais(t.vendaCentavos)}* (markup ${numero(c.markup)})`);
    }
  }
  linhas.push(`📈 Lucro: ${reais(t.lucroCentavos)} (${percentual(t.percentualLucro)})${semPreco.length ? " — sem os itens sem preço" : ""}`);

  for (const aviso of opcoes.avisos ?? []) linhas.push(`⚠️ ${aviso}`);
  if (semPreco.length) {
    linhas.push(
      "",
      `❓ Não achei preço na base de: ${semPreco.join("; ")}.`,
      'Me diga quanto custa cada um (ex.: "o item 2 custa 45 o m²") que eu completo a cotação.',
    );
  }
  linhas.push(`📂 Cadastros → Cotações: ${opcoes.link}`);
  return linhas.join("\n");
}
