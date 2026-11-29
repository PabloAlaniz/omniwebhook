"""Usa un transporte sincrónico desde código asincrónico, en un hilo aparte."""

import asyncio

from omniwebhook.application.ports import HttpTransport, TransportFailure, TransportRequest, TransportResponse


class ThreadedTransport:
    """Usa un transporte sincrónico desde código asincrónico.

    Cada POST corre en un hilo aparte (`asyncio.to_thread`), así no bloquea el bucle de eventos. Es
    el transporte por defecto de `create_async_sender`, sobre `HttpClientTransport`.

    - `transport`: el transporte sincrónico que hace el POST.
    """

    def __init__(self, transport: HttpTransport) -> None:
        self._transport = transport

    async def post(self, request: TransportRequest) -> TransportResponse | TransportFailure:
        return await asyncio.to_thread(self._transport.post, request)
