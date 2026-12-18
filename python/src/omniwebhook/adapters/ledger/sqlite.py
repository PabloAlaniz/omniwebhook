"""Registro de entregas sobre SQLite (sección 8.4).

Cada intento es una fila. La tabla tiene la misma forma que la del paquete de TypeScript.
Sólo hay variante sincrónica, como el almacén de reservas sobre SQLite.

SQLite no tiene `ADD COLUMN IF NOT EXISTS`: una tabla creada antes de que existiera la columna
`failure` se actualiza una sola vez con `sqlite_ledger_upgrade`. Mientras no la tenga, el registro
guarda los intentos sin ese dato y lo lee nulo (sección 8.4).
"""

from dataclasses import dataclass
from typing import Final

from omniwebhook.adapters.ledger.postgres import (
    _params,
    _record,
    failure_summary,
    failures_query,
    insert_statement,
    select_statement,
)
from omniwebhook.adapters.stores.sqlite import SqliteClient, _checked_sqlite_table
from omniwebhook.application.ports import AttemptRecord
from omniwebhook.domain.endpoint_health import FailureSummary

DEFAULT_LEDGER_TABLE: Final = "omniwebhook_attempts"


def sqlite_ledger_schema(table: str = DEFAULT_LEDGER_TABLE) -> str:
    """El SQL que crea la tabla de intentos y sus índices.

    Son varias sentencias: se corre con `executescript` o en una migración. Se puede correr
    más de una vez.
    """
    name = _checked_sqlite_table(table)
    return f"""CREATE TABLE IF NOT EXISTS {name} (
  id INTEGER PRIMARY KEY,
  message_id TEXT NOT NULL,
  endpoint_id TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  at INTEGER NOT NULL,
  delivery_class TEXT NOT NULL,
  state TEXT NOT NULL,
  status INTEGER,
  problem TEXT,
  duration_ms INTEGER NOT NULL,
  next_at INTEGER,
  failure TEXT
);
CREATE INDEX IF NOT EXISTS {name}_message_idx ON {name} (message_id, endpoint_id);
CREATE INDEX IF NOT EXISTS {name}_endpoint_idx ON {name} (endpoint_id, at)"""


def sqlite_ledger_upgrade(table: str = DEFAULT_LEDGER_TABLE) -> str:
    """El SQL que le agrega la columna `failure` a una tabla de intentos creada antes (sección 8.4).

    Se corre una sola vez, como una migración: SQLite no tiene `ADD COLUMN IF NOT EXISTS`, así que
    sobre una tabla que ya tiene la columna falla con `duplicate column name`. Una tabla creada con
    `sqlite_ledger_schema` de esta versión ya la tiene. Sin correrlo, el registro sigue guardando
    los intentos, pero sin el motivo del fallo.
    """
    return f"ALTER TABLE {_checked_sqlite_table(table)} ADD COLUMN failure TEXT"


@dataclass(frozen=True, slots=True)
class _Statements:
    """Las sentencias de cada operación. El nombre de la tabla ya está comprobado."""

    table: str

    @property
    def columns(self) -> str:
        # El nombre ya está comprobado y `PRAGMA` no acepta parámetros. La segunda columna es el nombre.
        return f"PRAGMA table_info({self.table})"

    def record(self, *, with_failure: bool) -> str:
        return insert_statement(self.table, "?", with_failure=with_failure)

    def attempts_of(self, *, with_failure: bool) -> str:
        return select_statement(self.table, "?", with_failure=with_failure)

    @property
    def failures(self) -> str:
        return failures_query(self.table, "?")

    @property
    def purge(self) -> str:
        return f"DELETE FROM {self.table} WHERE at < ? RETURNING id"  # noqa: S608


class SqliteDeliveryLedger:
    """Registro de entregas sobre SQLite (sección 8.4). Cada intento es una fila.

    La tabla se crea con `sqlite_ledger_schema`; una creada antes de que existiera la columna
    `failure` se actualiza con `sqlite_ledger_upgrade`. Mientras no la tenga, guarda los intentos
    sin ese dato. Cumple también `EndpointFailureSource`, así que sirve como `health` del despacho.
    Lanza `ConfigurationError` si `table` no es un identificador en minúsculas.

    - `client`: quien ejecuta las sentencias, como `Sqlite3Client`.
    - `table`: el nombre de la tabla. Por defecto, `omniwebhook_attempts`.
    """

    def __init__(self, client: SqliteClient, *, table: str = DEFAULT_LEDGER_TABLE) -> None:
        self._client = client
        self._sql = _Statements(_checked_sqlite_table(table))
        self._with_failure: bool | None = None

    def _has_failure(self) -> bool:
        if self._with_failure is None:
            rows = self._client.query(self._sql.columns, ())
            self._with_failure = any(row[1] == "failure" for row in rows)
        return self._with_failure

    def record(self, attempt: AttemptRecord) -> None:
        with_failure = self._has_failure()
        self._client.query(
            self._sql.record(with_failure=with_failure), _params(attempt, with_failure=with_failure)
        )

    def attempts_of(self, message_id: str, endpoint_id: str) -> list[AttemptRecord]:
        """Los intentos de un mensaje hacia un destino, en el orden en que se registraron."""
        query = self._sql.attempts_of(with_failure=self._has_failure())
        return [_record(row) for row in self._client.query(query, (message_id, endpoint_id))]

    def failures_of(self, endpoint_id: str, since: int) -> FailureSummary:
        """El resumen de fallos de un destino desde `since` (sección 8.5)."""
        return failure_summary(
            self._client.query(self._sql.failures, (endpoint_id, since, endpoint_id, since))
        )

    def purge_before(self, at: int) -> int:
        """Borra los intentos que empezaron antes de `at` y devuelve cuántos eran."""
        return len(self._client.query(self._sql.purge, (at,)))
