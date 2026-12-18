"""El registro de entregas contra un PostgreSQL de verdad. Necesita `OMNIWEBHOOK_PG_URL`."""

import os
from collections.abc import AsyncIterator, Iterator
from dataclasses import replace

import pytest
from psycopg_pool import AsyncConnectionPool, ConnectionPool

from omniwebhook import AttemptRecord, ConfigurationError
from omniwebhook.postgres import (
    AsyncPostgresDeliveryLedger,
    AsyncPsycopgClient,
    PostgresDeliveryLedger,
    PsycopgClient,
    postgres_ledger_schema,
)
from tests.support.salud import CASOS_DE_SALUD, intentos_mezclados, resumen_esperado
from tests.support.vectors import Caso, nombre

pytestmark = pytest.mark.integration
TABLA = "omniwebhook_attempts_test_py"

PENDIENTE = AttemptRecord(
    message_id="msg_1",
    endpoint_id="ep_1",
    attempt=1,
    at=1_700_000_000,
    delivery_class="retryable",
    state="pending",
    status=503,
    problem=None,
    duration_ms=40,
    next_at=1_700_000_005,
)
BLOQUEADO = replace(
    PENDIENTE,
    attempt=2,
    at=1_700_000_005,
    delivery_class="blocked",
    state="blocked",
    status=None,
    problem="blocked_address",
    duration_ms=0,
    next_at=None,
)

AGOTADO = replace(PENDIENTE, attempt=3, at=1_700_000_305, status=None, duration_ms=20_000, failure="timeout")
SIN_CONEXION = replace(AGOTADO, attempt=4, failure="network")
VIEJA = "public.omniwebhook_attempts_vieja_py"


def _tabla_vieja(nombre: str) -> str:
    """La tabla tal como la creaba `postgres_ledger_schema` antes de que existiera `failure`."""
    return f"""CREATE TABLE {nombre} (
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
  next_at bigint
)"""


def _url() -> str:
    url = os.environ.get("OMNIWEBHOOK_PG_URL")
    if url is None:
        pytest.fail("Falta OMNIWEBHOOK_PG_URL: estos tests necesitan un PostgreSQL de prueba.")
    return url


@pytest.fixture(scope="module")
def pool() -> Iterator[ConnectionPool]:
    with ConnectionPool(_url(), min_size=1, max_size=4) as abierto:
        with abierto.connection() as conexion:
            conexion.execute(f"DROP TABLE IF EXISTS {TABLA}")
            conexion.execute(postgres_ledger_schema(TABLA))
            conexion.execute(postgres_ledger_schema(TABLA))
        yield abierto
        with abierto.connection() as conexion:
            conexion.execute(f"DROP TABLE IF EXISTS {TABLA}")


@pytest.fixture
def registro(pool: ConnectionPool) -> PostgresDeliveryLedger:
    with pool.connection() as conexion:
        conexion.execute(f"TRUNCATE {TABLA}")
    return PostgresDeliveryLedger(PsycopgClient(pool.connection), table=TABLA)


@pytest.fixture
async def registro_asincronico(pool: ConnectionPool) -> AsyncIterator[AsyncPostgresDeliveryLedger]:
    with pool.connection() as conexion:
        conexion.execute(f"TRUNCATE {TABLA}")
    async with AsyncConnectionPool(_url(), min_size=1, max_size=2) as abierto:
        yield AsyncPostgresDeliveryLedger(AsyncPsycopgClient(abierto.connection), table=TABLA)


def test_guarda_cada_intento_y_los_devuelve_tal_cual_en_orden(registro: PostgresDeliveryLedger) -> None:
    registro.record(PENDIENTE)
    registro.record(BLOQUEADO)
    registro.record(replace(PENDIENTE, endpoint_id="ep_2"))

    assert registro.attempts_of("msg_1", "ep_1") == [PENDIENTE, BLOQUEADO]


def test_guarda_y_lee_el_motivo_del_fallo(registro: PostgresDeliveryLedger) -> None:
    registro.record(PENDIENTE)
    registro.record(AGOTADO)
    registro.record(SIN_CONEXION)

    assert registro.attempts_of("msg_1", "ep_1") == [PENDIENTE, AGOTADO, SIN_CONEXION]


@pytest.fixture
def vieja(pool: ConnectionPool) -> Iterator[str]:
    with pool.connection() as conexion:
        conexion.execute(f"DROP TABLE IF EXISTS {VIEJA}")
        conexion.execute(_tabla_vieja(VIEJA))
    yield VIEJA
    with pool.connection() as conexion:
        conexion.execute(f"DROP TABLE IF EXISTS {VIEJA}")


def test_sobre_una_tabla_vieja_guarda_los_intentos_sin_el_motivo(pool: ConnectionPool, vieja: str) -> None:
    registro = PostgresDeliveryLedger(PsycopgClient(pool.connection), table=vieja)

    registro.record(AGOTADO)

    assert registro.attempts_of("msg_1", "ep_1") == [replace(AGOTADO, failure=None)]


def test_correr_el_esquema_de_nuevo_actualiza_una_tabla_vieja(pool: ConnectionPool, vieja: str) -> None:
    PostgresDeliveryLedger(PsycopgClient(pool.connection), table=vieja).record(PENDIENTE)

    with pool.connection() as conexion:
        conexion.execute(postgres_ledger_schema(vieja))
    registro = PostgresDeliveryLedger(PsycopgClient(pool.connection), table=vieja)
    registro.record(AGOTADO)

    assert registro.attempts_of("msg_1", "ep_1") == [PENDIENTE, AGOTADO]


async def test_la_variante_asincrona_sobre_una_tabla_vieja(vieja: str) -> None:
    async with AsyncConnectionPool(_url(), min_size=1, max_size=2) as abierto:
        registro = AsyncPostgresDeliveryLedger(AsyncPsycopgClient(abierto.connection), table=vieja)
        await registro.record(AGOTADO)

        assert await registro.attempts_of("msg_1", "ep_1") == [replace(AGOTADO, failure=None)]


def test_un_reenvio_repite_el_numero_de_intento_sin_chocar(registro: PostgresDeliveryLedger) -> None:
    registro.record(PENDIENTE)
    registro.record(replace(PENDIENTE, at=PENDIENTE.at + 60, state="delivered", next_at=None))

    assert len(registro.attempts_of("msg_1", "ep_1")) == 2


def test_purge_before_borra_solo_lo_anterior(registro: PostgresDeliveryLedger) -> None:
    registro.record(PENDIENTE)
    registro.record(BLOQUEADO)

    assert registro.purge_before(BLOQUEADO.at) == 1
    assert registro.attempts_of("msg_1", "ep_1") == [BLOQUEADO]


async def test_la_variante_asincrona(registro_asincronico: AsyncPostgresDeliveryLedger) -> None:
    await registro_asincronico.record(PENDIENTE)
    await registro_asincronico.record(BLOQUEADO)
    await registro_asincronico.record(AGOTADO)

    assert await registro_asincronico.attempts_of("msg_1", "ep_1") == [PENDIENTE, BLOQUEADO, AGOTADO]
    assert await registro_asincronico.purge_before(BLOQUEADO.at) == 1


@pytest.mark.parametrize("tabla", ["Intentos", "a b", "x; DROP TABLE y", ""])
def test_rechaza_un_nombre_de_tabla_invalido(pool: ConnectionPool, tabla: str) -> None:
    with pytest.raises(ConfigurationError, match="table"):
        PostgresDeliveryLedger(PsycopgClient(pool.connection), table=tabla)
    with pytest.raises(ConfigurationError, match="table"):
        postgres_ledger_schema(tabla)


def test_con_esquema_los_indices_van_sin_esquema_en_el_nombre() -> None:
    sql = postgres_ledger_schema("public.intentos")

    assert "CREATE TABLE IF NOT EXISTS public.intentos" in sql
    assert "intentos_message_idx ON public.intentos" in sql
    assert "ALTER TABLE public.intentos ADD COLUMN IF NOT EXISTS failure text" in sql


@pytest.mark.parametrize("caso", CASOS_DE_SALUD, ids=nombre)
def test_el_resumen_de_fallos_de_un_destino(pool: ConnectionPool, caso: Caso) -> None:
    with pool.connection() as conexion:
        conexion.execute(f"TRUNCATE {TABLA} RESTART IDENTITY")
    registro = PostgresDeliveryLedger(PsycopgClient(pool.connection), table=TABLA)
    for registrado in intentos_mezclados(caso):
        registro.record(registrado)

    assert registro.failures_of("ep_1", caso["since"]) == resumen_esperado(caso)


async def test_el_resumen_de_fallos_asincronico(pool: ConnectionPool) -> None:
    caso = next(caso for caso in CASOS_DE_SALUD if caso["name"] == "un 410 pesa más que la racha")
    with pool.connection() as conexion:
        conexion.execute(f"TRUNCATE {TABLA} RESTART IDENTITY")
    async with AsyncConnectionPool(_url(), min_size=1, max_size=2) as abierto:
        registro = AsyncPostgresDeliveryLedger(AsyncPsycopgClient(abierto.connection), table=TABLA)
        for registrado in intentos_mezclados(caso):
            await registro.record(registrado)

        assert await registro.failures_of("ep_1", caso["since"]) == resumen_esperado(caso)
