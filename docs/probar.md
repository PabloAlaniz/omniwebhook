# Probar tu integración

`omniwebhook/testing` (`omniwebhook.testing`) arma el pedido que mandaría cada emisor, firmado con
el secreto que le pases, para que tus tests recorran el camino real en lugar de saltear la
verificación:

```ts
import { stripeScheme } from 'omniwebhook';
import { signedRequest, tampered, toFetchRequest } from 'omniwebhook/testing';

const firmado = await signedRequest('stripe', { secret: secreto, body: '{"id":"evt_1"}' });

await stripeScheme({ secrets: [secreto] }).verify(firmado); // ok
await stripeScheme({ secrets: [secreto] }).verify(tampered(firmado)); // invalid

const viejo = await signedRequest('stripe', { secret: secreto, body: '{}', timestamp: 1 }); // stale
const paraLaRuta = toFetchRequest(firmado); // un Request, para llamar a tu ruta
```

```python
from omniwebhook.testing import signed_request, tampered

firmado = signed_request("stripe", secret=secreto, body='{"id":"evt_1"}')

stripe_scheme(secrets=[secreto]).verify(firmado)  # ok
stripe_scheme(secrets=[secreto]).verify(tampered(firmado))  # invalid
```

Los esquemas de clave pública reciben la clave privada en `secret`: `whsk_…` y `endpointId`
(`endpoint_id`) en `standard-v2a`, y la semilla en hexadecimal en `discord`.

Para probar que un evento repetido no se procesa dos veces, mandá el mismo pedido firmado dos
veces. Sirve para los esquemas de firma incluidos; con `hmac-body` recibe la misma configuración
que el esquema. Los de token (`shared-token`, `google-channel` y `google-pubsub`) no están: el
pedido se arma a mano, con el token en la cabecera o en el parámetro que configuraste.
