import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import sharp from "sharp";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { mensagemErroAnthropic } from "@/lib/utils/anthropic-erro";
import {
  SO_STORY,
  atualizarLegendaPostagem,
  atualizarTextosPostagem,
  buscarFotoDoPost,
  enquadrarBrinquedosNasArtes,
  imagemDaArte,
  restaurarFotosOriginais,
  salvarDadosArte,
  textosDaPostagem,
  trocarFotosPorSlide,
} from "@/lib/server/marketing";
import { editarFotosEmSegundoPlano, podeEditarFotoComIA } from "@/lib/server/marketing-edicao";
import { ajustarVideoDoPost } from "@/lib/server/postagem-video";
import { DURACAO_MAXIMA_S, textoDoTrecho, trechoDoVideo } from "@/lib/utils/postagem-video";
import { afirmaQueFez, aplicarAjuste, dividirArte, respostaHonesta, resumoDasArtes, type AjusteArte, type FotoParaAssistente } from "@/lib/utils/marketing-agente";
import { ROTULO_CONTEUDO, type DadosArte, type DivisaoFotos, type FormatoArte } from "@/lib/utils/postagem-arte";

// Assistente do Marketing (pedido do Marcos de 2026-10-20): o Claude dentro
// de cada post — conversa, OLHA as artes (imagens desenhadas pelo servidor)
// e faz os ajustes pedidos (título, selos, logo, enquadramento, troca de
// foto, legenda). Cada ajuste passa pela mesma conferência do editor
// (sanitizarDadosArte). Não aprova nem publica: isso é do Marcos.
// A conversa fica em ComandoAgente (origem CRM_TEXTO, identificador
// "marketing:<postId>") — sem tabela nova.

const MODELO = "claude-sonnet-5";
const MAX_TURNOS = 8;
/** A Vercel corta em 60 s: passou disso, para e avisa. */
const PRAZO_MS = 48_000;
const MAX_IMAGENS_POR_VEZ = 4;

export function identificadorDoPost(postagemId: string): string {
  return `marketing:${postagemId}`;
}

export async function historicoDoAssistente(postagemId: string, limite = 40) {
  const linhas = await prisma.comandoAgente.findMany({
    where: { identificador: identificadorDoPost(postagemId) },
    orderBy: { criadoEm: "desc" },
    take: limite,
    select: { id: true, textoComando: true, resposta: true, criadoEm: true, usuario: { select: { nome: true } } },
  });
  return linhas.reverse();
}

const SISTEMA = `Você é o Claude, assistente de marketing dentro do CRM da Legaus Kids (fábrica de playgrounds e brinquedos infantis). Você ajuda o Marcos a deixar um post do Instagram pronto: ajusta as artes (título, selos, logo, enquadramento e escolha das fotos) e a legenda. Fale em português do Brasil, curto e direto.

Regras da marca (inegociáveis):
1. A logo e as cores nunca mudam. A logo só muda de tamanho e de posição e nunca sai da arte.
2. Só as cores da marca. Título: linha pequena verde-azulada, linha grande laranja. Selos: laranja (texto branco) ou branco (texto verde-azulado), com ícone de check ou de localização (pino — use icone "local" pra local da obra, ex.: "Bob's Vacaria").
3. Fotos: só as do próprio post — você escolhe, enquadra e dá zoom. Mudar o CONTEÚDO de uma foto (trocar terra por grama, tirar um objeto ou sujeira do chão) só com editar_foto_ia e SÓ quando o Marcos pedir isso explicitamente: nunca por iniciativa própria, nem como sugestão já aplicada. Os brinquedos entregues nunca podem ser alterados, e a logo e a marca nunca passam por edição de IA.
4. Todo título, frase e selo começa com letra maiúscula.
5. No máximo 3 informações por imagem: o título e 2 selos. Além delas, até 3 textos soltos por arte (texto1 a texto3) — frases livres pedidas pelo Marcos em 17/12, principalmente no story (ex.: "Agende sua visita!", "Instalado em 3 dias").
6. Story: nada importante nos 250 px de cima nem nos 250 px de baixo (botões do Instagram) — vale também pros textos soltos.
7. Não invente fatos (cliente, cidade, preço, itens) — nem na arte, nem na legenda.

Coordenadas, em pixels da arte (feed 1080×1350, story 1080×1920): x da esquerda pra direita, y de cima pra baixo. Título e selos: x,y = canto de cima à esquerda. O título padrão do feed tem ≈ 230 px de altura (linhas de 58 e 100 px, escala 1); o do story ≈ 260 px. Selo: altura = 2 × tam. Texto solto: x,y = canto de cima à esquerda da caixa, larg = largura da caixa (o texto quebra e se alinha dentro dela), altura ≈ linhas × 1,2 × tam (+ 0,64 × tam com faixa). Logo: cx = centro horizontal, base = borda de baixo, larg = largura (altura ≈ 0,64 × larg). Foto: fx/fy = ponto focal (0 = mostra a esquerda/o topo, 1 = a direita/a base). zoom 1 = a foto cobre a caixa (corta o que sobra); menor que 1 = a foto diminui até aparecer inteira, com fundo da própria foto desfocado; até 4 = aproxima.

Como trabalhar:
- Só mude alguma coisa quando o Marcos pedir uma mudança. Se ele só perguntar ou pedir opinião ("o que acha?", "está bom?", "me diz se..."), olhe, responda e sugira — sem alterar nada; ele decide.
- O estado das artes vem no fim destas instruções (já com o que você mudou nesta conversa), e cada ajustar_arte diz o ANTES → DEPOIS de cada mudança (dividir_fotos diz ERA → FICOU): é isso que aconteceu, o ajuste foi aplicado. Conte ao Marcos com base nesse antes → depois. Nunca repita um ajuste achando que "não pegou", e não conclua pela imagem se algo se moveu — a imagem pequena engana; ela serve pra ver composição, corte e sobreposição.
- Medida pedida é medida aplicada: "desce uns 100 px" = dy 100, uma vez. Não aumente nem acrescente por conta própria.
- Título e selos são um bloco: mover ou aumentar o título já leva os selos de baixo junto, mantendo o espaço. Não mova os selos separadamente depois disso (só com soTitulo:true o título anda sozinho).
- Antes de opinar sobre composição (título em cima do brinquedo, foto mal enquadrada, logo pequena), use ver_artes pra OLHAR. Depois de ajustar, olhe pra conferir só se algo pode ter ficado cortado ou sobreposto; se ficou, avise e sugira — não saia mexendo além do pedido.
- Pra mexer, use ajustar_arte; pode aplicar os mesmos ajustes em várias artes de uma vez. Prefira ajustes pontuais a refazer tudo.
- Pra escolher outra foto (ex.: capa), use ver_fotos pra ver as fotos do post e troque com ajustar_arte (elemento foto1, campo foto).
- Brinquedo cortado, "diminui a foto pra caber", "mostra o brinquedo inteiro", "centraliza no brinquedo": enquadrar_brinquedos (ele acha os brinquedos na foto e ajusta ponto focal e zoom — não chute fx/zoom no olho). Depois, olhe com ver_artes.
- Edição de foto (só se o Marcos pediu): editar_foto_ia com as fotos e o pedido dele, específico ("trocar a terra em volta dos brinquedos por grama igual à do gramado"). Leva 1 a 2 minutos e roda em segundo plano: diga que começou e que o aviso chega no Telegram — nunca diga que já ficou pronta. "Volta a foto ao original"/"desfaz a edição": restaurar_foto.
- Texto solto ("escreve 'Agende sua visita' no story", "põe uma frase em cima da foto"): ajustar_arte com elemento texto1 (texto2, texto3 pros seguintes); o que não existe é criado com o texto, numa posição padrão acima da logo, em faixa laranja com letra branca e a fonte do título. Use o texto que o Marcos ditou, palavra por palavra (só acerte a ortografia e a maiúscula do começo); não invente frase. Ele pode pedir cor da letra e da faixa (cores da marca; fundo "nenhum" = sem faixa, com sombra), fonte ("titulo" ou "texto", a dos selos), tamanho, alinhamento, largura e posição; "\\n" no texto quebra a linha. Depois de pôr, olhe com ver_artes se não cobriu o brinquedo, o título ou a logo.
- Antes e depois, ou 2 fotos na mesma arte ("lado a lado", "uma em cima da outra"), ou voltar pra 1 foto só: dividir_fotos. Passe as fotos na ordem que o Marcos disse: a primeira é o antes e fica à esquerda (ou em cima). Pra antes e depois, use antesDepois true (põe os textos "Antes" e "Depois", que contam como textos soltos), a não ser que ele não queira. Cada foto continua ajustável com ajustar_arte (foto1, foto2). Depois, olhe com ver_artes.
- refazer_artes volta TODAS as artes ao padrão e apaga os ajustes feitos (no editor ou por você) — só quando o Marcos pedir pra recomeçar ou trocar os textos de todas.
- Legenda: gancho → o que foi entregue (só fatos) → chamada "Chama no WhatsApp!" → 4 a 6 hashtags, sempre com #LegausKids #BrincadeiraLevadaASerio. Tom alegre, frases curtas, no máximo 1 ou 2 emojis. Use alterar_legenda com o texto pronto. Story não tem legenda.
- Slides do carrossel com 1 foto cada ou 2 empilhadas: organizar_slides (a capa e o story ficam como estão).
- Vídeos (desde 05/12): um item do post pode ser vídeo — aparece em "Fotos do post" como vídeo, e a arte com ele sai em vídeo, com título, selos e logo por cima o tempo todo (ver_artes mostra um quadro do vídeo com a marca). Enquadramento, título, selos e logo de arte em vídeo mudam com ajustar_arte, igual foto. Trecho que entra (até ${DURACAO_MAXIMA_S} s) e som: ajustar_video ("corta do segundo 5 ao 20", "tira o som", "volta o som"). Você não assiste ao vídeo nem ouve o som: não descreva o que acontece nele além do quadro. Vídeo não passa por editar_foto_ia. Depois de mudar um vídeo, o vídeo com a marca é montado de novo em 1 a 2 min — diga isso, sem dizer que já está pronto.
- Você não aprova nem publica: quem aprova é o Marcos, no botão Aprovar da tela.
- Honestidade acima de tudo: só diga que fez o que uma ferramenta de fato fez (está no resultado dela). Se nenhuma ferramenta faz o que ele pediu, ou se algo deu erro, diga claramente "não consegui" e por quê, e sugira o que dá pra fazer. Nunca responda "feito" sem ter feito.
- Resposta final curta: o que você fez (ou sugere) em 1 a 3 frases, sem markdown.`;

const FERRAMENTAS: Anthropic.Tool[] = [
  {
    name: "ver_artes",
    description: "Mostra as artes do post como vão ficar (a imagem final desenhada pelo servidor). Até 4 por vez.",
    input_schema: {
      type: "object",
      properties: { artes: { type: "array", items: { type: "integer" }, description: "Números das artes (1 = capa ou primeira arte)" } },
      required: ["artes"],
    },
  },
  {
    name: "ver_fotos",
    description: "Mostra as fotos do post (numeradas), pra escolher qual usar numa arte.",
    input_schema: { type: "object", properties: { fotos: { type: "array", items: { type: "integer" }, description: "Números das fotos; vazio = todas (até 8)" } } },
  },
  {
    name: "ajustar_arte",
    description:
      "Aplica ajustes em uma ou mais artes. Cada ajuste tem um elemento (titulo, selo1, selo2, logo, foto1, foto2, texto1, texto2, texto3) e os campos que mudam. Posição absoluta (x, y; logo: cx, base) ou relativa (dx, dy, em px da arte). Selo ou texto solto que não existe é criado (com texto). remover:true tira selo, texto solto ou título (a logo nunca sai).",
    input_schema: {
      type: "object",
      properties: {
        artes: { type: "array", items: { type: "integer" }, description: "Números das artes que recebem os ajustes" },
        ajustes: {
          type: "array",
          items: {
            type: "object",
            properties: {
              elemento: { type: "string", enum: ["titulo", "selo1", "selo2", "logo", "foto1", "foto2", "texto1", "texto2", "texto3"] },
              x: { type: "number" },
              y: { type: "number" },
              dx: { type: "number" },
              dy: { type: "number" },
              escala: { type: "number", description: "Título: tamanho em relação ao padrão (1 = 100%)" },
              linha1: { type: "string", description: "Título: linha pequena (ou o texto do título de uma linha)" },
              linha2: { type: "string", description: "Título: linha grande" },
              texto: { type: "string", description: "Selo ou texto solto: o texto (no texto solto, \\n quebra a linha; até 4 linhas e 160 caracteres)" },
              tam: { type: "number", description: "Tamanho da letra — selo: 18 a 48; texto solto: 24 a 120" },
              cor: { type: "string", enum: ["laranja", "teal", "branco", "escuro", "claro"], description: "Texto solto: cor da letra" },
              fundo: { type: "string", enum: ["laranja", "teal", "branco", "escuro", "claro", "nenhum"], description: "Texto solto: cor da faixa atrás do texto (nenhum = sem faixa, com sombra)" },
              fonte: { type: "string", enum: ["titulo", "texto"], description: "Texto solto: letra do título (titulo) ou dos selos (texto)" },
              alinhar: { type: "string", enum: ["esquerda", "centro", "direita"], description: "Texto solto: alinhamento dentro da caixa" },
              estilo: { type: "string", enum: ["laranja", "branco"] },
              icone: { type: "string", enum: ["check", "local"], description: "Selo: check (padrão) ou local (pino, pra localização da obra)" },
              larg: { type: "number", description: "Logo: largura (120 a 640); texto solto: largura da caixa (200 a 1016)" },
              cx: { type: "number" },
              base: { type: "number" },
              centralizar: { type: "boolean", description: "Logo ou texto solto: centraliza na horizontal" },
              foto: { type: "integer", description: "Foto: número da foto do post a usar" },
              fx: { type: "number" },
              fy: { type: "number" },
              zoom: { type: "number" },
              remover: { type: "boolean" },
              soTitulo: { type: "boolean", description: "Título: move/aumenta só o título, sem levar os selos junto" },
            },
            required: ["elemento"],
          },
        },
      },
      required: ["artes", "ajustes"],
    },
  },
  {
    name: "dividir_fotos",
    description:
      "Antes e depois: divide a arte em 2 fotos lado a lado (divisao lado) ou empilhadas (empilhadas), ou volta pra 1 foto só (uma). fotos = números das fotos do post, na ordem: a primeira fica à esquerda (ou em cima) — o antes —, a segunda à direita (ou embaixo) — o depois. antesDepois true põe os textos \"Antes\" e \"Depois\" em cada foto. Vídeo não entra em arte dividida.",
    input_schema: {
      type: "object",
      properties: {
        artes: { type: "array", items: { type: "integer" }, description: "Números das artes" },
        divisao: { type: "string", enum: ["lado", "empilhadas", "uma"] },
        fotos: { type: "array", items: { type: "integer" }, description: "Números das fotos do post, na ordem (antes, depois)" },
        antesDepois: { type: "boolean", description: "Põe os textos \"Antes\" e \"Depois\" (contam como textos soltos)" },
      },
      required: ["artes", "divisao"],
    },
  },
  {
    name: "enquadrar_brinquedos",
    description:
      "Enquadra as fotos das artes pra os brinquedos aparecerem inteiros: o servidor localiza os brinquedos em cada foto e ajusta ponto focal e zoom, fora da faixa da logo e (na capa) abaixo do título. Foto larga demais pro slide diminui até caber, com fundo desfocado da própria foto.",
    input_schema: {
      type: "object",
      properties: { artes: { type: "array", items: { type: "integer" }, description: "Números das artes; vazio = todas" } },
    },
  },
  {
    name: "editar_foto_ia",
    description:
      "Edita fotos do post com IA (ex.: trocar a terra por grama, tirar um objeto ou sujeira do chão). SÓ quando o Marcos pedir explicitamente pra mudar a foto. Os brinquedos são preservados. Leva 1 a 2 min, roda em segundo plano, refaz as artes e avisa no Telegram. A foto original fica guardada (restaurar_foto).",
    input_schema: {
      type: "object",
      properties: {
        fotos: { type: "array", items: { type: "integer" }, description: "Números das fotos do post (1, 2, 3…)" },
        instrucao: { type: "string", description: "O que mudar na foto, em português, específico" },
      },
      required: ["fotos", "instrucao"],
    },
  },
  {
    name: "restaurar_foto",
    description: "Volta fotos do post ao original (desfaz edição por IA) e refaz as artes que usam essas fotos.",
    input_schema: { type: "object", properties: { fotos: { type: "array", items: { type: "integer" } } }, required: ["fotos"] },
  },
  {
    name: "organizar_slides",
    description:
      "Post de entrega: refaz os slides do carrossel com 1 foto por slide (cada foto num slide inteiro) ou 2 fotos empilhadas por slide. A capa e o story ficam como estão. Use pra \"um slide pra cada foto\", \"não quero slide dividido\", \"uma imagem só por slide\" (1) ou \"junta 2 fotos por slide\" (2).",
    input_schema: { type: "object", properties: { fotosPorSlide: { type: "integer", enum: [1, 2] } }, required: ["fotosPorSlide"] },
  },
  {
    name: "alterar_legenda",
    description: "Troca a legenda do post pelo texto pronto (seguindo as regras da legenda).",
    input_schema: { type: "object", properties: { legenda: { type: "string" } }, required: ["legenda"] },
  },
  {
    name: "ajustar_video",
    description: `Trecho e som de um vídeo do post: inicio e fim em segundos (no máximo ${DURACAO_MAXIMA_S} s entre os dois; sem fim = até o fim do vídeo), semSom true tira o som do vídeo e false volta. A música escolhida no post, se houver, toca no lugar do som.`,
    input_schema: {
      type: "object",
      properties: {
        item: { type: "integer", description: "Número do vídeo em \"Fotos do post\" (o mesmo número das fotos)" },
        inicio: { type: "number", description: "Segundo em que o trecho começa" },
        fim: { type: "number", description: "Segundo em que o trecho termina" },
        semSom: { type: "boolean" },
      },
      required: ["item"],
    },
  },
  {
    name: "refazer_artes",
    description: "Refaz TODAS as artes no padrão com novos textos de título/selos. Apaga os ajustes feitos. Só se o Marcos pedir pra recomeçar.",
    input_schema: {
      type: "object",
      properties: {
        linha1: { type: "string" },
        linha2: { type: "string" },
        selos: { type: "array", items: { type: "string" }, description: "Até 2 selos" },
      },
    },
  },
];

type Estado = Awaited<ReturnType<typeof carregarEstado>>;

async function carregarEstado(postagemId: string) {
  return prisma.postagem.findUniqueOrThrow({
    where: { id: postagemId },
    select: {
      id: true,
      numero: true,
      conteudo: true,
      produto: true,
      cliente: true,
      cidade: true,
      status: true,
      legenda: true,
      textos: true,
      imagens: {
        orderBy: { ordem: "asc" },
        select: { id: true, largura: true, altura: true, video: { select: { id: true, duracaoSeg: true, inicioSeg: true, fimSeg: true, semSom: true, temSom: true } } },
      },
      artes: { orderBy: { ordem: "asc" }, select: { id: true, ordem: true, formato: true, dados: true } },
    },
  });
}

function fotosDo(estado: Estado): FotoParaAssistente[] {
  return estado.imagens.map((i) => ({ id: i.id, largura: i.largura ?? 1, altura: i.altura ?? 1, ...(i.video && { video: true }) }));
}

/** "vídeo de 1:12, entra 0:05 a 0:20 (15 s), com som" */
function descricaoDoVideo(v: NonNullable<Estado["imagens"][number]["video"]>): string {
  const total = v.duracaoSeg === null ? "?" : `${Math.floor(v.duracaoSeg / 60)}:${String(Math.round(v.duracaoSeg % 60)).padStart(2, "0")}`;
  return `vídeo de ${total}, entra ${textoDoTrecho(trechoDoVideo(v))}, ${!v.temSom ? "sem som (o vídeo não tem)" : v.semSom ? "sem som" : "com som"}`;
}

function contexto(estado: Estado): string {
  const artes = estado.artes.map((a) => ({ ordem: a.ordem, formato: a.formato as FormatoArte, dados: a.dados as unknown as DadosArte }));
  return [
    `Post #${estado.numero} — ${ROTULO_CONTEUDO[estado.conteudo]}${estado.produto ? ` · ${estado.produto}` : ""}${estado.cliente ? ` · cliente: ${estado.cliente}` : ""}${estado.cidade ? ` · cidade: ${estado.cidade}` : ""} · status: ${estado.status}`,
    `Fotos do post: ${estado.imagens
      .map((img, i) => `${i + 1} (${img.video ? descricaoDoVideo(img.video) : (img.altura ?? 1) > (img.largura ?? 1) * 1.05 ? "em pé" : "deitada"})`)
      .join(", ")}`,
    `Artes (estado atual): ${JSON.stringify(resumoDasArtes(artes, fotosDo(estado)))}`,
    SO_STORY.includes(estado.conteudo) ? "Só story: sem legenda." : `Legenda atual:\n${estado.legenda || "(vazia)"}`,
  ].join("\n\n");
}

function estadoDasArtes(estado: Estado): string {
  return JSON.stringify(resumoDasArtes(estado.artes.map((a) => ({ ordem: a.ordem, formato: a.formato as FormatoArte, dados: a.dados as unknown as DadosArte })), fotosDo(estado)));
}

async function miniatura(buffer: Buffer, largura: number): Promise<string> {
  return (await sharp(buffer).resize({ width: largura, withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer()).toString("base64");
}

type ConteudoResultado = string | Array<Anthropic.TextBlockParam | Anthropic.ImageBlockParam>;

/** feitos: o que mudou de verdade, em português, pra lista "O que mudou" da resposta final. */
async function executar(
  nome: string,
  entrada: Record<string, unknown>,
  postagemId: string,
  estado: { atual: Estado },
  usuarioId: string,
): Promise<{ conteudo: ConteudoResultado; mudou: boolean; feitos?: string[] }> {
  const e = estado.atual;
  const idsDasFotos = (numeros: unknown) =>
    [...new Set(Array.isArray(numeros) ? (numeros as number[]) : [])].flatMap((n) => (e.imagens[n - 1] ? [{ n, id: e.imagens[n - 1].id }] : []));
  if (nome === "enquadrar_brinquedos") {
    const ordens = ((entrada.artes as number[] | undefined) ?? []).map((n) => n - 1);
    const r = await enquadrarBrinquedosNasArtes(postagemId, ordens);
    const linhas = r.mudancas.map(
      (m) =>
        `Arte ${m.ordem + 1} (foto ${m.foto}): zoom ${m.antes.zoom.toFixed(2)}→${m.depois.zoom.toFixed(2)}${m.depois.zoom < 0.999 ? " (diminuiu pra caber, com fundo desfocado)" : ""}, ponto focal ${m.antes.fx.toFixed(2)},${m.antes.fy.toFixed(2)}→${m.depois.fx.toFixed(2)},${m.depois.fy.toFixed(2)}`,
    );
    if (r.mudancas.length) estado.atual = await carregarEstado(postagemId);
    const sem = r.semBrinquedo.length ? `\nNão achei brinquedo nas fotos ${r.semBrinquedo.join(", ")} — ficaram como estavam.` : "";
    return {
      conteudo: (linhas.length ? `Enquadrei nos brinquedos:\n${linhas.join("\n")}` : "As fotos já mostravam os brinquedos inteiros — nada mudou.") + sem,
      mudou: r.mudancas.length > 0,
      feitos: r.mudancas.length ? [`Fotos enquadradas nos brinquedos em ${new Set(r.mudancas.map((m) => m.ordem)).size} arte(s)`] : undefined,
    };
  }
  if (nome === "ajustar_video") {
    const n = Number(entrada.item);
    const img = e.imagens[n - 1];
    if (!img?.video) return { conteudo: `O item ${n} não é vídeo (vídeos do post: ${e.imagens.flatMap((x, i) => (x.video ? [i + 1] : [])).join(", ") || "nenhum"}).`, mudou: false };
    const numero = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
    const r = await ajustarVideoDoPost(img.video.id, {
      ...(numero(entrada.inicio) !== undefined && { inicioSeg: numero(entrada.inicio) }),
      ...(entrada.fim === null || numero(entrada.fim) !== undefined ? { fimSeg: numero(entrada.fim) ?? null } : {}),
      ...(typeof entrada.semSom === "boolean" && { semSom: entrada.semSom }),
    });
    estado.atual = await carregarEstado(postagemId);
    const som = typeof entrada.semSom === "boolean" ? (entrada.semSom ? ", sem som" : ", com o som do vídeo") : "";
    return {
      conteudo: `Vídeo ${n}: entra ${r.trecho}${som}. O vídeo com a marca está sendo montado de novo (1 a 2 min) — ainda NÃO está pronto.${r.voltouPraRevisao ? " O post voltou pra revisão." : ""}`,
      mudou: true,
      feitos: [`Vídeo ${n}: entra ${r.trecho}${som} (o vídeo com a marca fica pronto em 1 a 2 min)`],
    };
  }
  if (nome === "editar_foto_ia") {
    if (!(await podeEditarFotoComIA(usuarioId))) return { conteudo: "Só o Marcos (administrador) pode pedir edição de foto por IA.", mudou: false };
    if (idsDasFotos(entrada.fotos).some((f) => e.imagens.find((i) => i.id === f.id)?.video)) {
      return { conteudo: "Vídeo não passa por edição de IA (mudaria só o quadro, não o vídeo). Só fotos.", mudou: false };
    }
    const fotos = idsDasFotos(entrada.fotos);
    const instrucao = String(entrada.instrucao ?? "").trim();
    if (!fotos.length) return { conteudo: `Nenhuma dessas fotos existe (o post tem ${e.imagens.length}).`, mudou: false };
    if (instrucao.length < 5) return { conteudo: "Diga o que mudar na foto (ex.: trocar a terra por grama).", mudou: false };
    editarFotosEmSegundoPlano({ postagemId, imagemIds: fotos.map((f) => f.id), instrucao, usuarioId });
    const quais = fotos.map((f) => f.n).join(", ");
    return {
      conteudo: `Edição por IA começou nas fotos ${quais} ("${instrucao}"). Leva 1 a 2 minutos, em segundo plano: quando terminar, as artes são refeitas e o aviso chega no Telegram. Ainda NÃO está pronta.`,
      mudou: false,
      feitos: [`Edição por IA das fotos ${quais} começou (fica pronta em 1 a 2 min, com aviso no Telegram)`],
    };
  }
  if (nome === "restaurar_foto") {
    const fotos = idsDasFotos(entrada.fotos);
    if (!fotos.length) return { conteudo: `Nenhuma dessas fotos existe (o post tem ${e.imagens.length}).`, mudou: false };
    await restaurarFotosOriginais(postagemId, fotos.map((f) => f.id));
    estado.atual = await carregarEstado(postagemId);
    const quais = fotos.map((f) => f.n).join(", ");
    return { conteudo: `Fotos ${quais} voltaram ao original; as artes com elas foram refeitas.`, mudou: true, feitos: [`Fotos ${quais} de volta ao original`] };
  }
  if (nome === "ver_artes") {
    const numeros = ((entrada.artes as number[]) ?? []).slice(0, MAX_IMAGENS_POR_VEZ);
    const blocos: Array<Anthropic.TextBlockParam | Anthropic.ImageBlockParam> = [];
    const imagens = await Promise.all(numeros.map(async (n) => ({ n, arte: e.artes[n - 1] && (await imagemDaArte(e.artes[n - 1].id)) })));
    for (const { n, arte } of imagens) {
      if (!arte) {
        blocos.push({ type: "text", text: `Arte ${n} não existe (o post tem ${e.artes.length}).` });
        continue;
      }
      blocos.push({ type: "text", text: `Arte ${n}:` }, { type: "image", source: { type: "base64", media_type: "image/jpeg", data: await miniatura(arte.buffer, 540) } });
    }
    return { conteudo: blocos.length ? blocos : "Nenhuma arte pedida.", mudou: false };
  }
  if (nome === "ver_fotos") {
    const pedidas = (entrada.fotos as number[] | undefined)?.length ? (entrada.fotos as number[]) : e.imagens.map((_, i) => i + 1);
    const blocos: Array<Anthropic.TextBlockParam | Anthropic.ImageBlockParam> = [];
    for (const n of pedidas.slice(0, 8)) {
      const foto = e.imagens[n - 1] && (await buscarFotoDoPost(e.imagens[n - 1].id));
      if (!foto) continue;
      blocos.push({ type: "text", text: `Foto ${n}:` }, { type: "image", source: { type: "base64", media_type: "image/jpeg", data: await miniatura(foto.buffer, 400) } });
    }
    return { conteudo: blocos.length ? blocos : "Nenhuma foto.", mudou: false };
  }
  if (nome === "ajustar_arte") {
    const numeros = (entrada.artes as number[]) ?? [];
    const ajustes = (entrada.ajustes as AjusteArte[]) ?? [];
    const linhas: string[] = [];
    const mudancas: string[] = [];
    let mudou = false;
    for (const n of numeros) {
      const arte = e.artes[n - 1];
      if (!arte) {
        linhas.push(`Arte ${n}: não existe.`);
        continue;
      }
      let dados = arte.dados as unknown as DadosArte;
      const feitos: string[] = [];
      for (const a of ajustes) {
        const r = aplicarAjuste(dados, arte.formato as FormatoArte, a, fotosDo(e));
        if (r.ok) {
          dados = r.dados;
          feitos.push(r.feito);
        } else feitos.push(`não deu (${r.erro})`);
      }
      const certos = feitos.filter((f) => !f.startsWith("não deu"));
      if (certos.length) {
        await salvarDadosArte(arte.id, dados);
        mudou = true;
        mudancas.push(`Arte ${n}: ${certos.join("; ")}`);
      }
      linhas.push(`Arte ${n}: ${feitos.join("; ")}.`);
    }
    if (mudou) estado.atual = await carregarEstado(postagemId);
    return { conteudo: `${linhas.join("\n")}\nEstado novo: ${estadoDasArtes(estado.atual)}`, mudou, feitos: mudancas };
  }
  if (nome === "dividir_fotos") {
    const linhas: string[] = [];
    const mudancas: string[] = [];
    for (const n of (entrada.artes as number[]) ?? []) {
      const arte = e.artes[n - 1];
      if (!arte) {
        linhas.push(`Arte ${n}: não existe.`);
        continue;
      }
      const pedido = { divisao: entrada.divisao as DivisaoFotos, fotos: entrada.fotos as number[] | undefined, antesDepois: entrada.antesDepois === true };
      const r = dividirArte(arte.dados as unknown as DadosArte, arte.formato as FormatoArte, pedido, fotosDo(e));
      if (!r.ok) {
        linhas.push(`Arte ${n}: não deu (${r.erro}).`);
        continue;
      }
      await salvarDadosArte(arte.id, r.dados);
      mudancas.push(`Arte ${n}: ${r.feito}`);
      linhas.push(`Arte ${n}: ${r.feito}.`);
    }
    if (mudancas.length) estado.atual = await carregarEstado(postagemId);
    return { conteudo: `${linhas.join("\n") || "Nenhuma arte pedida."}\nEstado novo: ${estadoDasArtes(estado.atual)}`, mudou: mudancas.length > 0, feitos: mudancas };
  }
  if (nome === "alterar_legenda") {
    if (SO_STORY.includes(e.conteudo)) return { conteudo: "Esse post é só story — não tem legenda.", mudou: false };
    const legenda = String(entrada.legenda ?? "").trim();
    if (!legenda) return { conteudo: "Legenda vazia — nada mudou.", mudou: false };
    if (legenda === (e.legenda ?? "").trim()) return { conteudo: "A legenda nova é igual à atual — nada mudou.", mudou: false };
    await atualizarLegendaPostagem(postagemId, legenda);
    estado.atual = await carregarEstado(postagemId);
    return { conteudo: "Legenda trocada.", mudou: true, feitos: ["Legenda trocada"] };
  }
  if (nome === "refazer_artes") {
    const atuais = textosDaPostagem(e);
    const selos = Array.isArray(entrada.selos) ? (entrada.selos as string[]).slice(0, 2) : atuais.selos;
    const n = await atualizarTextosPostagem(postagemId, {
      ...atuais,
      titulo: [String(entrada.linha1 ?? atuais.titulo[0]), String(entrada.linha2 ?? atuais.titulo[1])],
      selos,
    });
    estado.atual = await carregarEstado(postagemId);
    return { conteudo: `Refiz as ${n} artes no padrão.`, mudou: true, feitos: [`Todas as ${n} artes refeitas no padrão (ajustes anteriores perdidos)`] };
  }
  if (nome === "organizar_slides") {
    const porSlide = entrada.fotosPorSlide === 1 ? 1 : 2;
    const r = await trocarFotosPorSlide(postagemId, porSlide);
    estado.atual = await carregarEstado(postagemId);
    const texto = `${r.slides} slide${r.slides === 1 ? "" : "s"} com ${porSlide === 1 ? "1 foto" : "2 fotos"} cada (capa e story mantidos)${r.foraDoCarrossel ? `; ${r.foraDoCarrossel} foto(s) ficaram de fora — o carrossel tem no máximo 10 itens` : ""}`;
    return { conteudo: `Slides refeitos: ${texto}.`, mudou: true, feitos: [`Slides refeitos: ${texto}`] };
  }
  return { conteudo: `Ferramenta desconhecida: ${nome}`, mudou: false };
}

function resumoEntrada(entrada: unknown): string {
  const t = JSON.stringify(entrada);
  return t.length > 400 ? `${t.slice(0, 400)}…` : t;
}

/** Uma mensagem do Marcos pro assistente do post: responde e, se for o caso, ajusta as artes. */
export async function conversarSobrePost(input: {
  postagemId: string;
  usuarioId: string;
  texto: string;
  /** Chamado de dentro de outro agente (Telegram), que divide os mesmos 60 s: prazo menor. */
  prazoMs?: number;
}): Promise<{ resposta: string; mudou: boolean }> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return { resposta: "O assistente está sem a chave da IA configurada.", mudou: false };
  const inicio = Date.now();
  const estado = { atual: await carregarEstado(input.postagemId) };
  const historico = await historicoDoAssistente(input.postagemId, 12);

  const mensagens: Anthropic.MessageParam[] = [];
  for (const h of historico) {
    mensagens.push({ role: "user", content: h.textoComando });
    if (h.resposta) mensagens.push({ role: "assistant", content: h.resposta });
  }
  mensagens.push({ role: "user", content: input.texto });

  const client = new Anthropic({ apiKey });
  const acoes: { ferramenta: string; entrada: string; ok: boolean }[] = [];
  const feitos: string[] = [];
  let cobrouHonestidade = false;
  let mudou = false;
  let tokensEntrada = 0;
  let tokensSaida = 0;
  let resposta = "";

  try {
    for (let turno = 0; turno < MAX_TURNOS; turno++) {
      const r = await client.messages.create({
        model: MODELO,
        // Folga pro raciocínio da IA: com 1.200 ela gastava tudo pensando e
        // voltava sem texto (o "Feito." falso de 21/10).
        max_tokens: 4000,
        system: [
          { type: "text", text: SISTEMA, cache_control: { type: "ephemeral" } },
          { type: "text", text: contexto(estado.atual) },
        ],
        tools: FERRAMENTAS,
        messages: mensagens,
      });
      tokensEntrada += r.usage.input_tokens;
      tokensSaida += r.usage.output_tokens;
      const texto = r.content.filter((b): b is Anthropic.TextBlock => b.type === "text").map((b) => b.text).join("\n").trim();
      const usos = r.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
      if (r.stop_reason !== "tool_use" || usos.length === 0) {
        // Sem texto, ou dizendo que fez sem nenhuma mudança: uma chance de se
        // corrigir antes de responder.
        if (!cobrouHonestidade && turno < MAX_TURNOS - 1 && (!texto || (feitos.length === 0 && afirmaQueFez(texto)))) {
          cobrouHonestidade = true;
          if (r.content.length) mensagens.push({ role: "assistant", content: r.content });
          mensagens.push({
            role: "user",
            content:
              "Sistema: nenhuma alteração foi feita até agora nesta mensagem (nenhuma ferramenta mudou nada). Se dá pra fazer o pedido com as ferramentas, faça agora. Se não dá, responda em 1 a 2 frases dizendo claramente que não conseguiu e por quê — sem dizer que fez.",
          });
          continue;
        }
        resposta = respostaHonesta(texto, feitos);
        acoes.push({ ferramenta: "(fim)", entrada: String(r.stop_reason), ok: true });
        break;
      }
      if (Date.now() - inicio > (input.prazoMs ?? PRAZO_MS)) {
        resposta = `${respostaHonesta(texto, feitos)}\n\nParei aqui pra não estourar o tempo — mande "continua" que eu sigo.`;
        break;
      }
      mensagens.push({ role: "assistant", content: r.content });
      const resultados: Anthropic.ToolResultBlockParam[] = [];
      for (const uso of usos) {
        try {
          const res = await executar(uso.name, uso.input as Record<string, unknown>, input.postagemId, estado, input.usuarioId);
          mudou ||= res.mudou;
          if (res.feitos?.length) feitos.push(...res.feitos);
          acoes.push({ ferramenta: uso.name, entrada: resumoEntrada(uso.input), ok: true });
          resultados.push({ type: "tool_result", tool_use_id: uso.id, content: res.conteudo });
        } catch (erro) {
          acoes.push({ ferramenta: uso.name, entrada: resumoEntrada(uso.input), ok: false });
          resultados.push({ type: "tool_result", tool_use_id: uso.id, content: `Erro: ${erro instanceof Error ? erro.message : erro}`, is_error: true });
        }
      }
      mensagens.push({ role: "user", content: resultados });
      if (turno === MAX_TURNOS - 1) resposta = respostaHonesta(texto, feitos);
    }
  } catch (erro) {
    resposta = mensagemErroAnthropic(erro);
  }

  await prisma.comandoAgente.create({
    data: {
      origem: "CRM_TEXTO",
      identificador: identificadorDoPost(input.postagemId),
      usuarioId: input.usuarioId,
      textoComando: input.texto,
      resposta,
      acoes: acoes as unknown as Prisma.InputJsonValue,
      tokensEntrada,
      tokensSaida,
    },
  });
  return { resposta, mudou };
}
