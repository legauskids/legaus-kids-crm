-- Instalação por torre (Playground) e imposto em % no resumo da cotação.
-- Nulos nas cotações já existentes: elas seguem com a conta de antes.
ALTER TABLE "Cotacao" ADD COLUMN "instalacaoPorTorreCentavos" INTEGER;
ALTER TABLE "Cotacao" ADD COLUMN "impostoPercentual" DOUBLE PRECISION;
