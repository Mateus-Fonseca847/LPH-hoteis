import { beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "@/app/api/reservas/route";
import { prisma } from "@/lib/prisma";
import { expirePendingReservations } from "@/lib/reservation-expiration";
import { sendGuestReservationEmail, sendHotelReservationEmail } from "@/lib/reservations";

vi.mock("@/lib/prisma", () => ({
  prisma: {
    hotelRoom: {
      findFirst: vi.fn(),
    },
    $transaction: vi.fn(),
  },
}));

vi.mock("@/lib/reservation-expiration", () => ({
  expirePendingReservations: vi.fn(),
  getBookingPaymentExpiresAt: vi.fn(() => new Date(Date.UTC(2099, 6, 1, 0, 30))),
}));

vi.mock("@/lib/reservations", () => ({
  sendGuestReservationEmail: vi.fn(),
  sendHotelReservationEmail: vi.fn(),
}));

const validPayload = {
  hotelId: "hotel_123456",
  roomId: "room_1234567",
  guestName: "Maria Silva",
  guestEmail: "maria@example.com",
  guestPhone: "11999999999",
  guestDocument: "AB123456",
  checkIn: "2099-07-10",
  checkOut: "2099-07-12",
  adults: 2,
  children: 1,
};

const CARD_FIELDS = [
  "paymentMethod",
  "paymentCardBrand",
  "paymentObservation1",
  "paymentObservation2",
  "paymentObservation3",
] as const;

const room = {
  id: validPayload.roomId,
  hotelId: validPayload.hotelId,
  name: "Suite Vista Mar",
  isAvailable: true,
  units: 2,
  capacity: 3,
  capacityAdults: 2,
  capacityChildren: 1,
  priceFrom: 350,
  hotel: {
    id: validPayload.hotelId,
    name: "LPH Santos",
    slug: "lph-santos",
    isPublished: true,
    email: "reservas@hotel.test",
  },
  availability: [
    { date: new Date(Date.UTC(2099, 6, 10)), availableUnits: 2, closed: false },
    { date: new Date(Date.UTC(2099, 6, 11)), availableUnits: 1, closed: false },
  ],
  rates: [
    {
      id: "rate-1",
      name: "Flexivel",
      description: "Tarifa flexivel",
      priceCents: 35000,
      currency: "BRL",
      startDate: new Date(Date.UTC(2099, 6, 1)),
      endDate: new Date(Date.UTC(2099, 6, 31)),
      minNights: 1,
      maxGuests: 3,
      refundable: true,
      breakfastIncluded: true,
      isActive: true,
    },
  ],
};

function createRequest(payload: unknown = validPayload) {
  return new Request("http://localhost/api/reservas", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      origin: "http://localhost:3000",
    },
    body: JSON.stringify(payload),
  });
}

function mockReservationTransaction(options?: {
  availabilityCount?: number;
  existingAvailability?: Array<{ date: Date }>;
}) {
  const tx = {
    roomAvailability: {
      findMany: vi
        .fn()
        .mockResolvedValue(
          options?.existingAvailability ?? [
            { date: new Date(Date.UTC(2099, 6, 10)) },
            { date: new Date(Date.UTC(2099, 6, 11)) },
          ]
        ),
      createMany: vi.fn().mockResolvedValue({
        count: 0,
      }),
      updateMany: vi.fn().mockResolvedValue({
        count: options?.availabilityCount ?? 2,
      }),
    },
    reservation: {
      create: vi.fn().mockImplementation(({ data }: { data: { id: string } }) => ({
        id: data.id,
        status: "pending",
        createdAt: new Date(Date.UTC(2099, 6, 1)),
      })),
    },
    paymentTransaction: {
      create: vi.fn().mockResolvedValue({
        id: "payment-transaction-1",
      }),
    },
    hotelPaymentSettings: {
      findUnique: vi.fn().mockResolvedValue(null),
    },
  };

  vi.mocked(prisma.$transaction).mockImplementation(async (callback) => callback(tx as never));

  return tx;
}

describe("POST /api/reservas", () => {
  beforeEach(() => {
    vi.mocked(prisma.hotelRoom.findFirst).mockReset();
    vi.mocked(prisma.$transaction).mockReset();
    vi.mocked(expirePendingReservations).mockReset();
    vi.mocked(sendHotelReservationEmail).mockReset();
    vi.mocked(sendGuestReservationEmail).mockReset();

    vi.mocked(prisma.hotelRoom.findFirst).mockResolvedValue(room as never);
    vi.mocked(expirePendingReservations).mockResolvedValue({
      expired: 0,
      scanned: 0,
    });
  });

  it("cria reserva manual pendente sem dados de cartão e envia e-mails", async () => {
    const tx = mockReservationTransaction();

    const response = await POST(createRequest());
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.ok).toBe(true);
    expect(tx.roomAvailability.findMany).toHaveBeenCalledWith({
      where: {
        roomId: validPayload.roomId,
        date: {
          in: [new Date(Date.UTC(2099, 6, 10)), new Date(Date.UTC(2099, 6, 11))],
        },
      },
      select: {
        date: true,
      },
    });
    expect(tx.roomAvailability.createMany).not.toHaveBeenCalled();
    expect(tx.roomAvailability.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          availableUnits: {
            decrement: 1,
          },
        },
      })
    );
    expect(tx.roomAvailability.findMany.mock.invocationCallOrder[0]).toBeLessThan(
      tx.roomAvailability.updateMany.mock.invocationCallOrder[0]
    );
    expect(tx.reservation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "pending",
          paymentProvider: "manual",
          paymentMethod: null,
          paymentStatus: "pending",
          expiresAt: new Date(Date.UTC(2099, 6, 1, 0, 30)),
          availabilityHeld: true,
          totalPriceCents: 70000,
        }),
      })
    );
    expect(tx.paymentTransaction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          provider: "manual",
          paymentMethod: null,
          status: "pending",
        }),
      })
    );

    const reservationData = tx.reservation.create.mock.calls[0][0].data;

    for (const field of ["paymentObservation1", "paymentObservation2", "paymentObservation3"]) {
      expect(reservationData, field).not.toHaveProperty(field);
    }
    expect(reservationData).not.toHaveProperty("paymentCardBrand");
    expect(sendHotelReservationEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        hotelEmail: "reservas@hotel.test",
      })
    );
    expect(sendGuestReservationEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        guestEmail: "maria@example.com",
      })
    );

    for (const emailMock of [sendHotelReservationEmail, sendGuestReservationEmail]) {
      const emailInput = vi.mocked(emailMock).mock.calls[0][0];

      for (const field of CARD_FIELDS) {
        expect(emailInput, field).not.toHaveProperty(field);
      }
    }
  });

  it.each([
    ["paymentObservation1", "4111 1111 1111 1111"],
    ["paymentObservation2", "12/30"],
    ["paymentObservation3", "123"],
    ["paymentCardBrand", "visa"],
    ["paymentMethod", "credit_card"],
    ["cardNumber", "4111111111111111"],
  ])("responde 400 e não cria reserva quando recebe o campo de cartão %s", async (field, value) => {
    const tx = mockReservationTransaction();

    const response = await POST(createRequest({ ...validPayload, [field]: value }));
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.ok).toBe(false);
    expect(body.error).toBe(
      "Dados de cartão não são aceitos. O pagamento é combinado diretamente com o hotel."
    );
    expect(prisma.hotelRoom.findFirst).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.reservation.create).not.toHaveBeenCalled();
    expect(sendHotelReservationEmail).not.toHaveBeenCalled();
    expect(sendGuestReservationEmail).not.toHaveBeenCalled();
  });

  it("grava a transação com a taxa do hotel e marca como teste em sandbox", async () => {
    vi.stubEnv("MERCADO_PAGO_SANDBOX", "true");
    const tx = mockReservationTransaction();
    tx.hotelPaymentSettings.findUnique.mockResolvedValue({ platformFeeBasisPoints: 1250 });

    try {
      const response = await POST(createRequest());

      expect(response.status).toBe(201);
    } finally {
      vi.unstubAllEnvs();
    }

    expect(tx.paymentTransaction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          grossAmountCents: 70000,
          platformFeeBasisPoints: 1250,
          platformFeeCents: 8750,
          hotelNetAmountCents: 61250,
          isTestData: true,
        }),
      })
    );
  });

  it("em produção a transação não é marcada como teste e hotel sem configuração usa 10%", async () => {
    vi.stubEnv("MERCADO_PAGO_SANDBOX", "false");
    const tx = mockReservationTransaction();

    try {
      const response = await POST(createRequest());

      expect(response.status).toBe(201);
    } finally {
      vi.unstubAllEnvs();
    }

    expect(tx.paymentTransaction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          platformFeeBasisPoints: 1000,
          platformFeeCents: 7000,
          hotelNetAmountCents: 63000,
          isTestData: false,
        }),
      })
    );
  });

  it.each([
    ["tarifa reembolsável", room.rates, true],
    ["tarifa não reembolsável", [{ ...room.rates[0], refundable: false }], false],
    // Sem tarifa compatível o preço vem do quarto, e nenhuma tarifa foi marcada.
    ["sem tarifa compatível", [], true],
  ])(
    "grava a versão da política e a marcação da tarifa (%s)",
    async (_label, rates, expectedRefundable) => {
      vi.mocked(prisma.hotelRoom.findFirst).mockResolvedValue({ ...room, rates } as never);
      const tx = mockReservationTransaction();

      const response = await POST(createRequest());

      expect(response.status).toBe(201);
      expect(tx.reservation.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            cancellationPolicyVersion: "lph-2026-12",
            rateRefundableAtBooking: expectedRefundable,
          }),
        })
      );
      for (const emailMock of [sendHotelReservationEmail, sendGuestReservationEmail]) {
        expect(emailMock).toHaveBeenCalledWith(
          expect.objectContaining({
            cancellationPolicyVersion: "lph-2026-12",
            rateRefundableAtBooking: expectedRefundable,
          })
        );
      }
    }
  );

  it("rejeita check-out igual ou anterior ao check-in", async () => {
    const response = await POST(
      createRequest({
        ...validPayload,
        checkOut: validPayload.checkIn,
      })
    );

    expect(response.status).toBe(400);
    expect(vi.mocked(prisma.$transaction)).not.toHaveBeenCalled();
    expect(sendHotelReservationEmail).not.toHaveBeenCalled();
  });

  it("cria registros diários faltantes e decrementa disponibilidade em quarto sem cadastro", async () => {
    vi.mocked(prisma.hotelRoom.findFirst).mockResolvedValue({
      ...room,
      units: 4,
      availability: [],
    } as never);
    const tx = mockReservationTransaction({ existingAvailability: [] });

    const response = await POST(createRequest());
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.ok).toBe(true);
    expect(tx.roomAvailability.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [
          expect.objectContaining({
            totalUnits: 4,
            availableUnits: 4,
            closed: false,
          }),
          expect.objectContaining({
            totalUnits: 4,
            availableUnits: 4,
            closed: false,
          }),
        ],
        skipDuplicates: true,
      })
    );
    expect(tx.roomAvailability.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          closed: false,
          availableUnits: {
            gt: 0,
          },
        }),
        data: {
          availableUnits: {
            decrement: 1,
          },
        },
      })
    );
  });

  it("cria apenas datas faltantes sem sobrescrever registros existentes", async () => {
    vi.mocked(prisma.hotelRoom.findFirst).mockResolvedValue({
      ...room,
      availability: [{ date: new Date(Date.UTC(2099, 6, 10)), availableUnits: 1, closed: false }],
    } as never);
    const tx = mockReservationTransaction({
      existingAvailability: [{ date: new Date(Date.UTC(2099, 6, 10)) }],
    });

    const response = await POST(createRequest());

    expect(response.status).toBe(201);
    expect(tx.roomAvailability.createMany).toHaveBeenCalledWith({
      data: [
        {
          roomId: validPayload.roomId,
          date: new Date(Date.UTC(2099, 6, 11)),
          totalUnits: 2,
          availableUnits: 2,
          closed: false,
        },
      ],
      skipDuplicates: true,
    });
    expect(tx.roomAvailability.createMany.mock.invocationCallOrder[0]).toBeLessThan(
      tx.roomAvailability.updateMany.mock.invocationCallOrder[0]
    );
  });

  it("quarto com 1 unidade falha na segunda reserva quando decremento nao cobre todas as noites", async () => {
    vi.mocked(prisma.hotelRoom.findFirst).mockResolvedValue({
      ...room,
      units: 1,
      availability: [],
    } as never);
    const tx = mockReservationTransaction({
      existingAvailability: [],
      availabilityCount: 1,
    });

    const response = await POST(createRequest());
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.ok).toBe(false);
    expect(tx.reservation.create).not.toHaveBeenCalled();
    expect(sendHotelReservationEmail).not.toHaveBeenCalled();
  });

  it("quarto com 4 unidades mantem decremento atomico para evitar overbooking", async () => {
    vi.mocked(prisma.hotelRoom.findFirst).mockResolvedValue({
      ...room,
      units: 4,
      availability: [],
    } as never);
    const tx = mockReservationTransaction({ existingAvailability: [] });

    const response = await POST(createRequest());

    expect(response.status).toBe(201);
    expect(tx.roomAvailability.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({
            totalUnits: 4,
            availableUnits: 4,
          }),
        ]),
      })
    );
    expect(tx.roomAvailability.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          closed: false,
          availableUnits: { gt: 0 },
        }),
        data: {
          availableUnits: {
            decrement: 1,
          },
        },
      })
    );
  });

  it("bloqueia reserva quando um dia está fechado", async () => {
    vi.mocked(prisma.hotelRoom.findFirst).mockResolvedValue({
      ...room,
      availability: [
        { date: new Date(Date.UTC(2099, 6, 10)), availableUnits: 2, closed: false },
        { date: new Date(Date.UTC(2099, 6, 11)), availableUnits: 2, closed: true },
      ],
    } as never);

    const response = await POST(createRequest());

    expect(response.status).toBe(400);
    expect(vi.mocked(prisma.$transaction)).not.toHaveBeenCalled();
  });

  it("bloqueia reserva quando um dia não tem unidades disponíveis", async () => {
    vi.mocked(prisma.hotelRoom.findFirst).mockResolvedValue({
      ...room,
      availability: [
        { date: new Date(Date.UTC(2099, 6, 10)), availableUnits: 2, closed: false },
        { date: new Date(Date.UTC(2099, 6, 11)), availableUnits: 0, closed: false },
      ],
    } as never);

    const response = await POST(createRequest());

    expect(response.status).toBe(400);
    expect(vi.mocked(prisma.$transaction)).not.toHaveBeenCalled();
  });

  it("rejeita hotel despublicado ou inexistente antes de reservar disponibilidade", async () => {
    vi.mocked(prisma.hotelRoom.findFirst).mockResolvedValue(null);

    const response = await POST(createRequest());
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.ok).toBe(false);
    expect(vi.mocked(prisma.$transaction)).not.toHaveBeenCalled();
    expect(sendHotelReservationEmail).not.toHaveBeenCalled();
  });

  it("não cria reserva quando disponibilidade some dentro da transação", async () => {
    const tx = mockReservationTransaction({
      availabilityCount: 1,
    });

    const response = await POST(createRequest());
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.ok).toBe(false);
    expect(tx.roomAvailability.updateMany).toHaveBeenCalledWith(expect.any(Object));
    expect(tx.reservation.create).not.toHaveBeenCalled();
    expect(sendHotelReservationEmail).not.toHaveBeenCalled();
  });
});
