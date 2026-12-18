# Sincrónico o asincrónico, en Python

Cada pieza que hace entrada/salida tiene las dos variantes. La asincrónica lleva el prefijo
`Async` o `async`:

| Sincrónico | Asincrónico |
|---|---|
| `create_receiver` | `create_async_receiver` |
| `MemoryIdempotencyStore` | `AsyncMemoryIdempotencyStore` |
| `PostgresIdempotencyStore` | `AsyncPostgresIdempotencyStore` |
| `FirestoreIdempotencyStore` | `AsyncFirestoreIdempotencyStore` |
| `SqliteIdempotencyStore` | No hay: `sqlite3` no es asincrónico |
| `SqliteOutbox` | No hay: `sqlite3` no es asincrónico |

Los esquemas de firma son los mismos en los dos casos: verificar es sólo cálculo.

En la variante asincrónica, si la tarea se cancela mientras tu función corre, la reserva se libera
antes de que la cancelación siga su camino.
