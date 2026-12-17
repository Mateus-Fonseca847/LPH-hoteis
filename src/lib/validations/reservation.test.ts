import { describe, expect, it } from "vitest";

import {
  CARD_DATA_NOT_ACCEPTED_ERROR,
  parseCreateReservationPayload,
} from "@/lib/validations/reservation";

const validPayload = {
  hotelId: "hotel_123456",
  roomId: "room_1234567",
  guestName: "Maria Silva",
  guestEmail: "maria@example.com",
  guestPhone: "11999999999",
  guestDocument: "AB123456",
  checkIn: "2026-07-10",
  checkOut: "2026-07-12",
  adults: 2,
  children: 1,
};

describe("createReservationPayloadSchema", () => {
  it("normaliza e aceita payload valido de reserva", () => {
    const result = parseCreateReservationPayload({
      ...validPayload,
      guestEmail: " MARIA@EXAMPLE.COM ",
      guestName: "  Maria   Silva  ",
      guestDocument: " ab123456 ",
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.guestEmail).toBe("maria@example.com");
      expect(result.data.guestName).toBe("Maria Silva");
      expect(result.data.guestDocument).toBe("AB123456");
      expect(result.data).not.toHaveProperty("paymentMethod");
      expect(result.data).not.toHaveProperty("paymentCardBrand");
    }
  });

  it("rejeita hóspede e documento inválidos", () => {
    const result = parseCreateReservationPayload({
      ...validPayload,
      guestEmail: "sem-email",
      guestDocument: "11111111111",
    });

    expect(result.success).toBe(false);
  });

  it("rejeita datas fora do formato esperado", () => {
    const result = parseCreateReservationPayload({
      ...validPayload,
      checkIn: "10/07/2026",
    });

    expect(result).toEqual({
      success: false,
      error: "Check-in inválida.",
    });
  });

  it.each([
    ["paymentMethod", "credit_card"],
    ["paymentCardBrand", "visa"],
    ["paymentObservation1", "4111 1111 1111 1111"],
    ["paymentObservation2", "12/30"],
    ["paymentObservation3", "123"],
    ["cardNumber", "4111111111111111"],
    ["cvv", "123"],
    ["expiry", "12/30"],
  ])("recusa o campo de cartão %s com mensagem clara", (field, value) => {
    expect(parseCreateReservationPayload({ ...validPayload, [field]: value })).toEqual({
      success: false,
      error: CARD_DATA_NOT_ACCEPTED_ERROR,
    });
  });

  it("recusa campo de cartão mesmo vazio", () => {
    expect(parseCreateReservationPayload({ ...validPayload, paymentObservation1: "" })).toEqual({
      success: false,
      error: CARD_DATA_NOT_ACCEPTED_ERROR,
    });
  });

  it("continua recusando qualquer outro campo desconhecido", () => {
    expect(parseCreateReservationPayload({ ...validPayload, campoInesperado: "x" }).success).toBe(
      false
    );
  });

  it("rejeita ocupação fora dos limites", () => {
    const result = parseCreateReservationPayload({
      ...validPayload,
      adults: 0,
      children: 11,
    });

    expect(result.success).toBe(false);
  });
});
