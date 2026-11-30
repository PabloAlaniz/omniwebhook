# Primeros pasos

Diez minutos, de la instalación a un webhook recibido, verificado y descartado cuando se repite. Al
final, el primer webhook emitido.

Hace falta Node 22 o Python 3.11, o más nuevos.

## 1. Instalar

```bash
npm install omniwebhook                   # TypeScript
pip install omniwebhook                   # Python
```

## 2. Un receptor mínimo

El receptor junta dos cosas: el **esquema de firma** del emisor, que dice cómo verificar el pedido,
y un **almacén de reservas**, que recuerda qué eventos ya se procesaron. Acá el emisor es Stripe y
el almacén está en memoria, que alcanza para probar.

```ts
import { createServer } from 'node:http';
import { createReceiver, MemoryIdempotencyStore, stripeScheme } from 'omniwebhook';
import { nodeIncomingRequest, writeNodeResponse } from 'omniwebhook/node';

const receive = createReceiver({
  verifier: stripeScheme({ secrets: [process.env.WEBHOOK_SECRET ?? ''] }),
  store: new MemoryIdempotencyStore(),
});

createServer(async (request, response) => {
  const reception = await receive.execute(await nodeIncomingRequest(request), (event) => {
    const evento = JSON.parse(new TextDecoder().decode(event.request.body));
    console.log(`procesado ${event.eventKey} ${evento.type}`);
  });
  writeNodeResponse(response, reception);
}).listen(3000, '127.0.0.1');
```

```python
import json
import os
from wsgiref.simple_server import make_server

from omniwebhook import (
    MemoryIdempotencyStore,
    VerifiedEvent,
    create_receiver,
    incoming_request_from_environ,
    stripe_scheme,
    wsgi_response,
)

receive = create_receiver(
    verifier=stripe_scheme(secrets=[os.environ.get("WEBHOOK_SECRET", "")]),
    store=MemoryIdempotencyStore(),
)


def procesar(event: VerifiedEvent) -> None:
    evento = json.loads(event.request.body)
    print(f"procesado {event.event_key} {evento['type']}", flush=True)


def application(environ, start_response):
    return wsgi_response(receive.execute(incoming_request_from_environ(environ), procesar), start_response)


make_server("127.0.0.1", 3000, application).serve_forever()
```

Guardalo como `server.mjs` o `server.py` y levantalo con un secreto de prueba:

```bash
export WEBHOOK_SECRET='un-secreto-de-prueba'
node server.mjs          # o: python server.py
```

Tu función recibe el evento sólo si la firma es válida, el aviso es reciente y nadie lo procesó
antes. No hay que comprobar nada adentro.

## 3. Mandarle un evento firmado

Los dos paquetes instalan el comando `omniwebhook` (con npm, `npx omniwebhook`), que firma como lo
haría el emisor. En otra terminal:

```bash
export WEBHOOK_SECRET='un-secreto-de-prueba'
echo '{"id":"evt_1","type":"invoice.paid"}' > evento.json

omniwebhook send --scheme stripe --secret-env WEBHOOK_SECRET --body evento.json \
  --url http://localhost:3000/webhooks
```

El servidor responde 200 y escribe `procesado stripe:evt_1 invoice.paid`. Ahora probá las dos
reglas:

- **Mandalo de nuevo.** Responde 200 otra vez, pero `procesado` no vuelve a aparecer: el evento ya
  estaba procesado y el resultado es `duplicate`.
- **Cambiá el secreto** (`export WEBHOOK_SECRET='otro'`) y mandalo. Responde 401: el resultado es
  `invalid` y tu función no corrió.

La tabla completa de resultados está en [qué responder](recibir/resultados.md).

## 4. Pasarlo a producción

Tres cambios, y el receptor queda listo:

| Qué | Por qué | Dónde |
|---|---|---|
| Un almacén compartido | El de memoria no sirve con más de un proceso ni sobrevive a un reinicio | [Almacenes de reservas](recibir/almacenes.md) |
| El adaptador de tu framework | Para pasarle al paquete el cuerpo sin tocar | [El cuerpo crudo y tu framework](recibir/frameworks.md) |
| El esquema y el secreto de tu emisor | Cada emisor firma distinto | [Datos por emisor](recibir/proveedores.md) |

## 5. Emitir el primero

Emitir es hacer un intento: firmar el mensaje, validar el destino, enviarlo y decir qué pasó.

```ts
import { MemoryDeliveryLedger, randomMessageId } from 'omniwebhook';
import { createNodeSender } from 'omniwebhook/node';
import { standardSigner } from 'omniwebhook/standard';

const send = createNodeSender({
  signer: standardSigner({ secrets: [process.env.WEBHOOK_SIGNING_SECRET ?? ''] }),
  ledger: new MemoryDeliveryLedger(),
});

const attempt = await send.execute({
  endpoint: { id: 'ep_1', url: 'https://cliente.example/webhooks' },
  message: { id: randomMessageId(), payload: new TextEncoder().encode('{"type":"pedido.creado"}') },
  attempt: 1,
});
console.log(attempt.state);
```

```python
from omniwebhook import Delivery, Endpoint, MemoryDeliveryLedger, create_sender, random_message_id
from omniwebhook.standard import standard_signer

send = create_sender(
    signer=standard_signer(secrets=[os.environ.get("WEBHOOK_SIGNING_SECRET", "")]),
    ledger=MemoryDeliveryLedger(),
)

attempt = send.execute(
    Delivery(
        endpoint=Endpoint("ep_1", "https://cliente.example/webhooks"),
        message_id=random_message_id(),
        payload=b'{"type":"pedido.creado"}',
    )
)
print(attempt.state)
```

El secreto de firma tiene la forma de Standard Webhooks: `whsec_` seguido de base64. En
TypeScript hace falta `npm install standardwebhooks`; en Python, `pip install "omniwebhook[standard]"`.

Cambiá la URL por la de un destino real: `cliente.example` no existe y el intento queda `blocked`.
Lo mismo pasa con un destino en `localhost` o en una red privada: el paquete no entrega a direcciones
internas salvo que lo permitas. Para probar en tu máquina, ver
[entregar a una red propia](emitir/seguridad-de-destinos.md).

El estado dice qué sigue: `delivered` terminó, `pending` pide otro intento más tarde. El paquete no
agenda el reintento; eso y cómo no perder eventos están en la [guía para emitir](emitir.md).
