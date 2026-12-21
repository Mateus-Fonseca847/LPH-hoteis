import {
  assertValidPlatformFeeBasisPoints,
  BASIS_POINTS,
  getPaymentTransactionCreateTestFlag,
  getPaymentTransactionUpdateTestFlag,
  resolvePaymentTransactionFeeBasisPoints,
} from "@/lib/finance/platform-fee";
import { prisma } from "@/lib/prisma";

type InitialPaymentTransactionStatus =
  | "pending"
  | "awaiting_payment"
  | "paid"
  | "payment_failed"
  | "cancelled";

/**
 * Comissão e repasse de uma transação.
 * Arredondamento: comissão = floor(bruto × pontos-base / 10000), ou seja, arredondada para
 * baixo no centavo (a favor do hotel); repasse ao hotel = bruto - comissão. A taxa do
 * Mercado Pago não entra aqui: ela sai da parte da LPH.
 */
export function calculatePaymentTransactionAmounts(
  grossAmountCents: number,
  platformFeeBasisPoints: number
) {
  if (!Number.isInteger(grossAmountCents) || grossAmountCents < 0) {
    throw new Error("Valor bruto da transação inválido.");
  }

  assertValidPlatformFeeBasisPoints(platformFeeBasisPoints);

  const platformFeeCents = Math.floor((grossAmountCents * platformFeeBasisPoints) / BASIS_POINTS);

  return {
    grossAmountCents,
    platformFeeBasisPoints,
    platformFeeCents,
    hotelNetAmountCents: grossAmountCents - platformFeeCents,
  };
}

/**
 * Reembolso proporcional: a comissão incide sobre o valor retido (bruto - reembolsado), com a
 * mesma regra de arredondamento, e o hotel recebe o valor retido menos essa comissão.
 */
export function calculateRetainedAmounts(
  grossAmountCents: number,
  refundedAmountCents: number,
  platformFeeBasisPoints: number
) {
  if (
    !Number.isInteger(refundedAmountCents) ||
    refundedAmountCents < 0 ||
    refundedAmountCents > grossAmountCents
  ) {
    throw new Error("Valor reembolsado da transação inválido.");
  }

  const amounts = calculatePaymentTransactionAmounts(
    grossAmountCents - refundedAmountCents,
    platformFeeBasisPoints
  );

  return {
    retainedAmountCents: amounts.grossAmountCents,
    platformFeeCents: amounts.platformFeeCents,
    payoutAmountCents: amounts.hotelNetAmountCents,
  };
}

export async function upsertPaidPaymentTransactionForReservation(reservationId: string) {
  const reservation = await prisma.reservation.findUnique({
    where: {
      id: reservationId,
    },
    select: {
      id: true,
      hotelId: true,
      paymentProvider: true,
      providerPaymentId: true,
      paymentMethod: true,
      paymentStatus: true,
      totalPriceCents: true,
      currency: true,
      paidAt: true,
      paymentTransaction: {
        select: {
          platformFeeBasisPoints: true,
        },
      },
    },
  });

  if (!reservation || reservation.paymentStatus !== "paid") {
    return null;
  }

  const amounts = calculatePaymentTransactionAmounts(
    reservation.totalPriceCents,
    await resolvePaymentTransactionFeeBasisPoints(
      prisma,
      reservation.hotelId,
      reservation.paymentTransaction
    )
  );
  const paidAt = reservation.paidAt ?? new Date();

  return prisma.paymentTransaction.upsert({
    where: {
      reservationId: reservation.id,
    },
    create: {
      reservationId: reservation.id,
      hotelId: reservation.hotelId,
      provider: reservation.paymentProvider ?? "manual",
      providerPaymentId: reservation.providerPaymentId,
      paymentMethod: reservation.paymentMethod,
      status: "paid",
      ...amounts,
      currency: reservation.currency,
      paidAt,
      ...getPaymentTransactionCreateTestFlag(),
    },
    update: {
      hotelId: reservation.hotelId,
      provider: reservation.paymentProvider ?? "manual",
      providerPaymentId: reservation.providerPaymentId,
      paymentMethod: reservation.paymentMethod,
      status: "paid",
      ...amounts,
      currency: reservation.currency,
      paidAt,
      ...getPaymentTransactionUpdateTestFlag(),
    },
  });
}

export async function upsertInitialPaymentTransactionForReservation(
  reservationId: string,
  status: InitialPaymentTransactionStatus = "awaiting_payment",
  providerPaymentId?: string | null
) {
  const reservation = await prisma.reservation.findUnique({
    where: {
      id: reservationId,
    },
    select: {
      id: true,
      hotelId: true,
      paymentProvider: true,
      providerPaymentId: true,
      paymentMethod: true,
      totalPriceCents: true,
      currency: true,
      paymentTransaction: {
        select: {
          platformFeeBasisPoints: true,
        },
      },
    },
  });

  if (!reservation) {
    return null;
  }

  const amounts = calculatePaymentTransactionAmounts(
    reservation.totalPriceCents,
    await resolvePaymentTransactionFeeBasisPoints(
      prisma,
      reservation.hotelId,
      reservation.paymentTransaction
    )
  );
  const resolvedProviderPaymentId = providerPaymentId ?? reservation.providerPaymentId;

  return prisma.paymentTransaction.upsert({
    where: {
      reservationId: reservation.id,
    },
    create: {
      reservationId: reservation.id,
      hotelId: reservation.hotelId,
      provider: reservation.paymentProvider ?? "manual",
      providerPaymentId: resolvedProviderPaymentId,
      paymentMethod: reservation.paymentMethod,
      status,
      ...amounts,
      currency: reservation.currency,
      paidAt: null,
      ...getPaymentTransactionCreateTestFlag(),
    },
    update: {
      hotelId: reservation.hotelId,
      provider: reservation.paymentProvider ?? "manual",
      providerPaymentId: resolvedProviderPaymentId,
      paymentMethod: reservation.paymentMethod,
      status,
      ...amounts,
      currency: reservation.currency,
      paidAt: null,
      ...getPaymentTransactionUpdateTestFlag(),
    },
  });
}
