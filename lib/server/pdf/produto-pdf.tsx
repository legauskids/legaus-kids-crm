import "server-only";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import {
  Document,
  Page,
  View,
  Text,
  Image,
  StyleSheet,
  renderToBuffer,
} from "@react-pdf/renderer";
import { prisma } from "@/lib/db";
import { EMPRESA } from "@/lib/constants/empresa";
import { centavosParaReais } from "@/lib/utils/money";
import {
  LIMITE_PRODUTOS_PDF,
  NOME_ARQUIVO_PRODUTOS,
  nomeArquivoProduto,
} from "@/lib/utils/produto-envio";
import { carregarFotoProduto } from "@/lib/server/produto-cards";
import { nomeArquivoCatalogo, tituloCatalogo } from "@/lib/utils/catalogo-linha";

// Ficha do produto em PDF pra mandar pelo WhatsApp (pedido do Marcos de
// 2026-10-14) — mesmo visual do PDF do orçamento (orcamento-pdf.tsx). Vários
// produtos selecionados viram um PDF só, um produto por página (2026-10-15).

const LOGO = fs.readFileSync(
  path.join(process.cwd(), "public", "legaus-logo.png"),
);

// O logo original (PNG de 2203 px) entra inteiro de novo em cada página: o
// catálogo dos Rotomoldados (89 páginas) dava 19 MB só de logo (2026-12-09).
// Vai do tamanho em que aparece, como nas folhas de anexo do orçamento.
let logoPequeno: Promise<Buffer> | null = null;
const logoDasPaginas = () =>
  (logoPequeno ??= sharp(LOGO)
    .resize(280)
    .flatten({ background: "#ffffff" })
    .png({ palette: true })
    .toBuffer());

// A Vercel não devolve resposta maior que 4,5 MB, e o PDF sai pela rota (tela
// e WhatsApp): com muitas fotos, refaz com elas mais leves.
const LIMITE_PDF = 4.2 * 1024 * 1024;
// Espaço da foto na página (A4 menos as margens e o respiro da caixa), em pt.
const CAIXA_FOTO = { largura: 515, altura: 340 };
type Nitidez = { escala: number; qualidade: number };
const NITIDEZES: Nitidez[] = [
  { escala: 2, qualidade: 82 },
  { escala: 1.25, qualidade: 70 },
  { escala: 1, qualidade: 55 },
];

// Fotos de aplicação (o piso instalado, o espaço pronto — 2026-12-09): uma
// faixa abaixo da foto principal, dividida entre elas (até 3), recortadas
// pra preencher o espaço.
const LARGURA_CONTEUDO = 531;
const ALTURA_APLICACAO = 118;
const ESPACO_APLICACAO = 8;
const larguraAplicacao = (quantas: number) =>
  Math.floor((LARGURA_CONTEUDO - ESPACO_APLICACAO * (quantas - 1)) / quantas);

const cores = {
  teal: "#00A99D",
  tealEscuro: "#00655c",
  tealClaro: "#d9f2ef",
  cinza500: "#737373",
  cinza100: "#f5f5f5",
  texto: "#171717",
};

const styles = StyleSheet.create({
  page: {
    padding: 32,
    paddingBottom: 48,
    fontSize: 10,
    fontFamily: "Helvetica",
    color: cores.texto,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    borderBottomWidth: 2,
    borderBottomColor: cores.teal,
    paddingBottom: 12,
  },
  logo: { width: 110, height: 48, objectFit: "contain" },
  empresaBloco: {
    alignItems: "flex-end",
    fontSize: 8,
    color: cores.cinza500,
    gap: 1.5,
  },
  empresaNome: { fontWeight: 700, color: cores.texto, fontSize: 9 },
  titulo: { fontSize: 20, fontWeight: 700, marginTop: 18 },
  subtitulo: { fontSize: 9, color: cores.cinza500, marginTop: 3 },
  fotoBox: {
    marginTop: 14,
    backgroundColor: cores.cinza100,
    borderRadius: 6,
    padding: 8,
    alignItems: "center",
  },
  foto: { width: "100%", height: 340, objectFit: "contain" },
  aplicacoesTitulo: {
    marginTop: 10,
    fontSize: 8,
    color: cores.tealEscuro,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  aplicacoes: { marginTop: 4, flexDirection: "row", gap: ESPACO_APLICACAO },
  aplicacao: { height: ALTURA_APLICACAO, borderRadius: 4 },
  precoBox: {
    marginTop: 14,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: cores.tealClaro,
    borderRadius: 6,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  precoLabel: {
    fontSize: 9,
    color: cores.tealEscuro,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  precoValor: { fontSize: 18, fontWeight: 700, color: cores.tealEscuro },
  descricaoTitulo: {
    marginTop: 16,
    fontWeight: 700,
    fontSize: 10,
    marginBottom: 4,
  },
  descricao: { fontSize: 9.5, color: "#404040", lineHeight: 1.4 },
  rodape: {
    position: "absolute",
    left: 32,
    right: 32,
    bottom: 24,
    borderTopWidth: 1,
    borderTopColor: "#e5e5e5",
    paddingTop: 8,
    fontSize: 7.5,
    color: "#a3a3a3",
    flexDirection: "row",
    justifyContent: "space-between",
  },
});

type ProdutoPdfVM = {
  nome: string;
  codigo: string | null;
  categoria: string;
  descricao: string | null;
  valorCentavos: number | null;
  foto: Buffer | null;
  aplicacoes: Buffer[];
};

/**
 * A descrição em parágrafos: as do site separam cada item da lista com uma
 * linha em branco, que vira um respiro curto (ESPACO_PARAGRAFO) em vez de uma
 * linha inteira — quase metade da altura nos Rotomoldados (2026-12-09).
 */
function paragrafos(descricao: string | null): string[] {
  return (descricao ?? "")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}
const ESPACO_PARAGRAFO = 4;

/**
 * Altura da foto pra o produto caber numa página só: com a foto sempre de
 * 340 pt, 59 dos 89 Rotomoldados passavam umas linhas da descrição pra uma
 * página quase vazia (2026-12-09). Estimada pelo tamanho dos textos, com folga.
 */
function alturaDaFoto(produto: ProdutoPdfVM, mostrarPreco: boolean): number {
  const linhas = (texto: string, porLinha: number) =>
    texto.split("\n").reduce((soma, l) => soma + Math.max(1, Math.ceil(l.length / porLinha)), 0);
  const partes = paragrafos(produto.descricao);
  const alturaDescricao = partes.reduce((soma, p) => soma + 13.3 * linhas(p, 100), 0) + ESPACO_PARAGRAFO * Math.max(0, partes.length - 1);
  const ocupado =
    62 + // cabeçalho
    18 + 24 * linhas(produto.nome, 42) + 14 + // nome e linha da categoria
    30 + // respiro da caixa da foto
    (produto.aplicacoes.length ? 24 + ALTURA_APLICACAO : 0) + // faixa das fotos de aplicação
    (mostrarPreco ? 56 : 0) +
    (partes.length ? 32 + alturaDescricao : 0) +
    12; // folga
  const livre = 842 - 32 - 48 - ocupado; // A4 menos as margens
  return Math.max(170, Math.min(CAIXA_FOTO.altura, Math.floor(livre)));
}

function PaginaProduto({
  produto,
  ocultarValor,
  data,
  logo,
}: {
  produto: ProdutoPdfVM;
  ocultarValor: boolean;
  data: string;
  logo: Buffer;
}) {
  const mostrarPreco = !ocultarValor && produto.valorCentavos != null;
  return (
    <Page size="A4" style={styles.page}>
      <View style={styles.header}>
        {/* eslint-disable-next-line jsx-a11y/alt-text -- Image aqui é do @react-pdf/renderer (destino é PDF), não HTML img */}
        <Image src={logo} style={styles.logo} />
        <View style={styles.empresaBloco}>
          <Text style={styles.empresaNome}>{EMPRESA.razaoSocial}</Text>
          <Text>CNPJ {EMPRESA.cnpj}</Text>
          <Text>
            {EMPRESA.endereco}, {EMPRESA.bairro} — {EMPRESA.cidade}/{EMPRESA.uf}
          </Text>
          <Text>
            {EMPRESA.telefone} · {EMPRESA.email}
          </Text>
        </View>
      </View>

      <Text style={styles.titulo}>{produto.nome}</Text>
      <Text style={styles.subtitulo}>
        {produto.categoria}
        {produto.codigo ? ` · Código ${produto.codigo}` : ""}
      </Text>

      {produto.foto && (
        <View style={styles.fotoBox}>
          {/* eslint-disable-next-line jsx-a11y/alt-text -- Image aqui é do @react-pdf/renderer (destino é PDF), não HTML img */}
          <Image
            src={produto.foto}
            style={[styles.foto, { height: alturaDaFoto(produto, mostrarPreco) }]}
          />
        </View>
      )}

      {produto.aplicacoes.length > 0 && (
        <View>
          <Text style={styles.aplicacoesTitulo}>Aplicação</Text>
          <View style={styles.aplicacoes}>
            {produto.aplicacoes.map((foto, i) => (
              // eslint-disable-next-line jsx-a11y/alt-text -- Image aqui é do @react-pdf/renderer (destino é PDF), não HTML img
              <Image
                key={i}
                src={foto}
                style={[styles.aplicacao, { width: larguraAplicacao(produto.aplicacoes.length) }]}
              />
            ))}
          </View>
        </View>
      )}

      {mostrarPreco && (
        <View style={styles.precoBox}>
          <Text style={styles.precoLabel}>Valor</Text>
          <Text style={styles.precoValor}>
            {centavosParaReais(produto.valorCentavos as number)}
          </Text>
        </View>
      )}

      {paragrafos(produto.descricao).length > 0 && (
        <View>
          <Text style={styles.descricaoTitulo}>Descrição</Text>
          {paragrafos(produto.descricao).map((p, i) => (
            <Text
              key={i}
              style={[styles.descricao, { marginTop: i > 0 ? ESPACO_PARAGRAFO : 0 }]}
            >
              {p}
            </Text>
          ))}
        </View>
      )}

      <View style={styles.rodape} fixed>
        <Text>
          {EMPRESA.nomeFantasia} — {EMPRESA.site}
        </Text>
        <Text
          render={({ pageNumber, totalPages }) =>
            totalPages > 1 ? `${data} · ${pageNumber}/${totalPages}` : data
          }
        />
      </View>
    </Page>
  );
}

type FotoDoProduto = {
  nome: string;
  imagemBytes: Uint8Array | null;
  imagemUrl: string | null;
};

// As fotos chegam já carregadas (upload ou URL do site antigo): o @react-pdf
// só lê JPG/PNG e não deve buscar URL por conta própria. Com os 89 links de
// uma vez, 38 vieram vazios na primeira medição (2026-12-09): agora vão 8 por
// vez, com uma segunda tentativa.
async function carregarFotos(produtos: FotoDoProduto[]): Promise<(Buffer | null)[]> {
  const fotos: (Buffer | null)[] = produtos.map(() => null);
  let proximo = 0;
  async function baixar() {
    while (proximo < produtos.length) {
      const i = proximo++;
      const p = produtos[i];
      fotos[i] = (await carregarFotoProduto(p)) ?? (p.imagemUrl ? await carregarFotoProduto(p) : null);
      if (!fotos[i] && (p.imagemUrl || p.imagemBytes)) console.warn(`[produto-pdf] foto não carregou: ${p.nome}`);
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, produtos.length) }, baixar));
  return fotos;
}

/** A foto do tamanho do espaço que ela ocupa na página, em JPEG. */
function fotoParaPdf(original: Buffer | null, n: Nitidez): Promise<Buffer | null> {
  if (!original) return Promise.resolve(null);
  return sharp(original)
    .rotate()
    .resize({
      width: Math.round(CAIXA_FOTO.largura * n.escala),
      height: Math.round(CAIXA_FOTO.altura * n.escala),
      fit: "inside",
      withoutEnlargement: true,
    })
    .jpeg({ quality: n.qualidade })
    .toBuffer()
    .catch(() => null);
}

/** Foto de aplicação recortada pro pedaço da faixa que ela ocupa (1, 2 ou 3 na faixa). */
async function aplicacoesParaPdf(originais: Uint8Array[], n: Nitidez): Promise<Buffer[]> {
  const largura = larguraAplicacao(originais.length);
  const fotos = await Promise.all(
    originais.map((original) =>
      sharp(Buffer.from(original))
        .resize({
          width: Math.round(largura * n.escala),
          height: Math.round(ALTURA_APLICACAO * n.escala),
          fit: "cover",
        })
        .jpeg({ quality: n.qualidade })
        .toBuffer()
        .catch(() => null),
    ),
  );
  return fotos.flatMap((f) => (f ? [f] : []));
}

/**
 * Um PDF com os produtos na ordem pedida, um por página; catalogo = a linha,
 * que dá nome ao PDF. valores troca o preço de cada produto (por id) só no
 * PDF — o da cotação, no PDF das cotações (2026-12-21) —, sem mexer no cadastro.
 */
export async function gerarPdfProdutos(
  produtoIds: string[],
  opcoes?: {
    ocultarValor?: boolean;
    catalogo?: string | null;
    valores?: Map<string, number>;
    titulo?: string;
    nomeArquivo?: string;
  },
): Promise<{ buffer: Buffer; nomeArquivo: string }> {
  const ids = [...new Set(produtoIds)];
  if (ids.length === 0) throw new Error("Nenhum produto escolhido.");
  if (ids.length > LIMITE_PRODUTOS_PDF)
    throw new Error(`No máximo ${LIMITE_PRODUTOS_PDF} produtos por PDF.`);
  const encontrados = await prisma.produto.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      nome: true,
      codigo: true,
      categoria: true,
      descricao: true,
      valorCentavos: true,
      imagemBytes: true,
      imagemUrl: true,
      fotosAplicacao: { select: { bytes: true }, orderBy: { ordem: "asc" } },
    },
  });
  const porId = new Map(encontrados.map((p) => [p.id, p]));
  const produtos = ids
    .map((id) => porId.get(id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p));
  if (produtos.length === 0) throw new Error("Produto não encontrado.");

  const [originais, logo] = await Promise.all([
    carregarFotos(produtos),
    logoDasPaginas(),
  ]);
  const data = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
  }).format(new Date());
  const ocultarValor = opcoes?.ocultarValor ?? false;
  const catalogo = opcoes?.catalogo?.trim() || null;

  const montar = (fotos: (Buffer | null)[], aplicacoes: Buffer[][]) =>
    renderToBuffer(
      <Document
        title={
          opcoes?.titulo
            ? opcoes.titulo
            : catalogo
            ? `${tituloCatalogo(catalogo)} — ${EMPRESA.nomeFantasia}`
            : produtos.length === 1
              ? produtos[0].nome
              : `${EMPRESA.nomeFantasia} — ${produtos.length} produtos`
        }
      >
        {produtos.map((p, i) => (
          <PaginaProduto
            key={p.id}
            produto={{
              nome: p.nome,
              codigo: p.codigo,
              categoria: p.categoria,
              descricao: p.descricao,
              valorCentavos: opcoes?.valores?.get(p.id) ?? p.valorCentavos,
              foto: fotos[i],
              aplicacoes: aplicacoes[i],
            }}
            ocultarValor={ocultarValor}
            data={data}
            logo={logo}
          />
        ))}
      </Document>,
    );

  // Escolhe a nitidez pelo peso das fotos já reduzidas (sem montar o PDF
  // várias vezes); só remonta se o resultado ainda passar do limite.
  const folgaPorPagina = logo.length + 8 * 1024;
  let buffer: Buffer | null = null;
  for (const [nivel, n] of NITIDEZES.entries()) {
    const ultimo = nivel === NITIDEZES.length - 1;
    const [fotos, aplicacoes] = await Promise.all([
      Promise.all(originais.map((o) => fotoParaPdf(o, n))),
      Promise.all(produtos.map((p) => aplicacoesParaPdf(p.fotosAplicacao.map((f) => f.bytes), n))),
    ]);
    const peso =
      fotos.reduce((soma, f) => soma + (f?.length ?? 0), 0) +
      aplicacoes.flat().reduce((soma, f) => soma + f.length, 0);
    if (!ultimo && peso + produtos.length * folgaPorPagina > LIMITE_PDF) continue;
    buffer = await montar(fotos, aplicacoes);
    if (buffer.length <= LIMITE_PDF) break;
  }
  if (!buffer || buffer.length > LIMITE_PDF)
    throw new Error(
      "O PDF ficou grande demais — tire alguns produtos (ou mande em duas partes).",
    );
  return {
    buffer,
    nomeArquivo: opcoes?.nomeArquivo
      ? opcoes.nomeArquivo
      : catalogo
      ? nomeArquivoCatalogo(catalogo)
      : produtos.length === 1
        ? nomeArquivoProduto(produtos[0].nome, "PDF")
        : NOME_ARQUIVO_PRODUTOS,
  };
}

export function gerarPdfProduto(
  produtoId: string,
  opcoes?: { ocultarValor?: boolean },
) {
  return gerarPdfProdutos([produtoId], opcoes);
}
