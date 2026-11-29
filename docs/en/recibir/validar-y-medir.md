# Validating the payload and measuring

> **Translation.** This is a translation of the [Spanish original](../../recibir/validar-y-medir.md). If the two disagree, the Spanish text wins.

## Validating the payload

A valid signature says who sent the event, not that it has the shape your code expects. With
`payload` you pass it a validator, and your function receives the already validated payload instead
of parsing the body by hand.

In TypeScript the schema of any library that implements the common schema interface (the
`~standard` property) works as is, and the payload type comes from there:

```ts
const receptorDePedidos = createReceiver({
  verifier: stripeScheme({ secrets: [secreto] }),
  store,
  payload: esquemaDePedido, // a schema from the library you use
});

await receptorDePedidos.execute(pedido, async (event) => {
  await registrarPago(event.payload); // already validated and typed
});
```

In Python it is any function that takes the parsed body and returns the validated value, or raises
if it is no good. The validator of a model library is passed directly:

```python
receptor_de_pedidos = create_receiver(
    verifier=stripe_scheme(secrets=[secreto]),
    store=store,
    payload=Pedido.model_validate,
)

def procesar_pedido(event: VerifiedEvent) -> None:
    registrar_pago(event.payload)  # an instance of Pedido
```

A body that is not JSON, or that the validator rejects, ends in `unprocessable`, with status 422.
The result carries the reason: `issues` in TypeScript and `error` in Python.

The validator runs after the signature is verified, so an unauthenticated body is never parsed, and
before the event is reserved, so an invalid payload writes nothing to the store. If the sender
retries, the retry gives `unprocessable` again.

## Measuring what happens

With `observer`, each reception reports its outcome, the event key and how long it took. It is
useful for counting rejections by reason or for alerting if the `failed` ones go up, without
touching your function:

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

The observer does not receive the body, the headers or any secret, and it cannot change the
outcome: if it throws, the error is discarded. For sending it is not needed: the delivery ledger
already receives every attempt.
