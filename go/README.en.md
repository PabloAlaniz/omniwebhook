# omniwebhook for Go

Sends signed webhooks with the same rules as the TypeScript and Python packages: those of the
[specification](../spec/SPEC.en.md), checked against the same conformance vectors.

- **Signs** with [Standard Webhooks](https://www.standardwebhooks.com/): with a shared secret,
  with an Ed25519 private key, or with both at once to migrate.
- **Does not deliver to internal addresses.** It checks the URL and every address of the name
  before each attempt, and connects to one of those it checked.
- **Says when to retry** and when an endpoint is worth disabling.
- **No dependencies**: only the standard library. Go 1.25 or later.

This package **only sends**. To receive, with verification and idempotency, use the TypeScript
and Python packages.

```bash
go get github.com/PabloAlaniz/omniwebhook/go
```

## Sending

```go
package main

import (
	"context"
	"fmt"
	"os"

	omniwebhook "github.com/PabloAlaniz/omniwebhook/go"
	"github.com/PabloAlaniz/omniwebhook/go/adapters/ledger"
	"github.com/PabloAlaniz/omniwebhook/go/adapters/signers"
)

func main() {
	sender, err := omniwebhook.NewSender(omniwebhook.SenderOptions{
		Signer: signers.Standard([]string{os.Getenv("WEBHOOK_SIGNING_SECRET")}),
		Ledger: ledger.NewMemory(),
	})
	if err != nil {
		panic(err)
	}

	attempt, err := sender.Execute(context.Background(), omniwebhook.Delivery{
		Endpoint:  omniwebhook.Endpoint{ID: "ep_42", URL: "https://cliente.example/webhooks"},
		MessageID: omniwebhook.RandomMessageID(),
		Payload:   []byte(`{"type":"pedido.creado"}`),
		Attempt:   1,
	})
	if err != nil {
		panic(err)
	}
	fmt.Println(attempt.State, attempt.NextAt)
}
```

`attempt.State` is `delivered`, `pending` (with `attempt.NextAt`), `rejected`, `blocked`, `gone` or
`exhausted`. Each call is one attempt: the package says when the next one is due, but does not
schedule it. An endpoint that fails is not an error; `err` is for what belongs to the integrator,
such as a message that cannot be signed.

`sender.CheckDestination(ctx, url)` checks a URL with the same policy, without sending anything:
it is for rejecting it when it is registered.

## Only the rules

If you already have your own sender you can use the rules on their own, which touch neither the
network nor the clock:

```go
policy := domain.DefaultRetryPolicy()
class := domain.Classify(domain.Outcome{Status: 503})
next := policy.Next(1, now, random, retryAfter)

summary = summary.With(domain.Attempt{At: now, Class: class})
health := domain.DefaultHealthPolicy().Of(summary, now)
```

## What it includes

| Package | What is there |
|---|---|
| `omniwebhook` (the root) | `NewSender`, with the system transport, resolver, clock and randomness |
| `domain` | The URL policy, classification, retries, endpoint health and event types |
| `application` | The delivery attempt and the ports: signer, transport, resolver, ledger |
| `adapters/signers` | `Standard` (shared secret), `StandardV2a` (private key) and `Combined` |
| `adapters/transport` | The POST over `net/http`: no redirects, no proxy and without reading the body |
| `adapters/dns` | The operating system resolver |
| `adapters/ledger` | An in-memory delivery ledger |

The delivery ledger is a port with a single method: to keep it in a database, implementing
`Record` is enough.

## What it does not include

It does not receive. It has no delivery ledger on PostgreSQL or SQLite, no outbox and no
dispatch either: those are in the other two packages. The reason is in
[decision 0015](../docs/en/adr/0015-paquete-de-go.md).

## License

MIT.
