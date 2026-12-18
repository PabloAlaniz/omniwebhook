import type { AttemptRecord, DeliveryLedger, EndpointFailureSource } from '../../application/ports';
import type { FailureSummary } from '../../domain/endpoint-health';
import { checkedSqliteTable, type SqliteClient } from '../stores/sqlite';
import {
  attemptParams,
  failuresQuery,
  insertStatement,
  type LedgerRow,
  selectStatement,
  toAttemptRecord,
  toFailureSummary,
} from './rows';

/** Las opciones de `SqliteDeliveryLedger`. */
export interface SqliteLedgerOptions {
  /** La tabla de intentos. Por defecto, `omniwebhook_attempts`. */
  readonly table?: string;
}

const DEFAULT_TABLE = 'omniwebhook_attempts';

/**
 * El SQL que crea la tabla de intentos y sus índices (sección 8.4). Son varias sentencias:
 * se corre como un script o en una migración. Se puede correr más de una vez.
 */
export function sqliteLedgerSchema(table: string = DEFAULT_TABLE): string {
  const name = checkedSqliteTable(table);
  return `CREATE TABLE IF NOT EXISTS ${name} (
  id INTEGER PRIMARY KEY,
  message_id TEXT NOT NULL,
  endpoint_id TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  at INTEGER NOT NULL,
  delivery_class TEXT NOT NULL,
  state TEXT NOT NULL,
  status INTEGER,
  problem TEXT,
  duration_ms INTEGER NOT NULL,
  next_at INTEGER,
  failure TEXT
);
CREATE INDEX IF NOT EXISTS ${name}_message_idx ON ${name} (message_id, endpoint_id);
CREATE INDEX IF NOT EXISTS ${name}_endpoint_idx ON ${name} (endpoint_id, at)`;
}

/**
 * El SQL que le agrega la columna `failure` a una tabla de intentos creada antes (sección 8.4).
 * Se corre una sola vez, como una migración de D1: SQLite no tiene `ADD COLUMN IF NOT EXISTS`,
 * así que sobre una tabla que ya tiene la columna falla con `duplicate column name`. Una tabla
 * creada con `sqliteLedgerSchema` de esta versión ya la tiene. Sin correrlo, el registro sigue
 * guardando los intentos, pero sin el motivo del fallo.
 */
export function sqliteLedgerUpgrade(table: string = DEFAULT_TABLE): string {
  return `ALTER TABLE ${checkedSqliteTable(table)} ADD COLUMN failure TEXT`;
}

/** `?, ?…` hasta `count`. */
function questionMarks(count: number): string {
  return Array.from({ length: count }, () => '?').join(', ');
}

/**
 * Registro de entregas sobre SQLite: D1, `node:sqlite`, `better-sqlite3`, libSQL… Cada
 * intento es una fila; la tabla tiene la misma forma que la del paquete de Python.
 *
 * Una tabla creada antes de que existiera la columna `failure` se actualiza con
 * `sqliteLedgerUpgrade`. Mientras no la tenga, guarda los intentos sin ese dato y lo lee nulo: si
 * la tiene o no se pregunta una vez, en el primer uso.
 */
export class SqliteDeliveryLedger implements DeliveryLedger, EndpointFailureSource {
  private readonly table: string;
  private withFailure: boolean | null = null;

  constructor(
    private readonly client: SqliteClient,
    options: SqliteLedgerOptions = {},
  ) {
    this.table = checkedSqliteTable(options.table ?? DEFAULT_TABLE);
  }

  // El nombre ya está comprobado y `PRAGMA` no acepta parámetros.
  private async hasFailure(): Promise<boolean> {
    if (this.withFailure === null) {
      const columns = await this.client.all(`PRAGMA table_info(${this.table})`, []);
      this.withFailure = columns.some((column) => (column as { name: string }).name === 'failure');
    }
    return this.withFailure;
  }

  /** {@inheritDoc DeliveryLedger.record} */
  async record(attempt: AttemptRecord): Promise<void> {
    const withFailure = await this.hasFailure();
    await this.client.all(
      insertStatement(this.table, questionMarks, withFailure),
      attemptParams(attempt, withFailure),
    );
  }

  /** Los intentos de un mensaje hacia un destino, en el orden en que se registraron. */
  async attemptsOf(messageId: string, endpointId: string): Promise<readonly AttemptRecord[]> {
    const rows = await this.client.all(
      selectStatement(this.table, ['?', '?'], await this.hasFailure()),
      [messageId, endpointId],
    );
    return rows.map((row) => toAttemptRecord(row as LedgerRow));
  }

  /** El resumen de fallos de un destino desde `since` (sección 8.5). */
  async failuresOf(endpointId: string, since: number): Promise<FailureSummary> {
    const rows = await this.client.all(failuresQuery(this.table, ['?', '?'], ['?', '?']), [
      endpointId,
      since,
      endpointId,
      since,
    ]);
    return toFailureSummary(rows[0]);
  }

  /** Borra los intentos que empezaron antes de `at` y devuelve cuántos eran. */
  async purgeBefore(at: number): Promise<number> {
    const rows = await this.client.all(`DELETE FROM ${this.table} WHERE at < ? RETURNING id`, [at]);
    return rows.length;
  }
}
