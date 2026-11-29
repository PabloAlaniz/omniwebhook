# Datos por emisor

Qué cabeceras manda cada emisor, qué secreto espera el esquema y qué conviene saber antes de
conectarlo. La tabla de funciones está en [esquemas de firma](esquemas.md); el detalle normativo,
en la sección 5 de la [especificación](../../spec/SPEC.md).

Si una de las cabeceras exigidas no llega, el resultado es `missing`. Pasa cuando un proxy las
quita o cuando el esquema configurado no es el del emisor.

## Con firma sobre el cuerpo

| Emisor | Cabeceras exigidas | El secreto | La firma |
|---|---|---|---|
| Standard Webhooks | `webhook-id`, `webhook-timestamp`, `webhook-signature` | Base64, con el prefijo `whsec_` opcional | HMAC-SHA256 en base64 |
| Stripe | `stripe-signature` | El secreto de firma del endpoint, completo, tal como lo da Stripe | HMAC-SHA256 en hexadecimal |
| GitHub | `x-hub-signature-256` | El secreto que escribiste al crear el webhook | `sha256=` y el HMAC en hexadecimal |
| Slack | `x-slack-signature`, `x-slack-request-timestamp` | El *signing secret* de la app | HMAC-SHA256 en hexadecimal |
| Shopify | `x-shopify-hmac-sha256` | El *client secret* de la app | HMAC-SHA256 en base64 |
| TikTok | `tiktok-signature` | El *client secret* de la app | HMAC-SHA256 en hexadecimal |
| Creem | `creem-signature` | El secreto del webhook | HMAC-SHA256 en hexadecimal |

En todos menos Standard Webhooks, el secreto se usa como texto: pasalo completo, sin decodificar
ni quitarle prefijos.

GitHub, Shopify y Creem no firman una marca de tiempo. Un pedido viejo capturado tiene una firma
válida; lo que impide procesarlo otra vez es la reserva del evento, así que el almacén tiene que
guardar las reservas por más tiempo del que el emisor reintenta (`retentionSeconds`, siete días
por defecto).

## Con firma que no cubre el cuerpo

| Emisor | Cabeceras exigidas | El secreto | Qué cubre la firma |
|---|---|---|---|
| Mercado Pago | `x-signature` | La clave secreta de la aplicación | El `data.id` de la URL, `x-request-id` y la marca de tiempo |

Tratá el aviso como una señal de que algo cambió y pedile el recurso a la API antes de actuar. Más
en [Mercado Pago: la firma no cubre el cuerpo](esquemas.md).

## Con clave pública

| Emisor | Cabeceras exigidas | La clave | La firma |
|---|---|---|---|
| Standard Webhooks, `v2a` | `webhook-id`, `webhook-timestamp`, `webhook-signature` | La clave pública del emisor: `whpk_` y base64 | Ed25519 en base64 |
| Discord | `x-signature-ed25519`, `x-signature-timestamp` | La clave pública de la aplicación: 64 dígitos hexadecimales | Ed25519 en hexadecimal |

No hay secreto que cuidar: la clave pública sólo sirve para verificar. En Python los dos necesitan
el extra `omniwebhook[ed25519]`.

## Con token, sin firma

| Emisor | Dónde llega el token | El secreto |
|---|---|---|
| Canales de Google (Calendar, Drive) | La cabecera `x-goog-channel-token` | El token con el que creaste el canal |
| Google Cloud Pub/Sub (Gmail) | El parámetro `token` de la URL de entrega | El token que pusiste en esa URL |
| Otro emisor | La cabecera o el parámetro que configures | El valor que acordaste con el emisor |

El token demuestra que quien llama conoce el secreto y nada más: no cubre el cuerpo ni las demás
cabeceras. Más en [token compartido: nada está firmado](esquemas.md).

## Un emisor que no está

Si firma el cuerpo con HMAC-SHA256 y manda la firma en una cabecera, alcanza con
`hmacBodyScheme` (`hmac_body_scheme`), sin escribir código. Si firma de otra manera, la guía para
[agregar un esquema](../mantenimiento/agregar-un-esquema.md) lleva de la especificación al
adaptador.
