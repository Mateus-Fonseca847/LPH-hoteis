import { AuthorizationError, ConflictError, ValidationError } from "@/lib/errors/app-error";
import {
  cancelReservationManually,
  confirmReservationManually,
  markReservationPaymentFailed,
  rescheduleReservationManually,
  resendReservationConfirmationEmail,
  updatePendingReservationPaymentStatusManually,
} from "@/lib/admin/reservation-operations";
import { requireHotelAdminAccess } from "@/lib/auth/authorization";
import { prisma } from "@/lib/prisma";
import {
  closeUnpaidReservation,
  confirmPaidReservation,
  releaseReservationAvailability,
} from "@/lib/reservation-confirmation";
import { sendGuestReservationEmail, sendHotelReservationEmail } from "@/lib/reservations";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/authorization", () => ({
  AuthorizationError,
  requireHotelAdminAccess: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    reservation: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    $transaction: vi.fn(),
    roomAvailability: {
      updateMany: vi.fn(),
    },
    paymentTransaction: {
      updateMany: vi.fn(),
    },
    hotelPaymentSettings: {
      findUnique: vi.fn(),
    },
    reservationOperationLog: {
      create: vi.fn(),
    },
  },
}));
vi.mock("@/lib/reservation-confirmation", () => ({
  closeUnpaidReservation: vi.fn(),
  confirmPaidReservation: vi.fn(),
  releaseReservationAvailability: vi.fn(),
}));
vi.mock("@/lib/reservations", () => ({
  sendGuestReservationEmail: vi.fn(),
  sendHotelReservationEmail: vi.fn(),
}));

const reservation = {
  id: "reservation-1",
  hotelId: "hotel-1",
  roomId: "room-1",
  guestName: "Maria Silva",
  guestEmail: "maria@example.test",
  guestPhone: "11999999999",
  guestDocument: null,
  checkIn: new Date(Date.UTC(2099, 1, 1)),
  checkOut: new Date(Date.UTC(2099, 1, 3)),
  adults: 2,
  children: 0,
  nights: 2,
  nightlyPriceCents: 30000,
  totalPriceCents: 60000,
  status: "awaiting_payment",
  paymentStatus: "awaiting_payment",
  paymentMethod: "pix",
  providerPaymentId: "preference-1",
  hotel: {
    email: "hotel@example.test",
    name: "Hotel LPH",
  },
  room: {
    name: "Suite",
  },
  paymentTransaction: {
    status: "awaiting_payment",
    providerPaymentId: "preference-1",
  },
};

function mockReservation(overrides: Record<string, unknown> = {}) {
  vi.mocked(prisma.reservation.findUnique).mockResolvedValue({
    ...reservation,
    ...overrides,
  } as never);
}

function mockRescheduleTransaction({
  reservationOverrides = {},
  holdCount = 2,
  releaseCount = 2,
  updateCount = 1,
}: {
  reservationOverrides?: Record<string, unknown>;
  holdCount?: number;
  releaseCount?: number;
  updateCount?: number;
} = {}) {
  const tx = {
    reservation: {
      findUnique: vi.fn().mockResolvedValue({
        id: reservation.id,
        roomId: reservation.roomId,
        status: reservation.status,
        paymentStatus: reservation.paymentStatus,
        checkIn: reservation.checkIn,
        checkOut: reservation.checkOut,
        availabilityHeld: true,
        ...reservationOverrides,
      }),
      updateMany: vi.fn().mockResolvedValue({ count: updateCount }),
    },
    roomAvailability: {
      updateMany: vi
        .fn()
        .mockResolvedValueOnce({ count: holdCount })
        .mockResolvedValueOnce({ count: releaseCount }),
    },
    paymentTransaction: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    reservationOperationLog: {
      create: vi.fn().mockResolvedValue({ id: "log-1" }),
    },
  };

  vi.mocked(prisma.$transaction).mockImplementation(async (callback) => callback(tx as never));

  return tx;
}

describe("reservation admin operations", () => {
  beforeEach(() => {
    vi.mocked(requireHotelAdminAccess).mockReset().mockResolvedValue({
      globalRole: "super_admin",
      hotelRole: null,
    });
    vi.mocked(prisma.reservation.findUnique).mockReset();
    vi.mocked(prisma.reservation.update).mockReset();
    vi.mocked(prisma.$transaction).mockReset();
    vi.mocked(prisma.reservationOperationLog.create).mockReset();
    vi.mocked(prisma.hotelPaymentSettings.findUnique).mockReset().mockResolvedValue(null);
    vi.mocked(closeUnpaidReservation).mockReset();
    vi.mocked(confirmPaidReservation).mockReset();
    vi.mocked(releaseReservationAvailability).mockReset();
    vi.mocked(sendGuestReservationEmail).mockReset();
    vi.mocked(sendHotelReservationEmail).mockReset();
  });

  it("bloqueia usuário sem permissao administrativa no hotel", async () => {
    mockReservation();
    vi.mocked(requireHotelAdminAccess).mockRejectedValue(new AuthorizationError());

    await expect(
      cancelReservationManually({
        reservationId: "reservation-1",
        userId: "user-1",
        reason: "Solicitado pelo hotel",
      })
    ).rejects.toBeInstanceOf(AuthorizationError);
    expect(closeUnpaidReservation).not.toHaveBeenCalled();
  });

  it("valida permissao no hotel da reserva antes de operar", async () => {
    mockReservation({ hotelId: "hotel-permitido" });
    vi.mocked(closeUnpaidReservation).mockResolvedValue(true);

    await cancelReservationManually({
      reservationId: "reservation-1",
      userId: "hotel-admin-1",
      reason: "Solicitado pelo hotel",
    });

    expect(requireHotelAdminAccess).toHaveBeenCalledWith("hotel-admin-1", "hotel-permitido");
  });

  it("cancela reserva pendente e registra auditoria", async () => {
    mockReservation();
    vi.mocked(closeUnpaidReservation).mockResolvedValue(true);

    await expect(
      cancelReservationManually({
        reservationId: "reservation-1",
        userId: "user-1",
        reason: "Hóspede solicitou cancelamento",
      })
    ).resolves.toEqual({ status: "cancelled" });

    expect(closeUnpaidReservation).toHaveBeenCalledWith({
      reservationId: "reservation-1",
      status: "cancelled",
      providerPaymentId: "preference-1",
    });
    expect(prisma.reservationOperationLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "reservation.cancelled",
          createdById: "user-1",
          reason: "Hóspede solicitou cancelamento",
          previousStatus: "awaiting_payment",
          nextStatus: "cancelled",
        }),
      })
    );
  });

  it("confirma manualmente apenas reserva pendente", async () => {
    mockReservation({ status: "pending", paymentStatus: "pending" });
    vi.mocked(confirmPaidReservation).mockResolvedValue({
      reservationId: "reservation-1",
      confirmed: true,
    });

    await expect(
      confirmReservationManually({
        reservationId: "reservation-1",
        userId: "user-1",
        reason: "Pagamento validado manualmente",
      })
    ).resolves.toEqual({ status: "confirmed" });

    expect(confirmPaidReservation).toHaveBeenCalledWith({
      reservationId: "reservation-1",
      providerPaymentId: "preference-1",
      paymentMethod: "pix",
    });
    expect(prisma.reservationOperationLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "reservation.manually_confirmed",
          nextStatus: "confirmed",
          nextPaymentStatus: "paid",
        }),
      })
    );
  });

  it("hotel_admin pode atualizar manualmente pagamento pendente para aguardando pagamento", async () => {
    mockReservation({ status: "pending", paymentStatus: "pending" });
    const tx = {
      reservation: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      paymentTransaction: {
        upsert: vi.fn().mockResolvedValue({ id: "payment-1" }),
      },
      hotelPaymentSettings: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
      reservationOperationLog: {
        create: vi.fn().mockResolvedValue({ id: "log-1" }),
      },
    };

    vi.mocked(requireHotelAdminAccess).mockResolvedValue({
      globalRole: "hotel_admin",
      hotelRole: "admin",
    });
    vi.mocked(prisma.$transaction).mockImplementation(async (callback) => callback(tx as never));

    await expect(
      updatePendingReservationPaymentStatusManually({
        reservationId: "reservation-1",
        userId: "hotel-admin-1",
        reason: "A cobrança ficará em acompanhamento manual.",
        nextPaymentStatus: "awaiting_payment",
      })
    ).resolves.toEqual({ status: "awaiting_payment" });

    expect(tx.reservation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "awaiting_payment",
          paymentStatus: "awaiting_payment",
        }),
      })
    );
    expect(tx.reservationOperationLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "reservation.payment_status_updated",
          createdById: "hotel-admin-1",
          previousStatus: "pending",
          nextStatus: "awaiting_payment",
          previousPaymentStatus: "pending",
          nextPaymentStatus: "awaiting_payment",
        }),
      })
    );
  });

  it("super_admin pode marcar qualquer pagamento pendente como pago", async () => {
    mockReservation({ status: "pending", paymentStatus: "pending" });
    vi.mocked(requireHotelAdminAccess).mockResolvedValue({
      globalRole: "super_admin",
      hotelRole: null,
    });
    vi.mocked(confirmPaidReservation).mockResolvedValue({
      reservationId: "reservation-1",
      confirmed: true,
    });

    await expect(
      updatePendingReservationPaymentStatusManually({
        reservationId: "reservation-1",
        userId: "super-admin-1",
        reason: "Pagamento confirmado após contato com o hóspede.",
        nextPaymentStatus: "paid",
      })
    ).resolves.toEqual({ status: "confirmed" });

    expect(confirmPaidReservation).toHaveBeenCalled();
    expect(prisma.reservationOperationLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "reservation.payment_status_updated",
          previousStatus: "pending",
          nextStatus: "confirmed",
          previousPaymentStatus: "pending",
          nextPaymentStatus: "paid",
          metadata: expect.objectContaining({
            manual: true,
            targetPaymentStatus: "paid",
          }),
        }),
      })
    );
  });

  it("nao chama confirmacao manual antiga ao atualizar pagamento para pago", async () => {
    mockReservation({ status: "pending", paymentStatus: "pending" });
    vi.mocked(confirmPaidReservation).mockResolvedValue({
      reservationId: "reservation-1",
      confirmed: true,
    });

    await expect(
      updatePendingReservationPaymentStatusManually({
        reservationId: "reservation-1",
        userId: "super-admin-1",
        reason: "Pagamento confirmado manualmente no admin.",
        nextPaymentStatus: "paid",
      })
    ).resolves.toEqual({ status: "confirmed" });

    expect(confirmPaidReservation).toHaveBeenCalledWith({
      reservationId: "reservation-1",
      providerPaymentId: "preference-1",
      paymentMethod: "pix",
    });
  });

  it("nao duplica auditoria critica ao repetir confirmacao de reserva ja paga", async () => {
    mockReservation({
      status: "confirmed",
      paymentStatus: "paid",
      paymentTransaction: {
        status: "paid",
        providerPaymentId: "payment-1",
      },
    });

    await expect(
      confirmReservationManually({
        reservationId: "reservation-1",
        userId: "super-admin-1",
        reason: "Pagamento ja conciliado anteriormente.",
      })
    ).resolves.toEqual({ status: "confirmed" });

    expect(confirmPaidReservation).not.toHaveBeenCalled();
    expect(prisma.reservationOperationLog.create).not.toHaveBeenCalled();
  });

  it("bloqueia alteração manual de pagamento para hotel_admin sem acesso ao hotel", async () => {
    mockReservation();
    vi.mocked(requireHotelAdminAccess).mockRejectedValue(new AuthorizationError());

    await expect(
      updatePendingReservationPaymentStatusManually({
        reservationId: "reservation-1",
        userId: "hotel-admin-2",
        reason: "Tentativa sem acesso.",
        nextPaymentStatus: "cancelled",
      })
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it("exige motivo ao alterar manualmente pagamento", async () => {
    mockReservation();

    await expect(
      updatePendingReservationPaymentStatusManually({
        reservationId: "reservation-1",
        userId: "super-admin-1",
        reason: "ok",
        nextPaymentStatus: "payment_failed",
      })
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("bloqueia marcar reserva expirada como paga", async () => {
    mockReservation({ status: "expired", paymentStatus: "pending" });

    await expect(
      updatePendingReservationPaymentStatusManually({
        reservationId: "reservation-1",
        userId: "super-admin-1",
        reason: "Tentativa inválida de quitação.",
        nextPaymentStatus: "paid",
      })
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("impede marcar pagamento pago como falho", async () => {
    mockReservation({
      status: "confirmed",
      paymentStatus: "paid",
      paymentTransaction: {
        status: "paid",
        providerPaymentId: "payment-1",
      },
    });

    await expect(
      markReservationPaymentFailed({
        reservationId: "reservation-1",
        userId: "user-1",
        reason: "Tentativa inválida",
      })
    ).rejects.toBeInstanceOf(ConflictError);
    expect(closeUnpaidReservation).not.toHaveBeenCalled();
  });

  it("reenvia e-mail somente para reserva confirmada", async () => {
    mockReservation({ status: "confirmed", paymentStatus: "paid" });

    await expect(
      resendReservationConfirmationEmail({
        reservationId: "reservation-1",
        userId: "user-1",
        reason: "Hóspede solicitou reenvio",
      })
    ).resolves.toEqual({ status: "sent" });

    expect(sendHotelReservationEmail).toHaveBeenCalledTimes(1);
    expect(sendGuestReservationEmail).toHaveBeenCalledTimes(1);
    expect(prisma.reservationOperationLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "reservation.confirmation_email_resent",
        }),
      })
    );
  });

  it("remarca reserva valida, libera disponibilidade antiga, retem nova e registra auditoria", async () => {
    mockReservation();
    const tx = mockRescheduleTransaction();

    await expect(
      rescheduleReservationManually({
        reservationId: "reservation-1",
        userId: "user-1",
        checkIn: "2099-02-05",
        checkOut: "2099-02-07",
        reason: "Hóspede solicitou novas datas",
      })
    ).resolves.toEqual({ status: "rescheduled" });

    expect(tx.roomAvailability.updateMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: expect.objectContaining({
          availableUnits: { gt: 0 },
        }),
        data: { availableUnits: { decrement: 1 } },
      })
    );
    expect(tx.roomAvailability.updateMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        data: { availableUnits: { increment: 1 } },
      })
    );
    expect(tx.reservation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          checkIn: new Date(Date.UTC(2099, 1, 5)),
          checkOut: new Date(Date.UTC(2099, 1, 7)),
          nights: 2,
          totalPriceCents: 60000,
          availabilityHeld: true,
        }),
      })
    );
    expect(tx.reservationOperationLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "reservation.rescheduled",
          createdById: "user-1",
          reason: "Hóspede solicitou novas datas",
          metadata: expect.objectContaining({
            previousCheckIn: "2099-02-01",
            previousCheckOut: "2099-02-03",
            nextCheckIn: "2099-02-05",
            nextCheckOut: "2099-02-07",
          }),
        }),
      })
    );
  });

  it("impede remarcacao quando novo período não tem disponibilidade", async () => {
    mockReservation();
    mockRescheduleTransaction({ holdCount: 1 });

    await expect(
      rescheduleReservationManually({
        reservationId: "reservation-1",
        userId: "user-1",
        checkIn: "2099-02-05",
        checkOut: "2099-02-07",
        reason: "Hóspede solicitou novas datas",
      })
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("remarcação antes do extrato recalcula a transação com a taxa gravada nela", async () => {
    // A transação foi criada com 12,5%; o hotel passou a cobrar 10% depois.
    vi.mocked(prisma.hotelPaymentSettings.findUnique).mockResolvedValue({
      platformFeeBasisPoints: 1000,
    } as never);
    mockReservation({
      paymentTransaction: {
        status: "paid",
        grossAmountCents: 60000,
        platformFeeBasisPoints: 1250,
        payoutId: null,
        payout: null,
      },
    });
    const tx = mockRescheduleTransaction({ holdCount: 3 });

    await expect(
      rescheduleReservationManually({
        reservationId: "reservation-1",
        userId: "user-1",
        checkIn: "2099-02-05",
        checkOut: "2099-02-08",
        reason: "Hóspede pediu mais uma noite",
      })
    ).resolves.toEqual({ status: "rescheduled" });

    expect(tx.paymentTransaction.updateMany).toHaveBeenCalledWith({
      where: { reservationId: "reservation-1" },
      data: expect.objectContaining({
        grossAmountCents: 90000,
        platformFeeBasisPoints: 1250,
        platformFeeCents: 11250,
        hotelNetAmountCents: 78750,
      }),
    });
  });

  it("depois de extrato pago, remarcação que muda o valor é recusada", async () => {
    mockReservation({
      paymentTransaction: {
        status: "paid",
        grossAmountCents: 60000,
        platformFeeBasisPoints: 1000,
        payoutId: "payout-1",
        payout: { status: "paid" },
      },
    });

    await expect(
      rescheduleReservationManually({
        reservationId: "reservation-1",
        userId: "user-1",
        checkIn: "2099-02-05",
        checkOut: "2099-02-08",
        reason: "Hóspede pediu mais uma noite",
      })
    ).rejects.toBeInstanceOf(ConflictError);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("depois de extrato pago, remarcação só de data mantém a transação intacta no extrato", async () => {
    mockReservation({
      paymentTransaction: {
        status: "paid",
        grossAmountCents: 60000,
        platformFeeBasisPoints: 1000,
        payoutId: "payout-1",
        payout: { status: "paid" },
      },
    });
    const tx = mockRescheduleTransaction();

    await expect(
      rescheduleReservationManually({
        reservationId: "reservation-1",
        userId: "user-1",
        checkIn: "2099-02-05",
        checkOut: "2099-02-07",
        reason: "Hóspede solicitou novas datas",
      })
    ).resolves.toEqual({ status: "rescheduled" });

    expect(tx.reservation.updateMany).toHaveBeenCalled();
    expect(tx.paymentTransaction.updateMany).not.toHaveBeenCalled();
  });

  it("impede remarcacao por admin sem permissao", async () => {
    mockReservation();
    vi.mocked(requireHotelAdminAccess).mockRejectedValue(new AuthorizationError());

    await expect(
      rescheduleReservationManually({
        reservationId: "reservation-1",
        userId: "user-1",
        checkIn: "2099-02-05",
        checkOut: "2099-02-07",
        reason: "Hóspede solicitou novas datas",
      })
    ).rejects.toBeInstanceOf(AuthorizationError);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("impede remarcacao de reserva expirada ou cancelada", async () => {
    mockReservation({ status: "expired" });

    await expect(
      rescheduleReservationManually({
        reservationId: "reservation-1",
        userId: "user-1",
        checkIn: "2099-02-05",
        checkOut: "2099-02-07",
        reason: "Hóspede solicitou novas datas",
      })
    ).rejects.toBeInstanceOf(ConflictError);

    mockReservation({ status: "cancelled" });

    await expect(
      rescheduleReservationManually({
        reservationId: "reservation-1",
        userId: "user-1",
        checkIn: "2099-02-05",
        checkOut: "2099-02-07",
        reason: "Hóspede solicitou novas datas",
      })
    ).rejects.toBeInstanceOf(ConflictError);

    mockReservation({ status: "payment_failed" });

    await expect(
      rescheduleReservationManually({
        reservationId: "reservation-1",
        userId: "user-1",
        checkIn: "2099-02-05",
        checkOut: "2099-02-07",
        reason: "Hóspede solicitou novas datas",
      })
    ).rejects.toBeInstanceOf(ConflictError);
  });
});
