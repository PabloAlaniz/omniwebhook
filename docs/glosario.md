# Glosario

Los términos que usa esta documentación y cómo se llaman en el código. La API está en inglés en los
dos paquetes; en Python los nombres van con guiones bajos (`eventKey` es `event_key`).

## Al recibir

| Término | En la API | Qué es |
|---|---|---|
| Emisor | — | Quien manda el webhook: Stripe, GitHub, o tu propio servicio visto desde el otro lado |
| Receptor | `createReceiver` | Lo que verifica, reserva y ejecuta tu función |
| Pedido | `IncomingRequest` | El pedido HTTP que llegó: cabeceras, parámetros de la URL y cuerpo |
| Cuerpo crudo | `request.body` | Los bytes del cuerpo tal como llegaron, antes de interpretarlos |
| Esquema de firma | `stripeScheme`, `verifier` | El formato de firma de un emisor: sabe verificar y dice cuál es la clave del evento |
| Tolerancia | `toleranceSeconds` | Cuánto puede alejarse de ahora la marca de tiempo firmada |
| Clave del evento | `eventKey` | El texto que identifica un evento, para no procesarlo dos veces |
| Huella | — | Un resumen del cuerpo, que hace de clave del evento cuando el emisor no manda un identificador |
| Reserva | `claim`, `leaseSeconds` | La marca de que un proceso está procesando un evento; vence sola si el proceso muere |
| Almacén de reservas | `IdempotencyStore` | Dónde se guardan las reservas y lo ya procesado |
| Resultado | `outcome` | Cómo terminó una recepción: `ok`, `duplicate`, `invalid` y los demás |
| Validador | `payload` | La comprobación de la forma del payload, después de la firma |
| Observador | `observer` | Lo que recibe el resultado de cada recepción, para medir |

## Al emitir

| Término | En la API | Qué es |
|---|---|---|
| Destino | `Endpoint` | La URL de un cliente que recibe tus webhooks, con su identificador |
| Mensaje | `message` | Lo que se manda: un identificador que no cambia entre intentos y el payload en bytes |
| Entrega | `Delivery` | Un mensaje para un destino |
| Intento | `attempt` | Un envío de una entrega. Emitir es hacer intentos |
| Estado | `state` | Cómo quedó la entrega después de un intento: `delivered`, `pending` y los demás |
| Firmante | `signer` | Lo que firma el mensaje con Standard Webhooks |
| Transporte | `transport` | Lo que hace el POST: los módulos de red de Node, Fetch, la biblioteca estándar o httpx |
| Política de URLs | `inspectDestination` | Las reglas que impiden entregar a direcciones internas |
| Política de reintentos | `retryPolicy` | Cuántos intentos hay y cuánto se espera entre uno y otro |
| Registro de entregas | `DeliveryLedger` | Dónde queda anotado cada intento |
| Bandeja de salida | `Outbox` | La tabla donde se encola una entrega en la misma transacción que el cambio que la origina |
| Despachar | `createDispatcher` | Tomar lo pendiente de la bandeja y hacer un intento de cada entrega |
| Tanda | — | Lo que toma el despachador en una llamada |
| Suscripción | `subscribes` | Los tipos de evento que un destino pidió recibir |
| Tramo | — | La unidad de una traza de OpenTelemetry (*span*): hay uno por intento |

## En el proyecto

| Término | Qué es |
|---|---|
| Especificación | El documento que fija el comportamiento, igual para todos los paquetes |
| Vector de conformidad | Un caso de prueba de la especificación: un pedido y el resultado que tiene que dar |
| Puerto | Una interfaz del núcleo que se resuelve con un adaptador: el almacén, el transporte, el reloj |
| Adaptador | La implementación de un puerto para una tecnología concreta |
