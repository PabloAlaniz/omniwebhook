"""Un mensaje a emitir y el resultado de firmarlo (sección 7)."""

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Final, Literal

DEFAULT_MAX_PAYLOAD_BYTES: Final = 262_144
"""El tamaño máximo del payload de un mensaje, en bytes, si no se indica otro (sección 7)."""


@dataclass(frozen=True, slots=True)
class OutgoingMessage:
    """Un mensaje a emitir, tal como lo recibe quien firma (sección 7).

    - `id`: identifica al mensaje, no al intento: es el mismo en todos los reintentos. No puede
      estar vacío ni contener un punto.
    - `timestamp`: la hora del intento, en segundos.
    - `payload`: el cuerpo, byte a byte como se va a enviar.
    - `endpoint_id`: el identificador del destino. Lo necesita la firma asimétrica (sección 7.1).
      Por defecto, `None`.
    """

    id: str
    """Identifica al mensaje, no al intento: es el mismo en todos los reintentos."""
    timestamp: int
    """La hora del intento, en segundos."""
    payload: bytes
    """El cuerpo, byte a byte como se va a enviar."""
    endpoint_id: str | None = None
    """El identificador del destino. Lo necesita la firma asimétrica (sección 7.1)."""


MessageProblem = Literal["invalid_id", "invalid_timestamp"]
SigningProblem = MessageProblem | Literal["invalid_endpoint", "unconfigured"]


@dataclass(frozen=True, slots=True)
class Signed:
    """El mensaje se firmó.

    - `headers`: las cabeceras de la firma, para enviar junto con el cuerpo. En el formato estándar:
      `webhook-id`, `webhook-timestamp` y `webhook-signature`.
    - `outcome`: siempre `"signed"`. Distingue este resultado de `NotSigned`.
    """

    headers: Mapping[str, str]
    outcome: Literal["signed"] = "signed"


@dataclass(frozen=True, slots=True)
class NotSigned:
    """El mensaje no se pudo firmar.

    - `outcome`: el motivo. `"invalid_id"` e `"invalid_timestamp"` son del mensaje;
      `"invalid_endpoint"`, del identificador del destino que exige la firma asimétrica;
      `"unconfigured"`, de quien firma: no tiene secretos o alguno no se puede usar.
    """

    outcome: SigningProblem


Signing = Signed | NotSigned


def message_problem(message: OutgoingMessage) -> MessageProblem | None:
    """Lo que impide firmar un mensaje, mirando sólo el mensaje."""
    if message.id == "" or "." in message.id:
        return "invalid_id"
    timestamp: object = message.timestamp
    if isinstance(timestamp, bool) or not isinstance(timestamp, int) or timestamp < 0:
        return "invalid_timestamp"
    return None
