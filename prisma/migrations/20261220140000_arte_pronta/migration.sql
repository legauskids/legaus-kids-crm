-- Pedido de 2026-12-20: arte pronta no Marketing. O Claude Duet manda a imagem
-- pronta e o post já entra agendado, saindo exatamente como veio.
ALTER TABLE "Postagem" ADD COLUMN "artePronta" BOOLEAN NOT NULL DEFAULT false;

-- Token só do Claude Duet (o banco guarda só o hash).
CREATE TABLE "TokenIntegracao" (
    "id" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "criadoPorId" TEXT,
    "ultimoUsoEm" TIMESTAMP(3),

    CONSTRAINT "TokenIntegracao_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TokenIntegracao_hash_key" ON "TokenIntegracao"("hash");
