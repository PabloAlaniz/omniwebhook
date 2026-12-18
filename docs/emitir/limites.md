# Cabeceras, tamaño y respuesta

## Cabeceras propias

Podés agregar cabeceras a cada envío con `headers`. No pueden reemplazar las de la firma, la del
tipo de contenido, que se cambia con `contentType` (`content_type`), ni `user-agent`, que se
cambia con `userAgent` (`user_agent`).

Por defecto, cada envío se identifica con `user-agent: omniwebhook/<versión> (<lenguaje>)`. Quien
recibe lo puede usar para reconocer el tráfico en sus logs; para comprobar el origen está la firma.

Si ya emitías webhooks con otro `user-agent` y algún receptor deja pasar sólo ese valor exacto,
conservalo al migrar:

```ts
const send = createNodeSender({ signer, ledger, userAgent: 'MiTienda-Webhooks/2.1' });
```

```python
send = create_sender(signer=signer, ledger=ledger, user_agent="MiTienda-Webhooks/2.1")
```

Tiene que ser un texto no vacío de caracteres ASCII visibles y espacios, sin espacios en los
bordes: un salto de línea o un carácter de control es un error de configuración al armar el
emisor.

## Tamaño del payload

Un payload de más de 256 KiB no se envía: `execute` lanza un error de configuración, como con un
`id` inválido. Se cambia con `maxPayloadBytes` (`max_payload_bytes`), pero conviene no hacerlo: un
webhook chico que dice qué pasó y dónde consultar el detalle le deja a quien recibe decidir qué
traer, y no depende del límite de tamaño de su servidor.

## La respuesta del destino

De la respuesta sólo se usan el estado y la cabecera `retry-after`. El cuerpo no se lee: un
destino no puede hacerte gastar memoria respondiendo con uno enorme.
