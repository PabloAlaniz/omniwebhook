"""Bandeja de salida sobre SQLite (sección 8.5).

La tabla tiene la misma forma que la del paquete de TypeScript, que la usa también sobre D1: un
mismo archivo lo pueden compartir los dos paquetes.

SQLite no tiene `FOR UPDATE SKIP LOCKED`, y no le hace falta: cada operación es una sola
sentencia, y SQLite deja escribir a una conexión por vez y toma ese permiso antes de leer. Dos
procesos que toman a la vez sobre el mismo archivo se esperan, no se pisan.

Sólo hay variante sincrónica, como el resto de lo que hay sobre SQLite: el módulo `sqlite3` de
la biblioteca estándar no es asincrónico. Desde código asincrónico, conviene correrlo en un
hilo (`asyncio.to_thread`).
"""

import sqlite3
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Final

from omniwebhook.adapters.outbox.memory import checked_settle
from omniwebhook.adapters.outbox.postgres import _claim_params, _enqueue_params, _entries, _requeue_params
from omniwebhook.adapters.stores.postgres import Row
from omniwebhook.adapters.stores.sqlite import SqliteClient, _checked_sqlite_table
from omniwebhook.application.ports import (
    EnqueueRequest,
    OutboxClaimRequest,
    OutboxEntry,
    RequeueRequest,
    SettleRequest,
)

DEFAULT_OUTBOX_TABLE: Final = "omniwebhook_outbox"


def sqlite_outbox_schema(table: str = DEFAULT_OUTBOX_TABLE) -> str:
    """El SQL que crea la tabla de la bandeja y su índice (sección 8.5).

    Son varias sentencias: se corre con `executescript` o en una migración. Se puede correr más
    de una vez. `seq` es la clave de la fila y `(message_id, endpoint_id)` es único. Que `seq`
    sea la clave importa: el `rowid` implícito de SQLite puede cambiar con un `VACUUM`, y es el
    que ordena.
    """
    name = _checked_sqlite_table(table)
    return f"""CREATE TABLE IF NOT EXISTS {name} (
  seq INTEGER PRIMARY KEY,
  message_id TEXT NOT NULL,
  endpoint_id TEXT NOT NULL,
  payload BLOB NOT NULL,
  attempt INTEGER NOT NULL DEFAULT 1,
  available_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending',
  token TEXT,
  lease_expires_at INTEGER,
  UNIQUE (message_id, endpoint_id)
);
CREATE INDEX IF NOT EXISTS {name}_due_idx ON {name} (state, available_at)"""


@dataclass(frozen=True, slots=True)
class _Statements:
    """Las sentencias de cada operación. El nombre de la tabla ya está comprobado."""

    table: str

    @property
    def enqueue(self) -> str:
        return (
            f"INSERT INTO {self.table} (message_id, endpoint_id, payload, available_at) "  # noqa: S608
            "VALUES (?, ?, ?, ?) ON CONFLICT (message_id, endpoint_id) DO NOTHING RETURNING seq"
        )

    @property
    def claim(self) -> str:
        # Una sola sentencia: SQLite toma el permiso de escritura antes de correr la subconsulta,
        # así que dos tomas simultáneas no ven las mismas filas libres.
        return (
            f"UPDATE {self.table} SET token = ?, lease_expires_at = ? "  # noqa: S608
            "WHERE seq IN ("
            f"SELECT seq FROM {self.table} "
            "WHERE state = 'pending' AND available_at <= ? "
            "AND (lease_expires_at IS NULL OR lease_expires_at <= ?) "
            "ORDER BY available_at, seq LIMIT ?) "
            "RETURNING message_id, endpoint_id, payload, attempt, available_at, seq"
        )

    @property
    def _mine(self) -> str:
        return "WHERE message_id = ? AND endpoint_id = ? AND token = ? AND state = 'pending' RETURNING seq"

    @property
    def retry(self) -> str:
        return (
            f"UPDATE {self.table} SET attempt = attempt + 1, available_at = ?, "  # noqa: S608
            f"token = NULL, lease_expires_at = NULL {self._mine}"
        )

    @property
    def close(self) -> str:
        return f"UPDATE {self.table} SET state = ?, token = NULL, lease_expires_at = NULL {self._mine}"  # noqa: S608

    @property
    def requeue(self) -> str:
        return (
            f"UPDATE {self.table} SET state = 'pending', attempt = 1, available_at = ?, "  # noqa: S608
            "token = NULL, lease_expires_at = NULL "
            "WHERE endpoint_id = ? AND state NOT IN ('pending', 'delivered') "
            "AND available_at BETWEEN ? AND ? RETURNING seq"
        )

    @property
    def purge(self) -> str:
        return f"DELETE FROM {self.table} WHERE state <> 'pending' AND available_at < ? RETURNING seq"  # noqa: S608


class SqliteOutbox:
    """Bandeja de salida sobre SQLite (sección 8.5). Sólo hay variante sincrónica.

    Cada operación es una sola sentencia, así que es atómica y sirve con varios procesos sobre el
    mismo archivo. Conviene el modo WAL y un tiempo de espera (`timeout` de `sqlite3.connect`)
    para que una toma que llega mientras otra escribe espere en vez de fallar. La tabla se crea
    con `sqlite_outbox_schema`. Lanza `ConfigurationError` si `table` no es un identificador en
    minúsculas.

    Para encolar en la misma transacción que el cambio que origina el mensaje, se la construye
    con `Sqlite3ConnectionClient(conexion)`: si la transacción no se confirma, el mensaje no
    existe.

    - `client`: quien ejecuta las sentencias, como `Sqlite3Client`.
    - `table`: el nombre de la tabla. Por defecto, `omniwebhook_outbox`.
    """

    def __init__(self, client: SqliteClient, *, table: str = DEFAULT_OUTBOX_TABLE) -> None:
        self._client = client
        self._sql = _Statements(_checked_sqlite_table(table))

    def enqueue(self, request: EnqueueRequest) -> bool:
        return bool(self._client.query(self._sql.enqueue, _enqueue_params(request)))

    def claim(self, request: OutboxClaimRequest) -> list[OutboxEntry]:
        return _entries(self._client.query(self._sql.claim, _claim_params(request)))

    def settle(self, request: SettleRequest) -> bool:
        checked_settle(request)
        pair = (request.message_id, request.endpoint_id, request.token)
        if request.state == "pending":
            return bool(self._client.query(self._sql.retry, (request.next_at, *pair)))
        return bool(self._client.query(self._sql.close, (request.state, *pair)))

    def requeue(self, request: RequeueRequest) -> int:
        return len(self._client.query(self._sql.requeue, _requeue_params(request)))

    def purge_settled_before(self, at: int) -> int:
        """Borra las entradas cerradas que estaban disponibles desde antes de `at`. Devuelve cuántas eran."""
        return len(self._client.query(self._sql.purge, (at,)))


class Sqlite3ConnectionClient:
    """Un cliente sobre una conexión de `sqlite3` ya abierta, que no confirma nada.

    Sirve para encolar dentro de una transacción: confirmar o deshacer queda en manos de quien
    abrió la conexión, por ejemplo con `with conexion:`. A diferencia de `Sqlite3Client`, no
    ordena el acceso entre hilos: la conexión es de quien la abrió.
    """

    def __init__(self, connection: sqlite3.Connection) -> None:
        self._connection = connection

    def query(self, text: str, params: Sequence[object]) -> Sequence[Row]:
        return self._connection.execute(text, params).fetchall()
