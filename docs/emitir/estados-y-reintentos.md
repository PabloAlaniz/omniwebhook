# Estados y reintentos

## En qué estado queda la entrega

| Estado | Cuándo | Qué hacer |
|---|---|---|
| `delivered` | El destino respondió 2xx | Nada más |
| `pending` | Falló pero se puede reintentar | Agendar el próximo intento para `nextAt` |
| `exhausted` | Falló y no quedan intentos | Avisar; se puede reenviar a mano |
| `rejected` | El destino respondió algo que no se reintenta, incluidas las redirecciones | Revisar el destino |
| `gone` | El destino respondió 410 | Deshabilitar el destino |
| `blocked` | La política de URLs rechazó el destino | Revisar la URL; `problem` dice por qué |

Se reintenta ante 408, 409, 425, 429, cualquier 5xx, un error de red y un tiempo de espera agotado.
Cuando no hubo respuesta, el intento dice por qué en `failure`: `timeout` o `network`.

Reenviar a mano una entrega es llamar de nuevo desde el intento 1 con el mismo identificador de
mensaje.

## La política de reintentos

Es un dato: la lista de esperas, en segundos, entre un intento y el siguiente. Por defecto hay diez
intentos repartidos en algo más de tres días.

```ts
createNodeSender({ signer, ledger, retryPolicy: { schedule: [10, 60, 600, 3600], maxDelaySeconds: 3600 } });
```

```python
create_sender(signer=signer, ledger=ledger, retry_policy=RetryPolicy(schedule=[10, 60, 600, 3600]))
```

- Si el destino responde con `retry-after`, se espera lo que pide cuando es más que lo que tocaba,
  sin pasar del tope.
- A cada espera se le suma una variación al azar de hasta el 10 %, para que los reintentos de
  muchos mensajes no caigan todos juntos.

## Un receptor roto por un despliegue

Un 401, un 403 o un 404 no se reintentan: la entrega queda `rejected` al primer intento. Es lo
correcto cuando el receptor de verdad no quiere el evento, pero si responde así por un error en
su despliegue (un secreto que no cargó, una ruta que cambió) los eventos de ese rato quedan
cerrados sin entregar. El paquete no los vuelve a mandar solo: hay que notarlo y reenviarlos.

**Cómo notarlo.** En la operación normal casi no hay `rejected`, así que conviene avisar ante el
primero:

- Con [telemetría](../telemetria.md), el contador `omniwebhook.delivery.attempts` con
  `omniwebhook.delivery.class` igual a `rejected`, separado por `http.response.status_code`. La
  métrica no dice el destino; el registro sí.
- En el [registro de entregas](registro-de-entregas.md), los intentos con `delivery_class` igual
  a `rejected`. Sobre la tabla de PostgreSQL o de SQLite:

```sql
SELECT endpoint_id, status, count(*) AS intentos, min(at) AS desde, max(at) AS hasta
FROM omniwebhook_attempts
WHERE delivery_class = 'rejected' AND at >= 1700000000
GROUP BY endpoint_id, status;
```

La [salud del destino](salud-de-destinos.md) también los cuenta como fallos, pero el despacho
sólo informa un destino para deshabilitar después de varios fallos durante días: para un
despliegue roto llega tarde.

**Cómo reenviar.** Primero, que el receptor esté arreglado: un evento que se reenvía antes vuelve
a quedar `rejected`. Después, con la bandeja, `requeue` vuelve a poner como pendientes las
entregas de ese destino que se cerraron sin entregar, con el intento 1 y el mismo `id` de
mensaje. Si alguna sí había llegado, quien recibe la reconoce como repetida y no la procesa dos
veces.

```ts
import { PostgresOutbox } from 'omniwebhook';

const reenviadas = await new PostgresOutbox(pool).requeue({
  endpointId: 'ep_42',
  from: 1_700_000_000, // un poco antes del despliegue roto
  to: 1_700_003_600, // cuando quedó arreglado
  now: Math.floor(Date.now() / 1000),
});
```

```python
from omniwebhook import RequeueRequest
from omniwebhook.postgres import PostgresOutbox, PsycopgClient

reenviadas = PostgresOutbox(PsycopgClient(pool.connection)).requeue(
    RequeueRequest(endpoint_id="ep_42", since=1_700_000_000, until=1_700_003_600, now=ahora)
)
```

El rango no se compara con la hora del intento sino con el momento desde el que cada entrega
estaba disponible: para una que falló al primer intento, cuando se encoló. Si la bandeja venía
atrasada, conviene empezar el rango un poco antes. Ensancharlo no reenvía nada entregado, pero sí
todo lo de ese destino que se cerró sin entregar en ese rango, también lo `cancelled`, `gone`,
`exhausted` o `blocked`.

Sin la bandeja, reenviar es lo que dice la primera sección: volver a llamar desde el intento 1 con
el mismo identificador de mensaje y el mismo payload, que tenés que haber guardado vos.
