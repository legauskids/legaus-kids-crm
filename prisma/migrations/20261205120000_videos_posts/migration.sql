-- Vídeos nos posts do Marketing (pedido de 2026-12-05, aprovado: "pode seguir").
-- Só acrescenta: tabelas dos vídeos e das partes, o quadro do vídeo na foto
-- do post e o MP4 da arte em partes (a coluna antiga passa a ser opcional).
-- AlterTable
ALTER TABLE "Postagem" ADD COLUMN     "avisoTelegram" TEXT;

-- AlterTable
ALTER TABLE "PostagemImagem" ADD COLUMN     "videoId" TEXT;

-- AlterTable
ALTER TABLE "PostagemArteVideo" ADD COLUMN     "erro" TEXT,
ADD COLUMN     "montandoChave" TEXT,
ADD COLUMN     "montandoDesde" TIMESTAMP(3),
ADD COLUMN     "partesTotal" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "tamanho" INTEGER NOT NULL DEFAULT 0,
ALTER COLUMN "video" DROP NOT NULL;

-- CreateTable
CREATE TABLE "PostagemVideo" (
    "id" TEXT NOT NULL,
    "postagemId" TEXT NOT NULL,
    "ordem" INTEGER NOT NULL DEFAULT 0,
    "nome" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "tamanho" INTEGER NOT NULL,
    "partesTotal" INTEGER NOT NULL,
    "duracaoSeg" DOUBLE PRECISION,
    "largura" INTEGER,
    "altura" INTEGER,
    "temSom" BOOLEAN NOT NULL DEFAULT true,
    "hdr" BOOLEAN NOT NULL DEFAULT false,
    "processadoEm" TIMESTAMP(3),
    "inicioSeg" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "fimSeg" DOUBLE PRECISION,
    "semSom" BOOLEAN NOT NULL DEFAULT false,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PostagemVideo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PostagemVideoParte" (
    "videoId" TEXT NOT NULL,
    "indice" INTEGER NOT NULL,
    "bytes" BYTEA NOT NULL,

    CONSTRAINT "PostagemVideoParte_pkey" PRIMARY KEY ("videoId","indice")
);

-- CreateTable
CREATE TABLE "PostagemArteVideoParte" (
    "arteId" TEXT NOT NULL,
    "indice" INTEGER NOT NULL,
    "bytes" BYTEA NOT NULL,

    CONSTRAINT "PostagemArteVideoParte_pkey" PRIMARY KEY ("arteId","indice")
);

-- CreateIndex
CREATE INDEX "PostagemVideo_postagemId_idx" ON "PostagemVideo"("postagemId");

-- CreateIndex
CREATE UNIQUE INDEX "PostagemImagem_videoId_key" ON "PostagemImagem"("videoId");

-- AddForeignKey
ALTER TABLE "PostagemImagem" ADD CONSTRAINT "PostagemImagem_videoId_fkey" FOREIGN KEY ("videoId") REFERENCES "PostagemVideo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PostagemVideo" ADD CONSTRAINT "PostagemVideo_postagemId_fkey" FOREIGN KEY ("postagemId") REFERENCES "Postagem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PostagemVideoParte" ADD CONSTRAINT "PostagemVideoParte_videoId_fkey" FOREIGN KEY ("videoId") REFERENCES "PostagemVideo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PostagemArteVideoParte" ADD CONSTRAINT "PostagemArteVideoParte_arteId_fkey" FOREIGN KEY ("arteId") REFERENCES "PostagemArteVideo"("arteId") ON DELETE CASCADE ON UPDATE CASCADE;

