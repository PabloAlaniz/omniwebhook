# Glossary

> **Translation.** This is a translation of the [Spanish original](../glosario.md). If the two disagree, the Spanish text wins.

The terms this documentation uses and what they are called in the code. The API is in English in
both packages; in Python the names use underscores (`eventKey` is `event_key`). The Spanish word
is the one used in the originals, in the comments and in the specification.

## When receiving

| Term | In the API | What it is |
|---|---|---|
| Sender (*emisor*) | — | Whoever sends the webhook: Stripe, GitHub, or your own service seen from the other side |
| Receiver (*receptor*) | `createReceiver` | What verifies, reserves and runs your function |
| Request (*pedido*) | `IncomingRequest` | The HTTP request that arrived: headers, URL parameters and body |
| Raw body (*cuerpo crudo*) | `request.body` | The bytes of the body exactly as they arrived, before parsing them |
| Signature scheme (*esquema de firma*) | `stripeScheme`, `verifier` | A sender's signature format: it knows how to verify and says what the event key is |
| Tolerance (*tolerancia*) | `toleranceSeconds` | How far from now the signed timestamp may be |
| Event key (*clave del evento*) | `eventKey` | The text that identifies an event, so that it is not processed twice |
| Fingerprint (*huella*) | — | A digest of the body, which serves as the event key when the sender sends no identifier |
| Reservation (*reserva*) | `claim`, `leaseSeconds` | The mark that a process is handling an event; it expires on its own if the process dies |
| Idempotency store (*almacén de reservas*) | `IdempotencyStore` | Where reservations and what was already processed are kept |
| Result (*resultado*) | `outcome` | How a reception ended: `ok`, `duplicate`, `invalid` and the rest |
| Validator (*validador*) | `payload` | The check on the shape of the payload, after the signature |
| Observer (*observador*) | `observer` | What receives the result of each reception, for measuring |

## When sending

| Term | In the API | What it is |
|---|---|---|
| Endpoint (*destino*) | `Endpoint` | The URL of a customer who receives your webhooks, with its identifier |
| Message (*mensaje*) | `message` | What is sent: an identifier that does not change between attempts and the payload in bytes |
| Delivery (*entrega*) | `Delivery` | One message for one endpoint |
| Attempt (*intento*) | `attempt` | One send of a delivery. Sending is making attempts |
| State (*estado*) | `state` | How the delivery stands after an attempt: `delivered`, `pending` and the rest |
| Signer (*firmante*) | `signer` | What signs the message with Standard Webhooks |
| Transport (*transporte*) | `transport` | What makes the POST: Node's networking modules, Fetch, the standard library or httpx |
| URL policy (*política de URLs*) | `inspectDestination` | The rules that prevent delivering to internal addresses |
| Retry policy (*política de reintentos*) | `retryPolicy` | How many attempts there are and how long to wait between them |
| Delivery ledger (*registro de entregas*) | `DeliveryLedger` | Where each attempt is recorded |
| Outbox (*bandeja de salida*) | `Outbox` | The table where a delivery is enqueued in the same transaction as the change that causes it |
| Dispatching (*despachar*) | `createDispatcher` | Taking what is pending in the outbox and making one attempt for each delivery |
| Batch (*tanda*) | — | What the dispatcher takes in one call |
| Subscription (*suscripción*) | `subscribes` | The event types an endpoint asked to receive |
| Span (*tramo*) | — | The unit of an OpenTelemetry trace: there is one per attempt |

## In the project

| Term | What it is |
|---|---|
| Specification | The document that fixes the behaviour, the same for every package |
| Conformance vector | A test case of the specification: a request and the result it has to give |
| Port | An interface of the core that is filled in by an adapter: the store, the transport, the clock |
| Adapter | The implementation of a port for a specific technology |
