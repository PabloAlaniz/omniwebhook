# States and retries

> **Translation.** This is a translation of the [Spanish original](../../emitir/estados-y-reintentos.md). If the two disagree, the Spanish text wins.

## What state the delivery ends up in

| State | When | What to do |
|---|---|---|
| `delivered` | The endpoint responded 2xx | Nothing else |
| `pending` | It failed but can be retried | Schedule the next attempt for `nextAt` |
| `exhausted` | It failed and no attempts are left | Notify; it can be resent by hand |
| `rejected` | The endpoint responded with something that is not retried, redirects included | Check the endpoint |
| `gone` | The endpoint responded 410 | Disable the endpoint |
| `blocked` | The URL policy rejected the endpoint | Check the URL; `problem` says why |

A retry happens on 408, 409, 425, 429, any 5xx, a network error and a timeout.
When there was no response, the attempt says why in `failure`: `timeout` or `network`.

Resending a delivery by hand means calling again from attempt 1 with the same message
identifier.

## The retry policy

It is data: the list of waits, in seconds, between one attempt and the next. By default there are
ten attempts spread over a little more than three days.

```ts
createNodeSender({ signer, ledger, retryPolicy: { schedule: [10, 60, 600, 3600], maxDelaySeconds: 3600 } });
```

```python
create_sender(signer=signer, ledger=ledger, retry_policy=RetryPolicy(schedule=[10, 60, 600, 3600]))
```

- If the endpoint responds with `retry-after`, the wait is what it asks for when that is more than
  what was due, without going over the cap.
- A random variation of up to 10 % is added to each wait, so that the retries of many messages do
  not all land together.

## A receiver broken by a deploy

A 401, a 403 or a 404 is not retried: the delivery ends up `rejected` on the first attempt. That
is right when the receiver really does not want the event, but if it responds like that because
of a mistake in its deploy (a secret that was not loaded, a route that changed) the events of
that period are closed without being delivered. The package does not send them again on its own:
you have to notice and resend them.

**How to notice.** In normal operation there are almost no `rejected`, so it pays to alert on the
first one:

- With [telemetry](../telemetria.md), the counter `omniwebhook.delivery.attempts` with
  `omniwebhook.delivery.class` equal to `rejected`, split by `http.response.status_code`. The
  metric does not say the endpoint; the ledger does.
- In the [delivery ledger](registro-de-entregas.md), the attempts with `delivery_class` equal to
  `rejected`. On the PostgreSQL or SQLite table:

```sql
SELECT endpoint_id, status, count(*) AS intentos, min(at) AS desde, max(at) AS hasta
FROM omniwebhook_attempts
WHERE delivery_class = 'rejected' AND at >= 1700000000
GROUP BY endpoint_id, status;
```

The [endpoint health](salud-de-destinos.md) also counts them as failures, but the dispatch only
reports an endpoint for disabling after several failures over days: for a broken deploy it comes
too late.

**How to resend.** First, make sure the receiver is fixed: an event resent before that ends up
`rejected` again. Then, with the outbox, `requeue` puts back as pending the deliveries of that
endpoint that were closed without being delivered, with attempt 1 and the same message `id`. If
one of them had in fact arrived, the receiver recognizes it as a repeat and does not process it
twice.

```ts
import { PostgresOutbox } from 'omniwebhook';

const reenviadas = await new PostgresOutbox(pool).requeue({
  endpointId: 'ep_42',
  from: 1_700_000_000, // a bit before the broken deploy
  to: 1_700_003_600, // when it was fixed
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

The range is not compared with the time of the attempt but with the moment from which each
delivery was available: for one that failed on the first attempt, when it was enqueued. If the
outbox was running behind, start the range a little earlier. Widening it does not resend anything
delivered, but it does resend everything of that endpoint that was closed without being delivered
in that range, including what is `cancelled`, `gone`, `exhausted` or `blocked`.

Without the outbox, resending is what the first section says: call again from attempt 1 with the
same message identifier and the same payload, which you must have stored yourself.
