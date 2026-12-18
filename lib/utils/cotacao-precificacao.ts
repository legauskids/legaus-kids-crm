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

/**
 * Torres do Playground: a quantidade de "Madeira Plástica com Patamar" (cada
 * torre tem um patamar), ou seja, os itens da seção Torre com "patamar" no
 * nome — telhado, coqueiro e flor vão em cima da torre e não contam.
 */
export function quantidadeDeTorres(itens: { quantidade: number; secao?: string; nome?: string }[]): number {
  return itens.filter((i) => semAcento(i.secao) === "torre" && semAcento(i.nome).includes("patamar")).reduce((soma, i) => soma + i.quantidade, 0);
}

const semAcento = (t: string | undefined) => (t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Regra do Marcos (2026-12-18): todo tubo de ligação leva 2 flanges. */
export const FLANGES_POR_TUBO = 2;

type ItemDaConexao = { quantidade: number; secao?: string; nome?: string };

/** Tubo de ligação: "Tubo Reto" ou "Tubo Curvo" da seção Conexão (o Escorregador Tubo é descida, não conta). */
export function ehTuboDeLigacao(item: ItemDaConexao): boolean {
  return semAcento(item.secao) === "conexao" && semAcento(item.nome).startsWith("tubo");
}

export function ehFlange(item: ItemDaConexao): boolean {
  return semAcento(item.secao) === "conexao" && semAcento(item.nome).includes("flange");
}

/** Quantas flanges os tubos de ligação pedem: 2 por tubo. */
export function flangesDosTubos(itens: ItemDaConexao[]): number {
  return itens.filter(ehTuboDeLigacao).reduce((soma, i) => soma + i.quantidade, 0) * FLANGES_POR_TUBO;
}

/**
 * Mexeu num tubo de ligação: a flange (a única linha de flange da cotação) passa a ter 2 por tubo.
 * Devolve a linha da flange e a quantidade nova, ou null quando não há o que mudar.
 */
export function flangeParaAjustar<T extends ItemDaConexao & { id: string }>(itens: T[], alterados: T[]): { flange: T; quantidade: number } | null {
  if (!alterados.some(ehTuboDeLigacao)) return null;
  const flanges = itens.filter(ehFlange);
  if (flanges.length !== 1) return null;
  const quantidade = flangesDosTubos(itens);
  return flanges[0].quantidade === quantidade ? null : { flange: flanges[0], quantidade };
}

export type EntradaCotacao = {
  itens: { id?: string; quantidade: number; custoUnitarioCentavos: number; secao?: string; nome?: string }[];
  maoDeObra: MaoDeObraItem[];
  markup: number;
  adicionalCentavos: number;
  instalacaoPercentual: number;
  /** Com valor (Playground, desde 2026-12-18): instalação = torres × este valor, no lugar do %. */
  instalacaoPorTorreCentavos?: number | null;
  freteKm: number;
  fretePrecoPorKmCentavos: number;
  /** Imposto digitado em reais (cotações de antes de 2026-12-18). */
  impostoCentavos: number;
  /** Com valor: imposto = este % do total cobrado do cliente, no lugar do digitado. */
  impostoPercentual?: number | null;
  /**
   * Com valor (Playground, desde 2026-12-18): o preço sai daqui, não do markup —
   * sobra este % do total depois de todas as despesas (material, mão de obra,
   * instalação, frete e imposto). A instalação vira custo, não cobrança à parte.
   */
  resultadoPercentual?: number | null;
};

export type ResultadoCotacao = {
  totalMateriaisCentavos: number;
  totalMaoDeObraCentavos: number;
  precoVendaCalculadoCentavos: number;
  precoDeVendaTotalCentavos: number;
  /** Torres contadas (só usado na instalação por torre). */
  torres: number;
  valorInstalacaoCentavos: number;
  precoVendaComInstalacaoCentavos: number;
  valorFreteCentavos: number;
  totalCentavos: number;
  /** O imposto que entra nos custos: o % do total, ou o digitado. */
  impostoCentavos: number;
  totalDeCustosCentavos: number;
  resultadoCentavos: number;
  percentualLucro: number;
  /** Só no preço pelo resultado: o preço calculado ÷ (material + mão de obra), pra comparar com o markup antigo. */
  markupEquivalente: number | null;
  /** Só no preço pelo resultado: resultado + imposto (+ instalação em %) chegam a 100% e não há preço que feche. */
  resultadoImpossivel: boolean;
};

export function calcularCotacao(entrada: EntradaCotacao): ResultadoCotacao {
  const totalMateriaisCentavos = entrada.itens.reduce(
    (soma, item) => soma + Math.round(item.quantidade * item.custoUnitarioCentavos),
    0,
  );
  const totalMaoDeObraCentavos = entrada.maoDeObra.reduce((soma, m) => soma + valorDaMaoDeObra(m, entrada.itens), 0);
  if (entrada.resultadoPercentual != null) return calcularPeloResultado(entrada, totalMateriaisCentavos, totalMaoDeObraCentavos);

  // Preço de venda = (custo de material + mão de obra) x markup (multiplicador, ex: 1,90).
  const precoVendaCalculadoCentavos = Math.round((totalMateriaisCentavos + totalMaoDeObraCentavos) * entrada.markup);
  const precoDeVendaTotalCentavos = precoVendaCalculadoCentavos + entrada.adicionalCentavos;
  const torres = quantidadeDeTorres(entrada.itens);
  const valorInstalacaoCentavos =
    entrada.instalacaoPorTorreCentavos != null
      ? Math.round(torres * entrada.instalacaoPorTorreCentavos)
      : Math.round(precoDeVendaTotalCentavos * (entrada.instalacaoPercentual / 100));
  const precoVendaComInstalacaoCentavos = precoDeVendaTotalCentavos + valorInstalacaoCentavos;
  const valorFreteCentavos = Math.round(entrada.freteKm * entrada.fretePrecoPorKmCentavos);
  // total = valor final cobrado do cliente.
  const totalCentavos = precoVendaComInstalacaoCentavos + valorFreteCentavos;
  // Imposto sobre o que o cliente paga (a nota): o % do total, ou o digitado.
  const impostoCentavos = entrada.impostoPercentual != null ? Math.round(totalCentavos * (entrada.impostoPercentual / 100)) : entrada.impostoCentavos;
  // custos reais (material + mão de obra + imposto + frete) — comparado
  // contra o total cobrado pra achar o resultado/margem real.
  const totalDeCustosCentavos = totalMateriaisCentavos + totalMaoDeObraCentavos + impostoCentavos + valorFreteCentavos;
  const resultadoCentavos = totalCentavos - totalDeCustosCentavos;
  const percentualLucro = totalCentavos > 0 ? (resultadoCentavos / totalCentavos) * 100 : 0;

  return {
    totalMateriaisCentavos,
    totalMaoDeObraCentavos,
    precoVendaCalculadoCentavos,
    precoDeVendaTotalCentavos,
    torres,
    valorInstalacaoCentavos,
    precoVendaComInstalacaoCentavos,
    valorFreteCentavos,
    totalCentavos,
    impostoCentavos,
    totalDeCustosCentavos,
    resultadoCentavos,
    percentualLucro,
    markupEquivalente: null,
    resultadoImpossivel: false,
  };
}

/**
 * Preço pelo resultado líquido (pedido de 2026-12-18: "a instalação é custo
 * meu e deve sobrar 30% líquido, descontando todas as despesas").
 *   custos  = material + mão de obra + instalação + frete + imposto
 *   imposto = imposto% × total
 *   total − custos = resultado% × total
 * logo  total = (material + mão de obra + instalação + frete) ÷ (1 − resultado% − imposto%).
 * O adicional mexe no total depois (desconto negativo, arredondamento) e o
 * resultado mostra o efeito.
 */
function calcularPeloResultado(entrada: EntradaCotacao, totalMateriaisCentavos: number, totalMaoDeObraCentavos: number): ResultadoCotacao {
  const torres = quantidadeDeTorres(entrada.itens);
  const valorFreteCentavos = Math.round(entrada.freteKm * entrada.fretePrecoPorKmCentavos);
  // Instalação por torre é valor fixo; a de % (cotação sem o valor por torre) é % do total, como o imposto.
  const instalacaoFixaCentavos = entrada.instalacaoPorTorreCentavos != null ? Math.round(torres * entrada.instalacaoPorTorreCentavos) : 0;
  const instalacaoFracao = entrada.instalacaoPorTorreCentavos != null ? 0 : entrada.instalacaoPercentual / 100;
  const impostoFixoCentavos = entrada.impostoPercentual != null ? 0 : entrada.impostoCentavos;
  const impostoFracao = entrada.impostoPercentual != null ? entrada.impostoPercentual / 100 : 0;

  const custosFixosCentavos = totalMateriaisCentavos + totalMaoDeObraCentavos + instalacaoFixaCentavos + valorFreteCentavos + impostoFixoCentavos;
  const divisor = 1 - (entrada.resultadoPercentual ?? 0) / 100 - impostoFracao - instalacaoFracao;
  const resultadoImpossivel = divisor <= 0;
  const precoVendaCalculadoCentavos = resultadoImpossivel ? 0 : Math.round(custosFixosCentavos / divisor);
  const totalCentavos = precoVendaCalculadoCentavos + entrada.adicionalCentavos;

  const valorInstalacaoCentavos = instalacaoFixaCentavos + Math.round(totalCentavos * instalacaoFracao);
  const impostoCentavos = impostoFixoCentavos + Math.round(totalCentavos * impostoFracao);
  const totalDeCustosCentavos = totalMateriaisCentavos + totalMaoDeObraCentavos + valorInstalacaoCentavos + valorFreteCentavos + impostoCentavos;
  const resultadoCentavos = totalCentavos - totalDeCustosCentavos;
  const baseDoMarkup = totalMateriaisCentavos + totalMaoDeObraCentavos;

  return {
    totalMateriaisCentavos,
    totalMaoDeObraCentavos,
    precoVendaCalculadoCentavos,
    precoDeVendaTotalCentavos: totalCentavos,
    torres,
    valorInstalacaoCentavos,
    // Instalação e frete já estão dentro do preço: nada é somado por fora.
    precoVendaComInstalacaoCentavos: totalCentavos,
    valorFreteCentavos,
    totalCentavos,
    impostoCentavos,
    totalDeCustosCentavos,
    resultadoCentavos,
    percentualLucro: totalCentavos > 0 ? (resultadoCentavos / totalCentavos) * 100 : 0,
    markupEquivalente: baseDoMarkup > 0 && !resultadoImpossivel ? precoVendaCalculadoCentavos / baseDoMarkup : null,
    resultadoImpossivel,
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
