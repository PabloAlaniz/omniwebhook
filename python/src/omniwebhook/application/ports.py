"""Los puertos: lo que los casos de uso necesitan del mundo exterior.

Lo que hace entrada/salida tiene dos variantes, una sincrónica y otra asincrónica con el
prefijo `Async`. Verificar y firmar son sólo cálculo, así que tienen una sola.
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Literal, Protocol

from omniwebhook.domain.delivery import DeliveryClass, DeliveryState
from omniwebhook.domain.destination import DestinationProblem
from omniwebhook.domain.endpoint_health import FailureSummary
from omniwebhook.domain.incoming_request import IncomingRequest
from omniwebhook.domain.message import OutgoingMessage, Signing
from omniwebhook.domain.reception import ReceptionOutcome
from omniwebhook.domain.reservation import ClaimOutcome
from omniwebhook.domain.verification import Verification


class Verifier(Protocol):
    """Comprueba el origen de un pedido entrante. Cada esquema de firma es un adaptador de este puerto."""

    def verify(self, request: IncomingRequest) -> Verification: ...


class MessageSigner(Protocol):
    """Firma un mensaje a emitir. El formato estándar es un adaptador de este puerto."""

    def sign(self, message: OutgoingMessage) -> Signing: ...


class Clock(Protocol):
    """El tiempo actual, en segundos desde la época Unix."""

    def now(self) -> int: ...


class TokenGenerator(Protocol):
    """Genera el identificador con el que un proceso marca sus reservas."""

    def next(self) -> str: ...


@dataclass(frozen=True, slots=True, kw_only=True)
class ClaimRequest:
    """El argumento de `claim` del almacén de reservas (sección 6.1).

    - `key`: la clave del evento que se quiere reservar.
    - `token`: identifica a quien reserva. `complete` y `release` sólo se aplican con el mismo.
    - `now`: la hora actual, en segundos desde la época Unix.
    - `lease_seconds`: cuánto dura la reserva, en segundos. Vence en `now + lease_seconds`.
    """

    key: str
    token: str
    now: int
    lease_seconds: int


@dataclass(frozen=True, slots=True, kw_only=True)
class CompleteRequest:
    """El argumento de `complete` del almacén de reservas (sección 6.1).

    - `key`: la clave del evento que se terminó de procesar.
    - `token`: el mismo con el que se hizo la reserva.
    - `now`: la hora actual, en segundos desde la época Unix.
    - `retention_seconds`: cuánto se recuerda el evento como procesado, en segundos. Hasta `now +
      retention_seconds`, otro `claim` de la misma clave da `duplicate`.
    """

    key: str
    token: str
    now: int
    retention_seconds: int


@dataclass(frozen=True, slots=True, kw_only=True)
class ReleaseRequest:
    """El argumento de `release` del almacén de reservas (sección 6.1): borra la reserva.

    - `key`: la clave del evento cuya reserva se libera.
    - `token`: el mismo con el que se hizo la reserva.
    """

    key: str
    token: str


class IdempotencyStore(Protocol):
    """El almacén de reservas (sección 6.1). Las tres operaciones tienen que ser atómicas.

    `complete` y `release` devuelven si se aplicaron: sólo si la clave sigue reservada con
    el mismo token.
    """

    def claim(self, request: ClaimRequest) -> ClaimOutcome: ...

    def complete(self, request: CompleteRequest) -> bool: ...

    def release(self, request: ReleaseRequest) -> bool: ...


class AsyncIdempotencyStore(Protocol):
    """La variante asincrónica de `IdempotencyStore`."""

    async def claim(self, request: ClaimRequest) -> ClaimOutcome: ...

    async def complete(self, request: CompleteRequest) -> bool: ...

    async def release(self, request: ReleaseRequest) -> bool: ...


@dataclass(frozen=True, slots=True)
class ReceptionObservation:
    """Lo que se le informa al observador de cada recepción. Nunca incluye el cuerpo ni un secreto."""

    outcome: ReceptionOutcome
    event_key: str | None
    """La clave del evento; `None` si el pedido no llegó a verificarse."""
    duration_ms: int
    """Cuánto llevó la recepción completa, incluido el procesamiento."""


class ReceptionObserver(Protocol):
    """Observa las recepciones (sección 6.4). No cambia el resultado: si lanza, el error se descarta."""

    def on_reception(self, observation: ReceptionObservation) -> None: ...


class Timer(Protocol):
    """El tiempo transcurrido, en milisegundos, para medir cuánto tardó un intento."""

    def now_ms(self) -> int: ...


class RandomSource(Protocol):
    """Números en [0, 1) para la variación de los reintentos."""

    def next(self) -> float: ...


class DnsResolver(Protocol):
    """Resuelve un nombre a direcciones IP.

    Devuelve las direcciones del nombre; una lista vacía si el nombre no existe. Si la
    resolución falla por otro motivo, lanza: el intento cuenta como un error de red.
    """

    def resolve(self, host: str) -> Sequence[str]: ...


class AsyncDnsResolver(Protocol):
    """La variante asincrónica de `DnsResolver`."""

    async def resolve(self, host: str) -> Sequence[str]: ...


@dataclass(frozen=True, slots=True, kw_only=True)
class TransportRequest:
    """El POST de un intento, tal como lo recibe el transporte.

    - `url`: la URL de destino.
    - `address`: la dirección IP ya validada a la que hay que conectarse, en lugar de resolver el
      nombre otra vez (sección 8.1).
    - `headers`: las cabeceras a enviar, con las de la firma incluidas.
    - `body`: el cuerpo, byte a byte como se firmó.
    - `timeout_seconds`: el plazo del intento completo, en segundos (sección 8.2). Puede tener
      decimales, como `2.5`.
    """

    url: str
    address: str
    """La dirección ya validada a la que hay que conectarse."""
    headers: Mapping[str, str]
    body: bytes
    timeout_seconds: float


@dataclass(frozen=True, slots=True)
class TransportResponse:
    """La respuesta de un intento: lo que hace falta para clasificarlo (sección 8.2).

    - `status`: el estado HTTP.
    - `retry_after`: la cabecera `retry-after` tal como llegó. Por defecto, `None`: no vino.
    """

    status: int
    retry_after: str | None = None


@dataclass(frozen=True, slots=True)
class TransportFailure:
    """Un intento que no llegó a tener respuesta.

    - `failure`: `"network"` si falló la conexión o `"timeout"` si se agotó el tiempo de espera. Los
      dos se reintentan (sección 8.2).
    """

    failure: Literal["network", "timeout"]


class HttpTransport(Protocol):
    """Hace el POST de un intento. No sigue redirecciones."""

    def post(self, request: TransportRequest) -> TransportResponse | TransportFailure: ...


class AsyncHttpTransport(Protocol):
    """La variante asincrónica de `HttpTransport`."""

    async def post(self, request: TransportRequest) -> TransportResponse | TransportFailure: ...


@dataclass(frozen=True, slots=True, kw_only=True)
class AttemptRecord:
    """Lo que queda registrado de cada intento (sección 8.4). Nunca incluye la URL de destino."""

    message_id: str
    endpoint_id: str
    attempt: int
    """El número de intento. El primero es el 1."""
    at: int
    """Cuándo empezó el intento, en segundos."""
    delivery_class: DeliveryClass
    state: DeliveryState
    status: int | None
    """El estado HTTP, si hubo respuesta."""
    problem: DestinationProblem | None
    """Por qué la política de URLs rechazó el intento, si lo rechazó."""
    duration_ms: int
    next_at: int | None
    """Cuándo corresponde el próximo intento; `None` si no hay más."""
    failure: Literal["network", "timeout"] | None = None
    """Por qué no hubo respuesta: `"timeout"` si se agotó el tiempo de espera, `"network"` por
    cualquier otro error de red. `None` si hubo respuesta o si la política de URLs rechazó el intento.
    """


class DeliveryLedger(Protocol):
    """El registro de entregas."""

    def record(self, attempt: AttemptRecord) -> None: ...


class AsyncDeliveryLedger(Protocol):
    """La variante asincrónica de `DeliveryLedger`."""

    async def record(self, attempt: AttemptRecord) -> None: ...


OutboxState = DeliveryState | Literal["cancelled"]
"""El estado de una entrada de la bandeja de salida (sección 8.5)."""


@dataclass(frozen=True, slots=True, kw_only=True)
class EnqueueRequest:
    """El argumento de `enqueue` de la bandeja de salida (sección 8.5).

    - `message_id`: el identificador del mensaje.
    - `endpoint_id`: el identificador del destino, nunca su URL. El par `(message_id, endpoint_id)`
      es único.
    - `payload`: el cuerpo, byte a byte como se va a enviar.
    - `now`: la hora actual, en segundos. La entrada queda disponible desde ese momento.
    """

    message_id: str
    endpoint_id: str
    payload: bytes
    """El cuerpo, byte a byte como se va a enviar."""
    now: int


@dataclass(frozen=True, slots=True, kw_only=True)
class OutboxClaimRequest:
    """El argumento de `claim` de la bandeja de salida (sección 8.5).

    - `token`: identifica a quien toma las entradas. `settle` sólo se aplica con el mismo.
    - `now`: la hora actual, en segundos.
    - `limit`: cuántas entradas tomar, como mucho.
    - `lease_seconds`: cuánto dura la toma, en segundos. Al vencer, otro proceso puede tomar la
      entrada.
    """

    token: str
    now: int
    limit: int
    """Cuántas entradas tomar, como mucho."""
    lease_seconds: int


@dataclass(frozen=True, slots=True, kw_only=True)
class OutboxEntry:
    """Una entrega tomada de la bandeja: lo que hace falta para hacer el intento."""

    message_id: str
    endpoint_id: str
    payload: bytes
    attempt: int
    """El número del intento que toca. El primero es el 1."""


@dataclass(frozen=True, slots=True, kw_only=True)
class SettleRequest:
    """El argumento de `settle` de la bandeja de salida (sección 8.5): cierra una entrada tomada.

    - `message_id`: el identificador del mensaje.
    - `endpoint_id`: el identificador del destino.
    - `token`: el mismo con el que se tomó la entrada.
    - `state`: el estado en que queda. Con `"pending"` sube el número de intento y la entrada se
      libera para más adelante; cualquier otro es final.
    - `next_at`: desde cuándo vuelve a estar disponible, en segundos. Obligatorio con
      `state="pending"`. Por defecto, `None`.
    """

    message_id: str
    endpoint_id: str
    token: str
    state: OutboxState
    next_at: int | None = None
    """Desde cuándo vuelve a estar disponible. Obligatorio con `state="pending"`."""


@dataclass(frozen=True, slots=True, kw_only=True)
class RequeueRequest:
    """El argumento de `requeue` de la bandeja de salida (sección 8.5).

    Reenvía las entradas de un destino que se cerraron sin entregar: vuelven a quedar pendientes,
    con el intento 1 y el mismo identificador de mensaje.

    - `endpoint_id`: el destino cuyas entradas se reenvían.
    - `since`: el comienzo del rango, en segundos. Se compara con el momento de disponibilidad de
      cada entrada, con el borde incluido.
    - `until`: el final del rango, en segundos, también incluido.
    - `now`: la hora actual, en segundos. Las entradas quedan disponibles desde ese momento.
    """

    endpoint_id: str
    since: int
    """El rango del momento de disponibilidad de las entradas, con los dos bordes incluidos."""
    until: int
    now: int


class EndpointFailureSource(Protocol):
    """De dónde sale el resumen de fallos de un destino: lo cumplen los registros de entregas."""

    def failures_of(self, endpoint_id: str, since: int) -> FailureSummary: ...


class AsyncEndpointFailureSource(Protocol):
    """La variante asincrónica de `EndpointFailureSource`."""

    async def failures_of(self, endpoint_id: str, since: int) -> FailureSummary: ...


class Outbox(Protocol):
    """La bandeja de salida (sección 8.5). Las tres operaciones tienen que ser atómicas."""

    def enqueue(self, request: EnqueueRequest) -> bool:
        """Devuelve si se encoló: `False` si ese mensaje ya estaba para ese destino."""
        ...

    def claim(self, request: OutboxClaimRequest) -> Sequence[OutboxEntry]:
        """Toma lo pendiente que ya venció, en orden, y lo deja tomado por `token`."""
        ...

    def settle(self, request: SettleRequest) -> bool:
        """Devuelve si se aplicó: sólo si la entrada sigue pendiente y la tomó ese mismo token."""
        ...

    def requeue(self, request: RequeueRequest) -> int:
        """Vuelve a poner como pendiente lo que se cerró sin entregar. Devuelve cuántas entradas eran."""
        ...


class AsyncOutbox(Protocol):
    """La variante asincrónica de `Outbox`."""

    async def enqueue(self, request: EnqueueRequest) -> bool: ...

    async def claim(self, request: OutboxClaimRequest) -> Sequence[OutboxEntry]: ...

    async def settle(self, request: SettleRequest) -> bool: ...

    async def requeue(self, request: RequeueRequest) -> int: ...


@dataclass(frozen=True, slots=True)
class ResolvedEndpoint:
    """Lo que hace falta saber de un destino para entregarle.

    - `url`: adónde se entrega.
    - `enabled_at`: desde cuándo cuenta la salud del destino, en segundos. Por defecto, 0.
    - `signer`: el firmante de este destino, como `standard_signer(secrets=[actual, anterior])` con
      sus secretos. Si viene, sus mensajes se firman con él y no con el del emisor (sección 7). Por
      defecto, `None`: se usa el del emisor.
    """

    url: str
    enabled_at: int = 0
    """Desde cuándo cuenta la salud del destino, en segundos.

    Al rehabilitar uno que se había deshabilitado, va el momento de la rehabilitación: así lo
    anterior no lo vuelve a tumbar.
    """
    signer: MessageSigner | None = None
    """El firmante de este destino; `None` para usar el del emisor."""


class EndpointDirectory(Protocol):
    """Dónde quien integra guarda sus destinos. La bandeja sólo conoce el identificador."""

    def resolve(self, endpoint_id: str) -> ResolvedEndpoint | None:
        """El destino, o `None` si no existe o está deshabilitado: su entrega se cancela."""
        ...


class AsyncEndpointDirectory(Protocol):
    """La variante asincrónica de `EndpointDirectory`."""

    async def resolve(self, endpoint_id: str) -> ResolvedEndpoint | None: ...
