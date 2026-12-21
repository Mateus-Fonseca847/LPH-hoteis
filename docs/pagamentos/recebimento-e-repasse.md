# Recebimento, comissão e repasse aos hotéis

Este documento explica como o dinheiro de uma reserva circula entre o hóspede,
a LPH e o hotel, e onde cada valor fica no banco. Ele foi escrito para quem
nunca abriu o projeto.

Decisão de 18/12/2026: **todo pagamento é recebido na conta Mercado Pago da
LPH**. A LPH fica com a comissão e repassa o restante a cada hotel por meio de
um extrato periódico.

O trabalho foi dividido em dois PRs:

- **P2a**: comissão por hotel e por transação, taxa do Mercado Pago,
  reembolso e marcação de dados de teste.
- **P2b**: tabelas do extrato de repasse e a função que monta o extrato.

Checkout, webhook, telas do painel e o registro do repasse pela interface
ficam para os passos seguintes.

## O fluxo completo

1. **Reserva.** O hóspede escolhe o quarto e as datas. O sistema cria a
   reserva (`Reservation`) e uma transação financeira (`PaymentTransaction`)
   com o valor bruto e a comissão calculada naquele momento.
2. **Checkout.** O hóspede paga no checkout hospedado do Mercado Pago. Esta
   parte vem num passo futuro; hoje o fluxo público grava o pagamento como
   `manual`.
3. **Pagamento na conta da LPH.** O dinheiro entra na conta Mercado Pago da
   LPH, não na do hotel. O Mercado Pago cobra a taxa dele, que a LPH paga.
4. **Comissão.** A LPH fica com a comissão sobre o valor bruto: 10% por
   padrão, configurável por hotel.
5. **Extrato pela data de check-in.** Um pagamento só entra no repasse quando
   chega a data de check-in da reserva, no horário de Brasília. Antes disso
   ele fica "a repassar futuramente" e não aparece em nenhum extrato.
6. **Repasse.** A LPH paga ao hotel o total do extrato e marca o extrato como
   pago.
7. **Reembolso.** Se o hóspede recebe dinheiro de volta, a comissão é
   recalculada sobre o que ficou retido, e o repasse do hotel diminui. Se o
   repasse já tinha sido pago, a diferença vira um ajuste negativo no próximo
   extrato do hotel.

## A fórmula

```text
comissão da LPH   = floor(bruto × pontos-base / 10000)
repasse ao hotel  = bruto − comissão
margem da LPH     = comissão − taxa do Mercado Pago
```

- **Pontos-base:** 1000 pontos-base = 10%; 1250 = 12,5%; 10000 = 100%.
- **Arredondamento:** a comissão é arredondada **para baixo** no centavo, a
  favor do hotel. Por exemplo, 12,5% de R$ 9,99 dá 124,875 centavos, que viram
  124 centavos de comissão; o hotel recebe 875 centavos.
- **Centavos:** todo valor de dinheiro é um número inteiro de centavos.

**Exemplo:** uma reserva de R$ 1.000 com comissão de 10%.

|                                          | Valor                 |
| ---------------------------------------- | --------------------- |
| Hóspede paga                             | R$ 1.000,00           |
| Comissão da LPH                          | R$ 100,00             |
| **Hotel recebe**                         | **R$ 900,00**         |
| Taxa do Mercado Pago (exemplo: R$ 49,90) | sai dos R$ 100 da LPH |
| Margem da LPH                            | R$ 50,10              |

A taxa do Mercado Pago **nunca** reduz o repasse ao hotel.

## Onde cada valor fica no banco

| Campo                                         | O que guarda                                                                                         |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `HotelPaymentSettings.platformFeeBasisPoints` | Comissão atual do hotel. Padrão 1000. Um hotel sem configuração de pagamento usa o padrão.           |
| `PaymentTransaction.platformFeeBasisPoints`   | Taxa usada **nesta** transação. Mudar a taxa do hotel não muda transações já gravadas.               |
| `PaymentTransaction.grossAmountCents`         | Valor bruto pago pelo hóspede.                                                                       |
| `PaymentTransaction.platformFeeCents`         | Comissão da LPH sobre o bruto.                                                                       |
| `PaymentTransaction.hotelNetAmountCents`      | **Valor a repassar ao hotel**: bruto menos comissão. Nenhum outro campo tem esse significado.        |
| `PaymentTransaction.providerFeeCents`         | Taxa do Mercado Pago, quando a API informar. Só serve para calcular a margem da LPH.                 |
| `PaymentTransaction.refundedAmountCents`      | Total já devolvido ao hóspede. Não pode passar do bruto.                                             |
| `PaymentTransaction.refundSettledAmountCents` | Quanto desse reembolso já foi considerado em extratos. Evita descontar o mesmo reembolso duas vezes. |
| `PaymentTransaction.isTestData`               | Transação de teste. Nunca entra em extrato.                                                          |
| `HotelPayout` (P2b)                           | Extrato de repasse de um hotel em um período.                                                        |
| `HotelPayoutAdjustment` (P2b)                 | Ajuste negativo de reembolso lançado num extrato.                                                    |
| `PaymentTransaction.payoutId` (P2b)           | Extrato em que a transação entrou.                                                                   |

O padrão de 10% está num único ponto do código,
`src/lib/finance/platform-fee-default.json`, lido por
`src/lib/finance/platform-fee.ts` e pelo script de dados de teste. O banco
repete o 1000 só no `DEFAULT` de `HotelPaymentSettings.platformFeeBasisPoints`
(e, até a migration do P2b, no de `PaymentTransaction.platformFeeBasisPoints`).

As transações que existiam antes do P2 receberam `platformFeeBasisPoints =
1000`, porque essa era a taxa fixa no código até então. Nenhum valor já
gravado foi recalculado.

## Reembolso

A comissão incide sobre o valor que ficou retido:

```text
valor retido = bruto − reembolsado
comissão     = floor(valor retido × pontos-base / 10000)
repasse      = valor retido − comissão
```

A taxa do Mercado Pago não entra nessa conta.

| Situação                                                   | Retido | Hotel  | LPH   |
| ---------------------------------------------------------- | ------ | ------ | ----- |
| R$ 1.000, reembolso total                                  | R$ 0   | R$ 0   | R$ 0  |
| R$ 500, R$ 200 reembolsados antes do extrato               | R$ 300 | R$ 270 | R$ 30 |
| R$ 1.000 já repassada (R$ 900), R$ 300 reembolsados depois | R$ 700 | R$ 630 | R$ 70 |

No último caso o hotel já recebeu R$ 900, mas o repasse recalculado é
R$ 630. A diferença, **−R$ 270**, entra como ajuste negativo no próximo
extrato do hotel.

Com dois reembolsos parciais em meses diferentes, cada extrato desconta só a
parte nova: o sistema compara o repasse calculado com o reembolso já
considerado (`refundSettledAmountCents`) e o repasse com o reembolso atual.

O percentual devolvido em cancelamentos ainda não foi decidido e fica para o
passo de reembolso.

## O extrato de repasse (P2b)

Um extrato reúne, para um hotel e um período de datas de check-in, as
transações que:

- foram pagas (status `paid`, `partially_refunded` ou `refunded`);
- não são dado de teste;
- têm data de check-in dentro do período e essa data já chegou no horário de
  Brasília;
- ainda não estão em outro extrato pendente ou pago. Uma transação de um
  extrato cancelado volta a ficar disponível.

Também entram os ajustes negativos de reembolsos feitos depois de um extrato
pago, em qualquer data.

**A data de check-in.** O check-in é gravado como data de calendário à
meia-noite UTC: o dia 20/12 vira `2026-12-20T00:00Z`. Essa data já é o dia
escolhido pelo hóspede, no horário de Brasília. Por isso o extrato usa a data
gravada, sem converter de fuso, porque a conversão voltaria um dia. O fuso de
São Paulo só define qual é o dia de hoje. Às 23h30 do dia 19 em Brasília, o
check-in do dia 20 ainda é futuro, mesmo com o UTC já marcando o dia 20.

**Exemplo.** Hotel A, período de 01/12 a 15/12, comissão de 10%:

| Transação | Situação                                                             | Entra?               | Repasse |
| --------- | -------------------------------------------------------------------- | -------------------- | ------- |
| T1        | R$ 1.000, check-in 05/12, paga                                       | sim                  | R$ 900  |
| T2        | R$ 500, check-in 14/12, R$ 200 reembolsados antes do extrato         | sim                  | R$ 270  |
| T3        | R$ 800, check-in 20/12                                               | não: check-in futuro | —       |
| T4        | dado de teste                                                        | não                  | —       |
| T0        | R$ 1.000 do extrato de novembro, já pago; R$ 300 reembolsados depois | ajuste               | −R$ 270 |

| Total                     | Valor                                 |
| ------------------------- | ------------------------------------- |
| Bruto                     | R$ 1.500                              |
| Comissão (sobre o retido) | R$ 130                                |
| Ajustes de reembolso      | −R$ 470 (R$ 200 de T2 e R$ 270 de T0) |
| **Repasse**               | **R$ 900**                            |

`repasse = bruto − comissão + ajustes de reembolso`. A soma das taxas do
Mercado Pago aparece no extrato só como informação.

**Um extrato pode fechar negativo.** Isso acontece quando os ajustes de
reembolso passam do que o hotel tem a receber no período. Nesse caso o hotel
deve à LPH.

**Estados do extrato:**

- `pending`: montado e ainda não pago. Funciona como rascunho: para refazer,
  cancele e monte de novo.
- `paid`: repasse feito. Guarda a data, quem marcou como pago e uma
  referência curta, como o identificador do Pix. Nunca guarda dado bancário.
- `cancelled`: descartado. As transações voltam a ficar disponíveis.

**Remarcação.**

- Antes de a transação entrar em um extrato, vale a nova data de check-in.
- Depois que ela entra em um extrato pendente ou pago, só a data pode mudar.
  A transação continua no mesmo extrato, e uma remarcação que muda o valor é
  recusada.

## Dados de teste

Quando `MERCADO_PAGO_SANDBOX=true`, toda transação criada ou atualizada recebe
`isTestData = true`. Isso vale para o Preview, onde nenhum dinheiro real passa
pela conta da LPH. Em produção o campo não é mexido: nada é marcado e nada é
desmarcado. Transações de teste nunca entram em extrato, e o painel financeiro
já mostra um aviso quando existem.

## Ordem de deploy em produção

P2a, P2b e C1 (a política de cancelamento) vão para produção juntos, em três
etapas:

| Etapa | O que roda                              | Migrations                                                                                                                       |
| ----- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| (a)   | Migrations de P2a, P2b e C1a            | `20261218120000_comissao_por_hotel_e_reembolso`, `20261218130000_extrato_de_repasse` e `20261218150000_politica_de_cancelamento` |
| (b)   | Deploy do código de P2a, P2b, C1a e C1b | nenhuma                                                                                                                          |
| (c)   | Migration do P2c                        | a que tira o `DEFAULT 1000` de `PaymentTransaction.platformFeeBasisPoints`                                                       |

Por que nessa ordem:

- **As migrations da etapa (a) só acrescentam.** O código antigo continua
  funcionando: ele ignora as colunas e tabelas novas e, ao criar uma
  transação, recebe do banco a taxa padrão de 1000.
- **O código novo não roda sem elas.** Ele grava colunas que só passam a
  existir com essas migrations.
- **O P2c é a única mudança que quebraria o código antigo.** Sem o
  `DEFAULT 1000`, o banco deixa de completar a taxa, e o código antigo, que
  não a informa, deixaria de criar transações. Por isso o P2c é um PR
  separado e **só roda em produção depois que o código de P2a, P2b e C1
  estiver no ar e criando reservas normalmente**.

O build da Vercel não roda migrations. Você roda à mão, como descrito abaixo.
O procedimento do C1a é o mesmo e está em
[política de cancelamento](../produto/politica-de-cancelamento.md).

### 1. Contagens antes de começar

No console do Neon, abra o projeto e o **SQL Editor**. As consultas abaixo
mostram só números, nunca valores.

Transações que violariam os CHECKs novos (bruto negativo):

```sql
SELECT count(*) AS transacoes_com_bruto_negativo
FROM "PaymentTransaction"
WHERE "grossAmountCents" < 0;
```

**Se o resultado não for zero, pare.** A migration falharia, e é preciso
entender de onde vieram essas linhas antes de seguir.

Dados sensíveis sem criptografia em `HotelPaymentSettings` (veja
"Pendências"):

```sql
SELECT
  count(*) FILTER (WHERE "pixKey" IS NOT NULL AND "pixKey" <> '') AS linhas_com_chave_pix,
  count(*) FILTER (WHERE "payoutDocument" IS NOT NULL AND "payoutDocument" <> '') AS linhas_com_documento
FROM "HotelPaymentSettings";
```

Anote os números. Eles não impedem a migration.

### 2. Etapa (a) no Preview (Neon, projeto `lph-preview`)

1. Abra o PowerShell numa cópia do repositório com as migrations da etapa (a)
   (a branch `staging` atualizada) e instale as dependências:

   ```powershell
   git switch staging
   git pull --ff-only
   npm ci
   ```

   O `npx prisma migrate deploy` aplica **todas** as migrations pendentes da
   cópia. Se o P2c já tiver sido mergeado em `staging`, a migration dele
   rodaria junto, antes do código novo. Nesse caso, use o commit de antes do
   P2c:

   ```powershell
   git log --oneline -- prisma/migrations
   git switch --detach <commit anterior ao do P2c>
   npm ci
   ```

   Depois da etapa, volte com `git switch staging`.

2. No console do Neon, abra o projeto **lph-preview**, clique em **Connect**
   e copie a string de conexão **direta**, sem _pooling_. O host não pode ter
   `-pooler`.

3. Cole a string quando o PowerShell pedir. Ela não aparece na tela e fica só
   na memória desta janela:

   ```powershell
   $secure = Read-Host "DATABASE_URL do lph-preview" -AsSecureString
   $env:DATABASE_URL = [System.Net.NetworkCredential]::new("", $secure).Password
   Remove-Variable secure
   ```

4. Confira o host. O comando mostra só o host, nunca o usuário e a senha:

   ```powershell
   ([uri]$env:DATABASE_URL).Host
   ```

   Se não for o host do `lph-preview`, ou se tiver `-pooler`, pare e vá ao
   passo 7.

5. Veja o que está pendente. Este comando só lê:

   ```powershell
   npx prisma migrate status
   ```

   As pendentes devem ser exatamente estas três, nesta ordem:
   `20261218120000_comissao_por_hotel_e_reembolso`,
   `20261218130000_extrato_de_repasse` e
   `20261218150000_politica_de_cancelamento`. A migration do P2c **não pode**
   aparecer: se aparecer, a cópia do repositório está à frente do esperado.
   Pare e descubra o motivo.

6. Aplique as migrations:

   ```powershell
   npx prisma migrate deploy
   ```

7. No fim, com sucesso ou com erro, apague a variável:

   ```powershell
   Remove-Item Env:DATABASE_URL
   ```

8. Confira que o Preview atual, ainda com o código antigo, cria uma reserva de
   teste normalmente. Depois faça o deploy do código (etapa b) no Preview e
   repita.

### 3. Etapa (a) em produção

1. Rode as contagens do item 1 no projeto de **produção**. Se a primeira não
   der zero, pare.
2. Repita os passos 1 a 7 do item 2 com a string do projeto **de produção**,
   conexão **direta**, e um prompt que deixe claro onde você está:

   ```powershell
   $secure = Read-Host "DATABASE_URL de PRODUÇÃO (direta, sem -pooler)" -AsSecureString
   $env:DATABASE_URL = [System.Net.NetworkCredential]::new("", $secure).Password
   Remove-Variable secure
   ([uri]$env:DATABASE_URL).Host
   npx prisma migrate status
   ```

   Confira o host com atenção redobrada **antes** de rodar
   `npx prisma migrate deploy`. Em seguida rode `Remove-Item Env:DATABASE_URL`.

3. Só depois das migrations, promova para produção o código de P2a, P2b, C1a
   e C1b (etapa b).

Cada migration com mais de um comando roda dentro de uma transação
(`BEGIN`/`COMMIT` no próprio arquivo): ou tudo é aplicado, ou nada muda. Se
der erro, o Prisma marca a migration como falha e para. Não tente de novo
antes de entender o erro.

### 4. Etapa (c): a migration do P2c

A migration `20261221120000_taxa_da_transacao_sem_padrao` tira o
`DEFAULT 1000` de `PaymentTransaction.platformFeeBasisPoints`. A partir dela,
o banco não completa mais a taxa, e o código antigo, que não a informa,
deixaria de criar transações.

**O P2c só roda em produção depois que o código de P2a, P2b e C1 estiver no
ar e criando reservas normalmente.** Antes de começar:

1. Confira na Vercel que o deploy de produção em uso inclui os PRs de P2a,
   P2b, C1a e C1b.
2. Confira que reservas novas foram criadas depois desse deploy. Esta
   consulta, no SQL Editor do Neon, mostra só números:

   ```sql
   SELECT
     count(*) AS reservas_com_politica,
     max("createdAt") AS ultima_reserva_com_politica
   FROM "Reservation"
   WHERE "cancellationPolicyVersion" IS NOT NULL;
   ```

   `cancellationPolicyVersion` só é preenchida pelo código novo. Se a
   contagem for zero, o código novo ainda não criou nenhuma reserva: pare e
   espere. Faça uma reserva de teste se precisar.

Depois, rode a migration com o procedimento do item 2, primeiro no Preview e
depois em produção, a partir da branch `staging` atualizada. No
`npx prisma migrate status`, a única pendente deve ser
`20261221120000_taxa_da_transacao_sem_padrao`. Por fim, crie uma reserva de
teste no Preview e confira que ela é gravada normalmente.

## Rollback

- **Código:** antes do P2c, reverter o código de P2a, P2b ou C1 é seguro. O
  código antigo volta a criar transações, que recebem a taxa padrão do banco.
- **Depois do P2c,** antes de voltar a um código anterior ao P2a, restaure o
  padrão:

  ```sql
  ALTER TABLE "PaymentTransaction" ALTER COLUMN "platformFeeBasisPoints" SET DEFAULT 1000;
  ```

  Reverter só o código de P2b ou C1 não exige isso, porque o código do P2a
  já informa a taxa.

- **Migration:** não precisa ser desfeita. As colunas novas não atrapalham o
  código antigo, e nenhum dado existente foi alterado.

## Pendências

- **`pixKey` e `payoutDocument`, em `HotelPaymentSettings`, guardam dado
  sensível em texto puro.** Hoje nenhum código usa essas colunas. Elas não
  foram tocadas no P2 e ficam para o passo da chave Pix dos hotéis, que terá
  criptografia e permissão de `super_admin`. A contagem do item 1 mostra
  quantas linhas têm esses campos preenchidos.
- Preencher `providerFeeCents` e `refundedAmountCents` a partir da API do
  Mercado Pago: passo do webhook e da reconciliação.
- Decidir o percentual devolvido em cancelamentos: passo de reembolso.
- Gravar extratos, marcá-los como pagos e mostrá-los no painel: passos
  seguintes. A função do P2b só monta o extrato, sem gravar nada.
