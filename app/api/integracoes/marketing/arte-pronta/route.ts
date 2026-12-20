import { NextResponse } from "next/server";
import { avisarArteProntaAgendada, criarArtePronta, linkDoPost, situacaoDaArtePronta, tokenClaudeDuetConfere } from "@/lib/server/arte-pronta";
import { LIMITE_BYTES_ARTE_PRONTA, lerDataAgendada, lerFormato, quandoPorExtenso, textoOpcional } from "@/lib/utils/arte-pronta";

// Arte pronta do Claude Duet (pedido de 2026-12-20): a sessão do Marcos na
// nuvem manda a imagem já aprovada e o post entra agendado no Marketing.
// Autenticação: `Authorization: Bearer <token>` com o token só do Claude
// Duet, gerado em Configurações → Instagram e Facebook.
//
// POST multipart/form-data:
//   imagem        o arquivo (PNG, JPEG ou WebP, até 4 MB)
//   formato       story | feed
//   agendadaPara  data e hora COM fuso, ex. 2026-12-21T09:00:00-03:00
//   legenda       só no feed (story não tem legenda)
//   titulo        opcional: nome do post na lista do Marketing
//   sha256        opcional: o CRM confere a imagem que chegou
// GET ?numero=59 → a situação do post (agendado, publicado, erro).

export const maxDuration = 60;

function erro(mensagem: string, status: number) {
  return NextResponse.json({ ok: false, erro: mensagem }, { status });
}

export async function POST(request: Request) {
  if (!(await tokenClaudeDuetConfere(request))) return erro("Token inválido ou desligado — gere outro em Configurações → Instagram e Facebook.", 401);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return erro("Mande multipart/form-data com o arquivo no campo imagem.", 400);
  }
  const arquivo = form.get("imagem");
  if (!(arquivo instanceof File) || arquivo.size === 0) return erro("Falta o arquivo da imagem (campo imagem).", 400);
  if (arquivo.size > LIMITE_BYTES_ARTE_PRONTA) return erro(`A imagem passa de ${LIMITE_BYTES_ARTE_PRONTA / 1024 / 1024} MB.`, 400);
  const formato = lerFormato(form.get("formato"));
  if (!formato) return erro("formato tem que ser story ou feed.", 400);
  const agendadaPara = lerDataAgendada(form.get("agendadaPara"));
  if (!agendadaPara) return erro("agendadaPara tem que ter data, hora e fuso, ex. 2026-12-21T09:00:00-03:00.", 400);

  const r = await criarArtePronta({
    bytes: Buffer.from(await arquivo.arrayBuffer()),
    formato,
    agendadaPara,
    legenda: textoOpcional(form.get("legenda"), 2300),
    titulo: textoOpcional(form.get("titulo"), 120),
    sha256Informado: textoOpcional(form.get("sha256"), 64),
  });
  if (!r.ok) return erro(r.erro, 400);

  const avisoTelegram = r.jaExistia ? "não reenviado (o post já existia)" : await avisarArteProntaAgendada(r);
  return NextResponse.json(
    {
      ok: true,
      jaExistia: r.jaExistia,
      numero: r.numero,
      status: r.status,
      formato: r.formato,
      agendadaPara: r.agendadaPara?.toISOString() ?? null,
      quando: r.agendadaPara ? quandoPorExtenso(r.agendadaPara) : null,
      link: linkDoPost(r.postagemId),
      avisoTelegram,
      ...(r.jaExistia ? { aviso: `Essa mesma imagem já estava no post nº ${r.numero} (${r.status}); não criei outro.` } : {}),
    },
    { status: r.jaExistia ? 200 : 201 },
  );
}

export async function GET(request: Request) {
  if (!(await tokenClaudeDuetConfere(request))) return erro("Token inválido ou desligado.", 401);
  const numero = Number(new URL(request.url).searchParams.get("numero"));
  if (!Number.isInteger(numero) || numero <= 0) return erro("Informe ?numero= do post.", 400);
  const s = await situacaoDaArtePronta(numero);
  if (!s) return erro(`Não achei arte pronta com o número ${numero}.`, 404);
  return NextResponse.json({ ok: true, ...s });
}
