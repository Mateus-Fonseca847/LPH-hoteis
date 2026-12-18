-- P2b: extrato de repasse e fim do padrão da taxa por transação.
-- Rode só depois que o código do P2a estiver em produção: a partir daqui o banco não
-- completa mais a taxa, e o código antigo deixaria de criar transações.
-- O Prisma 6 não envolve a migration em transação; BEGIN/COMMIT deixam tudo ou nada.
BEGIN;

CREATE TYPE "HotelPayoutStatus" AS ENUM ('pending', 'paid', 'cancelled');

-- Toda transação nova precisa informar a taxa (as existentes já têm valor).
ALTER TABLE "PaymentTransaction" ALTER COLUMN "platformFeeBasisPoints" DROP DEFAULT;

ALTER TABLE "PaymentTransaction" ADD COLUMN "payoutId" TEXT;

-- Extrato de repasse. Nunca guarda dado bancário.
CREATE TABLE "HotelPayout" (
    "id" TEXT NOT NULL,
    "hotelId" TEXT NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "grossAmountCents" INTEGER NOT NULL,
    "platformFeeCents" INTEGER NOT NULL,
    "providerFeeCents" INTEGER NOT NULL,
    "refundAdjustmentCents" INTEGER NOT NULL,
    "payoutAmountCents" INTEGER NOT NULL,
    "status" "HotelPayoutStatus" NOT NULL DEFAULT 'pending',
    "paidAt" TIMESTAMP(3),
    "paidById" TEXT,
    "reference" VARCHAR(80),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HotelPayout_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "HotelPayout_period_check" CHECK ("periodEnd" >= "periodStart"),
    CONSTRAINT "HotelPayout_paidAt_check" CHECK ("status" <> 'paid' OR "paidAt" IS NOT NULL)
);

-- Ajuste negativo de reembolso feito depois de a transação entrar em extrato pago.
CREATE TABLE "HotelPayoutAdjustment" (
    "id" TEXT NOT NULL,
    "payoutId" TEXT NOT NULL,
    "paymentTransactionId" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "reason" VARCHAR(200) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HotelPayoutAdjustment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "HotelPayoutAdjustment_amountCents_check" CHECK ("amountCents" < 0)
);

CREATE INDEX "HotelPayout_hotelId_idx" ON "HotelPayout"("hotelId");
CREATE INDEX "HotelPayout_status_idx" ON "HotelPayout"("status");
CREATE UNIQUE INDEX "HotelPayout_hotelId_periodStart_periodEnd_key" ON "HotelPayout"("hotelId", "periodStart", "periodEnd");
CREATE INDEX "HotelPayoutAdjustment_paymentTransactionId_idx" ON "HotelPayoutAdjustment"("paymentTransactionId");
CREATE UNIQUE INDEX "HotelPayoutAdjustment_payoutId_paymentTransactionId_key" ON "HotelPayoutAdjustment"("payoutId", "paymentTransactionId");
CREATE INDEX "PaymentTransaction_payoutId_idx" ON "PaymentTransaction"("payoutId");

ALTER TABLE "PaymentTransaction" ADD CONSTRAINT "PaymentTransaction_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "HotelPayout"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HotelPayout" ADD CONSTRAINT "HotelPayout_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HotelPayout" ADD CONSTRAINT "HotelPayout_paidById_fkey" FOREIGN KEY ("paidById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "HotelPayoutAdjustment" ADD CONSTRAINT "HotelPayoutAdjustment_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "HotelPayout"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HotelPayoutAdjustment" ADD CONSTRAINT "HotelPayoutAdjustment_paymentTransactionId_fkey" FOREIGN KEY ("paymentTransactionId") REFERENCES "PaymentTransaction"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
