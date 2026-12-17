// Antes e depois lado a lado (pedido de 2026-12-17, post #54) com a IA de
// verdade (custa alguns centavos): cria um post só de story com 2 fotos do
// pacote legaus-posts (fora do git), pede ao Claude do Marketing o antes e
// depois como o Marcos pediu no #54 e confere a arte. Apaga o post e a
// conversa no fim. Rodar:
// npx tsx --conditions=react-server --env-file=.env scripts/teste-antes-depois.ts [pasta-pra-gravar-o-story]
import fs from "node:fs";
import path from "node:path";
import { prisma } from "@/lib/db";
import { adicionarFoto, criarPostagem, excluirPostagem, imagemDaArte, montarArtesDaPostagem } from "@/lib/server/marketing";
import { conversarSobrePost, identificadorDoPost } from "@/lib/server/marketing-agente";
import { divisaoDaArte, type DadosArte, type ElementoTexto } from "@/lib/utils/postagem-arte";

let falhas = 0;
const checar = (c: unknown, m: string) => {
  console.log(`${c ? "ok  " : "FALHOU"} ${m}`);
  if (!c) falhas++;
};
const FOTOS = "docs/referencias/legaus-posts/exemplos/2026-10-16-entrega/fotos";

async function main() {
  const pasta = process.argv[2];
  const marcos = await prisma.user.findFirstOrThrow({ where: { username: "marcos" } });
  const post = await criarPostagem({ conteudo: "INSTALACAO", produto: "Playground", contexto: "[TESTE ANTES E DEPOIS] instalação do playground", criadoPorId: marcos.id });
  try {
    for (const [i, nome] of ["r1.jpg", "r2.jpg"].entries()) await adicionarFoto(post.id, fs.readFileSync(path.join(FOTOS, nome)), "image/jpeg", i);
    await montarArtesDaPostagem(post.id);
    const imagens = await prisma.postagemImagem.findMany({ where: { postagemId: post.id }, orderBy: { ordem: "asc" }, select: { id: true } });

    const texto = "Crie o antes e depois lado a lado no story: a foto 1 é o antes e a foto 2 é o depois.";
    const t0 = Date.now();
    const r = await conversarSobrePost({ postagemId: post.id, usuarioId: marcos.id, texto });
    console.log(`\n> ${texto}\n< ${r.resposta.replace(/\n/g, " ")}  (${((Date.now() - t0) / 1000).toFixed(1)} s, mudou: ${r.mudou})\n`);

    const story = await prisma.postagemArte.findFirstOrThrow({ where: { postagemId: post.id, formato: "STORY" }, select: { id: true, dados: true } });
    const dados = story.dados as unknown as DadosArte;
    const textos = dados.elementos.filter((e): e is ElementoTexto => e.tipo === "texto").map((t) => t.t);
    checar(divisaoDaArte(dados) === "lado", `story dividido lado a lado (${divisaoDaArte(dados)})`);
    checar(dados.fotos[0]?.imagemId === imagens[0].id && dados.fotos[1]?.imagemId === imagens[1].id, "foto 1 à esquerda (antes), foto 2 à direita (depois)");
    checar(textos.includes("Antes") && textos.includes("Depois"), `textos "Antes" e "Depois" (${JSON.stringify(textos)})`);
    checar(r.mudou && !/não consegui/i.test(r.resposta), "a resposta não diz que não conseguiu");
    checar(!/já estava/i.test(r.resposta), "a resposta não diz que já estava assim");

    if (pasta) {
      const img = await imagemDaArte(story.id);
      if (img) fs.writeFileSync(path.join(pasta, "teste-antes-depois-story.jpg"), img.buffer);
    }
  } finally {
    await prisma.comandoAgente.deleteMany({ where: { identificador: identificadorDoPost(post.id) } });
    await excluirPostagem(post.id);
  }
  console.log(falhas ? `\n${falhas} FALHA(S)` : "\nTudo certo.");
  process.exitCode = falhas ? 1 : 0;
}

main().finally(() => prisma.$disconnect());
