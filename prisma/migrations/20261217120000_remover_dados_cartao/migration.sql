-- Apaga os dados de cartão gravados pelo formulário antigo e remove as colunas.
-- Destrutiva e irreversível de propósito: esses dados não deveriam existir.
-- Passo a passo para produção: docs/operations/purga-dados-cartao.md
--
-- O Prisma 6 envia este arquivo ao PostgreSQL sem abrir transação própria,
-- por isso o BEGIN/COMMIT explícito: ou tudo é aplicado, ou nada.
BEGIN;

UPDATE "Reservation"
SET "paymentObservation1" = NULL,
    "paymentObservation2" = NULL,
    "paymentObservation3" = NULL,
    "paymentCardBrand" = NULL
WHERE "paymentObservation1" IS NOT NULL
   OR "paymentObservation2" IS NOT NULL
   OR "paymentObservation3" IS NOT NULL
   OR "paymentCardBrand" IS NOT NULL;

DROP INDEX IF EXISTS "Reservation_paymentCardBrand_idx";

ALTER TABLE "Reservation" DROP COLUMN "paymentObservation1";
ALTER TABLE "Reservation" DROP COLUMN "paymentObservation2";
ALTER TABLE "Reservation" DROP COLUMN "paymentObservation3";
ALTER TABLE "Reservation" DROP COLUMN "paymentCardBrand";

COMMIT;
