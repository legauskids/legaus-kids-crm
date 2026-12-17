// Textos soltos sobre as imagens (pedido de 2026-12-17: "principalmente em
// story") com a IA de verdade (custa alguns centavos): cria um post de
// entrega com 1 foto do pacote legaus-posts (fora do git), pede ao Claude do
// Marketing frases no story como o Marcos faria e confere o que ficou na
// arte. Apaga o post e a conversa no fim. Rodar:
// npx tsx --conditions=react-server --env-file=.env scripts/teste-texto-solto.ts [pasta-pra-gravar-o-story]
import fs from "node:fs";
import path from "node:path";
import { prisma } from "@/lib/db";
import { adicionarFoto, criarPostagem, excluirPostagem, imagemDaArte, montarArtesDaPostagem } from "@/lib/server/marketing";
import { conversarSobrePost, identificadorDoPost } from "@/lib/server/marketing-agente";
import { MARGEM_STORY, alturaTextoEstimada, type DadosArte, type ElementoTexto } from "@/lib/utils/postagem-arte";

let falhas = 0;
const checar = (c: unknown, m: string) => {
  console.log(`${c ? "ok  " : "FALHOU"} ${m}`);
  if (!c) falhas++;
};
const FOTOS = "docs/referencias/legaus-posts/exemplos/2026-10-16-entrega/fotos";
const textos = (d: unknown) => (d as DadosArte).elementos.filter((e): e is ElementoTexto => e.tipo === "texto");

async function main() {
  const pasta = process.argv[2];
  const marcos = await prisma.user.findFirstOrThrow({ where: { username: "marcos" } });
  const post = await criarPostagem({ conteudo: "ENTREGA", produto: "Playground", contexto: "[TESTE TEXTO SOLTO] torre com escorregador de tubo", criadoPorId: marcos.id });
  const artesDe = async () => prisma.postagemArte.findMany({ where: { postagemId: post.id }, orderBy: { ordem: "asc" } });
  try {
    await adicionarFoto(post.id, fs.readFileSync(path.join(FOTOS, "r1.jpg")), "image/jpeg");
    await montarArtesDaPostagem(post.id);
    const antes = await artesDe();
    const capaAntes = JSON.stringify(antes.find((a) => a.formato === "FEED")?.dados);

    const fala = async (texto: string) => {
      const t0 = Date.now();
      const r = await conversarSobrePost({ postagemId: post.id, usuarioId: marcos.id, texto });
      console.log(`\n> ${texto}\n< ${r.resposta.replace(/\n/g, " ")}  (${((Date.now() - t0) / 1000).toFixed(1)} s, mudou: ${r.mudou})`);
      return r;
    };
    const doStory = async () => textos((await artesDe()).find((a) => a.formato === "STORY")!.dados);

    await fala("No story, escreve 'Agende sua visita!' em cima da foto.");
    let t = await doStory();
    checar(t.length === 1 && t[0].t === "Agende sua visita!", `story com o texto ditado (${JSON.stringify(t.map((x) => x.t))})`);
    checar(t[0] && t[0].y >= MARGEM_STORY && t[0].y + alturaTextoEstimada(t[0]) <= 1920 - MARGEM_STORY, "fora das faixas dos botões do story");
    checar(JSON.stringify((await artesDe()).find((a) => a.formato === "FEED")?.dados) === capaAntes, "a capa ficou como estava");

    const tamAntes = t[0]?.tam ?? 0;
    await fala("Nesse texto do story, tira a faixa e deixa a letra laranja, um pouco maior.");
    t = await doStory();
    checar(t[0] && !t[0].fundo && t[0].cor === "laranja" && t[0].tam > tamAntes, `sem faixa, letra laranja e maior (${tamAntes} → ${t[0]?.tam})`);

    await fala("Põe também 'Instalado em 3 dias' logo acima dele, com a letra dos selos.");
    t = await doStory();
    const instalado = t.find((x) => /instalado em 3 dias/i.test(x.t));
    const agende = t.find((x) => /agende/i.test(x.t));
    checar(t.length === 2 && instalado?.fonte === "texto", `segundo texto com a letra dos selos (${JSON.stringify(t.map((x) => [x.t, x.fonte]))})`);
    checar(instalado && agende && instalado.y < agende.y, "o novo ficou acima do primeiro");

    if (pasta) {
      const story = (await artesDe()).find((a) => a.formato === "STORY")!;
      const img = await imagemDaArte(story.id);
      if (img) fs.writeFileSync(path.join(pasta, "teste-texto-solto-story.jpg"), img.buffer);
    }
  } finally {
    await prisma.comandoAgente.deleteMany({ where: { identificador: identificadorDoPost(post.id) } });
    await excluirPostagem(post.id);
  }
  console.log(falhas ? `\n${falhas} FALHA(S)` : "\nTudo certo.");
  process.exitCode = falhas ? 1 : 0;
}

main().finally(() => prisma.$disconnect());
