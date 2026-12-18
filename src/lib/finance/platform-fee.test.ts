import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_PLATFORM_FEE_BASIS_POINTS,
  getHotelPlatformFeeBasisPoints,
  getPaymentTransactionCreateTestFlag,
  getPaymentTransactionUpdateTestFlag,
  resolvePaymentTransactionFeeBasisPoints,
} from "@/lib/finance/platform-fee";

function createSettingsClient(platformFeeBasisPoints: number | null) {
  return {
    hotelPaymentSettings: {
      findUnique: vi
        .fn()
        .mockResolvedValue(platformFeeBasisPoints === null ? null : { platformFeeBasisPoints }),
    },
  };
}

describe("taxa de comissão do hotel", () => {
  it("usa a taxa configurada no hotel", async () => {
    const client = createSettingsClient(1250);

    await expect(getHotelPlatformFeeBasisPoints(client as never, "hotel-1")).resolves.toBe(1250);
    expect(client.hotelPaymentSettings.findUnique).toHaveBeenCalledWith({
      where: { hotelId: "hotel-1" },
      select: { platformFeeBasisPoints: true },
    });
  });

  it("hotel sem configuração de pagamento usa o padrão", async () => {
    await expect(
      getHotelPlatformFeeBasisPoints(createSettingsClient(null) as never, "hotel-1")
    ).resolves.toBe(DEFAULT_PLATFORM_FEE_BASIS_POINTS);
  });

  it("transação gravada com 12,5% continua com 12,5% depois que o hotel muda para 10%", async () => {
    const client = createSettingsClient(1000);

    await expect(
      resolvePaymentTransactionFeeBasisPoints(client as never, "hotel-1", {
        platformFeeBasisPoints: 1250,
      })
    ).resolves.toBe(1250);
    expect(client.hotelPaymentSettings.findUnique).not.toHaveBeenCalled();
  });

  it("transação nova usa a taxa atual do hotel", async () => {
    await expect(
      resolvePaymentTransactionFeeBasisPoints(createSettingsClient(1000) as never, "hotel-1", null)
    ).resolves.toBe(1000);
  });
});

describe("dados de teste em sandbox do Mercado Pago", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("em sandbox, toda transação criada ou atualizada é marcada como teste", () => {
    vi.stubEnv("MERCADO_PAGO_SANDBOX", "true");

    expect(getPaymentTransactionCreateTestFlag()).toEqual({ isTestData: true });
    expect(getPaymentTransactionUpdateTestFlag()).toEqual({ isTestData: true });
  });

  it.each(["false", ""])("em produção (MERCADO_PAGO_SANDBOX=%j) não marca", (value) => {
    vi.stubEnv("MERCADO_PAGO_SANDBOX", value);

    expect(getPaymentTransactionCreateTestFlag()).toEqual({ isTestData: false });
    // Na atualização o campo não é tocado: produção nunca desmarca uma transação de teste.
    expect(getPaymentTransactionUpdateTestFlag()).toEqual({});
  });
});
