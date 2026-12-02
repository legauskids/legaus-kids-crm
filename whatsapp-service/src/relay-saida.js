import { chamarApi, baixarArquivo } from "./crm-api.js";
import { registrarMapeamento } from "./lid-cache.js";
import { marcarComoEnviadoPeloRelay } from "./ids-relay.js";
import { enviarEnquete } from "./enquetes.js";
import { variante9Digito } from "./telefone.js";

const INTERVALO_MS = 5000;

// Atraso "humanizado" antes de cada envio — pesquisa de 2026 sobre detecção
// de automação do WhatsApp aponta intervalo fixo/instantâneo entre
// mensagens como sinal de bot (ver decisão de 2026-09-23: mandar em rajada,
// sem nenhuma variação de tempo, é um dos fatores que mais pesa contra a
// conta). Cada mensagem agora espera um tempo aleatório + simula "digitando"
// proporcional ao tamanho do texto antes de sair, em vez de todas saírem
// coladas uma na outra assim que a fila é lida.
const ATRASO_MIN_MS = 1500;
const ATRASO_MAX_MS = 4000;
const MS_POR_CARACTERE_DIGITACAO = 35;
const TEMPO_DIGITACAO_MAX_MS = 6000;

function aguardar(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function atrasoAleatorio(min, max) {
  return min + Math.random() * (max - min);
}

/**
 * Espera um tempo "humano" e liga o indicador de "digitando..." antes do
 * envio de verdade — presença é só cosmético pro WhatsApp do destinatário,
 * nunca deve travar o envio de verdade se falhar (por isso o try/catch
 * silencioso).
 */
async function simularDigitacao(sock, jid, texto) {
  await aguardar(atrasoAleatorio(ATRASO_MIN_MS, ATRASO_MAX_MS));
  try {
    await sock.sendPresenceUpdate("composing", jid);
    const tempoDigitando = Math.min(TEMPO_DIGITACAO_MAX_MS, (texto?.length || 20) * MS_POR_CARACTERE_DIGITACAO);
    await aguardar(tempoDigitando);
    await sock.sendPresenceUpdate("paused", jid);
  } catch {
    // presença é cosmética — segue pro envio de qualquer jeito.
  }
}

// index.js chama iniciarRelayDeSaida de novo a cada reconexão (comum — ver
// os comentários sobre instabilidade em index.js). Sem isso, cada
// reconexão empilhava mais um setInterval rodando em paralelo com o(s)
// anterior(es), todos pollando a fila ao mesmo tempo — o que reabre risco
// de mandar a mesma mensagem em duplicidade de verdade mesmo com a
// "reserva" de 90s do lado do CRM (duas consultas simultâneas podem pegar
// a mesma mensagem antes de qualquer uma marcar a tentativa). Só um
// intervalo por vez, sempre com o `sock` mais recente.
let intervaloAtual = null;
// Mesmo com um único intervalo, se processarFila demorar mais que 5s (fila
// grande, rede lenta) o próximo tick não pode começar em cima do anterior.
let processandoAgora = false;

/**
 * Poll na fila de envio do CRM (mesma rota que extension/background.js já
 * usava, GET /fila-envio — inclui negócios, notas, respostas rápidas,
 * envio em massa e mensagens agendadas vencidas, tudo já resolvido do lado
 * do CRM). Sem custo de "recarregar navegador" aqui, então da pra pollar
 * bem mais rápido que o alarme de 1 min da extensão.
 */
export function iniciarRelayDeSaida(sock) {
  if (intervaloAtual) clearInterval(intervaloAtual);
  intervaloAtual = setInterval(() => processarFila(sock), INTERVALO_MS);
  processarFila(sock);
}

async function processarFila(sock) {
  if (processandoAgora) return;
  processandoAgora = true;
  try {
    await processarFilaAgora(sock);
  } finally {
    processandoAgora = false;
  }
}

/**
 * Visto ao vivo em 2026-09-04: mandar direto pra `${telefone}@s.whatsapp.net`
 * fazia o Baileys devolver um key.id válido (status "PENDING") — parecendo
 * sucesso — mas a mensagem nunca chegava de verdade no celular de destino
 * (confirmado com o Marcos testando na hora, várias vezes).
 *
 * Causa raiz encontrada com log de diagnóstico: `sock.onWhatsApp(telefone)`
 * — a forma oficialmente documentada de resolver o destino antes de mandar
 * (README.md, "Check If ID Exists in Whatsapp") — devolveu um `jid`
 * (`result.jid`) com um dígito a menos que o telefone real (perdeu o "9"
 * extra do celular brasileiro: "5555999603257" virou "555599603257"),
 * quase certamente uma normalização antiga do WhatsApp pra números do
 * Brasil (o país adicionou o 9º dígito nos celulares há alguns anos, e
 * lógica mais velha às vezes ainda assume o formato de 8 dígitos). Mandar
 * pra esse JID errado nunca daria erro (o número pode nem existir, ou
 * existir como outra coisa) — só nunca chegava a lugar nenhum.
 *
 * O LID, por outro lado, não passa pela mesma normalização de telefone,
 * então é o destino usado quando disponível; só cai pro telefone (como
 * veio, sem reformatar) quando não há LID pra esse contato.
 *
 * Baileys 7 (2026-09-25): onWhatsApp não devolve mais o LID. Ele só
 * confirma que o número existe e devolve o JID no formato interno do
 * WhatsApp; o LID vem do mapeamento do próprio Baileys
 * (signalRepository.lidMapping.getLIDForPN), que consulta o WhatsApp se
 * ainda não souber.
 */
//
// 2026-10-14: devolve { jid, existe }. Quando o WhatsApp diz que o número
// não tem conta (nem no formato com/sem o 9 extra do celular), existe:false
// e o envio NÃO acontece — antes mandava pro número cru, o Baileys devolvia
// um id e parecia enviado, mas nunca chegava: o orçamento #22 foi 3 vezes
// pra um telefone salvo com um dígito a mais, sem erro nenhum. existe:null
// = não deu pra consultar (erro de rede): manda como antes.
async function resolverJidParaEnvio(sock, telefone) {
  const jidIngenuo = `${telefone}@s.whatsapp.net`;
  try {
    for (const candidato of [telefone, variante9Digito(telefone)].filter(Boolean)) {
      const [resultado] = (await sock.onWhatsApp(candidato)) ?? [];
      const lid = resultado?.exists ? await sock.signalRepository.lidMapping.getLIDForPN(resultado.jid) : null;
      console.log(`[relay-saida] onWhatsApp(${candidato}) ->`, JSON.stringify(resultado), `| LID: ${lid}`);
      if (!resultado?.exists) continue;
      if (candidato !== telefone) {
        console.warn(`[relay-saida] ${telefone} não tem WhatsApp; o mesmo celular ${candidato.length > telefone.length ? "com" : "sem"} o 9 tem — mandando pra ele.`);
      }
      if (lid) {
        // Alimenta o mesmo cache que relay-entrada.js usa pra resolver
        // mensagem RECEBIDA — sem isso, o LID só ficava conhecido no sentido
        // de envio, e a próxima mensagem que esse mesmo contato mandasse de
        // volta continuava sem telefone conhecido (visto ao vivo logo depois
        // desse fix: mensagem da Jessica ainda foi ignorada uma vez).
        registrarMapeamento(lid, telefone);
        return { jid: lid, existe: true };
      }
      return { jid: `${candidato}@s.whatsapp.net`, existe: true };
    }
    return { jid: jidIngenuo, existe: false };
  } catch (erro) {
    console.error(`[relay-saida] Falha ao resolver JID de ${telefone} via onWhatsApp, usando o telefone direto:`, erro.message);
    return { jid: jidIngenuo, existe: null };
  }
}

// Mensagem pra número sem WhatsApp já avisada ao CRM: não consulta de novo a
// cada volta da fila enquanto o CRM não tira ela (se o aviso falhar).
const SEM_WHATSAPP_AVISADA = new Map();
const ESPERA_REAVISO_MS = 10 * 60 * 1000;

async function processarFilaAgora(sock) {
  let pendentes;
  try {
    const dados = await chamarApi("/api/integracoes/whatsapp/fila-envio");
    pendentes = dados.mensagens ?? [];
  } catch (erro) {
    console.error("[relay-saida] Falha ao consultar a fila de envio:", erro.message);
    return;
  }

  for (const item of pendentes) {
    try {
      const avisadaEm = SEM_WHATSAPP_AVISADA.get(item.mensagemId);
      if (avisadaEm && Date.now() - avisadaEm < ESPERA_REAVISO_MS) continue;
      const destino = await resolverJidParaEnvio(sock, item.telefone);
      if (destino.existe === false) {
        console.warn(`[relay-saida] ${item.telefone} não tem WhatsApp — NÃO enviei a mensagem ${item.mensagemId}; avisando o CRM.`);
        SEM_WHATSAPP_AVISADA.set(item.mensagemId, Date.now());
        await chamarApi("/api/integracoes/whatsapp/falha-envio", {
          method: "POST",
          body: JSON.stringify({ mensagemId: item.mensagemId, motivo: "SEM_WHATSAPP" }),
        });
        continue;
      }
      const jid = destino.jid;
      console.log(`[relay-saida] Mandando pra jid resolvido: ${jid}`);
      await simularDigitacao(sock, jid, item.texto);
      let enviada;
      if (item.anexoUrl) {
        const arquivo = await baixarArquivo(item.anexoUrl);
        const tipo = item.anexoMimetype || "application/pdf";
        if (tipo.startsWith("image/")) {
          enviada = await sock.sendMessage(jid, { image: arquivo, caption: item.texto });
        } else if (tipo.startsWith("video/")) {
          enviada = await sock.sendMessage(jid, { video: arquivo, mimetype: tipo, caption: item.texto });
        } else if (tipo.startsWith("audio/")) {
          // Áudio não leva legenda: o texto, se tiver, vai antes numa
          // mensagem própria. Nota de voz (ogg/opus — a do Telegram e a do
          // WhatsApp) sai como áudio gravado; mp3/m4a, como arquivo de áudio.
          if (item.texto?.trim()) {
            const texto = await sock.sendMessage(jid, { text: item.texto });
            if (texto?.key?.id) marcarComoEnviadoPeloRelay(texto.key.id);
          }
          const ehVoz = tipo.includes("ogg") || tipo.includes("opus");
          enviada = await sock.sendMessage(jid, { audio: arquivo, mimetype: ehVoz ? "audio/ogg; codecs=opus" : tipo, ptt: ehVoz });
        } else {
          enviada = await sock.sendMessage(jid, {
            document: arquivo,
            mimetype: tipo,
            fileName: item.anexoNome || "arquivo.pdf",
            caption: item.texto,
          });
        }
      } else {
        enviada = await sock.sendMessage(jid, { text: item.texto });
      }
      console.log(`[relay-saida] Retorno do sendMessage:`, JSON.stringify(enviada));
      if (!enviada?.key?.id) {
        console.error(`[relay-saida] Envio pra ${item.telefone} não retornou id de mensagem.`);
        continue;
      }
      // Registra ANTES de confirmar — o eco desse envio pode chegar via
      // messages.upsert a qualquer momento depois do sendMessage, inclusive
      // antes da confirmação terminar. Ver ids-relay.js pro porquê disso
      // existir (evita o agente reprocessar a própria resposta como comando).
      marcarComoEnviadoPeloRelay(enviada.key.id);
      await chamarApi("/api/integracoes/whatsapp/confirmar-envio", {
        method: "POST",
        body: JSON.stringify({ mensagemId: item.mensagemId, externalId: enviada.key.id }),
      });
      console.log(`[relay-saida] Enviado pra ${item.telefone}: "${item.texto.slice(0, 40)}"`);
      // Enquete logo depois do texto (ex.: confirmar despesa) — o texto já
      // foi confirmado acima, então uma falha aqui não reenvia nada; quem
      // recebeu ainda pode responder "sim" por texto ou áudio.
      if (item.enquete?.opcoes?.length) {
        try {
          await aguardar(atrasoAleatorio(800, 2000));
          const enquete = await enviarEnquete(sock, jid, item.enquete);
          if (enquete?.key?.id) marcarComoEnviadoPeloRelay(enquete.key.id);
          console.log(`[relay-saida] Enquete enviada pra ${item.telefone} (${item.enquete.ref}).`);
        } catch (erro) {
          console.error(`[relay-saida] Falha ao enviar a enquete pra ${item.telefone}:`, erro.message);
        }
      }
    } catch (erro) {
      console.error(`[relay-saida] Falha ao enviar mensagem ${item.mensagemId} pra ${item.telefone}:`, erro.message);
    }
  }
}
