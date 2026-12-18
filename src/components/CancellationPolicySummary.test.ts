import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CANCELLATION_POLICIES,
  getCancellationPolicy,
  getCancellationPolicyDisplay,
} from "@/lib/cancellation-policy";

// O Vitest do projeto não transforma JSX; o componente só desenha o que esta função monta,
// e os testes de código-fonte abaixo conferem onde ele aparece.
const TEST_VERSION = "teste-com-tarifa-nao-reembolsavel";
const TEST_POLICIES = {
  ...CANCELLATION_POLICIES,
  [TEST_VERSION]: {
    ...getCancellationPolicy(),
    version: TEST_VERSION,
    honorsNonRefundableRates: true,
  },
};

function readSource(relativePath: string) {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

describe("política de cancelamento exibida ao hóspede", () => {
  it("na revisão mostra a tabela da política lph-2026-12", () => {
    expect(getCancellationPolicyDisplay({ context: "review", rateRefundable: true })).toEqual({
      version: "lph-2026-12",
      heading: "Política de cancelamento",
      intro:
        "Se você cancelar, a devolução do valor pago depende de quantos dias faltam para o check-in:",
      rows: [
        { key: "full", label: "6 dias ou mais antes do check-in", refundLabel: "100%" },
        { key: "partial_75", label: "4 ou 5 dias antes", refundLabel: "75%" },
        { key: "partial_50", label: "1 a 3 dias antes", refundLabel: "50%" },
        {
          key: "none",
          label: "No dia do check-in ou depois, ou se você não comparecer",
          refundLabel: "Sem devolução",
        },
      ],
      footnote:
        "Os dias são contados no horário de Brasília. Esta política vale para todos os hotéis da LPH.",
      warning: null,
      note: null,
    });
  });

  it("na versão lph-2026-12 não há aviso nem frase de tarifa não reembolsável", () => {
    expect(
      getCancellationPolicyDisplay({ context: "review", rateRefundable: false })
    ).toMatchObject({ warning: null, note: null });
    expect(getCancellationPolicyDisplay({ context: "hotel-page" })).toMatchObject({
      warning: null,
      note: null,
    });
  });

  it("com a regra ativada, a revisão destaca o aviso só para tarifa não reembolsável", () => {
    const base = { policyVersion: TEST_VERSION, policies: TEST_POLICIES };

    expect(
      getCancellationPolicyDisplay({ ...base, context: "review", rateRefundable: false }).warning
    ).toEqual({
      title: "Atenção: esta tarifa não é reembolsável.",
      text: "Se você cancelar, em qualquer prazo, o valor pago não será devolvido.",
    });
    expect(
      getCancellationPolicyDisplay({ ...base, context: "review", rateRefundable: true }).warning
    ).toBeNull();
    expect(getCancellationPolicyDisplay({ ...base, context: "hotel-page" }).note).toBe(
      "Tarifas não reembolsáveis não têm devolução em nenhum prazo. Você vê essa informação antes de enviar a solicitação."
    );
  });

  it("o componente desenha título, aviso, tabela, nota de rodapé e frase extra", () => {
    const source = readSource("./CancellationPolicySummary.tsx");

    for (const field of [
      "display.heading",
      "display.warning.title",
      "display.warning.text",
      'role="note"',
      "display.intro",
      "row.label",
      "row.refundLabel",
      "display.footnote",
      "display.note",
    ]) {
      expect(source, field).toContain(field);
    }
  });

  it("o fluxo de reserva mostra a política na etapa de revisão, antes do envio", () => {
    const source = readSource("./BookingFlow.tsx");
    const reviewStart = source.indexOf("<h3>Envio ao hotel</h3>");
    const policyAt = source.indexOf("<CancellationPolicySummary", reviewStart);
    const submitAt = source.indexOf("onClick={handleReservationSubmit}", reviewStart);

    expect(reviewStart).toBeGreaterThan(-1);
    expect(policyAt).toBeGreaterThan(reviewStart);
    expect(policyAt).toBeLessThan(submitAt);
    expect(source.slice(policyAt, submitAt)).toContain('context="review"');
    expect(source.slice(policyAt, submitAt)).toContain("selectedPriceEstimate?.refundable");
  });

  it("a página do hotel mostra a seção da LPH e não exibe textos de cancelamento do hotel", () => {
    const source = readSource("../app/hoteis/[slug]/page.tsx");

    expect(source).toContain('<CancellationPolicySummary context="hotel-page" />');
    expect(source).toContain("getCancellationPolicy().summary");
    expect(source).toContain("hotel.policies.filter((policy) => !/cancel/i.test(policy.title))");
    // Todo uso das políticas do hotel passa pelo filtro.
    expect(source.match(/hotel\.policies/g)).toHaveLength(1);
  });
});
