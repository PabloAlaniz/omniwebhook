# Sending guide

> **Translation.** This is a translation of the [Spanish original](../emitir.md). If the two disagree, the Spanish text wins.

Sending a webhook means making **attempts**. Each call to the package makes one:

1. **Signs** the message in the [Standard Webhooks](https://www.standardwebhooks.com/) format.
2. **Validates the endpoint**: the shape of the URL and the addresses it resolves to.
3. **Sends** the POST to the address it validated.
4. **Classifies** what happened and says when the next attempt is due.
5. **Records** the attempt.

The package does not schedule the retry. It returns `nextAt` (`next_at` in Python) and you schedule
it in the queue or scheduler you already use, calling again with the next attempt number.

## One attempt

```ts
import { randomMessageId } from 'omniwebhook';
import { createNodeSender } from 'omniwebhook/node';
import { standardSigner } from 'omniwebhook/standard';

const send = createNodeSender({ signer: standardSigner({ secrets: [secreto] }), ledger });

const attempt = await send.execute({
  endpoint: { id: 'ep_42', url: 'https://cliente.example/webhooks' },
  message: { id: randomMessageId(), payload },
  attempt: 1,
});

if (attempt.state === 'pending') await cola.agendar({ ...entrega, attempt: 2 }, attempt.nextAt);
```

```python
from omniwebhook import Delivery, Endpoint, create_sender, random_message_id
from omniwebhook.standard import standard_signer

send = create_sender(signer=standard_signer(secrets=[secreto]), ledger=ledger)

attempt = send.execute(
    Delivery(endpoint=Endpoint("ep_42", "https://cliente.example/webhooks"), message_id=identificador, payload=payload)
)

if attempt.state == "pending":
    cola.agendar(entrega, intento=2, cuando=attempt.next_at)
```

Three things to keep in mind:

- **The message identifier is the same in every attempt.** It is what lets the receiver recognize
  a retry. Store it together with the message; do not generate it on each attempt.
- **The body is bytes** and is sent exactly as it was signed. Serialize it once and store those
  bytes.
- **Each attempt is signed again** with the current time, so a late retry does not arrive with an
  old timestamp.

## In this guide

| | |
|---|---|
| [The outbox](emitir/bandeja-de-salida.md) | Enqueue in the same transaction as the change and dispatch separately, without losing events |
| [Subscriptions](emitir/suscripciones.md) | Each endpoint receives only the event types it asked for |
| [Endpoints that are down](emitir/salud-de-destinos.md) | Pause a failing endpoint and requeue what was left behind |
| [States and retries](emitir/estados-y-reintentos.md) | What state a delivery ends up in and when the next attempt goes |
| [The destination URL policy](emitir/seguridad-de-destinos.md) | Why nothing is delivered to internal addresses, which transport to use and how to resolve names in Workers |
| [The delivery ledger](emitir/registro-de-entregas.md) | Where each attempt is kept and how to query it |
| [Signing](emitir/firma.md) | Rotating the secret, signing with a private key and what to tell the receiver |
| [Headers, size and response](emitir/limites.md) | The limits on what goes out and on what is read from the endpoint |
| [Telemetry](telemetria.md) | Metrics and one span per attempt with OpenTelemetry |
