import type { AttemptRecord } from '../../application/ports';
import type { FailureSummary } from '../../domain/endpoint-health';

const BASE_COLUMNS =
  'message_id, endpoint_id, attempt, at, delivery_class, state, status, problem, duration_ms, next_at';

/**
 * Las columnas que se escriben, en el orden de `attemptParams`. `failure` llegó después que las
 * demás: una tabla creada antes puede no tenerla todavía (sección 8.4).
 */
function ledgerColumns(withFailure: boolean): string {
  return withFailure ? `${BASE_COLUMNS}, failure` : BASE_COLUMNS;
}

/** El `INSERT` de un intento, con la columna `failure` o sin ella. Va con `attemptParams`. */
export function insertStatement(
  table: string,
  marks: (count: number) => string,
  withFailure: boolean,
): string {
  const columns = ledgerColumns(withFailure);
  return `INSERT INTO ${table} (${columns}) VALUES (${marks(columns.split(',').length)}) RETURNING id`;
}

/** Los intentos de un mensaje hacia un destino. Sin la columna `failure`, el dato sale nulo. */
export function selectStatement(
  table: string,
  marks: [string, string],
  withFailure: boolean,
): string {
  const columns = withFailure ? ledgerColumns(true) : `${BASE_COLUMNS}, NULL AS failure`;
  return `SELECT ${columns} FROM ${table} WHERE message_id = ${marks[0]} AND endpoint_id = ${marks[1]} ORDER BY id`;
}

export interface LedgerRow {
  readonly message_id: string;
  readonly endpoint_id: string;
  readonly attempt: number | string;
  readonly at: number | string | bigint;
  readonly delivery_class: AttemptRecord['deliveryClass'];
  readonly state: AttemptRecord['state'];
  readonly status: number | string | null;
  readonly problem: AttemptRecord['problem'];
  readonly duration_ms: number | string | bigint;
  readonly next_at: number | string | bigint | null;
  readonly failure: 'network' | 'timeout' | null;
}

/** Los valores de un intento, en el orden de las columnas de `insertStatement`. */
export function attemptParams(attempt: AttemptRecord, withFailure: boolean): unknown[] {
  const values = [
    attempt.messageId,
    attempt.endpointId,
    attempt.attempt,
    attempt.at,
    attempt.deliveryClass,
    attempt.state,
    attempt.status,
    attempt.problem,
    attempt.durationMs,
    attempt.nextAt,
  ];
  return withFailure ? [...values, attempt.failure ?? null] : values;
}

// Algunos clientes devuelven los enteros grandes como texto o `bigint` para no perder
// precisión. Los valores de acá (segundos y milisegundos) entran en un número.
export function toAttemptRecord(row: LedgerRow): AttemptRecord {
  return {
    messageId: row.message_id,
    endpointId: row.endpoint_id,
    attempt: Number(row.attempt),
    at: Number(row.at),
    deliveryClass: row.delivery_class,
    state: row.state,
    status: row.status === null ? null : Number(row.status),
    problem: row.problem,
    durationMs: Number(row.duration_ms),
    nextAt: row.next_at === null ? null : Number(row.next_at),
    failure: row.failure,
  };
}

/**
 * El resumen de fallos de un destino (sección 8.5), en una sola consulta: los intentos desde
 * `since` posteriores a la última entrega. `first` y `second` son los marcadores del destino
 * y de `since`, que aparecen dos veces.
 */
export function failuresQuery(table: string, endpoint: [string, string], since: [string, string]) {
  return `SELECT COUNT(*) AS failures, MIN(at) AS failing_since,
    COALESCE(MAX(CASE WHEN delivery_class = 'gone' THEN 1 ELSE 0 END), 0) AS gone
  FROM ${table}
  WHERE endpoint_id = ${endpoint[0]} AND at >= ${since[0]}
    AND id > (
      SELECT COALESCE(MAX(id), 0) FROM ${table}
      WHERE endpoint_id = ${endpoint[1]} AND at >= ${since[1]} AND delivery_class = 'delivered'
    )`;
}

export function toFailureSummary(row: unknown): FailureSummary {
  const { failures, failing_since: failingSince, gone } = row as Record<string, unknown>;
  return {
    failures: Number(failures),
    failingSince: failingSince === null ? null : Number(failingSince),
    gone: Number(gone) === 1,
  };
}
