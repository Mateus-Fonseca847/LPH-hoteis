-- P2a: comissão por hotel e por transação, taxa do Mercado Pago e reembolso.
-- Só acréscimo: nenhum DROP, RENAME ou UPDATE de valores existentes.
-- O Prisma 6 não envolve a migration em transação; BEGIN/COMMIT deixam tudo ou nada.
-- Os CHECKs validam as linhas existentes: antes de rodar em produção, faça a contagem de
-- docs/pagamentos/recebimento-e-repasse.md.
BEGIN;

-- Novos estados de pagamento. ADD VALUE dentro de transação exige PostgreSQL 12+;
-- os valores novos não são usados nesta migration.
ALTER TYPE "PaymentStatus" ADD VALUE 'refunded';
ALTER TYPE "PaymentStatus" ADD VALUE 'partially_refunded';

-- Comissão por hotel em pontos-base. As linhas existentes recebem o padrão de 10%.
ALTER TABLE "HotelPaymentSettings" ADD COLUMN "platformFeeBasisPoints" INTEGER NOT NULL DEFAULT 1000;
ALTER TABLE "HotelPaymentSettings" ADD CONSTRAINT "HotelPaymentSettings_platformFeeBasisPoints_check"
  CHECK ("platformFeeBasisPoints" BETWEEN 0 AND 10000);

-- Taxa aplicada em cada transação. As transações existentes recebem 1000, a taxa fixa no
-- código até o P2. O DEFAULT fica até o código do P2a estar em produção: sem ele, o código
-- antigo deixaria de criar transações. A migration do P2b remove o padrão.
ALTER TABLE "PaymentTransaction" ADD COLUMN "platformFeeBasisPoints" INTEGER NOT NULL DEFAULT 1000;
ALTER TABLE "PaymentTransaction" ADD CONSTRAINT "PaymentTransaction_platformFeeBasisPoints_check"
  CHECK ("platformFeeBasisPoints" BETWEEN 0 AND 10000);

ALTER TABLE "PaymentTransaction"
  ADD COLUMN "providerFeeCents" INTEGER,
  ADD COLUMN "refundedAmountCents" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "refundSettledAmountCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "PaymentTransaction" ADD CONSTRAINT "PaymentTransaction_providerFeeCents_check"
  CHECK ("providerFeeCents" IS NULL OR "providerFeeCents" >= 0);
ALTER TABLE "PaymentTransaction" ADD CONSTRAINT "PaymentTransaction_refundedAmountCents_check"
  CHECK ("refundedAmountCents" >= 0 AND "refundedAmountCents" <= "grossAmountCents");
ALTER TABLE "PaymentTransaction" ADD CONSTRAINT "PaymentTransaction_refundSettledAmountCents_check"
  CHECK ("refundSettledAmountCents" >= 0 AND "refundSettledAmountCents" <= "refundedAmountCents");

COMMIT;
