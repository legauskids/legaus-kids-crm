import { describe, expect, it } from "vitest";
import { mensagemErroAnthropic } from "./anthropic-erro";

describe("mensagemErroAnthropic", () => {
  it("limite mensal de gasto diz quando volta, no horário de Brasília (erro real de 16/12/2026)", () => {
    const erro = new Error(
      '400 {"type":"error","error":{"type":"invalid_request_error","message":"You have reached your specified API usage limits. You will regain access on 2027-01-01 at 00:00 UTC."}}',
    );
    const texto = mensagemErroAnthropic(erro);
    expect(texto).toContain("limite mensal de gasto");
    expect(texto).toContain("em 31/12 às 21h");
    expect(texto).toContain("Settings → Limits");
  });

  it("limite sem data cai no começo do mês que vem", () => {
    expect(mensagemErroAnthropic(new Error("You have reached your specified API usage limits."))).toContain("no começo do mês que vem");
  });

  it("sem crédito continua com o aviso de antes", () => {
    expect(mensagemErroAnthropic(new Error("Your credit balance is too low to access the Anthropic API."))).toContain("sem crédito");
  });
});
