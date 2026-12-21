export const SITE_NAME = "LPH Hotéis";
export const SITE_TITLE = "LPH Hotéis | Hospedagens selecionadas pelo Brasil";
export const SITE_DESCRIPTION =
  "Encontre hotéis selecionados pela LPH Hotéis, explore experiências pelo Brasil e consulte disponibilidade para sua próxima estadia.";
export const DEFAULT_SOCIAL_IMAGE_PATH = "/opengraph-image";
export const DEFAULT_SOCIAL_IMAGE_ALT =
  "LPH Hotéis - hospedagens selecionadas e experiências pelo Brasil";
export const SITE_KEYWORDS = [
  "LPH Hotéis",
  "hotéis no Brasil",
  "hospedagens selecionadas",
  "consultar disponibilidade",
  "experiências de viagem",
];

// WhatsApp da LPH, só dígitos (DDI + DDD + número). Único lugar com esse número:
// o card de contato dos hotéis e o rodapé usam esta constante.
// Para trocar, veja docs/produto/contato-dos-hoteis.md.
export const LPH_WHATSAPP_NUMBER = "5524981128252";

export function getLphWhatsappUrl(message?: string) {
  const url = `https://wa.me/${LPH_WHATSAPP_NUMBER}`;
  return message ? `${url}?text=${encodeURIComponent(message)}` : url;
}

export function buildLphWhatsappUrlForHotel(hotelName: string) {
  return getLphWhatsappUrl(`Olá! Tenho uma dúvida sobre o ${hotelName}.`);
}

export function getSiteUrl() {
  const configuredUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();

  try {
    return new URL(configuredUrl || "http://localhost:3000");
  } catch {
    return new URL("http://localhost:3000");
  }
}
