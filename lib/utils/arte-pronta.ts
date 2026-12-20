// Arte pronta no Marketing (pedido de 2026-12-20): o Claude Duet, numa sessão
// na nuvem, manda uma imagem já pronta (story ou feed) e o CRM agenda a
// publicação sem mexer nela. Aqui fica a parte pura e testável: o que vale
// como pedido, as medidas que vão pro Instagram e o texto do aviso.

import type { DadosArte } from "@/lib/utils/postagem-arte";

export type FormatoArtePronta = "STORY" | "FEED";

/** A Vercel recusa corpo de requisição acima de 4,5 MB: com folga pro resto do formulário. */
export const LIMITE_BYTES_ARTE_PRONTA = 4 * 1024 * 1024;
export const ANTECEDENCIA_MINIMA_MS = 2 * 60_000;
export const PRAZO_MAXIMO_DIAS = 60;
/** Limite de legenda do Instagram. */
export const LIMITE_LEGENDA = 2200;
/** O Instagram reduz pra 1440 de largura o que vier maior: o CRM já manda em 1080. */
const LARGURA_MAXIMA_INSTAGRAM = 1440;
const LARGURA_PADRAO = 1080;

const FORMATOS_IMAGEM: Record<string, string> = { png: "image/png", jpeg: "image/jpeg", jpg: "image/jpeg", webp: "image/webp" };

export function mimeDaImagem(formatoSharp: string | undefined): string | null {
  return (formatoSharp && FORMATOS_IMAGEM[formatoSharp.toLowerCase()]) || null;
}

export function lerFormato(valor: unknown): FormatoArtePronta | null {
  const v = typeof valor === "string" ? valor.trim().toUpperCase() : "";
  return v === "STORY" || v === "FEED" ? v : null;
}

/** Data e hora com fuso explícito (Z ou -03:00): sem fuso, 9h poderia virar 6h ou meio-dia. */
export function lerDataAgendada(valor: unknown): Date | null {
  if (typeof valor !== "string") return null;
  const v = valor.trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(v)) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function textoOpcional(valor: unknown, limite = 5000): string | null {
  if (typeof valor !== "string") return null;
  const t = valor.trim();
  return t ? t.slice(0, limite) : null;
}

type PedidoArtePronta = {
  formato: FormatoArtePronta;
  mime: string | null;
  bytes: number;
  largura: number;
  altura: number;
  agendadaPara: Date;
  legenda: string | null;
  agora: Date;
};

/** O motivo pra recusar o pedido, em português pra quem mandou; nulo = pode criar. */
export function problemaDaArtePronta(p: PedidoArtePronta): string | null {
  if (!p.mime) return "A imagem tem que ser PNG, JPEG ou WebP.";
  if (p.bytes > LIMITE_BYTES_ARTE_PRONTA) return `A imagem passa de ${LIMITE_BYTES_ARTE_PRONTA / 1024 / 1024} MB — exporte menor (PNG de 1080 de largura costuma ficar bem abaixo).`;
  const proporcao = p.largura / p.altura;
  if (p.formato === "STORY") {
    if (Math.abs(proporcao - 9 / 16) > 0.01) return `Story tem que ser em pé, 9:16 (1080×1920); veio ${p.largura}×${p.altura}.`;
    if (p.largura < 720) return `Story pequeno demais (${p.largura}×${p.altura}): mande pelo menos 1080×1920.`;
    if (p.legenda) return "Story não tem legenda no Instagram — mande sem legenda (o texto vai na própria arte).";
  } else {
    if (proporcao < 0.8 - 0.005 || proporcao > 1.91 + 0.005) return `Feed aceita de 4:5 (1080×1350) até 1,91:1 (deitado); veio ${p.largura}×${p.altura}.`;
    if (p.largura < 600) return `Imagem pequena demais pro feed (${p.largura}×${p.altura}): mande pelo menos 1080 de largura.`;
    if (p.legenda && p.legenda.length > LIMITE_LEGENDA) return `A legenda passa de ${LIMITE_LEGENDA} caracteres, o limite do Instagram.`;
  }
  const falta = p.agendadaPara.getTime() - p.agora.getTime();
  if (falta < ANTECEDENCIA_MINIMA_MS) return "O horário tem que ser daqui a pelo menos 2 minutos.";
  if (falta > PRAZO_MAXIMO_DIAS * 24 * 60 * 60_000) return `Dá pra agendar até ${PRAZO_MAXIMO_DIAS} dias pra frente.`;
  return null;
}

/** As medidas que vão pro Instagram: igual à que veio, ou reduzida pra 1080 de largura se passar de 1440. */
export function medidasParaPublicar(largura: number, altura: number): { largura: number; altura: number } {
  if (largura <= LARGURA_MAXIMA_INSTAGRAM) return { largura, altura };
  return { largura: LARGURA_PADRAO, altura: Math.round((altura * LARGURA_PADRAO) / largura) };
}

/** A arte é só a imagem, ocupando tudo: sem título, selos nem logo por cima. */
export function dadosDaArtePronta(imagemId: string, largura: number, altura: number): DadosArte {
  return { w: largura, h: altura, fotos: [{ imagemId, box: [0, 0, largura, altura], fx: 0.5, fy: 0.5, zoom: 1 }], elementos: [] };
}

const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

/** "segunda, 21/12 às 9h" (ou "às 9h30"), no horário de Brasília. */
export function quandoPorExtenso(d: Date): string {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  const local = new Date(d.toLocaleString("en-US", { timeZone: "America/Sao_Paulo" }));
  const hora = Number(partes.hour);
  const minuto = partes.minute === "00" ? "" : partes.minute;
  return `${DIAS[local.getDay()]}, ${partes.day}/${partes.month} às ${hora}h${minuto}`;
}

export function avisoDeArteProntaAgendada(p: { numero: number; formato: FormatoArtePronta; agendadaPara: Date; link: string; legenda: string | null }): string {
  const oQue = p.formato === "STORY" ? "Story agendado" : "Post do feed agendado";
  const linhas = [
    `📅 *${oQue}* — sai ${quandoPorExtenso(p.agendadaPara)}, só no Instagram.`,
    `É a arte pronta que veio do Claude Duet (post nº ${p.numero} no Marketing) e sai exatamente como a imagem acima.`,
  ];
  if (p.formato === "FEED") linhas.push(p.legenda ? `Legenda: ${p.legenda.length > 300 ? `${p.legenda.slice(0, 300)}…` : p.legenda}` : "Sem legenda.");
  linhas.push(`Se algo estiver errado, toque em *Cancelar agendamento* (ou abra ${p.link}).`);
  return linhas.join("\n\n");
}
