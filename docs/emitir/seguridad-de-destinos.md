# La política de URLs de destino

Una URL de destino la escribe un tercero. Sin cuidado, alguien puede registrar una que apunte al
servicio de metadatos de tu nube o a un servicio interno. Antes de cada intento el paquete
comprueba:

- que la URL sea `https` (o `http`, sólo si lo permitís expresamente);
- que no traiga usuario ni contraseña;
- que tenga una forma estricta: sin barras invertidas, sin espacios ni caracteres de control, sin
  formas abreviadas de una dirección IP;
- que **ninguna** de las direcciones a las que resuelve el nombre esté en un rango privado, local o
  reservado.

Después se conecta a la dirección que validó y no vuelve a resolver el nombre. Las redirecciones no
se siguen.

Conviene revisar el destino también cuando el cliente lo registra, para avisarle en el momento.
`checkDestination` (`check_destination` en Python) aplica la política completa con la misma
configuración que cada intento: el mismo resolver, el permiso para `http` y las redes permitidas.
Una dirección IP literal no se resuelve.

```ts
const veredicto = await send.checkDestination(url);
if (veredicto !== 'allowed') throw new Error(`URL no válida: ${veredicto}`);
```

```python
veredicto = send.check_destination(url)  # con create_async_sender: await send.check_destination(url)
if veredicto != "allowed":
    raise ValueError(f"URL no válida: {veredicto}")
```

Devuelve `allowed` o el motivo del rechazo, uno de los de la sección 8.1 de la
[especificación](../../spec/SPEC.md): `invalid_url`, `scheme`, `credentials`, `unresolved` o
`blocked_address`. Si el resolver falla, no hay veredicto: la llamada
lanza el error del resolver, y lo razonable es pedirle al cliente que pruebe de nuevo.

Que una URL pase al registrarla no la deja aprobada para siempre: el DNS del nombre lo controla su
dueño y puede cambiar después, por ejemplo para apuntar a una dirección interna. Por eso cada
intento vuelve a resolver, vuelve a revisar las direcciones y se conecta a la que validó.

Para revisar sólo la URL, sin resolver nada, está `inspectDestination`:

```ts
import { inspectDestination } from 'omniwebhook';

const revisada = inspectDestination(url);
if (typeof revisada === 'string') throw new Error(`URL no válida: ${revisada}`);
```

```python
from omniwebhook import inspect_destination

revisada = inspect_destination(url)
if isinstance(revisada, str):
    raise ValueError(f"URL no válida: {revisada}")
```

Esa revisión mira sólo la URL: la forma, el esquema y las credenciales.

Un nombre con caracteres fuera de ASCII tiene que venir en su forma ASCII (`xn--…`).

## Entregar a una red propia

Si el emisor corre en tu infraestructura y tiene que entregar a servicios de la misma red (otro
contenedor, una máquina de la red local, una VPN), podés permitir esas redes de forma explícita.
Una dirección de una red permitida se acepta aunque esté en un rango bloqueado:

```ts
const send = createNodeSender({
  signer,
  ledger,
  allowedNetworks: ['192.168.0.0/16', 'fd00::/8'],
});
```

```python
send = create_sender(signer=signer, ledger=ledger, allowed_networks=["192.168.0.0/16", "fd00::/8"])
```

- Cada red se escribe `dirección/prefijo`, con los bits fuera del prefijo en cero: `10.0.0.0/8`
  sí, `10.0.0.1/8` no. Una red mal escrita es un error de configuración al armar el emisor.
- Los servicios de metadatos de las nubes (`169.254.0.0/16`, `100.100.100.200`,
  `fd00:ec2::254`) no se permiten nunca, aunque una red de la lista los incluya.
- El resto de la política no cambia: forma estricta, sin credenciales, `https` salvo permiso
  expreso y conexión a la dirección validada.

Permití sólo lo que necesitás. Si los destinos los registran terceros, cualquier red de la lista
queda a su alcance.

## Qué transporte usar

| Transporte | Se conecta a la dirección validada |
|---|---|
| `createNodeSender` (`omniwebhook/node`) | Sí |
| `createSender` con la API Fetch | **No**: la API Fetch no deja elegir la dirección |
| `create_sender` y `create_async_sender` (Python) | Sí |
| `AsyncHttpxTransport` (`omniwebhook.httpx`) | Sí |

Con la API Fetch, entre la validación y la conexión el nombre podría resolver a otra dirección. Usá
ese transporte sólo donde no haya otro, y sabiendo que la protección es parcial.

## Sin DNS del sistema: Workers y funciones edge

`createSender` necesita un resolver para validar las direcciones. Donde no hay DNS del sistema
(Cloudflare Workers, Deno Deploy, funciones edge), `dohResolver` resuelve con DNS sobre HTTPS:

```ts
import { createSender, dohResolver } from 'omniwebhook';
import { standardSigner } from 'omniwebhook/standard';

const send = createSender({
  signer: standardSigner({ secrets: [secreto] }),
  ledger,
  resolver: dohResolver(),
});
```

Por defecto pregunta al servicio de Cloudflare; `endpoint` elige otro que hable el formato JSON,
como `https://dns.google/resolve`. Los nombres de los destinos viajan a ese servicio. Un nombre que
no existe deja el intento `blocked` con `unresolved`; si el servicio no responde, el intento cuenta
como un error de red y se reintenta.

La conexión sigue sin poder fijarse a la dirección validada, porque el transporte es la API Fetch.
En Cloudflare Workers conviene sumar la opción `global_fetch_strictly_public` en `wrangler.toml`,
que impide que `fetch` llegue a direcciones internas.

El tiempo de espera (`timeoutSeconds`, `timeout_seconds`; 20 segundos por defecto) es el plazo del
intento completo en todos los transportes: un servidor que responde de a un byte no lo estira.
Acepta decimales: con `2.5`, el intento se corta a los dos segundos y medio.
