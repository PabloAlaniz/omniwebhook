# El registro de entregas

Cada intento se guarda en el registro, que es un puerto con un solo método. El paquete trae uno en
memoria, para tests, y uno sobre PostgreSQL y otro sobre SQLite, para producción. Las tablas son
las mismas en los dos paquetes: lo que registra uno lo lee el otro.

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

El SQL del esquema son varias sentencias (la tabla y dos índices): se corre sin parámetros. En
Python también está `AsyncPostgresDeliveryLedger`.

Sobre SQLite o D1 es igual, con `SqliteDeliveryLedger` y `sqliteLedgerSchema()`
(`sqlite_ledger_schema()` en Python). En un Worker de Cloudflare, el esquema va en una migración de
D1 y el registro usa el binding:

```ts
import { d1Client, SqliteDeliveryLedger } from 'omniwebhook';

const ledger = new SqliteDeliveryLedger(d1Client(db));
```

Un reenvío vuelve a empezar desde el intento 1, así que en la tabla puede haber dos filas con el
mismo número de intento; `attemptsOf` (`attempts_of`) las devuelve en el orden en que se
registraron. Los intentos viejos no se borran solos: `purgeBefore(at)` (`purge_before(at)`) borra
los que empezaron antes de `at`.

Para otra base, escribí tu propio registro:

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

El registro guarda el identificador con el que vos llamás al destino, nunca su URL: una URL de
webhook suele llevar un token y no tiene que terminar en un log.

## Actualizar una tabla creada antes

Cada intento guarda también por qué no tuvo respuesta, si no la tuvo: `timeout` o `network`, en la
columna `failure`. Esa columna llegó después que las demás, así que una tabla creada antes no la
tiene. El registro lo tolera: sigue guardando cada intento, sin ese dato, y al leerlo lo devuelve
nulo. Para empezar a guardarlo hay que agregarle la columna una vez.

En PostgreSQL alcanza con correr el esquema de nuevo: agrega la columna si falta.

En SQLite no hay forma de agregar una columna «si falta», así que el paso va aparte y se corre una
sola vez. En D1 va en una migración nueva, con el SQL que devuelve la función:
`ALTER TABLE omniwebhook_attempts ADD COLUMN failure TEXT`.

```ts
import { sqliteLedgerUpgrade } from 'omniwebhook';

db.exec(sqliteLedgerUpgrade());
```

```python
from omniwebhook.sqlite import sqlite_ledger_upgrade

db.execute(sqlite_ledger_upgrade())
```

Sobre una tabla que ya tiene la columna, ese `ALTER TABLE` falla con `duplicate column name`: una
tabla creada con el esquema de esta versión no lo necesita.

El registro mira si la tabla tiene la columna una sola vez, la primera vez que se usa. Después de
actualizarla, los procesos que ya estaban corriendo empiezan a guardar el dato cuando se reinician.
