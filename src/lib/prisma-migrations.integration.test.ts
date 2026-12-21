import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const shouldRunDatabaseTests = process.env.RUN_DATABASE_TESTS === "true";
const describeDatabase = shouldRunDatabaseTests ? describe : describe.skip;

describeDatabase("Prisma migrations against PostgreSQL", () => {
  const prisma = new PrismaClient();

  beforeAll(() => {
    expect(process.env.DATABASE_URL).toContain("postgresql://");
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("has the migrated core tables available", async () => {
    const rows = await prisma.$queryRaw<Array<{ table_name: string }>>`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name IN (
          'Hotel',
          'Reservation',
          'PaymentTransaction',
          'PaymentReconciliationLog',
          'ReservationOperationLog',
          '_prisma_migrations'
        )
      ORDER BY table_name
    `;

    expect(rows.map((row) => row.table_name).sort()).toEqual([
      "Hotel",
      "PaymentReconciliationLog",
      "PaymentTransaction",
      "Reservation",
      "ReservationOperationLog",
      "_prisma_migrations",
    ]);
  });

  it("does not keep card data columns on Reservation", async () => {
    const cardDataColumns = [
      "paymentObservation1",
      "paymentObservation2",
      "paymentObservation3",
      "paymentCardBrand",
    ];
    const rows = await prisma.$queryRaw<Array<{ column_name: string }>>`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'Reservation'
    `;
    const columnNames = rows.map((row) => row.column_name);

    // Garante que a consulta olhou a tabela certa antes de afirmar a ausência.
    expect(columnNames).toContain("paymentMethod");
    for (const column of cardDataColumns) {
      expect(columnNames).not.toContain(column);
    }
  });

  it("adds hotel commission, refund and payout columns to existing tables", async () => {
    const rows = await prisma.$queryRaw<
      Array<{
        table_name: string;
        column_name: string;
        is_nullable: string;
        column_default: string | null;
      }>
    >`
      SELECT table_name, column_name, is_nullable, column_default
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND (
          (table_name = 'HotelPaymentSettings' AND column_name = 'platformFeeBasisPoints')
          OR (
            table_name = 'PaymentTransaction'
            AND column_name IN (
              'platformFeeBasisPoints',
              'providerFeeCents',
              'refundedAmountCents',
              'refundSettledAmountCents',
              'payoutId'
            )
          )
        )
      ORDER BY table_name, column_name
    `;

    expect(rows).toEqual([
      {
        table_name: "HotelPaymentSettings",
        column_name: "platformFeeBasisPoints",
        is_nullable: "NO",
        column_default: "1000",
      },
      {
        table_name: "PaymentTransaction",
        column_name: "payoutId",
        is_nullable: "YES",
        column_default: null,
      },
      // O DEFAULT 1000 fica até o P2c, para o código antigo seguir criando transações.
      {
        table_name: "PaymentTransaction",
        column_name: "platformFeeBasisPoints",
        is_nullable: "NO",
        column_default: "1000",
      },
      {
        table_name: "PaymentTransaction",
        column_name: "providerFeeCents",
        is_nullable: "YES",
        column_default: null,
      },
      {
        table_name: "PaymentTransaction",
        column_name: "refundSettledAmountCents",
        is_nullable: "NO",
        column_default: "0",
      },
      {
        table_name: "PaymentTransaction",
        column_name: "refundedAmountCents",
        is_nullable: "NO",
        column_default: "0",
      },
    ]);
  });

  it("adds refund payment statuses and the payout status enum", async () => {
    const rows = await prisma.$queryRaw<Array<{ type_name: string; label: string }>>`
      SELECT t.typname AS type_name, e.enumlabel AS label
      FROM pg_type t
      JOIN pg_enum e ON e.enumtypid = t.oid
      WHERE t.typname IN ('PaymentStatus', 'HotelPayoutStatus')
      ORDER BY t.typname, e.enumsortorder
    `;
    const labelsByType = (typeName: string) =>
      rows.filter((row) => row.type_name === typeName).map((row) => row.label);

    expect(labelsByType("PaymentStatus")).toEqual([
      "pending",
      "awaiting_payment",
      "paid",
      "payment_failed",
      "cancelled",
      "refunded",
      "partially_refunded",
    ]);
    expect(labelsByType("HotelPayoutStatus")).toEqual(["pending", "paid", "cancelled"]);
  });

  it("creates the payout tables", async () => {
    const rows = await prisma.$queryRaw<Array<{ table_name: string; column_name: string }>>`
      SELECT table_name, column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name IN ('HotelPayout', 'HotelPayoutAdjustment')
      ORDER BY table_name, column_name
    `;
    const columnsOf = (tableName: string) =>
      rows.filter((row) => row.table_name === tableName).map((row) => row.column_name);

    expect(columnsOf("HotelPayout")).toEqual(
      [
        "createdAt",
        "grossAmountCents",
        "hotelId",
        "id",
        "paidAt",
        "paidById",
        "payoutAmountCents",
        "periodEnd",
        "periodStart",
        "platformFeeCents",
        "providerFeeCents",
        "reference",
        "refundAdjustmentCents",
        "status",
        "updatedAt",
      ].sort()
    );
    expect(columnsOf("HotelPayoutAdjustment")).toEqual(
      ["amountCents", "createdAt", "id", "paymentTransactionId", "payoutId", "reason"].sort()
    );
  });

  // Os CHECKs rodam antes das chaves estrangeiras: os INSERTs abaixo falham no CHECK e nada
  // é gravado. Os ids não existem de propósito.
  it.each([
    [
      "HotelPaymentSettings_platformFeeBasisPoints_check",
      `INSERT INTO "HotelPaymentSettings" ("id", "hotelId", "receiverLabel", "platformFeeBasisPoints", "updatedAt")
       VALUES ('check-test', 'hotel-inexistente', 'teste', 10001, now())`,
    ],
    [
      "PaymentTransaction_platformFeeBasisPoints_check",
      `INSERT INTO "PaymentTransaction" ("id", "reservationId", "hotelId", "provider", "status",
         "grossAmountCents", "platformFeeBasisPoints", "platformFeeCents", "hotelNetAmountCents", "updatedAt")
       VALUES ('check-test', 'reserva-inexistente', 'hotel-inexistente', 'manual', 'paid',
         1000, -1, 0, 1000, now())`,
    ],
    [
      "PaymentTransaction_refundedAmountCents_check",
      `INSERT INTO "PaymentTransaction" ("id", "reservationId", "hotelId", "provider", "status",
         "grossAmountCents", "platformFeeBasisPoints", "platformFeeCents", "hotelNetAmountCents",
         "refundedAmountCents", "updatedAt")
       VALUES ('check-test', 'reserva-inexistente', 'hotel-inexistente', 'manual', 'paid',
         1000, 1000, 100, 900, 1001, now())`,
    ],
    [
      "PaymentTransaction_refundSettledAmountCents_check",
      `INSERT INTO "PaymentTransaction" ("id", "reservationId", "hotelId", "provider", "status",
         "grossAmountCents", "platformFeeBasisPoints", "platformFeeCents", "hotelNetAmountCents",
         "refundedAmountCents", "refundSettledAmountCents", "updatedAt")
       VALUES ('check-test', 'reserva-inexistente', 'hotel-inexistente', 'manual', 'paid',
         1000, 1000, 100, 900, 100, 200, now())`,
    ],
    [
      "PaymentTransaction_providerFeeCents_check",
      `INSERT INTO "PaymentTransaction" ("id", "reservationId", "hotelId", "provider", "status",
         "grossAmountCents", "platformFeeBasisPoints", "platformFeeCents", "hotelNetAmountCents",
         "providerFeeCents", "updatedAt")
       VALUES ('check-test', 'reserva-inexistente', 'hotel-inexistente', 'manual', 'paid',
         1000, 1000, 100, 900, -1, now())`,
    ],
    [
      "HotelPayout_period_check",
      `INSERT INTO "HotelPayout" ("id", "hotelId", "periodStart", "periodEnd", "grossAmountCents",
         "platformFeeCents", "providerFeeCents", "refundAdjustmentCents", "payoutAmountCents", "updatedAt")
       VALUES ('check-test', 'hotel-inexistente', '2026-12-15', '2026-12-01', 0, 0, 0, 0, 0, now())`,
    ],
    [
      "HotelPayout_paidAt_check",
      `INSERT INTO "HotelPayout" ("id", "hotelId", "periodStart", "periodEnd", "grossAmountCents",
         "platformFeeCents", "providerFeeCents", "refundAdjustmentCents", "payoutAmountCents",
         "status", "updatedAt")
       VALUES ('check-test', 'hotel-inexistente', '2026-12-01', '2026-12-15', 0, 0, 0, 0, 0,
         'paid', now())`,
    ],
    [
      "HotelPayoutAdjustment_amountCents_check",
      `INSERT INTO "HotelPayoutAdjustment" ("id", "payoutId", "paymentTransactionId", "amountCents", "reason")
       VALUES ('check-test', 'extrato-inexistente', 'transacao-inexistente', 0, 'teste')`,
    ],
  ])("enforces %s", async (constraintName, sql) => {
    await expect(prisma.$executeRawUnsafe(sql)).rejects.toThrow(constraintName);
  });

  it("records the cancellation policy on Reservation", async () => {
    const rows = await prisma.$queryRaw<
      Array<{
        column_name: string;
        data_type: string;
        is_nullable: string;
        column_default: string | null;
      }>
    >`
      SELECT column_name, data_type, is_nullable, column_default
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'Reservation'
        AND column_name IN ('cancellationPolicyVersion', 'rateRefundableAtBooking')
      ORDER BY column_name
    `;

    // Nulas e sem padrão: as reservas antigas ficam "anteriores à política".
    expect(rows).toEqual([
      {
        column_name: "cancellationPolicyVersion",
        data_type: "text",
        is_nullable: "YES",
        column_default: null,
      },
      {
        column_name: "rateRefundableAtBooking",
        data_type: "boolean",
        is_nullable: "YES",
        column_default: null,
      },
    ]);
  });
});
