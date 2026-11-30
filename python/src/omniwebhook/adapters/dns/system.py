"""Resuelve nombres con el sistema operativo. Un nombre que no existe da una lista vacía."""

import asyncio
import socket
from collections.abc import Awaitable, Callable, Sequence
from typing import Any, Final

AddressInfo = Sequence[tuple[Any, Any, Any, str, tuple[Any, ...]]]
"""Lo que devuelve `socket.getaddrinfo`."""

_NOT_FOUND: Final = frozenset(
    code for code in (socket.EAI_NONAME, getattr(socket, "EAI_NODATA", None)) if code is not None
)


def _addresses(found: AddressInfo) -> list[str]:
    return list(dict.fromkeys(str(entry[4][0]) for entry in found))


def _system_lookup(host: str) -> AddressInfo:
    return socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)


async def _async_system_lookup(host: str) -> AddressInfo:
    return await asyncio.get_running_loop().getaddrinfo(host, None, type=socket.SOCK_STREAM)


class SystemDnsResolver:
    """Resuelve nombres con el sistema operativo (`socket.getaddrinfo`).

    Devuelve las direcciones sin repetir, en el orden en que las da el sistema; una lista vacía si
    el nombre no existe. Cualquier otra falla de la resolución se lanza, y el intento cuenta como un
    error de red.

    - `lookup`: la función que consulta al sistema. Por defecto, `socket.getaddrinfo`; sirve para
      reemplazarla en tests.
    """

    def __init__(self, *, lookup: Callable[[str], AddressInfo] = _system_lookup) -> None:
        self._lookup = lookup

    def resolve(self, host: str) -> list[str]:
        try:
            return _addresses(self._lookup(host))
        except socket.gaierror as error:
            if error.errno in _NOT_FOUND:
                return []
            raise


class AsyncSystemDnsResolver:
    """La variante asincrónica de `SystemDnsResolver`.

    Resuelve con `getaddrinfo` del bucle de eventos, sin bloquearlo.

    - `lookup`: la función asincrónica que consulta al sistema. Por defecto, `getaddrinfo` del bucle
      de eventos; sirve para reemplazarla en tests.
    """

    def __init__(self, *, lookup: Callable[[str], Awaitable[AddressInfo]] = _async_system_lookup) -> None:
        self._lookup = lookup

    async def resolve(self, host: str) -> list[str]:
        try:
            return _addresses(await self._lookup(host))
        except socket.gaierror as error:
            if error.errno in _NOT_FOUND:
                return []
            raise
