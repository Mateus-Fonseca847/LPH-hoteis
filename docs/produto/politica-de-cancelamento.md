# Política de cancelamento

Este documento explica a política de cancelamento da LPH, como o site a
calcula e onde ela aparece para o hóspede. Ele foi escrito para quem nunca
abriu o projeto.

A política foi definida pela direção em 18/12/2026. Ela é **única para todos
os hotéis** e está na versão `lph-2026-12`.

## A tabela

| Cancelamento                                                 | Devolução     |
| ------------------------------------------------------------ | ------------- |
| 6 dias ou mais antes do check-in                             | 100%          |
| 4 ou 5 dias antes                                            | 75%           |
| 1 a 3 dias antes                                             | 50%           |
| No dia do check-in ou depois, ou se o hóspede não comparecer | Sem devolução |

A tarifa do quarto pode estar marcada como não reembolsável
(`RoomRate.refundable = false`). **Na versão `lph-2026-12` essa marcação não
muda a devolução:** a tabela vale para todas as reservas. Veja "Tarifas não
reembolsáveis" abaixo.

## Como os dias são contados

O site conta os dias corridos entre:

- o dia do cancelamento, no horário de Brasília; e
- a data de check-in gravada na reserva.

O check-in é gravado como data de calendário, e essa data já é o dia
escolhido pelo hóspede. Por isso ela não é convertida de fuso.

Exemplo com check-in em 20/12:

| Cancelamento em | Dias antes | Devolução |
| --------------- | ---------- | --------- |
| 14/12           | 6          | 100%      |
| 15/12           | 5          | 75%       |
| 17/12           | 3          | 50%       |
| 19/12           | 1          | 50%       |
| 20/12 ou depois | 0 ou menos | nada      |

Só o dia conta, não a hora. Um cancelamento em 14/12 às 23h30 de Brasília
ainda tem 6 dias, mesmo que em UTC já seja dia 15. Às 00h30 de 15/12, já são
5 dias.

## Arredondamento

O valor a devolver é arredondado **para cima** no centavo, a favor do hóspede:

```text
devolução = teto(valor pago × pontos-base da faixa / 10000)
```

Exemplo: 75% de R$ 0,99 dá 74,25 centavos, e o hóspede recebe R$ 0,75.

Os percentuais ficam em pontos-base, em que 10000 = 100%, e os valores em
centavos inteiros.

## Exemplo em reais

Uma reserva de R$ 1.000 é cancelada com 5 dias de antecedência, e a comissão
do hotel é de 10%:

|                                      | Valor  |
| ------------------------------------ | ------ |
| Hóspede recebe de volta (75%)        | R$ 750 |
| Valor retido                         | R$ 250 |
| Hotel recebe (retido menos comissão) | R$ 225 |
| LPH fica com (10% do retido)         | R$ 25  |

O valor retido se divide pela regra proporcional que já existe. Ela está
explicada em [recebimento e repasse](../pagamentos/recebimento-e-repasse.md).

## Por que a reserva guarda a versão

Cada reserva nova grava dois campos:

- `cancellationPolicyVersion`: a versão aceita pelo hóspede, por exemplo
  `lph-2026-12`;
- `rateRefundableAtBooking`: a marcação "Reembolsável" da tarifa no momento
  da reserva. Quando nenhuma tarifa cobre o período e o preço vem do quarto,
  o campo é gravado como `true`, porque nenhuma tarifa foi marcada como não
  reembolsável.

O cálculo usa **só esses dados gravados**, nunca a tarifa ou a política
atuais. Assim, mudar uma tarifa ou criar uma política nova não altera o que
foi combinado em reservas já feitas.

As reservas anteriores à política ficam com os dois campos nulos. Para elas,
o cálculo responde "sem política registrada", e cada caso é decidido
manualmente.

## Onde o hóspede vê a política

O trabalho foi dividido em dois PRs. O C1a traz a regra, a gravação na
reserva e os e-mails. O C1b traz a exibição no site e o novo padrão do
formulário do admin.

- **Revisão da reserva:** na etapa "Envio ao hotel", antes do botão de envio,
  aparece a tabela (C1b).
- **Página do hotel:** uma seção "Política de cancelamento" em destaque. A
  pergunta frequente sobre cancelamento responde com a regra da LPH (C1b).
- **E-mails de confirmação:** os e-mails ao hóspede e ao hotel trazem a
  tabela e a versão (C1a).

Os textos de "Políticas" que cada hotel cadastrou continuam no banco, mas a
página deixa de mostrar, a partir do C1b, os que têm "cancelamento" no título, porque eles
contradizem a regra única. Nos dados de exemplo do código, todos os hotéis
têm um texto desses, com prazos de 48 horas a 10 dias:

| Fonte                                 | Hotéis com texto próprio de cancelamento |
| ------------------------------------- | ---------------------------------------- |
| `src/data/hotels.ts`                  | 13 de 13                                 |
| `prisma/seed.cjs`                     | 5 de 5                                   |
| `scripts/seed-public-test-hotels.cjs` | 5 de 5                                   |

## Tarifas não reembolsáveis

A regra "tarifa não reembolsável não devolve nada, em qualquer prazo" já
existe no código, mas está **desligada** na versão `lph-2026-12`. A própria
definição da versão diz isso, com `honorsNonRefundableRates: false`.

Há dois motivos para isso:

1. Até agora nenhum código lia a marcação "Reembolsável". Ela nascia
   desmarcada no banco e no formulário do admin, então muitas tarifas podem
   estar como não reembolsáveis sem que o hotel tenha decidido isso.
2. O hóspede não escolhe a tarifa: o site usa a mais barata que cobre o
   período.

A partir do C1b, o formulário do admin cria tarifas **novas** já
marcadas como reembolsáveis. As tarifas existentes não mudaram.

A regra entra numa versão futura da política, depois de duas coisas:

- confirmar as marcações das tarifas com os hotéis;
- permitir que o hóspede escolha a tarifa.

Na revisão da reserva, o aviso "Atenção: esta tarifa não é reembolsável" só
aparece quando a versão aplicar a regra. Mesmo assim, toda reserva nova já
grava a marcação da tarifa, para a versão futura poder usá-la.

Para saber quantas tarifas ativas estão marcadas como não reembolsáveis,
rode esta consulta, que mostra só a contagem:

```sql
SELECT count(*) AS tarifas_ativas_nao_reembolsaveis
FROM "RoomRate"
WHERE "isActive" = true
  AND "refundable" = false;
```

## Como mudar a política no futuro

1. Em `src/lib/cancellation-policy.ts`, crie uma **nova** versão com outro
   identificador, por exemplo `lph-2027-06`, com as faixas, os textos e se
   ela aplica a regra de tarifa não reembolsável.
2. Acrescente essa versão ao registro `CANCELLATION_POLICIES` e aponte
   `CURRENT_CANCELLATION_POLICY_VERSION` para ela.
3. **Nunca edite uma versão que já foi usada.** As reservas antigas guardam o
   identificador e continuam sendo calculadas pela regra que o hóspede aceitou.

## Ordem de deploy

A migration `20261218150000_politica_de_cancelamento` só acrescenta duas
colunas, ambas podendo ser nulas, a `Reservation`. Por isso ela roda
**antes** do código:

- o código antigo ignora as colunas novas;
- o código novo precisa delas para gravar a reserva.

Se o P2b, que traz a migration `20261218130000_extrato_de_repasse`, ainda não
tiver sido aplicado, siga a ordem dele primeiro. As migrations são aplicadas
em ordem de data.

O build da Vercel não roda migrations. Você roda à mão, primeiro no Preview e
depois em produção.

1. Abra o PowerShell numa cópia do repositório com a migration nova (a branch
   `staging` atualizada) e instale as dependências:

   ```powershell
   git switch staging
   git pull --ff-only
   npm ci
   ```

2. No console do Neon, copie a string de conexão **direta**, sem `-pooler`
   no host. Use o projeto `lph-preview` no ensaio e o de produção depois.
3. Cole a string quando o PowerShell pedir. Ela não aparece na tela e fica só
   na memória desta janela:

   ```powershell
   $secure = Read-Host "DATABASE_URL (Preview ou PRODUÇÃO, direta)" -AsSecureString
   $env:DATABASE_URL = [System.Net.NetworkCredential]::new("", $secure).Password
   Remove-Variable secure
   ```

4. Confira o host. O comando mostra só o host, nunca o usuário e a senha:

   ```powershell
   ([uri]$env:DATABASE_URL).Host
   ```

   Se não for o banco esperado, ou se tiver `-pooler`, pare e vá ao passo 7.

5. Veja o que está pendente. Este comando só lê:

   ```powershell
   npx prisma migrate status
   ```

   A pendente deve ser `20261218150000_politica_de_cancelamento`, mais a
   `20261218130000_extrato_de_repasse` se o P2b ainda não tiver sido
   aplicado. Se aparecer qualquer outra, pare.

6. Aplique:

   ```powershell
   npx prisma migrate deploy
   ```

7. No fim, com sucesso ou com erro, apague a variável:

   ```powershell
   Remove-Item Env:DATABASE_URL
   ```

8. Faça o deploy do código, primeiro no Preview e depois em produção.

**Rollback:** reverter o PR do código é seguro, porque as colunas novas podem
ficar nulas. A migration não precisa ser desfeita.

## Pendências

- **Revisão jurídica da política**, em especial da regra de tarifa não
  reembolsável, antes de ativá-la numa versão futura.
- O editor de políticas do admin ainda permite cadastrar textos de
  cancelamento por hotel, que a página não exibe mais.
- O reenvio do e-mail pelo admin e a confirmação pela reconciliação do
  Mercado Pago ainda montam o e-mail sem a versão. Nesses envios, a política
  não aparece.
- Executar o reembolso, o botão de cancelamento e o cálculo no admin ficam
  para o P6. O checkout fica para o P3.
- Confirmar as marcações "Reembolsável" das tarifas com os hotéis e permitir
  que o hóspede escolha a tarifa.
