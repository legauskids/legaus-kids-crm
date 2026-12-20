import { describe, expect, it } from "vitest";
import {
  avisoDeArteProntaAgendada,
  dadosDaArtePronta,
  lerDataAgendada,
  lerFormato,
  medidasParaPublicar,
  mimeDaImagem,
  problemaDaArtePronta,
  quandoPorExtenso,
} from "./arte-pronta";

const agora = new Date("2026-12-20T13:00:00Z");
const base = {
  formato: "STORY" as const,
  mime: "image/png",
  bytes: 180_000,
  largura: 1080,
  altura: 1920,
  agendadaPara: new Date("2026-12-21T12:00:00Z"),
  legenda: null,
  agora,
};

describe("arte pronta", () => {
  it("lê o formato e a data só com fuso explícito", () => {
    expect(lerFormato("story")).toBe("STORY");
    expect(lerFormato(" Feed ")).toBe("FEED");
    expect(lerFormato("reels")).toBeNull();
    expect(lerDataAgendada("2026-12-21T09:00:00-03:00")?.toISOString()).toBe("2026-12-21T12:00:00.000Z");
    expect(lerDataAgendada("2026-12-21T12:00Z")?.toISOString()).toBe("2026-12-21T12:00:00.000Z");
    // Sem fuso: recusa (9h poderia virar outro horário).
    expect(lerDataAgendada("2026-12-21T09:00:00")).toBeNull();
    expect(lerDataAgendada("21/12/2026 09:00")).toBeNull();
    expect(lerDataAgendada(undefined)).toBeNull();
  });

  it("aceita o story 1080×1920 do recesso", () => {
    expect(problemaDaArtePronta(base)).toBeNull();
    expect(mimeDaImagem("png")).toBe("image/png");
    expect(mimeDaImagem("gif")).toBeNull();
  });

  it("recusa o que o Instagram não aceitaria ou que mudaria a arte", () => {
    expect(problemaDaArtePronta({ ...base, mime: null })).toMatch(/PNG, JPEG ou WebP/);
    expect(problemaDaArtePronta({ ...base, bytes: 5 * 1024 * 1024 })).toMatch(/passa de 4 MB/);
    expect(problemaDaArtePronta({ ...base, largura: 1080, altura: 1350 })).toMatch(/9:16/);
    expect(problemaDaArtePronta({ ...base, largura: 540, altura: 960 })).toMatch(/pequeno demais/);
    expect(problemaDaArtePronta({ ...base, legenda: "Boas festas" })).toMatch(/não tem legenda/);
    expect(problemaDaArtePronta({ ...base, formato: "FEED", largura: 1080, altura: 1920 })).toMatch(/4:5/);
    expect(problemaDaArtePronta({ ...base, formato: "FEED", largura: 1080, altura: 1350, legenda: "x".repeat(2201) })).toMatch(/2200/);
    expect(problemaDaArtePronta({ ...base, agendadaPara: new Date(agora.getTime() + 60_000) })).toMatch(/2 minutos/);
    expect(problemaDaArtePronta({ ...base, agendadaPara: new Date("2027-03-01T12:00:00Z") })).toMatch(/60 dias/);
  });

  it("aceita feed de 4:5 a 1,91:1, com legenda", () => {
    expect(problemaDaArtePronta({ ...base, formato: "FEED", largura: 1080, altura: 1350, legenda: "Legenda" })).toBeNull();
    expect(problemaDaArtePronta({ ...base, formato: "FEED", largura: 1080, altura: 1080 })).toBeNull();
    expect(problemaDaArtePronta({ ...base, formato: "FEED", largura: 1910, altura: 1000 })).toBeNull();
  });

  it("mantém as medidas até 1440 de largura e reduz pra 1080 acima disso", () => {
    expect(medidasParaPublicar(1080, 1920)).toEqual({ largura: 1080, altura: 1920 });
    expect(medidasParaPublicar(2160, 3840)).toEqual({ largura: 1080, altura: 1920 });
    expect(medidasParaPublicar(2400, 3000)).toEqual({ largura: 1080, altura: 1350 });
  });

  it("monta a arte só com a imagem, ocupando tudo e sem nada por cima", () => {
    expect(dadosDaArtePronta("img1", 1080, 1920)).toEqual({
      w: 1080,
      h: 1920,
      fotos: [{ imagemId: "img1", box: [0, 0, 1080, 1920], fx: 0.5, fy: 0.5, zoom: 1 }],
      elementos: [],
    });
  });

  it("escreve o dia e a hora no horário de Brasília", () => {
    expect(quandoPorExtenso(new Date("2026-12-21T12:00:00Z"))).toBe("segunda, 21/12 às 9h");
    expect(quandoPorExtenso(new Date("2026-12-24T14:30:00Z"))).toBe("quinta, 24/12 às 11h30");
    expect(quandoPorExtenso(new Date("2027-01-04T02:05:00Z"))).toBe("domingo, 03/01 às 23h05");
  });

  it("avisa no Telegram o que vai sair e como cancelar", () => {
    const texto = avisoDeArteProntaAgendada({ numero: 59, formato: "STORY", agendadaPara: new Date("2026-12-21T12:00:00Z"), link: "https://crm/marketing/x", legenda: null });
    expect(texto).toContain("*Story agendado* — sai segunda, 21/12 às 9h, só no Instagram.");
    expect(texto).toContain("post nº 59");
    expect(texto).toContain("Cancelar agendamento");
    expect(texto).not.toContain("Legenda");
    const feed = avisoDeArteProntaAgendada({ numero: 60, formato: "FEED", agendadaPara: new Date("2026-12-21T12:00:00Z"), link: "l", legenda: "Feliz 2027!" });
    expect(feed).toContain("Post do feed agendado");
    expect(feed).toContain("Legenda: Feliz 2027!");
  });
});
