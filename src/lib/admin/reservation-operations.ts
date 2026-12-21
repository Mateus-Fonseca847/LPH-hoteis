import type { Prisma, ReservationStatus } from "@prisma/client";

import { AuthorizationError, requireHotelAdminAccess } from "@/lib/auth/authorization";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors/app-error";
import { calculatePaymentTransactionAmounts } from "@/lib/finance/payment-transactions";
import {
  getPaymentTransactionCreateTestFlag,
  getPaymentTransactionUpdateTestFlag,
  resolvePaymentTransactionFeeBasisPoints,
} from "@/lib/finance/platform-fee";
import { prisma } from "@/lib/prisma";
import {
  closeUnpaidReservation,
  confirmPaidReservation,
  releaseReservationAvailability,
} from "@/lib/reservation-confirmation";
import { sendGuestReservationEmail, sendHotelReservationEmail } from "@/lib/reservations";
import { calculateStayNights, getStayDates } from "@/lib/stay-query";

type ReservationOperationAction =
  | "reservation.cancelled"
  | "reservation.manually_confirmed"
  | "reservation.payment_status_updated"
  | "reservation.payment_failed"
  | "reservation.confirmation_email_resent"
  | "reservation.internal_note_added"
  | "reservation.rescheduled";

type ReservationOperationInput = {
  reservationId: string;
  userId: string;
  reason: string;
};

type RescheduleReservationInput = ReservationOperationInput & {
  checkIn: string;
  checkOut: string;
};

const NON_RESCHEDULABLE_STATUSES: ReservationStatus[] = ["expired", "cancelled", "payment_failed"];

function normalizeReason(reason: string) {
  const value = reason.trim();

  if (value.length < 5) {
    throw new ValidationError("Informe um motivo com pelo menos 5 caracteres.");
  }

  if (value.length > 1000) {
    throw new ValidationError("Motivo deve ter ate 1000 caracteres.");
  }

  return value;
}

function toUtcDate(date: string) {
  const [year, month, day] = date.split("-").map(Number);

  return new Date(Date.UTC(year, month - 1, day));
}

function toDateOnly(date: Date) {
  return date.toISOString().slice(0, 10);
}

function getTodayDateOnly() {
  return toDateOnly(new Date());
}

function parseReservationDate(value: string, label: string) {
  const trimmed = value.trim();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    throw new ValidationError(`${label} inválido.`);
  }

  try {
    calculateStayNights(trimmed, "9999-12-31");
  } catch {
    throw new ValidationError(`${label} inválido.`);
  }

  return trimmed;
}

async function getReservationForOperation(reservationId: string) {
  const reservation = await prisma.reservation.findUnique({
    where: {
      id: reservationId,
    },
    include: {
      hotel: true,
      room: true,
      paymentTransaction: {
        include: {
          payout: {
            select: {
              status: true,
            },
          },
        },
      },
    },
  });

  if (!reservation) {
    throw new NotFoundError("Reserva não encontrada.");
  }

  return reservation;
}

async function assertReservationAdminAccess(userId: string, hotelId: string) {
  try {
    await requireHotelAdminAccess(userId, hotelId);
  } catch (error) {
    if (error instanceof AuthorizationError) {
      throw new AuthorizationError("Usuário não autorizado para operar esta reserva.");
    }

    throw error;
  }
}

async function createOperationLog({
  reservation,
  userId,
  action,
  reason,
  nextStatus,
  nextPaymentStatus,
  metadata,
}: {
  reservation: Awaited<ReturnType<typeof getReservationForOperation>>;
  userId: string;
  action: ReservationOperationAction;
  reason: string;
  nextStatus?: string | null;
  nextPaymentStatus?: string | null;
  metadata?: Prisma.InputJsonObject;
}) {
  return prisma.reservationOperationLog.create({
    data: {
      reservationId: reservation.id,
      hotelId: reservation.hotelId,
      createdById: userId,
      action,
      reason,
      previousStatus: reservation.status,
      nextStatus: nextStatus ?? reservation.status,
      previousPaymentStatus: reservation.paymentStatus,
      nextPaymentStatus: nextPaymentStatus ?? reservation.paymentStatus,
      metadata,
    },
  });
}

function getReservationEmailInput(
  reservation: Awaited<ReturnType<typeof getReservationForOperation>>
) {
  return {
    hotelEmail: reservation.hotel.email,
    hotelName: reservation.hotel.name,
    roomName: reservation.room.name,
    guestName: reservation.guestName,
    guestEmail: reservation.guestEmail,
    guestPhone: reservation.guestPhone,
    guestDocument: reservation.guestDocument ?? undefined,
    checkIn: reservation.checkIn,
    checkOut: reservation.checkOut,
    adults: reservation.adults,
    children: reservation.children,
    nights: reservation.nights,
    nightlyPriceCents: reservation.nightlyPriceCents,
    totalPriceCents: reservation.totalPriceCents,
    reservationId: reservation.id,
  };
}

export async function cancelReservationManually(input: ReservationOperationInput) {
  const reason = normalizeReason(input.reason);
  const reservation = await getReservationForOperation(input.reservationId);
  await assertReservationAdminAccess(input.userId, reservation.hotelId);

  if (["cancelled", "expired"].includes(reservation.status)) {
    throw new ConflictError("Reserva já está cancelada ou expirada.");
  }

  if (reservation.paymentStatus === "paid" || reservation.paymentTransaction?.status === "paid") {
    await releaseReservationAvailability(reservation.id);
    await prisma.reservation.update({
      where: {
        id: reservation.id,
      },
      data: {
        status: "cancelled",
      },
    });
    await createOperationLog({
      reservation,
      userId: input.userId,
      action: "reservation.cancelled",
      reason,
      nextStatus: "cancelled",
      nextPaymentStatus: reservation.paymentStatus,
    });

    return { status: "cancelled" as const };
  }

  const changed = await closeUnpaidReservation({
    reservationId: reservation.id,
    status: "cancelled",
    providerPaymentId: reservation.providerPaymentId,
  });

  if (!changed) {
    throw new ConflictError("Reserva não pode ser cancelada neste estado.");
  }

  await createOperationLog({
    reservation,
    userId: input.userId,
    action: "reservation.cancelled",
    reason,
    nextStatus: "cancelled",
    nextPaymentStatus: "cancelled",
  });

  return { status: "cancelled" as const };
}

export async function confirmReservationManually(input: ReservationOperationInput) {
  const reason = normalizeReason(input.reason);
  const reservation = await getReservationForOperation(input.reservationId);
  await assertReservationAdminAccess(input.userId, reservation.hotelId);

  if (
    (reservation.paymentStatus === "paid" || reservation.paymentTransaction?.status === "paid") &&
    ["confirmed", "paid"].includes(reservation.status)
  ) {
    return { status: "confirmed" as const };
  }

  if (!["pending", "awaiting_payment", "confirmed"].includes(reservation.status)) {
    throw new ConflictError("Reserva não pode ser confirmada manualmente neste estado.");
  }

  const confirmation = await confirmPaidReservation({
    reservationId: reservation.id,
    providerPaymentId: reservation.providerPaymentId ?? `manual-${reservation.id}`,
    paymentMethod: reservation.paymentMethod ?? "manual",
  });

  if (!confirmation?.confirmed) {
    throw new ConflictError("Reserva não pode ser confirmada manualmente.");
  }

  await createOperationLog({
    reservation,
    userId: input.userId,
    action: "reservation.manually_confirmed",
    reason,
    nextStatus: "confirmed",
    nextPaymentStatus: "paid",
  });

  return { status: "confirmed" as const };
}

export async function updatePendingReservationPaymentStatusManually(
  input: ReservationOperationInput & {
    nextPaymentStatus: "pending" | "awaiting_payment" | "paid" | "payment_failed" | "cancelled";
  }
) {
  const reason = normalizeReason(input.reason);
  const reservation = await getReservationForOperation(input.reservationId);
  await assertReservationAdminAccess(input.userId, reservation.hotelId);

  if (
    input.nextPaymentStatus === "paid" &&
    (reservation.paymentStatus === "paid" || reservation.paymentTransaction?.status === "paid") &&
    ["confirmed", "paid"].includes(reservation.status)
  ) {
    return { status: "confirmed" as const };
  }

  if (!["pending", "awaiting_payment"].includes(reservation.paymentStatus)) {
    throw new ConflictError(
      "Somente reservas com pagamento pendente podem ser alteradas manualmente."
    );
  }

  if (input.nextPaymentStatus === "paid") {
    if (!["pending", "awaiting_payment", "confirmed"].includes(reservation.status)) {
      throw new ConflictError("Reserva não pode receber pagamento confirmado neste estado.");
    }

    const confirmation = await confirmPaidReservation({
      reservationId: reservation.id,
      providerPaymentId: reservation.providerPaymentId ?? `manual-${reservation.id}`,
      paymentMethod: reservation.paymentMethod ?? "manual",
    });

    if (!confirmation?.confirmed) {
      throw new ConflictError("Reserva não pode receber pagamento confirmado neste estado.");
    }

    await createOperationLog({
      reservation,
      userId: input.userId,
      action: "reservation.payment_status_updated",
      reason,
      nextStatus: "confirmed",
      nextPaymentStatus: "paid",
      metadata: {
        manual: true,
        targetPaymentStatus: "paid",
      },
    });

    return { status: "confirmed" as const };
  }

  if (input.nextPaymentStatus === "payment_failed") {
    return markReservationPaymentFailed(input);
  }

  if (input.nextPaymentStatus === "cancelled") {
    return cancelReservationManually(input);
  }

  if (reservation.paymentStatus === input.nextPaymentStatus) {
    throw new ConflictError("A reserva já está com este status de pagamento.");
  }

  if (!["pending", "awaiting_payment"].includes(reservation.status)) {
    throw new ConflictError("Reserva não pode receber este status de pagamento neste estado.");
  }

  await prisma.$transaction(async (transaction) => {
    const reservationUpdate = await transaction.reservation.updateMany({
      where: {
        id: reservation.id,
        status: {
          in: ["pending", "awaiting_payment"],
        },
        paymentStatus: {
          in: ["pending", "awaiting_payment"],
        },
      },
      data: {
        status: input.nextPaymentStatus,
        paymentStatus: input.nextPaymentStatus,
        paidAt: null,
      },
    });

    if (reservationUpdate.count !== 1) {
      throw new ConflictError("Reserva não pode receber este status de pagamento neste estado.");
    }

    const amounts = calculatePaymentTransactionAmounts(
      reservation.totalPriceCents,
      await resolvePaymentTransactionFeeBasisPoints(
        transaction,
        reservation.hotelId,
        reservation.paymentTransaction
      )
    );
    await transaction.paymentTransaction.upsert({
      where: {
        reservationId: reservation.id,
      },
      create: {
        reservationId: reservation.id,
        hotelId: reservation.hotelId,
        provider: reservation.paymentProvider ?? "manual",
        providerPaymentId: reservation.providerPaymentId,
        paymentMethod: reservation.paymentMethod,
        status: input.nextPaymentStatus,
        ...amounts,
        currency: reservation.currency,
        paidAt: null,
        ...getPaymentTransactionCreateTestFlag(),
      },
      update: {
        providerPaymentId: reservation.providerPaymentId,
        paymentMethod: reservation.paymentMethod,
        status: input.nextPaymentStatus,
        paidAt: null,
        ...getPaymentTransactionUpdateTestFlag(),
      },
    });

    await transaction.reservationOperationLog.create({
      data: {
        reservationId: reservation.id,
        hotelId: reservation.hotelId,
        createdById: input.userId,
        action: "reservation.payment_status_updated",
        reason,
        previousStatus: reservation.status,
        nextStatus: input.nextPaymentStatus,
        previousPaymentStatus: reservation.paymentStatus,
        nextPaymentStatus: input.nextPaymentStatus,
        metadata: {
          manual: true,
          targetPaymentStatus: input.nextPaymentStatus,
        },
      },
    });
  });

  return { status: input.nextPaymentStatus as "pending" | "awaiting_payment" };
}

export async function markReservationPaymentFailed(input: ReservationOperationInput) {
  const reason = normalizeReason(input.reason);
  const reservation = await getReservationForOperation(input.reservationId);
  await assertReservationAdminAccess(input.userId, reservation.hotelId);

  if (reservation.paymentStatus === "paid" || reservation.paymentTransaction?.status === "paid") {
    throw new ConflictError("Pagamento aprovado não pode ser marcado como falho.");
  }

  const changed = await closeUnpaidReservation({
    reservationId: reservation.id,
    status: "payment_failed",
    providerPaymentId: reservation.providerPaymentId,
  });

  if (!changed) {
    throw new ConflictError("Reserva não pode receber falha de pagamento neste estado.");
  }

  await createOperationLog({
    reservation,
    userId: input.userId,
    action: "reservation.payment_failed",
    reason,
    nextStatus: "payment_failed",
    nextPaymentStatus: "payment_failed",
  });

  return { status: "payment_failed" as const };
}

export async function resendReservationConfirmationEmail(input: ReservationOperationInput) {
  const reason = normalizeReason(input.reason);
  const reservation = await getReservationForOperation(input.reservationId);
  await assertReservationAdminAccess(input.userId, reservation.hotelId);

  if (reservation.status !== "confirmed" && reservation.paymentStatus !== "paid") {
    throw new ConflictError("E-mail de confirmação só pode ser reenviado para reserva confirmada.");
  }

  const emailInput = getReservationEmailInput(reservation);
  await sendHotelReservationEmail(emailInput);
  await sendGuestReservationEmail(emailInput);
  await createOperationLog({
    reservation,
    userId: input.userId,
    action: "reservation.confirmation_email_resent",
    reason,
    metadata: {
      guestEmail: reservation.guestEmail,
      hotelEmail: reservation.hotel.email,
    },
  });

  return { status: "sent" as const };
}

export async function addReservationInternalNote(input: ReservationOperationInput) {
  const reason = normalizeReason(input.reason);
  const reservation = await getReservationForOperation(input.reservationId);
  await assertReservationAdminAccess(input.userId, reservation.hotelId);
  await createOperationLog({
    reservation,
    userId: input.userId,
    action: "reservation.internal_note_added",
    reason,
  });

  return { status: "noted" as const };
}

export async function rescheduleReservationManually(input: RescheduleReservationInput) {
  const reason = normalizeReason(input.reason);
  const checkIn = parseReservationDate(input.checkIn, "Check-in");
  const checkOut = parseReservationDate(input.checkOut, "Check-out");
  const nights = calculateStayNights(checkIn, checkOut);

  if (checkIn < getTodayDateOnly()) {
    throw new ValidationError("Check-in não pode estar no passado.");
  }

  const reservation = await getReservationForOperation(input.reservationId);
  await assertReservationAdminAccess(input.userId, reservation.hotelId);

  if (NON_RESCHEDULABLE_STATUSES.includes(reservation.status)) {
    throw new ConflictError("Reserva não pode ser remarcada neste estado.");
  }

  const previousCheckIn = toDateOnly(reservation.checkIn);
  const previousCheckOut = toDateOnly(reservation.checkOut);

  if (previousCheckIn === checkIn && previousCheckOut === checkOut) {
    throw new ValidationError("Informe um novo período para remarcação.");
  }

  const nextTotalPriceCents = reservation.nightlyPriceCents * nights;
  // A transação que já entrou em um extrato (pendente ou pago) não muda de valor: o extrato
  // ficaria errado. Remarcar só a data é permitido e a transação continua no mesmo extrato.
  const payoutStatus = reservation.paymentTransaction?.payout?.status;
  const isInPayout = payoutStatus === "pending" || payoutStatus === "paid";

  if (isInPayout && nextTotalPriceCents !== reservation.paymentTransaction?.grossAmountCents) {
    throw new ConflictError(
      "A transação desta reserva já entrou em um extrato de repasse; a remarcação não pode mudar o valor."
    );
  }

  const amounts = calculatePaymentTransactionAmounts(
    nextTotalPriceCents,
    await resolvePaymentTransactionFeeBasisPoints(
      prisma,
      reservation.hotelId,
      reservation.paymentTransaction
    )
  );

  await prisma.$transaction(async (transaction) => {
    const currentReservation = await transaction.reservation.findUnique({
      where: {
        id: reservation.id,
      },
      select: {
        id: true,
        roomId: true,
        status: true,
        paymentStatus: true,
        checkIn: true,
        checkOut: true,
        availabilityHeld: true,
      },
    });

    if (!currentReservation) {
      throw new NotFoundError("Reserva não encontrada.");
    }

    if (NON_RESCHEDULABLE_STATUSES.includes(currentReservation.status)) {
      throw new ConflictError("Reserva não pode ser remarcada neste estado.");
    }

    const oldDates = currentReservation.availabilityHeld
      ? getStayDates(currentReservation.checkIn, currentReservation.checkOut)
      : [];
    const newDates = getStayDates(checkIn, checkOut);
    const oldDateSet = new Set(oldDates);
    const newDateSet = new Set(newDates);
    const datesToRelease = oldDates.filter((date) => !newDateSet.has(date)).map(toUtcDate);
    const datesToHold = newDates.filter((date) => !oldDateSet.has(date)).map(toUtcDate);

    if (datesToHold.length > 0) {
      const availabilityUpdate = await transaction.roomAvailability.updateMany({
        where: {
          roomId: currentReservation.roomId,
          date: {
            in: datesToHold,
          },
          closed: false,
          availableUnits: {
            gt: 0,
          },
        },
        data: {
          availableUnits: {
            decrement: 1,
          },
        },
      });

      if (availabilityUpdate.count !== datesToHold.length) {
        throw new ConflictError("Novo período não possui disponibilidade suficiente.");
      }
    }

    if (datesToRelease.length > 0) {
      const availabilityRelease = await transaction.roomAvailability.updateMany({
        where: {
          roomId: currentReservation.roomId,
          date: {
            in: datesToRelease,
          },
        },
        data: {
          availableUnits: {
            increment: 1,
          },
        },
      });

      if (availabilityRelease.count !== datesToRelease.length) {
        throw new ConflictError("Disponibilidade antiga inconsistente para remarcação.");
      }
    }

    const reservationUpdate = await transaction.reservation.updateMany({
      where: {
        id: currentReservation.id,
        status: {
          notIn: [...NON_RESCHEDULABLE_STATUSES],
        },
      },
      data: {
        checkIn: toUtcDate(checkIn),
        checkOut: toUtcDate(checkOut),
        nights,
        totalPriceCents: nextTotalPriceCents,
        availabilityHeld: true,
      },
    });

    if (reservationUpdate.count !== 1) {
      throw new ConflictError("Reserva não pode ser remarcada neste estado.");
    }

    if (!isInPayout) {
      await transaction.paymentTransaction.updateMany({
        where: {
          reservationId: reservation.id,
        },
        data: {
          ...amounts,
          ...getPaymentTransactionUpdateTestFlag(),
        },
      });
    }

    await transaction.reservationOperationLog.create({
      data: {
        reservationId: reservation.id,
        hotelId: reservation.hotelId,
        createdById: input.userId,
        action: "reservation.rescheduled",
        reason,
        previousStatus: reservation.status,
        nextStatus: reservation.status,
        previousPaymentStatus: reservation.paymentStatus,
        nextPaymentStatus: reservation.paymentStatus,
        metadata: {
          previousCheckIn,
          previousCheckOut,
          nextCheckIn: checkIn,
          nextCheckOut: checkOut,
          previousNights: reservation.nights,
          nextNights: nights,
          releasedDates: datesToRelease.map(toDateOnly),
          heldDates: datesToHold.map(toDateOnly),
        },
      },
    });
  });

  return { status: "rescheduled" as const };
}
