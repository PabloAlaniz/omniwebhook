import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  type AttemptRecord,
  ConfigurationError,
  SqliteDeliveryLedger,
  sqliteClient,
  sqliteLedgerSchema,
  sqliteLedgerUpgrade,
} from '../../src/index';
import { expectedSummary, healthCases, recordOf } from '../support/health';

const PENDING: AttemptRecord = {
  messageId: 'msg_1',
  endpointId: 'ep_1',
  attempt: 1,
  at: 1_700_000_000,
  deliveryClass: 'retryable',
  state: 'pending',
  status: 503,
  problem: null,
  durationMs: 40,
  nextAt: 1_700_000_005,
  failure: null,
};
const BLOCKED: AttemptRecord = {
  ...PENDING,
  attempt: 2,
  at: 1_700_000_005,
  deliveryClass: 'blocked',
  state: 'blocked',
  status: null,
  problem: 'blocked_address',
  durationMs: 0,
  nextAt: null,
};

const TIMED_OUT: AttemptRecord = {
  ...PENDING,
  attempt: 3,
  at: 1_700_000_305,
  status: null,
  durationMs: 20_000,
  nextAt: 1_700_001_805,
  failure: 'timeout',
};

// La tabla tal como la creaba `sqliteLedgerSchema` antes de que existiera la columna `failure`.
const OLD_TABLE = `CREATE TABLE omniwebhook_attempts (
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
  next_at INTEGER
)`;

function emptyLedger(): SqliteDeliveryLedger {
  const db = new DatabaseSync(':memory:');
  db.exec(sqliteLedgerSchema());
  return new SqliteDeliveryLedger(sqliteClient(db));
}

describe('SqliteDeliveryLedger', () => {
  it('guarda cada intento y los devuelve tal cual, en orden', async () => {
    const ledger = emptyLedger();

    await ledger.record(PENDING);
    await ledger.record(BLOCKED);
    await ledger.record({ ...PENDING, endpointId: 'ep_2' });

    expect(await ledger.attemptsOf('msg_1', 'ep_1')).toEqual([PENDING, BLOCKED]);
  });

  it('guarda y lee por qué no hubo respuesta', async () => {
    const ledger = emptyLedger();
    const refused: AttemptRecord = { ...TIMED_OUT, attempt: 4, failure: 'network' };

    await ledger.record(TIMED_OUT);
    await ledger.record(refused);

    expect(await ledger.attemptsOf('msg_1', 'ep_1')).toEqual([TIMED_OUT, refused]);
  });

  it('sobre una tabla vieja guarda los intentos sin el motivo del fallo', async () => {
    const db = new DatabaseSync(':memory:');
    db.exec(OLD_TABLE);
    const ledger = new SqliteDeliveryLedger(sqliteClient(db));

    await ledger.record(TIMED_OUT);

    expect(await ledger.attemptsOf('msg_1', 'ep_1')).toEqual([{ ...TIMED_OUT, failure: null }]);
  });

  it('sqliteLedgerUpgrade le agrega la columna a una tabla vieja', async () => {
    const db = new DatabaseSync(':memory:');
    db.exec(OLD_TABLE);
    await new SqliteDeliveryLedger(sqliteClient(db)).record(PENDING);

    db.exec(sqliteLedgerUpgrade());
    const ledger = new SqliteDeliveryLedger(sqliteClient(db));
    await ledger.record(TIMED_OUT);

    expect(await ledger.attemptsOf('msg_1', 'ep_1')).toEqual([PENDING, TIMED_OUT]);
  });

  it('sqliteLedgerUpgrade falla sobre una tabla que ya tiene la columna', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(sqliteLedgerSchema('intentos'));

    expect(sqliteLedgerUpgrade('intentos')).toBe('ALTER TABLE intentos ADD COLUMN failure TEXT');
    expect(() => db.exec(sqliteLedgerUpgrade('intentos'))).toThrow(/duplicate column name/);
  });

  it('un reenvío repite el número de intento sin chocar', async () => {
    const ledger = emptyLedger();

    await ledger.record(PENDING);
    await ledger.record({ ...PENDING, at: PENDING.at + 60, state: 'delivered', nextAt: null });

    expect(await ledger.attemptsOf('msg_1', 'ep_1')).toHaveLength(2);
  });

  it('purgeBefore borra sólo los intentos anteriores', async () => {
    const ledger = emptyLedger();
    await ledger.record(PENDING);
    await ledger.record(BLOCKED);

    expect(await ledger.purgeBefore(BLOCKED.at)).toBe(1);
    expect(await ledger.attemptsOf('msg_1', 'ep_1')).toEqual([BLOCKED]);
  });

  it('crear el esquema dos veces no falla', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(sqliteLedgerSchema('intentos'));
    expect(() => db.exec(sqliteLedgerSchema('intentos'))).not.toThrow();
  });

  it.each(['Intentos', 'a b', 'x; DROP TABLE y', '', 'main.intentos'])(
    'rechaza el nombre de tabla «%s»',
    (table) => {
      const client = sqliteClient(new DatabaseSync(':memory:'));
      expect(() => new SqliteDeliveryLedger(client, { table })).toThrow(ConfigurationError);
      expect(() => sqliteLedgerSchema(table)).toThrow(ConfigurationError);
      expect(() => sqliteLedgerUpgrade(table)).toThrow(ConfigurationError);
    },
  );
});

describe('SqliteDeliveryLedger: resumen de fallos de un destino', () => {
  it.each(healthCases.map((c) => [c.name, c] as const))('%s', async (_name, c) => {
    const db = new DatabaseSync(':memory:');
    db.exec(sqliteLedgerSchema());
    const ledger = new SqliteDeliveryLedger(sqliteClient(db));
    for (const [index, attempt] of c.attempts.entries()) {
      // Otro destino en el medio, que no tiene que contar.
      await ledger.record(recordOf('ep_otro', index, { at: attempt.at, delivery_class: 'gone' }));
      await ledger.record(recordOf('ep_1', index, attempt));
    }

    expect(await ledger.failuresOf('ep_1', c.since)).toEqual(expectedSummary(c));
  });
});
