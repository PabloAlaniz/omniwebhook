"""Errores de configuración."""


class ConfigurationError(Exception):
    """Lo lanza un constructor cuando recibe una opción inválida.

    También lo lanza `SendWebhook.execute` cuando el mensaje no se puede enviar por un error de
    quien integra.

    Nunca lo provoca un pedido entrante; eso siempre termina en un resultado tipado.
    """


def positive_integer(name: str, value: object) -> int:
    """Devuelve `value` si es un entero mayor que cero; si no, lanza `ConfigurationError`."""
    if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
        msg = f"{name} tiene que ser un entero mayor que cero"
        raise ConfigurationError(msg)
    return value
