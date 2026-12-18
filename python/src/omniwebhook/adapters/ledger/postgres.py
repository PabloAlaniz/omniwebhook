"""Registro de entregas sobre PostgreSQL (sección 8.4).

Cada intento es una fila. La tabla es la misma que usa el paquete de TypeScript.

La columna `failure` llegó después que las demás. Una tabla creada antes la recibe corriendo el
esquema de nuevo; mientras no la tenga, el registro guarda los intentos sin ese dato y lo lee nulo
(sección 8.4). Si la tiene o no se pregunta una vez, en el primer uso.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, Final, cast

from omniwebhook.adapters.stores.postgres import AsyncSqlClient, Row, SqlClient, _checked_table
from omniwebhook.application.ports import AttemptRecord
from omniwebhook.domain.endpoint_health import FailureSummary

DEFAULT_LEDGER_TABLE: Final = "omniwebhook_attempts"

_BASE_COLUMNS: Final = (
    "message_id, endpoint_id, attempt, at, delivery_class, state, status, problem, duration_ms, next_at"
)
_COLUMNS: Final = f"{_BASE_COLUMNS}, failure"
# Lo que se lee de una tabla que todavía no tiene la columna `failure`: el dato sale nulo.
_COLUMNS_WITHOUT_FAILURE: Final = f"{_BASE_COLUMNS}, NULL"


def postgres_ledger_schema(table: str = DEFAULT_LEDGER_TABLE) -> str:
    """El SQL que crea la tabla de intentos y sus índices.

    Son varias sentencias: se corre sin parámetros. Se puede correr más de una vez, y correrlo
    sobre una tabla creada antes de que existiera la columna `failure` se la agrega.
    """
    name = _checked_table(table)
    # Los índices viven en el esquema de su tabla: su nombre va sin esquema.
    bare = name.rpartition(".")[2]
    return f"""CREATE TABLE IF NOT EXISTS {name} (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  message_id text NOT NULL,
  endpoint_id text NOT NULL,
  attempt integer NOT NULL,
  at bigint NOT NULL,
  delivery_class text NOT NULL,
  state text NOT NULL,
  status integer,
  problem text,
  duration_ms bigint NOT NULL,
  next_at bigint,
  failure text
);
ALTER TABLE {name} ADD COLUMN IF NOT EXISTS failure text;
CREATE INDEX IF NOT EXISTS {bare}_message_idx ON {name} (message_id, endpoint_id);
CREATE INDEX IF NOT EXISTS {bare}_endpoint_idx ON {name} (endpoint_id, at)"""


def failures_query(table: str, mark: str) -> str:
    """El resumen de fallos de un destino (sección 8.5), en una sola consulta.

    Los intentos desde `since` posteriores a la última entrega. Recibe el destino y `since`
    dos veces cada uno.
    """
    # El nombre de la tabla ya está comprobado; los valores van como parámetros.
    return (
        "SELECT COUNT(*), MIN(at), "  # noqa: S608
        "COALESCE(MAX(CASE WHEN delivery_class = 'gone' THEN 1 ELSE 0 END), 0) "
        f"FROM {table} WHERE endpoint_id = {mark} AND at >= {mark} "
        f"AND id > (SELECT COALESCE(MAX(id), 0) FROM {table} "
        f"WHERE endpoint_id = {mark} AND at >= {mark} AND delivery_class = 'delivered')"
    )


def failure_summary(rows: Sequence[Sequence[object]]) -> FailureSummary:
    """El resumen de fallos de un destino a partir de la única fila que devuelve la consulta."""
    failures, failing_since, gone = rows[0]
    return FailureSummary(
        failures=int(str(failures)),
        failing_since=None if failing_since is None else int(str(failing_since)),
        gone=int(str(gone)) == 1,
    )


def insert_statement(table: str, mark: str, *, with_failure: bool) -> str:
    """El `INSERT` de un intento, con la columna `failure` o sin ella. Va con `_params`."""
    columns = _COLUMNS if with_failure else _BASE_COLUMNS
    marks = ", ".join([mark] * (columns.count(",") + 1))
    return f"INSERT INTO {table} ({columns}) VALUES ({marks}) RETURNING id"  # noqa: S608


def select_statement(table: str, mark: str, *, with_failure: bool) -> str:
    """Los intentos de un mensaje hacia un destino. Sin la columna `failure`, el dato sale nulo."""
    columns = _COLUMNS if with_failure else _COLUMNS_WITHOUT_FAILURE
    return (
        f"SELECT {columns} FROM {table} "  # noqa: S608
        f"WHERE message_id = {mark} AND endpoint_id = {mark} ORDER BY id"
    )


@dataclass(frozen=True, slots=True)
class _Statements:
    """Las sentencias de cada operación. El nombre de la tabla ya está comprobado."""

    table: str

    @property
    def has_failure(self) -> str:
        # `to_regclass` entiende `esquema.tabla` y el `search_path`, y no falla si la tabla no existe.
        return (
            "SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass(%s) "
            "AND attname = 'failure' AND NOT attisdropped)"
        )

    def record(self, *, with_failure: bool) -> str:
        return insert_statement(self.table, "%s", with_failure=with_failure)

    def attempts_of(self, *, with_failure: bool) -> str:
        return select_statement(self.table, "%s", with_failure=with_failure)

    @property
    def failures(self) -> str:
        return failures_query(self.table, "%s")

    @property
    def purge(self) -> str:
        return f"DELETE FROM {self.table} WHERE at < %s RETURNING id"  # noqa: S608


def _params(attempt: AttemptRecord, *, with_failure: bool) -> Sequence[object]:
    values = (
        attempt.message_id,
        attempt.endpoint_id,
        attempt.attempt,
        attempt.at,
        attempt.delivery_class,
        attempt.state,
        attempt.status,
        attempt.problem,
        attempt.duration_ms,
        attempt.next_at,
    )
    return (*values, attempt.failure) if with_failure else values


def _record(row: Row) -> AttemptRecord:
    values = cast("Sequence[Any]", row)
    return AttemptRecord(
        message_id=values[0],
        endpoint_id=values[1],
        attempt=int(values[2]),
        at=int(values[3]),
        delivery_class=values[4],
        state=values[5],
        status=None if values[6] is None else int(values[6]),
        problem=values[7],
        duration_ms=int(values[8]),
        next_at=None if values[9] is None else int(values[9]),
        failure=values[10],
    )


def has_column(rows: Sequence[Row]) -> bool:
    """Si la consulta de `has_failure` encontró la columna: devuelve una fila con un booleano."""
    return bool(rows[0][0])


class PostgresDeliveryLedger:
    """Registro de entregas sobre PostgreSQL (sección 8.4). Cada intento es una fila.

    La tabla se crea con `postgres_ledger_schema`, y correrlo de nuevo actualiza una tabla creada
    antes de que existiera la columna `failure`. Mientras no la tenga, guarda los intentos sin ese
    dato. Cumple también `EndpointFailureSource`, así que sirve como `health` del despacho. Lanza
    `ConfigurationError` si `table` no es un identificador en minúsculas, con esquema opcional.

    - `client`: quien ejecuta las sentencias, como `PsycopgClient`.
    - `table`: el nombre de la tabla, sola o como `esquema.tabla`. Por defecto,
      `omniwebhook_attempts`.
    """

    def __init__(self, client: SqlClient, *, table: str = DEFAULT_LEDGER_TABLE) -> None:
        self._client = client
        self._sql = _Statements(_checked_table(table))
        self._with_failure: bool | None = None

    def _has_failure(self) -> bool:
        if self._with_failure is None:
            self._with_failure = has_column(self._client.query(self._sql.has_failure, (self._sql.table,)))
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


class AsyncPostgresDeliveryLedger:
    """La variante asincrónica de `PostgresDeliveryLedger`: mismos argumentos.

    `client` es un `AsyncSqlClient`, como `AsyncPsycopgClient`.
    """

    def __init__(self, client: AsyncSqlClient, *, table: str = DEFAULT_LEDGER_TABLE) -> None:
        self._client = client
        self._sql = _Statements(_checked_table(table))
        self._with_failure: bool | None = None

    async def _has_failure(self) -> bool:
        if self._with_failure is None:
            rows = await self._client.query(self._sql.has_failure, (self._sql.table,))
            self._with_failure = has_column(rows)
        return self._with_failure

    async def record(self, attempt: AttemptRecord) -> None:
        with_failure = await self._has_failure()
        await self._client.query(
            self._sql.record(with_failure=with_failure), _params(attempt, with_failure=with_failure)
        )

    async def attempts_of(self, message_id: str, endpoint_id: str) -> list[AttemptRecord]:
        """Los intentos de un mensaje hacia un destino, en el orden en que se registraron."""
        query = self._sql.attempts_of(with_failure=await self._has_failure())
        rows = await self._client.query(query, (message_id, endpoint_id))
        return [_record(row) for row in rows]

    async def failures_of(self, endpoint_id: str, since: int) -> FailureSummary:
        params = (endpoint_id, since, endpoint_id, since)
        return failure_summary(await self._client.query(self._sql.failures, params))

    async def purge_before(self, at: int) -> int:
        """Borra los intentos que empezaron antes de `at` y devuelve cuántos eran."""
        return len(await self._client.query(self._sql.purge, (at,)))
