import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({
  prisma: {},
}));

import {
  calculatePaymentTransactionAmounts,
  calculateRetainedAmounts,
} from "@/lib/finance/payment-transactions";
import { DEFAULT_PLATFORM_FEE_BASIS_POINTS } from "@/lib/finance/platform-fee";

describe("calculatePaymentTransactionAmounts", () => {
  it.each([
    // [pontos-base, bruto, comissão esperada]
    [0, 100000, 0],
    [1000, 100000, 10000],
    [1000, 12345, 1234], // 1234,5 -> 1234 (para baixo)
    [1000, 9, 0], // 0,9 -> 0
    [1250, 100000, 12500],
    [1250, 999, 124], // 124,875 -> 124 (para baixo, mesmo acima de ,5)
    [1250, 7, 0], // 0,875 -> 0
    [10000, 100000, 100000],
    [10000, 12345, 12345],
  ])("com %i pontos-base sobre %i centavos cobra %i de comissão", (bps, gross, fee) => {
    expect(calculatePaymentTransactionAmounts(gross, bps)).toEqual({
      grossAmountCents: gross,
      platformFeeBasisPoints: bps,
      platformFeeCents: fee,
      hotelNetAmountCents: gross - fee,
    });
  });

  it("guarda a taxa usada na transação para os recálculos seguintes", () => {
    expect(calculatePaymentTransactionAmounts(80000, 1250).platformFeeBasisPoints).toBe(1250);
  });

  it("o padrão é 10% e fica em um único lugar nomeado", () => {
    expect(DEFAULT_PLATFORM_FEE_BASIS_POINTS).toBe(1000);
  });

  it.each([-1, 10001, 12.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "recusa taxa inválida %s",
    (bps) => {
      expect(() => calculatePaymentTransactionAmounts(100000, bps)).toThrow(
        "Taxa de comissão inválida"
      );
    }
  );

  it.each([-1, 10.5])("recusa bruto inválido %s", (gross) => {
    expect(() => calculatePaymentTransactionAmounts(gross, 1000)).toThrow(
      "Valor bruto da transação inválido."
    );
  });

  it("repasse ao hotel é sempre bruto menos comissão", () => {
    for (const bps of [0, 1, 999, 1000, 1250, 3333, 9999, 10000]) {
      for (const gross of [0, 1, 99, 100000, 123457, 2_000_000_000]) {
        const amounts = calculatePaymentTransactionAmounts(gross, bps);

        expect(amounts.hotelNetAmountCents).toBe(gross - amounts.platformFeeCents);
        expect(amounts.platformFeeCents).toBeGreaterThanOrEqual(0);
        expect(amounts.platformFeeCents).toBeLessThanOrEqual(gross);
      }
    }
  });
});

describe("calculateRetainedAmounts (reembolso proporcional)", () => {
  it("sem reembolso, o repasse é o mesmo de bruto menos comissão", () => {
    expect(calculateRetainedAmounts(100000, 0, 1000)).toEqual({
      retainedAmountCents: 100000,
      platformFeeCents: 10000,
      payoutAmountCents: 90000,
    });
  });

  it("reembolso total zera hotel e LPH", () => {
    expect(calculateRetainedAmounts(100000, 100000, 1000)).toEqual({
      retainedAmountCents: 0,
      platformFeeCents: 0,
      payoutAmountCents: 0,
    });
  });

  it("R$ 500 com R$ 200 reembolsados: retido R$ 300, hotel R$ 270, LPH R$ 30", () => {
    expect(calculateRetainedAmounts(50000, 20000, 1000)).toEqual({
      retainedAmountCents: 30000,
      platformFeeCents: 3000,
      payoutAmountCents: 27000,
    });
  });

  it("aplica a mesma regra de arredondamento sobre o valor retido", () => {
    // retido 999 a 12,5% = 124,875 -> 124
    expect(calculateRetainedAmounts(1999, 1000, 1250)).toEqual({
      retainedAmountCents: 999,
      platformFeeCents: 124,
      payoutAmountCents: 875,
    });
  });

  it.each([-1, 100001, 0.5])("recusa reembolso inválido %s", (refunded) => {
    expect(() => calculateRetainedAmounts(100000, refunded, 1000)).toThrow(
      "Valor reembolsado da transação inválido."
    );
  });
});
