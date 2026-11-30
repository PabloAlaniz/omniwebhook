"""Arma el caso de uso de recepción con el reloj del sistema y tokens aleatorios por defecto."""

from omniwebhook.adapters.clock import MonotonicTimer, system_clock
from omniwebhook.adapters.tokens import random_tokens
from omniwebhook.application.ports import (
    AsyncIdempotencyStore,
    Clock,
    IdempotencyStore,
    ReceptionObserver,
    Timer,
    TokenGenerator,
    Verifier,
)
from omniwebhook.application.receive_webhook import (
    AsyncReceiveWebhook,
    EventKeyOverride,
    PayloadValidator,
    ReceiveWebhook,
)
from omniwebhook.domain.reception import DEFAULT_MAX_BODY_BYTES
from omniwebhook.domain.reservation import DEFAULT_LEASE_SECONDS, DEFAULT_RETENTION_SECONDS


def create_receiver(
    *,
    verifier: Verifier,
    store: IdempotencyStore,
    clock: Clock | None = None,
    tokens: TokenGenerator | None = None,
    lease_seconds: int = DEFAULT_LEASE_SECONDS,
    retention_seconds: int = DEFAULT_RETENTION_SECONDS,
    max_body_bytes: int = DEFAULT_MAX_BODY_BYTES,
    event_key: EventKeyOverride | None = None,
    observer: ReceptionObserver | None = None,
    timer: Timer | None = None,
    payload: PayloadValidator | None = None,
) -> ReceiveWebhook:
    """Arma el caso de uso de recepción (sección 6.2), sincrónico.

    Devuelve un `ReceiveWebhook`: su `execute(request, handler)` acota el tamaño, verifica, reserva
    el evento, llama a `handler` y completa o libera la reserva. Un pedido que no pasa la
    verificación o cuyo procesamiento falla no lanza: devuelve una `Reception` con el resultado. Sí
    se propaga lo que lancen `store` o `event_key`.

    Lanza `ConfigurationError` si `lease_seconds`, `retention_seconds` o `max_body_bytes` no son
    enteros mayores que cero.

    - `verifier`: el esquema que comprueba el origen del pedido, como `stripe_scheme(...)`.
    - `store`: el almacén de reservas, que evita procesar dos veces el mismo evento.
    - `clock`: la hora actual, en segundos. Por defecto, el reloj del sistema.
    - `tokens`: genera el token de cada reserva. Por defecto, UUID v4 aleatorios.
    - `lease_seconds`: cuánto dura la reserva mientras se procesa, en segundos. Si el proceso se
      cae, el evento se puede volver a tomar al vencer. Por defecto, 300 (cinco minutos).
    - `retention_seconds`: cuánto se recuerda un evento procesado, en segundos. En ese plazo, una
      repetición da `duplicate`. Por defecto, 604800 (siete días).
    - `max_body_bytes`: el tamaño máximo del cuerpo, en bytes. Uno más grande da `too_large` antes
      de verificar nada. Por defecto, 1048576 (1 MiB).
    - `event_key`: una función que reemplaza la clave del evento por una propia, calculada del
      pedido ya verificado. Por defecto, `None`: vale la clave del esquema.
    - `observer`: recibe el resultado, la clave del evento y la duración de cada recepción (sección
      6.4). Por defecto, ninguno.
    - `timer`: el cronómetro con el que se mide la duración para `observer`. Por defecto, uno
      monótono del sistema.
    - `payload`: valida el cuerpo, interpretado como JSON, después de verificar y antes de reservar.
      Lo que devuelve llega a `handler` en `event.payload`; si el cuerpo no es JSON o el validador
      lanza, el resultado es `unprocessable`. Por defecto, `None`: el cuerpo no se interpreta.
    """
    return ReceiveWebhook(
        verifier=verifier,
        store=store,
        clock=clock or system_clock,
        tokens=tokens or random_tokens,
        lease_seconds=lease_seconds,
        retention_seconds=retention_seconds,
        max_body_bytes=max_body_bytes,
        event_key=event_key,
        observer=observer,
        timer=timer or MonotonicTimer(),
        payload=payload,
    )


def create_async_receiver(
    *,
    verifier: Verifier,
    store: AsyncIdempotencyStore,
    clock: Clock | None = None,
    tokens: TokenGenerator | None = None,
    lease_seconds: int = DEFAULT_LEASE_SECONDS,
    retention_seconds: int = DEFAULT_RETENTION_SECONDS,
    max_body_bytes: int = DEFAULT_MAX_BODY_BYTES,
    event_key: EventKeyOverride | None = None,
    observer: ReceptionObserver | None = None,
    timer: Timer | None = None,
    payload: PayloadValidator | None = None,
) -> AsyncReceiveWebhook:
    """La variante asincrónica de `create_receiver`: mismos argumentos.

    Devuelve un `AsyncReceiveWebhook`. `store` es un `AsyncIdempotencyStore` y el `handler` que
    recibe `execute`, una función asincrónica. `verifier`, `event_key`, `observer` y `payload`
    siguen siendo sincrónicos.
    """
    return AsyncReceiveWebhook(
        verifier=verifier,
        store=store,
        clock=clock or system_clock,
        tokens=tokens or random_tokens,
        lease_seconds=lease_seconds,
        retention_seconds=retention_seconds,
        max_body_bytes=max_body_bytes,
        event_key=event_key,
        observer=observer,
        timer=timer or MonotonicTimer(),
        payload=payload,
    )
