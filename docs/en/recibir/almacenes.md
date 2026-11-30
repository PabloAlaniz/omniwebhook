# Idempotency stores

> **Translation.** This is a translation of the [Spanish original](../../recibir/almacenes.md). If the two disagree, the Spanish text wins.

The store is what makes an event get processed only once even if the sender sends it twice or two
processes receive it at the same time.

| Store | When to use it |
|---|---|
| Memory | Tests and development. It does not work with more than one process |
| PostgreSQL | Production. Each operation is a single statement |
| Redis | Production, when there is no relational database. Each operation is a script; entries are deleted on their own |
| Key-value | DynamoDB, Workers KV or whichever you have. The guarantee depends on whether it writes conditionally |
| SQLite | Production with Cloudflare D1, libSQL or a single server. Each operation is a single statement |
| Firestore (Python) | Production. Each operation is a transaction |

## PostgreSQL

The table is created once, with the SQL the package returns:

```ts
import { PostgresIdempotencyStore, postgresStoreSchema } from 'omniwebhook';

await pool.query(postgresStoreSchema());
const store = new PostgresIdempotencyStore(pool);
```

```python
from omniwebhook.postgres import PostgresIdempotencyStore, PsycopgClient, postgres_store_schema

with pool.connection() as connection:
    connection.execute(postgres_store_schema())
store = PostgresIdempotencyStore(PsycopgClient(pool.connection))
```

In TypeScript any client works that has a `query(texto, parámetros)` method returning `{ rows }`.
In Python, `PsycopgClient` adapts a psycopg 3 pool; for another client, an object that has
`query(texto, parámetros)`, with `%s` parameters, and returns the rows is enough.

Expired entries do no harm, but they take up space. `purgeExpired(now)` (`purge_expired(now)` in
Python) deletes them; it is a good idea to run it every so often.

## Redis

```ts
import { createClient } from 'redis';
import { nodeRedisClient, RedisIdempotencyStore } from 'omniwebhook';

const redis = createClient({ url });
await redis.connect();
const almacenEnRedis = new RedisIdempotencyStore(nodeRedisClient(redis));
```

```python
import redis
from omniwebhook.redis import RedisIdempotencyStore

almacen_en_redis = RedisIdempotencyStore(redis.Redis.from_url(url))
```

With `ioredis` you use `ioredisClient`. In Python there is also `AsyncRedisIdempotencyStore`, for
`redis.asyncio`. The package does not import any client: it takes yours.

There is nothing to purge: completed entries are deleted when their retention expires. A
reservation whose lease expired is kept for one more day (`graceSeconds`, `grace_seconds`), so that
whoever was delayed can complete it if nobody took it; after that Redis deletes it. This is the
only difference from the other stores, which keep it with no limit.

Keys carry the prefix `omniwebhook:events:`, which is changed with `prefix`.

## Key-value: DynamoDB, Workers KV or your own

`KeyValueIdempotencyStore` works on top of any key-value store with expiry. What changes from one
to another is the client.

```ts
import { dynamoDbClient, KeyValueIdempotencyStore, workersKvClient } from 'omniwebhook';

// DynamoDB: takes the SDK's document client
const enDynamo = new KeyValueIdempotencyStore(dynamoDbClient(db, { table: 'webhooks' }));

// Workers KV: takes the binding
const enWorkersKv = new KeyValueIdempotencyStore(workersKvClient(env.EVENTOS));
```

```python
from omniwebhook.key_value import DynamoDbTableClient, KeyValueIdempotencyStore

en_dynamo = KeyValueIdempotencyStore(DynamoDbTableClient(db))  # the boto3 table resource
```

The DynamoDB table has a string partition key, `pk` (changed with `keyAttribute`,
`key_attribute`), and no sort key. If you enable the table's expiry on the `ttl` attribute, entries
are deleted on their own. In Python there are also `AsyncKeyValueIdempotencyStore` and
`AsyncDynamoDbTableClient`.

**The guarantee is not the same in all of them**, and the store tells you which one it gives in
`guarantee`:

- `atomic`, with DynamoDB: it writes only if nobody changed the entry since it read it. Among
  simultaneous requests for the same event, only one processes it. This is the guarantee of the
  other stores.
- `best-effort`, with Workers KV: it has no conditional write. It avoids duplicates that arrive
  separated in time, which are the sender's retries, but two simultaneous deliveries of the same
  event can both be processed. If you need the full guarantee in a Worker, use D1.

For another store, implement the client: it is three methods.

```ts
import type { KeyValueClient } from 'omniwebhook';

const miCliente: KeyValueClient = {
  conditional: true, // whether put and delete honor onlyIf atomically
  async get(key) {
    const fila = await db.leer(key);
    return fila === null ? null : { value: fila.valor, version: fila.version };
  },
  // Writes only if the stored version is onlyIf; with null, only if the key does not exist.
  put: (key, value, { ttlSeconds, onlyIf }) => db.escribirSi(key, value, ttlSeconds, onlyIf),
  delete: (key, { onlyIf }) => db.borrarSi(key, onlyIf),
};
```

In Python it is the same, with `ttl_seconds` and `only_if`. `MemoryKeyValueClient` is the reference
for what it has to satisfy. As in Redis, an expired reservation is kept for one more day before the
store deletes it.

## SQLite and D1

For SQLite (and for D1, which is also SQLite) the package ships its own variant of the SQL, with
`?` parameters and the same columns as the PostgreSQL table.

In a Cloudflare Worker, `d1Client` adapts the D1 binding. It is a good idea to create the table in
a D1 migration with the SQL from `sqliteStoreSchema()`, copied as is:

```ts
import { createReceiver, d1Client, SqliteIdempotencyStore } from 'omniwebhook';
import { standardScheme } from 'omniwebhook/standard';

const receive = createReceiver({
  verifier: standardScheme({ secrets: [env.WEBHOOK_SECRET] }),
  store: new SqliteIdempotencyStore(d1Client(env.DB)),
});
```

With a synchronous SQLite database (`node:sqlite`, `better-sqlite3` or `bun:sqlite`),
`sqliteClient` adapts it:

```ts
import { DatabaseSync } from 'node:sqlite';
import { SqliteIdempotencyStore, sqliteClient, sqliteStoreSchema } from 'omniwebhook';

const db = new DatabaseSync('webhooks.db');
db.exec(sqliteStoreSchema());
const store = new SqliteIdempotencyStore(sqliteClient(db));
```

In Python, `Sqlite3Client` adapts a `sqlite3` connection, from the standard library. It commits
each statement and runs them one at a time, so the same connection works for several threads if it
is opened with `check_same_thread=False`:

```python
import sqlite3

from omniwebhook.sqlite import Sqlite3Client, SqliteIdempotencyStore, sqlite_store_schema

conexion = sqlite3.connect("webhooks.db", check_same_thread=False)
conexion.executescript(sqlite_store_schema())
store = SqliteIdempotencyStore(Sqlite3Client(conexion))
```

For another client, in both languages an object that runs a statement with `?` parameters, commits
it and returns the rows is enough: `all(sql, parámetros)` in TypeScript and
`query(texto, parámetros)` in Python. In Python there is only a synchronous variant, because
`sqlite3` is not asynchronous; from asynchronous code it can be run in a thread with
`asyncio.to_thread`.

A SQLite file can be shared by the two packages: what one reserves, the other sees.

## Firestore

```python
from omniwebhook.firestore import FirestoreIdempotencyStore

store = FirestoreIdempotencyStore(firestore.Client(), collection="omniwebhook_events")
```

Each entry stores the `expire_time` field. With a TTL policy on that field, Firestore deletes
expired entries on its own.

## Durations

- **`leaseSeconds` / `lease_seconds`** (300 by default): how long a reservation lasts. If your
  function takes longer than that, another process can take the event. Set a lease longer than your
  worst case.
- **`retentionSeconds` / `retention_seconds`** (seven days by default): how long an already
  processed event is remembered. It has to cover the window in which the sender retries.

## Body size

- **`maxBodyBytes` / `max_body_bytes`** (1 MiB by default): a larger body ends in `too_large`, with
  status 413, before the signature is looked at. If your sender sends larger events, raise it.

This limit avoids computing a signature over a huge body, but by the time it reaches the package
the body is already in memory. The limit that protects memory is the one in your server or your
framework: set it to the same value or lower.
