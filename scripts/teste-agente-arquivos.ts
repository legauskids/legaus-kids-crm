// Mandar e agendar arquivo de qualquer tipo pelo agente (pedidos de 22/11 e
// 02/12/2026), com a IA de verdade: o áudio gravado como recado agendado pro
// cliente, "aquele áudio" de novo pelo que ficou guardado na conversa, o PDF
// do orçamento agendado junto do texto e um PDF anexado pra mandar agora (só
// até a confirmação — responde "não"). Tudo agendado pra 2027 e cancelado no
// fim: nada sai pro WhatsApp. Precisa da migração 20261202120000.
// Rodar (precisa de internet pra IA):
// node --dns-result-order=ipv4first node_modules/tsx/dist/cli.mjs --conditions=react-server --env-file=.env scripts/teste-agente-arquivos.ts
import { prisma } from "@/lib/db";
import { processarComandoAgente } from "@/lib/server/agente";
import { salvarOrcamento } from "@/lib/server/orcamentos";

// Só o Telegram é de mentira; a IA passa.
const fetchReal = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof fetch>[0], init?: RequestInit) =>
  String(url).includes("api.telegram.org") ? new Response(JSON.stringify({ ok: true, result: {} })) : fetchReal(url, init)) as typeof fetch;

const MARCA = `Tax${Date.now() % 100000}`;
const tg = `tg:TESTE-ARQ-${MARCA}`;
const TELEFONE_FALSO = `5599990${String(Date.now() % 100000).padStart(5, "0")}`;
const AUDIO = Buffer.concat([Buffer.from("OggS"), Buffer.from(MARCA)]);
// PDF de uma página em branco, mas válido: a API recusa o que não abre.
const PDF = (() => {
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>"];
  let corpo = `%PDF-1.4\n% ${MARCA}\n`;
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(corpo.length);
    corpo += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = corpo.length;
  const tabela = offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  corpo += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${tabela}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(corpo);
})();
let falhas = 0;
const ok = (c: unknown, m: string) => {
  console.log(`${c ? "ok  " : "FALHOU"} ${m}`);
  if (!c) falhas++;
};

async function main() {
  const marcos = await prisma.user.findFirstOrThrow({ where: { isAdmin: true, telegramId: { not: null } }, select: { id: true } });
  const pedir = async (texto: string, extra: Partial<Parameters<typeof processarComandoAgente>[0]> = {}) => {
    const r = await processarComandoAgente({ texto, origem: "TELEGRAM", identificador: tg, usuarioId: marcos.id, ...extra });
    console.log(`     → ${r.resposta.replace(/\s+/g, " ").slice(0, 240)}`);
    return r;
  };
  const pendente = () => prisma.comandoAgente.findFirst({ where: { identificador: tg, status: "AGUARDANDO_CONFIRMACAO" }, orderBy: { criadoEm: "desc" } });
  const agendadas = (conversaId: string) => prisma.mensagemAgendada.findMany({ where: { conversaId }, orderBy: { agendadaPara: "asc" } });

  const contato = await prisma.contato.create({ data: { nome: `${MARCA} Joana Teste`, tipo: "CLIENTE", telefone: TELEFONE_FALSO }, select: { id: true } });
  const conversa = await prisma.conversa.create({
    data: { contatoId: contato.id, setorId: (await prisma.setor.findFirstOrThrow({ where: { nome: "Atendimento/Pré-vendas" } })).id },
    select: { id: true },
  });
  let orcamentoId: string | null = null;

  try {
    // 1. O áudio gravado é o recado: agenda o próprio áudio.
    await pedir(`O próximo áudio é um recado pra mandar pra ${MARCA} Joana Teste no dia 10/03/2027 às 9h.`);
    await pedir("Oi Joana, tudo bem? Passando pra confirmar a instalação do balanço na quarta às nove da manhã.", { anexoAudio: { base64: AUDIO.toString("base64"), mimetype: "audio/ogg" } });
    const p1 = await pendente();
    const arquivo1 = (p1?.argumentosPendentes as { __arquivoPendente?: { mimetype: string } } | null)?.__arquivoPendente;
    ok(p1?.ferramentaPendente === "agendar_mensagem_whatsapp" && arquivo1?.mimetype === "audio/ogg", `agendar o áudio pede confirmação (${p1?.descricaoPendente})`);
    await pedir("sim");
    const [a1] = await agendadas(conversa.id);
    ok(a1 && Buffer.from(a1.anexoBytes ?? []).equals(AUDIO) && a1.anexoMimetype === "audio/ogg" && a1.agendadaPara.toISOString() === "2027-03-10T12:00:00.000Z", `áudio agendado com os bytes certos (${a1?.agendadaPara.toISOString()}, ${a1?.anexoNome})`);

    // 2. "Aquele áudio" de novo: vem do que ficou guardado na conversa.
    await pedir(`Agenda também aquele áudio pra ${MARCA} Joana Teste no dia 11/03/2027 às 10h, com o texto "Segue o recado de novo".`);
    ok((await pendente())?.ferramentaPendente === "agendar_mensagem_whatsapp", "agendar aquele áudio pede confirmação");
    await pedir("sim");
    const a2 = (await agendadas(conversa.id)).find((a) => a.agendadaPara.toISOString() === "2027-03-11T13:00:00.000Z");
    ok(a2 && Buffer.from(a2.anexoBytes ?? []).equals(AUDIO) && /recado/i.test(a2.texto), "o áudio da conversa foi junto, com o texto");

    // 3. PDF do orçamento agendado junto do texto (link: sai a versão da hora).
    const orc = await salvarOrcamento({ contatoId: contato.id, responsavelId: marcos.id, validadeDias: 15, itens: [{ produtoId: null, nome: "Balanço duplo", descricao: null, quantidade: 1, valorUnitarioCentavos: 500000 }] });
    orcamentoId = orc.id;
    await pedir(`Agenda pra ${MARCA} Joana Teste no dia 12/03/2027 às 8h a mensagem "Bom dia! Segue o orçamento." com o PDF do orçamento ${orc.numero}.`);
    ok((await pendente())?.ferramentaPendente === "agendar_mensagem_whatsapp", "agendar com o orçamento pede confirmação");
    await pedir("sim");
    const a3 = (await agendadas(conversa.id)).find((a) => a.agendadaPara.toISOString() === "2027-03-12T11:00:00.000Z");
    ok(a3?.anexoUrl?.endsWith(`/api/pdf/orcamento/${orc.id}`) && a3.anexoMimetype === "application/pdf" && !a3.anexoBytes, `orçamento agendado pelo link (${a3?.anexoNome})`);

    // 4. PDF anexado pra mandar agora: só até a confirmação.
    await pedir(`Manda esse PDF pra ${MARCA} Joana Teste.`, { anexoPdf: { base64: PDF.toString("base64"), nomeArquivo: "proposta.pdf" } });
    const p4 = await pendente();
    const arquivo4 = (p4?.argumentosPendentes as { __arquivoPendente?: { mimetype: string; nome: string } } | null)?.__arquivoPendente;
    ok(p4?.ferramentaPendente === "enviar_arquivo_whatsapp" && arquivo4?.mimetype === "application/pdf" && arquivo4.nome === "proposta.pdf", `mandar o PDF pede confirmação (${p4?.descricaoPendente})`);
    await pedir("não");
    ok((await prisma.mensagem.count({ where: { conversa: { contatoId: contato.id }, direcao: "SAIDA" } })) === 0, "nada saiu pro WhatsApp");
  } finally {
    await prisma.mensagemAgendada.updateMany({ where: { conversa: { contatoId: contato.id } }, data: { status: "CANCELADA" } });
    const conversas = (await prisma.conversa.findMany({ where: { contatoId: contato.id }, select: { id: true } })).map((c) => c.id);
    await prisma.mensagemAgendada.deleteMany({ where: { conversaId: { in: conversas } } });
    await prisma.mensagem.deleteMany({ where: { conversaId: { in: conversas } } });
    await prisma.conversa.deleteMany({ where: { id: { in: conversas } } });
    if (orcamentoId) await prisma.orcamento.deleteMany({ where: { id: orcamentoId } });
    await prisma.contato.deleteMany({ where: { OR: [{ id: contato.id }, { telefone: TELEFONE_FALSO }] } });
    await prisma.comandoAgente.deleteMany({ where: { identificador: tg } });
    await prisma.$executeRawUnsafe(`SELECT setval(pg_get_serial_sequence('"Orcamento"', 'numero'), COALESCE((SELECT MAX(numero) FROM "Orcamento"), 1), (SELECT COUNT(*) > 0 FROM "Orcamento"))`);
    ok((await prisma.contato.count({ where: { nome: { startsWith: MARCA } } })) === 0, "nada sobrou");
    await prisma.$disconnect();
  }
  console.log(falhas ? `${falhas} FALHA(S)` : "TUDO OK");
  process.exit(falhas ? 1 : 0);
}

main();
