import type {
  EnqueueRequest,
  Outbox,
  OutboxClaimRequest,
  OutboxEntry,
  RequeueRequest,
  SettleRequest,
} from '../../application/ports';
import { checkedSqliteTable, type SqliteClient } from '../stores/sqlite';

/** Las opciones de `SqliteOutbox`. */
export interface SqliteOutboxOptions {
  /** La tabla de la bandeja. Por defecto, `omniwebhook_outbox`. */
  readonly table?: string;
}

const DEFAULT_TABLE = 'omniwebhook_outbox';

/**
 * El SQL que crea la tabla de la bandeja y su índice (sección 8.5). Son varias sentencias: se
 * corre como un script o en una migración. Se puede correr más de una vez.
 *
 * `seq` es la clave de la fila y `(message_id, endpoint_id)` es único. Que `seq` sea la clave
 * importa: el `rowid` implícito de SQLite puede cambiar con un `VACUUM`, y es el que ordena.
 */
export function sqliteOutboxSchema(table: string = DEFAULT_TABLE): string {
  const name = checkedSqliteTable(table);
  return `CREATE TABLE IF NOT EXISTS ${name} (
  seq INTEGER PRIMARY KEY,
  message_id TEXT NOT NULL,
  endpoint_id TEXT NOT NULL,
  payload BLOB NOT NULL,
  attempt INTEGER NOT NULL DEFAULT 1,
  available_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending',
  token TEXT,
  lease_expires_at INTEGER,
  UNIQUE (message_id, endpoint_id)
);
CREATE INDEX IF NOT EXISTS ${name}_due_idx ON ${name} (state, available_at)`;
}

interface ClaimedRow {
  readonly message_id: string;
  readonly endpoint_id: string;
  readonly payload: unknown;
  readonly attempt: number | string | bigint;
  readonly available_at: number | string | bigint;
  readonly seq: number | string | bigint;
}

// Cada cliente devuelve un BLOB a su manera: `node:sqlite` y `bun:sqlite` como `Uint8Array`,
// `better-sqlite3` como `Buffer` y D1 como un arreglo de números.
function bytesOf(value: unknown): Uint8Array {
  if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
  if (ArrayBuffer.isView(value)) {
    return Uint8Array.from(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
  }
  if (Array.isArray(value)) return Uint8Array.from(value as number[]);
  throw new TypeError('el cliente de SQLite devolvió el payload en una forma desconocida');
}

/**
 * Bandeja de salida sobre SQLite: D1, `node:sqlite`, `better-sqlite3`, libSQL… La tabla tiene la
 * misma forma que la del paquete de Python, así que un mismo archivo lo pueden compartir los dos.
 *
 * SQLite no tiene `FOR UPDATE SKIP LOCKED`, y no le hace falta: cada operación es una sola
 * sentencia, y SQLite deja escribir a una conexión por vez y toma ese permiso antes de leer.
 * Dos procesos que toman a la vez sobre el mismo archivo se esperan, no se pisan: conviene el
 * modo WAL y un tiempo de espera (`PRAGMA busy_timeout`) para que el segundo no falle con
 * «database is locked».
 *
 * Para encolar en la misma transacción que el cambio que origina el mensaje, se la construye
 * sobre la misma conexión mientras la transacción está abierta. D1 no tiene transacciones
 * interactivas, así que ahí encolar no puede ir en la transacción de quien integra.
 */
export class SqliteOutbox implements Outbox {
  private readonly table: string;

  constructor(
    private readonly client: SqliteClient,
    options: SqliteOutboxOptions = {},
  ) {
    this.table = checkedSqliteTable(options.table ?? DEFAULT_TABLE);
  }

  async enqueue({ messageId, endpointId, payload, now }: EnqueueRequest): Promise<boolean> {
    const rows = await this.client.all(
      `INSERT INTO ${this.table} (message_id, endpoint_id, payload, available_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (message_id, endpoint_id) DO NOTHING
       RETURNING seq`,
      [messageId, endpointId, Uint8Array.from(payload), now],
    );
    return rows.length > 0;
  }

  async claim({ token, now, limit, leaseSeconds }: OutboxClaimRequest): Promise<OutboxEntry[]> {
    // Una sola sentencia: SQLite toma el permiso de escritura antes de correr la subconsulta,
    // así que dos tomas simultáneas no ven las mismas filas libres.
    const rows = await this.client.all(
      `UPDATE ${this.table} SET token = ?, lease_expires_at = ?
       WHERE seq IN (
         SELECT seq FROM ${this.table}
         WHERE state = 'pending' AND available_at <= ?
           AND (lease_expires_at IS NULL OR lease_expires_at <= ?)
         ORDER BY available_at, seq
         LIMIT ?
       )
       RETURNING message_id, endpoint_id, payload, attempt, available_at, seq`,
      [token, now + leaseSeconds, now, now, limit],
    );
    // RETURNING no garantiza el orden de la subconsulta.
    return (rows as ClaimedRow[])
      .map((row) => ({ row, at: Number(row.available_at), seq: Number(row.seq) }))
      .sort((a, b) => a.at - b.at || a.seq - b.seq)
      .map(({ row }) => ({
        messageId: row.message_id,
        endpointId: row.endpoint_id,
        payload: bytesOf(row.payload),
        attempt: Number(row.attempt),
      }));
  }

  async settle(request: SettleRequest): Promise<boolean> {
    const { messageId, endpointId, token } = request;
    const mine = `WHERE message_id = ? AND endpoint_id = ? AND token = ? AND state = 'pending'`;
    const rows =
      request.state === 'pending'
        ? await this.client.all(
            `UPDATE ${this.table}
             SET attempt = attempt + 1, available_at = ?, token = NULL, lease_expires_at = NULL
             ${mine} RETURNING seq`,
            [request.nextAt, messageId, endpointId, token],
          )
        : await this.client.all(
            `UPDATE ${this.table} SET state = ?, token = NULL, lease_expires_at = NULL
             ${mine} RETURNING seq`,
            [request.state, messageId, endpointId, token],
          );
    return rows.length > 0;
  }

  async requeue({ endpointId, from, to, now }: RequeueRequest): Promise<number> {
    const rows = await this.client.all(
      `UPDATE ${this.table}
       SET state = 'pending', attempt = 1, available_at = ?, token = NULL, lease_expires_at = NULL
       WHERE endpoint_id = ? AND state NOT IN ('pending', 'delivered')
         AND available_at BETWEEN ? AND ?
       RETURNING seq`,
      [now, endpointId, from, to],
    );
    return rows.length;
  }

  /** Borra las entradas cerradas que estaban disponibles desde antes de `at`. Devuelve cuántas eran. */
  async purgeSettledBefore(at: number): Promise<number> {
    const rows = await this.client.all(
      `DELETE FROM ${this.table} WHERE state <> 'pending' AND available_at < ? RETURNING seq`,
      [at],
    );
    return rows.length;
  }
}
