-- CreateEnum
CREATE TYPE "TipoContaFinanceira" AS ENUM ('BANCO', 'CAIXA');

-- CreateEnum
CREATE TYPE "OrigemTransacaoBancaria" AS ENUM ('EXTRATO', 'MANUAL');

-- AlterTable
ALTER TABLE "ExtratoBancarioImportacao" ADD COLUMN     "contaId" TEXT;

-- AlterTable
ALTER TABLE "TransacaoBancaria" ADD COLUMN     "contaId" TEXT,
ADD COLUMN     "lancadaEm" TIMESTAMP(3),
ADD COLUMN     "lancadaPorId" TEXT,
ADD COLUMN     "origem" "OrigemTransacaoBancaria" NOT NULL DEFAULT 'EXTRATO',
ADD COLUMN     "transferenciaId" TEXT,
ALTER COLUMN "importacaoId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "ContaFinanceira" (
    "id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "tipo" "TipoContaFinanceira" NOT NULL DEFAULT 'BANCO',
    "banco" TEXT,
    "titular" TEXT,
    "cnpjTitular" TEXT,
    "agencia" TEXT,
    "numeroConta" TEXT,
    "saldoInicialCentavos" INTEGER NOT NULL DEFAULT 0,
    "saldoInicialEm" TIMESTAMP(3),
    "ativa" BOOLEAN NOT NULL DEFAULT true,
    "ordem" INTEGER NOT NULL DEFAULT 0,
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContaFinanceira_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ContaFinanceira_nome_key" ON "ContaFinanceira"("nome");

-- CreateIndex
CREATE INDEX "TransacaoBancaria_contaId_data_idx" ON "TransacaoBancaria"("contaId", "data");

-- CreateIndex
CREATE INDEX "TransacaoBancaria_transferenciaId_idx" ON "TransacaoBancaria"("transferenciaId");

-- AddForeignKey
ALTER TABLE "ExtratoBancarioImportacao" ADD CONSTRAINT "ExtratoBancarioImportacao_contaId_fkey" FOREIGN KEY ("contaId") REFERENCES "ContaFinanceira"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransacaoBancaria" ADD CONSTRAINT "TransacaoBancaria_contaId_fkey" FOREIGN KEY ("contaId") REFERENCES "ContaFinanceira"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransacaoBancaria" ADD CONSTRAINT "TransacaoBancaria_lancadaPorId_fkey" FOREIGN KEY ("lancadaPorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Contas iniciais (2026-12-21): as três contas da empresa que já aparecem no
-- Financeiro (lib/utils/contas-proprias.ts) e o caixa em dinheiro.
INSERT INTO "ContaFinanceira" ("id", "nome", "tipo", "banco", "titular", "cnpjTitular", "ordem") VALUES
  ('conta_sicredi_legaus', 'Sicredi Legaus Kids', 'BANCO', 'Sicredi', 'GOLDLOG FABRICA E TRANSPORTES LTDA', '23068179000114', 0),
  ('conta_infinitepay_legaus', 'InfinitePay Legaus', 'BANCO', 'InfinitePay', 'GOLDLOG FABRICA E TRANSPORTES LTDA', '23068179000114', 1),
  ('conta_infinitepay_idezza', 'InfinitePay Idezza', 'BANCO', 'InfinitePay', 'Idezza Comercio Ltda', '56135764000149', 2),
  ('conta_caixa', 'Caixa', 'CAIXA', NULL, NULL, NULL, 3);

-- Até hoje só houve extrato do Sicredi: as importações e as linhas dele passam a ser dessa conta.
UPDATE "ExtratoBancarioImportacao" SET "contaId" = 'conta_sicredi_legaus' WHERE "contaId" IS NULL AND "nomeArquivo" ILIKE 'sicredi%';
UPDATE "TransacaoBancaria" t SET "contaId" = i."contaId"
  FROM "ExtratoBancarioImportacao" i
  WHERE t."importacaoId" = i."id" AND t."contaId" IS NULL AND i."contaId" IS NOT NULL;
