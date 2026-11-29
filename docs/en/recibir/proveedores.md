# Details per sender

> **Translation.** This is a translation of the [Spanish original](../../recibir/proveedores.md). If the two disagree, the Spanish text wins.

Which headers each sender sends, which secret the scheme expects and what is worth knowing before
you connect it. The table of functions is in [signature schemes](esquemas.md); the normative
detail, in section 5 of the [specification](../../../spec/SPEC.en.md).

If one of the required headers does not arrive, the result is `missing`. It happens when a proxy
strips them or when the configured scheme is not the sender's.

## Signature over the body

| Sender | Required headers | The secret | The signature |
|---|---|---|---|
| Standard Webhooks | `webhook-id`, `webhook-timestamp`, `webhook-signature` | Base64, with the `whsec_` prefix optional | HMAC-SHA256 in base64 |
| Stripe | `stripe-signature` | The endpoint's signing secret, whole, as Stripe gives it | HMAC-SHA256 in hexadecimal |
| GitHub | `x-hub-signature-256` | The secret you typed when creating the webhook | `sha256=` and the HMAC in hexadecimal |
| Slack | `x-slack-signature`, `x-slack-request-timestamp` | The app's signing secret | HMAC-SHA256 in hexadecimal |
| Shopify | `x-shopify-hmac-sha256` | The app's client secret | HMAC-SHA256 in base64 |
| TikTok | `tiktok-signature` | The app's client secret | HMAC-SHA256 in hexadecimal |
| Creem | `creem-signature` | The webhook secret | HMAC-SHA256 in hexadecimal |

In all of them except Standard Webhooks, the secret is used as text: pass it whole, without
decoding it or removing prefixes.

GitHub, Shopify and Creem do not sign a timestamp. A captured old request has a valid signature;
what prevents processing it again is the event's reservation, so the store has to keep
reservations for longer than the sender retries (`retentionSeconds`, seven days by default).

## Signature that does not cover the body

| Sender | Required headers | The secret | What the signature covers |
|---|---|---|---|
| Mercado Pago | `x-signature` | The application's secret key | The `data.id` from the URL, `x-request-id` and the timestamp |

Treat the notification as a signal that something changed and ask the API for the resource before
acting. More in [Mercado Pago: the signature does not cover the body](esquemas.md).

## Public key

| Sender | Required headers | The key | The signature |
|---|---|---|---|
| Standard Webhooks, `v2a` | `webhook-id`, `webhook-timestamp`, `webhook-signature` | The sender's public key: `whpk_` and base64 | Ed25519 in base64 |
| Discord | `x-signature-ed25519`, `x-signature-timestamp` | The application's public key: 64 hexadecimal digits | Ed25519 in hexadecimal |

There is no secret to look after: the public key only serves to verify. In Python both need the
`omniwebhook[ed25519]` extra.

## Token, no signature

| Sender | Where the token arrives | The secret |
|---|---|---|
| Google channels (Calendar, Drive) | The `x-goog-channel-token` header | The token you created the channel with |
| Google Cloud Pub/Sub (Gmail) | The `token` parameter of the push URL | The token you put in that URL |
| Another sender | The header or the parameter you configure | The value you agreed with the sender |

The token proves that the caller knows the secret and nothing else: it does not cover the body or
the other headers. More in [shared token: nothing is signed](esquemas.md).

## A sender that is not here

If it signs the body with HMAC-SHA256 and sends the signature in a header, `hmacBodyScheme`
(`hmac_body_scheme`) is enough, without writing code. If it signs some other way, the guide to
[adding a scheme](../mantenimiento/agregar-un-esquema.md) takes you from the specification to the
adapter.
