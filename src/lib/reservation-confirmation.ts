import { ConflictError, ValidationError } from "@/lib/errors/app-error";
import { calculatePaymentTransactionAmounts } from "@/lib/finance/payment-transactions";
import {
  getPaymentTransactionCreateTestFlag,
  getPaymentTransactionUpdateTestFlag,
  resolvePaymentTransactionFeeBasisPoints,
} from "@/lib/finance/platform-fee";
import { prisma } from "@/lib/prisma";
import { isAwaitingPaymentExpired } from "@/lib/reservation-expiration";
import { getStayDates } from "@/lib/stay-query";

type ConfirmPaidReservationInput = {
  reservationId: string;
  providerPaymentId?: string | null;
  paymentMethod?: string | null;
  stripeCheckoutSessionId?: string | null;
  stripePaymentIntentId?: string | null;
};

type ConfirmPaidReservationResult = {
  reservationId: string;
  confirmed: boolean;
};

type CloseUnpaidReservationInput = {
  reservationId: string;
  status: "payment_failed" | "cancelled";
  providerPaymentId?: string | null;
  stripeCheckoutSessionId?: string | null;
  stripePaymentIntentId?: string | null;
};

function toUtcDate(date: string) {
  const [year, month, day] = date.split("-").map(Number);

  return new Date(Date.UTC(year, month - 1, day));
}

export async function releaseReservationAvailability(reservationId: string) {
  // Liberação manual da retenção usa a flag availabilityHeld como trava idempotente.
  // A reserva só perde o hold se o incremento de disponibilidade ocorrer na mesma transação.
  return prisma.$transaction(async (transaction) => {
    const reservation = await transaction.reservation.findUnique({
      where: {
        id: reservationId,
      },
      select: {
        id: true,
        roomId: true,
        checkIn: true,
        checkOut: true,
        availabilityHeld: true,
      },
    });

    if (!reservation?.availabilityHeld) {
      return false;
    }

    const availabilityDates = getStayDates(reservation.checkIn, reservation.checkOut).map(
      toUtcDate
    );

    const reservationUpdate = await transaction.reservation.updateMany({
      where: {
        id: reservation.id,
        availabilityHeld: true,
      },
      data: {
        availabilityHeld: false,
      },
    });

    if (reservationUpdate.count === 0) {
      return false;
    }

    const availabilityUpdate = await transaction.roomAvailability.updateMany({
      where: {
        roomId: reservation.roomId,
        date: {
          in: availabilityDates,
        },
      },
      data: {
        availableUnits: {
          increment: 1,
        },
      },
    });

    if (availabilityUpdate.count !== availabilityDates.length) {
      throw new ConflictError("Disponibilidade inconsistente para liberar a reserva.");
    }

    return true;
  });
}

export async function closeUnpaidReservation({
  reservationId,
  status,
  providerPaymentId,
  stripeCheckoutSessionId,
  stripePaymentIntentId,
}: CloseUnpaidReservationInput) {
  // Falha/cancelamento de pagamento atualiza reserva, transação financeira e disponibilidade juntos.
  // O rollback do Prisma evita status final sem devolução da diária ou devolução sem mudança de status.
  return prisma.$transaction(async (transaction) => {
    const reservation = await transaction.reservation.findUnique({
      where: {
        id: reservationId,
      },
      select: {
        id: true,
        hotelId: true,
        roomId: true,
        checkIn: true,
        checkOut: true,
        status: true,
        availabilityHeld: true,
        paymentStatus: true,
        paymentProvider: true,
        paymentMethod: true,
        totalPriceCents: true,
        currency: true,
        paymentTransaction: {
          select: {
            status: true,
            platformFeeBasisPoints: true,
          },
        },
      },
    });

    if (
      !reservation ||
      !["pending", "awaiting_payment"].includes(reservation.status) ||
      reservation.paymentStatus === "paid" ||
      reservation.paymentTransaction?.status === "paid"
    ) {
      return false;
    }

    if (reservation.availabilityHeld) {
      const reservationUpdate = await transaction.reservation.updateMany({
        where: {
          id: reservation.id,
          availabilityHeld: true,
          status: {
            in: ["pending", "awaiting_payment"],
          },
          paymentStatus: {
            not: "paid",
          },
        },
        data: {
          status,
          paymentStatus: status,
          providerPaymentId,
          stripeCheckoutSessionId,
          stripePaymentIntentId,
          availabilityHeld: false,
        },
      });

      if (reservationUpdate.count === 0) {
        return false;
      }

      const availabilityDates = getStayDates(reservation.checkIn, reservation.checkOut).map(
        toUtcDate
      );

      const availabilityUpdate = await transaction.roomAvailability.updateMany({
        where: {
          roomId: reservation.roomId,
          date: {
            in: availabilityDates,
          },
        },
        data: {
          availableUnits: {
            increment: 1,
          },
        },
      });

      if (availabilityUpdate.count !== availabilityDates.length) {
        throw new ConflictError("Disponibilidade inconsistente para encerrar a reserva.");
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
          providerPaymentId,
          paymentMethod: reservation.paymentMethod,
          status,
          ...amounts,
          currency: reservation.currency,
          paidAt: null,
          ...getPaymentTransactionCreateTestFlag(),
        },
        update: {
          providerPaymentId,
          status,
          paidAt: null,
          ...getPaymentTransactionUpdateTestFlag(),
        },
      });

      return true;
    }

    const reservationUpdate = await transaction.reservation.updateMany({
      where: {
        id: reservation.id,
        status: {
          in: ["pending", "awaiting_payment", "confirmed"],
        },
        paymentStatus: {
          not: "paid",
        },
      },
      data: {
        status,
        paymentStatus: status,
        providerPaymentId,
        stripeCheckoutSessionId,
        stripePaymentIntentId,
      },
    });

    if (reservationUpdate.count > 0) {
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
          providerPaymentId,
          paymentMethod: reservation.paymentMethod,
          status,
          ...amounts,
          currency: reservation.currency,
          paidAt: null,
          ...getPaymentTransactionCreateTestFlag(),
        },
        update: {
          providerPaymentId,
          status,
          paidAt: null,
          ...getPaymentTransactionUpdateTestFlag(),
        },
      });
    }

    return reservationUpdate.count > 0;
  });
}

export async function confirmPaidReservation({
  reservationId,
  providerPaymentId,
  paymentMethod,
  stripeCheckoutSessionId,
  stripePaymentIntentId,
}: ConfirmPaidReservationInput): Promise<ConfirmPaidReservationResult | null> {
  // Confirmação paga é o ponto crítico: reserva, pagamento e eventual baixa de disponibilidade
  // são gravados em uma única transação para impedir confirmação sem pagamento aprovado.
  return prisma.$transaction(async (transaction) => {
    const reservation = await transaction.reservation.findUnique({
      where: {
        id: reservationId,
      },
      select: {
        id: true,
        hotelId: true,
        roomId: true,
        checkIn: true,
        checkOut: true,
        status: true,
        paymentStatus: true,
        expiresAt: true,
        expiredAt: true,
        availabilityHeld: true,
        paymentProvider: true,
        paymentMethod: true,
        totalPriceCents: true,
        currency: true,
        paymentTransaction: {
          select: {
            platformFeeBasisPoints: true,
          },
        },
        room: {
          select: {
            isActive: true,
            isAvailable: true,
            hotel: {
              select: {
                isPublished: true,
              },
            },
          },
        },
      },
    });

    if (!reservation) {
      return null;
    }

    if (reservation.paymentStatus === "paid") {
      return {
        reservationId: reservation.id,
        confirmed: false,
      };
    }

    if (isAwaitingPaymentExpired(reservation)) {
      return {
        reservationId: reservation.id,
        confirmed: false,
      };
    }

    if (!["pending", "awaiting_payment", "confirmed"].includes(reservation.status)) {
      throw new ValidationError("Reserva não pode ser confirmada.");
    }

    if (
      !reservation.room.isActive ||
      !reservation.room.isAvailable ||
      !reservation.room.hotel.isPublished
    ) {
      throw new ConflictError("Hospedagem indisponível para confirmar a reserva.");
    }

    const stayDates = getStayDates(reservation.checkIn, reservation.checkOut);
    const availabilityDates = stayDates.map(toUtcDate);
    const availabilityRows = await transaction.roomAvailability.count({
      where: {
        roomId: reservation.roomId,
        room: {
          is: {
            isActive: true,
            isAvailable: true,
            hotel: {
              isPublished: true,
            },
          },
        },
        date: {
          in: availabilityDates,
        },
        closed: false,
      },
    });

    if (availabilityRows !== stayDates.length) {
      throw new ConflictError("Quarto indisponível para confirmar a reserva.");
    }

    if (!reservation.availabilityHeld) {
      const availabilityUpdate = await transaction.roomAvailability.updateMany({
        where: {
          roomId: reservation.roomId,
          room: {
            is: {
              isActive: true,
              isAvailable: true,
              hotel: {
                isPublished: true,
              },
            },
          },
          date: {
            in: availabilityDates,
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

      if (availabilityUpdate.count !== stayDates.length) {
        throw new ConflictError("Quarto indisponível para confirmar a reserva.");
      }
    }

    const paidAt = new Date();
    const reservationUpdate = await transaction.reservation.updateMany({
      where: {
        id: reservation.id,
        status: {
          in: ["pending", "awaiting_payment", "confirmed"],
        },
        paymentStatus: {
          not: "paid",
        },
      },
      data: {
        status: "confirmed",
        paymentStatus: "paid",
        providerPaymentId,
        paymentMethod,
        stripeCheckoutSessionId,
        stripePaymentIntentId,
        availabilityHeld: true,
        paidAt,
      },
    });

    if (reservationUpdate.count === 0) {
      return {
        reservationId: reservation.id,
        confirmed: false,
      };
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
        providerPaymentId,
        paymentMethod: paymentMethod ?? reservation.paymentMethod,
        status: "paid",
        ...amounts,
        currency: reservation.currency,
        paidAt,
        ...getPaymentTransactionCreateTestFlag(),
      },
      update: {
        providerPaymentId,
        paymentMethod: paymentMethod ?? reservation.paymentMethod,
        status: "paid",
        ...amounts,
        currency: reservation.currency,
        paidAt,
        ...getPaymentTransactionUpdateTestFlag(),
      },
    });

    return {
      reservationId: reservation.id,
      confirmed: true,
    };
  });
}
