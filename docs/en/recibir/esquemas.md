# Signature schemes

> **Translation.** This is a translation of the [Spanish original](../../recibir/esquemas.md). If the two disagree, the Spanish text wins.

| Sender | TypeScript | Python | Timestamp | Event key |
|---|---|---|---|---|
| Standard Webhooks | `standardScheme` | `standard_scheme` | Yes | `webhook-id` |
| Standard Webhooks, with a public key | `standardPublicKeyScheme` | `standard_public_key_scheme` | Yes | `webhook-id` |
| Stripe | `stripeScheme` | `stripe_scheme` | Yes | `id` from the body |
| TikTok | `tiktokScheme` | `tiktok_scheme` | Yes | The body fingerprint |
| Mercado Pago | `mercadoPagoScheme` | `mercadopago_scheme` | Yes | `data.id` and `x-request-id` |
| GitHub | `githubScheme` | `github_scheme` | No | `x-github-delivery` |
| Creem | `creemScheme` | `creem_scheme` | No | `id` from the body |
| Slack | `slackScheme` | `slack_scheme` | Yes | `event_id` from the body, or the fingerprint |
| Shopify | `shopifyScheme` | `shopify_scheme` | No | `x-shopify-webhook-id` |
| Discord | `discordScheme` | `discord_scheme`, in `omniwebhook.discord` | Yes | `id` from the body, or the fingerprint |
| Google channels (Calendar, Drive) | `googleChannelScheme` | `google_channel_scheme` | No | The channel and the message number |
| Google Cloud Pub/Sub (Gmail) | `googlePubSubScheme` | `google_pubsub_scheme` | No | The `messageId` from the body |
| Body signed with HMAC | `hmacBodyScheme` | `hmac_body_scheme` | No | A header, or the body fingerprint |
| Shared token | `sharedTokenScheme` | `shared_token_scheme` | No | A header, or the body fingerprint |

All of them take a list of secrets. The signature is valid if it matches any of them, so to rotate
a secret it is enough to keep both in the list during the transition.

```ts
stripeScheme({ secrets: [nuevo, anterior], toleranceSeconds: 300 });
```

```python
stripe_scheme(secrets=[nuevo, anterior], tolerance_seconds=300)
```

The tolerance is how far the signed timestamp may be from now, into the past or into the future. It
can be adjusted, but not turned off. In the schemes without a timestamp, what protects against
replay is the event reservation.

The scheme for the standard format lives in a separate entry point (`omniwebhook/standard` in
TypeScript, `omniwebhook.standard` in Python) because it is the only one that uses an external
library.

## Standard Webhooks with a public key

If the sender signs with the asymmetric variant of the format (`v2a`, Ed25519), there is no shared
secret: it gives you a public key, of the form `whpk_…`, and the identifier it assigned to your
endpoint. With that you can verify, but not sign.

```ts
import { standardPublicKeyScheme } from 'omniwebhook/standard';

const verifier = standardPublicKeyScheme({ publicKeys: [secreto], endpointId: 'ep_42' });
```

```python
from omniwebhook.standard import standard_public_key_scheme

verifier = standard_public_key_scheme(public_keys=[secreto], endpoint_id="ep_42")
```

In Python it needs `omniwebhook[ed25519]`. The endpoint identifier is part of what gets signed: it
has to be the one the sender gave you, never one taken from the request. To rotate, pass the new
key and the previous one. A sender that is migrating may send the symmetric signature and the
asymmetric one together; each scheme looks only at its own.

Discord also signs with a public key, your application's, in hexadecimal:
`discordScheme({ publicKeys: [...] })` and `discord_scheme(public_keys=[...])`. In Python it lives
in `omniwebhook.discord` and needs the same extra.

## Several senders on the same URL

If a single route receives webhooks from more than one sender, `routedVerifier` (`routed_verifier`)
picks the scheme by the header that only that sender sends:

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

A request with none of those headers is `missing`, and one with more than one is `ambiguous`: one
scheme is never tried after another, because that would let whoever sends the request choose which
rules it is verified with. Event keys do not collide between senders: each one starts with the name
of its scheme.

## A sender that is not on the list

If it signs only the body with HMAC-SHA256 and sends the signature in a header, the generic scheme
is enough:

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

If its format is different, see [how to add a scheme](../mantenimiento/agregar-un-esquema.md).

## Mercado Pago: the signature does not cover the body

Mercado Pago signs the resource identifier, the request identifier and the timestamp, but not the
body. Treat the notification as a signal that something changed and query the resource from its API
before acting.

The default event key comes only from signed data. If you want it to distinguish the notification
type, replace it:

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

## Shared token: nothing is signed

Some senders do not sign. When you register the webhook you choose a secret token and they send it,
as is, with every notification: in a header or in the URL. The generic scheme compares that token
with your secrets in constant time, and rotation works the same as with a signature:

```ts
sharedTokenScheme({ secrets: [nuevo, anterior], header: 'x-token', name: 'avisos', idHeader: 'x-entrega' });
sharedTokenScheme({ secrets: [secreto], query: 'token' });
```

```python
shared_token_scheme(secrets=[nuevo, anterior], header="x-token", name="avisos", id_header="x-entrega")
shared_token_scheme(secrets=[secreto], query="token")
```

You have to give `header` or `query`, and only one of them. Two Google senders already come built
on this scheme:

```ts
// Notification channels of Calendar, Drive and other APIs: the token you created the channel with.
googleChannelScheme({ secrets: [secreto] });
// Pub/Sub push subscriptions (Gmail notifications): the token in the push URL,
// for example https://tu-servicio.example/webhooks/gmail?token=…
googlePubSubScheme({ secrets: [secreto] });
```

```python
google_channel_scheme(secrets=[secreto])
google_pubsub_scheme(secrets=[secreto])
```

If the token in the push URL goes in a different parameter, `googlePubSubScheme` and
`google_pubsub_scheme` take it in `query`; the default is `token`.

Three things to keep in mind:

- **The token does not cover the body or the other headers.** It only proves that the caller knows
  the secret. As with Mercado Pago, treat the notification as a signal that something changed and
  ask the API for the changes before acting. Google channel notifications, in fact, almost always
  arrive without a body.
- **A token in the URL ends up in the access logs** of the server and of whatever sits in front of
  it. If the sender lets you choose, use a header; if not, watch who reads those logs and rotate the
  token now and then.
- **`googlePubSubScheme` does not verify the Pub/Sub identity token**, the JWT with an asymmetric
  signature that the subscription can send in the `authorization` header. If you enabled it, check
  it separately, with Google's authentication library, in addition to this scheme.

A Google channel created without a token cannot be verified: its notifications are rejected with
`missing`.
