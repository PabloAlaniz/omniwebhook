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
- **One secret per endpoint.** The directory can return, together with the URL, the endpoint's
  signer: `{ url, signer }` (`ResolvedEndpoint(url, signer=...)`). Its messages are signed with
  it and the rest with the `sender`'s. It is explained in [signing](firma.md).
- **`leaseSeconds` (`lease_seconds`) has to last longer than a whole batch**: the limit times the
  timeout of one attempt. The defaults, 10 deliveries and 300 seconds, are enough.
- **Enqueuing the same message twice for the same endpoint does not duplicate it.**

There is an in-memory outbox (`MemoryOutbox`), for tests, and one on PostgreSQL and on
[SQLite](#on-sqlite-and-d1). The PostgreSQL table is created with `postgresOutboxSchema()`
(`postgres_outbox_schema()`) and is the same in both packages: one service can enqueue in one
language and another can dispatch in the other. In Python there are also `AsyncPostgresOutbox`
and `create_async_dispatcher`. There is a
[complete example](../../../examples/python-outbox/app.py).

## On SQLite and D1

`SqliteOutbox` does the same on SQLite: a single server, libSQL or Cloudflare D1. The table is
created with `sqliteOutboxSchema()` (`sqlite_outbox_schema()`) and is also the same in both
packages, so they can share the same file.

SQLite lets only one connection write at a time. Each outbox operation is a single statement, so
two processes dispatching on the same file do not take the same delivery: the second one waits
for the first to finish. So that it waits instead of failing with "database is locked", open the
database in WAL mode and with a busy timeout. See
[decision 0012](../adr/0012-bandeja-sobre-sqlite.md).

To enqueue in the same transaction as the change, in TypeScript it is enough to use the same
connection while the transaction is open. Everything that uses that connection in the meantime
goes into the transaction:

```ts
import { DatabaseSync } from 'node:sqlite';
import { randomMessageId, SqliteOutbox, sqliteClient, sqliteOutboxSchema } from 'omniwebhook';

const base = new DatabaseSync('webhooks.db');
base.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000');
base.exec(sqliteOutboxSchema());
const bandeja = new SqliteOutbox(sqliteClient(base));

base.exec('BEGIN IMMEDIATE');
try {
  base.prepare('INSERT INTO pedidos (id) VALUES (?)').run('pedido-1');
  await bandeja.enqueue({
    messageId: randomMessageId(),
    endpointId: 'ep_42',
    payload,
    now: Math.floor(Date.now() / 1000),
  });
  base.exec('COMMIT');
} catch (error) {
  base.exec('ROLLBACK');
  throw error;
}
```

In Python, `Sqlite3Client` commits every statement; to enqueue inside a transaction there is
`Sqlite3ConnectionClient`, which commits nothing. `isolation_level="IMMEDIATE"` makes the
transaction ask for the write permission when it starts, instead of failing halfway if another
process wrote in between:

```python
import sqlite3

from omniwebhook import EnqueueRequest
from omniwebhook.sqlite import Sqlite3ConnectionClient, SqliteOutbox, sqlite_outbox_schema

conexion = sqlite3.connect("webhooks.db", timeout=5, isolation_level="IMMEDIATE")
conexion.execute("PRAGMA journal_mode = WAL")
conexion.executescript(sqlite_outbox_schema())

with conexion:  # commits on exit, or rolls back if something raises
    conexion.execute("INSERT INTO pedidos (id) VALUES (?)", ("pedido-1",))
    SqliteOutbox(Sqlite3ConnectionClient(conexion)).enqueue(
        EnqueueRequest(message_id=identificador, endpoint_id="ep_42", payload=payload, now=ahora)
    )
```

To dispatch, the outbox goes with `Sqlite3Client`, which commits every statement. In Python
there is only a synchronous variant, because `sqlite3` is not asynchronous; from asynchronous
code the dispatch can run in a thread with `asyncio.to_thread`.

In a Worker, `d1Client` adapts the D1 binding, and the table is best created in a migration with
the SQL from `sqliteOutboxSchema()`:

```ts
import { d1Client, SqliteOutbox } from 'omniwebhook';

const bandeja = new SqliteOutbox(d1Client(env.DB));
```

D1 has no interactive transactions: enqueuing cannot go in the same transaction as the change.
Enqueue after saving the change, knowing that if the Worker is cut off right between the two the
event does not go out.
