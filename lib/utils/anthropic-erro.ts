/**
 * Traduz um erro da API da Anthropic pra uma mensagem que faz sentido pro
 * Marcos ler no WhatsApp/CRM, em vez do JSON cru do erro. Detecção por
 * substring (não pelo shape da exceção do SDK) de propósito — o texto da
 * mensagem de erro da Anthropic é o único contrato estável entre versões
 * do SDK; o formato interno da exceção já mudou entre versões antes.
 *
 * Importante: uma chamada rejeitada por falta de crédito (erro 400,
 * invalid_request_error) NUNCA processa tokens — a Anthropic barra antes
 * de rodar o modelo. Ou seja, esses erros específicos não consomem crédito
 * nenhum; o problema é sempre a conta já estar zerada de uso legítimo
 * anterior, nunca as tentativas que falham depois disso.
 */
export function mensagemErroAnthropic(erro: unknown): string {
  const mensagem = erro instanceof Error ? erro.message : String(erro);

  // Limite mensal de gasto configurado no console (16/12: aparecia como
  // "tenta de novo em instantes" e parecia falha passageira).
  if (mensagem.includes("usage limits") || mensagem.includes("regain access")) {
    const volta = /regain access on (\d{4}-\d{2}-\d{2}) at (\d{2}:\d{2}) UTC/.exec(mensagem);
    const quando = volta ? quandoVolta(new Date(`${volta[1]}T${volta[2]}:00Z`)) : "no começo do mês que vem";
    return `A IA atingiu o limite mensal de gasto da conta da Anthropic — volta sozinha ${quando}. Pra voltar antes, aumente o limite em console.anthropic.com → Settings → Limits.`;
  }
  if (mensagem.includes("credit balance is too low") || mensagem.includes("Plans & Billing")) {
    return "Agente de IA sem crédito na API da Anthropic no momento — acesse console.anthropic.com → Plans & Billing pra adicionar. Assim que adicionar, volta a funcionar sozinho, sem precisar reiniciar nada.";
  }
  if (mensagem.includes("rate_limit") || mensagem.toLowerCase().includes("rate limit")) {
    return "A API da IA está com limite de uso batido no momento — tenta de novo em alguns segundos.";
  }
  // PDF corrompido ou com senha: a API recusa o documento antes de rodar.
  if (mensagem.includes("PDF specified was not valid")) {
    return "Não consegui abrir esse PDF — parece corrompido ou protegido por senha. Manda de novo (ou sem a senha).";
  }
  if (mensagem.includes("overloaded_error") || mensagem.includes("Overloaded")) {
    return "A API da IA está sobrecarregada no momento — tenta de novo em instantes.";
  }
  return "Não consegui falar com a IA agora — tenta de novo em instantes.";
}

/** "em 31/12 às 21h" (horário de Brasília). */
function quandoVolta(data: Date): string {
  const partes = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(data);
  const parte = (tipo: string) => partes.find((p) => p.type === tipo)?.value ?? "";
  const minuto = parte("minute");
  return `em ${parte("day")}/${parte("month")} às ${parte("hour")}h${minuto === "00" ? "" : minuto}`;
}
