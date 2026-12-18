"""Hacer un intento de entrega (sección 8).

Firmar, validar el destino, enviar, clasificar y decir cuándo corresponde el próximo
intento. No programa el reintento: eso lo hace quien integra, llamando de nuevo con
`attempt + 1` cuando llegue `next_at`.
"""

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Final, Literal

from omniwebhook.application.ports import (
    AsyncDeliveryLedger,
    AsyncDnsResolver,
    AsyncHttpTransport,
    AttemptRecord,
    Clock,
    DeliveryLedger,
    DnsResolver,
    HttpTransport,
    MessageSigner,
    RandomSource,
    Timer,
    TransportFailure,
    TransportRequest,
    TransportResponse,
)
from omniwebhook.domain.delivery import AttemptOutcome, classify_delivery, state_after
from omniwebhook.domain.destination import (
    DestinationProblem,
    DestinationVerdict,
    InspectedDestination,
    UrlProblem,
    inspect_destination,
    select_address,
)
from omniwebhook.domain.errors import ConfigurationError, positive_integer, positive_number
from omniwebhook.domain.ip_address import allowed_networks as _allowed_networks
from omniwebhook.domain.message import DEFAULT_MAX_PAYLOAD_BYTES, OutgoingMessage
from omniwebhook.domain.package_version import USER_AGENT
from omniwebhook.domain.retry import RetryPolicy, next_attempt

DEFAULT_TIMEOUT_SECONDS: Final = 20
DEFAULT_CONTENT_TYPE: Final = "application/json"

# Caracteres ASCII visibles y espacios, sin espacios en los bordes: nada que corte la cabecera.
_HEADER_VALUE: Final = re.compile(r"[\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?")


def _user_agent(value: object) -> str:
    """Devuelve `value` si sirve como `user-agent`; si no, lanza `ConfigurationError`."""
    if not isinstance(value, str) or _HEADER_VALUE.fullmatch(value) is None:
        msg = (
            "user_agent tiene que ser un texto no vacío de caracteres ASCII visibles y espacios, "
            "sin espacios en los bordes ni saltos de línea"
        )
        raise ConfigurationError(msg)
    return value


@dataclass(frozen=True, slots=True)
class Endpoint:
    """El destino de una entrega.

    - `id`: cómo llama al destino quien integra. Es lo que queda en el registro, en lugar de la URL,
      y parte de lo que se firma con la firma asimétrica (sección 7.1).
    - `url`: adónde se hace el POST. Se valida antes de cada intento (sección 8.1).
    - `signer`: el firmante de este destino. Si viene, el mensaje se firma con él y no con el del
      emisor (sección 7). Por defecto, `None`: se usa el del emisor.
    """

    id: str
    """Cómo llama al destino quien integra. Es lo que queda en el registro, en lugar de la URL."""
    url: str
    signer: MessageSigner | None = None
    """El firmante de este destino; `None` para usar el del emisor."""


@dataclass(frozen=True, slots=True, kw_only=True)
class Delivery:
    """Un intento de entrega: un mensaje para un destino.

    - `endpoint`: el destino.
    - `message_id`: el identificador del mensaje. Es el mismo en todos los intentos; no puede estar
      vacío ni contener un punto (sección 7).
    - `payload`: el cuerpo, byte a byte como se va a firmar y enviar.
    - `attempt`: el número de este intento. Por defecto, 1, que es el primero.
    """

    endpoint: Endpoint
    message_id: str
    """El mismo en todos los intentos de un mensaje."""
    payload: bytes
    attempt: int = 1
    """El número de este intento. El primero es el 1."""


@dataclass(frozen=True, slots=True)
class _Attempted:
    """Cómo terminó un intento, antes de clasificarlo."""

    outcome: AttemptOutcome
    retry_after: str | None = None
    problem: DestinationProblem | None = None
    failure: Literal["network", "timeout"] | None = None
    """Por qué no hubo respuesta. Un intento bloqueado no lo lleva: lo dice `problem`."""


@dataclass(frozen=True, slots=True)
class _Planned:
    """Un intento firmado cuya URL pasó la revisión. Falta saber a qué dirección va."""

    host: str
    literal_address: str | None
    headers: Mapping[str, str]


_NETWORK_FAILURE: Final = _Attempted(AttemptOutcome(failure="network"), failure="network")


def _blocked(problem: DestinationProblem) -> _Attempted:
    return _Attempted(AttemptOutcome(failure="blocked"), problem=problem)


def _attempted(response: TransportResponse | TransportFailure) -> _Attempted:
    if isinstance(response, TransportFailure):
        return _Attempted(AttemptOutcome(failure=response.failure), failure=response.failure)
    return _Attempted(AttemptOutcome(status=response.status), retry_after=response.retry_after)


class _Sending:
    """Lo que comparten las dos variantes: todo menos la entrada/salida."""

    def __init__(
        self,
        *,
        signer: MessageSigner,
        clock: Clock,
        timer: Timer,
        random: RandomSource,
        retry_policy: RetryPolicy | None = None,
        allow_http: bool = False,
        allowed_networks: Sequence[str] = (),
        timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
        content_type: str = DEFAULT_CONTENT_TYPE,
        max_payload_bytes: int = DEFAULT_MAX_PAYLOAD_BYTES,
        headers: Mapping[str, str] | None = None,
        user_agent: str = USER_AGENT,
    ) -> None:
        self._signer = signer
        self._clock = clock
        self._timer = timer
        self._random = random
        self._retry_policy = retry_policy or RetryPolicy()
        self._allow_http = allow_http
        self._allowed = _allowed_networks(allowed_networks)
        self._timeout_seconds = positive_number("timeout_seconds", timeout_seconds)
        # Los nombres van en minúsculas para que una cabecera extra no conviva con la firma.
        self._base_headers = {
            **{name.lower(): value for name, value in (headers or {}).items()},
            "content-type": content_type,
            "user-agent": _user_agent(user_agent),
        }
        self._max_payload_bytes = positive_integer("max_payload_bytes", max_payload_bytes)

    def _check(self, delivery: Delivery) -> None:
        """Lo que impide hacer el intento y es un error de quien integra, no un resultado."""
        positive_integer("attempt", delivery.attempt)
        if len(delivery.payload) > self._max_payload_bytes:
            msg = f"el payload supera el máximo de {self._max_payload_bytes} bytes: no se envía"
            raise ConfigurationError(msg)

    def _inspect(self, url: str) -> InspectedDestination | UrlProblem:
        return inspect_destination(url, allow_http=self._allow_http)

    def _verdict(self, addresses: Sequence[str]) -> DestinationVerdict:
        selected = select_address(addresses, self._allowed)
        return selected if isinstance(selected, str) else "allowed"

    def _plan(self, delivery: Delivery, at: int) -> _Planned | _Attempted:
        # El firmante del destino, si trae uno, gana sobre el del emisor.
        signer = self._signer if delivery.endpoint.signer is None else delivery.endpoint.signer
        signing = signer.sign(
            OutgoingMessage(
                id=delivery.message_id,
                timestamp=at,
                payload=delivery.payload,
                endpoint_id=delivery.endpoint.id,
            )
        )
        if signing.outcome != "signed":
            msg = f"no se puede firmar el mensaje: {signing.outcome}"
            raise ConfigurationError(msg)

        inspected = self._inspect(delivery.endpoint.url)
        if isinstance(inspected, str):
            return _blocked(inspected)
        return _Planned(
            host=inspected.host,
            literal_address=inspected.literal_address,
            headers={**self._base_headers, **signing.headers},
        )

    def _request(
        self, delivery: Delivery, plan: _Planned, addresses: Sequence[str]
    ) -> TransportRequest | _Attempted:
        selected = select_address(addresses, self._allowed)
        if isinstance(selected, str):
            return _blocked(selected)
        return TransportRequest(
            url=delivery.endpoint.url,
            address=selected.address,
            headers=plan.headers,
            body=delivery.payload,
            timeout_seconds=self._timeout_seconds,
        )

    def _conclude(
        self, delivery: Delivery, at: int, duration_ms: int, attempted: _Attempted
    ) -> AttemptRecord:
        delivery_class = classify_delivery(attempted.outcome)
        following = (
            next_attempt(
                attempt=delivery.attempt,
                now=self._clock.now(),
                random=self._random.next(),
                retry_after=attempted.retry_after,
                policy=self._retry_policy,
            )
            if delivery_class == "retryable"
            else None
        )
        return AttemptRecord(
            message_id=delivery.message_id,
            endpoint_id=delivery.endpoint.id,
            attempt=delivery.attempt,
            at=at,
            delivery_class=delivery_class,
            state=state_after(delivery_class, has_next_attempt=following is not None),
            status=attempted.outcome.status,
            problem=attempted.problem,
            duration_ms=duration_ms,
            next_at=None if following is None else following.next_at,
            failure=attempted.failure,
        )


class SendWebhook(_Sending):
    """El caso de uso de envío, sincrónico."""

    def __init__(
        self,
        *,
        signer: MessageSigner,
        transport: HttpTransport,
        resolver: DnsResolver,
        ledger: DeliveryLedger,
        clock: Clock,
        timer: Timer,
        random: RandomSource,
        retry_policy: RetryPolicy | None = None,
        allow_http: bool = False,
        allowed_networks: Sequence[str] = (),
        timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
        content_type: str = DEFAULT_CONTENT_TYPE,
        max_payload_bytes: int = DEFAULT_MAX_PAYLOAD_BYTES,
        headers: Mapping[str, str] | None = None,
        user_agent: str = USER_AGENT,
    ) -> None:
        super().__init__(
            signer=signer,
            clock=clock,
            timer=timer,
            random=random,
            retry_policy=retry_policy,
            allow_http=allow_http,
            allowed_networks=allowed_networks,
            timeout_seconds=timeout_seconds,
            content_type=content_type,
            max_payload_bytes=max_payload_bytes,
            headers=headers,
            user_agent=user_agent,
        )
        self._transport = transport
        self._resolver = resolver
        self._ledger = ledger

    def execute(self, delivery: Delivery) -> AttemptRecord:
        """Hace un intento. Devuelve lo mismo que guarda en el registro."""
        self._check(delivery)
        at = self._clock.now()
        started_ms = self._timer.now_ms()
        attempted = self._attempt(delivery, at)
        record = self._conclude(delivery, at, self._timer.now_ms() - started_ms, attempted)
        self._ledger.record(record)
        return record

    def check_destination(self, url: str) -> DestinationVerdict:
        """Revisa un destino con la política de URLs completa (sección 8.1), sin enviar nada.

        Usa lo mismo que cada intento: este resolvedor, `allow_http` y `allowed_networks`. Una IP
        literal no se resuelve. Devuelve `"allowed"` o el motivo del rechazo, como `"scheme"` o
        `"blocked_address"`.

        Sirve para rechazar una URL cuando se registra. No reemplaza la revisión de cada intento:
        el nombre puede resolver a otra dirección más adelante.

        Si el resolvedor lanza, la excepción se propaga: un fallo de resolución no es un veredicto.
        """
        inspected = self._inspect(url)
        if isinstance(inspected, str):
            return inspected
        if inspected.literal_address is not None:
            return self._verdict([inspected.literal_address])
        return self._verdict(self._resolver.resolve(inspected.host))

    def _attempt(self, delivery: Delivery, at: int) -> _Attempted:
        plan = self._plan(delivery, at)
        if isinstance(plan, _Attempted):
            return plan

        addresses: Sequence[str]
        if plan.literal_address is not None:
            addresses = [plan.literal_address]
        else:
            try:
                addresses = self._resolver.resolve(plan.host)
            except Exception:  # noqa: BLE001 cualquier fallo se convierte en un resultado
                return _NETWORK_FAILURE

        request = self._request(delivery, plan, addresses)
        if isinstance(request, _Attempted):
            return request
        try:
            return _attempted(self._transport.post(request))
        except Exception:  # noqa: BLE001 cualquier fallo se convierte en un resultado
            return _NETWORK_FAILURE


class AsyncSendWebhook(_Sending):
    """El caso de uso de envío, asincrónico."""

    def __init__(
        self,
        *,
        signer: MessageSigner,
        transport: AsyncHttpTransport,
        resolver: AsyncDnsResolver,
        ledger: AsyncDeliveryLedger,
        clock: Clock,
        timer: Timer,
        random: RandomSource,
        retry_policy: RetryPolicy | None = None,
        allow_http: bool = False,
        allowed_networks: Sequence[str] = (),
        timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
        content_type: str = DEFAULT_CONTENT_TYPE,
        max_payload_bytes: int = DEFAULT_MAX_PAYLOAD_BYTES,
        headers: Mapping[str, str] | None = None,
        user_agent: str = USER_AGENT,
    ) -> None:
        super().__init__(
            signer=signer,
            clock=clock,
            timer=timer,
            random=random,
            retry_policy=retry_policy,
            allow_http=allow_http,
            allowed_networks=allowed_networks,
            timeout_seconds=timeout_seconds,
            content_type=content_type,
            max_payload_bytes=max_payload_bytes,
            headers=headers,
            user_agent=user_agent,
        )
        self._transport = transport
        self._resolver = resolver
        self._ledger = ledger

    async def execute(self, delivery: Delivery) -> AttemptRecord:
        """Hace un intento. Devuelve lo mismo que guarda en el registro."""
        self._check(delivery)
        at = self._clock.now()
        started_ms = self._timer.now_ms()
        attempted = await self._attempt(delivery, at)
        record = self._conclude(delivery, at, self._timer.now_ms() - started_ms, attempted)
        await self._ledger.record(record)
        return record

    async def check_destination(self, url: str) -> DestinationVerdict:
        """La variante asincrónica de `SendWebhook.check_destination`: lo mismo, con este resolvedor.

        Si el resolvedor lanza, la excepción se propaga: un fallo de resolución no es un veredicto.
        """
        inspected = self._inspect(url)
        if isinstance(inspected, str):
            return inspected
        if inspected.literal_address is not None:
            return self._verdict([inspected.literal_address])
        return self._verdict(await self._resolver.resolve(inspected.host))

    async def _attempt(self, delivery: Delivery, at: int) -> _Attempted:
        plan = self._plan(delivery, at)
        if isinstance(plan, _Attempted):
            return plan

        addresses: Sequence[str]
        if plan.literal_address is not None:
            addresses = [plan.literal_address]
        else:
            try:
                addresses = await self._resolver.resolve(plan.host)
            except Exception:  # noqa: BLE001 cualquier fallo se convierte en un resultado
                return _NETWORK_FAILURE

        request = self._request(delivery, plan, addresses)
        if isinstance(request, _Attempted):
            return request
        try:
            return _attempted(await self._transport.post(request))
        except Exception:  # noqa: BLE001 cualquier fallo se convierte en un resultado
            return _NETWORK_FAILURE
