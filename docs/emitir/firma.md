# La firma: rotar, clave privada y qué decirle a quien recibe

## Rotar el secreto de firma

Con más de un secreto, cada mensaje sale con una firma por secreto. El receptor acepta cualquiera,
así que podés pasar del secreto viejo al nuevo sin coordinar el momento exacto:

```ts
standardSigner({ secrets: [nuevo, anterior] });
```

## Un secreto por destino

Si cada cliente tiene su propio secreto, el directorio de destinos de la
[bandeja de salida](bandeja-de-salida.md) puede devolver, junto con la URL, el firmante de ese
destino. Sus mensajes se firman con él; los destinos que no traen uno, con el del emisor:

```ts
import { createDispatcher, PostgresOutbox } from 'omniwebhook';
import { standardSigner } from 'omniwebhook/standard';

const despacho = createDispatcher({
  outbox: new PostgresOutbox(pool),
  endpoints: {
    resolve: async (id) => {
      const destino = await db.destinoHabilitado(id); // { url, secretos } o null
      if (destino === null) return null;
      // El secreto actual primero; el anterior, mientras dure la rotación.
      return { url: destino.url, signer: standardSigner({ secrets: destino.secretos }) };
    },
  },
  sender: send, // firma los destinos que no traen firmante
});
```

```python
from omniwebhook import ResolvedEndpoint
from omniwebhook.standard import standard_signer


class Destinos:
    def resolve(self, endpoint_id: str) -> ResolvedEndpoint | None:
        destino = db.destino_habilitado(endpoint_id)  # o None
        if destino is None:
            return None
        # El secreto actual primero; el anterior, mientras dure la rotación.
        return ResolvedEndpoint(destino.url, signer=standard_signer(secrets=destino.secretos))
```

El directorio se consulta en cada entrega, así que rotar el secreto de un cliente es cambiar lo
que guardás: con el nuevo y el anterior, cada mensaje sale con las dos firmas, en ese orden. Lo
que va es un firmante y no secretos sueltos, así que un destino también puede firmar con clave
privada o con las dos variantes a la vez. Sin bandeja, el firmante va en el destino de la entrega:
`endpoint: { id, url, signer }` (`Endpoint(id, url, signer=...)`).

Si el firmante de un destino no puede firmar (por ejemplo, sin secretos), es el mismo error de
configuración que con el del emisor: el intento no se hace, y la entrada queda en el resultado
de la tanda, en `failures`, sin cerrarse.

## Firmar con clave privada

Con un secreto compartido, quien recibe podría firmar igual que vos. Con la variante asimétrica
del formato, firmás con una clave privada y quien recibe verifica con la pública: si se le
filtra, nadie puede hacerse pasar por vos.

```ts
import { generateStandardKeyPair, standardKeySigner } from 'omniwebhook/standard';

const par = await generateStandardKeyPair(); // { secretKey: 'whsk_…', publicKey: 'whpk_…' }
const firmante = standardKeySigner({ secretKeys: [par.secretKey] });
```

```python
from omniwebhook.standard import generate_standard_key_pair, standard_key_signer

par = generate_standard_key_pair()
firmante = standard_key_signer(secret_keys=[par.secret_key])
```

Se usa como cualquier firmante, en `signer`. En Python necesita `omniwebhook[ed25519]`. La clave
privada va a tu gestor de secretos; a quien recibe le das la pública y el identificador de su
destino, que es parte de lo que se firma. Por eso ese identificador no puede llevar puntos, y
cambiarlo invalida las verificaciones de quien recibe.

Para rotar, pasá la clave nueva y la anterior: sale una firma por cada una. Para migrar desde el
secreto compartido sin coordinar el momento con cada receptor, mandá las dos firmas juntas:

```ts
import { combinedSigner, standardKeySigner, standardSigner } from 'omniwebhook/standard';

const lasDos = combinedSigner([
  standardSigner({ secrets: [secreto] }),
  standardKeySigner({ secretKeys: [nuevo] }),
]);
```

`combined_signer` en Python. Cada receptor mira sólo la firma de su variante.

## Qué le decís a quien recibe

Quien recibe puede verificar tus webhooks con cualquier implementación de Standard Webhooks, o con
este mismo paquete:

```ts
standardScheme({ secrets: [secretoCompartido] });
```
