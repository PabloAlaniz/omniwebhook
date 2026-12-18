"""Un destino puede traer su propio firmante (sección 7 y decisión 0013)."""

import asyncio
import base64
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Any

import pytest

from omniwebhook import (
    AsyncMemoryDeliveryLedger,
    AsyncMemoryOutbox,
    AsyncSendWebhook,
    AttemptRecord,
    ConfigurationError,
    Delivery,
    DispatchResult,
    Endpoint,
    EnqueueRequest,
    IncomingRequest,
    MemoryDeliveryLedger,
    MemoryOutbox,
    MessageSigner,
    OutboxClaimRequest,
    OutgoingMessage,
    ResolvedEndpoint,
    SendWebhook,
    Signed,
    TransportRequest,
    TransportResponse,
    Verified,
    create_async_dispatcher,
    create_dispatcher,
)
from omniwebhook.standard import (
    generate_standard_key_pair,
    standard_key_signer,
    standard_public_key_scheme,
    standard_scheme,
    standard_signer,
)
from tests.support.dobles import AzarFijo, Cronometro, RelojFijo, TokensFijos

AHORA = 1_700_000_000
CUERPO = b'{"type":"pedido.creado"}'
URL = "https://hooks.ejemplo.test/entrada"
DEL_EMISOR = "whsec_b21uaXdlYmhvb2stc2VjcmV0by1zaW50ZXRpY28tMDE="
# Secretos sintéticos, armados acá para que no parezcan secretos reales en el código.
ACTUAL = "whsec_" + base64.b64encode(b"cliente-1-secreto-actual-sintetico").decode()
ANTERIOR = "whsec_" + base64.b64encode(b"cliente-1-secreto-anterior-sintetico").decode()


@pytest.fixture(params=[False, True], ids=["sincrónico", "asincrónico"])
def asincronico(request: pytest.FixtureRequest) -> bool:
    return bool(request.param)


@dataclass
class Banco:
    """Arma un emisor con dobles, en la variante que toque, firmando con el secreto del emisor."""

    asincronico: bool
    enviados: list[TransportRequest] = field(default_factory=list)
    registro: MemoryDeliveryLedger = field(default_factory=MemoryDeliveryLedger)
    registro_asincronico: AsyncMemoryDeliveryLedger = field(default_factory=AsyncMemoryDeliveryLedger)

    def _post(self, request: TransportRequest) -> TransportResponse:
        self.enviados.append(request)
        return TransportResponse(200)

    def emisor(self) -> SendWebhook:
        banco = self

        class Transporte:
            def post(self, request: TransportRequest) -> TransportResponse:
                return banco._post(request)

        class Resolucion:
            def resolve(self, host: str) -> Sequence[str]:
                return ["93.184.216.34"]

        return SendWebhook(
            signer=standard_signer(secrets=[DEL_EMISOR]),
            transport=Transporte(),
            resolver=Resolucion(),
            ledger=self.registro,
            clock=RelojFijo(AHORA),
            timer=Cronometro(),
            random=AzarFijo(),
        )

    def emisor_asincronico(self) -> AsyncSendWebhook:
        banco = self

        class Transporte:
            async def post(self, request: TransportRequest) -> TransportResponse:
                return banco._post(request)

        class Resolucion:
            async def resolve(self, host: str) -> Sequence[str]:
                return ["93.184.216.34"]

        return AsyncSendWebhook(
            signer=standard_signer(secrets=[DEL_EMISOR]),
            transport=Transporte(),
            resolver=Resolucion(),
            ledger=self.registro_asincronico,
            clock=RelojFijo(AHORA),
            timer=Cronometro(),
            random=AzarFijo(),
        )

    def enviar(self, firmante: MessageSigner | None) -> None:
        entrega = Delivery(
            endpoint=Endpoint(id="ep_1", url=URL, signer=firmante), message_id="msg_1", payload=CUERPO
        )
        if self.asincronico:
            asyncio.run(self.emisor_asincronico().execute(entrega))
        else:
            self.emisor().execute(entrega)

    def despachar(self, destino: ResolvedEndpoint) -> tuple[DispatchResult, str | None, bool]:
        """Despacha una entrada para `destino`. Devuelve el resultado, su estado y si sigue tomada."""
        mensaje = EnqueueRequest(message_id="msg_1", endpoint_id="ep_1", payload=CUERPO, now=AHORA)
        otra_toma = OutboxClaimRequest(token="otro", now=AHORA, limit=10, lease_seconds=60)
        comunes: dict[str, Any] = {"clock": RelojFijo(AHORA), "tokens": TokensFijos("d-1")}

        if not self.asincronico:
            bandeja = MemoryOutbox()
            bandeja.enqueue(mensaje)

            class Destinos:
                def resolve(self, endpoint_id: str) -> ResolvedEndpoint | None:
                    return destino

            resultado = create_dispatcher(
                outbox=bandeja, endpoints=Destinos(), sender=self.emisor(), **comunes
            ).execute()
            return resultado, bandeja.state_of("msg_1", "ep_1"), bandeja.claim(otra_toma) == []

        async def despachar() -> tuple[DispatchResult, str | None, bool]:
            bandeja = AsyncMemoryOutbox()
            await bandeja.enqueue(mensaje)

            class Destinos:
                async def resolve(self, endpoint_id: str) -> ResolvedEndpoint | None:
                    return destino

            resultado = await create_async_dispatcher(
                outbox=bandeja, endpoints=Destinos(), sender=self.emisor_asincronico(), **comunes
            ).execute()
            tomada = await bandeja.claim(otra_toma) == []
            return resultado, bandeja.state_of("msg_1", "ep_1"), tomada

        return asyncio.run(despachar())

    def intentos(self) -> list[AttemptRecord]:
        return [*self.registro.attempts(), *self.registro_asincronico.attempts()]

    def verifica(self, secretos: list[str]) -> bool:
        [enviado] = self.enviados
        verificacion = standard_scheme(secrets=secretos, clock=RelojFijo(AHORA)).verify(
            IncomingRequest(headers=list(enviado.headers.items()), query=[], body=enviado.body)
        )
        return isinstance(verificacion, Verified)


def _firma(secretos: list[str]) -> str:
    firmado = standard_signer(secrets=secretos).sign(
        OutgoingMessage(id="msg_1", timestamp=AHORA, payload=CUERPO, endpoint_id="ep_1")
    )
    assert isinstance(firmado, Signed)
    return firmado.headers["webhook-signature"]


def test_el_firmante_del_destino_gana_sobre_el_del_emisor(asincronico: bool) -> None:
    banco = Banco(asincronico)

    banco.enviar(standard_signer(secrets=[ACTUAL]))

    assert banco.verifica([ACTUAL])
    assert not banco.verifica([DEL_EMISOR])


def test_sin_firmante_del_destino_firma_el_del_emisor(asincronico: bool) -> None:
    banco = Banco(asincronico)

    banco.enviar(None)

    assert banco.verifica([DEL_EMISOR])
    assert not banco.verifica([ACTUAL])


def test_con_dos_secretos_del_destino_van_las_dos_firmas_en_orden(asincronico: bool) -> None:
    banco = Banco(asincronico)

    banco.enviar(standard_signer(secrets=[ACTUAL, ANTERIOR]))

    firma = banco.enviados[0].headers["webhook-signature"]
    assert firma.split(" ") == [_firma([ACTUAL]), _firma([ANTERIOR])]
    assert banco.verifica([ANTERIOR])


def test_un_firmante_del_destino_que_no_puede_firmar_es_un_error_de_configuracion(
    asincronico: bool,
) -> None:
    banco = Banco(asincronico)

    with pytest.raises(ConfigurationError, match="no se puede firmar el mensaje: unconfigured"):
        banco.enviar(standard_signer(secrets=[]))

    assert banco.enviados == []
    assert banco.intentos() == []


def test_el_despacho_firma_con_el_firmante_que_trae_el_directorio(asincronico: bool) -> None:
    banco = Banco(asincronico)

    resultado, estado, _ = banco.despachar(
        ResolvedEndpoint(URL, signer=standard_signer(secrets=[ACTUAL, ANTERIOR]))
    )

    assert [d.state for d in resultado.dispatched] == ["delivered"]
    assert estado == "delivered"
    assert banco.enviados[0].headers["webhook-signature"] == _firma([ACTUAL, ANTERIOR])


def test_el_despacho_sin_firmante_del_directorio_firma_con_el_del_emisor(asincronico: bool) -> None:
    banco = Banco(asincronico)

    banco.despachar(ResolvedEndpoint(URL))

    assert banco.verifica([DEL_EMISOR])


def test_en_el_despacho_un_firmante_que_no_puede_firmar_deja_la_entrada_sin_cerrar(
    asincronico: bool,
) -> None:
    banco = Banco(asincronico)

    resultado, estado, sigue_tomada = banco.despachar(
        ResolvedEndpoint(URL, signer=standard_signer(secrets=[]))
    )

    assert resultado.dispatched == ()
    [fallo] = resultado.failures
    assert (fallo.message_id, fallo.endpoint_id) == ("msg_1", "ep_1")
    assert isinstance(fallo.error, ConfigurationError)
    assert (estado, sigue_tomada) == ("pending", True)
    assert banco.enviados == []
    assert banco.intentos() == []


def test_el_directorio_puede_traer_un_firmante_con_clave_privada(asincronico: bool) -> None:
    banco = Banco(asincronico)
    par = generate_standard_key_pair()

    resultado, _, _ = banco.despachar(
        ResolvedEndpoint(URL, signer=standard_key_signer(secret_keys=[par.secret_key]))
    )

    assert [d.state for d in resultado.dispatched] == ["delivered"]
    [enviado] = banco.enviados
    assert enviado.headers["webhook-signature"].startswith("v2a,")
    verificacion = standard_public_key_scheme(
        public_keys=[par.public_key], endpoint_id="ep_1", clock=RelojFijo(AHORA)
    ).verify(IncomingRequest(headers=list(enviado.headers.items()), query=[], body=enviado.body))
    assert verificacion == Verified("standard:msg_1", AHORA)
