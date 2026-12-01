// Pix recebido -> negócio e "manda pro meu WhatsApp" (pedido de 2026-12-01):
// botões com a parte do valor (50%) e sem negócio excluído, "Outro negócio",
// ligar pelo nome dito, nome que empata vira botões, trocar o negócio pelo
// valor. Com --com-ia, a IA de verdade: lembrete e mensagem pro meu WhatsApp
// sem perguntar o número (só fica pendente — nada é mandado) e "esse valor é
// do negócio X". Apaga tudo o que cria.
// Rodar:
// node --dns-result-order=ipv4first node_modules/tsx/dist/cli.mjs --conditions=react-server --env-file=.env scripts/teste-recebimento-meu-whatsapp.ts [--com-ia]
import { prisma } from "@/lib/db";
import { processarBotaoAgente, processarComandoAgente } from "@/lib/server/agente";
import { processarPushBancario, vincularEntradaPorTexto } from "@/lib/server/push-bancario";
import { lerBotao } from "@/lib/utils/agente-canal";

// Só o Telegram é de mentira; a IA (--com-ia) passa.
const fetchReal = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof fetch>[0], init?: RequestInit) =>
  String(url).includes("api.telegram.org") ? new Response(JSON.stringify({ ok: true, result: {} })) : fetchReal(url, init)) as typeof fetch;

const COM_IA = process.argv.includes("--com-ia");
const MARCA = `TesteRM${Date.now() % 1000000}`;
const tg = `tg:TESTE-RM-${MARCA}`;
let falhas = 0;
const ok = (c: unknown, m: string) => {
  console.log(`${c ? "ok  " : "FALHOU"} ${m}`);
  if (!c) falhas++;
};

const GRAMA = "cmu2wqre50001jq04yqwliro4"; // Grama Escola Tres de Maio (R$ 5.084,00)
const TUTUI = "cmtk6wequ0001la045bv8kfx9"; // Kidplay Tutui Tres de Maio

async function avisoDeTeste(valorCentavos: number) {
  return prisma.avisoBancario.create({
    data: { hash: `${MARCA}-${valorCentavos}`, conta: "SICREDI", direcao: "ENTRADA", valorCentavos, contraparte: `${MARCA} Escola`, dataHora: new Date(), texto: MARCA },
  });
}

async function main() {
  const marcos = await prisma.user.findFirstOrThrow({ where: { isAdmin: true, telegramId: { not: null } }, select: { id: true, telegramId: true } });
  const tgMarcos = `tg:${marcos.telegramId}`;
  const antes = { avisos: await prisma.avisoBancario.count(), agendadas: await prisma.mensagemAgendada.count() };
  console.log("antes:", antes);

  try {
    // 1. Push de entrada: o negócio de que o Pix é metade vem primeiro, com "· 50%"; nada excluído; "Outro negócio".
    const hora = String(Date.now() % 60).padStart(2, "0");
    const push = await processarPushBancario({
      conta: "SICREDI",
      titulo: "Sicredi Pix",
      texto: `Você recebeu um Pix no valor de R$ 2.542,00\n${MARCA} Circulo de Pais e Mestres Santa Rita CNPJ ##.111.222/0001-##\nItaú Unibanco S.A.\n01/12/2026 - 03:${hora}:${hora}`,
    });
    ok(push.status === "registrado", `push registrado (${push.status})`);
    if (push.status === "registrado") {
      const botoes = push.resposta.botoes ?? [];
      const textos = botoes.map((l) => l[0].texto);
      ok(textos[0] === "Grama Escola Tres de Maio · 50%", `1º botão: ${textos[0]}`);
      ok(textos.at(-2)?.startsWith("✏️ Outro negócio") && textos.at(-1) === "🚫 Não é de negócio", "outro negócio e não é de negócio no fim");
      const ids = botoes.map((l) => lerBotao(l[0].dados)).flatMap((p) => (p?.tipo === "aviso-negocio" ? [p.negocioId] : []));
      // findUnique não passa pelo filtro de excluídos do lib/db.
      const excluidos = await Promise.all(ids.map((id) => prisma.negocio.findUnique({ where: { id }, select: { excluidoEm: true } })));
      ok(ids.length === 6 && excluidos.every((n) => n && !n.excluidoEm), "6 negócios, nenhum excluído");
      ok(/mande o nome do negócio por texto ou áudio/i.test(push.resposta.mensagem), "a mensagem diz que dá pra mandar o nome");
      await prisma.avisoBancario.delete({ where: { id: push.avisoId } });
    }

    // 2. Pelo nome, sem valor: vale o recebimento sem negócio mexido por último.
    const a = await avisoDeTeste(123456);
    const r2 = await vincularEntradaPorTexto({ negocioBusca: "Grama Sintética Escola 3 de Maio" });
    const a2 = await prisma.avisoBancario.findUniqueOrThrow({ where: { id: a.id } });
    ok(a2.status === "RESPONDIDO" && a2.negocioId === GRAMA, "nome dito liga o último recebimento sem negócio");
    ok(r2.mensagem.startsWith("✅ Anotado: *R$ 1.234,56*") && r2.mensagem.includes("Grama Escola Tres de Maio"), r2.mensagem.split("\n")[0]);

    // 3. "Outro negócio": volta a esperar o nome; nome que empata vira botões.
    const outro = await processarBotaoAgente({ identificador: tgMarcos, usuarioId: marcos.id, dados: `ao:${a.id}` });
    ok(outro?.resposta.includes("De qual negócio é o Pix de *R$ 1.234,56*"), `botão outro: ${outro?.resposta}`);
    const a3 = await prisma.avisoBancario.findUniqueOrThrow({ where: { id: a.id } });
    ok(a3.status === "PENDENTE" && a3.negocioId === null, "outro negócio deixa o recebimento esperando o nome");
    ok((await processarBotaoAgente({ identificador: "tg:outra", usuarioId: marcos.id, dados: `ao:${a.id}` })) === null, "botão de outra conversa é ignorado");
    const empate = await vincularEntradaPorTexto({ negocioBusca: "Três de Maio" });
    const dados = (empate.botoes ?? []).map((l) => l[0].dados);
    ok(dados.includes(`an:${a.id}:${GRAMA}`) && dados.includes(`an:${a.id}:${TUTUI}`) && dados.includes(`ao:${a.id}`), "nome que empata vira botões dos dois");
    ok((await prisma.avisoBancario.findUniqueOrThrow({ where: { id: a.id } })).status === "PENDENTE", "empate não liga nada");
    const nada = await vincularEntradaPorTexto({ negocioBusca: "xptoqwerty" });
    ok(nada.mensagem.startsWith("Não achei o negócio"), "nome que não existe avisa");

    // 4. Com o valor, troca o negócio de um já anotado.
    await vincularEntradaPorTexto({ negocioId: TUTUI });
    await vincularEntradaPorTexto({ negocioBusca: "Grama Escola Três de Maio", valorCentavos: 123456 });
    ok((await prisma.avisoBancario.findUniqueOrThrow({ where: { id: a.id } })).negocioId === GRAMA, "com o valor, troca o negócio de um já anotado");
    ok((await vincularEntradaPorTexto({ negocioId: GRAMA, valorCentavos: 99 })).mensagem.startsWith("Não achei recebimento de *R$ 0,99*"), "valor sem recebimento avisa");

    if (COM_IA) {
      // 5. Lembrete e mensagem pro meu WhatsApp: sem perguntar o número; fica pendente e é cancelado.
      for (const [texto, ferramenta] of [
        ["Cria um lembrete no meu WhatsApp para amanhã às 9h: teste do lembrete", "agendar_mensagem_whatsapp"],
        ["Manda agora pro meu WhatsApp: teste de mensagem", "enviar_mensagem_whatsapp"],
      ] as const) {
        const r = await processarComandoAgente({ texto, origem: "TELEGRAM", identificador: tg, usuarioId: marcos.id });
        const pendente = await prisma.comandoAgente.findFirst({ where: { identificador: tg, status: "AGUARDANDO_CONFIRMACAO" }, orderBy: { criadoEm: "desc" } });
        const args = (pendente?.argumentosPendentes ?? {}) as { paraMim?: boolean; telefone?: string };
        ok(pendente?.ferramentaPendente === ferramenta && args.paraMim === true && !args.telefone, `${ferramenta} com paraMim (${JSON.stringify(args)})`);
        // O texto da confirmação é da IA (às vezes sem o número); o que vale na hora de mandar é a descrição gravada.
        ok(pendente?.descricaoPendente?.includes("pro seu WhatsApp, (55) 98437-0956"), `ação pendente com o número certo: ${pendente?.descricaoPendente}`);
        ok(/confirm/i.test(r.resposta) && !/qual (é o )?(seu )?n[úu]mero|me passa/i.test(r.resposta), `só pede confirmação, sem perguntar o número: ${r.resposta.replace(/\n/g, " ")}`);
        if (pendente) await prisma.comandoAgente.update({ where: { id: pendente.id }, data: { status: "CANCELADO" } });
      }

      // 6. "Esse valor é a entrada do negócio X", sem dizer o valor.
      const b = await avisoDeTeste(98765);
      const r6 = await processarComandoAgente({ texto: "Esse valor é a entrada do negócio Grama Sintética Escola 3 de Maio.", origem: "TELEGRAM", identificador: tg, usuarioId: marcos.id });
      ok((await prisma.avisoBancario.findUniqueOrThrow({ where: { id: b.id } })).negocioId === GRAMA, `"esse valor é a entrada do X": ${r6.resposta.split("\n")[0]}`);

      // 7. Depois do "Outro negócio", só o nome (como viria por áudio).
      const outroB = await processarBotaoAgente({ identificador: tgMarcos, usuarioId: marcos.id, dados: `ao:${b.id}` });
      await prisma.comandoAgente.create({ data: { origem: "TELEGRAM", identificador: tg, usuarioId: marcos.id, textoComando: "[botão: ✏️ Outro negócio (texto ou áudio)]", resposta: outroB?.resposta ?? "" } });
      const r7 = await processarComandoAgente({ texto: "Kidplay Tutui Três de Maio.", origem: "TELEGRAM", identificador: tg, usuarioId: marcos.id });
      ok((await prisma.avisoBancario.findUniqueOrThrow({ where: { id: b.id } })).negocioId === TUTUI, `só o nome depois do "Outro negócio": ${r7.resposta.split("\n")[0]}`);
    }
  } finally {
    const avisos = await prisma.avisoBancario.deleteMany({ where: { OR: [{ hash: { startsWith: MARCA } }, { contraparte: { startsWith: MARCA } }] } });
    const comandos = await prisma.comandoAgente.deleteMany({ where: { identificador: tg } });
    const depois = { avisos: await prisma.avisoBancario.count(), agendadas: await prisma.mensagemAgendada.count() };
    console.log(`limpeza: ${avisos.count} avisos, ${comandos.count} comandos; depois:`, depois);
    ok(depois.avisos === antes.avisos && depois.agendadas === antes.agendadas, "nada sobrou e nada foi agendado");
    const mandadas = await prisma.mensagem.count({ where: { texto: { in: ["teste do lembrete", "teste de mensagem"] } } });
    ok(mandadas === 0, "nenhuma mensagem de teste mandada");
    await prisma.$disconnect();
  }
  console.log(falhas ? `${falhas} FALHA(S)` : "TUDO OK");
  process.exit(falhas ? 1 : 0);
}

main();
