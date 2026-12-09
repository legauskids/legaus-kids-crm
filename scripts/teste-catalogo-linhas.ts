// Catálogo em PDF por linha (pedido de 09/12/2026), numa linha de mentira:
// 1. as funções (ordem, dentro/fora, produto novo no fim, ajuste por nome);
// 2. o agente com a IA de verdade: catálogo aqui no chat, tirar e mudar a
//    ordem de vez, tirar só de um envio, pro cliente só até a confirmação
//    (responde "não") e a leitura do catálogo de Pisos de verdade, sem mexer;
// 3. fotos de aplicação: limite de 3, remover, e um álbum de 3 fotos pelo
//    agente (2 guardadas na conversa + a da mensagem), remover com confirmação.
// O PDF em si não é gerado aqui (o @react-pdf não carrega no tsx); ele foi
// medido no next start. Nada sai pro WhatsApp; apaga tudo o que cria.
// Rodar (precisa de internet pra IA):
// node --dns-result-order=ipv4first node_modules/tsx/dist/cli.mjs --conditions=react-server --env-file=.env scripts/teste-catalogo-linhas.ts
import { prisma } from "@/lib/db";
import { processarComandoAgente } from "@/lib/server/agente";
import sharp from "sharp";
import { ajustarCatalogoLinha, idsDoCatalogo, itensDaLinha, salvarCatalogoLinha } from "@/lib/server/catalogo-linha";
import { adicionarFotosAplicacao, removerFotosAplicacao } from "@/lib/server/produto-aplicacao";
import { guardarFotoDaConversa } from "@/lib/server/agente-fotos";

// Só o Telegram é de mentira; a IA passa.
const fetchReal = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof fetch>[0], init?: RequestInit) =>
  String(url).includes("api.telegram.org") ? new Response(JSON.stringify({ ok: true, result: {} })) : fetchReal(url, init)) as typeof fetch;

const MARCA = `Tc${Date.now() % 100000}`;
const LINHA = `Teste ${MARCA}`;
const tg = `tg:TESTE-CATALOGO-${MARCA}`;
const TELEFONE_FALSO = `5599992${String(Date.now() % 100000).padStart(5, "0")}`;
let falhas = 0;
const ok = (c: unknown, m: string) => {
  console.log(`${c ? "ok  " : "FALHOU"} ${m}`);
  if (!c) falhas++;
};

async function main() {
  const marcos = await prisma.user.findFirstOrThrow({ where: { isAdmin: true, telegramId: { not: null } }, select: { id: true } });
  const pedir = async (texto: string, foto?: Buffer) => {
    const anexoImagem = foto ? { base64: foto.toString("base64"), mimetype: "image/jpeg" } : undefined;
    const r = await processarComandoAgente({ texto, origem: "TELEGRAM", identificador: tg, usuarioId: marcos.id, anexoImagem });
    console.log(`     → ${r.resposta.replace(/\s+/g, " ").slice(0, 240)}`);
    return r;
  };
  const pendente = () => prisma.comandoAgente.findFirst({ where: { identificador: tg, status: "AGUARDANDO_CONFIRMACAO" }, orderBy: { criadoEm: "desc" } });
  const usouNoUltimo = async (ferramenta: string) => {
    const c = await prisma.comandoAgente.findFirst({ where: { identificador: tg }, orderBy: { criadoEm: "desc" }, select: { acoes: true } });
    return JSON.stringify(c?.acoes ?? []).includes(`"${ferramenta}"`);
  };
  const produto = (nome: string, valorCentavos: number | null = 10000) =>
    prisma.produto.create({ data: { nome: `${MARCA} ${nome}`, categoria: LINHA, valorCentavos }, select: { id: true, nome: true } });
  const nomes = async () => (await itensDaLinha(LINHA)).map((p) => `${p.nome.replace(`${MARCA} `, "")}${p.noCatalogo ? "" : " (fora)"}`);

  const contato = await prisma.contato.create({ data: { nome: `${MARCA} Joana Teste`, tipo: "CLIENTE", telefone: TELEFONE_FALSO }, select: { id: true } });
  const pisosAntes = await prisma.produto.findMany({ where: { categoria: "Pisos" }, select: { id: true, noCatalogo: true, ordemCatalogo: true, updatedAt: true } });

  try {
    // 1. Funções, sem IA.
    const piso = await produto("Piso Azul");
    const verde = await produto("Grama Verde");
    const seca = await produto("Grama Seca", null);
    const outra = await prisma.produto.create({ data: { nome: `${MARCA} De outra linha`, categoria: `${LINHA} B` }, select: { id: true } });
    ok(JSON.stringify(await nomes()) === JSON.stringify(["Grama Seca", "Grama Verde", "Piso Azul"]), `sem escolha, por nome (${await nomes()})`);

    await salvarCatalogoLinha(LINHA, [
      { id: piso.id, noCatalogo: true },
      { id: seca.id, noCatalogo: false },
      { id: verde.id, noCatalogo: true },
      { id: outra.id, noCatalogo: false },
    ]);
    ok(JSON.stringify(await nomes()) === JSON.stringify(["Piso Azul", "Grama Seca (fora)", "Grama Verde"]), `salvou a ordem e quem fica fora (${await nomes()})`);
    ok((await idsDoCatalogo(LINHA)).join() === [piso.id, verde.id].join(), "o PDF leva só os de dentro, na ordem");
    ok((await prisma.produto.findUnique({ where: { id: outra.id } }))?.noCatalogo === true, "produto de outra linha não é mexido");

    const tatame = await produto("Tatame");
    ok((await nomes()).at(-1) === "Tatame", `produto novo entra no fim (${await nomes()})`);

    const r1 = await ajustarCatalogoLinha(LINHA, { tirar: ["gramas"], incluir: ["grama seca"], primeiros: ["tatame"], ultimos: ["piso azul"] });
    ok(
      JSON.stringify(await nomes()) === JSON.stringify(["Tatame", "Grama Seca", "Grama Verde (fora)", "Piso Azul"]),
      `ajuste pelo nome: tira, põe de volta e muda a ordem (${await nomes()}; ${JSON.stringify(r1)})`,
    );
    const r2 = await ajustarCatalogoLinha(LINHA, { tirar: ["balanço"] });
    ok(r2.naoAchados.join() === "balanço" && r2.tirados.length === 0, "avisa o que não achou e não mexe");
    await prisma.produto.delete({ where: { id: outra.id } });

    // Volta ao começo pro agente: tudo dentro, nesta ordem.
    await salvarCatalogoLinha(LINHA, [piso, verde, seca, tatame].map((p) => ({ id: p.id, noCatalogo: true })));

    // 2. Agente.
    const r3 = await pedir(`Me manda aqui o catálogo da linha ${LINHA}.`);
    const pdf3 = r3.arquivos?.find((a) => a.tipo === "produtos-pdf");
    ok(
      pdf3?.tipo === "produtos-pdf" && pdf3.catalogo === LINHA && pdf3.produtoIds.join() === [piso.id, verde.id, seca.id, tatame.id].join(),
      `catálogo no chat, na ordem salva (${JSON.stringify(r3.arquivos)})`,
    );

    await pedir(`Tira o ${MARCA} Tatame do catálogo da linha ${LINHA} e põe a ${MARCA} Grama Seca em primeiro.`);
    ok(await usouNoUltimo("catalogo_linha"), "mudança de vez pelo catalogo_linha");
    ok(JSON.stringify(await nomes()) === JSON.stringify(["Grama Seca", "Piso Azul", "Grama Verde", "Tatame (fora)"]), `catálogo salvo mudou (${await nomes()})`);

    const r5 = await pedir(`Me manda aqui o catálogo da linha ${LINHA}, mas sem as gramas.`);
    const pdf5 = r5.arquivos?.find((a) => a.tipo === "produtos-pdf");
    ok(pdf5?.tipo === "produtos-pdf" && pdf5.produtoIds.join() === piso.id, `sem as gramas só neste envio (${JSON.stringify(r5.arquivos)})`);
    ok(JSON.stringify(await nomes()) === JSON.stringify(["Grama Seca", "Piso Azul", "Grama Verde", "Tatame (fora)"]), `o catálogo salvo continua igual (${await nomes()})`);

    await pedir(`Manda o catálogo da linha ${LINHA} pra ${MARCA} Joana Teste.`);
    const p6 = await pendente();
    ok(
      p6?.ferramentaPendente === "enviar_cards_produtos_whatsapp" && /Catálogo .* em PDF \(3 produtos\)/.test(p6.descricaoPendente ?? ""),
      `catálogo pro cliente pede confirmação (${p6?.descricaoPendente})`,
    );
    await pedir("não");
    ok((await prisma.mensagem.count({ where: { conversa: { contatoId: contato.id }, direcao: "SAIDA" } })) === 0, "nada saiu pro WhatsApp");

    const r7 = await pedir("Quais produtos estão hoje no catálogo de pisos?");
    ok(await usouNoUltimo("catalogo_linha"), "leu o catálogo de Pisos pelo catalogo_linha");
    ok(/Piso Monol[ií]tico EPDM/i.test(r7.resposta), "a resposta traz os pisos de verdade");

    // 3. Fotos de aplicação.
    const imagem = (cor: string) => sharp({ create: { width: 900, height: 600, channels: 3, background: cor } }).jpeg().toBuffer();
    const [azul, verdeImg, cinza, laranja] = await Promise.all(["#1d4ed8", "#16a34a", "#6b7280", "#ea580c"].map(imagem));
    const aplicacoes = () => prisma.produtoFotoAplicacao.findMany({ where: { produtoId: piso.id }, orderBy: { ordem: "asc" }, select: { id: true, ordem: true } });
    ok((await adicionarFotosAplicacao(piso.id, [azul, verdeImg])).total === 2, "2 fotos de aplicação guardadas");
    let passou = false;
    try {
      await adicionarFotosAplicacao(piso.id, [cinza, laranja]);
      passou = true;
    } catch {
      /* esperado: passaria de 3 */
    }
    ok(!passou && (await aplicacoes()).length === 2, "passar de 3 não guarda nenhuma");
    const antesDeTirar = await aplicacoes();
    ok((await removerFotosAplicacao(piso.id, [1])) === 1 && (await aplicacoes())[0]?.id === antesDeTirar[1].id, "tira a 1ª e a 2ª passa a ser a primeira");
    await removerFotosAplicacao(piso.id);
    ok((await aplicacoes()).length === 0, "tira todas");

    // Álbum pelo Telegram: 2 fotos sem legenda guardadas na conversa e a 3ª com o pedido.
    for (const foto of [azul, verdeImg]) {
      const c = await prisma.comandoAgente.create({ data: { origem: "TELEGRAM", identificador: tg, usuarioId: marcos.id, textoComando: "[foto do álbum teste]" } });
      await guardarFotoDaConversa(c.id, foto);
    }
    await pedir(`Essas 3 fotos são de aplicação do ${MARCA} Piso Azul, o piso já instalado.`, cinza);
    ok(await usouNoUltimo("anexar_fotos_aplicacao"), "usou anexar_fotos_aplicacao (não a foto principal)");
    ok((await aplicacoes()).length === 3, `as 3 fotos do álbum viraram aplicação (${(await aplicacoes()).length})`);
    ok((await prisma.produto.findUnique({ where: { id: piso.id }, select: { imagemBytes: true } }))?.imagemBytes == null, "a foto principal não foi trocada");
    ok((await prisma.comandoAgente.count({ where: { identificador: tg, anexoImagem: { not: null } } })) === 0, "as fotos saíram da memória da conversa");

    await pedir(`Tira a segunda foto de aplicação do ${MARCA} Piso Azul.`);
    const p8 = await pendente();
    ok(p8?.ferramentaPendente === "remover_fotos_aplicacao", `remover pede confirmação (${p8?.descricaoPendente})`);
    await pedir("sim");
    ok((await aplicacoes()).length === 2, "ficaram 2 fotos de aplicação");

    const r9 = await pedir(`Me manda aqui o catálogo da linha ${LINHA}.`);
    ok(r9.arquivos?.some((a) => a.tipo === "produtos-pdf"), "o catálogo continua saindo no chat");
  } finally {
    await prisma.produto.deleteMany({ where: { categoria: { startsWith: LINHA } } });
    const conversas = (await prisma.conversa.findMany({ where: { contatoId: contato.id }, select: { id: true } })).map((c) => c.id);
    await prisma.mensagem.deleteMany({ where: { conversaId: { in: conversas } } });
    await prisma.conversa.deleteMany({ where: { id: { in: conversas } } });
    await prisma.contato.deleteMany({ where: { OR: [{ id: contato.id }, { telefone: TELEFONE_FALSO }] } });
    await prisma.comandoAgente.deleteMany({ where: { identificador: tg } });
    const pisosDepois = await prisma.produto.findMany({ where: { categoria: "Pisos" }, select: { id: true, noCatalogo: true, ordemCatalogo: true, updatedAt: true } });
    ok(JSON.stringify(pisosDepois.sort((a, b) => a.id.localeCompare(b.id))) === JSON.stringify(pisosAntes.sort((a, b) => a.id.localeCompare(b.id))), "Pisos de verdade intocados");
    ok((await prisma.produto.count({ where: { nome: { startsWith: MARCA } } })) === 0, "nada sobrou");
    await prisma.$disconnect();
  }
  console.log(falhas ? `${falhas} FALHA(S)` : "TUDO OK");
  process.exit(falhas ? 1 : 0);
}

main();
