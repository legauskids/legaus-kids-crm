// Cálculo da guia "Cotações" (Cadastros → Cotações) — reconstrução das
// planilhas de custo/margem que o Marcos já usa (Playground, Kidplay...).
// Puro — sem acesso a banco — pra poder rodar tanto no servidor quanto no
// cliente (preview instantâneo enquanto edita).

/**
 * Serviço da lista de mão de obra (pedido de 2026-12-17): o valor de cada um
 * multiplica a quantidade do item da cotação ligado a ele — "montagem do
 * patamar (assoalho), R$ 450 cada torre com patamar". Os itens da cotação são
 * só material; a mão de obra sai daqui.
 */
export type ServicoMaoDeObra = {
  id: string;
  nome: string;
  valorCentavos: number;
  itemId: string | null;
  /** Desligado não soma (ex.: pintura do escorregador, só quando é de fibra). Sem o campo: ligado. */
  ativo?: boolean;
};

/** valorCentavos é o valor avulso (digitado); a lista de serviços soma por cima. */
export type MaoDeObraItem = { label: string; valorCentavos: number; servicos?: ServicoMaoDeObra[] };

type ItemComQuantidade = { id?: string; quantidade: number };

export function quantidadeDoServico(servico: ServicoMaoDeObra, itens: ItemComQuantidade[]): number {
  if (!servico.itemId) return 0;
  return itens.find((i) => i.id === servico.itemId)?.quantidade ?? 0;
}

export function totalDoServico(servico: ServicoMaoDeObra, itens: ItemComQuantidade[]): number {
  if (servico.ativo === false) return 0;
  return Math.round(quantidadeDoServico(servico, itens) * servico.valorCentavos);
}

/** Total de uma mão de obra: o avulso mais a lista de serviços. */
export function valorDaMaoDeObra(m: MaoDeObraItem, itens: ItemComQuantidade[]): number {
  return m.valorCentavos + (m.servicos ?? []).reduce((soma, s) => soma + totalDoServico(s, itens), 0);
}

export type EntradaCotacao = {
  itens: { id?: string; quantidade: number; custoUnitarioCentavos: number }[];
  maoDeObra: MaoDeObraItem[];
  markup: number;
  adicionalCentavos: number;
  instalacaoPercentual: number;
  freteKm: number;
  fretePrecoPorKmCentavos: number;
  impostoCentavos: number;
};

export type ResultadoCotacao = {
  totalMateriaisCentavos: number;
  totalMaoDeObraCentavos: number;
  precoVendaCalculadoCentavos: number;
  precoDeVendaTotalCentavos: number;
  valorInstalacaoCentavos: number;
  precoVendaComInstalacaoCentavos: number;
  valorFreteCentavos: number;
  totalCentavos: number;
  totalDeCustosCentavos: number;
  resultadoCentavos: number;
  percentualLucro: number;
};

export function calcularCotacao(entrada: EntradaCotacao): ResultadoCotacao {
  const totalMateriaisCentavos = entrada.itens.reduce(
    (soma, item) => soma + Math.round(item.quantidade * item.custoUnitarioCentavos),
    0,
  );
  const totalMaoDeObraCentavos = entrada.maoDeObra.reduce((soma, m) => soma + valorDaMaoDeObra(m, entrada.itens), 0);

  // Preço de venda = (custo de material + mão de obra) x markup (multiplicador, ex: 1,90).
  const precoVendaCalculadoCentavos = Math.round((totalMateriaisCentavos + totalMaoDeObraCentavos) * entrada.markup);
  const precoDeVendaTotalCentavos = precoVendaCalculadoCentavos + entrada.adicionalCentavos;
  const valorInstalacaoCentavos = Math.round(precoDeVendaTotalCentavos * (entrada.instalacaoPercentual / 100));
  const precoVendaComInstalacaoCentavos = precoDeVendaTotalCentavos + valorInstalacaoCentavos;
  const valorFreteCentavos = Math.round(entrada.freteKm * entrada.fretePrecoPorKmCentavos);
  // total = valor final cobrado do cliente.
  const totalCentavos = precoVendaComInstalacaoCentavos + valorFreteCentavos;
  // custos reais (material + mão de obra + imposto + frete) — comparado
  // contra o total cobrado pra achar o resultado/margem real.
  const totalDeCustosCentavos = totalMateriaisCentavos + totalMaoDeObraCentavos + entrada.impostoCentavos + valorFreteCentavos;
  const resultadoCentavos = totalCentavos - totalDeCustosCentavos;
  const percentualLucro = totalCentavos > 0 ? (resultadoCentavos / totalCentavos) * 100 : 0;

  return {
    totalMateriaisCentavos,
    totalMaoDeObraCentavos,
    precoVendaCalculadoCentavos,
    precoDeVendaTotalCentavos,
    valorInstalacaoCentavos,
    precoVendaComInstalacaoCentavos,
    valorFreteCentavos,
    totalCentavos,
    totalDeCustosCentavos,
    resultadoCentavos,
    percentualLucro,
  };
}

// Modo "por item" (tipo OUTROS) — projetos maiores com itens variados, onde
// cada linha tem seu próprio markup/frete/instalação/imposto, em vez de um
// resumo único pro projeto inteiro (Playground/Kidplay usam calcularCotacao
// acima). Reconstrução exata da planilha "Outros-Cotação" do Marcos.

export type EntradaItemPorItem = {
  quantidade: number;
  custoUnitarioCentavos: number;
  antecipacaoIcmsPercentual: number;
  freteCentavos: number;
  instalacaoCentavos: number;
  markup: number;
  impostoPercentual: number;
};

export type ResultadoItemPorItem = {
  totalCentavos: number;
  antecipacaoIcmsCentavos: number;
  vendaCentavos: number;
  impostoCentavos: number;
  custoFinalCentavos: number;
  lucroCentavos: number;
  percentualLucro: number;
};

export function calcularItemPorItem(entrada: EntradaItemPorItem): ResultadoItemPorItem {
  const totalCentavos = Math.round(entrada.quantidade * entrada.custoUnitarioCentavos);
  // Antecipação de ICMS é um percentual sobre o Total do item (igual o
  // Imposto % é um percentual sobre a Venda).
  const antecipacaoIcmsCentavos = Math.round(totalCentavos * (entrada.antecipacaoIcmsPercentual / 100));
  // base = total do item + custos extras da linha, ANTES do markup.
  const baseCentavos = totalCentavos + antecipacaoIcmsCentavos + entrada.freteCentavos + entrada.instalacaoCentavos;
  const vendaCentavos = Math.round(baseCentavos * entrada.markup);
  const impostoCentavos = Math.round(vendaCentavos * (entrada.impostoPercentual / 100));
  const custoFinalCentavos = baseCentavos + impostoCentavos;
  const lucroCentavos = vendaCentavos - custoFinalCentavos;
  const percentualLucro = vendaCentavos > 0 ? (lucroCentavos / vendaCentavos) * 100 : 0;

  return { totalCentavos, antecipacaoIcmsCentavos, vendaCentavos, impostoCentavos, custoFinalCentavos, lucroCentavos, percentualLucro };
}
