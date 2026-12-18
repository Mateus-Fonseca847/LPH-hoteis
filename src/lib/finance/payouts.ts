import type { HotelPayoutStatus, PaymentStatus } from "@prisma/client";
import { calculateRetainedAmounts } from "@/lib/finance/payment-transactions";

const BUSINESS_TIME_ZONE = "America/Sao_Paulo";
const PAYOUT_ELIGIBLE_STATUSES: readonly PaymentStatus[] = [
  "paid",
  "partially_refunded",
  "refunded",
];
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export type PayoutCandidateTransaction = {
  id: string;
  hotelId: string;
  status: PaymentStatus;
  isTestData: boolean;
  grossAmountCents: number;
  platformFeeBasisPoints: number;
  providerFeeCents: number | null;
  refundedAmountCents: number;
  refundSettledAmountCents: number;
  /** Check-in da reserva: data de calendário gravada à meia-noite UTC. */
  checkIn: Date;
  payout: { id: string; status: HotelPayoutStatus } | null;
};

export type HotelPayoutStatementInput = {
  hotelId: string;
  /** Primeiro dia do período (data de check-in), "AAAA-MM-DD". */
  periodStart: string;
  /** Último dia do período (data de check-in), "AAAA-MM-DD", inclusive. */
  periodEnd: string;
  /** Momento da montagem; define o "hoje" em America/Sao_Paulo. */
  now: Date;
  transactions: PayoutCandidateTransaction[];
};

export type HotelPayoutStatementItem = {
  transactionId: string;
  checkInDate: string;
  grossAmountCents: number;
  refundedAmountCents: number;
  retainedAmountCents: number;
  platformFeeCents: number;
  providerFeeCents: number | null;
  payoutAmountCents: number;
};

export type HotelPayoutStatementAdjustment = {
  transactionId: string;
  previousPayoutId: string;
  /** Negativo: quanto o hotel devolve pelo reembolso feito depois do repasse. */
  amountCents: number;
  /** Novo valor de refundSettledAmountCents quando o extrato for gravado. */
  refundSettledAmountCents: number;
};

export type HotelPayoutStatement = {
  hotelId: string;
  periodStart: string;
  periodEnd: string;
  items: HotelPayoutStatementItem[];
  adjustments: HotelPayoutStatementAdjustment[];
  totals: {
    grossAmountCents: number;
    platformFeeCents: number;
    /** Informativo: taxa do Mercado Pago, paga pela LPH. Não entra no repasse. */
    providerFeeCents: number;
    /** Reembolsos das transações do período e ajustes de extratos já pagos (≤ 0). */
    refundAdjustmentCents: number;
    /** grossAmountCents - platformFeeCents + refundAdjustmentCents; pode ser negativo. */
    payoutAmountCents: number;
  };
};

/** Data de negócio ("AAAA-MM-DD") de um instante no fuso America/Sao_Paulo. */
export function getSaoPauloBusinessDate(instant: Date) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: BUSINESS_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

/**
 * O check-in é gravado como data de calendário à meia-noite UTC (a data escolhida pelo
 * hóspede, já no horário de Brasília). Converter para o fuso de São Paulo voltaria um dia,
 * por isso a data de negócio é a parte de data gravada.
 */
function getCheckInBusinessDate(checkIn: Date) {
  return checkIn.toISOString().slice(0, 10);
}

function assertDateOnly(value: string, label: string) {
  if (!DATE_ONLY_PATTERN.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw new Error(`${label} do extrato inválido.`);
  }
}

function isAvailableForNewPayout(transaction: PayoutCandidateTransaction) {
  return !transaction.payout || transaction.payout.status === "cancelled";
}

/**
 * Monta, sem gravar nada, o extrato de repasse de um hotel para um período.
 * Entram as transações pagas (inclusive as reembolsadas depois de pagas), que não são dado de
 * teste, que não estão em outro extrato (pendente ou pago) e cuja data de check-in está no
 * período e já chegou no horário de Brasília. Reembolsos feitos depois de um extrato pago
 * entram como ajuste negativo.
 */
export function buildHotelPayoutStatement(input: HotelPayoutStatementInput): HotelPayoutStatement {
  assertDateOnly(input.periodStart, "Início");
  assertDateOnly(input.periodEnd, "Fim");

  if (input.periodEnd < input.periodStart) {
    throw new Error("Fim do extrato antes do início.");
  }

  const today = getSaoPauloBusinessDate(input.now);
  const hotelTransactions = input.transactions.filter(
    (transaction) => transaction.hotelId === input.hotelId && !transaction.isTestData
  );

  const items = hotelTransactions
    .filter((transaction) => {
      const checkInDate = getCheckInBusinessDate(transaction.checkIn);

      return (
        PAYOUT_ELIGIBLE_STATUSES.includes(transaction.status) &&
        isAvailableForNewPayout(transaction) &&
        checkInDate >= input.periodStart &&
        checkInDate <= input.periodEnd &&
        checkInDate <= today
      );
    })
    .map((transaction): HotelPayoutStatementItem => {
      const retained = calculateRetainedAmounts(
        transaction.grossAmountCents,
        transaction.refundedAmountCents,
        transaction.platformFeeBasisPoints
      );

      return {
        transactionId: transaction.id,
        checkInDate: getCheckInBusinessDate(transaction.checkIn),
        grossAmountCents: transaction.grossAmountCents,
        refundedAmountCents: transaction.refundedAmountCents,
        retainedAmountCents: retained.retainedAmountCents,
        platformFeeCents: retained.platformFeeCents,
        providerFeeCents: transaction.providerFeeCents,
        payoutAmountCents: retained.payoutAmountCents,
      };
    });

  const adjustments = hotelTransactions.flatMap((transaction): HotelPayoutStatementAdjustment[] => {
    if (
      transaction.payout?.status !== "paid" ||
      transaction.refundedAmountCents <= transaction.refundSettledAmountCents
    ) {
      return [];
    }

    const alreadyPaid = calculateRetainedAmounts(
      transaction.grossAmountCents,
      transaction.refundSettledAmountCents,
      transaction.platformFeeBasisPoints
    ).payoutAmountCents;
    const recalculated = calculateRetainedAmounts(
      transaction.grossAmountCents,
      transaction.refundedAmountCents,
      transaction.platformFeeBasisPoints
    ).payoutAmountCents;
    const amountCents = recalculated - alreadyPaid;

    // Um reembolso de centavos pode não mudar o repasse pelo arredondamento; sem ajuste, o
    // valor continua pendente e entra no próximo cálculo.
    if (amountCents === 0) {
      return [];
    }

    return [
      {
        transactionId: transaction.id,
        previousPayoutId: transaction.payout.id,
        amountCents,
        refundSettledAmountCents: transaction.refundedAmountCents,
      },
    ];
  });

  const grossAmountCents = sum(items.map((item) => item.grossAmountCents));
  const platformFeeCents = sum(items.map((item) => item.platformFeeCents));
  const refundAdjustmentCents =
    -sum(items.map((item) => item.refundedAmountCents)) +
    sum(adjustments.map((adjustment) => adjustment.amountCents));

  return {
    hotelId: input.hotelId,
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    items,
    adjustments,
    totals: {
      grossAmountCents,
      platformFeeCents,
      providerFeeCents: sum(items.map((item) => item.providerFeeCents ?? 0)),
      refundAdjustmentCents,
      payoutAmountCents: grossAmountCents - platformFeeCents + refundAdjustmentCents,
    },
  };
}

function sum(values: number[]) {
  return values.reduce((total, value) => total + value, 0);
}
