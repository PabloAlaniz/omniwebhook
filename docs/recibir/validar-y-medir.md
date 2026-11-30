# Validar el payload y medir

## Validar el payload

Una firma válida dice quién mandó el evento, no que tenga la forma que tu código espera. Con
`payload` le pasás un validador, y tu función recibe el payload ya validado en lugar de
interpretar el cuerpo a mano.

En TypeScript sirve tal cual el esquema de cualquier librería que implemente la interfaz común de
esquemas (la propiedad `~standard`), y el tipo del payload sale de ahí:

```ts
const receptorDePedidos = createReceiver({
  verifier: stripeScheme({ secrets: [secreto] }),
  store,
  payload: esquemaDePedido, // un esquema de la librería que uses
});

await receptorDePedidos.execute(pedido, async (event) => {
  await registrarPago(event.payload); // ya validado y con su tipo
});
```

En Python es cualquier función que reciba el cuerpo interpretado y devuelva el valor validado, o
lance si no sirve. El validador de una librería de modelos se pasa directo:

```python
receptor_de_pedidos = create_receiver(
    verifier=stripe_scheme(secrets=[secreto]),
    store=store,
    payload=Pedido.model_validate,
)

def procesar_pedido(event: VerifiedEvent) -> None:
    registrar_pago(event.payload)  # una instancia de Pedido
```

Un cuerpo que no es JSON, o que el validador rechaza, termina en `unprocessable`, con estado 422.
El resultado trae el motivo: `issues` en TypeScript y `error` en Python.

El validador corre después de verificar la firma, así que un cuerpo sin autenticar nunca se
interpreta, y antes de reservar el evento, así que un payload inválido no escribe nada en el
almacén. Si el emisor reintenta, el reintento vuelve a dar `unprocessable`.

## Medir lo que pasa

Con `observer`, cada recepción te informa su resultado, la clave del evento y cuánto tardó. Sirve
para contar rechazos por motivo o para alertar si suben los `failed`, sin tocar tu función:

```ts
const receptor = createReceiver({
  verifier: stripeScheme({ secrets: [secreto] }),
  store,
  observer: {
    onReception: ({ outcome, eventKey, durationMs }) => logger.info({ outcome, eventKey, durationMs }),
  },
});
```

```python
class Metricas:
    def on_reception(self, observation: ReceptionObservation) -> None:
        print(observation.outcome, observation.event_key, observation.duration_ms)

receptor = create_receiver(verifier=stripe_scheme(secrets=[secreto]), store=store, observer=Metricas())
```

El observador no recibe el cuerpo, las cabeceras ni ningún secreto, y no puede cambiar el
resultado: si lanza, el error se descarta. Para la emisión no hace falta: el registro de entregas
ya recibe cada intento.
