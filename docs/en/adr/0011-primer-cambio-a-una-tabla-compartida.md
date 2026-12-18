# 0011. First change to a shared table: a nullable column and a ledger that tolerates it

> **Translation.** This is a translation of the [Spanish original](../../adr/0011-primer-cambio-a-una-tabla-compartida.md). If the two disagree, the Spanish text wins.

- Status: accepted
- Date: 2026-12-18

## Context

An attempt without a response stays in the ledger with the class `retryable` and a null HTTP
status, but without saying whether the timeout ran out or the connection could not be made. The
transport knows it, and the telemetry span carries it in `error.type`; the ledger lost it. The
integrator could not tell their customer "your server took too long" instead of "we could not
connect".

Adding that datum changes the attempts table, which is shared: the specification describes it so
that what one package records the other can read (section 8.4). It is the first change to a shared
table since they exist, and there is no migration mechanism: the schemas are
`CREATE TABLE IF NOT EXISTS`, which does not touch a table that already exists.

The statements name their columns. A new package that wrote `failure` on an old table would fail
when recording, and that happens after the POST: the endpoint already received the message, the
attempt is not recorded and, with the outbox, the entry is not settled and goes out again. A
gradual deployment, with old and new services on the same database, would end up sending
duplicates.

The [compatibility criteria](../compatibilidad.md) say that shared tables do not change in an
incompatible way within the same version of the specification: two services with different
versions of the package have to be able to keep using the same database.

## Decision

1. The attempts table gains a column, `failure`: `text`, nullable, without a default value. It is
   `timeout` or `network` if there was no response, and null if there was one or if the URL policy
   rejected the attempt, because the class `blocked` and `problem` already say that.
2. A ledger on a table that does not have the column yet keeps recording the attempts, without
   that datum, and when reading them returns it as null. The specification requires it, for both
   packages. The ledger asks once, on first use, whether the table has the column: on PostgreSQL
   with `to_regclass` and `pg_attribute`, on SQLite with `PRAGMA table_info`.
3. On PostgreSQL, the schema adds `ALTER TABLE … ADD COLUMN IF NOT EXISTS failure text`. Running
   the schema again, as could already be done, upgrades an old table.
4. SQLite has no `ADD COLUMN IF NOT EXISTS`. There is a separate function, `sqlite_ledger_upgrade`
   (`sqliteLedgerUpgrade`), that returns the `ALTER TABLE` to run it only once, like a D1
   migration. It returns the SQL and does not execute it, like the schemas: that way it goes into
   the integrator's migrations and does not depend on how each client runs a statement without
   rows.
5. The datum is optional in the TypeScript type, and defaults to `None` in Python: a custom ledger
   or a test that builds an attempt by hand keeps working.
6. `spec/VERSION` does not change: no request and no delivery gives a different result.

## Consequences

- An old service on an upgraded table writes without naming `failure`, which stays null. A new one
  on an old table writes without the datum. Both coexist before and after upgrading.
- Whoever does not upgrade loses no attempts: they lose only the reason for the failure, until they
  upgrade.
- The ledger remembers the answer to the first question for as long as it lives. After upgrading
  the table, a process that had already looked at it keeps not writing the datum until it is
  created again.
- Running `sqlite_ledger_upgrade` on a table that already has the column fails with
  `duplicate column name`. A table created with the new schema does not need it.
- Each ledger makes one more query, only once.
- The next changes to a shared table follow this rule: new nullable columns, a schema that adds
  them when run again where the database allows it, and packages that tolerate the old table.
  Removing or changing a column is incompatible and needs another version of the specification.
