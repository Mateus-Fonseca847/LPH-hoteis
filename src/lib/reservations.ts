import { sendTransactionalEmail } from "@/lib/email";
import { ValidationError } from "@/lib/errors/app-error";
import { formatPriceInBRL } from "@/lib/stay-query";
import { isValidHotelContactEmail } from "@/lib/validations/hotel";

export type ReservationEmailInput = {
  hotelEmail: string;
  hotelName: string;
  roomName: string;
  guestName: string;
  guestEmail: string;
  guestPhone: string;
  guestDocument?: string;
  checkIn: Date;
  checkOut: Date;
  adults: number;
  children: number;
  nights: number;
  nightlyPriceCents: number;
  totalPriceCents: number;
  reservationId: string;
};

const HOTEL_PAYMENT_NOTE =
  "O pagamento deve ser combinado diretamente com o hóspede. O site não coleta dados de cartão.";
const GUEST_PAYMENT_NOTE =
  "O pagamento será combinado diretamente com o hotel, que entrará em contato com você. Nunca enviaremos pedido de dados de cartão por e-mail.";

function formatDate(date: Date) {
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function buildReservationEmailLines(input: ReservationEmailInput) {
  return [
    `Reserva: ${input.reservationId}`,
    `Hotel: ${input.hotelName}`,
    `Quarto: ${input.roomName}`,
    "",
    "Hóspede",
    `Nome: ${input.guestName}`,
    `E-mail: ${input.guestEmail}`,
    `Telefone: ${input.guestPhone}`,
    ...(input.guestDocument ? [`Documento: ${input.guestDocument}`] : []),
    "",
    "Estadia",
    `Check-in: ${formatDate(input.checkIn)}`,
    `Check-out: ${formatDate(input.checkOut)}`,
    `Noites: ${input.nights}`,
    `Viajantes: ${input.adults} adulto(s) e ${input.children} criança(s)`,
    `Valor por noite: ${formatPriceInBRL(input.nightlyPriceCents)}`,
    `Valor total: ${formatPriceInBRL(input.totalPriceCents)}`,
  ];
}

function buildReservationEmailHtml(input: ReservationEmailInput, intro: string) {
  const rows = [
    ["Reserva", input.reservationId],
    ["Hotel", input.hotelName],
    ["Quarto", input.roomName],
    ["Hóspede", input.guestName],
    ["E-mail", input.guestEmail],
    ["Telefone", input.guestPhone],
    ...(input.guestDocument ? ([["Documento", input.guestDocument]] as const) : []),
    ["Check-in", formatDate(input.checkIn)],
    ["Check-out", formatDate(input.checkOut)],
    ["Noites", String(input.nights)],
    ["Viajantes", `${input.adults} adulto(s) e ${input.children} criança(s)`],
    ["Valor por noite", formatPriceInBRL(input.nightlyPriceCents)],
    ["Valor total", formatPriceInBRL(input.totalPriceCents)],
  ];

  return `
    <p>${escapeHtml(intro)}</p>
    <table cellpadding="8" cellspacing="0" style="border-collapse: collapse;">
      ${rows
        .map(
          ([label, value]) => `
            <tr>
              <td style="border: 1px solid #e5e7eb; font-weight: 700;">${escapeHtml(label)}</td>
              <td style="border: 1px solid #e5e7eb;">${escapeHtml(value)}</td>
            </tr>
          `
        )
        .join("")}
    </table>
  `;
}

export async function sendHotelReservationEmail(input: ReservationEmailInput) {
  if (!isValidHotelContactEmail(input.hotelEmail)) {
    throw new ValidationError(
      "Este hotel precisa de um e-mail de contato valido antes de receber reservas."
    );
  }

  await sendTransactionalEmail({
    to: input.hotelEmail,
    subject: `Nova solicitação de reserva - ${input.hotelName}`,
    text: [
      "Uma nova solicitação de reserva foi enviada pelo site.",
      HOTEL_PAYMENT_NOTE,
      "",
      ...buildReservationEmailLines(input),
    ].join("\n"),
    html: buildReservationEmailHtml(
      input,
      `Uma nova solicitação de reserva foi enviada pelo site. ${HOTEL_PAYMENT_NOTE}`
    ),
  });
}

export async function sendGuestReservationEmail(input: ReservationEmailInput) {
  await sendTransactionalEmail({
    to: input.guestEmail,
    subject: `Solicitação de reserva recebida - ${input.hotelName}`,
    text: [
      `Olá, ${input.guestName}.`,
      "",
      "Sua solicitação de reserva foi recebida.",
      GUEST_PAYMENT_NOTE,
      "",
      ...buildReservationEmailLines(input),
    ].join("\n"),
    html: buildReservationEmailHtml(
      input,
      `Olá, ${input.guestName}. Sua solicitação de reserva foi recebida. ${GUEST_PAYMENT_NOTE}`
    ),
  });
}
