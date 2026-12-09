import { describe, expect, it } from "vitest";
import { caminhoArquivoProduto, caminhoArquivoProdutos, nomeArquivoProduto, textoEnvioProduto, textoEnvioProdutos } from "./produto-envio";

const kidplay = { nome: "Kidplay Loja", valorCentavos: 2390000 };

describe("textoEnvioProduto", () => {
  it("card e PDF sem o preço na mensagem", () => {
    expect(textoEnvioProduto(kidplay, "CARD")).toBe("*Kidplay Loja*");
    expect(textoEnvioProduto(kidplay, "PDF")).toBe("Segue a ficha do produto *Kidplay Loja*.");
  });
  it("mensagem escrita pela pessoa substitui o padrão", () => {
    expect(textoEnvioProduto(kidplay, "PDF", "  Olá Renata, segue o kidplay que conversamos.  ")).toBe("Olá Renata, segue o kidplay que conversamos.");
  });
});

describe("nomeArquivoProduto e caminhoArquivoProduto", () => {
  it("nome do arquivo sem acento nem espaço", () => {
    expect(nomeArquivoProduto("Playground 1 Torre com Tubo + Balanço", "PDF")).toBe("playground-1-torre-com-tubo-balanco.pdf");
    expect(nomeArquivoProduto("Kidplay Loja", "CARD")).toBe("kidplay-loja.jpg");
  });
  it("rota do arquivo, com ou sem preço", () => {
    expect(caminhoArquivoProduto("abc", "CARD", false)).toBe("/api/imagem/produto-card/abc");
    expect(caminhoArquivoProduto("abc", "PDF", true)).toBe("/api/pdf/produto/abc?ocultarValor=1");
  });
});

describe("vários produtos num PDF", () => {
  const p = (nome: string) => ({ nome });
  it("texto com os nomes (até 5) e quantos", () => {
    expect(textoEnvioProdutos([p("A"), p("B"), p("C")])).toBe("Segue o PDF com 3 produtos da Legaus Kids: A, B e C.");
    expect(textoEnvioProdutos(["A", "B", "C", "D", "E", "F", "G"].map(p))).toBe("Segue o PDF com 7 produtos da Legaus Kids: A, B, C, D, E e mais 2.");
    expect(textoEnvioProdutos([p("Só um")])).toBe("Segue a ficha do produto *Só um*.");
    expect(textoEnvioProdutos([p("A"), p("B")], " Oi! ")).toBe("Oi!");
    expect(textoEnvioProdutos([p("A"), p("B")], null, "Pisos")).toBe("Segue o catálogo *Pisos* da Legaus Kids, com 2 produtos.");
    expect(textoEnvioProdutos([p("A"), p("B")], "Oi!", "Pisos")).toBe("Oi!");
  });
  it("rota com os ids na ordem e o preço oculto", () => {
    expect(caminhoArquivoProdutos(["b", "a"], false)).toBe("/api/pdf/produtos?ids=b%2Ca");
    expect(caminhoArquivoProdutos(["a"], true)).toBe("/api/pdf/produtos?ids=a&ocultarValor=1");
    expect(caminhoArquivoProdutos(["a"], false, "Parque Infantil")).toBe("/api/pdf/produtos?ids=a&catalogo=Parque%20Infantil");
  });
});
