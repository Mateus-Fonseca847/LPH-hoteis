# Ambiente de testes

Este guia explica como os testes automatizados (Vitest) lidam com variáveis de ambiente e como rodá-los
localmente do mesmo jeito que o CI.

## Por que os testes são isolados do ambiente

O código de pagamento lê credenciais com uma ordem de precedência. Em `src/lib/payments/config.ts`, por
exemplo, `PAYMENT_ACCESS_TOKEN` vence `MERCADO_PAGO_ACCESS_TOKEN`. Isso é o comportamento correto em
produção, mas cria um problema nos testes: se a máquina que roda a suíte tiver uma dessas variáveis
definida, ela "vaza" para dentro do teste e muda o resultado.

Foi o que aconteceu no CI. O workflow (`.github/workflows/ci.yml`) exporta `PAYMENT_ACCESS_TOKEN`, e o
teste de checkout simulado, que definia apenas `MERCADO_PAGO_ACCESS_TOKEN`, passou a receber o token do
CI no cabeçalho `Authorization` e falhou. Na máquina de quem escreveu o teste ele passava.

Para que a suíte dê o mesmo resultado em qualquer máquina, um setup global apaga as variáveis sensíveis
antes de cada teste. Cada teste declara explicitamente o que precisa.

## Como funciona

- `vitest.config.ts` registra `src/test/setup-env.ts` em `setupFiles`.
- `src/test/setup-env.ts` registra um `beforeEach` que apaga (`delete process.env[nome]`) as variáveis
  listadas abaixo. O ambiente original **não** é restaurado depois do teste: dentro da suíte essas
  variáveis simplesmente não existem, a menos que o próprio teste as defina.
- `src/test/setup-env.test.ts` garante que isso continua funcionando.

### Variáveis apagadas antes de cada teste

Toda variável cujo nome começa com:

- `PAYMENT_` (ex.: `PAYMENT_PROVIDER`, `PAYMENT_ACCESS_TOKEN`, `PAYMENT_WEBHOOK_SECRET`,
  `PAYMENT_WEBHOOK_URL`, `PAYMENT_SECRETS_ENCRYPTION_KEY`)
- `MERCADO_PAGO_` (ex.: `MERCADO_PAGO_ACCESS_TOKEN`, `MERCADO_PAGO_WEBHOOK_SECRET`,
  `MERCADO_PAGO_WEBHOOK_URL`, `MERCADO_PAGO_SANDBOX`)
- `STRIPE_` (ex.: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`)

E também, pelo nome exato:

- `INTERNAL_API_TOKEN`
- `CRON_SECRET`
- `RESEND_API_KEY`
- `BLOB_READ_WRITE_TOKEN`

Variáveis como `CI`, `DATABASE_URL` e `RUN_DATABASE_TESTS` **não** são apagadas.

Para incluir uma nova variável sensível, acrescente o nome (ou o prefixo) em `src/test/setup-env.ts` e
o cubra em `src/test/setup-env.test.ts`.

## Como um teste declara as variáveis de que precisa

Use `vi.stubEnv` no próprio arquivo de teste e desfaça com `vi.unstubAllEnvs` no `afterEach`. Use
sempre valores obviamente falsos e nunca imprima o valor de uma variável no log.

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getPaymentAccessToken } from "@/lib/payments/config";

describe("checkout", () => {
  beforeEach(() => {
    vi.stubEnv("MERCADO_PAGO_ACCESS_TOKEN", "token-fake-de-teste");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("usa o token do Mercado Pago", () => {
    expect(getPaymentAccessToken("mercado_pago")).toBe("token-fake-de-teste");
  });
});
```

Para simular uma variável ausente, não defina nada: o setup já a apagou. Para simular uma variável vazia,
use `vi.stubEnv("NOME", "")`.

## Rodando os testes

```bash
npm ci
npm test
```

`npm test` e `npm run test` executam a mesma suíte (`vitest run`). Outras opções:

```bash
npm run test:watch      # modo interativo
npm run test:coverage   # com relatório de cobertura
npx vitest run src/lib/payments/config.test.ts   # um arquivo só
```

### Testes de banco (`RUN_DATABASE_TESTS`)

Os testes de integração com PostgreSQL (ex.: `src/lib/prisma-migrations.integration.test.ts`) ficam
pulados por padrão. Para rodá-los você precisa de um PostgreSQL acessível em `DATABASE_URL`, com as
migrations aplicadas:

```bash
export DATABASE_URL="postgresql://usuario:senha@localhost:5432/banco_de_teste?schema=public"
npm run prisma:generate
npm run prisma:migrate:deploy
RUN_DATABASE_TESTS=true npm test
```

Use um banco descartável, nunca o de produção.

## Reproduzindo o CI localmente

O CI (`.github/workflows/ci.yml`) roda, nesta ordem: `npm ci`, `npm run prisma:generate`,
`npm run lint`, `npm run prisma:validate`, `npm run prisma:migrate:deploy`, `npm run test` e
`npm run build`, com as variáveis do bloco `env` do workflow. Todos os valores desse bloco são falsos.

Para confirmar que a suíte não depende do seu ambiente, rode-a com e sem as variáveis de pagamento:

```bash
npm test
PAYMENT_ACCESS_TOKEN=a MERCADO_PAGO_ACCESS_TOKEN=b PAYMENT_WEBHOOK_SECRET=c npm test
```

As duas execuções devem dar o mesmo resultado. Para reproduzir também os testes de banco, suba um
PostgreSQL com as credenciais do workflow (por exemplo, com Docker) e use a seção anterior.

Nunca use chaves reais para rodar testes: copie os valores falsos do bloco `env` do workflow.
