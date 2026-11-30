"""Arma el despacho de una tanda con el reloj del sistema y tokens aleatorios por defecto."""

from omniwebhook.adapters.clock import system_clock
from omniwebhook.adapters.tokens import random_tokens
from omniwebhook.application.dispatch_due import (
    DEFAULT_DISPATCH_LEASE_SECONDS,
    DEFAULT_DISPATCH_LIMIT,
    AsyncAttemptSender,
    AsyncDispatchDue,
    AttemptSender,
    DispatchDue,
)
from omniwebhook.application.ports import (
    AsyncEndpointDirectory,
    AsyncEndpointFailureSource,
    AsyncOutbox,
    Clock,
    EndpointDirectory,
    EndpointFailureSource,
    Outbox,
    TokenGenerator,
)
from omniwebhook.domain.endpoint_health import HealthPolicy


def create_dispatcher(
    *,
    outbox: Outbox,
    endpoints: EndpointDirectory,
    sender: AttemptSender,
    clock: Clock | None = None,
    tokens: TokenGenerator | None = None,
    limit: int = DEFAULT_DISPATCH_LIMIT,
    lease_seconds: int = DEFAULT_DISPATCH_LEASE_SECONDS,
    health: EndpointFailureSource | None = None,
    health_policy: HealthPolicy | None = None,
) -> DispatchDue:
    """Arma el despacho de una tanda de la bandeja de salida (sección 8.5), sincrónico.

    Devuelve un `DispatchDue`: su `execute()` toma hasta `limit` entregas pendientes que ya
    vencieron, hace un intento por cada una con `sender`, la cierra con el resultado y devuelve un
    `DispatchResult`. No tiene bucle ni planificador: se llama desde un cron, una cola o un bucle
    propio, tan seguido como haga falta.

    Lanza `ConfigurationError` si `limit` o `lease_seconds` no son enteros mayores que cero.

    - `outbox`: la bandeja de salida.
    - `endpoints`: el directorio de destinos de quien integra. Si no resuelve un destino, su entrega
      se cancela.
    - `sender`: quien hace cada intento: lo que devuelve `create_sender`, o algo que elija cuál usar
      según el destino.
    - `clock`: la hora actual, en segundos. Por defecto, el reloj del sistema.
    - `tokens`: genera el token de cada tanda. Por defecto, UUID v4 aleatorios.
    - `limit`: cuántas entregas tomar por tanda, como mucho. Por defecto, 10.
    - `lease_seconds`: cuánto dura la toma, en segundos. Tiene que ser más de lo que puede tardar la
      tanda entera: al vencer, otro proceso puede tomar las mismas entregas. Por defecto, 300.
    - `health`: de dónde sale el resumen de fallos de un destino; lo cumplen los registros de
      entregas. Con él, después de un intento que no se entregó se calcula la salud del destino, y
      los que conviene deshabilitar vienen en `disabled` del resultado. Por defecto, `None`: no se
      calcula.
    - `health_policy`: cuándo se da por caído un destino que falla. Por defecto, `HealthPolicy()`:
      al menos 5 fallos y 432000 segundos (cinco días) fallando. Uno que respondió 410 queda para
      deshabilitar siempre, sin mirar la política.
    """
    return DispatchDue(
        outbox=outbox,
        endpoints=endpoints,
        sender=sender,
        clock=clock or system_clock,
        tokens=tokens or random_tokens,
        limit=limit,
        lease_seconds=lease_seconds,
        health=health,
        health_policy=health_policy,
    )


def create_async_dispatcher(
    *,
    outbox: AsyncOutbox,
    endpoints: AsyncEndpointDirectory,
    sender: AsyncAttemptSender,
    clock: Clock | None = None,
    tokens: TokenGenerator | None = None,
    limit: int = DEFAULT_DISPATCH_LIMIT,
    lease_seconds: int = DEFAULT_DISPATCH_LEASE_SECONDS,
    health: AsyncEndpointFailureSource | None = None,
    health_policy: HealthPolicy | None = None,
) -> AsyncDispatchDue:
    """La variante asincrónica de `create_dispatcher`: mismos argumentos.

    Devuelve un `AsyncDispatchDue`. `outbox`, `endpoints`, `sender` y `health` son las variantes
    asincrónicas; `sender` es lo que devuelve `create_async_sender`.
    """
    return AsyncDispatchDue(
        outbox=outbox,
        endpoints=endpoints,
        sender=sender,
        clock=clock or system_clock,
        tokens=tokens or random_tokens,
        limit=limit,
        lease_seconds=lease_seconds,
        health=health,
        health_policy=health_policy,
    )
