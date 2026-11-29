"""Un esquema genérico para emisores que firman sólo el cuerpo (sección 5.7)."""

from collections.abc import Sequence

from omniwebhook.adapters.schemes.body_signature import (
    BodySignatureFormat,
    SignatureEncoding,
    body_signature_verifier,
)
from omniwebhook.application.ports import Verifier


def hmac_body_scheme(
    *,
    secrets: Sequence[str],
    header: str,
    prefix: str = "",
    encoding: SignatureEncoding = "hex",
    name: str = "hmac-body",
    id_header: str | None = None,
) -> Verifier:
    """Verifica a un emisor que firma sólo el cuerpo con HMAC-SHA256.

    No lleva marca de tiempo: contra la repetición está la reserva del evento. Lanza
    `ConfigurationError` si `header` o `name` están vacíos, o si `encoding` no es `"hex"` ni
    `"base64"`.

    También lanza `ConfigurationError` si `secrets` es un texto suelto en vez de una lista.

    - `secrets`: los secretos aceptados. La firma vale si coincide con cualquiera, así se rotan. Con
      la lista vacía o con un secreto que no se puede usar, todo pedido da `unconfigured`.
    - `header`: la cabecera que trae la firma.
    - `prefix`: un texto fijo antes de la firma, como `sha256=`. Por defecto, ninguno.
    - `encoding`: cómo viene codificada la firma: `"hex"` o `"base64"`. Por defecto, `"hex"`.
    - `name`: el nombre del esquema en la clave del evento. Por defecto, `hmac-body`.
    - `id_header`: la cabecera que identifica el evento, si el emisor manda una. Por defecto,
      `None`. Sin ella, o si no llega, la clave del evento es la huella del cuerpo.
    """
    fmt = BodySignatureFormat(name=name, header=header, prefix=prefix, encoding=encoding, id_header=id_header)
    return body_signature_verifier(fmt, secrets=secrets)
