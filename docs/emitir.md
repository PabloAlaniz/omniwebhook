# Guía para emitir

Emitir un webhook es hacer **intentos**. Cada llamada al paquete hace uno:

1. **Firma** el mensaje con el formato [Standard Webhooks](https://www.standardwebhooks.com/).
2. **Valida el destino**: la forma de la URL y las direcciones a las que resuelve.
3. **Envía** el POST a la dirección que validó.
4. **Clasifica** lo que pasó y dice cuándo corresponde el próximo intento.
5. **Registra** el intento.

El paquete no programa el reintento. Devuelve `nextAt` (`next_at` en Python) y vos lo agendás en la
cola o el planificador que ya uses, llamando de nuevo con el número de intento siguiente.

## Un intento

```ts
import { randomMessageId } from 'omniwebhook';
import { createNodeSender } from 'omniwebhook/node';
import { standardSigner } from 'omniwebhook/standard';

const send = createNodeSender({ signer: standardSigner({ secrets: [secreto] }), ledger });

const attempt = await send.execute({
  endpoint: { id: 'ep_42', url: 'https://cliente.example/webhooks' },
  message: { id: randomMessageId(), payload },
  attempt: 1,
});

if (attempt.state === 'pending') await cola.agendar({ ...entrega, attempt: 2 }, attempt.nextAt);
```

```python
from omniwebhook import Delivery, Endpoint, create_sender, random_message_id
from omniwebhook.standard import standard_signer

send = create_sender(signer=standard_signer(secrets=[secreto]), ledger=ledger)

attempt = send.execute(
    Delivery(endpoint=Endpoint("ep_42", "https://cliente.example/webhooks"), message_id=identificador, payload=payload)
)

if attempt.state == "pending":
    cola.agendar(entrega, intento=2, cuando=attempt.next_at)
```

Tres cosas a tener en cuenta:

- **El identificador del mensaje es el mismo en todos los intentos.** Es lo que le permite al
  receptor reconocer un reintento. Guardalo junto con el mensaje; no lo generes en cada intento.
- **El cuerpo va en bytes** y se envía tal cual se firmó. Serializalo una vez y guardá esos bytes.
- **Cada intento se firma de nuevo** con la hora actual, así que un reintento tardío no llega con
  una marca vieja.

## En esta guía

| | |
|---|---|
| [La bandeja de salida](emitir/bandeja-de-salida.md) | Encolar en la misma transacción que el cambio y despachar aparte, sin perder eventos |
| [Suscripciones](emitir/suscripciones.md) | Que cada destino reciba sólo los tipos de evento que pidió |
| [Destinos caídos](emitir/salud-de-destinos.md) | Pausar un destino que falla y volver a encolar lo que quedó |
| [Estados y reintentos](emitir/estados-y-reintentos.md) | En qué estado queda una entrega y cuándo va el próximo intento |
| [La política de URLs de destino](emitir/seguridad-de-destinos.md) | Por qué no se entrega a direcciones internas, qué transporte usar y cómo resolver nombres en Workers |
| [El registro de entregas](emitir/registro-de-entregas.md) | Dónde queda cada intento y cómo consultarlo |
| [La firma](emitir/firma.md) | Rotar el secreto, firmar con clave privada y qué decirle a quien recibe |
| [Cabeceras, tamaño y respuesta](emitir/limites.md) | Los límites de lo que sale y de lo que se lee del destino |
| [Telemetría](telemetria.md) | Métricas y un tramo por intento con OpenTelemetry |
