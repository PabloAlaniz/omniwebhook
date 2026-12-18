# 0012. An outbox on SQLite, without row locking

> **Translation.** This is a translation of the [Spanish original](../../adr/0012-bandeja-sobre-sqlite.md). If the two disagree, the Spanish text wins.

- Status: accepted
- Date: 2026-12-18

## Context

[Decision 0009](0009-bandeja-de-salida.md) left the outbox with two adapters, memory and
PostgreSQL, and noted that SQLite did not have one yet. The idempotency store and the delivery
ledger already have an adapter on SQLite, and whoever sends from a single server, from libSQL or
from a Worker with D1 was left without an outbox.

The PostgreSQL claim relies on `FOR UPDATE SKIP LOCKED`, which SQLite does not have.

## Decision

1. There is an outbox on SQLite in both packages, with the same four operations and the same
   purge as the PostgreSQL one. It passes the same contract, the one from the
   `entregar/bandeja` vectors.
2. Each operation is a single statement. The claim is an `UPDATE … WHERE seq IN (SELECT … ORDER
   BY available_at, seq LIMIT ?) RETURNING …`. SQLite lets only one connection write at a time,
   and a statement that writes takes that permission before reading, so two simultaneous claims
   do not see the same free rows. There is no need to skip locked rows: the second claim waits
   for the first. A test with several connections on the same file checks it in both packages,
   in WAL mode and with the classic journal.
3. The table is the same in both packages, like the other SQLite ones, but it is not in the
   specification: the specification only fixes the PostgreSQL one. That they match is checked
   by the interoperability test, which enqueues in one package and claims in the other on the
   same file.
4. `seq` is the row key (`INTEGER PRIMARY KEY`) and the pair `(message_id, endpoint_id)` is
   unique. The implicit `rowid` is not used because `VACUUM` can renumber it, and `seq` is what
   orders.
5. Enqueuing in the integrator's transaction works as in PostgreSQL: with a client that does not
   commit. In Python it is `Sqlite3ConnectionClient`; in TypeScript `sqliteClient` on the same
   connection is enough while the transaction is open.
6. In Python there is only a synchronous variant, as with everything else on SQLite: `sqlite3`
   is not asynchronous.

## Consequences

- Several processes can dispatch on the same file, but they take turns to write: the outbox on
  SQLite is for one server, not for many very busy dispatchers. WAL mode and a busy timeout are
  needed so that the one that arrives second waits instead of failing with "database is locked".
- D1 has no interactive transactions: enqueuing cannot go in the transaction of the change that
  originates the message.
- D1 returns BLOBs as an array of numbers; the TypeScript adapter accepts that shape, in
  addition to `Uint8Array` and `ArrayBuffer`.
- Redis and the key-value stores still have no outbox.
