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
