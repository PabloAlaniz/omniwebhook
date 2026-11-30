"""El resultado de verificar un pedido (sección 4)."""

from dataclasses import dataclass
from typing import Literal

Rejection = Literal["unconfigured", "missing", "ambiguous", "malformed", "invalid", "stale"]
"""Por qué se rechazó un pedido. El orden es el de las comprobaciones."""


@dataclass(frozen=True, slots=True)
class Verified:
    """El pedido pasó la verificación (sección 4).

    - `event_key`: la clave que identifica al evento para no procesarlo dos veces. Empieza con el
      nombre del esquema (sección 4.6).
    - `timestamp`: la marca de tiempo firmada, en segundos; `None` si el esquema no lleva una.
    - `outcome`: siempre `"ok"`. Distingue este resultado de `Rejected`.
    """

    event_key: str
    """La clave que identifica al evento para no procesarlo dos veces."""
    timestamp: int | None
    """La marca de tiempo firmada, en segundos; `None` si el esquema no lleva una."""
    outcome: Literal["ok"] = "ok"


@dataclass(frozen=True, slots=True)
class Rejected:
    """El pedido no pasó la verificación (sección 4).

    - `outcome`: la primera comprobación que falló, en el orden de la sección 4.1: `"unconfigured"`,
      `"missing"`, `"ambiguous"`, `"malformed"`, `"invalid"` o `"stale"`.
    """

    outcome: Rejection


Verification = Verified | Rejected
