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
