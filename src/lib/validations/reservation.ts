import { z } from "zod";

import { getZodErrorMessage } from "@/lib/errorMessages";
import { getGuestDocumentError, normalizeGuestDocument } from "@/lib/guest-document";

function sanitizeText(value: string) {
  return value
    .replace(/[\u0000-\u001F\u007F]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

const routeIdSchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9_-]{10,191}$/, "Identificador inválido.");

const dateField = (label: string) =>
  z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, `${label} inválida.`);

const guestNameField = z
  .string()
  .transform(sanitizeText)
  .pipe(
    z
      .string()
      .min(3, "Nome deve ter pelo menos 3 caracteres.")
      .max(120, "Nome deve ter no máximo 120 caracteres.")
  );

const guestEmailField = z
  .string()
  .trim()
  .toLowerCase()
  .email("E-mail inválido.")
  .max(180, "E-mail deve ter no maximo 180 caracteres.");

const guestPhoneField = z
  .string()
  .transform(sanitizeText)
  .pipe(
    z
      .string()
      .min(8, "Telefone deve ter pelo menos 8 caracteres.")
      .max(30, "Telefone deve ter no máximo 30 caracteres.")
  );

const guestsField = (label: string, min: number, max: number) =>
  z
    .number({ error: `${label} inválido.` })
    .int(`${label} deve ser inteiro.`)
    .min(min, `${label} deve ser no mínimo ${min}.`)
    .max(max, `${label} deve ser no máximo ${max}.`);

const guestDocumentField = z
  .string()
  .transform(sanitizeText)
  .pipe(
    z
      .string()
      .min(1, "Informe um CPF válido ou um passaporte válido.")
      .max(40, "Documento deve ter no máximo 40 caracteres.")
  )
  .transform((value, context) => {
    const normalizedDocument = normalizeGuestDocument(value);

    if (!normalizedDocument) {
      context.addIssue({
        code: "custom",
        message: getGuestDocumentError(value),
      });

      return z.NEVER;
    }

    return normalizedDocument;
  });

// Campos de cartão que versões antigas do formulário enviavam. O site não aceita dados
// de cartão: o pagamento é combinado diretamente com o hotel.
const CARD_DATA_FIELDS = [
  "paymentMethod",
  "paymentCardBrand",
  "paymentObservation1",
  "paymentObservation2",
  "paymentObservation3",
  "cardNumber",
  "cardExpiry",
  "cardCvv",
  "cvv",
  "expiry",
] as const;

export const CARD_DATA_NOT_ACCEPTED_ERROR =
  "Dados de cartão não são aceitos. O pagamento é combinado diretamente com o hotel.";

function hasCardDataField(payload: unknown) {
  return (
    typeof payload === "object" &&
    payload !== null &&
    CARD_DATA_FIELDS.some((field) => Object.hasOwn(payload, field))
  );
}

export const createReservationPayloadSchema = z
  .object({
    hotelId: routeIdSchema,
    roomId: routeIdSchema,
    guestName: guestNameField,
    guestEmail: guestEmailField,
    guestPhone: guestPhoneField,
    guestDocument: guestDocumentField,
    checkIn: dateField("Check-in"),
    checkOut: dateField("Check-out"),
    adults: guestsField("Adultos", 1, 10),
    children: guestsField("Crianças", 0, 10),
  })
  .strict();

export type CreateReservationPayload = z.infer<typeof createReservationPayloadSchema>;

export function parseCreateReservationPayload(payload: unknown) {
  if (hasCardDataField(payload)) {
    return {
      success: false as const,
      error: CARD_DATA_NOT_ACCEPTED_ERROR,
    };
  }

  const result = createReservationPayloadSchema.safeParse(payload);

  if (!result.success) {
    return {
      success: false as const,
      error: getZodErrorMessage(result.error, "Dados da reserva inválidos."),
    };
  }

  return {
    success: true as const,
    data: result.data,
  };
}
