import { describe, expect, it } from "vitest";
import { caminhoFotoAplicacao, quantasChegaramJuntas } from "./produto-aplicacao";

const as = (...horas: string[]) => horas.map((h) => new Date(`2026-12-09T${h}-03:00`));
const DOIS_MIN = 2 * 60 * 1000;

describe("quantasChegaramJuntas", () => {
  it("o álbum inteiro, mesmo mandado minutos antes do texto", () => {
    expect(quantasChegaramJuntas(as("10:00:20", "10:00:10", "10:00:00"), DOIS_MIN)).toBe(3);
  });
  it("para na foto que veio bem antes", () => {
    expect(quantasChegaramJuntas(as("10:05:00", "10:04:30", "09:50:00"), DOIS_MIN)).toBe(2);
  });
  it("sem foto, nenhuma; uma só, ela", () => {
    expect(quantasChegaramJuntas([], DOIS_MIN)).toBe(0);
    expect(quantasChegaramJuntas(as("10:00:00"), DOIS_MIN)).toBe(1);
  });
});

describe("caminhoFotoAplicacao", () => {
  it("rota pública da foto", () => {
    expect(caminhoFotoAplicacao("abc")).toBe("/api/imagem/produto-aplicacao/abc");
  });
});
