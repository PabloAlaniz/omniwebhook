import type { AttemptRecord, DeliveryLedger, EndpointFailureSource } from '../../application/ports';
import type { FailureSummary } from '../../domain/endpoint-health';
import { checkedTable, type SqlClient } from '../stores/postgres';
import {
  attemptParams,
  failuresQuery,
  insertStatement,
  type LedgerRow,
  selectStatement,
  toAttemptRecord,
  toFailureSummary,
} from './rows';

/** Las opciones de `PostgresDeliveryLedger`. */
export interface PostgresLedgerOptions {
  /** La tabla de intentos, con esquema opcional. Por defecto, `omniwebhook_attempts`. */
  readonly table?: string;
}

const DEFAULT_TABLE = 'omniwebhook_attempts';

/** El nombre de la tabla sin el esquema: los índices viven en el esquema de su tabla. */
function bareName(table: string): string {
  return table.slice(table.indexOf('.') + 1);
}

/**
 * El SQL que crea la tabla de intentos y sus índices (sección 8.4). Son varias sentencias:
 * se corre sin parámetros. Se puede correr más de una vez, y correrlo sobre una tabla creada
 * antes de que existiera la columna `failure` se la agrega.
 */
export function postgresLedgerSchema(table: string = DEFAULT_TABLE): string {
  const name = checkedTable(table);
  const bare = bareName(name);
  return `CREATE TABLE IF NOT EXISTS ${name} (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  message_id text NOT NULL,
  endpoint_id text NOT NULL,
  attempt integer NOT NULL,
  at bigint NOT NULL,
  delivery_class text NOT NULL,
  state text NOT NULL,
  status integer,
  problem text,
  duration_ms bigint NOT NULL,
  next_at bigint,
  failure text
);
ALTER TABLE ${name} ADD COLUMN IF NOT EXISTS failure text;
CREATE INDEX IF NOT EXISTS ${bare}_message_idx ON ${name} (message_id, endpoint_id);
CREATE INDEX IF NOT EXISTS ${bare}_endpoint_idx ON ${name} (endpoint_id, at)`;
}

/** `$1, $2…` hasta `count`. */
function numbered(count: number): string {
  return Array.from({ length: count }, (_, index) => `$${index + 1}`).join(', ');
}

/**
 * Registro de entregas sobre PostgreSQL. Cada intento es una fila; la tabla es la misma que
 * usa el paquete de Python.
 *
 * Correr `postgresLedgerSchema` de nuevo actualiza una tabla creada antes de que existiera la
 * columna `failure`. Mientras no la tenga, guarda los intentos sin ese dato y lo lee nulo: si la
 * tiene o no se pregunta una vez, en el primer uso.
 */
export class PostgresDeliveryLedger implements DeliveryLedger, EndpointFailureSource {
  private readonly table: string;
  private withFailure: boolean | null = null;

  constructor(
    private readonly client: SqlClient,
    options: PostgresLedgerOptions = {},
  ) {
    this.table = checkedTable(options.table ?? DEFAULT_TABLE);
  }

  // `to_regclass` entiende `esquema.tabla` y el `search_path`, y no falla si la tabla no existe.
  private async hasFailure(): Promise<boolean> {
    if (this.withFailure === null) {
      const result = await this.client.query(
        `SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass($1)
          AND attname = 'failure' AND NOT attisdropped) AS present`,
        [this.table],
      );
      this.withFailure = (result.rows[0] as { present: boolean }).present;
    }
    return this.withFailure;
  }

  /** {@inheritDoc DeliveryLedger.record} */
  async record(attempt: AttemptRecord): Promise<void> {
    const withFailure = await this.hasFailure();
    await this.client.query(
      insertStatement(this.table, numbered, withFailure),
      attemptParams(attempt, withFailure),
    );
  }

  /** Los intentos de un mensaje hacia un destino, en el orden en que se registraron. */
  async attemptsOf(messageId: string, endpointId: string): Promise<readonly AttemptRecord[]> {
    const result = await this.client.query(
      selectStatement(this.table, ['$1', '$2'], await this.hasFailure()),
      [messageId, endpointId],
    );
    return result.rows.map((row) => toAttemptRecord(row as LedgerRow));
  }

  /** El resumen de fallos de un destino desde `since` (sección 8.5). */
  async failuresOf(endpointId: string, since: number): Promise<FailureSummary> {
    const result = await this.client.query(failuresQuery(this.table, ['$1', '$1'], ['$2', '$2']), [
      endpointId,
      since,
    ]);
    return toFailureSummary(result.rows[0]);
  }

  /** Borra los intentos que empezaron antes de `at` y devuelve cuántos eran. */
  async purgeBefore(at: number): Promise<number> {
    const result = await this.client.query(`DELETE FROM ${this.table} WHERE at < $1 RETURNING id`, [
      at,
    ]);
    return result.rows.length;
  }
}
