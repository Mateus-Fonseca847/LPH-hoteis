# Purga dos dados de cartão em produção

Este passo a passo aplica em produção a migration
`20261217120000_remover_dados_cartao`. Ela apaga os dados de cartão que o
formulário antigo gravava em `Reservation` e remove as quatro colunas:

- `paymentObservation1`, `paymentObservation2` e `paymentObservation3` (número, validade e CVV digitados pelo hóspede);
- `paymentCardBrand` (bandeira).

A migration é **destrutiva e irreversível de propósito**: esses dados não
deveriam existir, então não há backup nem caminho de volta para eles.

Regras para todo o procedimento:

- Nunca rode `SELECT` que mostre valores dessas colunas. Use só as consultas de contagem deste documento.
- Nunca cole a string de conexão em arquivo, chat, issue ou commit. Ela entra só pelo `Read-Host`, como descrito abaixo.
- O build da Vercel não roda migrations. Você roda à mão, na ordem abaixo.

## a. Pré-requisito: código novo em produção antes da migration

Antes de começar, confira:

1. O PR que remove as colunas foi mergeado em `staging` e promovido para `main`.
2. O deploy de produção na Vercel terminou com sucesso e está marcado como atual (_Current_).
3. O site e o admin de reservas abrem normalmente nesse deploy.

**Por que a ordem importa:** o código antigo do Prisma lista essas colunas
em toda consulta de reserva. Se as colunas sumirem enquanto o código antigo
ainda está no ar, a lista de reservas, o detalhe no admin, a criação de
reserva e os webhooks de pagamento passam a falhar com "column does not
exist". O código novo não usa as colunas, então funciona antes e depois da
migration.

## b. Ensaio no banco do Preview (Neon, projeto `lph-preview`)

Faça o ensaio primeiro no Preview, que é um banco separado da produção.
Antes, confira que o deploy de Preview já está com o código novo, pela mesma
razão do item a.

1. Abra o PowerShell numa cópia do repositório que já tenha a migration nova
   (por exemplo, a branch `staging` atualizada) e instale as dependências:

   ```powershell
   git switch staging
   git pull --ff-only
   npm ci
   ```

2. No console do Neon, abra o projeto **lph-preview**, clique em
   **Connect** e copie a string de conexão **sem** a opção de _pooling_
   (o host não pode ter `-pooler`).

3. Cole a string quando o PowerShell pedir. Ela fica só na memória desta
   janela, não aparece na tela e não vai para nenhum arquivo:

   ```powershell
   $env:DATABASE_URL = Read-Host "DATABASE_URL do lph-preview"
   ```

4. Confira o host antes de rodar qualquer coisa. O comando mostra só o que
   vem depois do `@` (host, banco e parâmetros), nunca o usuário e a senha:

   ```powershell
   $env:DATABASE_URL.Split('@')[1]
   ```

   Se o host não for o do `lph-preview`, ou se tiver `-pooler`, pare aqui e
   rode o passo 7.

5. Veja o que está pendente. Este comando só lê:

   ```powershell
   npx prisma migrate status
   ```

   A única migration pendente deve ser `20261217120000_remover_dados_cartao`.
   Se aparecerem outras, pare e descubra o motivo antes de seguir.

6. Aplique a migration:

   ```powershell
   npx prisma migrate deploy
   ```

   O `prisma.config.ts` carrega o `.env` da pasta, mas uma variável definida
   na janela do PowerShell tem prioridade. Por isso o passo 4 é obrigatório.

7. No fim, com sucesso ou erro, apague a variável:

   ```powershell
   Remove-Item Env:DATABASE_URL
   ```

8. Faça no Preview as verificações do item e.

## c. Antes de produção: contar o que será apagado

No console do Neon, abra o projeto de **produção** e o **SQL Editor**. Rode
as consultas abaixo. Elas mostram apenas números, nunca os valores.

Reservas com algum dado de cartão:

```sql
SELECT count(*) AS reservas_com_dados_de_cartao
FROM "Reservation"
WHERE "paymentObservation1" IS NOT NULL
   OR "paymentObservation2" IS NOT NULL
   OR "paymentObservation3" IS NOT NULL
   OR "paymentCardBrand" IS NOT NULL;
```

Anote o número. Ele entra no registro do que foi feito.

### Textos livres que podem conter um número de cartão

Pessoas podem ter digitado um número de cartão em campos de texto livre, e
essa migration não mexe nesses campos. A consulta abaixo só conta linhas:

- no motivo das operações do admin (`reason`), procura uma sequência de 13 a
  19 dígitos, com ou sem espaços ou hífens entre eles, no meio do texto;
- no documento do hóspede (`guestDocument`), primeiro remove tudo que não é
  dígito e depois mede quantos dígitos sobram. Assim, um CPF formatado com
  pontos e hífen (11 dígitos) não confunde a regra.

```sql
SELECT
  (SELECT count(*)
   FROM "ReservationOperationLog"
   WHERE "reason" ~ '(\d[ -]?){12,18}\d') AS motivos_com_sequencia_longa,
  (SELECT count(*)
   FROM "Reservation"
   WHERE length(regexp_replace("guestDocument", '\D', '', 'g'))
         BETWEEN 13 AND 19) AS documentos_com_13_a_19_digitos;
```

O telefone do hóspede (`guestPhone`) fica de fora de propósito: um celular
com DDI e DDD já tem 13 dígitos, e a contagem viraria ruído.

- Zero nas duas colunas: nada a fazer.
- Maior que zero: a contagem não prova que há um cartão. Pode ser um número de
  documento longo, um protocolo ou um telefone digitado no campo errado.
  **A limpeza desses textos é uma decisão separada, tomada depois**, e não faz
  parte deste procedimento. Anote os números e siga em frente.

## d. Execução em produção

Use o mesmo método do item b, com estas diferenças:

- No passo 2, copie a string do projeto **de produção** no Neon. Ela tem que
  ser a conexão **direta**, sem `-pooler` no host: migrations precisam de uma
  sessão própria, que o _pooler_ não garante.
- No passo 3, troque o texto do prompt para deixar claro onde você está:

  ```powershell
  $env:DATABASE_URL = Read-Host "DATABASE_URL de PRODUÇÃO (direta, sem -pooler)"
  ```

- No passo 4, confira com atenção redobrada que o host é o de produção.
- Nos passos 5 e 6, rode `npx prisma migrate status` e depois
  `npx prisma migrate deploy`.
- No passo 7, rode `Remove-Item Env:DATABASE_URL` assim que terminar.

A migration roda dentro de uma transação (`BEGIN`/`COMMIT` no próprio
arquivo): ou tudo é aplicado, ou nada muda. Se der erro, o Prisma marca a
migration como falha. Não tente de novo antes de entender o erro.

## e. Verificação

No SQL Editor do Neon (Preview ou produção), confirme que as colunas sumiram.
O resultado esperado é **zero linhas**:

```sql
SELECT column_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'Reservation'
  AND column_name IN (
    'paymentObservation1',
    'paymentObservation2',
    'paymentObservation3',
    'paymentCardBrand'
  );
```

Depois confira o site e o admin:

1. Rode `npx prisma migrate status` (com a variável do item b ou d ainda
   definida) e veja que não há migration pendente.
2. Abra a página de um hotel, entre no fluxo de reserva e avance até a etapa
   "Envio ao hotel", **sem enviar**. Em produção, um envio cria uma reserva
   real e dispara e-mails para o hotel.
3. No admin, abra a lista de reservas e o detalhe de uma reserva antiga. Os
   dois devem abrir sem erro e mostrar "Combinado com o hotel" ou o método de
   pagamento registrado.
4. Nos logs da Vercel, procure erros com `column` ou `does not exist` nos
   minutos seguintes.

## f. Limpeza física opcional: `VACUUM FULL`

No PostgreSQL, nem o `UPDATE` nem o `DROP COLUMN` apagam os bytes do disco
na hora:

- o `UPDATE` grava uma versão nova de cada linha e deixa a versão antiga como
  "morta" até ser limpa;
- o `DROP COLUMN` só marca a coluna como removida; os dados antigos continuam
  dentro das linhas até elas serem reescritas.

O `VACUUM FULL` reescreve a tabela inteira num arquivo novo e descarta o
antigo, e com isso os bytes saem do disco do banco:

```sql
VACUUM FULL "Reservation";
```

- **O que ele bloqueia:** ele trava a tabela `Reservation` por completo
  (leitura e escrita) até terminar. Nesse tempo, ninguém consegue reservar e
  o admin de reservas fica esperando.
- **Quando fazer:** num horário de pouco movimento, por exemplo de
  madrugada. Numa tabela pequena, deve levar segundos.
- **Como rodar:** sozinho no SQL Editor, sem `BEGIN` antes, porque o
  `VACUUM` não pode rodar dentro de uma transação. Ele precisa de espaço em
  disco livre de mais ou menos o tamanho da tabela.

## g. Resíduos fora do banco, que esta migration não alcança

### Histórico de restauração do Neon

O Neon guarda o histórico de mudanças do banco para permitir restaurar um
ponto no passado. Enquanto esse histórico existir, os dados antigos podem ser
recuperados por quem tem acesso ao projeto.

- **O que dá para fazer:** esperar o período de retenção do projeto passar,
  porque depois disso o histórico anterior à purga some sozinho. Confira esse
  período nas configurações do projeto no console do Neon. Reduzir a retenção
  apressa a remoção, mas também reduz sua capacidade de restaurar o banco em
  um incidente; decida conscientemente.
- **Branches do Neon:** qualquer branch criada a partir da produção antes da
  purga guarda uma cópia completa dos dados. Liste as branches do projeto de
  produção e apague as que não são mais necessárias, ou rode esta mesma
  migration nelas.
- **O que não dá:** apagar seletivamente só essas colunas do histórico.

### Registros de e-mails no Resend

Os e-mails enviados antes do D01a continham os dados de cartão. O painel do
Resend mostra os e-mails enviados, com o conteúdo, durante o período de
retenção do plano.

- **O que dá para fazer:** limitar quem tem acesso à conta do Resend e
  verificar no painel se o plano permite remover os registros antigos. Se não
  permitir, eles expiram quando passar a retenção do plano.
- **O que não dá:** alterar o conteúdo de um e-mail já enviado.

### Caixas de entrada de hotéis e hóspedes

Hotéis e hóspedes receberam e-mails com os dados de cartão. Essas mensagens
estão nos servidores de e-mail deles.

- **O que dá para fazer:** pedir aos hotéis que apaguem os e-mails de
  reservas antigas que contenham dados de cartão, e avaliar, com apoio
  jurídico se necessário, se a LGPD exige comunicar os titulares ou a ANPD.
- **O que não dá:** apagar mensagens de caixas de entrada de terceiros.

## h. Rollback

A migration não tem rollback: ela existe para apagar dados que não deveriam
existir, e não há cópia deles para devolver.

Se o deploy do código der problema, o rollback é só do código: na Vercel,
promova o deploy anterior em **Deployments**. O código atual (desde o D01a)
não depende das colunas, então reverter o código não exige colunas de volta.

Atenção: um deploy **anterior ao D01a** ainda lê essas colunas. Depois da
migration, nunca promova um deploy dessa época.
