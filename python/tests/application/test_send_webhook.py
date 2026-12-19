import asyncio
import json
from collections.abc import Sequence
from dataclasses import asdict, dataclass, field
from typing import Any

import pytest

from omniwebhook import (
    DEFAULT_MAX_BODY_BYTES,
    DEFAULT_MAX_PAYLOAD_BYTES,
    USER_AGENT,
    AsyncMemoryDeliveryLedger,
    AsyncSendWebhook,
    AttemptRecord,
    ConfigurationError,
    Delivery,
    DestinationVerdict,
    Endpoint,
    IncomingRequest,
    MemoryDeliveryLedger,
    RetryPolicy,
    SendWebhook,
    TransportFailure,
    TransportRequest,
    TransportResponse,
    Verified,
)
from omniwebhook.standard import standard_scheme, standard_signer
from tests.support.dobles import AzarFijo, Cronometro, RelojFijo
from tests.support.secretos import secreto_estandar
from tests.support.vectors import Caso, casos, nombre

AHORA = 1_700_000_000
SECRETOS = [secreto_estandar()]
CUERPO = b'{"type":"pedido.creado"}'
PUBLICA = "93.184.216.34"
URL = "https://hooks.ejemplo.test/entrada"

Respuesta = TransportResponse | TransportFailure | Exception


@dataclass
class Banco:
    """Arma el caso de uso con dobles, en la variante que toque, y lo ejecuta."""

    asincronico: bool
    respuesta: Respuesta = field(default_factory=lambda: TransportResponse(200))
    direcciones: Sequence[str] | Exception = (PUBLICA,)
    opciones: dict[str, Any] = field(default_factory=dict)
    enviados: list[TransportRequest] = field(default_factory=list)
    resueltos: list[str] = field(default_factory=list)
    registrados: list[AttemptRecord] = field(default_factory=list)

    def _post(self, request: TransportRequest) -> TransportResponse | TransportFailure:
        self.enviados.append(request)
        if isinstance(self.respuesta, Exception):
            raise self.respuesta
        return self.respuesta

    def _resolve(self, host: str) -> Sequence[str]:
        self.resueltos.append(host)
        if isinstance(self.direcciones, Exception):
            raise self.direcciones
        return self.direcciones

    def ejecutar(self, intento: int = 1, url: str = URL) -> AttemptRecord:
        banco = self
        comunes: dict[str, Any] = {
            "signer": standard_signer(secrets=SECRETOS),
            "clock": RelojFijo(AHORA),
            "timer": Cronometro(paso=40),
            "random": AzarFijo(0.0),
            **self.opciones,
        }
        entrega = Delivery(
            endpoint=Endpoint(id="ep_1", url=url), message_id="msg_1", payload=CUERPO, attempt=intento
        )

        if not self.asincronico:

            class Transporte:
                def post(self, request: TransportRequest) -> TransportResponse | TransportFailure:
                    return banco._post(request)

            class Resolucion:
                def resolve(self, host: str) -> Sequence[str]:
                    return banco._resolve(host)

            registro = MemoryDeliveryLedger()
            try:
                return SendWebhook(
                    transport=Transporte(), resolver=Resolucion(), ledger=registro, **comunes
                ).execute(entrega)
            finally:
                self.registrados = list(registro.attempts())

        class TransporteAsincronico:
            async def post(self, request: TransportRequest) -> TransportResponse | TransportFailure:
                return banco._post(request)

        class ResolucionAsincronica:
            async def resolve(self, host: str) -> Sequence[str]:
                return banco._resolve(host)

        registro_asincronico = AsyncMemoryDeliveryLedger()
        try:
            return asyncio.run(
                AsyncSendWebhook(
                    transport=TransporteAsincronico(),
                    resolver=ResolucionAsincronica(),
                    ledger=registro_asincronico,
                    **comunes,
                ).execute(entrega)
            )
        finally:
            self.registrados = list(registro_asincronico.attempts())

    def revisar(self, url: str) -> DestinationVerdict:
        banco = self
        comunes: dict[str, Any] = {
            "signer": standard_signer(secrets=SECRETOS),
            "clock": RelojFijo(AHORA),
            "timer": Cronometro(paso=40),
            "random": AzarFijo(0.0),
            **self.opciones,
        }

        if not self.asincronico:

            class Transporte:
                def post(self, request: TransportRequest) -> TransportResponse | TransportFailure:
                    return banco._post(request)

            class Resolucion:
                def resolve(self, host: str) -> Sequence[str]:
                    return banco._resolve(host)

            return SendWebhook(
                transport=Transporte(), resolver=Resolucion(), ledger=MemoryDeliveryLedger(), **comunes
            ).check_destination(url)

        class TransporteAsincronico:
            async def post(self, request: TransportRequest) -> TransportResponse | TransportFailure:
                return banco._post(request)

        class ResolucionAsincronica:
            async def resolve(self, host: str) -> Sequence[str]:
                return banco._resolve(host)

        return asyncio.run(
            AsyncSendWebhook(
                transport=TransporteAsincronico(),
                resolver=ResolucionAsincronica(),
                ledger=AsyncMemoryDeliveryLedger(),
                **comunes,
            ).check_destination(url)
        )


@pytest.fixture(params=[False, True], ids=["sincrónico", "asincrónico"])
def asincronico(request: pytest.FixtureRequest) -> bool:
    return bool(request.param)


def test_entrega_firma_envia_a_la_direccion_validada_y_registra_el_intento(asincronico: bool) -> None:
    banco = Banco(asincronico)

    resultado = banco.ejecutar()

    esperado = AttemptRecord(
        message_id="msg_1",
        endpoint_id="ep_1",
        attempt=1,
        at=AHORA,
        delivery_class="delivered",
        state="delivered",
        status=200,
        problem=None,
        duration_ms=40,
        next_at=None,
        failure=None,
    )
    assert resultado == esperado
    assert banco.registrados == [esperado]
    assert banco.resueltos == ["hooks.ejemplo.test"]
    [enviado] = banco.enviados
    assert (enviado.url, enviado.address, enviado.body, enviado.timeout_seconds) == (URL, PUBLICA, CUERPO, 20)


def test_lo_que_envia_lo_verifica_un_receptor_con_el_mismo_secreto(asincronico: bool) -> None:
    banco = Banco(asincronico)

    banco.ejecutar()

    [enviado] = banco.enviados
    verificacion = standard_scheme(secrets=SECRETOS, clock=RelojFijo(AHORA)).verify(
        IncomingRequest(headers=list(enviado.headers.items()), query=[], body=enviado.body)
    )
    assert verificacion == Verified("standard:msg_1", AHORA)
    assert enviado.headers["content-type"] == "application/json"


def test_las_cabeceras_extra_no_pisan_la_firma_el_tipo_de_contenido_ni_user_agent(asincronico: bool) -> None:
    extra = {
        "X-Origen": "tienda",
        "Webhook-Id": "falso",
        "Content-Type": "text/plain",
        "User-Agent": "otro/1.0",
    }
    banco = Banco(asincronico, opciones={"headers": extra, "content_type": "application/cloudevents+json"})

    banco.ejecutar()

    cabeceras = banco.enviados[0].headers
    assert cabeceras["x-origen"] == "tienda"
    assert cabeceras["webhook-id"] == "msg_1"
    assert cabeceras["content-type"] == "application/cloudevents+json"
    assert sorted(cabeceras) == sorted({name.lower() for name in cabeceras})
    assert cabeceras["user-agent"] == USER_AGENT
    assert len(cabeceras) == 6


def test_por_defecto_el_user_agent_identifica_al_paquete(asincronico: bool) -> None:
    banco = Banco(asincronico)

    banco.ejecutar()

    assert banco.enviados[0].headers["user-agent"] == USER_AGENT
    assert USER_AGENT.startswith("omniwebhook/")


def test_el_user_agent_se_reemplaza_con_su_opcion_y_no_con_las_cabeceras_extra(asincronico: bool) -> None:
    banco = Banco(
        asincronico,
        opciones={"user_agent": "MiTienda-Webhooks/2.1", "headers": {"User-Agent": "otro/1.0"}},
    )

    banco.ejecutar()

    cabeceras = banco.enviados[0].headers
    assert cabeceras["user-agent"] == "MiTienda-Webhooks/2.1"
    assert len(cabeceras) == 5


@pytest.mark.parametrize(
    "valor",
    [
        "",
        " ",
        " MiTienda/1.0",
        "MiTienda/1.0 ",
        "Mi\r\nX-Falsa: 1",
        "Mi\nTienda",
        "Mi\tTienda",
        "Mi\x00",
        "Mi\x7f",
        "Tienda/ñ",
        None,
    ],
)
def test_rechaza_un_user_agent_que_no_sirve_como_cabecera(asincronico: bool, valor: object) -> None:
    with pytest.raises(ConfigurationError, match="user_agent"):
        Banco(asincronico, opciones={"user_agent": valor}).ejecutar()


def test_un_fallo_reintentable_deja_la_entrega_pendiente_con_su_proximo_intento(asincronico: bool) -> None:
    resultado = Banco(asincronico, respuesta=TransportResponse(503)).ejecutar(2)

    assert (resultado.delivery_class, resultado.state, resultado.status) == ("retryable", "pending", 503)
    assert resultado.next_at == AHORA + 300


def test_respeta_retry_after_y_la_variacion(asincronico: bool) -> None:
    banco = Banco(asincronico, respuesta=TransportResponse(429, "1000"), opciones={"random": AzarFijo(0.5)})

    assert banco.ejecutar().next_at == AHORA + 1000 + 50


def test_usa_la_politica_de_reintentos_propia(asincronico: bool) -> None:
    politica = RetryPolicy(schedule=[7], jitter_ratio=0)
    banco = Banco(asincronico, respuesta=TransportResponse(500), opciones={"retry_policy": politica})

    assert banco.ejecutar(1).next_at == AHORA + 7
    agotado = banco.ejecutar(2)
    assert (agotado.state, agotado.next_at) == ("exhausted", None)


def test_despues_del_ultimo_intento_la_entrega_queda_agotada(asincronico: bool) -> None:
    resultado = Banco(asincronico, respuesta=TransportFailure("timeout")).ejecutar(10)

    assert (resultado.delivery_class, resultado.state) == ("retryable", "exhausted")
    assert (resultado.status, resultado.next_at, resultado.failure) == (None, None, "timeout")


@pytest.mark.parametrize("falla", ["timeout", "network"])
def test_registra_por_que_no_hubo_respuesta(asincronico: bool, falla: Any) -> None:
    banco = Banco(asincronico, respuesta=TransportFailure(falla))

    resultado = banco.ejecutar()

    assert (resultado.delivery_class, resultado.status, resultado.failure) == ("retryable", None, falla)
    assert banco.registrados == [resultado]


@pytest.mark.parametrize("estado", [200, 503, 404])
def test_con_respuesta_no_hay_motivo_de_fallo(asincronico: bool, estado: int) -> None:
    assert Banco(asincronico, respuesta=TransportResponse(estado)).ejecutar().failure is None


@pytest.mark.parametrize(("estado", "clase"), [(410, "gone"), (404, "rejected"), (302, "rejected")])
def test_hay_estados_que_no_se_reintentan(asincronico: bool, estado: int, clase: str) -> None:
    resultado = Banco(asincronico, respuesta=TransportResponse(estado, "5")).ejecutar()

    assert (resultado.delivery_class, resultado.state) == (clase, clase)
    assert (resultado.status, resultado.next_at) == (estado, None)


@pytest.mark.parametrize(
    ("url", "motivo"),
    [
        ("esto no es una url", "invalid_url"),
        ("http://hooks.ejemplo.test/entrada", "scheme"),
        ("https://ana:clave@hooks.ejemplo.test/entrada", "credentials"),
        ("https://127.0.0.1/entrada", "blocked_address"),
    ],
)
def test_la_politica_de_urls_bloquea_sin_enviar_nada(asincronico: bool, url: str, motivo: str) -> None:
    banco = Banco(asincronico)

    resultado = banco.ejecutar(1, url)

    assert (resultado.delivery_class, resultado.state, resultado.problem) == ("blocked", "blocked", motivo)
    assert (resultado.status, resultado.next_at, resultado.failure) == (None, None, None)
    assert banco.enviados == []
    assert banco.registrados == [resultado]


@pytest.mark.parametrize(
    ("direcciones", "motivo"),
    [
        (["10.0.0.5"], "blocked_address"),
        ([PUBLICA, "169.254.169.254"], "blocked_address"),
        ([], "unresolved"),
    ],
)
def test_bloquea_segun_a_donde_resuelve_el_nombre(
    asincronico: bool, direcciones: list[str], motivo: str
) -> None:
    banco = Banco(asincronico, direcciones=direcciones)

    resultado = banco.ejecutar()

    assert (resultado.state, resultado.problem, resultado.failure) == ("blocked", motivo, None)
    assert banco.enviados == []


def test_entrega_a_una_direccion_de_una_red_permitida(asincronico: bool) -> None:
    banco = Banco(
        asincronico, direcciones=["192.168.1.20"], opciones={"allowed_networks": ["192.168.0.0/16"]}
    )

    assert banco.ejecutar().state == "delivered"
    assert banco.enviados[0].address == "192.168.1.20"


def test_una_red_permitida_no_habilita_los_metadatos_de_la_nube(asincronico: bool) -> None:
    banco = Banco(asincronico, direcciones=["169.254.169.254"], opciones={"allowed_networks": ["0.0.0.0/0"]})

    resultado = banco.ejecutar()

    assert (resultado.state, resultado.problem) == ("blocked", "blocked_address")
    assert banco.enviados == []


@pytest.mark.parametrize("redes", [["10.0.0.1/8"], "10.0.0.0/8"])
def test_una_red_permitida_invalida_es_un_error_de_configuracion(asincronico: bool, redes: Any) -> None:
    with pytest.raises(ConfigurationError, match="red"):
        Banco(asincronico, opciones={"allowed_networks": redes}).ejecutar()


def test_con_permiso_expreso_entrega_a_http(asincronico: bool) -> None:
    banco = Banco(asincronico, opciones={"allow_http": True})

    assert banco.ejecutar(1, "http://hooks.ejemplo.test/entrada").state == "delivered"


def test_una_direccion_literal_no_se_resuelve(asincronico: bool) -> None:
    banco = Banco(asincronico)

    banco.ejecutar(1, f"https://{PUBLICA}/entrada")

    assert banco.resueltos == []
    assert banco.enviados[0].address == PUBLICA


def test_si_la_resolucion_falla_cuenta_como_error_de_red_y_se_reintenta(asincronico: bool) -> None:
    banco = Banco(asincronico, direcciones=OSError("SERVFAIL"))

    resultado = banco.ejecutar()

    assert (resultado.delivery_class, resultado.state, resultado.problem) == ("retryable", "pending", None)
    assert (resultado.next_at, resultado.failure) == (AHORA + 5, "network")
    assert banco.enviados == []


def test_si_el_transporte_lanza_cuenta_como_error_de_red(asincronico: bool) -> None:
    resultado = Banco(asincronico, respuesta=ConnectionResetError("ECONNRESET")).ejecutar()

    assert (resultado.delivery_class, resultado.state) == ("retryable", "pending")
    assert resultado.failure == "network"


def test_el_registro_nunca_guarda_la_url_de_destino(asincronico: bool) -> None:
    banco = Banco(asincronico)

    banco.ejecutar(1, "https://hooks.ejemplo.test/entrada?token=secreto")

    assert "ejemplo.test" not in json.dumps([asdict(intento) for intento in banco.registrados])


def test_sin_secretos_no_envia_es_un_error_de_configuracion(asincronico: bool) -> None:
    banco = Banco(asincronico, opciones={"signer": standard_signer(secrets=[])})

    with pytest.raises(ConfigurationError, match="no se puede firmar el mensaje: unconfigured"):
        banco.ejecutar()

    assert banco.enviados == []
    assert banco.registrados == []


@pytest.mark.parametrize("intento", [0, -1, 1.5])
def test_rechaza_un_numero_de_intento_invalido(asincronico: bool, intento: int) -> None:
    with pytest.raises(ConfigurationError, match="attempt"):
        Banco(asincronico).ejecutar(intento)


def test_un_payload_del_tamano_maximo_se_envia(asincronico: bool) -> None:
    banco = Banco(asincronico, opciones={"max_payload_bytes": len(CUERPO)})

    assert banco.ejecutar().state == "delivered"
    assert len(banco.enviados) == 1


def test_un_payload_mas_grande_que_el_maximo_no_se_envia_ni_se_registra(asincronico: bool) -> None:
    banco = Banco(asincronico, opciones={"max_payload_bytes": len(CUERPO) - 1})

    with pytest.raises(ConfigurationError, match=f"máximo de {len(CUERPO) - 1} bytes"):
        banco.ejecutar()

    assert banco.enviados == []
    assert banco.registrados == []


def test_por_defecto_el_maximo_es_de_256_kib() -> None:
    assert DEFAULT_MAX_PAYLOAD_BYTES == 262_144
    assert DEFAULT_MAX_PAYLOAD_BYTES < DEFAULT_MAX_BODY_BYTES


def test_rechaza_un_maximo_de_payload_invalido_al_construirse(asincronico: bool) -> None:
    with pytest.raises(ConfigurationError, match="max_payload_bytes"):
        Banco(asincronico, opciones={"max_payload_bytes": 0}).ejecutar()


@pytest.mark.parametrize("espera", [0, -1, -2.5, float("nan"), float("inf"), True])
def test_rechaza_un_tiempo_de_espera_invalido_al_construirse(asincronico: bool, espera: object) -> None:
    with pytest.raises(ConfigurationError, match="timeout_seconds"):
        Banco(asincronico, opciones={"timeout_seconds": espera}).ejecutar()


def test_un_tiempo_de_espera_con_decimales_llega_al_transporte(asincronico: bool) -> None:
    banco = Banco(asincronico, opciones={"timeout_seconds": 2.5})

    assert banco.ejecutar().state == "delivered"
    assert banco.enviados[0].timeout_seconds == 2.5


def test_el_registro_en_memoria_filtra_por_mensaje_y_destino() -> None:
    banco = Banco(asincronico=False)
    intento = banco.ejecutar()
    registro = MemoryDeliveryLedger()
    registro.record(intento)

    assert registro.attempts_of("msg_1", "ep_1") == [intento]
    assert registro.attempts_of("msg_1", "otro") == []


async def test_el_registro_asincronico_en_memoria_filtra_por_mensaje_y_destino() -> None:
    intento = Banco(asincronico=False).ejecutar()
    registro = AsyncMemoryDeliveryLedger()
    await registro.record(intento)

    assert registro.attempts_of("msg_1", "ep_1") == [intento]
    assert registro.attempts_of("otro", "ep_1") == []


@pytest.mark.parametrize("caso", casos("entregar/url"), ids=nombre)
def test_revisar_un_destino_cumple_los_vectores_de_url(asincronico: bool, caso: Caso) -> None:
    banco = Banco(
        asincronico,
        direcciones=caso["resolved"],
        opciones={"allow_http": caso["allow_http"], "allowed_networks": caso["allowed_networks"]},
    )

    assert banco.revisar(caso["url"]) == caso["expected"]["result"]
    assert banco.enviados == []


@pytest.mark.parametrize("caso", casos("entregar/direcciones"), ids=nombre)
def test_revisar_un_destino_cumple_los_vectores_de_direcciones(asincronico: bool, caso: Caso) -> None:
    banco = Banco(asincronico, direcciones=[caso["address"]])

    esperado = "blocked_address" if caso["expected"]["blocked"] else "allowed"
    assert banco.revisar(URL) == esperado
    assert banco.resueltos == ["hooks.ejemplo.test"]


def test_revisar_un_destino_no_resuelve_una_direccion_literal(asincronico: bool) -> None:
    banco = Banco(asincronico, direcciones=["10.0.0.1"])

    assert banco.revisar(f"https://{PUBLICA}/entrada") == "allowed"
    assert banco.revisar("https://[::1]/entrada") == "blocked_address"
    assert banco.resueltos == []


def test_revisar_un_destino_rechaza_la_url_sin_resolver(asincronico: bool) -> None:
    banco = Banco(asincronico)

    assert banco.revisar("http://hooks.ejemplo.test/entrada") == "scheme"
    assert banco.resueltos == []


def test_revisar_un_destino_propaga_el_error_del_resolvedor(asincronico: bool) -> None:
    banco = Banco(asincronico, direcciones=OSError("SERVFAIL"))

    with pytest.raises(OSError, match="SERVFAIL"):
        banco.revisar(URL)
    assert banco.enviados == []
