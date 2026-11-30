"""Clasificación de un intento de entrega (secciones 8.2 y 8.4)."""

from dataclasses import dataclass
from typing import Final, Literal

DeliveryFailure = Literal["network", "timeout", "blocked"]
"""Por qué un intento no llegó a tener respuesta."""
DeliveryClass = Literal["delivered", "gone", "retryable", "rejected", "blocked"]
DeliveryState = Literal["pending", "delivered", "rejected", "blocked", "gone", "exhausted"]

_DELIVERED_STATUSES: Final = range(200, 300)
_GONE_STATUS: Final = 410
_RETRYABLE_STATUSES: Final = frozenset({408, 409, 425, 429})
_SERVER_ERROR_STATUSES: Final = range(500, 600)


@dataclass(frozen=True, slots=True)
class AttemptOutcome:
    """Qué pasó en un intento: hubo respuesta, o no la hubo y por qué."""

    status: int | None = None
    failure: DeliveryFailure | None = None

    def __post_init__(self) -> None:
        if (self.status is None) == (self.failure is None):
            msg = "un intento tiene un estado o una falla, no los dos ni ninguno"
            raise ValueError(msg)


def classify_delivery(outcome: AttemptOutcome) -> DeliveryClass:
    """La clase de un intento según lo que pasó (sección 8.2).

    Un estado 2xx es `delivered` y un 410, `gone`. Los estados 408, 409, 425, 429 y 5xx, un error de
    red y un tiempo de espera agotado son `retryable`. Un intento que la política de URLs rechazó es
    `blocked`. Cualquier otro estado, incluidos los 3xx, es `rejected`.
    """
    status = outcome.status
    if status is None:
        return "blocked" if outcome.failure == "blocked" else "retryable"
    if status in _DELIVERED_STATUSES:
        return "delivered"
    if status == _GONE_STATUS:
        return "gone"
    if status in _RETRYABLE_STATUSES or status in _SERVER_ERROR_STATUSES:
        return "retryable"
    return "rejected"


def state_after(delivery_class: DeliveryClass, *, has_next_attempt: bool) -> DeliveryState:
    """El estado en que queda la entrega: `retryable` sigue pendiente sólo si hay un próximo intento."""
    if delivery_class != "retryable":
        return delivery_class
    return "pending" if has_next_attempt else "exhausted"
