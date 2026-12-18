# Synchronous or asynchronous, in Python

> **Translation.** This is a translation of the [Spanish original](../python-sync-async.md). If the two disagree, the Spanish text wins.

Every piece that does input/output has both variants. The asynchronous one carries the prefix
`Async` or `async`:

| Synchronous | Asynchronous |
|---|---|
| `create_receiver` | `create_async_receiver` |
| `MemoryIdempotencyStore` | `AsyncMemoryIdempotencyStore` |
| `PostgresIdempotencyStore` | `AsyncPostgresIdempotencyStore` |
| `FirestoreIdempotencyStore` | `AsyncFirestoreIdempotencyStore` |
| `SqliteIdempotencyStore` | None: `sqlite3` is not asynchronous |
| `SqliteOutbox` | None: `sqlite3` is not asynchronous |

The signature schemes are the same in both cases: verifying is just computation.

In the asynchronous variant, if the task is cancelled while your function is running, the
reservation is released before the cancellation continues on its way.
