# Almacenes de reservas

El almacén es lo que hace que un evento se procese una sola vez aunque el emisor lo mande dos veces
o lo reciban dos procesos a la vez.

| Almacén | Cuándo usarlo |
|---|---|
| Memoria | Tests y desarrollo. No sirve con más de un proceso |
| PostgreSQL | Producción. Cada operación es una sola sentencia |
| Redis | Producción, cuando no hay base relacional. Cada operación es un script; las entradas se borran solas |
| Clave-valor | DynamoDB, Workers KV o el que tengas. La garantía depende de si escribe con condición |
| SQLite | Producción con D1 de Cloudflare, libSQL o un solo servidor. Cada operación es una sola sentencia |
| Firestore (Python) | Producción. Cada operación es una transacción |

## PostgreSQL

La tabla se crea una vez, con el SQL que devuelve el paquete:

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

En TypeScript sirve cualquier cliente con un método `query(texto, parámetros)` que devuelva
`{ rows }`. En Python, `PsycopgClient` adapta un pool de psycopg 3; para otro cliente alcanza con un
objeto que tenga `query(texto, parámetros)`, con parámetros `%s`, y devuelva las filas.

Las entradas vencidas no molestan, pero ocupan lugar. `purgeExpired(now)` (`purge_expired(now)` en
Python) las borra; conviene correrlo cada tanto.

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

Con `ioredis` se usa `ioredisClient`. En Python también está `AsyncRedisIdempotencyStore`, para
`redis.asyncio`. El paquete no importa ningún cliente: recibe el tuyo.

No hay nada que purgar: lo completado se borra al vencer su retención. Una reserva cuyo plazo
venció se conserva un día más (`graceSeconds`, `grace_seconds`), para que quien se demoró pueda
completarla si nadie la tomó; después Redis la borra. Es la única diferencia con los otros
almacenes, que la conservan sin límite.

Las claves llevan el prefijo `omniwebhook:events:`, que se cambia con `prefix`.

## Clave-valor: DynamoDB, Workers KV o el tuyo

`KeyValueIdempotencyStore` funciona sobre cualquier almacén clave-valor con vencimiento. Lo que
cambia de uno a otro es el cliente.

```ts
import { dynamoDbClient, KeyValueIdempotencyStore, workersKvClient } from 'omniwebhook';

// DynamoDB: recibe el cliente de documentos del SDK
const enDynamo = new KeyValueIdempotencyStore(dynamoDbClient(db, { table: 'webhooks' }));

// Workers KV: recibe el binding
const enWorkersKv = new KeyValueIdempotencyStore(workersKvClient(env.EVENTOS));
```

```python
from omniwebhook.key_value import DynamoDbTableClient, KeyValueIdempotencyStore

en_dynamo = KeyValueIdempotencyStore(DynamoDbTableClient(db))  # el recurso de tabla de boto3
```

La tabla de DynamoDB tiene una clave de partición de texto, `pk` (se cambia con `keyAttribute`,
`key_attribute`), y ninguna de ordenamiento. Si activás el vencimiento de la tabla sobre el
atributo `ttl`, las entradas se borran solas. En Python también están
`AsyncKeyValueIdempotencyStore` y `AsyncDynamoDbTableClient`.

**La garantía no es la misma en todos**, y el almacén te la dice en `guarantee`:

- `atomic`, con DynamoDB: escribe sólo si nadie cambió la entrada desde que la leyó. Entre
  pedidos simultáneos por el mismo evento, uno solo lo procesa. Es la garantía de los otros
  almacenes.
- `best-effort`, con Workers KV: no tiene escritura condicional. Evita los duplicados que llegan
  separados en el tiempo, que son los reintentos del emisor, pero dos entregas simultáneas del
  mismo evento pueden procesarse las dos. Si en un Worker necesitás la garantía completa, usá D1.

Para otro almacén, implementá el cliente: son tres métodos.

```ts
import type { KeyValueClient } from 'omniwebhook';

const miCliente: KeyValueClient = {
  conditional: true, // si put y delete respetan onlyIf de forma atómica
  async get(key) {
    const fila = await db.leer(key);
    return fila === null ? null : { value: fila.valor, version: fila.version };
  },
  // Escribe sólo si la versión guardada es onlyIf; con null, sólo si la clave no existe.
  put: (key, value, { ttlSeconds, onlyIf }) => db.escribirSi(key, value, ttlSeconds, onlyIf),
  delete: (key, { onlyIf }) => db.borrarSi(key, onlyIf),
};
```

En Python es lo mismo, con `ttl_seconds` y `only_if`. `MemoryKeyValueClient` es la referencia de
lo que tiene que cumplir. Como en Redis, una reserva vencida se conserva un día más antes de que
el almacén la borre.

## SQLite y D1

Para SQLite (y para D1, que también es SQLite) el paquete trae su propia variante del SQL, con
parámetros `?` y las mismas columnas que la tabla de PostgreSQL.

En un Worker de Cloudflare, `d1Client` adapta el binding de D1. Conviene crear la tabla en una
migración de D1 con el SQL de `sqliteStoreSchema()`, copiado tal cual:

```ts
import { createReceiver, d1Client, SqliteIdempotencyStore } from 'omniwebhook';
import { standardScheme } from 'omniwebhook/standard';

const receive = createReceiver({
  verifier: standardScheme({ secrets: [env.WEBHOOK_SECRET] }),
  store: new SqliteIdempotencyStore(d1Client(env.DB)),
});
```

Con una base SQLite sincrónica (`node:sqlite`, `better-sqlite3` o `bun:sqlite`), `sqliteClient`
la adapta:

```ts
import { DatabaseSync } from 'node:sqlite';
import { SqliteIdempotencyStore, sqliteClient, sqliteStoreSchema } from 'omniwebhook';

const db = new DatabaseSync('webhooks.db');
db.exec(sqliteStoreSchema());
const store = new SqliteIdempotencyStore(sqliteClient(db));
```

En Python, `Sqlite3Client` adapta una conexión de `sqlite3`, de la biblioteca estándar. Confirma
cada sentencia y las ejecuta de a una, así que la misma conexión sirve para varios hilos si se abre
con `check_same_thread=False`:

```python
import sqlite3

from omniwebhook.sqlite import Sqlite3Client, SqliteIdempotencyStore, sqlite_store_schema

conexion = sqlite3.connect("webhooks.db", check_same_thread=False)
conexion.executescript(sqlite_store_schema())
store = SqliteIdempotencyStore(Sqlite3Client(conexion))
```

Para otro cliente, en los dos lenguajes alcanza con un objeto que ejecute una sentencia con
parámetros `?`, la confirme y devuelva las filas: `all(sql, parámetros)` en TypeScript y
`query(texto, parámetros)` en Python. En Python sólo hay variante sincrónica, porque `sqlite3` no es
asincrónico; desde código asincrónico se puede correr en un hilo con `asyncio.to_thread`.

Un archivo SQLite lo pueden compartir los dos paquetes: lo que reserva uno lo ve el otro.

## Firestore

```python
from omniwebhook.firestore import FirestoreIdempotencyStore

store = FirestoreIdempotencyStore(firestore.Client(), collection="omniwebhook_events")
```

Cada entrada guarda el campo `expire_time`. Con una política de TTL sobre ese campo, Firestore borra
solo lo vencido.

## Plazos

- **`leaseSeconds` / `lease_seconds`** (300 por defecto): cuánto dura una reserva. Si tu función
  tarda más que eso, otro proceso puede tomar el evento. Poné un plazo mayor que tu peor caso.
- **`retentionSeconds` / `retention_seconds`** (siete días por defecto): cuánto se recuerda un
  evento ya procesado. Tiene que cubrir la ventana en la que el emisor reintenta.

## Tamaño del cuerpo

- **`maxBodyBytes` / `max_body_bytes`** (1 MiB por defecto): un cuerpo más grande termina en
  `too_large`, con estado 413, antes de mirar la firma. Si tu emisor manda eventos más grandes,
  subilo.

Este límite evita calcular una firma sobre un cuerpo enorme, pero cuando llega al paquete el
cuerpo ya está en memoria. El límite que protege la memoria es el de tu servidor o tu framework:
configuralo igual o más bajo.
