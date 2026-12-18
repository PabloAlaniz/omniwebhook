# The delivery ledger

> **Translation.** This is a translation of the [Spanish original](../../emitir/registro-de-entregas.md). If the two disagree, the Spanish text wins.

Each attempt is stored in the ledger, which is a port with a single method. The package comes with
one in memory, for tests, and one on PostgreSQL and another on SQLite, for production. The tables
are the same in both packages: what one records, the other reads.

```ts
import { PostgresDeliveryLedger, postgresLedgerSchema } from 'omniwebhook';

await pool.query(postgresLedgerSchema());
const ledger = new PostgresDeliveryLedger(pool);

const intentos = await ledger.attemptsOf('msg_…', 'ep_42');
await ledger.purgeBefore(Math.floor(Date.now() / 1000) - 30 * 86_400);
```

```python
from omniwebhook.postgres import PostgresDeliveryLedger, PsycopgClient, postgres_ledger_schema

with pool.connection() as connection:
    connection.execute(postgres_ledger_schema())
ledger = PostgresDeliveryLedger(PsycopgClient(pool.connection))
```

The schema's SQL is several statements (the table and two indexes): it is run without parameters.
In Python there is also `AsyncPostgresDeliveryLedger`.

On SQLite or D1 it is the same, with `SqliteDeliveryLedger` and `sqliteLedgerSchema()`
(`sqlite_ledger_schema()` in Python). In a Cloudflare Worker, the schema goes in a D1 migration
and the ledger uses the binding:

```ts
import { d1Client, SqliteDeliveryLedger } from 'omniwebhook';

const ledger = new SqliteDeliveryLedger(d1Client(db));
```

A resend starts again from attempt 1, so the table can have two rows with the same attempt
number; `attemptsOf` (`attempts_of`) returns them in the order in which they were recorded. Old
attempts are not deleted on their own: `purgeBefore(at)` (`purge_before(at)`) deletes the ones
that started before `at`.

For another database, write your own ledger:

```ts
import type { AttemptRecord, DeliveryLedger } from 'omniwebhook';

const ledger: DeliveryLedger = {
  async record(attempt: AttemptRecord) {
    await db.insert('webhook_attempts', attempt);
  },
};
```

```python
class Registro:
    def record(self, attempt: AttemptRecord) -> None:
        db.insert("webhook_attempts", dataclasses.asdict(attempt))
```

The ledger stores the identifier you use to refer to the endpoint, never its URL: a webhook URL
usually carries a token and must not end up in a log.

## Upgrading a table created before

Each attempt also stores why it got no response, if it got none: `timeout` or `network`, in the
`failure` column. That column arrived after the others, so a table created before does not have
it. The ledger tolerates that: it keeps recording each attempt, without that datum, and returns it
as null when reading. To start storing it, the column has to be added once.

On PostgreSQL, running the schema again is enough: it adds the column if it is missing.

SQLite has no way to add a column "if it is missing", so the step is separate and is run only
once. On D1 it goes in a new migration, with the SQL the function returns:
`ALTER TABLE omniwebhook_attempts ADD COLUMN failure TEXT`.

```ts
import { sqliteLedgerUpgrade } from 'omniwebhook';

db.exec(sqliteLedgerUpgrade());
```

```python
from omniwebhook.sqlite import sqlite_ledger_upgrade

db.execute(sqlite_ledger_upgrade())
```

On a table that already has the column, that `ALTER TABLE` fails with `duplicate column name`: a
table created with this version's schema does not need it.

The ledger checks whether the table has the column only once, the first time it is used. After
upgrading it, processes that were already running start storing the datum when they restart.
