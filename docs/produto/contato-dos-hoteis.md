# Contato dos hotéis

## A regra

Antes de reservar pelo site, o hóspede **não vê o telefone nem o WhatsApp do
hotel**. Na página do hotel, o card "Contato e localização" mostra só:

- o endereço, a cidade e a UF do hotel;
- o e-mail do hotel, como link que abre o programa de e-mail;
- o botão **Falar com a LPH no WhatsApp**, que leva ao WhatsApp da LPH.

## O motivo

É um pedido da direção. Se o hóspede fala direto com o hotel antes de reservar,
a reserva tende a ser fechada por fora do site. Com a regra, as dúvidas de
antes da reserva passam pela equipe da LPH, e a reserva acontece pelo site.

## Onde cada contato aparece

| Lugar                                                 | Telefone e WhatsApp do hotel | E-mail do hotel                        | WhatsApp da LPH       |
| ----------------------------------------------------- | ---------------------------- | -------------------------------------- | --------------------- |
| Página do hotel (`/hoteis/<slug>`)                    | Não                          | Sim, no card                           | Sim, no botão do card |
| Fluxo de reserva (`/hoteis/<slug>/reservar`)          | Não                          | Não                                    | Não                   |
| Busca, mapa, home e sugestões de busca                | Não                          | Não                                    | Não                   |
| `/api/hoteis/sugestoes` e `/api/viagem/recomendacoes` | Não                          | Não                                    | Não                   |
| Metadata, Open Graph e sitemap                        | Não                          | Não                                    | Não                   |
| Rodapé do site (link "Contato")                       | Não                          | Não                                    | Sim                   |
| Admin (`/admin/hoteis/...`)                           | Sim, para ver e editar       | Sim                                    | Não                   |
| E-mails depois da reserva                             | Não                          | É o destino do e-mail enviado ao hotel | Não                   |

Sobre os e-mails: o hotel recebe a reserva no próprio e-mail com os dados do
hóspede, e o e-mail do hóspede avisa que o hotel vai entrar em contato. Nenhum
dos dois e-mails traz hoje o telefone ou o WhatsApp do hotel, e esta regra não
mudou isso.

Os campos `phone` e `whatsapp` continuam no banco e no admin. O que mudou é que
as funções que montam os dados públicos deixam esses campos de fora:

- `getHotelPageData`, em `src/lib/hotel-data.ts`, nem pede esses campos ao
  banco (`omit` do Prisma) e, por segurança, também os descarta ao montar o
  hotel público (`withoutHotelDirectContact`);
- busca, mapa e recomendações já pediam ao banco só os campos públicos.

Se uma tela pública nova precisar de dados do hotel, use essas funções ou um
`select` explícito sem `phone` e `whatsapp`. Nunca passe a linha inteira do
hotel para um componente do navegador.

## Como trocar o número da LPH

O número fica em um único lugar, `src/lib/site-metadata.ts`:

```ts
export const LPH_WHATSAPP_NUMBER = "5524981128252";
```

1. Troque o valor, só com dígitos: código do país (55), DDD e número, sem
   espaços, `+`, parênteses ou hífen.
2. O botão do card e o link "Contato" do rodapé passam a usar o número novo.
3. Atualize o número esperado em `src/lib/site-metadata.test.ts` e rode
   `npm test`.

A mensagem que já vem escrita no WhatsApp é "Olá! Tenho uma dúvida sobre o
{nome do hotel}.". Ela é montada em `buildLphWhatsappUrlForHotel`, no mesmo
arquivo.

## Como testar

Testes automáticos (`npm test`):

- `src/lib/hotel-contact-exposure.test.ts` usa um hotel fictício com telefone
  `(00) 0000-0000` e WhatsApp `(00) 00000-0000` e confere que:
  - os dados públicos do hotel não trazem esses números;
  - as APIs públicas não trazem esses números;
  - o admin continua com eles.
- `src/lib/site-metadata.test.ts` confere o número da LPH e a mensagem
  codificada no link.

Teste manual, no Preview, que usa banco de teste:

1. Abra a página de um hotel e vá até o card "Contato e localização".
2. Confira que aparecem endereço, cidade/UF, e-mail e o botão, e que não
   aparece telefone nem WhatsApp do hotel.
3. Clique no botão. Ele deve abrir o WhatsApp da LPH em outra aba, com a
   mensagem citando o nome do hotel.
4. Use "Exibir código-fonte" no navegador e procure o telefone do hotel, como
   cadastrado no admin. Ele não pode aparecer.
5. No admin, abra o mesmo hotel e confira que o telefone e o WhatsApp
   continuam lá.

## Capturas (pendente)

As capturas do card antes e depois serão tiradas no Preview, que usa banco de
teste. Nenhuma captura deve ser tirada com dados de produção.
