import type { Prisma } from "@prisma/client";
import platformFeeDefault from "@/lib/finance/platform-fee-default.json";

export const BASIS_POINTS = 10000;

/**
 * Comissão padrão da LPH sobre o bruto, em pontos-base (1000 = 10%). É o único ponto do
 * código com esse valor: o JSON também é lido pelo scripts/seed-financial-test-data.cjs.
 * O banco repete o 1000 só no DEFAULT de HotelPaymentSettings.platformFeeBasisPoints.
 */
export const DEFAULT_PLATFORM_FEE_BASIS_POINTS: number =
  platformFeeDefault.defaultPlatformFeeBasisPoints;

export function assertValidPlatformFeeBasisPoints(platformFeeBasisPoints: number) {
  if (
    !Number.isInteger(platformFeeBasisPoints) ||
    platformFeeBasisPoints < 0 ||
    platformFeeBasisPoints > BASIS_POINTS
  ) {
    throw new Error("Taxa de comissão inválida: use pontos-base inteiros de 0 a 10000.");
  }
}

type HotelPaymentSettingsReader = Pick<Prisma.TransactionClient, "hotelPaymentSettings">;

/** Taxa atual do hotel; hotel sem configuração de pagamento usa o padrão. */
export async function getHotelPlatformFeeBasisPoints(
  client: HotelPaymentSettingsReader,
  hotelId: string
) {
  const settings = await client.hotelPaymentSettings.findUnique({
    where: {
      hotelId,
    },
    select: {
      platformFeeBasisPoints: true,
    },
  });

  return settings?.platformFeeBasisPoints ?? DEFAULT_PLATFORM_FEE_BASIS_POINTS;
}

/**
 * Taxa para gravar uma transação: a que a transação já tem (retrato do momento em que foi
 * criada) ou, se ainda não existe, a taxa atual do hotel.
 */
export async function resolvePaymentTransactionFeeBasisPoints(
  client: HotelPaymentSettingsReader,
  hotelId: string,
  existingTransaction?: { platformFeeBasisPoints: number } | null
) {
  return (
    existingTransaction?.platformFeeBasisPoints ??
    (await getHotelPlatformFeeBasisPoints(client, hotelId))
  );
}

/** Ambiente de sandbox do Mercado Pago: nenhum dinheiro real passa pela conta da LPH. */
export function isPaymentSandbox() {
  return process.env.MERCADO_PAGO_SANDBOX === "true";
}

/** Em sandbox toda transação criada é dado de teste; em produção, não. */
export function getPaymentTransactionCreateTestFlag() {
  return { isTestData: isPaymentSandbox() };
}

/** Em sandbox toda transação atualizada vira dado de teste; em produção o campo não muda. */
export function getPaymentTransactionUpdateTestFlag(): { isTestData?: true } {
  return isPaymentSandbox() ? { isTestData: true } : {};
}
