# Esquemas de firma

| Emisor | TypeScript | Python | Marca de tiempo | Clave del evento |
|---|---|---|---|---|
| Standard Webhooks | `standardScheme` | `standard_scheme` | Sí | `webhook-id` |
| Standard Webhooks, con clave pública | `standardPublicKeyScheme` | `standard_public_key_scheme` | Sí | `webhook-id` |
| Stripe | `stripeScheme` | `stripe_scheme` | Sí | `id` del cuerpo |
| TikTok | `tiktokScheme` | `tiktok_scheme` | Sí | La huella del cuerpo |
| Mercado Pago | `mercadoPagoScheme` | `mercadopago_scheme` | Sí | `data.id` y `x-request-id` |
| GitHub | `githubScheme` | `github_scheme` | No | `x-github-delivery` |
| Creem | `creemScheme` | `creem_scheme` | No | `id` del cuerpo |
| Slack | `slackScheme` | `slack_scheme` | Sí | `event_id` del cuerpo, o la huella |
| Shopify | `shopifyScheme` | `shopify_scheme` | No | `x-shopify-webhook-id` |
| Discord | `discordScheme` | `discord_scheme`, en `omniwebhook.discord` | Sí | `id` del cuerpo, o la huella |
| Canales de Google (Calendar, Drive) | `googleChannelScheme` | `google_channel_scheme` | No | El canal y el número de mensaje |
| Google Cloud Pub/Sub (Gmail) | `googlePubSubScheme` | `google_pubsub_scheme` | No | El `messageId` del cuerpo |
| Cuerpo firmado con HMAC | `hmacBodyScheme` | `hmac_body_scheme` | No | Una cabecera, o la huella del cuerpo |
| Token compartido | `sharedTokenScheme` | `shared_token_scheme` | No | Una cabecera, o la huella del cuerpo |

Todos reciben una lista de secretos. La firma vale si coincide con cualquiera, así que para rotar un
secreto alcanza con tener los dos en la lista durante la transición.

```ts
stripeScheme({ secrets: [nuevo, anterior], toleranceSeconds: 300 });
```

```python
stripe_scheme(secrets=[nuevo, anterior], tolerance_seconds=300)
```

La tolerancia es cuánto puede alejarse de ahora la marca de tiempo firmada, hacia el pasado o hacia
el futuro. Se puede ajustar, pero no apagar. En los esquemas sin marca de tiempo, lo que protege de
la repetición es la reserva del evento.

El esquema del formato estándar vive en una entrada aparte (`omniwebhook/standard` en TypeScript,
`omniwebhook.standard` en Python) porque es el único que usa una librería externa.

## Standard Webhooks con clave pública

Si el emisor firma con la variante asimétrica del formato (`v2a`, Ed25519), no hay secreto
compartido: te da una clave pública, con la forma `whpk_…`, y el identificador que le asignó a tu
destino. Con eso podés verificar, pero no firmar.

```ts
import { standardPublicKeyScheme } from 'omniwebhook/standard';

const verifier = standardPublicKeyScheme({ publicKeys: [secreto], endpointId: 'ep_42' });
```

```python
from omniwebhook.standard import standard_public_key_scheme

verifier = standard_public_key_scheme(public_keys=[secreto], endpoint_id="ep_42")
```

En Python necesita `omniwebhook[ed25519]`. El identificador del destino es parte de lo que se
firma: tiene que ser el que te dio el emisor, nunca uno sacado del pedido. Para rotar, pasá la
clave nueva y la anterior. Un emisor que está migrando puede mandar la firma simétrica y la
asimétrica juntas; cada esquema mira sólo la suya.

Discord también firma con clave pública, la de tu aplicación, en hexadecimal:
`discordScheme({ publicKeys: [...] })` y `discord_scheme(public_keys=[...])`. En Python vive en
`omniwebhook.discord` y necesita el mismo extra.

## Varios emisores en la misma URL

Si una misma ruta recibe webhooks de más de un emisor, `routedVerifier` (`routed_verifier`) elige
el esquema por la cabecera que sólo ese emisor manda:

```ts
import { githubScheme, routedVerifier, stripeScheme } from 'omniwebhook';

const verifier = routedVerifier([
  { header: 'stripe-signature', verifier: stripeScheme({ secrets: [secreto] }) },
  { header: 'x-hub-signature-256', verifier: githubScheme({ secrets: [nuevo] }) },
]);
```

```python
verifier = routed_verifier(
    [
        VerifierRoute("stripe-signature", stripe_scheme(secrets=[secreto])),
        VerifierRoute("x-hub-signature-256", github_scheme(secrets=[nuevo])),
    ]
)
```

Un pedido sin ninguna de esas cabeceras es `missing`, y uno con más de una es `ambiguous`: nunca se
prueba un esquema después de otro, porque eso le dejaría elegir a quien manda el pedido con qué
reglas se lo verifica. Las claves de evento no se pisan entre emisores: cada una empieza con el
nombre de su esquema.

## Un emisor que no está en la lista

Si firma sólo el cuerpo con HMAC-SHA256 y manda la firma en una cabecera, alcanza con el esquema
genérico:

```ts
hmacBodyScheme({
  secrets: [secreto],
  header: 'x-firma',
  prefix: 'sha256=',
  encoding: 'hex',
  name: 'alertas',
  idHeader: 'x-entrega',
});
```

```python
hmac_body_scheme(
    secrets=[secreto], header="x-firma", prefix="sha256=", encoding="hex", name="alertas", id_header="x-entrega"
)
```

Si su formato es otro, mirá [cómo agregar un esquema](../mantenimiento/agregar-un-esquema.md).

## Mercado Pago: la firma no cubre el cuerpo

Mercado Pago firma el identificador del recurso, el identificador del pedido y la marca de tiempo,
pero no el cuerpo. Tratá el aviso como una señal de que algo cambió y consultá el recurso a su API
antes de actuar.

La clave del evento por defecto sale sólo de datos firmados. Si querés que distinga el tipo de
aviso, reemplazala:

```ts
createReceiver({
  verifier: mercadoPagoScheme({ secrets }),
  store,
  eventKey: (event) => `${event.eventKey}:${tipoDe(event.request)}`,
});
```

```python
create_receiver(
    verifier=mercadopago_scheme(secrets=secrets),
    store=store,
    event_key=lambda event: f"{event.event_key}:{tipo_de(event.request)}",
)
```

## Token compartido: nada está firmado

Hay emisores que no firman. Al registrar el webhook elegís un token secreto y ellos lo mandan, tal
cual, en cada aviso: en una cabecera o en la URL. El esquema genérico compara ese token con tus
secretos en tiempo constante, y la rotación funciona igual que con una firma:

```ts
sharedTokenScheme({ secrets: [nuevo, anterior], header: 'x-token', name: 'avisos', idHeader: 'x-entrega' });
sharedTokenScheme({ secrets: [secreto], query: 'token' });
```

```python
shared_token_scheme(secrets=[nuevo, anterior], header="x-token", name="avisos", id_header="x-entrega")
shared_token_scheme(secrets=[secreto], query="token")
```

Hay que dar `header` o `query`, y sólo uno de los dos. Dos emisores de Google ya vienen armados
sobre este esquema:

```ts
// Canales de notificación de Calendar, Drive y otras APIs: el token con el que creaste el canal.
googleChannelScheme({ secrets: [secreto] });
// Suscripciones de entrega de Pub/Sub (los avisos de Gmail): el token de la URL de entrega,
// por ejemplo https://tu-servicio.example/webhooks/gmail?token=…
googlePubSubScheme({ secrets: [secreto] });
```

```python
google_channel_scheme(secrets=[secreto])
google_pubsub_scheme(secrets=[secreto])
```

Si el token de la URL de entrega va en otro parámetro, `googlePubSubScheme` y
`google_pubsub_scheme` lo reciben en `query`; por defecto es `token`.

Tres cosas para tener en cuenta:

- **El token no cubre el cuerpo ni las demás cabeceras.** Sólo demuestra que quien llama conoce el
  secreto. Igual que con Mercado Pago, tratá el aviso como una señal de que algo cambió y pedile
  los cambios a la API antes de actuar. Los avisos de los canales de Google, de hecho, llegan casi
  siempre sin cuerpo.
- **Un token en la URL queda en los logs de acceso** del servidor y de lo que haya delante. Si el
  emisor deja elegir, usá una cabecera; si no, cuidá quién lee esos logs y rotá el token cada tanto.
- **`googlePubSubScheme` no verifica el token de identidad de Pub/Sub**, el JWT con firma asimétrica
  que la suscripción puede mandar en la cabecera `authorization`. Si lo activaste, comprobalo
  aparte, con la librería de autenticación de Google, además de este esquema.

Un canal de Google creado sin token no se puede verificar: los avisos se rechazan con `missing`.
