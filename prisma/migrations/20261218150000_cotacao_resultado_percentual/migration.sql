-- Pedido de 2026-12-18: preço do Playground pelo resultado líquido desejado (30%).
-- Nulo nas cotações de antes: continuam no markup.
ALTER TABLE "Cotacao" ADD COLUMN "resultadoPercentual" DOUBLE PRECISION;
