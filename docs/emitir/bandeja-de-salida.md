# Sin perder eventos: la bandeja de salida

El ejemplo de [un intento](../emitir.md) tiene un hueco: si el proceso se cae entre el intento y `cola.agendar`, el
reintento se pierde. Y antes de eso, si el cambio que origina el webhook se guarda pero el envío
falla, el evento nunca sale. La bandeja de salida cierra los dos.

**Encolar** va en la misma transacción que el cambio del negocio. Si la transacción no se
confirma, el webhook no existe; si se confirma, no se pierde:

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

with pool.connection() as conexion:  # confirma al salir, o deshace si algo lanza
    conexion.execute("INSERT INTO pedidos (id) VALUES (%s)", ("pedido-1",))
    PostgresOutbox(PsycopgConnectionClient(conexion)).enqueue(
        EnqueueRequest(message_id=identificador, endpoint_id="ep_42", payload=payload, now=ahora)
    )
```

**Despachar** corre aparte. Cada llamada toma una tanda de lo pendiente que ya venció, hace un
intento por entrega y la cierra con el resultado; lo que hay que reintentar vuelve a salir cuando
corresponde:

```ts
import { createDispatcher, PostgresOutbox } from 'omniwebhook';

const despacho = createDispatcher({
  outbox: new PostgresOutbox(pool),
  // Tus destinos: la bandeja guarda sólo el identificador, nunca la URL.
  endpoints: { resolve: async (id) => db.destinoHabilitado(id) }, // { url } o null
  sender: send, // el createNodeSender de la guía para emitir
});

const tanda = await despacho.execute();
// tanda.dispatched: lo que se intentó o se canceló, y cómo quedó. tanda.failures: las entregas con las que algo lanzó.
```

```python
from omniwebhook import create_dispatcher
from omniwebhook.postgres import PostgresOutbox, PsycopgClient

despacho = create_dispatcher(
    outbox=PostgresOutbox(PsycopgClient(pool.connection)), endpoints=destinos, sender=send
)
tanda = despacho.execute()
```

No trae planificador: llamalo cada pocos segundos desde un cron, un trabajo de tu cola o un
bucle. Varios procesos pueden despachar a la vez sin entregar lo mismo dos veces.

Lo que conviene saber:

- **Al menos una vez.** Si el proceso se cae después de entregar y antes de cerrar, el mensaje
  sale de nuevo, con el mismo identificador. Quien recibe lo reconoce como repetido.
- **Sin orden.** Dos mensajes para un mismo destino pueden llegar en cualquier orden.
- **Un destino que no existe o está deshabilitado** (`resolve` devuelve `null`, `None`) cancela
  la entrega sin intentarla.
- **Un secreto por destino.** El directorio puede devolver, junto con la URL, el firmante del
  destino: `{ url, signer }` (`ResolvedEndpoint(url, signer=...)`). Sus mensajes se firman con
  él y los demás con el de `sender`. Está explicado en [la firma](firma.md).
- **`leaseSeconds` (`lease_seconds`) tiene que durar más que una tanda entera**: el límite por el
  tiempo de espera de un intento. Los valores por defecto, 10 entregas y 300 segundos, alcanzan.
- **Encolar dos veces el mismo mensaje para el mismo destino no lo duplica.**

Hay bandeja en memoria (`MemoryOutbox`), para tests, y sobre PostgreSQL y
[SQLite](#sobre-sqlite-y-d1).
La tabla de PostgreSQL se crea con `postgresOutboxSchema()` (`postgres_outbox_schema()`) y es la
misma en los dos paquetes: un servicio puede encolar en un lenguaje y otro despachar en el otro.
En Python están también `AsyncPostgresOutbox` y `create_async_dispatcher`. Hay un
[ejemplo completo](../../examples/python-outbox/app.py).

## Sobre SQLite y D1

`SqliteOutbox` hace lo mismo sobre SQLite: un solo servidor, libSQL o D1 de Cloudflare. La tabla
se crea con `sqliteOutboxSchema()` (`sqlite_outbox_schema()`) y también es la misma en los dos
paquetes, así que un mismo archivo lo pueden compartir.

SQLite deja escribir a una sola conexión por vez. Cada operación de la bandeja es una sola
sentencia, así que dos procesos que despachan sobre el mismo archivo no se llevan la misma
entrega: el segundo espera a que el primero termine. Para que espere en vez de fallar con
«database is locked», conviene abrir la base en modo WAL y con un tiempo de espera. Ver la
[decisión 0012](../adr/0012-bandeja-sobre-sqlite.md).

Para encolar en la misma transacción que el cambio, en TypeScript alcanza con usar la misma
conexión mientras la transacción está abierta. Todo lo que use esa conexión en ese rato entra en
la transacción:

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

En Python, `Sqlite3Client` confirma cada sentencia; para encolar dentro de una transacción está
`Sqlite3ConnectionClient`, que no confirma nada. `isolation_level="IMMEDIATE"` hace que la
transacción pida el permiso de escritura al empezar, en vez de fallar a mitad de camino si otro
proceso escribió en el medio:

```python
import sqlite3

from omniwebhook import EnqueueRequest
from omniwebhook.sqlite import Sqlite3ConnectionClient, SqliteOutbox, sqlite_outbox_schema

conexion = sqlite3.connect("webhooks.db", timeout=5, isolation_level="IMMEDIATE")
conexion.execute("PRAGMA journal_mode = WAL")
conexion.executescript(sqlite_outbox_schema())

with conexion:  # confirma al salir, o deshace si algo lanza
    conexion.execute("INSERT INTO pedidos (id) VALUES (?)", ("pedido-1",))
    SqliteOutbox(Sqlite3ConnectionClient(conexion)).enqueue(
        EnqueueRequest(message_id=identificador, endpoint_id="ep_42", payload=payload, now=ahora)
    )
```

Para despachar, la bandeja va con `Sqlite3Client`, que confirma cada sentencia. En Python hay
sólo variante sincrónica, porque `sqlite3` no es asincrónico; desde código asincrónico se puede
correr el despacho en un hilo con `asyncio.to_thread`.

En un Worker, `d1Client` adapta el binding de D1, y la tabla conviene crearla en una migración
con el SQL de `sqliteOutboxSchema()`:

```ts
import { d1Client, SqliteOutbox } from 'omniwebhook';

const bandeja = new SqliteOutbox(d1Client(env.DB));
```

D1 no tiene transacciones interactivas: encolar no puede ir en la misma transacción que el
cambio. Encolá después de guardar el cambio, sabiendo que si el Worker se corta justo entre las
dos cosas el evento no sale.
