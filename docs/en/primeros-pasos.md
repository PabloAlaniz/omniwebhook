# Getting started

> **Translation.** This is a translation of the [Spanish original](../primeros-pasos.md). If the two disagree, the Spanish text wins.

Ten minutes, from installing to a webhook that is received, verified and dropped when it repeats.
At the end, the first webhook sent.

You need Node 22 or Python 3.11, or newer.

## 1. Install

```bash
npm install omniwebhook                   # TypeScript
pip install omniwebhook                   # Python
```

## 2. A minimal receiver

The receiver puts two things together: the sender's **signature scheme**, which says how to verify
the request, and an **idempotency store**, which remembers which events were already processed.
Here the sender is Stripe and the store is in memory, which is enough for trying it out.

```ts
import { createServer } from 'node:http';
import { createReceiver, MemoryIdempotencyStore, stripeScheme } from 'omniwebhook';
import { nodeIncomingRequest, writeNodeResponse } from 'omniwebhook/node';

const receive = createReceiver({
  verifier: stripeScheme({ secrets: [process.env.WEBHOOK_SECRET ?? ''] }),
  store: new MemoryIdempotencyStore(),
});

createServer(async (request, response) => {
  const reception = await receive.execute(await nodeIncomingRequest(request), (event) => {
    const evento = JSON.parse(new TextDecoder().decode(event.request.body));
    console.log(`procesado ${event.eventKey} ${evento.type}`);
  });
  writeNodeResponse(response, reception);
}).listen(3000, '127.0.0.1');
```

```python
import json
import os
from wsgiref.simple_server import make_server

from omniwebhook import (
    MemoryIdempotencyStore,
    VerifiedEvent,
    create_receiver,
    incoming_request_from_environ,
    stripe_scheme,
    wsgi_response,
)

receive = create_receiver(
    verifier=stripe_scheme(secrets=[os.environ.get("WEBHOOK_SECRET", "")]),
    store=MemoryIdempotencyStore(),
)


def procesar(event: VerifiedEvent) -> None:
    evento = json.loads(event.request.body)
    print(f"procesado {event.event_key} {evento['type']}", flush=True)


def application(environ, start_response):
    return wsgi_response(receive.execute(incoming_request_from_environ(environ), procesar), start_response)


make_server("127.0.0.1", 3000, application).serve_forever()
```

Save it as `server.mjs` or `server.py` and start it with a test secret:

```bash
export WEBHOOK_SECRET='un-secreto-de-prueba'
node server.mjs          # or: python server.py
```

Your function gets the event only if the signature is valid, the message is recent and nobody has
processed it before. There is nothing to check inside it.

## 3. Send it a signed event

Both packages install the `omniwebhook` command (with npm, `npx omniwebhook`), which signs the way
the sender would. In another terminal:

```bash
export WEBHOOK_SECRET='un-secreto-de-prueba'
echo '{"id":"evt_1","type":"invoice.paid"}' > evento.json

omniwebhook send --scheme stripe --secret-env WEBHOOK_SECRET --body evento.json \
  --url http://localhost:3000/webhooks
```

The server responds 200 and prints `procesado stripe:evt_1 invoice.paid`. Now try the two rules:

- **Send it again.** It responds 200 once more, but `procesado` does not show up again: the event
  was already processed and the result is `duplicate`.
- **Change the secret** (`export WEBHOOK_SECRET='otro'`) and send it. It responds 401: the result
  is `invalid` and your function did not run.

The full table of results is in [what to respond](recibir/resultados.md).

## 4. Taking it to production

Three changes, and the receiver is ready:

| What | Why | Where |
|---|---|---|
| A shared store | The in-memory one does not work with more than one process and does not survive a restart | [Idempotency stores](recibir/almacenes.md) |
| Your framework's adapter | To hand the package the untouched body | [The raw body and your framework](recibir/frameworks.md) |
| Your sender's scheme and secret | Each sender signs differently | [Details per sender](recibir/proveedores.md) |

## 5. Send the first one

Sending is making one attempt: sign the message, validate the destination, send it and say what
happened.

```ts
import { MemoryDeliveryLedger, randomMessageId } from 'omniwebhook';
import { createNodeSender } from 'omniwebhook/node';
import { standardSigner } from 'omniwebhook/standard';

const send = createNodeSender({
  signer: standardSigner({ secrets: [process.env.WEBHOOK_SIGNING_SECRET ?? ''] }),
  ledger: new MemoryDeliveryLedger(),
});

const attempt = await send.execute({
  endpoint: { id: 'ep_1', url: 'https://cliente.example/webhooks' },
  message: { id: randomMessageId(), payload: new TextEncoder().encode('{"type":"pedido.creado"}') },
  attempt: 1,
});
console.log(attempt.state);
```

```python
from omniwebhook import Delivery, Endpoint, MemoryDeliveryLedger, create_sender, random_message_id
from omniwebhook.standard import standard_signer

send = create_sender(
    signer=standard_signer(secrets=[os.environ.get("WEBHOOK_SIGNING_SECRET", "")]),
    ledger=MemoryDeliveryLedger(),
)

attempt = send.execute(
    Delivery(
        endpoint=Endpoint("ep_1", "https://cliente.example/webhooks"),
        message_id=random_message_id(),
        payload=b'{"type":"pedido.creado"}',
    )
)
print(attempt.state)
```

The signing secret has the Standard Webhooks shape: `whsec_` followed by base64. In TypeScript you
need `npm install standardwebhooks`; in Python, `pip install "omniwebhook[standard]"`.

Replace the URL with a real destination: `cliente.example` does not exist and the attempt ends up
`blocked`. The same happens with a destination on `localhost` or on a private network: the package does not
deliver to internal addresses unless you allow it. To try it on your machine, see
[delivering to your own network](emitir/seguridad-de-destinos.md).

The state says what comes next: `delivered` is done, `pending` asks for another attempt later. The
package does not schedule the retry; that, and how not to lose events, are in the
[sending guide](emitir.md).
