import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// O filtro de login (middleware.ts) manda pro /login quem chega sem cookie.
// As rotas que o próprio servidor chama por link assinado não podem cair
// nele: em 2026-12-07 o agente não conseguia ler vídeo nenhum porque
// /api/marketing/videos?ler era redirecionada (os testes chamavam direto).
function exigeLogin(caminho: string): boolean {
  const fonte = fs.readFileSync(path.resolve("middleware.ts"), "utf8");
  const linha = fonte.split("\n").find((l) => l.trim().startsWith('"/((?!'));
  if (!linha) throw new Error("Não achei o matcher no middleware.ts");
  const padrao = JSON.parse(linha.trim().replace(/,$/, "")) as string;
  return new RegExp(`^${padrao}$`).test(caminho);
}

describe("filtro de login", () => {
  it("as telas continuam pedindo login", () => {
    expect(exigeLogin("/marketing")).toBe(true);
    expect(exigeLogin("/marketing/abc")).toBe(true);
    expect(exigeLogin("/api/orcamentos")).toBe(true);
  });

  it("as rotas chamadas por link assinado passam (elas mesmas conferem a assinatura ou a sessão)", () => {
    expect(exigeLogin("/api/marketing/videos")).toBe(false); // leitura do vídeo pelo agente
    expect(exigeLogin("/api/imagem/arte-video/abc")).toBe(false); // MP4 com a marca (montagem e Meta)
    expect(exigeLogin("/api/imagem/arte/abc")).toBe(false);
    expect(exigeLogin("/api/imagem/produto-aplicacao/abc")).toBe(false); // foto de aplicação no PDF do catálogo
    expect(exigeLogin("/api/telegram/webhook")).toBe(false);
  });
});
