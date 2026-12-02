-- Arquivo junto da mensagem agendada (PDF do sistema ou arquivo solto) e
-- arquivo da conversa com o agente guardado por 30 min (áudio, PDF, documento).
ALTER TABLE "MensagemAgendada" ADD COLUMN "anexoUrl" TEXT,
ADD COLUMN "anexoNome" TEXT,
ADD COLUMN "anexoMimetype" TEXT,
ADD COLUMN "anexoBytes" BYTEA;

ALTER TABLE "ComandoAgente" ADD COLUMN "anexoArquivo" BYTEA,
ADD COLUMN "anexoArquivoMime" TEXT,
ADD COLUMN "anexoArquivoNome" TEXT;
