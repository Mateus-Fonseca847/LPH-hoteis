import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("AdminReservationDetailPage markup", () => {
  it("mantém apenas status atual, cancelamento e remarcação nas ações operacionais", () => {
    const source = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");

    expect(source).toContain("Ações operacionais");
    expect(source).toContain("prisma.hotelPermission.findMany");
    expect(source).toContain("userId: user.id");
    expect(source).toContain("prisma.reservation.findFirst");
    expect(source).toContain("hotelId: {\n              in: scopedHotelIds");
    expect(source).toContain("notFound()");
    expect(source).toContain("Status atual");
    expect(source).toContain("Novo status do pagamento");
    expect(source).toContain("Motivo da alteração");
    expect(source).toContain("Atualizar pagamento");
    expect(source).toContain('name="operation" value="update-payment-status"');
    expect(source).toContain("Cancelar reserva");
    expect(source).toContain("Remarcar reserva");
    expect(source).not.toContain("Confirmar manualmente");
    expect(source).not.toContain("Marcar pagamento como falho");
    expect(source).not.toContain("Reenviar e-mail de confirmação");
    expect(source).not.toContain("Adicionar observação interna");
  });

  it("não exibe dados de cartão, nem de reservas antigas", () => {
    const source = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");

    for (const field of [
      "paymentObservation1",
      "paymentObservation2",
      "paymentObservation3",
      "paymentCardBrand",
    ]) {
      expect(source, field).not.toContain(field);
    }
    expect(source).not.toMatch(/cvv/i);
    expect(source).not.toContain("Número do cartão");
    expect(source).not.toContain("Data de validade");
    expect(source).toContain("Dados de pagamento não são coletados pelo site.");
    expect(source).toContain('"Combinado com o hotel"');
  });
});
