# Receiving guide

> **Translation.** This is a translation of the [Spanish original](../recibir.md). If the two disagree, the Spanish text wins.

Receiving a webhook takes four steps, and the package does them in this order:

1. **Verify** the request with the sender's signature scheme.
2. **Reserve** the event in the store, so that nobody else processes it.
3. **Process**: run your function.
4. **Complete** the reservation if it went well, or **release** it if it failed.

Your function only runs if step 1 returned `ok` and step 2 got the reservation.

## In this guide

| | |
|---|---|
| [The raw body and your framework](recibir/frameworks.md) | How to hand the package the untouched request, in Fetch, `node:http`, Express, Starlette, Django and WSGI |
| [Signature schemes](recibir/esquemas.md) | The included senders, public keys, several senders on one URL and the ones that do not sign |
| [Details per sender](recibir/proveedores.md) | Each sender's headers, secret and signature |
| [Idempotency stores](recibir/almacenes.md) | PostgreSQL, Redis, key-value, SQLite and Firestore; durations and body size |
| [What to respond](recibir/resultados.md) | Each result, its HTTP status and what the sender does with it |
| [Validating the payload and measuring](recibir/validar-y-medir.md) | A validator after the signature and an observer per reception |
| [Testing your integration](probar.md) | Valid and invalid signed requests for your tests |
| [Debugging from the terminal](cli.md) | The `omniwebhook` command: sign, verify and send |
| [Synchronous or asynchronous, in Python](python-sync-async.md) | Which variant exists for each piece |
