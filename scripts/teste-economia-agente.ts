// Teste com IA real (17/12): a busca de ferramentas acha as que ficaram
// adiadas, e o cache de 1 h + o automático funcionam com as da internet.
// Só pedidos de leitura; apaga o próprio histórico no fim.
import { prisma } from "@/lib/db";
import { processarComandoAgente } from "@/lib/server/agente";

const tg = `tg:TESTE-ECONOMIA-${Date.now()}`;
const casos: { texto: string; espera: string }[] = [
  { texto: "quais são as etapas do funil de venda?", espera: "buscar_funis_etapas" },
  { texto: "mostra o catálogo da linha de pisos", espera: "catalogo_linha" },
  { texto: "quais contas a pagar vencem nos próximos 7 dias?", espera: "listar_contas_pagar" },
  { texto: "quais cotações de fornecedor temos de grama sintética?", espera: "buscar_cotacoes_fornecedores" },
  { texto: "quais são as respostas rápidas do atendimento?", espera: "respostas_rapidas" },
  { texto: "qual é a meta de vendas deste mês e quanto falta?", espera: "meta_vendas" },
  { texto: "abre https://legauskids.com.br e me diz em uma frase o que aparece no topo", espera: "web_fetch" },
];

async function main() {
  const marcos = await prisma.user.findFirstOrThrow({ where: { isAdmin: true, telegramId: { not: null } }, select: { id: true } });
  let falhas = 0;
  try {
    for (const caso of casos) {
      console.log(`\n>> ${caso.texto}`);
      const r = await processarComandoAgente({ texto: caso.texto, origem: "TELEGRAM", identificador: tg, usuarioId: marcos.id });
      const ultimo = await prisma.comandoAgente.findFirst({ where: { identificador: tg }, orderBy: { criadoEm: "desc" }, select: { acoes: true, tokensEntrada: true, tokensSaida: true } });
      const usadas = Array.isArray(ultimo?.acoes) ? (ultimo.acoes as { ferramenta: string }[]).map((a) => a.ferramenta) : [];
      const ok = usadas.includes(caso.espera);
      if (!ok) falhas++;
      console.log(`   ${ok ? "OK" : "FALHOU"} — ferramentas: ${usadas.join(", ") || "(nenhuma)"} | tokens ${ultimo?.tokensEntrada}/${ultimo?.tokensSaida}`);
      console.log(`   → ${r.resposta.replace(/\s+/g, " ").slice(0, 200)}`);
    }
  } finally {
    await prisma.comandoAgente.deleteMany({ where: { identificador: tg } });
  }
  console.log(falhas === 0 ? "\nTUDO OK" : `\n${falhas} FALHA(S)`);
  await prisma.$disconnect();
  process.exit(falhas === 0 ? 0 : 1);
}

main();
