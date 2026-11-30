# Each endpoint receives only what it asked for

> **Translation.** This is a translation of the [Spanish original](../../emitir/suscripciones.md). If the two disagree, the Spanish text wins.

An event type names what happened, from the general to the particular: `pedido.creado`,
`pedido.item.agregado`. Each endpoint declares which ones it receives with a list of patterns, and
`subscribes` says whether an event is meant for it:

```ts
import { subscribes } from 'omniwebhook';

subscribes(['pedido.*', 'pago.aprobado'], 'pedido.creado'); // true
subscribes(['pedido.*'], 'pago.aprobado'); // false
subscribes(null, 'pago.aprobado'); // true: with no list, it receives everything
```

```python
from omniwebhook import subscribes

subscribes(["pedido.*", "pago.aprobado"], "pedido.creado")  # True
```

| Pattern | Matches |
|---|---|
| `*` | Any type |
| `pedido.*` | Whatever starts with `pedido.`, at any depth. Not `pedido` on its own |
| `pedido.creado` | That exact type |

The wildcard only goes at the end, and matching is case-sensitive. An empty list receives nothing.
A badly written type or pattern raises a configuration error instead of silently not matching: it
is worth validating the patterns with `isEventPattern` (`is_event_pattern`) when the endpoint's
owner saves them.

It is used when enqueuing: for each subscribed endpoint, one entry in the outbox with the same
message identifier. Where the type goes inside the payload is up to you; the usual choice is a
`type` field.
