import {
  type CancellationPolicyRegistry,
  getCancellationPolicyDisplay,
} from "@/lib/cancellation-policy";

type CancellationPolicySummaryProps = {
  /** "review": etapa de revisão da reserva; "hotel-page": seção da página do hotel. */
  context: "review" | "hotel-page";
  policyVersion?: string;
  /** Marcação da tarifa escolhida; o aviso só aparece se a versão aplicar essa regra. */
  rateRefundable?: boolean | null;
  /** Registro de versões; trocado só nos testes. */
  policies?: CancellationPolicyRegistry;
};

export function CancellationPolicySummary(props: CancellationPolicySummaryProps) {
  const display = getCancellationPolicyDisplay(props);
  // Na página do hotel a política é uma seção própria; na revisão, um bloco dentro da etapa.
  const Heading = props.context === "hotel-page" ? "h2" : "h3";
  const headingId = `cancellation-policy-title-${props.context}`;

  return (
    <section
      className={`cancellation-policy cancellation-policy--${props.context}`}
      aria-labelledby={headingId}
      data-policy-version={display.version}
    >
      <Heading id={headingId}>{display.heading}</Heading>
      {display.warning ? (
        <p className="cancellation-policy-warning" role="note">
          <strong>{display.warning.title}</strong> {display.warning.text}
        </p>
      ) : null}
      <p>{display.intro}</p>
      <table className="cancellation-policy-table">
        <thead>
          <tr>
            <th scope="col">Cancelamento</th>
            <th scope="col">Devolução</th>
          </tr>
        </thead>
        <tbody>
          {display.rows.map((row) => (
            <tr key={row.key}>
              <td>{row.label}</td>
              <td>{row.refundLabel}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="cancellation-policy-footnote">{display.footnote}</p>
      {display.note ? <p>{display.note}</p> : null}
    </section>
  );
}
