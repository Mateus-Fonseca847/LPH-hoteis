import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({
  prisma: {},
}));

import {
  buildHotelPayoutStatement,
  getSaoPauloBusinessDate,
  type PayoutCandidateTransaction,
} from "@/lib/finance/payouts";

const HOTEL_ID = "hotel-1";
// 16/12/2026 12h00 em Brasília (UTC-3).
const NOW = new Date("2026-12-16T15:00:00Z");

function checkInOn(date: string) {
  // Como o projeto grava o check-in: data de calendário à meia-noite UTC.
  return new Date(`${date}T00:00:00Z`);
}

function transaction(
  overrides: Partial<PayoutCandidateTransaction> = {}
): PayoutCandidateTransaction {
  return {
    id: "tx-1",
    hotelId: HOTEL_ID,
    status: "paid",
    isTestData: false,
    grossAmountCents: 100000,
    platformFeeBasisPoints: 1000,
    providerFeeCents: null,
    refundedAmountCents: 0,
    refundSettledAmountCents: 0,
    checkIn: checkInOn("2026-12-05"),
    payout: null,
    ...overrides,
  };
}

function build(transactions: PayoutCandidateTransaction[], overrides: { now?: Date } = {}) {
  return buildHotelPayoutStatement({
    hotelId: HOTEL_ID,
    periodStart: "2026-12-01",
    periodEnd: "2026-12-15",
    now: overrides.now ?? NOW,
    transactions,
  });
}

function itemIds(statement: ReturnType<typeof build>) {
  return statement.items.map((item) => item.transactionId);
}

describe("buildHotelPayoutStatement", () => {
  it("monta o exemplo do documento", () => {
    const statement = build([
      transaction({ id: "T1", providerFeeCents: 4990 }),
      transaction({
        id: "T2",
        status: "partially_refunded",
        grossAmountCents: 50000,
        refundedAmountCents: 20000,
        checkIn: checkInOn("2026-12-14"),
        providerFeeCents: 2495,
      }),
      transaction({ id: "T3", grossAmountCents: 80000, checkIn: checkInOn("2026-12-20") }),
      transaction({ id: "T4", isTestData: true }),
      transaction({
        id: "T0",
        status: "partially_refunded",
        refundedAmountCents: 30000,
        checkIn: checkInOn("2026-11-20"),
        payout: { id: "payout-nov", status: "paid" },
      }),
    ]);

    expect(itemIds(statement)).toEqual(["T1", "T2"]);
    expect(statement.items[1]).toMatchObject({
      retainedAmountCents: 30000,
      platformFeeCents: 3000,
      payoutAmountCents: 27000,
    });
    expect(statement.adjustments).toEqual([
      {
        transactionId: "T0",
        previousPayoutId: "payout-nov",
        amountCents: -27000,
        refundSettledAmountCents: 30000,
      },
    ]);
    expect(statement.totals).toEqual({
      grossAmountCents: 150000,
      platformFeeCents: 13000,
      providerFeeCents: 7485,
      refundAdjustmentCents: -47000,
      payoutAmountCents: 90000,
    });
  });

  describe("repasse é bruto menos comissão", () => {
    it.each([null, 0, 4990, 99999])("com providerFeeCents = %s", (providerFeeCents) => {
      const statement = build([transaction({ providerFeeCents })]);

      expect(statement.items[0].payoutAmountCents).toBe(90000);
      expect(statement.totals.payoutAmountCents).toBe(90000);
      expect(statement.totals.providerFeeCents).toBe(providerFeeCents ?? 0);
    });
  });

  describe("período e data de check-in", () => {
    it("inclui check-in no primeiro e no último dia do período", () => {
      const statement = build([
        transaction({ id: "inicio", checkIn: checkInOn("2026-12-01") }),
        transaction({ id: "fim", checkIn: checkInOn("2026-12-15") }),
        transaction({ id: "antes", checkIn: checkInOn("2026-11-30") }),
        transaction({ id: "depois", checkIn: checkInOn("2026-12-16") }),
      ]);

      expect(itemIds(statement)).toEqual(["inicio", "fim"]);
    });

    it("exclui check-in futuro mesmo dentro do período", () => {
      const statement = build([transaction({ checkIn: checkInOn("2026-12-15") })], {
        now: new Date("2026-12-10T15:00:00Z"),
      });

      expect(statement.items).toEqual([]);
    });

    it("às 23h30 de Brasília o check-in do dia seguinte ainda é futuro (em UTC já seria o dia)", () => {
      // 14/12 23h30 em Brasília = 15/12 02h30 UTC.
      const now = new Date("2026-12-15T02:30:00Z");
      const statement = build([transaction({ checkIn: checkInOn("2026-12-15") })], { now });

      expect(getSaoPauloBusinessDate(now)).toBe("2026-12-14");
      expect(statement.items).toEqual([]);
    });

    it("às 00h30 de Brasília o check-in do dia entra", () => {
      // 15/12 00h30 em Brasília = 15/12 03h30 UTC.
      const now = new Date("2026-12-15T03:30:00Z");
      const statement = build([transaction({ checkIn: checkInOn("2026-12-15") })], { now });

      expect(getSaoPauloBusinessDate(now)).toBe("2026-12-15");
      expect(itemIds(statement)).toEqual(["tx-1"]);
    });

    it("a data de check-in gravada à meia-noite UTC não volta um dia", () => {
      const statement = build([transaction({ checkIn: checkInOn("2026-12-01") })]);

      expect(statement.items[0].checkInDate).toBe("2026-12-01");
    });
  });

  describe("transações que ficam de fora", () => {
    it("exclui transações de teste", () => {
      expect(build([transaction({ isTestData: true })]).items).toEqual([]);
    });

    it("exclui transações já incluídas em extrato pendente ou pago", () => {
      const statement = build([
        transaction({ id: "pendente", payout: { id: "p1", status: "pending" } }),
        transaction({ id: "pago", payout: { id: "p2", status: "paid" } }),
        transaction({ id: "cancelado", payout: { id: "p3", status: "cancelled" } }),
      ]);

      expect(itemIds(statement)).toEqual(["cancelado"]);
    });

    it.each(["pending", "awaiting_payment", "payment_failed", "cancelled"] as const)(
      "exclui transação com status %s",
      (status) => {
        expect(build([transaction({ status })]).items).toEqual([]);
      }
    );

    it("exclui transações de outro hotel", () => {
      expect(build([transaction({ hotelId: "hotel-2" })]).items).toEqual([]);
    });
  });

  describe("remarcação", () => {
    it("antes de entrar em extrato, vale a nova data de check-in", () => {
      const original = transaction({ checkIn: checkInOn("2026-12-05") });
      const rescheduled = { ...original, checkIn: checkInOn("2026-12-20") };

      expect(itemIds(build([original]))).toEqual(["tx-1"]);
      expect(build([rescheduled]).items).toEqual([]);
    });

    it("depois de entrar em extrato pago, não muda de extrato", () => {
      const rescheduledIntoThisPeriod = transaction({
        checkIn: checkInOn("2026-12-05"),
        payout: { id: "payout-nov", status: "paid" },
      });

      expect(build([rescheduledIntoThisPeriod]).items).toEqual([]);
    });
  });

  describe("reembolso", () => {
    it("antes do extrato, desconta pelo valor retido", () => {
      const statement = build([
        transaction({
          status: "partially_refunded",
          grossAmountCents: 50000,
          refundedAmountCents: 20000,
        }),
      ]);

      expect(statement.items[0].payoutAmountCents).toBe(27000);
      expect(statement.totals).toMatchObject({
        grossAmountCents: 50000,
        platformFeeCents: 3000,
        refundAdjustmentCents: -20000,
        payoutAmountCents: 27000,
      });
    });

    it("reembolso total antes do extrato: hotel R$ 0 e LPH R$ 0", () => {
      const statement = build([transaction({ status: "refunded", refundedAmountCents: 100000 })]);

      expect(statement.items[0]).toMatchObject({ platformFeeCents: 0, payoutAmountCents: 0 });
      expect(statement.totals.payoutAmountCents).toBe(0);
    });

    it("depois de extrato pago, entra como ajuste negativo e o extrato pode fechar negativo", () => {
      const statement = build([
        transaction({
          status: "partially_refunded",
          refundedAmountCents: 30000,
          checkIn: checkInOn("2026-11-20"),
          payout: { id: "payout-nov", status: "paid" },
        }),
      ]);

      expect(statement.items).toEqual([]);
      expect(statement.adjustments).toEqual([
        {
          transactionId: "tx-1",
          previousPayoutId: "payout-nov",
          amountCents: -27000,
          refundSettledAmountCents: 30000,
        },
      ]);
      expect(statement.totals.payoutAmountCents).toBe(-27000);
    });

    it("reembolso de transação em extrato ainda pendente não gera ajuste", () => {
      const statement = build([
        transaction({
          refundedAmountCents: 30000,
          payout: { id: "payout-nov", status: "pending" },
        }),
      ]);

      expect(statement.adjustments).toEqual([]);
    });

    it("dois reembolsos parciais em meses diferentes geram dois ajustes sem cobrar duas vezes", () => {
      const paidInNovember = {
        status: "partially_refunded" as const,
        checkIn: checkInOn("2026-11-20"),
        payout: { id: "payout-nov", status: "paid" as const },
      };

      // Dezembro: R$ 300 reembolsados. Repasse pago 900 -> recalculado 630.
      const december = build([transaction({ ...paidInNovember, refundedAmountCents: 30000 })]);
      expect(december.adjustments[0]).toMatchObject({
        amountCents: -27000,
        refundSettledAmountCents: 30000,
      });

      // Janeiro: mais R$ 200 (total R$ 500). Já considerados R$ 300: 630 -> 450.
      const january = buildHotelPayoutStatement({
        hotelId: HOTEL_ID,
        periodStart: "2027-01-01",
        periodEnd: "2027-01-15",
        now: new Date("2027-01-16T15:00:00Z"),
        transactions: [
          transaction({
            ...paidInNovember,
            refundedAmountCents: 50000,
            refundSettledAmountCents: december.adjustments[0].refundSettledAmountCents,
          }),
        ],
      });
      expect(january.adjustments[0]).toMatchObject({
        amountCents: -18000,
        refundSettledAmountCents: 50000,
      });

      // Somados, os ajustes levam o hotel exatamente ao repasse do valor retido (R$ 450).
      expect(90000 + december.adjustments[0].amountCents + january.adjustments[0].amountCents).toBe(
        45000
      );

      // Sem reembolso novo, não há terceiro ajuste.
      const february = buildHotelPayoutStatement({
        hotelId: HOTEL_ID,
        periodStart: "2027-02-01",
        periodEnd: "2027-02-15",
        now: new Date("2027-02-16T15:00:00Z"),
        transactions: [
          transaction({
            ...paidInNovember,
            refundedAmountCents: 50000,
            refundSettledAmountCents: 50000,
          }),
        ],
      });
      expect(february.adjustments).toEqual([]);
    });
  });

  it("transação gravada com 12,5% continua calculada com 12,5% depois que o hotel muda para 10%", () => {
    // A taxa do hotel não é entrada do extrato: vale a taxa gravada em cada transação.
    const statement = build([
      transaction({ id: "antiga", platformFeeBasisPoints: 1250, grossAmountCents: 80000 }),
      transaction({ id: "nova", platformFeeBasisPoints: 1000, grossAmountCents: 80000 }),
    ]);

    expect(statement.items.map((item) => item.platformFeeCents)).toEqual([10000, 8000]);
    expect(statement.items.map((item) => item.payoutAmountCents)).toEqual([70000, 72000]);
  });

  it.each([
    ["2026-12-1", "2026-12-15"],
    ["2026-12-15", "2026-12-01"],
    ["2026-13-01", "2026-13-02"],
  ])("recusa período inválido %s a %s", (periodStart, periodEnd) => {
    expect(() =>
      buildHotelPayoutStatement({
        hotelId: HOTEL_ID,
        periodStart,
        periodEnd,
        now: NOW,
        transactions: [],
      })
    ).toThrow();
  });
});
