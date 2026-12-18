import { describe, expect, it } from "vitest";

import {
  buildLphWhatsappUrlForHotel,
  getLphWhatsappUrl,
  LPH_WHATSAPP_NUMBER,
} from "@/lib/site-metadata";

describe("WhatsApp da LPH (6b)", () => {
  it("guarda o número só com dígitos", () => {
    expect(LPH_WHATSAPP_NUMBER).toMatch(/^\d{12,13}$/);
  });

  it("monta o link do card com o número da LPH e o nome do hotel codificado", () => {
    const url = new URL(buildLphWhatsappUrlForHotel("Hotel Fictício & Cia"));

    expect(url.origin).toBe("https://wa.me");
    expect(url.pathname).toBe(`/${LPH_WHATSAPP_NUMBER}`);
    expect(url.searchParams.get("text")).toBe(
      "Olá! Tenho uma dúvida sobre o Hotel Fictício & Cia."
    );
    expect(url.search).toContain("Hotel%20Fict%C3%ADcio%20%26%20Cia.");
  });

  it("usa o mesmo número no link sem mensagem do rodapé", () => {
    expect(getLphWhatsappUrl()).toBe(`https://wa.me/${LPH_WHATSAPP_NUMBER}`);
    expect(getLphWhatsappUrl()).toBe("https://wa.me/5524981128252");
  });
});
