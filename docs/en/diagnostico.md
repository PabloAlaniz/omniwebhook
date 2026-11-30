# Troubleshooting

> **Translation.** This is a translation of the [Spanish original](../diagnostico.md). If the two disagree, the Spanish text wins.

What to look at when a webhook is not processed or does not arrive. The result of the reception and
the state of the delivery already say what happened; this page says why it usually happens.

The HTTP response does not tell rejections apart on purpose: every origin problem responds 401, so as not
to give hints to someone trying signatures. The reason is in `reception.outcome`. Log it with an
[observer](recibir/validar-y-medir.md).

## When receiving

| Result | Usual cause | What to check |
|---|---|---|
| `unconfigured` | The secret's environment variable is empty or does not exist | The deployment configuration. In Standard Webhooks, that the secret is base64 |
| `missing` | A header the scheme requires is absent | That the scheme is the sender's. That the proxy or load balancer does not strip headers |
| `ambiguous` | A header arrived repeated, or the request matches more than one sender on the route | What sits in front of the service that duplicates headers |
| `malformed` | The signature header does not have the scheme's shape | That the scheme is the sender's |
| `invalid` | The secret is not that endpoint's, or the body changed before verifying | The two causes below |
| `stale` | The server clock is off, or the request is old | The server time. The tolerance is 300 seconds by default |
| `too_large` | The body exceeds the maximum | The receiver's limit and your server's |
| `unprocessable` | The signature is valid and your validator rejected the payload | The reason the validator returns |
| `in_progress` | A retry arrived while the first one was still processing | How long your function takes against the reservation's lease, 300 seconds by default |
| `failed` | Your function threw | `reception.error` |

`duplicate` is not a problem: the sender retried an event that was already processed.

### `invalid` with the right secret

Almost always the body that was verified is not the one that arrived. A framework that parses the
JSON and writes it out again changes the bytes, and the signature no longer matches. Hand the
package the raw body: see [the raw body and your framework](recibir/frameworks.md).

### `invalid` with the raw body

Then it is the secret. Senders give one secret per endpoint and per environment: the test one does
not verify production events, and neither does another endpoint's. During a rotation both go in
the list.

### Reproducing it without the sender

Save a request that failed, with its headers and its body, in the format `omniwebhook sign`
writes, and verify it from the terminal:

```bash
omniwebhook verify --scheme stripe --secret-env FIRMA --request pedido.json
```

It prints the result and exits with 0 only if it is `ok`. The other commands are in
[the command line](cli.md).

## When sending

| State | Usual cause | What to check |
|---|---|---|
| `blocked` | The URL is not `https`, or it resolves to a private or local address | `problem` says which rule failed. See the [URL policy](emitir/seguridad-de-destinos.md) |
| `rejected` | The endpoint responded with a 4xx that is not retried, or a redirect | The registered URL and what the endpoint expects |
| `gone` | The endpoint responded 410 | Disable the endpoint |
| `pending` that does not move | Nobody scheduled the next attempt | Your queue, or the dispatcher of the [outbox](emitir/bandeja-de-salida.md) |
| `exhausted` | The attempts ran out | The [delivery ledger](emitir/registro-de-entregas.md), to see what each one got back |

### The receiver says the signature is not valid

The same two causes, on the other side: it verifies a body it already parsed, or it uses another
secret. What to tell them is in [signing](emitir/firma.md).

### Delivering to `localhost` while developing

The destination ends up `blocked`, because it is a local address. You have to allow that network
explicitly: see [delivering to your own network](emitir/seguridad-de-destinos.md).
