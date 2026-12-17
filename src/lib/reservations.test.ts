import { beforeEach, describe, expect, it, vi } from "vitest";

import { ValidationError } from "@/lib/errors/app-error";
import { sendTransactionalEmail } from "@/lib/email";
import { sendGuestReservationEmail, sendHotelReservationEmail } from "@/lib/reservations";

vi.mock("@/lib/email", () => ({
  sendTransactionalEmail: vi.fn(),
}));

vi.mock("@/lib/hotel-amenities", () => ({
  getCanonicalAmenityLabel: (label: string) => label,
}));

const input = {
  hotelEmail: "reservas@hotel.test",
  hotelName: "Hotel LPH",
  roomName: "Suite Premium",
  guestName: "Maria Silva",
  guestEmail: "maria@example.test",
  guestPhone: "11999999999",
  checkIn: new Date(Date.UTC(2099, 6, 10)),
  checkOut: new Date(Date.UTC(2099, 6, 12)),
  adults: 2,
  children: 0,
  nights: 2,
  nightlyPriceCents: 35000,
  totalPriceCents: 70000,
  reservationId: "reservation-1",
};

const TEST_CARD_NUMBER = "4111 1111 1111 1111";

// Reserva antiga com dados de cartão ainda gravados no banco (até o D01b). Mesmo que
// algum chamador repasse esses campos, eles não podem chegar ao e-mail.
const legacyInputWithCardData = {
  ...input,
  paymentMethod: "credit_card",
  paymentCardBrand: "visa",
  paymentObservation1: TEST_CARD_NUMBER,
  paymentObservation2: "12/30",
  paymentObservation3: "123",
};

function getSentEmail() {
  const [email] = vi.mocked(sendTransactionalEmail).mock.calls[0];

  return email;
}

function expectNoCardData(content: string) {
  expect(content).not.toMatch(/(?:\d[ -]?){13,19}/);
  expect(content).not.toMatch(/cvv/i);
  expect(content).not.toMatch(/validade/i);
  expect(content).not.toContain(TEST_CARD_NUMBER);
  expect(content).not.toContain(TEST_CARD_NUMBER.replaceAll(" ", ""));
}

describe("sendHotelReservationEmail", () => {
  beforeEach(() => {
    vi.mocked(sendTransactionalEmail).mockReset();
  });

  it("envia a reserva para o e-mail de contato do hotel", async () => {
    await sendHotelReservationEmail(input);

    expect(sendTransactionalEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "reservas@hotel.test",
        subject: expect.stringContaining("Hotel LPH"),
        text: expect.stringContaining("O pagamento deve ser combinado diretamente com o hóspede."),
        html: expect.stringContaining("O site não coleta dados de cartão."),
      })
    );
  });

  it("não inclui dados de cartão no e-mail do hotel, nem de reservas antigas", async () => {
    await sendHotelReservationEmail(legacyInputWithCardData);

    const email = getSentEmail();

    expectNoCardData(email.text);
    expectNoCardData(email.html);
    expect(email.html).not.toContain("Visa");
  });

  it("não envia a reserva quando o hotel não tem e-mail válido", async () => {
    await expect(
      sendHotelReservationEmail({
        ...input,
        hotelEmail: "inválido",
      })
    ).rejects.toBeInstanceOf(ValidationError);

    expect(sendTransactionalEmail).not.toHaveBeenCalled();
  });
});

describe("sendGuestReservationEmail", () => {
  beforeEach(() => {
    vi.mocked(sendTransactionalEmail).mockReset();
  });

  it("diz ao hóspede que o pagamento será combinado com o hotel", async () => {
    await sendGuestReservationEmail(input);

    expect(sendTransactionalEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "maria@example.test",
        text: expect.stringContaining(
          "O pagamento será combinado diretamente com o hotel, que entrará em contato com você."
        ),
        html: expect.stringContaining("Nunca enviaremos pedido de dados de cartão por e-mail."),
      })
    );
  });

  it("não inclui dados de cartão no e-mail do hóspede, nem de reservas antigas", async () => {
    await sendGuestReservationEmail(legacyInputWithCardData);

    const email = getSentEmail();

    expectNoCardData(email.text);
    expectNoCardData(email.html);
    expect(email.html).not.toContain("Visa");
  });
});
