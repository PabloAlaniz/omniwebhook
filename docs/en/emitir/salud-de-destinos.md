# Endpoints that are down

> **Translation.** This is a translation of the [Spanish original](../../emitir/salud-de-destinos.md). If the two disagree, the Spanish text wins.

An endpoint that has not responded for days keeps consuming attempts. With `health`, the
dispatcher computes the health of each endpoint after an attempt that failed and tells you which
ones are worth disabling:

```ts
import { createDispatcher, PostgresOutbox } from 'omniwebhook';

const despachoConSalud = createDispatcher({
  outbox: new PostgresOutbox(pool),
  endpoints: { resolve: async (id) => db.destinoHabilitado(id) },
  sender: send,
  health: { failures: ledger }, // the same delivery ledger that send uses
});

const resultado = await despachoConSalud.execute();
for (const { endpointId, health } of resultado.disabled) {
  await db.deshabilitar(endpointId, health.reason); // 'failing' or 'gone'
}
```

```python
from omniwebhook.postgres import PostgresOutbox, PsycopgClient

despacho_con_salud = create_dispatcher(
    outbox=PostgresOutbox(PsycopgClient(pool.connection)), endpoints=destinos, sender=send, health=ledger
)
for caido in despacho_con_salud.execute().disabled:
    db.deshabilitar(caido.endpoint_id, caido.health.reason)
```

An endpoint is reported for disabling in two cases: it responded 410, or it failed at least 5
times in a row and has gone 5 days without a single delivery. Both conditions are needed: many
failures in a short while are an outage that recovers. They are changed with
`policy: { windowSeconds, minFailures }` (`health_policy=HealthPolicy(...)`).

That is why a receiver that responds 401 or 404 because of a mistake in its deploy takes days to
come up for disabling, and meanwhile its deliveries are closed as `rejected` without being
retried. How to notice it sooner and resend what was lost is in
[a receiver broken by a deploy](estados-y-reintentos.md#a-receiver-broken-by-a-deploy).

**The package reports, it does not disable.** Storing that state and notifying the endpoint's
owner is up to you. As long as `resolve` keeps returning the endpoint, deliveries to it continue;
when it returns `null` (`None`), its pending deliveries are cancelled.

**To re-enable it**, make `resolve` return `enabledAt` (`enabled_at`) with the moment it was
re-enabled: health counts from there, and what failed before does not take it down again. What
was cancelled or failed while it was down is requeued by time range:

```ts
import { PostgresOutbox } from 'omniwebhook';

const reenviadas = await new PostgresOutbox(pool).requeue({
  endpointId: 'ep_42',
  from: 1_700_000_000, // since when it was down
  to: 1_700_400_000,
  now: Math.floor(Date.now() / 1000),
});
```

```python
from omniwebhook.postgres import PostgresOutbox, PsycopgClient

reenviadas = PostgresOutbox(PsycopgClient(pool.connection)).requeue(
    RequeueRequest(endpoint_id="ep_42", since=1_700_000_000, until=1_700_400_000, now=ahora)
)
```

They go out again from attempt 1 and with the same message identifier. What was already delivered
is not resent. If you do not use the outbox, `endpointHealth` and `summarizeFailures`
(`endpoint_health`, `summarize_failures`) are standalone functions, and the delivery ledgers have
`failuresOf` (`failures_of`).
