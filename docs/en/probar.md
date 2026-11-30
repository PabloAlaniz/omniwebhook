# Testing your integration

> **Translation.** This is a translation of the [Spanish original](../probar.md). If the two disagree, the Spanish text wins.

`omniwebhook/testing` (`omniwebhook.testing`) builds the request each sender would send, signed
with the secret you pass it, so that your tests go through the real path instead of skipping
verification:

```ts
import { stripeScheme } from 'omniwebhook';
import { signedRequest, tampered, toFetchRequest } from 'omniwebhook/testing';

const firmado = await signedRequest('stripe', { secret: secreto, body: '{"id":"evt_1"}' });

await stripeScheme({ secrets: [secreto] }).verify(firmado); // ok
await stripeScheme({ secrets: [secreto] }).verify(tampered(firmado)); // invalid

const viejo = await signedRequest('stripe', { secret: secreto, body: '{}', timestamp: 1 }); // stale
const paraLaRuta = toFetchRequest(firmado); // a Request, for calling your route
```

```python
from omniwebhook.testing import signed_request, tampered

firmado = signed_request("stripe", secret=secreto, body='{"id":"evt_1"}')

stripe_scheme(secrets=[secreto]).verify(firmado)  # ok
stripe_scheme(secrets=[secreto]).verify(tampered(firmado))  # invalid
```

The public key schemes take the private key in `secret`: `whsk_…` and `endpointId` (`endpoint_id`)
in `standard-v2a`, and the seed in hexadecimal in `discord`.

To test that a repeated event is not processed twice, send the same signed request twice. It works
for the included signature schemes; with `hmac-body` it takes the same configuration as the scheme.
The token ones (`shared-token`, `google-channel` and `google-pubsub`) are not covered: build the
request by hand, with the token in the header or the parameter you configured.
