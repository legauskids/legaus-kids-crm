// Leitura da notificação (push) do app do Sicredi, encaminhada pelo
// MacroDroid no celular do Marcos (decisão de 2026-10-07). Pura e testável.
//
// Padrão confirmado pelo Marcos (print de 07/10/2026):
//   título: "Sicredi Pix"
//   texto:  "Você pagou um Pix no valor de R$ 0,01
//            Marcos Zancan CPF ###.598.010-##
//            Banco Cooperativo Sicredi S.a.
//            07/10/2026 - 10:27:48
//            Aproveite todas vantagens do Pix no Sicredi."
//
// Pix recebido (push real de 08/10/2026) não traz CPF depois do nome e pode
// trazer a mensagem do Pix antes da data:
//   "Você recebeu um Pix no valor de R$ 0,02
//    Marcos Zancan
//    Banco Cooperativo Sicredi S.a.
//    teste recebimento
//    08/10/2026 - 10:11:26"
// O MacroDroid manda o título na primeira linha do texto ("Sicredi Pix").
//
// O Android às vezes entrega só a primeira linha (notificação recolhida):
// aí vale o que der pra ler (direção e valor) e a hora em que chegou.

import { negociosParecidos, type NegocioAgente } from "./despesa-agente";

export type DirecaoPush = "SAIDA" | "ENTRADA";

export type PushLido = {
  direcao: DirecaoPush;
  valorCentavos: number;
  /** Quem recebeu (saída) ou quem mandou (entrada), como veio na notificação. */
  contraparte: string | null;
  /** CPF/CNPJ mascarado como o Sicredi manda ("###.598.010-##"). */
  documento: string | null;
  banco: string | null;
  /** Mensagem escrita por quem mandou o Pix ("pagamento playground escola"), quando vem. */
  mensagem: string | null;
  /** "AAAA-MM-DDTHH:mm:ss" no horário de Brasília, quando veio na notificação. */
  dataHora: string | null;
  meio: "PIX" | "OUTRO";
};

/**
 * Push que a leitura não entendeu mas tem cara de movimentação (valor em
 * reais, "Pix enviado", "você pagou"...): vale avisar o Marcos com o texto
 * que chegou, em vez de sumir calado (17/10/2026 — o Pix enviado da
 * InfinitePay chegou sem o valor e ninguém soube o que veio). Propaganda do
 * app sem valor nem palavra de movimentação continua sendo ignorada calada.
 */
export function pareceMovimentacao(titulo: string | null | undefined, texto: string | null | undefined): boolean {
  const tudo = `${titulo ?? ""}\n${texto ?? ""}`;
  return /R\$\s*\d/.test(tudo) || /\bpix (enviado|recebido|agendado|devolvido)|\bvoc[eê] (fez|recebeu|enviou|pagou|transferiu)\b/i.test(tudo);
}

const VALOR = /R\$\s*(\d{1,3}(?:\.\d{3})*,\d{2})/;
const DATA_HORA = /(\d{2})\/(\d{2})\/(\d{4})\s*-\s*(\d{2}):(\d{2})(?::(\d{2}))?/;
const CONTRAPARTE = /^(.+?)\s+(CPF|CNPJ)\s+([#\d.\/-]+)\s*$/i;

function centavos(valor: string): number {
  return Number(valor.replace(/\./g, "").replace(",", ""));
}

function direcaoDoTexto(texto: string): DirecaoPush | null {
  if (/\b(recebeu|recebido|recebimento|cr[eé]dito)\b/i.test(texto)) return "ENTRADA";
  if (/\b(pagou|pago|pagamento|enviou|enviado|transferiu|compra|d[eé]bito)\b/i.test(texto)) return "SAIDA";
  return null;
}

/** null quando não é uma notificação de movimentação (propaganda, aviso, etc.). */
export function lerPushSicredi(titulo: string | null | undefined, texto: string | null | undefined): PushLido | null {
  const corpo = (texto ?? "").replace(/\r/g, "");
  const tudo = `${titulo ?? ""}\n${corpo}`;
  const valor = corpo.match(VALOR) ?? tudo.match(VALOR);
  const linhas = corpo.split("\n").map((l) => l.trim()).filter(Boolean);
  const iValor = linhas.findIndex((l) => VALOR.test(l));
  // A direção vem da frase do valor ("Você pagou/recebeu um Pix..."): o nome
  // do banco da outra ponta não decide — "Cooperativa de Crédito..." fez um
  // Pix PAGO de R$ 150,00 virar entrada (09/10/2026).
  const direcao =
    (iValor >= 0 ? direcaoDoTexto(linhas[iValor]) : null) ?? direcaoDoTexto(corpo) ?? direcaoDoTexto(titulo ?? "");
  if (!valor || !direcao) return null;

  // Depois da linha do valor e antes da data: quem (com ou sem CPF/CNPJ), o
  // banco e, se houver, a mensagem do Pix.
  let contraparte: string | null = null;
  let documento: string | null = null;
  let banco: string | null = null;
  let mensagem: string | null = null;
  if (iValor >= 0) {
    const meio: string[] = [];
    for (const l of linhas.slice(iValor + 1)) {
      if (DATA_HORA.test(l) || /^aproveite\b/i.test(l)) break;
      meio.push(l);
    }
    if (meio[0]) {
      const m = meio[0].match(CONTRAPARTE);
      contraparte = m ? m[1].trim() : meio[0];
      documento = m ? m[3] : null;
    }
    banco = meio[1] ?? null;
    mensagem = meio.slice(2).join(" ") || null;
  }

  const d = tudo.match(DATA_HORA);
  const dataHora = d ? `${d[3]}-${d[2]}-${d[1]}T${d[4]}:${d[5]}:${d[6] ?? "00"}` : null;

  return {
    direcao,
    valorCentavos: centavos(valor[1]),
    contraparte,
    documento,
    banco,
    mensagem,
    dataHora,
    meio: /\bpix\b/i.test(tudo) ? "PIX" : "OUTRO",
  };
}

/**
 * Quanto do valor do negócio a entrada é, quando bate com uma parte redonda
 * (100%, 95%… 5%, com até R$ 1 de diferença). Em 01/12/2026 a entrada de 50%
 * do Grama Escola Três de Maio não apareceu entre os botões.
 */
export function parteDoNegocio(entradaCentavos: number, negocioCentavos: number): number | null {
  if (entradaCentavos <= 0 || negocioCentavos < 10000) return null;
  for (let parte = 100; parte >= 5; parte -= 5) {
    if (Math.abs(entradaCentavos - (negocioCentavos * parte) / 100) <= 100) return parte;
  }
  return null;
}

export type SugestaoEntrada = { id: string; titulo: string; parte: number | null };

/**
 * Negócios pros botões da entrada, na ordem: o valor inteiro, a metade, o
 * nome parecido com quem pagou ou com a mensagem do Pix, outra parte redonda
 * e, pra completar, os mais recentes (a lista já vem do mais recente).
 */
export function sugestoesDeEntrada(
  entrada: { valorCentavos: number; pista: string },
  negocios: (NegocioAgente & { valorCentavos: number })[],
  limite = 6,
): SugestaoEntrada[] {
  const parte = new Map(negocios.map((n) => [n.id, parteDoNegocio(entrada.valorCentavos, n.valorCentavos)]));
  const escolhidos = new Map<string, SugestaoEntrada>();
  const incluir = (n: NegocioAgente) => {
    if (!escolhidos.has(n.id)) escolhidos.set(n.id, { id: n.id, titulo: n.titulo, parte: parte.get(n.id) ?? null });
  };
  for (const n of negocios) if (parte.get(n.id) === 100) incluir(n);
  for (const n of negocios) if (parte.get(n.id) === 50) incluir(n);
  if (entrada.pista) for (const n of negociosParecidos(entrada.pista, negocios, 4)) incluir(n);
  for (const n of negocios) if (parte.get(n.id)) incluir(n);
  for (const n of negocios) incluir(n);
  return [...escolhidos.values()].slice(0, limite);
}

/** Botões da entrada: um negócio por linha (com a parte do valor, se bater) + "outro negócio" + "não é de negócio". */
export function botoesDeEntrada(avisoId: string, negocios: { id: string; titulo: string; parte?: number | null }[]): { texto: string; dados: string }[][] {
  const linhas = negocios.map((n) => {
    const sufixo = n.parte ? ` · ${n.parte}%` : "";
    const max = 48 - sufixo.length;
    const titulo = n.titulo.length > max ? `${n.titulo.slice(0, max - 1)}…` : n.titulo;
    return [{ texto: `${titulo}${sufixo}`, dados: `an:${avisoId}:${n.id}` }];
  });
  return [...linhas, [{ texto: "✏️ Outro negócio (texto ou áudio)", dados: `ao:${avisoId}` }], [{ texto: "🚫 Não é de negócio", dados: `ax:${avisoId}` }]];
}

/**
 * Negócio que o Marcos já disse no push de uma ENTRADA, pra pré-selecionar
 * na linha do extrato: mesmo valor, até 2 dias de diferença, o mais próximo.
 */
export function negocioDoAviso(
  linha: { dia: string; valorCentavos: number; tipo: "ENTRADA" | "SAIDA" },
  avisos: { negocioId: string; valorCentavos: number; dia: string }[],
): string | null {
  if (linha.tipo !== "ENTRADA") return null;
  const distancia = (a: string, b: string) => Math.abs(new Date(`${a}T12:00:00Z`).getTime() - new Date(`${b}T12:00:00Z`).getTime()) / 86_400_000;
  const candidatos = avisos
    .filter((a) => a.valorCentavos === linha.valorCentavos && distancia(a.dia, linha.dia) <= 2)
    .sort((a, b) => distancia(a.dia, linha.dia) - distancia(b.dia, linha.dia));
  return candidatos[0]?.negocioId ?? null;
}
