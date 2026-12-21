-- C1: política de cancelamento registrada na reserva.
-- Só acréscimo: as reservas existentes ficam com as duas colunas nulas
-- ("anteriores à política").
ALTER TABLE "Reservation"
  ADD COLUMN "cancellationPolicyVersion" TEXT,
  ADD COLUMN "rateRefundableAtBooking" BOOLEAN;
