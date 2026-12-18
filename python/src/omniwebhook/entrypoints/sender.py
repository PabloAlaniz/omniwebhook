"""Arma el caso de uso de envío con los adaptadores de la biblioteca estándar por defecto.

Resuelve con el sistema y se conecta a la dirección validada.
"""

from collections.abc import Mapping, Sequence

from omniwebhook.adapters.clock import MonotonicTimer, system_clock
from omniwebhook.adapters.dns.system import AsyncSystemDnsResolver, SystemDnsResolver
from omniwebhook.adapters.tokens import SystemRandom
from omniwebhook.adapters.transport.http_client import HttpClientTransport
from omniwebhook.adapters.transport.threaded import ThreadedTransport
from omniwebhook.application.ports import (
    AsyncDeliveryLedger,
    AsyncDnsResolver,
    AsyncHttpTransport,
    Clock,
    DeliveryLedger,
    DnsResolver,
    HttpTransport,
    MessageSigner,
    RandomSource,
    Timer,
)
from omniwebhook.application.send_webhook import (
    DEFAULT_CONTENT_TYPE,
    DEFAULT_TIMEOUT_SECONDS,
    AsyncSendWebhook,
    SendWebhook,
)
from omniwebhook.domain.message import DEFAULT_MAX_PAYLOAD_BYTES
from omniwebhook.domain.package_version import USER_AGENT
from omniwebhook.domain.retry import RetryPolicy


def create_sender(
    *,
    signer: MessageSigner,
    ledger: DeliveryLedger,
    transport: HttpTransport | None = None,
    resolver: DnsResolver | None = None,
    clock: Clock | None = None,
    timer: Timer | None = None,
    random: RandomSource | None = None,
    retry_policy: RetryPolicy | None = None,
    allow_http: bool = False,
    allowed_networks: Sequence[str] = (),
    timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
    content_type: str = DEFAULT_CONTENT_TYPE,
    max_payload_bytes: int = DEFAULT_MAX_PAYLOAD_BYTES,
    headers: Mapping[str, str] | None = None,
    user_agent: str = USER_AGENT,
) -> SendWebhook:
    """Arma el caso de uso de envío (sección 8), sincrónico.

    Devuelve un `SendWebhook`: su `execute(delivery)` hace un intento (firma, valida el destino,
    envía y clasifica la respuesta), lo guarda en el registro y devuelve ese `AttemptRecord`. No
    programa el reintento: cuando llegue `next_at`, quien integra llama de nuevo con `attempt + 1`,
    o le deja eso a la bandeja de salida (`create_dispatcher`).

    Lanza `ConfigurationError` si `timeout_seconds` no es un número finito mayor que cero, si
    `max_payload_bytes` no es un entero mayor que cero, si alguna de `allowed_networks` no es una
    red válida o si `user_agent` no sirve como valor de cabecera. `execute` también lo lanza, sin
    registrar nada, si el payload supera `max_payload_bytes`, si `attempt` no es un entero mayor que
    cero o si el mensaje no se puede firmar.

    - `signer`: quien firma cada mensaje, como `standard_signer(...)`.
    - `ledger`: el registro de entregas, donde queda cada intento.
    - `transport`: quien hace el POST. Por defecto, `HttpClientTransport`, sobre la biblioteca
      estándar.
    - `resolver`: quien resuelve el nombre del destino. Por defecto, `SystemDnsResolver`, el del
      sistema operativo.
    - `clock`: la hora actual, en segundos. Por defecto, el reloj del sistema.
    - `timer`: el cronómetro con el que se mide cada intento. Por defecto, uno monótono del sistema.
    - `random`: números en [0, 1) para la variación de los reintentos. Por defecto, aleatorios.
    - `retry_policy`: las esperas entre intentos. Por defecto, `RetryPolicy()`: nueve esperas, de 5
      segundos a 24 horas (diez intentos), con tope de 86400 segundos y variación de 0.1 (sección
      8.3).
    - `allow_http`: si se aceptan destinos `http`. Por defecto, `False`: sólo `https`.
    - `allowed_networks`: redes `dirección/prefijo` a las que se puede entregar aunque caigan en un
      rango bloqueado, como `10.0.0.0/8` (sección 8.1). Las direcciones de los servicios de
      metadatos de las nubes nunca se permiten. Por defecto, ninguna.
    - `timeout_seconds`: el plazo del intento completo, en segundos, desde que se empieza a conectar
      hasta tener el estado de la respuesta. Acepta decimales, como `2.5`. Por defecto, 20.
    - `content_type`: la cabecera `content-type` de cada intento. Por defecto, `application/json`.
    - `max_payload_bytes`: el tamaño máximo del payload, en bytes. Por defecto, 262144 (256 KiB).
    - `headers`: cabeceras extra para cada intento. No reemplazan las de la firma, `content-type` ni
      `user-agent`. Por defecto, ninguna.
    - `user_agent`: la cabecera `user-agent` de cada intento: un texto no vacío de caracteres ASCII
      visibles y espacios, sin espacios en los bordes. Por defecto, `USER_AGENT`, que identifica al
      paquete y su versión.
    """
    return SendWebhook(
        signer=signer,
        ledger=ledger,
        transport=transport or HttpClientTransport(),
        resolver=resolver or SystemDnsResolver(),
        clock=clock or system_clock,
        timer=timer or MonotonicTimer(),
        random=random or SystemRandom(),
        retry_policy=retry_policy,
        allow_http=allow_http,
        allowed_networks=allowed_networks,
        timeout_seconds=timeout_seconds,
        content_type=content_type,
        max_payload_bytes=max_payload_bytes,
        headers=headers,
        user_agent=user_agent,
    )


def create_async_sender(
    *,
    signer: MessageSigner,
    ledger: AsyncDeliveryLedger,
    transport: AsyncHttpTransport | None = None,
    resolver: AsyncDnsResolver | None = None,
    clock: Clock | None = None,
    timer: Timer | None = None,
    random: RandomSource | None = None,
    retry_policy: RetryPolicy | None = None,
    allow_http: bool = False,
    allowed_networks: Sequence[str] = (),
    timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
    content_type: str = DEFAULT_CONTENT_TYPE,
    max_payload_bytes: int = DEFAULT_MAX_PAYLOAD_BYTES,
    headers: Mapping[str, str] | None = None,
    user_agent: str = USER_AGENT,
) -> AsyncSendWebhook:
    """La variante asincrónica de `create_sender`: mismos argumentos.

    Devuelve un `AsyncSendWebhook`. `ledger`, `transport` y `resolver` son las variantes
    asincrónicas de esos puertos. Sin otro transporte, usa el de la biblioteca estándar en un hilo
    aparte (`ThreadedTransport(HttpClientTransport())`); sin otro `resolver`,
    `AsyncSystemDnsResolver`.
    """
    return AsyncSendWebhook(
        signer=signer,
        ledger=ledger,
        transport=transport or ThreadedTransport(HttpClientTransport()),
        resolver=resolver or AsyncSystemDnsResolver(),
        clock=clock or system_clock,
        timer=timer or MonotonicTimer(),
        random=random or SystemRandom(),
        retry_policy=retry_policy,
        allow_http=allow_http,
        allowed_networks=allowed_networks,
        timeout_seconds=timeout_seconds,
        content_type=content_type,
        max_payload_bytes=max_payload_bytes,
        headers=headers,
        user_agent=user_agent,
    )
