/**
 * Política de cancelamento única da LPH. Cada versão é um dado: as faixas, os textos e se a
 * regra de tarifa não reembolsável vale. A reserva guarda a versão aceita, e o cálculo usa
 * sempre a versão gravada; uma política nova entra como nova versão, sem mudar as antigas.
 */

const BASIS_POINTS = 10000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const BUSINESS_TIME_ZONE = "America/Sao_Paulo";

export type CancellationTierBand = "full" | "partial_75" | "partial_50" | "none";
export type CancellationBand = CancellationTierBand | "non_refundable_rate";

export type CancellationPolicyTier = {
  /** Menor número de dias antes do check-in em que a faixa vale. */
  minDaysBeforeCheckIn: number;
  refundBasisPoints: number;
  band: CancellationTierBand;
  /** Texto da coluna "Cancelamento". */
  label: string;
  /** Texto da coluna "Devolução". */
  refundLabel: string;
};

export type CancellationPolicyDefinition = {
  version: string;
  /** Faixas em ordem decrescente de dias; a última cobre qualquer prazo menor. */
  tiers: readonly CancellationPolicyTier[];
  /**
   * Se true, reserva com tarifa não reembolsável não recebe devolução em nenhum prazo.
   * Se false, a marcação da tarifa é gravada, mas as faixas valem para todas as reservas.
   */
  honorsNonRefundableRates: boolean;
  /** Resumo em uma frase, usado no FAQ da página do hotel. */
  summary: string;
};

export const CANCELLATION_POLICY_INTRO =
  "Se você cancelar, a devolução do valor pago depende de quantos dias faltam para o check-in:";
export const CANCELLATION_POLICY_FOOTNOTE =
  "Os dias são contados no horário de Brasília. Esta política vale para todos os hotéis da LPH.";
export const NON_REFUNDABLE_RATE_WARNING_TITLE = "Atenção: esta tarifa não é reembolsável.";
export const NON_REFUNDABLE_RATE_WARNING_TEXT =
  "Se você cancelar, em qualquer prazo, o valor pago não será devolvido.";
export const NON_REFUNDABLE_RATES_HOTEL_PAGE_NOTE =
  "Tarifas não reembolsáveis não têm devolução em nenhum prazo. Você vê essa informação antes de enviar a solicitação.";
export const NON_REFUNDABLE_RATE_EMAIL_LINE =
  "Tarifa não reembolsável: o valor pago não é devolvido em nenhum prazo.";

const LPH_2026_12: CancellationPolicyDefinition = {
  version: "lph-2026-12",
  tiers: [
    {
      minDaysBeforeCheckIn: 6,
      refundBasisPoints: 10000,
      band: "full",
      label: "6 dias ou mais antes do check-in",
      refundLabel: "100%",
    },
    {
      minDaysBeforeCheckIn: 4,
      refundBasisPoints: 7500,
      band: "partial_75",
      label: "4 ou 5 dias antes",
      refundLabel: "75%",
    },
    {
      minDaysBeforeCheckIn: 1,
      refundBasisPoints: 5000,
      band: "partial_50",
      label: "1 a 3 dias antes",
      refundLabel: "50%",
    },
    {
      minDaysBeforeCheckIn: Number.NEGATIVE_INFINITY,
      refundBasisPoints: 0,
      band: "none",
      label: "No dia do check-in ou depois, ou se você não comparecer",
      refundLabel: "Sem devolução",
    },
  ],
  // Decisão de 18/12/2026: a regra de tarifa não reembolsável só entra numa versão futura,
  // depois de confirmar as marcações com os hotéis e de o hóspede poder escolher a tarifa.
  honorsNonRefundableRates: false,
  summary:
    "A LPH tem uma política de cancelamento única para todos os hotéis: devolução de 100% com 6 dias ou mais de antecedência, 75% com 4 ou 5 dias, 50% com 1 a 3 dias e nenhuma devolução no dia do check-in ou depois.",
};

export const CURRENT_CANCELLATION_POLICY_VERSION = LPH_2026_12.version;

export type CancellationPolicyRegistry = Readonly<Record<string, CancellationPolicyDefinition>>;

export const CANCELLATION_POLICIES: CancellationPolicyRegistry = {
  [LPH_2026_12.version]: LPH_2026_12,
};

export function getCancellationPolicy(
  version: string = CURRENT_CANCELLATION_POLICY_VERSION,
  policies: CancellationPolicyRegistry = CANCELLATION_POLICIES
) {
  const policy = policies[version];

  if (!policy) {
    throw new Error(`Versão de política de cancelamento desconhecida: ${version}.`);
  }

  return policy;
}

/** Aviso de tarifa não reembolsável só aparece quando a versão aplica essa regra. */
export function shouldWarnNonRefundableRate(
  policy: CancellationPolicyDefinition,
  rateRefundable: boolean | null | undefined
) {
  return policy.honorsNonRefundableRates && rateRefundable === false;
}

export type CancellationPolicyDisplay = {
  version: string;
  heading: string;
  intro: string;
  rows: Array<{ key: string; label: string; refundLabel: string }>;
  footnote: string;
  /** Aviso destacado da revisão: só quando a versão aplica a regra e a tarifa não reembolsa. */
  warning: { title: string; text: string } | null;
  /** Frase extra da página do hotel: só quando a versão aplica a regra. */
  note: string | null;
};

/** Conteúdo exibido ao hóspede na revisão da reserva ou na página do hotel. */
export function getCancellationPolicyDisplay({
  context,
  policyVersion = CURRENT_CANCELLATION_POLICY_VERSION,
  rateRefundable,
  policies = CANCELLATION_POLICIES,
}: {
  context: "review" | "hotel-page";
  policyVersion?: string;
  rateRefundable?: boolean | null;
  policies?: CancellationPolicyRegistry;
}): CancellationPolicyDisplay {
  const policy = getCancellationPolicy(policyVersion, policies);

  return {
    version: policy.version,
    heading: "Política de cancelamento",
    intro: CANCELLATION_POLICY_INTRO,
    rows: policy.tiers.map((tier) => ({
      key: tier.band,
      label: tier.label,
      refundLabel: tier.refundLabel,
    })),
    footnote: CANCELLATION_POLICY_FOOTNOTE,
    warning:
      context === "review" && shouldWarnNonRefundableRate(policy, rateRefundable)
        ? { title: NON_REFUNDABLE_RATE_WARNING_TITLE, text: NON_REFUNDABLE_RATE_WARNING_TEXT }
        : null,
    note:
      context === "hotel-page" && policy.honorsNonRefundableRates
        ? NON_REFUNDABLE_RATES_HOTEL_PAGE_NOTE
        : null,
  };
}

export type CancellationRefundInput = {
  paidAmountCents: number;
  /** Check-in gravado na reserva: data de calendário à meia-noite UTC. */
  checkIn: Date;
  cancelledAt: Date;
  /** Reservation.cancellationPolicyVersion; nula nas reservas anteriores à política. */
  policyVersion: string | null;
  /** Reservation.rateRefundableAtBooking. */
  rateRefundableAtBooking: boolean | null;
};

export type CancellationRefundResult =
  | { status: "no_policy" }
  | {
      status: "calculated";
      policyVersion: string;
      daysBeforeCheckIn: number;
      band: CancellationBand;
      refundBasisPoints: number;
      refundAmountCents: number;
    };

function getSaoPauloDateOnly(instant: Date) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: BUSINESS_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

/**
 * Dias corridos entre o dia do cancelamento (horário de Brasília) e a data de check-in gravada.
 * O check-in já é a data de negócio escolhida pelo hóspede; convertê-lo de fuso voltaria um dia.
 */
export function countDaysBeforeCheckIn(checkIn: Date, cancelledAt: Date) {
  const checkInDay = Date.parse(`${checkIn.toISOString().slice(0, 10)}T00:00:00Z`);
  const cancelledDay = Date.parse(`${getSaoPauloDateOnly(cancelledAt)}T00:00:00Z`);

  return Math.round((checkInDay - cancelledDay) / MS_PER_DAY);
}

/**
 * Quanto devolver ao hóspede em um cancelamento. Usa só os dados gravados na reserva (versão e
 * marcação da tarifa), nunca a tarifa ou a política atuais. A devolução é arredondada para cima
 * no centavo, a favor do hóspede. Reserva sem versão volta "no_policy": decisão manual.
 */
export function calculateCancellationRefund(
  input: CancellationRefundInput,
  policies: CancellationPolicyRegistry = CANCELLATION_POLICIES
): CancellationRefundResult {
  if (!Number.isInteger(input.paidAmountCents) || input.paidAmountCents < 0) {
    throw new Error("Valor pago inválido.");
  }

  if (input.policyVersion === null) {
    return { status: "no_policy" };
  }

  const policy = getCancellationPolicy(input.policyVersion, policies);
  const daysBeforeCheckIn = countDaysBeforeCheckIn(input.checkIn, input.cancelledAt);

  if (policy.honorsNonRefundableRates && input.rateRefundableAtBooking === false) {
    return {
      status: "calculated",
      policyVersion: policy.version,
      daysBeforeCheckIn,
      band: "non_refundable_rate",
      refundBasisPoints: 0,
      refundAmountCents: 0,
    };
  }

  const tier = policy.tiers.find(
    (candidate) => daysBeforeCheckIn >= candidate.minDaysBeforeCheckIn
  );

  if (!tier) {
    throw new Error(`A política ${policy.version} não cobre ${daysBeforeCheckIn} dias.`);
  }

  return {
    status: "calculated",
    policyVersion: policy.version,
    daysBeforeCheckIn,
    band: tier.band,
    refundBasisPoints: tier.refundBasisPoints,
    refundAmountCents: Math.ceil((input.paidAmountCents * tier.refundBasisPoints) / BASIS_POINTS),
  };
}

/** Linhas de texto da política para os e-mails. Sem versão, não há política a mostrar. */
export function buildCancellationPolicyLines(
  policyVersion: string | null | undefined,
  rateRefundableAtBooking: boolean | null | undefined,
  policies: CancellationPolicyRegistry = CANCELLATION_POLICIES
) {
  if (!policyVersion) {
    return [];
  }

  const policy = getCancellationPolicy(policyVersion, policies);
  const heading = `Política de cancelamento (versão ${policy.version})`;

  if (shouldWarnNonRefundableRate(policy, rateRefundableAtBooking)) {
    return [heading, NON_REFUNDABLE_RATE_EMAIL_LINE];
  }

  return [
    heading,
    CANCELLATION_POLICY_INTRO,
    ...policy.tiers.map((tier) => `- ${tier.label}: ${tier.refundLabel}`),
    CANCELLATION_POLICY_FOOTNOTE,
  ];
}
