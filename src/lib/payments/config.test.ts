import { afterEach, describe, expect, it, vi } from "vitest";

import { ValidationError } from "@/lib/errors/app-error";
import {
  getPaymentAccessToken,
  getPaymentWebhookSecret,
  getPaymentWebhookUrl,
} from "@/lib/payments/config";

const ORIGIN = "https://app.example.test";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("getPaymentAccessToken", () => {
  it("usa o token de override antes de qualquer variável de ambiente", () => {
    vi.stubEnv("PAYMENT_ACCESS_TOKEN", "token-fake-payment");
    vi.stubEnv("MERCADO_PAGO_ACCESS_TOKEN", "token-fake-mercado-pago");

    expect(getPaymentAccessToken("mercado_pago", "token-fake-override")).toBe(
      "token-fake-override"
    );
  });

  it("prefere PAYMENT_ACCESS_TOKEN a MERCADO_PAGO_ACCESS_TOKEN", () => {
    vi.stubEnv("PAYMENT_ACCESS_TOKEN", "token-fake-payment");
    vi.stubEnv("MERCADO_PAGO_ACCESS_TOKEN", "token-fake-mercado-pago");

    expect(getPaymentAccessToken("mercado_pago")).toBe("token-fake-payment");
  });

  it("usa MERCADO_PAGO_ACCESS_TOKEN quando PAYMENT_ACCESS_TOKEN está ausente", () => {
    vi.stubEnv("MERCADO_PAGO_ACCESS_TOKEN", "token-fake-mercado-pago");

    expect(getPaymentAccessToken("mercado_pago")).toBe("token-fake-mercado-pago");
  });

  it.each(["", "   "])("trata valor %j como ausente", (blank) => {
    vi.stubEnv("PAYMENT_ACCESS_TOKEN", blank);
    vi.stubEnv("MERCADO_PAGO_ACCESS_TOKEN", "token-fake-mercado-pago");

    expect(getPaymentAccessToken("mercado_pago", blank)).toBe("token-fake-mercado-pago");
  });

  it("lança ValidationError quando nenhum token está configurado", () => {
    expect(() => getPaymentAccessToken("mercado_pago")).toThrow(ValidationError);
  });

  it("lança ValidationError quando todos os tokens estão vazios", () => {
    vi.stubEnv("PAYMENT_ACCESS_TOKEN", "  ");
    vi.stubEnv("MERCADO_PAGO_ACCESS_TOKEN", "");

    expect(() => getPaymentAccessToken("mercado_pago", " ")).toThrow(ValidationError);
  });
});

describe("getPaymentWebhookSecret", () => {
  it("prefere PAYMENT_WEBHOOK_SECRET a MERCADO_PAGO_WEBHOOK_SECRET", () => {
    vi.stubEnv("PAYMENT_WEBHOOK_SECRET", "segredo-fake-payment");
    vi.stubEnv("MERCADO_PAGO_WEBHOOK_SECRET", "segredo-fake-mercado-pago");

    expect(getPaymentWebhookSecret("mercado_pago")).toBe("segredo-fake-payment");
  });

  it("usa MERCADO_PAGO_WEBHOOK_SECRET quando PAYMENT_WEBHOOK_SECRET está ausente", () => {
    vi.stubEnv("MERCADO_PAGO_WEBHOOK_SECRET", "segredo-fake-mercado-pago");

    expect(getPaymentWebhookSecret("mercado_pago")).toBe("segredo-fake-mercado-pago");
  });

  it.each(["", "   "])("trata valor %j como ausente", (blank) => {
    vi.stubEnv("PAYMENT_WEBHOOK_SECRET", blank);
    vi.stubEnv("MERCADO_PAGO_WEBHOOK_SECRET", "segredo-fake-mercado-pago");

    expect(getPaymentWebhookSecret("mercado_pago")).toBe("segredo-fake-mercado-pago");
  });

  it("lança ValidationError quando nenhum segredo está configurado", () => {
    expect(() => getPaymentWebhookSecret("mercado_pago")).toThrow(ValidationError);
  });
});

describe("getPaymentWebhookUrl", () => {
  it("cai para origin + /api/mercado-pago/webhook sem variáveis", () => {
    expect(getPaymentWebhookUrl("mercado_pago", ORIGIN)).toBe(`${ORIGIN}/api/mercado-pago/webhook`);
  });

  it("prefere PAYMENT_WEBHOOK_URL a MERCADO_PAGO_WEBHOOK_URL", () => {
    vi.stubEnv("PAYMENT_WEBHOOK_URL", "https://payment.example.test/webhook");
    vi.stubEnv("MERCADO_PAGO_WEBHOOK_URL", "https://mercado-pago.example.test/webhook");

    expect(getPaymentWebhookUrl("mercado_pago", ORIGIN)).toBe(
      "https://payment.example.test/webhook"
    );
  });

  it("trata valor só com espaços como ausente", () => {
    vi.stubEnv("PAYMENT_WEBHOOK_URL", "   ");
    vi.stubEnv("MERCADO_PAGO_WEBHOOK_URL", "   ");

    expect(getPaymentWebhookUrl("mercado_pago", ORIGIN)).toBe(`${ORIGIN}/api/mercado-pago/webhook`);
  });
});
