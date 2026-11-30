# The one thing you have to take care of: the raw body

> **Translation.** This is a translation of the [Spanish original](../../recibir/frameworks.md). If the two disagree, the Spanish text wins.

The signature is computed over the bytes of the body exactly as they arrived. If the framework
parses the JSON first and you write it out again, the signature no longer matches. Pass the package
the untouched body:

- **Fetch API**: `toIncomingRequest(request)` reads it for you. Call it before `request.json()`.
- **`node:http` and the frameworks built on top of it**: `nodeIncomingRequest(request)`, from
  `omniwebhook/node`.
- **Starlette and FastAPI**: `await to_incoming_request(request)`, from `omniwebhook.starlette`.
- **Django**: `to_incoming_request(request)`, from `omniwebhook.django`.
- **WSGI**, which includes Flask: `incoming_request_from_environ(environ)`.
- **ASGI without a framework**: `incoming_request_from_scope(scope, body)`, with the body already
  read from the receive channel.
- **Another Python framework**: `incoming_request(headers=..., query=..., body=...)`, with the body
  in bytes.

With `node:http`, the adapter reads the stream and `writeNodeResponse` writes the response:

```ts
import { createServer } from 'node:http';
import { nodeIncomingRequest, writeNodeResponse } from 'omniwebhook/node';

createServer(async (request, response) => {
  const reception = await receive.execute(await nodeIncomingRequest(request), procesar);
  writeNodeResponse(response, reception);
});
```

If a middleware has already read the body, pass it in raw. With Express, the webhook route has to
use `express.raw({ type: '*/*' })` instead of `express.json()`, and then `request.body` is the
`Buffer` that arrived:

```ts
const pedidoDeExpress = await nodeIncomingRequest(request, { body: request.body });
```

In Django it is an ordinary view:

```python
from django.http import HttpRequest, HttpResponse
from omniwebhook.django import to_incoming_request, to_response

def webhook(request: HttpRequest) -> HttpResponse:
    return to_response(receive.execute(to_incoming_request(request), procesar))
```

And in any WSGI application, Flask included:

```python
from collections.abc import Iterable
from omniwebhook import incoming_request_from_environ, wsgi_response

def aplicacion(environ: dict[str, Any], start_response: Any) -> Iterable[bytes]:
    pedido = incoming_request_from_environ(environ)
    return wsgi_response(receive.execute(pedido, procesar), start_response)
```

```python
# Flask: the framework has already read the body
pedido = incoming_request_from_environ(request.environ, body=request.get_data())
```

The `node:http` and WSGI adapters read the body themselves and stop once it goes over
`maxBodyBytes` (`max_body_bytes`): the request ends in `too_large` without bringing the rest into
memory.

A repeated header is reported as `ambiguous` only where the environment preserves it: `node:http`,
ASGI and Starlette. The Fetch API, WSGI and Django join repeated headers with commas, so there the
signature simply does not match.
