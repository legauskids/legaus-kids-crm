import "server-only";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import type { TipoCotacao } from "@prisma/client";
import { normalizarBusca } from "@/lib/utils/cotacao-fornecedor";
import type { MaoDeObraItem, ServicoMaoDeObra } from "@/lib/utils/cotacao-precificacao";

type ItemPadrao = { secao: string; nome: string; custoUnitarioCentavos: number };

// Itens e seções padrão reconstruídos das planilhas que o Marcos já usa
// (Playground-Cotação e Kidplay-Cotação) — servem de ponto de partida
// editável pra uma cotação nova; nada aqui é fixo, dá pra editar, apagar ou
// inserir linha depois. Brinquedos e Outros ainda não têm planilha de
// referência — começam vazios até o Marcos mandar.
const ITENS_PADRAO: Record<TipoCotacao, ItemPadrao[]> = {
  PLAYGROUND: [
    { secao: "Torre", nome: "Madeira Plástica com Patamar", custoUnitarioCentavos: 150000 },
    { secao: "Torre", nome: "Telhado com Ferro", custoUnitarioCentavos: 80000 },
    { secao: "Torre", nome: "Coqueiro", custoUnitarioCentavos: 38000 },
    { secao: "Torre", nome: "Flor", custoUnitarioCentavos: 38000 },
    { secao: "Conexão", nome: "Tubo Reto", custoUnitarioCentavos: 150000 },
    { secao: "Conexão", nome: "Tubo Curvo", custoUnitarioCentavos: 90000 },
    { secao: "Conexão", nome: "Flange Unidade", custoUnitarioCentavos: 39441 },
    { secao: "Conexão", nome: "Ponte Reta", custoUnitarioCentavos: 135000 },
    { secao: "Conexão", nome: "Ponte Positiva", custoUnitarioCentavos: 120000 },
    { secao: "Conexão", nome: "Disco", custoUnitarioCentavos: 0 },
    { secao: "Conexão", nome: "Ponte Negativa", custoUnitarioCentavos: 120000 },
    { secao: "Subidas", nome: "Escada Normal", custoUnitarioCentavos: 56880 },
    { secao: "Subidas", nome: "Escalada", custoUnitarioCentavos: 121954 },
    { secao: "Subidas", nome: "Corda", custoUnitarioCentavos: 55152 },
    { secao: "Subidas", nome: "Espiral", custoUnitarioCentavos: 35712 },
    { secao: "Descidas", nome: "Escorregador Duplo Ondulado", custoUnitarioCentavos: 0 },
    { secao: "Descidas", nome: "Escorregador Simples", custoUnitarioCentavos: 109680 },
    { secao: "Descidas", nome: "Escorregador Duplo", custoUnitarioCentavos: 217680 },
    { secao: "Descidas", nome: "Escorregador Curvo", custoUnitarioCentavos: 0 },
    { secao: "Descidas", nome: "Escorregador Tubo", custoUnitarioCentavos: 295000 },
    { secao: "Descidas", nome: "Bombeiro", custoUnitarioCentavos: 31376 },
    { secao: "Descidas", nome: "Caracol", custoUnitarioCentavos: 450000 },
    // Pedido de 2026-12-18: "Aberta Metálica" virou Pegador Curvo (par),
    // "Fechada Metálica" virou Grade Pequena, e entrou o Pegador Reto (fica
    // sobre os escorregadores). Balanço 3 Lugares saiu.
    { secao: "Proteções", nome: "Pegador Curvo (par)", custoUnitarioCentavos: 7500 },
    { secao: "Proteções", nome: "Grade Pequena", custoUnitarioCentavos: 12000 },
    { secao: "Proteções", nome: "Pegador Reto", custoUnitarioCentavos: 7500 },
    { secao: "Opcionais", nome: "Jogo da Velha", custoUnitarioCentavos: 68494 },
    { secao: "Opcionais", nome: "Balanço 1 Lugar", custoUnitarioCentavos: 132000 },
    { secao: "Opcionais", nome: "Balanço 2 Lugares", custoUnitarioCentavos: 180000 },
  ],
  KIDPLAY: [
    { secao: "Estrutura", nome: "Barra de Ferro", custoUnitarioCentavos: 12500 },
    { secao: "Estrutura", nome: "Isotubos", custoUnitarioCentavos: 2500 },
    { secao: "Estrutura", nome: "Conexões", custoUnitarioCentavos: 2750 },
    { secao: "Estrutura", nome: "Tubos Hidrófuro", custoUnitarioCentavos: 15000 },
    { secao: "Estrutura", nome: "Rede", custoUnitarioCentavos: 2000 },
    { secao: "Estrutura", nome: "Presilhas Milheiro", custoUnitarioCentavos: 30000 },
    { secao: "Patamar", nome: "MDF", custoUnitarioCentavos: 28000 },
    { secao: "Patamar", nome: "Lona Patamar", custoUnitarioCentavos: 3900 },
    { secao: "Patamar", nome: "Espuma", custoUnitarioCentavos: 1500 },
    { secao: "Obstáculos", nome: "Túnel de Fitas", custoUnitarioCentavos: 60000 },
    { secao: "Obstáculos", nome: "Túnel de Elástico", custoUnitarioCentavos: 50000 },
    { secao: "Obstáculos", nome: "Soção", custoUnitarioCentavos: 10000 },
    { secao: "Obstáculos", nome: "Floresta", custoUnitarioCentavos: 10000 },
    { secao: "Obstáculos", nome: "Morrinho", custoUnitarioCentavos: 20000 },
    { secao: "Obstáculos", nome: "Pirâmide", custoUnitarioCentavos: 20000 },
    { secao: "Obstáculos", nome: "Parede", custoUnitarioCentavos: 20000 },
    { secao: "Obstáculos", nome: "Rolinho", custoUnitarioCentavos: 15000 },
    { secao: "Obstáculos", nome: "Túnel de Ligação", custoUnitarioCentavos: 30000 },
    { secao: "Descidas", nome: "Escorregador Duplo Pequeno", custoUnitarioCentavos: 0 },
    { secao: "Descidas", nome: "Escorregador Simples Pequeno", custoUnitarioCentavos: 30000 },
    { secao: "Descidas", nome: "Escorregador Duplo Grande", custoUnitarioCentavos: 169800 },
    { secao: "Descidas", nome: "Escorregador Simples Grande", custoUnitarioCentavos: 80000 },
    { secao: "Descidas", nome: "Escorregador Tubo Curvas", custoUnitarioCentavos: 100000 },
    { secao: "Opcionais", nome: "Saco 500 Bolinhas", custoUnitarioCentavos: 30000 },
    { secao: "Opcionais", nome: "Cama Elástica", custoUnitarioCentavos: 150000 },
    { secao: "Opcionais", nome: "Jogo da Velha", custoUnitarioCentavos: 0 },
    { secao: "Opcionais", nome: "Bolha Acrílica", custoUnitarioCentavos: 150000 },
  ],
  BRINQUEDOS: [],
  OUTROS: [],
};

const MAO_DE_OBRA_PADRAO: Record<TipoCotacao, string[]> = {
  PLAYGROUND: ["Mão de obra TL/Leandro"],
  KIDPLAY: ["Mão de obra TL", "Mão de obra Estofador"],
  BRINQUEDOS: ["Mão de obra"],
  // OUTROS não usa resumo compartilhado — cada item calcula seu próprio
  // markup/frete/instalação/imposto (ver calcularItemPorItem).
  OUTROS: [],
};

/** `item`: o nome do item da cotação (ou os nomes, com os antigos, pras cotações de antes da troca). */
type ServicoPadrao = { nome: string; valorCentavos: number; item: string | string[]; ativo?: false };

const ESCORREGADORES_PINTADOS = [
  "Escorregador Duplo Ondulado",
  "Escorregador Simples",
  "Escorregador Duplo",
  "Escorregador Curvo",
  "Escorregador Tubo",
  "Caracol",
];

// Lista de serviços de cada mão de obra (pedido de 2026-12-17; valores da
// TL/Leandro passados pelo Marcos em 2026-12-18): cada serviço multiplica a
// quantidade do item da cotação ligado a ele. Copiada pra cada cotação nova,
// como os itens; depois dá pra mudar na própria cotação (clicando na mão de
// obra), sem mexer nas outras. Item sem serviço aqui não tem mão de obra
// (Coqueiro, Flor, tubos, flange, disco).
const SERVICOS_PADRAO: Partial<Record<TipoCotacao, Record<string, ServicoPadrao[]>>> = {
  PLAYGROUND: {
    "Mão de obra TL/Leandro": [
      // Torre
      { nome: "Patamar assoalho", valorCentavos: 45000, item: "Madeira Plástica com Patamar" },
      { nome: "Patamar telhado", valorCentavos: 20000, item: "Telhado com Ferro" },
      // Conexão
      { nome: "Montagem de ponte", valorCentavos: 100000, item: "Ponte Reta" },
      { nome: "Montagem de ponte", valorCentavos: 100000, item: "Ponte Positiva" },
      { nome: "Montagem de ponte", valorCentavos: 100000, item: "Ponte Negativa" },
      // Subidas
      { nome: "Montagem de subida", valorCentavos: 40000, item: "Escada Normal" },
      { nome: "Montagem de subida", valorCentavos: 40000, item: "Escalada" },
      { nome: "Montagem de subida", valorCentavos: 40000, item: "Corda" },
      { nome: "Montagem da escada espiral", valorCentavos: 110000, item: "Espiral" },
      // Descidas
      { nome: "Patamar caracol (fabricado pela TL)", valorCentavos: 45000, item: "Caracol" },
      { nome: "Grade do caracol", valorCentavos: 35000, item: "Caracol" },
      { nome: "Descida de bombeiro", valorCentavos: 10000, item: "Bombeiro" },
      // Pintura só no escorregador de fibra (rotomoldado não leva): começa
      // desligada, e liga na cotação o do escorregador que for de fibra.
      ...ESCORREGADORES_PINTADOS.map((item): ServicoPadrao => ({ nome: "Pintura do escorregador (só fibra)", valorCentavos: 7000, item, ativo: false })),
      // Proteções
      { nome: "Grade pequena", valorCentavos: 15000, item: ["Grade Pequena", "Fechada Metálica"] },
      { nome: "Pegador curvo (par)", valorCentavos: 7500, item: ["Pegador Curvo (par)", "Aberta Metálica"] },
      { nome: "Pegador reto", valorCentavos: 5000, item: "Pegador Reto" },
      // Opcionais
      { nome: "Jogo da velha", valorCentavos: 20000, item: "Jogo da Velha" },
      { nome: "Balanço 1 lugar: pé, suporte, 1 pêndulo", valorCentavos: 55000, item: "Balanço 1 Lugar" },
      { nome: "Balanço 2 lugares: pé, suporte, 2 pêndulos", valorCentavos: 75000, item: "Balanço 2 Lugares" },
    ],
  },
};

/** Mãos de obra deste tipo que têm lista padrão (o botão "Usar a lista padrão" aparece nelas). */
export function maosDeObraComListaPadrao(tipo: TipoCotacao): string[] {
  return Object.keys(SERVICOS_PADRAO[tipo] ?? {});
}

/** A lista padrão ligada aos itens desta cotação, pelo nome do item; serviço de item que a cotação não tem fica de fora. */
function servicosPadrao(tipo: TipoCotacao, label: string, itens: { id: string; nome: string }[]): ServicoMaoDeObra[] {
  return (SERVICOS_PADRAO[tipo]?.[label] ?? []).flatMap((s) => {
    const nomes = (Array.isArray(s.item) ? s.item : [s.item]).map(normalizarBusca);
    const item = itens.find((i) => nomes.includes(normalizarBusca(i.nome)));
    if (!item) return [];
    return [{ id: randomUUID(), nome: s.nome, valorCentavos: s.valorCentavos, itemId: item.id, ativo: s.ativo ?? true }];
  });
}

// Pedido de 2026-12-18: instalação do Playground por torre (R$ 700 cada, custo
// da Legaus), imposto em % do total cobrado (7%, editável) nas cotações de
// resumo único e, no Playground, preço calculado pra sobrar 30% líquido.
const INSTALACAO_POR_TORRE_PADRAO_CENTAVOS: Partial<Record<TipoCotacao, number>> = { PLAYGROUND: 70000 };
const IMPOSTO_PERCENTUAL_PADRAO = 7;
const RESULTADO_PERCENTUAL_PADRAO: Partial<Record<TipoCotacao, number>> = { PLAYGROUND: 30 };

export const TITULO_PADRAO: Record<TipoCotacao, string> = {
  PLAYGROUND: "Nova cotação de Playground",
  KIDPLAY: "Nova cotação de Kidplay",
  BRINQUEDOS: "Nova cotação de Brinquedos",
  OUTROS: "Nova cotação de projeto",
};

// Tipos que usam cálculo por item (cada linha com seu próprio markup, em vez
// de um resumo único pro projeto) — ver calcularItemPorItem.
export const TIPOS_POR_ITEM: TipoCotacao[] = ["OUTROS"];

export async function criarCotacao(tipo: TipoCotacao, criadoPorId: string) {
  const itensPadrao = ITENS_PADRAO[tipo];
  const maoDeObra: MaoDeObraItem[] = MAO_DE_OBRA_PADRAO[tipo].map((label) => ({ label, valorCentavos: 0 }));

  const cotacao = await prisma.cotacao.create({
    data: {
      tipo,
      titulo: TITULO_PADRAO[tipo],
      maoDeObra,
      instalacaoPorTorreCentavos: INSTALACAO_POR_TORRE_PADRAO_CENTAVOS[tipo] ?? null,
      // Outros calcula o imposto em cada item (impostoPercentual da linha).
      impostoPercentual: TIPOS_POR_ITEM.includes(tipo) ? null : IMPOSTO_PERCENTUAL_PADRAO,
      resultadoPercentual: RESULTADO_PERCENTUAL_PADRAO[tipo] ?? null,
      itens: {
        create: itensPadrao.map((item, ordem) => ({
          secao: item.secao,
          nome: item.nome,
          quantidade: 0,
          custoUnitarioCentavos: item.custoUnitarioCentavos,
          ordem,
        })),
      },
      criadoPorId,
    },
    include: { itens: { select: { id: true, nome: true } } },
  });
  // A lista de serviços liga pelo id do item, que só existe depois de criado.
  if (maosDeObraComListaPadrao(tipo).length) {
    const comLista = maoDeObra.map((m) => {
      const servicos = servicosPadrao(tipo, m.label, cotacao.itens);
      return servicos.length ? { ...m, servicos } : m;
    });
    await prisma.cotacao.update({ where: { id: cotacao.id }, data: { maoDeObra: comLista } });
  }
  return cotacao;
}

export function listarCotacoes(tipo?: TipoCotacao) {
  return prisma.cotacao.findMany({
    where: tipo ? { tipo } : undefined,
    select: {
      id: true,
      numero: true,
      tipo: true,
      titulo: true,
      criadoEm: true,
      atualizadoEm: true,
      criadoPor: { select: { nome: true } },
      _count: { select: { itens: true } },
    },
    orderBy: { criadoEm: "desc" },
  });
}

export function buscarCotacaoPorId(id: string) {
  return prisma.cotacao.findUnique({
    where: { id },
    include: {
      itens: { orderBy: { ordem: "asc" } },
      criadoPor: { select: { nome: true } },
    },
  });
}

export async function atualizarTituloCotacao(id: string, titulo: string): Promise<void> {
  await prisma.cotacao.update({ where: { id }, data: { titulo } });
}

export type CampoResumoCotacao =
  | "markup"
  | "adicionalCentavos"
  | "instalacaoPercentual"
  | "instalacaoPorTorreCentavos"
  | "freteKm"
  | "fretePrecoPorKmCentavos"
  | "impostoCentavos"
  | "impostoPercentual"
  | "resultadoPercentual";

export async function atualizarCampoResumoCotacao(id: string, campo: CampoResumoCotacao, valor: number): Promise<void> {
  await prisma.cotacao.update({ where: { id }, data: { [campo]: valor } });
}

export async function atualizarMaoDeObraCotacao(id: string, indice: number, valorCentavos: number): Promise<void> {
  const cotacao = await prisma.cotacao.findUniqueOrThrow({ where: { id }, select: { maoDeObra: true } });
  const maoDeObra = cotacao.maoDeObra as unknown as MaoDeObraItem[];
  if (!maoDeObra[indice]) return;
  maoDeObra[indice] = { ...maoDeObra[indice], valorCentavos };
  await prisma.cotacao.update({ where: { id }, data: { maoDeObra } });
}

/** Troca a lista de serviços de uma mão de obra (a tela manda a lista inteira a cada mudança). */
export async function salvarServicosMaoDeObra(id: string, indice: number, servicos: ServicoMaoDeObra[]): Promise<void> {
  const cotacao = await prisma.cotacao.findUniqueOrThrow({ where: { id }, select: { maoDeObra: true, itens: { select: { id: true } } } });
  const maoDeObra = cotacao.maoDeObra as unknown as MaoDeObraItem[];
  if (!maoDeObra[indice]) return;
  const idsDosItens = new Set(cotacao.itens.map((i) => i.id));
  const limpos = servicos.slice(0, 200).map((s) => ({
    id: typeof s.id === "string" && s.id ? s.id.slice(0, 64) : randomUUID(),
    nome: typeof s.nome === "string" ? s.nome.trim().slice(0, 200) : "",
    valorCentavos: Number.isFinite(s.valorCentavos) && s.valorCentavos > 0 ? Math.round(s.valorCentavos) : 0,
    itemId: typeof s.itemId === "string" && idsDosItens.has(s.itemId) ? s.itemId : null,
    ativo: s.ativo !== false,
  }));
  maoDeObra[indice] = { ...maoDeObra[indice], servicos: limpos };
  await prisma.cotacao.update({ where: { id }, data: { maoDeObra } });
}

/** "Usar a lista padrão" numa cotação que ainda não tem lista (as de antes de 17/12): soma a padrão ao que já houver. */
export async function carregarServicosPadraoMaoDeObra(id: string, indice: number): Promise<ServicoMaoDeObra[]> {
  const cotacao = await prisma.cotacao.findUniqueOrThrow({
    where: { id },
    select: { tipo: true, maoDeObra: true, itens: { select: { id: true, nome: true } } },
  });
  const maoDeObra = cotacao.maoDeObra as unknown as MaoDeObraItem[];
  if (!maoDeObra[indice]) return [];
  const servicos = [...(maoDeObra[indice].servicos ?? []), ...servicosPadrao(cotacao.tipo, maoDeObra[indice].label, cotacao.itens)];
  maoDeObra[indice] = { ...maoDeObra[indice], servicos };
  await prisma.cotacao.update({ where: { id }, data: { maoDeObra } });
  return servicos;
}

export async function criarItemCotacao(cotacaoId: string, secao: string) {
  const ultimo = await prisma.cotacaoItem.findFirst({ where: { cotacaoId }, orderBy: { ordem: "desc" } });
  return prisma.cotacaoItem.create({
    data: { cotacaoId, secao, nome: "Novo item", quantidade: 0, custoUnitarioCentavos: 0, ordem: (ultimo?.ordem ?? -1) + 1 },
  });
}

export type CampoItemCotacao =
  | "nome"
  | "quantidade"
  | "custoUnitarioCentavos"
  | "secao"
  | "antecipacaoIcmsPercentual"
  | "freteCentavos"
  | "instalacaoCentavos"
  | "markup"
  | "impostoPercentual";

export async function atualizarItemCotacao(itemId: string, campo: CampoItemCotacao, valor: string | number): Promise<void> {
  await prisma.cotacaoItem.update({ where: { id: itemId }, data: { [campo]: valor } });
}

export async function excluirItemCotacao(itemId: string): Promise<void> {
  await prisma.cotacaoItem.delete({ where: { id: itemId } });
}

export async function excluirCotacao(id: string): Promise<void> {
  await prisma.cotacao.delete({ where: { id } });
}
