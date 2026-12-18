import { describe, expect, it } from "vitest";
import {
  buildCancellationPolicyLines,
  calculateCancellationRefund,
  CANCELLATION_POLICIES,
  type CancellationPolicyRegistry,
  countDaysBeforeCheckIn,
  CURRENT_CANCELLATION_POLICY_VERSION,
  getCancellationPolicy,
  NON_REFUNDABLE_RATE_EMAIL_LINE,
} from "@/lib/cancellation-policy";
import { calculateRetainedAmounts } from "@/lib/finance/payment-transactions";

// Check-in como o projeto grava: data de calendário à meia-noite UTC.
const CHECK_IN = new Date("2026-12-20T00:00:00Z");

/** Meio-dia em Brasília (UTC-3) do dia informado. */
function noonInBrasilia(date: string) {
  return new Date(`${date}T15:00:00Z`);
}

function refund(
  cancelledAt: Date,
  overrides: Partial<Parameters<typeof calculateCancellationRefund>[0]> = {},
  policies?: CancellationPolicyRegistry
) {
  return calculateCancellationRefund(
    {
      paidAmountCents: 100000,
      checkIn: CHECK_IN,
      cancelledAt,
      policyVersion: CURRENT_CANCELLATION_POLICY_VERSION,
      rateRefundableAtBooking: true,
      ...overrides,
    },
    policies
  );
}

// Versão fictícia, só para os testes, com a regra de tarifa não reembolsável ativada.
const TEST_POLICIES: CancellationPolicyRegistry = {
  ...CANCELLATION_POLICIES,
  "teste-com-tarifa-nao-reembolsavel": {
    ...getCancellationPolicy(CURRENT_CANCELLATION_POLICY_VERSION),
    version: "teste-com-tarifa-nao-reembolsavel",
    honorsNonRefundableRates: true,
  },
};

describe("política lph-2026-12", () => {
  it("é a versão atual e não aplica a regra de tarifa não reembolsável", () => {
    expect(CURRENT_CANCELLATION_POLICY_VERSION).toBe("lph-2026-12");
    expect(getCancellationPolicy().honorsNonRefundableRates).toBe(false);
  });

  it.each([
    // [cancelamento, dias, faixa, pontos-base, devolução]
    ["2026-12-13", 7, "full", 10000, 100000],
    ["2026-12-14", 6, "full", 10000, 100000],
    ["2026-12-15", 5, "partial_75", 7500, 75000],
    ["2026-12-16", 4, "partial_75", 7500, 75000],
    ["2026-12-17", 3, "partial_50", 5000, 50000],
    ["2026-12-19", 1, "partial_50", 5000, 50000],
    ["2026-12-20", 0, "none", 0, 0],
    ["2026-12-21", -1, "none", 0, 0],
  ] as const)("cancelar em %s (%i dias): faixa %s", (date, days, band, bps, amount) => {
    expect(refund(noonInBrasilia(date))).toEqual({
      status: "calculated",
      policyVersion: "lph-2026-12",
      daysBeforeCheckIn: days,
      band,
      refundBasisPoints: bps,
      refundAmountCents: amount,
    });
  });

  describe("virada do dia no horário de Brasília", () => {
    it("14/12 às 23h30 de Brasília ainda são 6 dias (em UTC já seria dia 15)", () => {
      const cancelledAt = new Date("2026-12-15T02:30:00Z");

      expect(countDaysBeforeCheckIn(CHECK_IN, cancelledAt)).toBe(6);
      expect(refund(cancelledAt)).toMatchObject({ band: "full", refundBasisPoints: 10000 });
    });

    it("15/12 às 00h30 de Brasília já são 5 dias", () => {
      const cancelledAt = new Date("2026-12-15T03:30:00Z");

      expect(countDaysBeforeCheckIn(CHECK_IN, cancelledAt)).toBe(5);
      expect(refund(cancelledAt)).toMatchObject({ band: "partial_75", refundBasisPoints: 7500 });
    });

    it("19/12 às 23h30 de Brasília ainda devolve 50%; 20/12 às 00h30, nada", () => {
      expect(refund(new Date("2026-12-20T02:30:00Z"))).toMatchObject({ band: "partial_50" });
      expect(refund(new Date("2026-12-20T03:30:00Z"))).toMatchObject({ band: "none" });
    });
  });

  it("tarifa não reembolsável segue as faixas normais nesta versão", () => {
    expect(refund(noonInBrasilia("2026-12-14"), { rateRefundableAtBooking: false })).toMatchObject({
      band: "full",
      refundAmountCents: 100000,
    });
    expect(refund(noonInBrasilia("2026-12-17"), { rateRefundableAtBooking: false })).toMatchObject({
      band: "partial_50",
      refundAmountCents: 50000,
    });
  });

  it("arredonda a devolução para cima, a favor do hóspede", () => {
    // 75% de 99 centavos = 74,25 -> 75; 50% de 99 = 49,5 -> 50; 75% de 1 = 0,75 -> 1.
    expect(refund(noonInBrasilia("2026-12-15"), { paidAmountCents: 99 })).toMatchObject({
      refundAmountCents: 75,
    });
    expect(refund(noonInBrasilia("2026-12-17"), { paidAmountCents: 99 })).toMatchObject({
      refundAmountCents: 50,
    });
    expect(refund(noonInBrasilia("2026-12-15"), { paidAmountCents: 1 })).toMatchObject({
      refundAmountCents: 1,
    });
  });

  it("R$ 1.000 cancelada com 5 dias: hóspede R$ 750, hotel R$ 225 e LPH R$ 25", () => {
    const result = refund(noonInBrasilia("2026-12-15"));

    expect(result).toMatchObject({ refundAmountCents: 75000 });
    if (result.status !== "calculated") throw new Error("esperava resultado calculado");
    expect(calculateRetainedAmounts(100000, result.refundAmountCents, 1000)).toEqual({
      retainedAmountCents: 25000,
      platformFeeCents: 2500,
      payoutAmountCents: 22500,
    });
  });

  it("reserva antiga sem versão volta 'sem política registrada'", () => {
    expect(
      refund(noonInBrasilia("2026-12-14"), { policyVersion: null, rateRefundableAtBooking: null })
    ).toEqual({ status: "no_policy" });
  });

  it("recusa versão desconhecida e valor pago inválido", () => {
    expect(() => refund(noonInBrasilia("2026-12-14"), { policyVersion: "inexistente" })).toThrow(
      "Versão de política de cancelamento desconhecida"
    );
    expect(() => refund(noonInBrasilia("2026-12-14"), { paidAmountCents: -1 })).toThrow(
      "Valor pago inválido."
    );
    expect(() => refund(noonInBrasilia("2026-12-14"), { paidAmountCents: 10.5 })).toThrow(
      "Valor pago inválido."
    );
  });
});

describe("versão fictícia com a regra de tarifa não reembolsável ativada", () => {
  const version = "teste-com-tarifa-nao-reembolsavel";

  it.each(["2026-12-01", "2026-12-14", "2026-12-17", "2026-12-20"])(
    "tarifa não reembolsável devolve zero ao cancelar em %s",
    (date) => {
      expect(
        refund(
          noonInBrasilia(date),
          { policyVersion: version, rateRefundableAtBooking: false },
          TEST_POLICIES
        )
      ).toMatchObject({ band: "non_refundable_rate", refundBasisPoints: 0, refundAmountCents: 0 });
    }
  );

  it("tarifa reembolsável segue as faixas", () => {
    expect(
      refund(
        noonInBrasilia("2026-12-14"),
        { policyVersion: version, rateRefundableAtBooking: true },
        TEST_POLICIES
      )
    ).toMatchObject({ band: "full", refundAmountCents: 100000 });
  });

  it("mudar a marcação da tarifa depois da reserva não altera o resultado", () => {
    // O cálculo só recebe o que a reserva gravou; a tarifa atual não é entrada da função.
    const reservation = {
      paidAmountCents: 100000,
      checkIn: CHECK_IN,
      policyVersion: version,
      rateRefundableAtBooking: true,
    };
    const rate = { refundable: true };
    const before = calculateCancellationRefund(
      { ...reservation, cancelledAt: noonInBrasilia("2026-12-15") },
      TEST_POLICIES
    );

    rate.refundable = false;

    expect(rate.refundable).toBe(false);
    expect(
      calculateCancellationRefund(
        { ...reservation, cancelledAt: noonInBrasilia("2026-12-15") },
        TEST_POLICIES
      )
    ).toEqual(before);
    expect(before).toMatchObject({ band: "partial_75", refundAmountCents: 75000 });
  });
});

describe("texto da política nos e-mails", () => {
  it("mostra a tabela e a versão, mesmo com tarifa não reembolsável nesta versão", () => {
    for (const rateRefundable of [true, false]) {
      expect(buildCancellationPolicyLines("lph-2026-12", rateRefundable)).toEqual([
        "Política de cancelamento (versão lph-2026-12)",
        "Se você cancelar, a devolução do valor pago depende de quantos dias faltam para o check-in:",
        "- 6 dias ou mais antes do check-in: 100%",
        "- 4 ou 5 dias antes: 75%",
        "- 1 a 3 dias antes: 50%",
        "- No dia do check-in ou depois, ou se você não comparecer: Sem devolução",
        "Os dias são contados no horário de Brasília. Esta política vale para todos os hotéis da LPH.",
      ]);
    }
  });

  it("reserva sem versão não mostra política", () => {
    expect(buildCancellationPolicyLines(null, null)).toEqual([]);
  });

  it("com a regra ativada, tarifa não reembolsável mostra o aviso no lugar da tabela", () => {
    expect(
      buildCancellationPolicyLines("teste-com-tarifa-nao-reembolsavel", false, TEST_POLICIES)
    ).toEqual([
      "Política de cancelamento (versão teste-com-tarifa-nao-reembolsavel)",
      NON_REFUNDABLE_RATE_EMAIL_LINE,
    ]);
  });
});
