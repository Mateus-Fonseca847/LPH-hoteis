import { describe, expect, it } from "vitest";

const PRESERVED = ["CI", "DATABASE_URL", "RUN_DATABASE_TESTS"] as const;
const originalPreserved = PRESERVED.map((name) => [name, process.env[name]] as const);

const CLEARED = [
  "PAYMENT_ACCESS_TOKEN",
  "PAYMENT_SECRETS_ENCRYPTION_KEY",
  "MERCADO_PAGO_ACCESS_TOKEN",
  "STRIPE_SECRET_KEY",
  "INTERNAL_API_TOKEN",
  "CRON_SECRET",
] as const;

// Variáveis que chegam do ambiente externo (shell, .env, CI) antes de qualquer teste.
const FROM_OUTSIDE_ENVIRONMENT = [
  "PAYMENT_PROVIDER",
  "PAYMENT_ACCESS_TOKEN",
  "PAYMENT_WEBHOOK_SECRET",
  "PAYMENT_WEBHOOK_URL",
  "MERCADO_PAGO_ACCESS_TOKEN",
  "MERCADO_PAGO_WEBHOOK_SECRET",
  "MERCADO_PAGO_WEBHOOK_URL",
  "MERCADO_PAGO_SANDBOX",
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
  "INTERNAL_API_TOKEN",
  "CRON_SECRET",
  "RESEND_API_KEY",
  "BLOB_READ_WRITE_TOKEN",
] as const;

// Executado na coleta do arquivo, antes do beforeEach global de setup-env.ts:
// simula variáveis já definidas no ambiente quando o Vitest inicia.
for (const name of FROM_OUTSIDE_ENVIRONMENT) {
  process.env[name] = "valor-falso-do-ambiente-externo";
}

describe("variáveis definidas no ambiente antes dos testes", () => {
  it("não chegam aos testes", () => {
    for (const name of FROM_OUTSIDE_ENVIRONMENT) {
      expect(process.env[name], name).toBeUndefined();
    }
  });
});

describe("setup de ambiente dos testes", () => {
  it("permite que um teste defina variáveis de pagamento", () => {
    for (const name of CLEARED) {
      process.env[name] = "valor-falso-de-teste";
    }

    expect(process.env.PAYMENT_ACCESS_TOKEN).toBe("valor-falso-de-teste");
  });

  it("remove as variáveis de pagamento definidas no teste anterior", () => {
    for (const name of CLEARED) {
      expect(process.env[name], name).toBeUndefined();
    }
  });

  it("não altera CI, DATABASE_URL nem RUN_DATABASE_TESTS", () => {
    for (const [name, value] of originalPreserved) {
      expect(process.env[name], name).toBe(value);
    }
  });
});
