-- Catálogo em PDF por linha de produtos (2026-12-09). Só acrescenta: todo
-- produto começa no catálogo, sem posição (fica em ordem de nome), e a tabela
-- das fotos de aplicação (o piso instalado, o espaço pronto), até 3 por produto.
-- AlterTable
ALTER TABLE "Produto" ADD COLUMN     "noCatalogo" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "ordemCatalogo" INTEGER;

-- CreateTable
CREATE TABLE "ProdutoFotoAplicacao" (
    "id" TEXT NOT NULL,
    "produtoId" TEXT NOT NULL,
    "ordem" INTEGER NOT NULL,
    "bytes" BYTEA NOT NULL,
    "mime" TEXT NOT NULL DEFAULT 'image/jpeg',
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProdutoFotoAplicacao_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProdutoFotoAplicacao_produtoId_ordem_idx" ON "ProdutoFotoAplicacao"("produtoId", "ordem");

-- AddForeignKey
ALTER TABLE "ProdutoFotoAplicacao" ADD CONSTRAINT "ProdutoFotoAplicacao_produtoId_fkey" FOREIGN KEY ("produtoId") REFERENCES "Produto"("id") ON DELETE CASCADE ON UPDATE CASCADE;
