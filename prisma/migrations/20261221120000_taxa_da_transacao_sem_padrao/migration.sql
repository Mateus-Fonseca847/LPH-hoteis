-- P2c: toda transação nova precisa informar a taxa de comissão.
-- Rode em produção só depois que o código de P2a, P2b e C1 estiver no ar e criando
-- reservas normalmente: sem o padrão, o código antigo, que não informa a taxa, deixaria
-- de criar transações. As transações existentes já têm valor e não mudam.
ALTER TABLE "PaymentTransaction" ALTER COLUMN "platformFeeBasisPoints" DROP DEFAULT;
