import "server-only";
import { prisma } from "@/lib/db";
import { URL_BASE } from "@/lib/constants/app";
import { mesmoTelefone, partesTelefone, temNomeSalvo } from "@/lib/utils/telefone";

/**
 * Única superfície que deve tocar as tabelas Conversa/Mensagem. Quando a
 * futura extensão de WhatsApp for construída, ela vai chamar estas mesmas
 * funções a partir de novas rotas de API — nenhuma mudança de schema ou de
 * regra de negócio deve ser necessária.
 */

export type EscopoConversa = "minhas" | "fila" | "todas";

function normalizarTelefone(telefone: string): string {
  return telefone.replace(/\D/g, "");
}

/** Contato com o mesmo celular em outro formato (com/sem 55, com/sem o 9) — o que já tem conversa primeiro. */
async function contatoDoMesmoCelular(telefone: string) {
  const partes = partesTelefone(telefone);
  if (!partes?.ddd) return null;
  const candidatos = await prisma.contato.findMany({ where: { telefone: { endsWith: partes.final8 } }, include: { conversas: true } });
  const mesmos = candidatos.filter((c) => c.telefone && mesmoTelefone(c.telefone, telefone));
  return mesmos.find((c) => c.conversas.length > 0) ?? mesmos[0] ?? null;
}

/**
 * Contato do telefone. O mesmo celular pode estar gravado com ou sem o 9 (o
 * WhatsApp manda no formato interno dele; cadastro feito por gente usa o
 * padrão com o 9 — 2026-10-14): sem o número exato, vale o mesmo celular no
 * outro formato, em vez de criar um cadastro duplicado.
 */
export async function contatoPorTelefone(telefoneQualquer: string) {
  const telefone = normalizarTelefone(telefoneQualquer);
  return (await prisma.contato.findUnique({ where: { telefone }, include: { conversas: true } })) ?? (await contatoDoMesmoCelular(telefone));
}

function nomeValido(nome: string | undefined): string | null {
  const limpo = nome?.trim().replace(/\s+/g, " ");
  return limpo && temNomeSalvo(limpo) ? limpo.slice(0, 120) : null;
}

/**
 * Ponto de entrada da futura extensão de WhatsApp: acha a conversa de um
 * telefone (criando Contato + Conversa se for a primeira vez que esse
 * número aparece). Novos contatos caem na fila do setor de
 * Atendimento/Pré-vendas, igual a um lead chegando do zero.
 */
export async function encontrarOuCriarConversaPorTelefone(input: {
  telefone: string;
  nomeContato?: string;
  nomeAgenda?: string;
}) {
  const telefone = normalizarTelefone(input.telefone);
  // Nome salvo na agenda do celular da Legaus (vale mais) ou, sem ele, o do
  // perfil do WhatsApp (só vem em mensagem recebida) ou informado pelo agente.
  const nomeInformado = nomeValido(input.nomeAgenda) ?? nomeValido(input.nomeContato);

  const contatoExistente = await contatoPorTelefone(telefone);

  if (contatoExistente) {
    // Contato que ainda está só com o telefone ganha o nome que chegou —
    // inclusive quando a primeira mensagem foi nossa e ele nasceu sem nome
    // (2026-10-28: 838 de 1020 contatos estavam assim). Nome já salvo por
    // alguém nunca é trocado por aqui — a agenda do celular troca na hora em
    // que é editada (aplicarNomesDaAgenda).
    if (nomeInformado && !temNomeSalvo(contatoExistente.nome)) {
      await prisma.contato.update({ where: { id: contatoExistente.id }, data: { nome: nomeInformado } });
    }
    const conversaExistente = contatoExistente.conversas[0];
    if (conversaExistente) return conversaExistente;

    const setorPadrao = await prisma.setor.findFirstOrThrow({
      where: { nome: "Atendimento/Pré-vendas" },
    });
    return prisma.conversa.create({
      data: { contatoId: contatoExistente.id, setorId: setorPadrao.id },
    });
  }

  const setorPadrao = await prisma.setor.findFirstOrThrow({
    where: { nome: "Atendimento/Pré-vendas" },
  });
  const contato = await prisma.contato.create({
    data: { telefone, nome: nomeInformado ?? telefone },
  });
  return prisma.conversa.create({
    data: { contatoId: contato.id, setorId: setorPadrao.id },
  });
}

export function listConversas(input: { escopo: EscopoConversa; setorId?: string; userId: string }) {
  return prisma.conversa.findMany({
    where: {
      setorId: input.setorId || undefined,
      ...(input.escopo === "minhas" ? { atendenteId: input.userId } : {}),
      ...(input.escopo === "fila" ? { status: "FILA" as const } : {}),
    },
    include: {
      contato: true,
      setor: true,
      atendente: true,
      // Sem os bytes do anexo: a tela recarrega a cada 4 s e só usa o texto. Com eles,
      // cada recarga puxava uns 26 MB do banco (168 GB num dia, aviso do Neon de 2026-12-18).
      mensagens: { orderBy: { enviadaEm: "desc" }, take: 1, omit: { anexoBytes: true } },
    },
    orderBy: { updatedAt: "desc" },
  });
}

export function getConversaDetalhada(conversaId: string) {
  return prisma.conversa.findUnique({
    where: { id: conversaId },
    include: {
      contato: true,
      setor: true,
      atendente: true,
      // Sem os bytes do anexo (a tela abre o anexo pelo anexoUrl): ver listConversas.
      mensagens: { orderBy: { enviadaEm: "asc" }, include: { autor: true }, omit: { anexoBytes: true } },
      notas: { orderBy: { criadaEm: "desc" }, include: { autor: true } },
      mensagensAgendadas: { orderBy: { agendadaPara: "asc" }, omit: { anexoBytes: true } },
    },
  });
}

export function encontrarMensagemPorExternalId(externalId: string) {
  return prisma.mensagem.findUnique({ where: { externalId } });
}

export function buscarAnexoDaMensagem(mensagemId: string) {
  return prisma.mensagem.findUnique({
    where: { id: mensagemId },
    select: { anexoBytes: true, anexoMimetype: true, anexoNome: true },
  });
}

// Se uma mensagem foi entregue de verdade pelo Baileys mas a chamada de
// confirmar-envio falhou/demorou (rede instável, por exemplo), ela ainda
// aparece como "pendente" pro relay — sem essa janela, o próximo ciclo de
// 5s a reenviaria de verdade pro cliente. Visto ao vivo em 2026-09-03:
// 2 clientes reais receberam orçamento duplicado por causa disso.
const JANELA_TENTATIVA_ENVIO_MS = 90 * 1000;

/**
 * Mensagens de saída que ainda não foram de fato entregues pelo WhatsApp
 * real (criadas pelo composer do Atendimento ou por uma mensagem agendada
 * que venceu) — o relay do WhatsApp consome essa fila e retransmite pra
 * conversa real, depois confirma via `confirmarEnvioMensagem`. "Reserva"
 * (marca `tentativaEnvioEm`) cada mensagem retornada, pra não entregar a
 * mesma pendência de novo pro relay antes de dar tempo da confirmação
 * chegar — ver `JANELA_TENTATIVA_ENVIO_MS`.
 */
export async function listMensagensPendentesDeRelay() {
  const limiteTentativa = new Date(Date.now() - JANELA_TENTATIVA_ENVIO_MS);
  const pendentes = await prisma.mensagem.findMany({
    where: {
      direcao: "SAIDA",
      origem: { not: "WHATSAPP" },
      externalId: null,
      // Número sem WhatsApp: não fica sendo tentada pra sempre (ver falhaEnvio).
      falhaEnvio: null,
      OR: [{ tentativaEnvioEm: null }, { tentativaEnvioEm: { lt: limiteTentativa } }],
    },
    include: { conversa: { include: { contato: true } } },
    orderBy: { enviadaEm: "asc" },
  });
  if (pendentes.length > 0) {
    await prisma.mensagem.updateMany({
      where: { id: { in: pendentes.map((m) => m.id) } },
      data: { tentativaEnvioEm: new Date() },
    });
  }
  return pendentes;
}

/**
 * Corrida vista no log em 2026-10-07: o eco do próprio envio (relay-entrada,
 * fromMe) às vezes chega ao CRM ANTES desta confirmação e vira outra
 * Mensagem com o mesmo externalId — a confirmação batia no unique, dava 500,
 * a mensagem da fila ficava sem externalId e o relay a mandava de novo 90s
 * depois (o Marcos recebeu o "✅ Registrado" duas vezes). Agora o eco é
 * descartado e a mensagem da fila fica com o externalId.
 */
export function confirmarEnvioMensagem(mensagemId: string, externalId: string) {
  return prisma.$transaction(async (tx) => {
    const eco = await tx.mensagem.findUnique({ where: { externalId }, select: { id: true, direcao: true } });
    if (eco && eco.id !== mensagemId && eco.direcao === "SAIDA") {
      await tx.mensagem.delete({ where: { id: eco.id } });
    }
    return tx.mensagem.update({ where: { id: mensagemId }, data: { externalId } });
  });
}

export async function registrarMensagem(input: {
  conversaId: string;
  texto: string;
  direcao: "ENTRADA" | "SAIDA";
  origem?: "MANUAL" | "SISTEMA" | "WHATSAPP";
  autorUserId?: string;
  externalId?: string;
  enviadaEm?: Date;
  anexoUrl?: string;
  anexoNome?: string;
  anexoMimetype?: string;
  // Bytes de verdade de um anexo que CHEGOU do WhatsApp (foto, PDF, áudio
  // que um cliente mandou) — o anexoUrl é montado automaticamente a partir
  // do ID da mensagem depois de criada (ver rota /api/integracoes/whatsapp/
  // anexo/[mensagemId]), não precisa informar os dois.
  anexoBytes?: Buffer;
  contatoCompartilhadoNome?: string;
  contatoCompartilhadoTelefone?: string;
  // Enquete que o whatsapp-service manda logo depois do texto (ver Mensagem.enquete).
  enquete?: { pergunta: string; opcoes: string[]; ref: string };
}) {
  const mensagem = await prisma.mensagem.create({
    data: {
      conversaId: input.conversaId,
      texto: input.texto,
      direcao: input.direcao,
      origem: input.origem ?? "MANUAL",
      autorUserId: input.autorUserId,
      externalId: input.externalId,
      enviadaEm: input.enviadaEm,
      anexoUrl: input.anexoUrl,
      anexoNome: input.anexoNome,
      anexoMimetype: input.anexoMimetype,
      anexoBytes: input.anexoBytes ? new Uint8Array(input.anexoBytes) : undefined,
      contatoCompartilhadoNome: input.contatoCompartilhadoNome,
      contatoCompartilhadoTelefone: input.contatoCompartilhadoTelefone,
      enquete: input.enquete,
    },
  });

  const mensagemFinal = input.anexoBytes
    ? await prisma.mensagem.update({
        where: { id: mensagem.id },
        data: { anexoUrl: `${URL_BASE}/api/integracoes/whatsapp/anexo/${mensagem.id}` },
      })
    : mensagem;

  await prisma.conversa.update({ where: { id: input.conversaId }, data: { updatedAt: new Date() } });
  return mensagemFinal;
}

export function assumirConversa(conversaId: string, userId: string) {
  return prisma.conversa.update({
    where: { id: conversaId },
    data: { atendenteId: userId, status: "ATENDENDO" },
  });
}

export function transferirConversa(
  conversaId: string,
  input: { setorId?: string; atendenteId?: string | null },
) {
  return prisma.conversa.update({
    where: { id: conversaId },
    data: {
      setorId: input.setorId,
      atendenteId: input.atendenteId,
      status: input.atendenteId ? "ATENDENDO" : "FILA",
    },
  });
}

export function criarNotaInterna(conversaId: string, autorId: string, texto: string) {
  return prisma.notaInterna.create({ data: { conversaId, autorId, texto } });
}

export function criarMensagemAgendada(input: {
  conversaId: string;
  texto: string;
  agendadaPara: Date;
  criadaPorId: string;
  /** Agendada a partir de uma tarefa (a tarefa mostra só as dela). */
  tarefaId?: string | null;
  /** Arquivo junto: o link de um PDF do sistema ou os bytes de um arquivo solto (ver MensagemAgendada). */
  anexoUrl?: string;
  anexoNome?: string;
  anexoMimetype?: string;
  anexoBytes?: Buffer;
}) {
  const { anexoBytes, ...resto } = input;
  return prisma.mensagemAgendada.create({ data: { ...resto, anexoBytes: anexoBytes ? new Uint8Array(anexoBytes) : undefined } });
}

export function cancelarMensagemAgendada(id: string) {
  return prisma.mensagemAgendada.update({ where: { id }, data: { status: "CANCELADA" } });
}

/** Cancela só se ainda não saiu. Devolve se cancelou. */
export async function cancelarMensagemAgendadaPendente(id: string): Promise<boolean> {
  const r = await prisma.mensagemAgendada.updateMany({ where: { id, status: "PENDENTE" }, data: { status: "CANCELADA" } });
  return r.count === 1;
}

/**
 * A conversa de um contato já cadastrado (a mais antiga), criando na fila do
 * Atendimento/Pré-vendas se ele nunca conversou — pra agendar mensagem a
 * partir de uma tarefa (26/10). Pelo id, não pelo telefone: não cai num
 * cadastro duplicado com o mesmo celular em outro formato.
 */
export async function encontrarOuCriarConversaDoContato(contatoId: string) {
  const existente = await prisma.conversa.findFirst({ where: { contatoId }, orderBy: { createdAt: "asc" } });
  if (existente) return existente;
  const setorPadrao = await prisma.setor.findFirstOrThrow({ where: { nome: "Atendimento/Pré-vendas" } });
  return prisma.conversa.create({ data: { contatoId, setorId: setorPadrao.id } });
}

/** Mensagens agendadas pendentes de um contato pelo telefone (extensão de WhatsApp). */
export async function listMensagensAgendadasPorTelefone(telefone: string) {
  const contato = await prisma.contato.findUnique({
    where: { telefone: normalizarTelefone(telefone) },
    include: { conversas: true },
  });
  const conversaId = contato?.conversas[0]?.id;
  if (!conversaId) return [];

  return prisma.mensagemAgendada.findMany({
    where: { conversaId, status: "PENDENTE" },
    orderBy: { agendadaPara: "asc" },
    omit: { anexoBytes: true },
  });
}

/**
 * Envia (converte em Mensagem) qualquer agendada cujo horário já passou.
 * Placeholder: sem canal de envio real ainda, então "enviar" aqui só marca
 * como enviada e cria a mensagem correspondente. Chamado oportunisticamente
 * ao abrir o módulo de Atendimento; um scheduler real (ou a futura extensão)
 * deve substituir isso depois.
 */
export async function processarMensagensAgendadasVencidas(): Promise<void> {
  const vencidas = await prisma.mensagemAgendada.findMany({
    where: { status: "PENDENTE", agendadaPara: { lte: new Date() } },
  });
  for (const agendada of vencidas) {
    await prisma.$transaction(async (tx) => {
      const mensagem = await tx.mensagem.create({
        data: {
          conversaId: agendada.conversaId,
          texto: agendada.texto,
          direcao: "SAIDA",
          origem: "SISTEMA",
          anexoUrl: agendada.anexoUrl,
          anexoNome: agendada.anexoNome,
          anexoMimetype: agendada.anexoMimetype,
          anexoBytes: agendada.anexoBytes,
        },
      });
      // Arquivo solto: o relay baixa pela rota de anexo da mensagem (igual a registrarMensagem).
      if (agendada.anexoBytes && !agendada.anexoUrl) {
        await tx.mensagem.update({ where: { id: mensagem.id }, data: { anexoUrl: `${URL_BASE}/api/integracoes/whatsapp/anexo/${mensagem.id}` } });
      }
      await tx.mensagemAgendada.update({ where: { id: agendada.id }, data: { status: "ENVIADA" } });
    });
  }
}

export type ConversaBuscaResultado = {
  conversaId: string;
  contatoNome: string;
  contatoTelefone: string;
  mensagemTexto: string | null;
  mensagemEm: Date | null;
};

/**
 * Busca "tipo WhatsApp" no Atendimento: por nome/telefone do contato OU por
 * trecho de qualquer mensagem da conversa. Substring simples (ILIKE), não
 * trigram — aqui a pessoa lembra um pedaço exato do que foi digitado/falado
 * ("aquele que perguntou sobre piso emborrachado"), diferente da busca do
 * agente de IA (lib/server/busca-similar.ts) que tolera erro de digitação
 * pra achar um nome de cadastro.
 */
export async function buscarConversasPorTermo(termo: string, limite = 30): Promise<ConversaBuscaResultado[]> {
  const curinga = `%${termo}%`;
  return prisma.$queryRaw<ConversaBuscaResultado[]>`
    SELECT * FROM (
      SELECT DISTINCT ON (co.id)
        co.id AS "conversaId",
        ct.nome AS "contatoNome",
        ct.telefone AS "contatoTelefone",
        m.texto AS "mensagemTexto",
        m."enviadaEm" AS "mensagemEm"
      FROM "Conversa" co
      JOIN "Contato" ct ON ct.id = co."contatoId"
      LEFT JOIN "Mensagem" m ON m."conversaId" = co.id AND m.texto ILIKE ${curinga}
      WHERE ct.nome ILIKE ${curinga} OR ct.telefone ILIKE ${curinga} OR m.id IS NOT NULL
      ORDER BY co.id, m."enviadaEm" DESC NULLS LAST
    ) achados
    ORDER BY "mensagemEm" DESC NULLS LAST
    LIMIT ${limite}
  `;
}
