import "server-only";
import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { processarBotaoAgente, processarComandoAgente } from "@/lib/server/agente";
import { importarExtratoDaMensagem } from "@/lib/server/conciliacao-bancaria";
import { tokenPush } from "@/lib/server/push-bancario";
import { URL_BASE } from "@/lib/constants/app";
import { transcreverAudio } from "@/lib/server/transcricao";
import { guardarArquivoDaConversa, guardarFotoDaConversa } from "@/lib/server/agente-fotos";
import { agenteLigado, dividirMensagem, paraHtmlTelegram, type Botoes } from "@/lib/utils/agente-canal";
import { gerarArquivoParaEnviar, type ArquivoGerado, type ArquivoParaEnviar } from "@/lib/server/agente-arquivos";
import { idsAutorizados, lerUpdate, type UpdateLido } from "@/lib/utils/telegram";

// Canal do Telegram exclusivo do Marcos (pedido de 2026-10-07). Recebe por
// webhook na Vercel (decisão do Marcos: continua funcionando com o servidor
// da Legaus fora do ar) — ver app/api/telegram/. Só responde a quem está em
// TELEGRAM_ALLOWED_IDS E ligado a um usuário do CRM (User.telegramId);
// qualquer outro ID é ignorado em silêncio e fica registrado.
//
// Este arquivo é só o ADAPTADOR: baixa o que veio (áudio, foto, PDF,
// extrato), entrega pro núcleo do agente (lib/server/agente.ts) e desenha a
// resposta (HTML + botões). Nenhuma regra de negócio mora aqui.
//
// O token (TELEGRAM_BOT_TOKEN) nunca vai pra log nem pra mensagem de erro:
// ele faz parte da URL da API do Telegram.

const API_TELEGRAM = "https://api.telegram.org";
/** Bots só baixam arquivo de até 20 MB pela API do Telegram. */
const LIMITE_ARQUIVO = 20 * 1024 * 1024;

function tokenDoBot(): string {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN não configurado.");
  return token;
}

export function telegramConfigurado(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim());
}

export function idsAutorizadosTelegram(): Set<string> {
  return idsAutorizados(process.env.TELEGRAM_ALLOWED_IDS);
}

/**
 * Segredo que o Telegram manda em todo webhook (header
 * X-Telegram-Bot-Api-Secret-Token). Derivado do token, pra não precisar de
 * outra variável; prova que o update veio do Telegram e não de um curioso
 * que achou o endereço.
 */
export function segredoWebhook(): string {
  return crypto.createHash("sha256").update(`webhook-legaus:${tokenDoBot()}`).digest("hex");
}

export function segredoConfere(recebido: string | null): boolean {
  if (!recebido) return false;
  const esperado = Buffer.from(segredoWebhook());
  const veio = Buffer.from(recebido);
  return veio.length === esperado.length && crypto.timingSafeEqual(veio, esperado);
}

export async function chamarTelegram<T = unknown>(metodo: string, corpo: Record<string, unknown> = {}): Promise<T> {
  let resposta: Response;
  try {
    resposta = await fetch(`${API_TELEGRAM}/bot${tokenDoBot()}/${metodo}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(corpo),
    });
  } catch {
    // O erro original do fetch pode trazer a URL, que tem o token.
    throw new Error(`Telegram ${metodo}: falha de rede`);
  }
  const json = (await resposta.json().catch(() => null)) as { ok?: boolean; result?: T; description?: string } | null;
  if (!json?.ok) throw new Error(`Telegram ${metodo}: ${json?.description ?? `HTTP ${resposta.status}`}`);
  return json.result as T;
}

export function enviarMensagemTelegram(chatId: string, texto: string) {
  return chamarTelegram("sendMessage", { chat_id: chatId, text: texto });
}

/** Resposta do núcleo desenhada no Telegram: HTML, quebrada se for longa, botões na última parte. */
/** Arquivo (PDF do orçamento, card do produto, vídeo do post) no chat: foto pra imagem, vídeo pra MP4, documento pro resto. */
export async function enviarArquivoTelegram(chatId: string, arquivo: ArquivoGerado): Promise<void> {
  const metodo = arquivo.mime.startsWith("image/") ? "sendPhoto" : arquivo.mime === "video/mp4" ? "sendVideo" : "sendDocument";
  const form = new FormData();
  form.append("chat_id", chatId);
  if (arquivo.legenda) form.append("caption", arquivo.legenda.slice(0, 1000));
  if (metodo === "sendVideo") form.append("supports_streaming", "true");
  const campo = { sendPhoto: "photo", sendVideo: "video", sendDocument: "document" }[metodo];
  form.append(campo, new Blob([new Uint8Array(arquivo.bytes)], { type: arquivo.mime }), arquivo.nome);
  let resposta: Response;
  try {
    resposta = await fetch(`${API_TELEGRAM}/bot${tokenDoBot()}/${metodo}`, { method: "POST", body: form });
  } catch {
    throw new Error(`Telegram ${metodo}: falha de rede`);
  }
  const json = (await resposta.json().catch(() => null)) as { ok?: boolean; description?: string } | null;
  if (!json?.ok) throw new Error(`Telegram ${metodo}: ${json?.description ?? `HTTP ${resposta.status}`}`);
}

export async function enviarRespostaTelegram(chatId: string, resposta: { mensagem: string; botoes?: Botoes; arquivos?: ArquivoParaEnviar[] }): Promise<void> {
  const partes = dividirMensagem(resposta.mensagem.trim() || "Feito.");
  for (let i = 0; i < partes.length; i++) {
    const botoes = i === partes.length - 1 ? resposta.botoes : undefined;
    const teclado = botoes?.length ? { inline_keyboard: botoes.map((linha) => linha.map((b) => ({ text: b.texto, callback_data: b.dados }))) } : undefined;
    try {
      await chamarTelegram("sendMessage", {
        chat_id: chatId,
        text: paraHtmlTelegram(partes[i]),
        parse_mode: "HTML",
        reply_markup: teclado,
        link_preview_options: { is_disabled: true },
      });
    } catch (erro) {
      // Marcação que o Telegram não aceitou: vai sem formatação.
      if (!(erro instanceof Error && /parse entities/i.test(erro.message))) throw erro;
      await chamarTelegram("sendMessage", { chat_id: chatId, text: partes[i], reply_markup: teclado });
    }
  }
  // Depois do texto, os arquivos que o agente entregou pra quem pediu.
  for (const arquivo of resposta.arquivos ?? []) {
    await enviarArquivoTelegram(chatId, await gerarArquivoParaEnviar(arquivo));
  }
}

async function baixarArquivoTelegram(fileId: string): Promise<Buffer> {
  const info = await chamarTelegram<{ file_path?: string }>("getFile", { file_id: fileId });
  if (!info.file_path) throw new Error("o Telegram não devolveu o arquivo");
  let r: Response;
  try {
    r = await fetch(`${API_TELEGRAM}/file/bot${tokenDoBot()}/${info.file_path}`);
  } catch {
    throw new Error("falha de rede ao baixar o arquivo do Telegram");
  }
  if (!r.ok) throw new Error(`o Telegram respondeu HTTP ${r.status} ao baixar o arquivo`);
  return Buffer.from(await r.arrayBuffer());
}

function ehDuplicado(erro: unknown): boolean {
  return erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === "P2002";
}

/** ID de fora da lista (ou fora de conversa privada): não responde, só registra quem foi. */
async function registrarIgnorado(u: UpdateLido, motivo: string): Promise<void> {
  console.warn(`[telegram] ignorado (${motivo}): ID ${u.fromId}${u.username ? ` @${u.username}` : ""}, ${u.tipo}.`);
  try {
    await prisma.comandoAgente.create({
      data: {
        origem: "TELEGRAM",
        identificador: `tg:${u.fromId}`,
        // Só quem e o tipo — o conteúdo de quem não é autorizado não é guardado.
        textoComando: `[ignorado: ${motivo}${u.username ? `, @${u.username}` : ""}${u.primeiroNome ? `, ${u.primeiroNome}` : ""}, ${u.tipo}]`,
        status: "CANCELADO",
        externalId: `tg:${u.updateId}`,
      },
    });
  } catch (erro) {
    if (!ehDuplicado(erro)) throw erro;
  }
}

function textoDeAjuda(nome: string): string {
  return [
    `Olá, ${nome}! 👋 Sou o agente do CRM da Legaus Kids, aqui no seu Telegram privado — ninguém mais vê esta conversa.`,
    "",
    "Pode falar por texto ou áudio, do mesmo jeito que no WhatsApp:",
    "• *Despesas*: \"gastei 250 no posto Ipiranga\", ou a foto/PDF do comprovante — confirmo com botões.",
    "• *Extrato*: mande o arquivo .ofx do banco que eu importo pra conciliação.",
    "• *CRM*: tarefas, negócios, clientes, orçamentos e resumos (\"o que tenho hoje?\").",
    "• *Posts*: fotos e vídeos da obra com \"cria o post da entrega\" — eu monto no Marketing.",
    "",
    "Ações que mandam algo pra cliente ou apagam dados pedem confirmação antes.",
  ].join("\n");
}

type Usuario = { id: string; nome: string; isAdmin: boolean };

/** /push: como configurar o MacroDroid pra encaminhar as notificações do Sicredi (só administrador). */
function instrucoesDoPush(): string {
  return [
    "📲 *MacroDroid — notificações dos bancos* (uma macro por app, no celular onde chegam as notificações):",
    "",
    "1. Nova macro → *Gatilho*: Notificação recebida → o app do banco.",
    "2. *Ação*: Requisição HTTP (HTTP Request):",
    "• Método: POST",
    `• URL do *Sicredi*: ${URL_BASE}/api/push/sicredi`,
    `• URL da *InfinitePay*: ${URL_BASE}/api/push/infinitepay`,
    "• Cabeçalho: Authorization, com o valor lá embaixo (o mesmo nas duas)",
    "• Corpo: tipo *text/plain*, com o *título da notificação*, uma quebra de linha e o *texto grande da notificação* (pelo botão de texto mágico).",
    "3. Dá pra duplicar a macro do Sicredi e trocar só o app e a URL.",
    "4. Salve e faça um Pix de teste de R$ 0,01: a pergunta chega aqui.",
    "",
    "Valor do cabeçalho Authorization (só abre essa rota, nada mais do CRM):",
    `Bearer ${tokenPush()}`,
  ].join("\n");
}
type Resposta = { mensagem: string; botoes?: Botoes; arquivos?: ArquivoParaEnviar[] };

/** Quanto esperar as outras fotos de um álbum chegarem (vêm em updates separados, em ~1 s). */
const ESPERA_ALBUM_MS = 3500;
/** Depois disso, o máximo a mais pra quem chegou terminar de ser guardado (vídeo demora mais pra baixar). */
const ESPERA_ALBUM_MAXIMA_MS = 15_000;

function esperar(ms: number): Promise<void> {
  return new Promise((ok) => setTimeout(ok, ms));
}

/** Marca provisória do registro de uma foto de álbum (ver fotoDeAlbumSemLegenda). */
function marcaDoAlbum(grupo: string, comLegenda: boolean): string {
  return `[álbum ${grupo}${comLegenda ? " com legenda" : ""}]`;
}

/**
 * Espera o resto do álbum: os outros itens chegam em updates separados, quase
 * juntos, e cada um só troca a marca provisória depois de guardado. Com
 * vídeo (2026-12-05), 3,5 s fixos não bastavam: o vídeo ainda estava baixando
 * quando o pedido da legenda montava o post.
 */
async function esperarOAlbum(identificador: string, grupo: string): Promise<void> {
  await esperar(ESPERA_ALBUM_MS);
  const limite = Date.now() + ESPERA_ALBUM_MAXIMA_MS;
  while (Date.now() < limite) {
    const chegando = await prisma.comandoAgente.count({
      where: { identificador, criadoEm: { gte: new Date(Date.now() - 5 * 60 * 1000) }, textoComando: marcaDoAlbum(grupo, false) },
    });
    if (!chegando) return;
    await esperar(500);
  }
}

/**
 * Foto (ou vídeo, desde 2026-12-05) de álbum sem legenda: só guarda (fica na
 * memória da conversa por 30 min) e não responde — o pedido vem na legenda
 * de outro item do álbum, ou numa mensagem depois. Se o álbum inteiro veio
 * sem legenda, só o primeiro item responde, uma vez, perguntando o que fazer.
 */
async function fotoDeAlbumSemLegenda(u: UpdateLido, identificador: string, comandoId: string, bytes: Buffer): Promise<{ resposta: Resposta | null; gravado: boolean }> {
  const grupo = u.grupoMidia as string;
  // Guarda primeiro e só então troca a marca provisória: quem tem a legenda espera por isso (esperarOAlbum).
  try {
    if (u.tipo === "video") await guardarArquivoDaConversa(comandoId, { bytes, mimetype: u.arquivo?.mime ?? "video/mp4", nome: u.arquivo?.nome ?? "video.mp4" });
    else await guardarFotoDaConversa(comandoId, bytes);
  } finally {
    await prisma.comandoAgente.update({ where: { id: comandoId }, data: { textoComando: `[foto do álbum ${grupo}]` } });
  }
  await esperarOAlbum(identificador, grupo);
  const doAlbum = await prisma.comandoAgente.findMany({
    where: {
      identificador,
      criadoEm: { gte: new Date(Date.now() - 5 * 60 * 1000) },
      OR: [{ textoComando: `[foto do álbum ${grupo}]` }, { textoComando: marcaDoAlbum(grupo, false) }, { textoComando: marcaDoAlbum(grupo, true) }],
    },
    select: { textoComando: true, externalId: true },
  });
  const temLegenda = doAlbum.some((c) => c.textoComando === marcaDoAlbum(grupo, true));
  const primeiro = Math.min(...doAlbum.map((c) => Number(c.externalId?.replace("tg:", "") ?? Infinity)));
  if (temLegenda || primeiro !== u.updateId) return { resposta: null, gravado: true };
  const itens = doAlbum.length > 1 ? `${doAlbum.length} fotos/vídeos` : u.tipo === "video" ? "o vídeo" : "a foto";
  const resposta = `📷 Recebi ${itens}. O que eu faço com ${doAlbum.length > 1 ? "eles" : u.tipo === "video" ? "ele" : "ela"}? Ex.: *prepara o post de entrega do Kidplay* — eu monto as artes no Marketing.`;
  await prisma.comandoAgente.update({ where: { id: comandoId }, data: { resposta } });
  return { resposta: { mensagem: resposta }, gravado: true };
}

/**
 * O que fazer com o update de quem está autorizado. `gravado` = o núcleo
 * já registrou o resultado no ComandoAgente do update (comandoId).
 */
async function responderUpdate(u: UpdateLido, usuario: Usuario, identificador: string, comandoId: string): Promise<{ resposta: Resposta | null; gravado: boolean }> {
  if (u.tipo === "botao") {
    // Tira o teclado da mensagem tocada antes de tudo: dois toques seguidos
    // não fazem a mesma coisa duas vezes.
    if (u.mensagemId) {
      await chamarTelegram("editMessageReplyMarkup", { chat_id: u.chatId, message_id: u.mensagemId, reply_markup: { inline_keyboard: [] } }).catch(() => {});
    }
    const r = await processarBotaoAgente({ identificador, usuarioId: usuario.id, dados: u.texto ?? "" });
    return { resposta: r ? { mensagem: r.resposta, botoes: r.botoes, arquivos: r.arquivos } : { mensagem: "Esse botão não vale mais — me diga por texto o que precisa." }, gravado: false };
  }

  const texto = u.texto?.trim() ?? "";
  if (/^\/(start|ajuda|help)\b/i.test(texto)) return { resposta: { mensagem: textoDeAjuda(usuario.nome) }, gravado: false };
  if (/^\/push\b/i.test(texto)) {
    return { resposta: { mensagem: usuario.isAdmin ? instrucoesDoPush() : "Só administrador configura o push do banco." }, gravado: false };
  }

  if (u.tipo === "outro" || (u.tipo === "texto" && !texto)) {
    return { resposta: { mensagem: "Por enquanto eu entendo texto, áudio, foto, vídeo e documento (PDF ou extrato .ofx)." }, gravado: false };
  }

  await chamarTelegram("sendChatAction", { chat_id: u.chatId, action: "typing" }).catch(() => {});
  const base = { origem: "TELEGRAM" as const, identificador, usuarioId: usuario.id, comandoId };

  if (u.arquivo && (u.arquivo.tamanho ?? 0) > LIMITE_ARQUIVO) {
    const dica = u.tipo === "video" ? " Mande o vídeo como vídeo (não como arquivo), que o Telegram comprime, ou suba pela tela do Marketing (até 300 MB)." : "";
    return { resposta: { mensagem: `Esse arquivo passa de 20 MB, o limite do Telegram pra bots — mande uma versão menor.${dica}` }, gravado: false };
  }
  const bytes = u.arquivo ? await baixarArquivoTelegram(u.arquivo.fileId) : null;

  if (u.tipo === "audio" && bytes) {
    const mime = u.arquivo?.mime ?? "audio/ogg";
    const transcricao = await transcreverAudio(bytes, mime);
    if (!transcricao) return { resposta: { mensagem: "Não consegui entender o áudio — pode mandar de novo ou escrever?" }, gravado: false };
    const r = await processarComandoAgente({ ...base, texto: transcricao, anexoAudio: { base64: bytes.toString("base64"), mimetype: mime } });
    return { resposta: { mensagem: r.resposta, botoes: r.botoes, arquivos: r.arquivos }, gravado: true };
  }

  if (u.tipo === "foto" && bytes) {
    if (u.grupoMidia && !texto) return fotoDeAlbumSemLegenda(u, identificador, comandoId, bytes);
    // Álbum: as outras fotos chegam em updates separados, quase juntas — espera
    // elas ficarem guardadas antes de tratar o pedido da legenda, pra ele ver
    // todas (21/10: o álbum do Kidplay virou 4 respostas, uma por foto).
    if (u.grupoMidia) await esperarOAlbum(identificador, u.grupoMidia);
    const r = await processarComandoAgente({
      ...base,
      texto: texto || "Segue a imagem anexada.",
      anexoImagem: { base64: bytes.toString("base64"), mimetype: u.arquivo?.mime ?? "image/jpeg" },
    });
    return { resposta: { mensagem: r.resposta, botoes: r.botoes, arquivos: r.arquivos }, gravado: true };
  }

  // Vídeo (2026-12-05): vai pro agente como arquivo — fica 30 min na conversa
  // pra virar post ("cria o post da entrega") ou ser encaminhado.
  if (u.tipo === "video" && bytes) {
    if (u.grupoMidia && !texto) return fotoDeAlbumSemLegenda(u, identificador, comandoId, bytes);
    if (u.grupoMidia) await esperarOAlbum(identificador, u.grupoMidia);
    const r = await processarComandoAgente({
      ...base,
      texto: texto || "Segue o vídeo anexado.",
      anexoArquivo: { base64: bytes.toString("base64"), nomeArquivo: u.arquivo?.nome ?? "video.mp4", mimetype: u.arquivo?.mime ?? "video/mp4" },
    });
    return { resposta: { mensagem: r.resposta, botoes: r.botoes, arquivos: r.arquivos }, gravado: true };
  }

  if (u.tipo === "documento" && bytes && u.arquivo) {
    const nome = u.arquivo.nome ?? "arquivo";
    if (nome.toLowerCase().endsWith(".ofx")) {
      return { resposta: { mensagem: await importarExtratoDaMensagem({ nomeArquivo: nome, bytes, usuarioId: usuario.id }) }, gravado: false };
    }
    const ehPdf = u.arquivo.mime === "application/pdf" || nome.toLowerCase().endsWith(".pdf");
    const r = await processarComandoAgente({
      ...base,
      texto: texto || (ehPdf ? "Segue o PDF anexado." : "Segue o arquivo anexado."),
      ...(ehPdf
        ? { anexoPdf: { base64: bytes.toString("base64"), nomeArquivo: nome } }
        : { anexoArquivo: { base64: bytes.toString("base64"), nomeArquivo: nome, mimetype: u.arquivo.mime ?? "application/octet-stream" } }),
    });
    return { resposta: { mensagem: r.resposta, botoes: r.botoes, arquivos: r.arquivos }, gravado: true };
  }

  const r = await processarComandoAgente({ ...base, texto: texto.replace(/^\//, "") });
  return { resposta: { mensagem: r.resposta, botoes: r.botoes, arquivos: r.arquivos }, gravado: true };
}

/** Um update do webhook: confere quem é, registra (sem duplicar), processa e responde. */
export async function processarUpdateTelegram(bruto: unknown): Promise<void> {
  const u = lerUpdate(bruto);
  if (!u) return;

  if (!u.chatPrivado) return registrarIgnorado(u, "fora de conversa privada");
  if (!idsAutorizadosTelegram().has(u.fromId)) return registrarIgnorado(u, "ID não autorizado");

  const usuario = await prisma.user.findUnique({ where: { telegramId: u.fromId }, select: { id: true, nome: true, isAdmin: true, canaisAgente: true } });
  const identificador = `tg:${u.fromId}`;
  const recebido = u.tipo === "botao" ? `[botão: ${u.botaoTexto ?? u.texto}]` : (u.texto ?? `[${u.tipo}]`);

  let comandoId: string;
  try {
    const comando = await prisma.comandoAgente.create({
      data: {
        origem: "TELEGRAM",
        identificador,
        usuarioId: usuario?.id,
        // Provisório até o núcleo gravar o texto de verdade (não conta como
        // repetição na proteção contra loop). Foto de álbum leva a marca do
        // álbum (ver fotoDeAlbumSemLegenda).
        textoComando: u.grupoMidia && (u.tipo === "foto" || u.tipo === "video") ? marcaDoAlbum(u.grupoMidia, Boolean(u.texto?.trim())) : `[recebendo ${u.tipo}]`,
        externalId: `tg:${u.updateId}`,
      },
    });
    comandoId = comando.id;
  } catch (erro) {
    // Reenvio do mesmo update pelo Telegram: já foi tratado.
    if (ehDuplicado(erro)) return;
    throw erro;
  }

  if (u.callbackId) await chamarTelegram("answerCallbackQuery", { callback_query_id: u.callbackId }).catch(() => {});

  let resposta: Resposta | null;
  let gravado = false;
  try {
    if (!usuario) {
      resposta = { mensagem: "Seu ID está autorizado, mas não está ligado a nenhum usuário do CRM. Peça para um administrador fazer a ligação." };
    } else if (!agenteLigado(usuario.canaisAgente, "telegram")) {
      resposta = { mensagem: "O agente está desligado neste canal. Dá pra religar em Configurações do CRM." };
    } else {
      ({ resposta, gravado } = await responderUpdate(u, usuario, identificador, comandoId));
    }
  } catch (erro) {
    const motivo = erro instanceof Error ? erro.message : "erro desconhecido";
    console.error(`[telegram] falha ao processar ${u.tipo}: ${motivo}`);
    resposta = { mensagem: `Não consegui processar isso agora (${motivo}). Tenta de novo daqui a pouco.` };
    gravado = false;
  }

  let falhaEnvio: string | null = null;
  if (resposta) {
    try {
      await enviarRespostaTelegram(u.chatId, resposta);
    } catch (erro) {
      falhaEnvio = erro instanceof Error ? erro.message : "erro desconhecido";
      console.error(`[telegram] falha ao enviar resposta: ${falhaEnvio}`);
    }
  }

  if (!gravado) {
    await prisma.comandoAgente.update({
      where: { id: comandoId },
      data: { textoComando: recebido, resposta: `${falhaEnvio ? `[falha ao enviar: ${falhaEnvio}] ` : ""}${resposta?.mensagem ?? ""}` },
    });
  } else if (falhaEnvio) {
    const atual = await prisma.comandoAgente.findUnique({ where: { id: comandoId }, select: { resposta: true } });
    await prisma.comandoAgente.update({ where: { id: comandoId }, data: { resposta: `[falha ao enviar: ${falhaEnvio}] ${atual?.resposta ?? ""}` } });
  }
}
