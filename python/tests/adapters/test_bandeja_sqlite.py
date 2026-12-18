"""La bandeja de salida sobre SQLite, con `sqlite3` en memoria y sobre un archivo compartido."""

import sqlite3
import threading
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path

import pytest

from omniwebhook import ConfigurationError, EnqueueRequest, OutboxClaimRequest, OutboxEntry, SettleRequest
from omniwebhook.sqlite import Sqlite3Client, Sqlite3ConnectionClient, SqliteOutbox, sqlite_outbox_schema
from tests.contracts.outbox import CASOS_DE_BANDEJA, reproducir_bandeja
from tests.support.vectors import Caso, nombre

AHORA = 1_700_000_000
CUERPO = b'{"n":1}'

Base = Callable[[], sqlite3.Connection]


@pytest.fixture
def base() -> Iterator[Base]:
    """Abre bases en memoria con la tabla de la bandeja y las cierra al terminar el test."""
    abiertas: list[sqlite3.Connection] = []

    def abrir() -> sqlite3.Connection:
        conexion = sqlite3.connect(":memory:")
        conexion.executescript(sqlite_outbox_schema())
        abiertas.append(conexion)
        return conexion

    yield abrir
    for conexion in abiertas:
        conexion.close()


@pytest.fixture
def bandeja(base: Base) -> SqliteOutbox:
    return SqliteOutbox(Sqlite3Client(base()))


def _encolar(mensaje: str, cuerpo: bytes = CUERPO) -> EnqueueRequest:
    return EnqueueRequest(message_id=mensaje, endpoint_id="ep_1", payload=cuerpo, now=AHORA)


def _tomar(token: str, limite: int = 10) -> OutboxClaimRequest:
    return OutboxClaimRequest(token=token, now=AHORA, limit=limite, lease_seconds=300)


@pytest.mark.parametrize("caso", CASOS_DE_BANDEJA, ids=nombre)
def test_cumple_el_contrato(bandeja: SqliteOutbox, caso: Caso) -> None:
    reproducir_bandeja(bandeja, caso["steps"])


def test_crear_el_esquema_dos_veces_no_falla(base: Base) -> None:
    base().executescript(sqlite_outbox_schema())


@pytest.mark.parametrize("modo", ["wal", "delete"])
def test_las_tomas_simultaneas_sobre_un_archivo_se_reparten_todo(tmp_path: Path, modo: str) -> None:
    archivo = tmp_path / "bandeja.db"
    with closing(sqlite3.connect(archivo)) as conexion:
        conexion.execute(f"PRAGMA journal_mode = {modo}")
        conexion.executescript(sqlite_outbox_schema())
        bandeja = SqliteOutbox(Sqlite3Client(conexion))
        for numero in range(200):
            bandeja.enqueue(_encolar(f"msg_{numero}"))

    # Un hilo que arranca antes se llevaría todo solo: todos esperan con la conexión abierta, hacen
    # su primera toma y recién cuando las seis terminaron siguen hasta vaciar la bandeja.
    largada = threading.Barrier(6)
    primera_vuelta = threading.Barrier(6)

    def tomar_hasta_vaciar(numero: int) -> tuple[int, list[str]]:
        # Una conexión por hilo, como varios procesos sobre el mismo archivo.
        with closing(sqlite3.connect(archivo, timeout=10)) as propia:
            bandeja = SqliteOutbox(Sqlite3Client(propia))
            largada.wait()
            mias = [entrada.message_id for entrada in bandeja.claim(_tomar(f"d-{numero}-0", 5))]
            primeras = len(mias)
            primera_vuelta.wait()
            for vuelta in range(1, 1000):
                tanda = bandeja.claim(_tomar(f"d-{numero}-{vuelta}", 5))
                if not tanda:
                    break
                mias.extend(entrada.message_id for entrada in tanda)
            return primeras, mias

    with ThreadPoolExecutor(max_workers=6) as hilos:
        por_conexion = list(hilos.map(tomar_hasta_vaciar, range(6)))

    tomadas = [mensaje for _, mias in por_conexion for mensaje in mias]
    assert len(set(tomadas)) == len(tomadas)
    assert len(tomadas) == 200
    assert [primeras for primeras, _ in por_conexion] == [5] * 6


def test_lo_encolado_en_una_transaccion_que_se_deshace_no_existe(base: Base) -> None:
    conexion = base()
    conexion.execute("CREATE TABLE pedidos (id TEXT)")
    conexion.execute("INSERT INTO pedidos (id) VALUES (?)", ("pedido-1",))
    assert SqliteOutbox(Sqlite3ConnectionClient(conexion)).enqueue(_encolar("msg_1"))
    assert conexion.in_transaction
    conexion.rollback()

    assert SqliteOutbox(Sqlite3Client(conexion)).claim(_tomar("d-1")) == []
    assert conexion.execute("SELECT count(*) FROM pedidos").fetchone() == (0,)


def test_lo_encolado_en_una_transaccion_confirmada_sale_byte_a_byte(base: Base) -> None:
    conexion = base()
    cuerpo = bytes([0, 255, 10, 13, 128])
    with conexion:  # confirma al salir
        en_transaccion = SqliteOutbox(Sqlite3ConnectionClient(conexion))
        assert en_transaccion.enqueue(_encolar("msg_1", cuerpo))
        assert not en_transaccion.enqueue(_encolar("msg_1", cuerpo))
        assert conexion.in_transaction

    assert SqliteOutbox(Sqlite3Client(conexion)).claim(_tomar("d-1")) == [
        OutboxEntry(message_id="msg_1", endpoint_id="ep_1", payload=cuerpo, attempt=1)
    ]


def test_purga_solo_las_entregas_cerradas_y_viejas(bandeja: SqliteOutbox) -> None:
    bandeja.enqueue(_encolar("cerrada"))
    bandeja.enqueue(_encolar("pendiente"))
    bandeja.claim(_tomar("d-1", 1))
    bandeja.settle(SettleRequest(message_id="cerrada", endpoint_id="ep_1", token="d-1", state="delivered"))

    assert bandeja.purge_settled_before(AHORA) == 0
    assert bandeja.purge_settled_before(AHORA + 1) == 1
    assert [entrada.message_id for entrada in bandeja.claim(_tomar("d-2"))] == ["pendiente"]


def test_cerrar_como_pendiente_sin_next_at_es_un_error(bandeja: SqliteOutbox) -> None:
    with pytest.raises(ConfigurationError):
        bandeja.settle(SettleRequest(message_id="m", endpoint_id="ep_1", token="t", state="pending"))


def test_usa_la_tabla_indicada() -> None:
    with closing(sqlite3.connect(":memory:")) as conexion:
        conexion.executescript(sqlite_outbox_schema("bandeja"))
        SqliteOutbox(Sqlite3Client(conexion), table="bandeja").enqueue(_encolar("msg_1"))

        assert conexion.execute("SELECT message_id, state, attempt FROM bandeja").fetchall() == [
            ("msg_1", "pending", 1)
        ]


@pytest.mark.parametrize("tabla", ["Bandeja", "a b", "x; DROP TABLE y", "", "main.bandeja"])
def test_rechaza_nombres_de_tabla_invalidos(base: Base, tabla: str) -> None:
    with pytest.raises(ConfigurationError):
        SqliteOutbox(Sqlite3Client(base()), table=tabla)
    with pytest.raises(ConfigurationError):
        sqlite_outbox_schema(tabla)
