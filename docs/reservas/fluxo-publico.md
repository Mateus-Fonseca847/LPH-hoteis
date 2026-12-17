# Fluxo público de reserva

Este guia explica como funciona a solicitação de reserva feita pelo site, do ponto de vista de quem
reserva e do hotel. Ele é escrito para quem nunca abriu o projeto.

## Em uma frase

O hóspede escolhe datas e quarto, informa seus dados de contato e **envia uma solicitação** ao hotel.
O site **não cobra** e **não pede dados de cartão**: o pagamento é combinado diretamente entre o
hóspede e o hotel.

## As etapas do formulário

O formulário fica na página de reserva de cada hotel (`/hoteis/<slug>/reservar`) e é
implementado em `src/components/BookingFlow.tsx`. Ele tem cinco etapas, mostradas no topo do
formulário.

### 1. Datas e viajantes

O hóspede escolhe o check-in e o check-out no calendário e ajusta o número de adultos e crianças.
Datas passadas ficam desabilitadas. O botão **Prosseguir** só é liberado com um período válido.

### 2. Escolha do quarto

O site lista os quartos do hotel compatíveis com a ocupação, com status de disponibilidade, preço por
noite e total estimado. Só quartos disponíveis podem ser selecionados.

### 3. Dados do hóspede

O hóspede informa nome completo, e-mail, telefone e CPF ou passaporte. Ao lado, um resumo mostra hotel,
quarto, datas, noites e valor total. Nesta etapa a reserva ainda não foi enviada.

### 4. Envio ao hotel

Etapa só de revisão, **sem nenhum campo de pagamento**. Ela mostra o resumo (quarto, período,
hóspedes e total estimado) e avisa que a solicitação será enviada ao hotel, que o pagamento é
combinado diretamente com ele e que o site não pede dados de cartão. O botão **Enviar solicitação de
reserva** envia o pedido.

### 5. Confirmação

O site mostra o código da solicitação e explica que o hotel dará continuidade ao atendimento.

## Capturas de tela (pendente)

As capturas das telas abaixo serão adicionadas em um PR de documentação, feitas com um banco
descartável e apenas dados fictícios:

1. Etapa 1: datas e viajantes.
2. Etapa 2: escolha do quarto.
3. Etapa 3: dados do hóspede.
4. Etapa 4: envio ao hotel.
5. Etapa 5: confirmação.

## O que acontece ao enviar

O navegador faz `POST /api/reservas` (`src/app/api/reservas/route.ts`) com hotel, quarto, dados do
hóspede, datas e ocupação. O servidor:

1. Valida o pedido com o schema em `src/lib/validations/reservation.ts`. O schema é estrito: qualquer
   campo fora da lista é recusado com 400. Se o pedido trouxer algum campo de cartão (por exemplo, de
   uma versão antiga do formulário), a resposta é 400 com a mensagem "Dados de cartão não são aceitos.
   O pagamento é combinado diretamente com o hotel."
2. Confere que o check-in não está no passado, que o quarto existe, está ativo, pertence a um hotel
   publicado, comporta a ocupação e está disponível em todas as noites.
3. Em uma única transação, reserva uma unidade do quarto em cada noite e cria:
   - a reserva, com status `pending`, provedor `manual`, pagamento `pending` e **método de pagamento
     vazio**, porque o pagamento é combinado com o hotel;
   - o registro financeiro correspondente (`PaymentTransaction`), também sem método.
4. A reserva pendente tem prazo de expiração. Se não for confirmada a tempo, a rotina de manutenção
   (`/api/internal/reservas/expirar`) a expira e devolve a disponibilidade.
5. Envia dois e-mails (`src/lib/reservations.ts`): um ao hotel e um ao hóspede.

## O que o hotel recebe

- **E-mail "Nova solicitação de reserva"**, no e-mail de contato do hotel, com: código da reserva,
  hotel, quarto, nome, e-mail, telefone e documento do hóspede, check-in, check-out, noites,
  viajantes, valor por noite e valor total. O e-mail diz que o pagamento deve ser combinado
  diretamente com o hóspede e que o site não coleta dados de cartão.
- **A reserva no painel** (`/admin/reservas`), onde a equipe do hotel acompanha a reserva, atualiza o
  status do pagamento, cancela ou remarca. O método de pagamento aparece como "Combinado com o
  hotel".

O hóspede recebe o e-mail "Solicitação de reserva recebida", com os mesmos dados da estadia e o aviso
de que o hotel entrará em contato para combinar o pagamento. O e-mail também avisa que o site nunca
pede dados de cartão por e-mail, o que ajuda o hóspede a reconhecer tentativas de golpe.

## Por que o site não coleta cartão

- **PCI-DSS.** Quem recebe, transmite ou armazena dados de cartão precisa cumprir o padrão de
  segurança da indústria de cartões. O código de segurança (CVV) **nunca** pode ser armazenado, nem
  criptografado. Um formulário próprio que guarda número, validade e CVV em texto puro, exibe esses
  dados em uma tela e os envia por e-mail viola o padrão.
- **LGPD.** Dados de cartão são dados pessoais de alto risco. Coletar só o necessário (minimização) e
  não espalhar cópias por e-mails e telas reduz o impacto de qualquer vazamento.
- **Não é preciso.** O pagamento é feito diretamente com o hotel, então o site não tem uso para esses
  dados.

Versões anteriores do formulário pediam número, validade e CVV. Essas versões foram removidas: o
formulário não tem mais os campos, a API recusa os campos, e o painel e os e-mails não exibem mais
esses dados, nem os de reservas antigas. Os dados que reservas antigas ainda têm no banco (colunas
`paymentObservation1..3` e `paymentCardBrand`) serão apagados em uma etapa separada (D01b).

Quando o site passar a cobrar online, a cobrança deve ser feita por um provedor de pagamento (por
exemplo, o checkout do Mercado Pago), de forma que os dados do cartão sejam digitados na página do
provedor e nunca passem pelo servidor do site.

## Como testar localmente

Os testes automatizados cobrem esse comportamento:

```bash
npx vitest run src/app/api/reservas/route.test.ts src/lib/reservations.test.ts src/lib/validations/reservation.test.ts
```

Para ver o fluxo no navegador, use um banco **descartável**, nunca o de produção, e dados fictícios.
Veja [docs/testing/ambiente-de-testes.md](../testing/ambiente-de-testes.md) para configurar o
ambiente. O script `scripts/seed-public-test-hotels.cjs` cria hotéis de teste com contatos fictícios.
