# Without losing events: the outbox

> **Translation.** This is a translation of the [Spanish original](../../emitir/bandeja-de-salida.md). If the two disagree, the Spanish text wins.

The example in [one attempt](../emitir.md) has a gap: if the process crashes between the attempt and `cola.agendar`, the
retry is lost. And before that, if the change that causes the webhook is saved but the send
fails, the event never goes out. The outbox closes both.

**Enqueuing** goes in the same transaction as the business change. If the transaction does not
commit, the webhook does not exist; if it commits, it is not lost:

```ts
import { PostgresOutbox, randomMessageId } from 'omniwebhook';

const conexion = await pool.connect();
try {
  await conexion.query('BEGIN');
  await conexion.query('INSERT INTO pedidos (id) VALUES ($1)', ['pedido-1']);
  await new PostgresOutbox(conexion).enqueue({
    messageId: randomMessageId(),
    endpointId: 'ep_42',
    payload,
    now: Math.floor(Date.now() / 1000),
  });
  await conexion.query('COMMIT');
} finally {
  conexion.release();
}
```

```python
from omniwebhook import EnqueueRequest
from omniwebhook.postgres import PostgresOutbox, PsycopgConnectionClient

with pool.connection() as conexion:  # commits on exit, or rolls back if anything raises
    conexion.execute("INSERT INTO pedidos (id) VALUES (%s)", ("pedido-1",))
    PostgresOutbox(PsycopgConnectionClient(conexion)).enqueue(
        EnqueueRequest(message_id=identificador, endpoint_id="ep_42", payload=payload, now=ahora)
    )
```

**Dispatching** runs separately. Each call claims a batch of the pending deliveries that are
already due, makes one attempt per delivery and settles it with the result; what has to be retried
goes out again when it is due:

```ts
import { createDispatcher, PostgresOutbox } from 'omniwebhook';

const despacho = createDispatcher({
  outbox: new PostgresOutbox(pool),
  // Your endpoints: the outbox stores only the identifier, never the URL.
  endpoints: { resolve: async (id) => db.destinoHabilitado(id) }, // { url } or null
  sender: send, // the createNodeSender from the sending guide
});

const tanda = await despacho.execute();
// tanda.dispatched: what was attempted or cancelled, and how it ended up. tanda.failures: the deliveries where something threw.
```

```python
from omniwebhook import create_dispatcher
from omniwebhook.postgres import PostgresOutbox, PsycopgClient

despacho = create_dispatcher(
    outbox=PostgresOutbox(PsycopgClient(pool.connection)), endpoints=destinos, sender=send
)
tanda = despacho.execute()
```

It does not come with a scheduler: call it every few seconds from a cron, a job in your queue or a
loop. Several processes can dispatch at the same time without delivering the same thing twice.

What is worth knowing:

- **At least once.** If the process crashes after delivering and before settling, the message
  goes out again, with the same identifier. The receiver recognizes it as a repeat.
- **No ordering.** Two messages for the same endpoint can arrive in any order.
- **An endpoint that does not exist or is disabled** (`resolve` returns `null`, `None`) cancels
  the delivery without attempting it.
- **One secret per endpoint.** `sender` is anything with `execute`: if each endpoint has its own
  secret, pass an object that picks the sender based on `delivery.endpoint.id`.
- **`leaseSeconds` (`lease_seconds`) has to last longer than a whole batch**: the limit times the
  timeout of one attempt. The defaults, 10 deliveries and 300 seconds, are enough.
- **Enqueuing the same message twice for the same endpoint does not duplicate it.**

There is an in-memory outbox (`MemoryOutbox`), for tests, and one on PostgreSQL. The table is
created with `postgresOutboxSchema()` (`postgres_outbox_schema()`) and is the same in both
packages: one service can enqueue in one language and another can dispatch in the other. In Python
there are also `AsyncPostgresOutbox` and `create_async_dispatcher`. There is a
[complete example](../../../examples/python-outbox/app.py).
