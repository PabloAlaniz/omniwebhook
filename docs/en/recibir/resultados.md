# What to respond

> **Translation.** This is a translation of the [Spanish original](../../recibir/resultados.md). If the two disagree, the Spanish text wins.

`toResponse` and `to_response` build the response with the suggested status and no body: the
response does not tell the caller which of the checks failed. If you build the response by hand,
`httpStatusFor(outcome)` (`http_status_for(outcome)`) gives the status.

| Result | Status | What happened |
|---|---|---|
| `ok` | 200 | It was processed |
| `duplicate` | 200 | It had already been processed |
| `in_progress` | 409 | Another process is handling it |
| `missing`, `ambiguous`, `malformed`, `invalid`, `stale` | 401 | The origin could not be established |
| `too_large` | 413 | The body exceeds the maximum size |
| `unprocessable` | 422 | The signature is valid but the payload does not have the expected shape |
| `unconfigured` | 500 | A usable secret is missing |
| `failed` | 500 | Processing failed and the reservation was released |

Six cases worth understanding:

- **`unprocessable` responds 422.** The signature was valid but the payload did not pass your
  validator. Retrying does not fix it; the thing to do is log the reason.
- **`too_large` responds 413.** It is not a problem of origin but of size, and retrying does not
  fix it: most senders stop trying on a 4xx.
- **`duplicate` responds 200.** The event was already processed; an error would make the sender
  keep retrying.
- **`failed` responds 500 and releases the reservation.** The sender retries and the retry gets
  processed. The error from your function comes attached to the result, so that you can log it.
- **`in_progress` responds 409.** Another process holds the reservation for the same event and has
  not finished yet. The sender should retry: if the first one finished well, the retry gives
  `duplicate`; if it failed, the retry gets processed.
- **`unconfigured` responds 500.** There are no secrets, or one in the list cannot be used with
  the scheme. It does not depend on the request: every request gets it until you fix the
  configuration.

```ts
const reception = await receive.execute(pedido, procesar);
if (reception.outcome === 'failed') logger.error(reception.error);
```
