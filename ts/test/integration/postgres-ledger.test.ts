import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type AttemptRecord,
  ConfigurationError,
  PostgresDeliveryLedger,
  postgresLedgerSchema,
} from '../../src/index';
import { expectedSummary, healthCases, recordOf } from '../support/health';

const url = process.env.OMNIWEBHOOK_PG_URL;
if (url === undefined) {
  throw new Error(
    'Falta OMNIWEBHOOK_PG_URL: los tests de integración necesitan un PostgreSQL de prueba.',
  );
}

const TABLE = 'omniwebhook_attempts_test';
const pool = new pg.Pool({ connectionString: url });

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
  failure: 'timeout',
};
const OLD_TABLE = 'public.omniwebhook_attempts_old';

// La tabla tal como la creaba `postgresLedgerSchema` antes de que existiera la columna `failure`.
async function oldTable(): Promise<void> {
  await pool.query(`DROP TABLE IF EXISTS ${OLD_TABLE}`);
  await pool.query(`CREATE TABLE ${OLD_TABLE} (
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
  next_at bigint
)`);
}

beforeAll(async () => {
  await pool.query(`DROP TABLE IF EXISTS ${TABLE}`);
  await pool.query(postgresLedgerSchema(TABLE));
});

afterAll(async () => {
  await pool.query(`DROP TABLE IF EXISTS ${TABLE}`);
  await pool.query(`DROP TABLE IF EXISTS ${OLD_TABLE}`);
  await pool.end();
});

async function emptyLedger(): Promise<PostgresDeliveryLedger> {
  await pool.query(`TRUNCATE ${TABLE}`);
  return new PostgresDeliveryLedger(pool, { table: TABLE });
}

describe('PostgresDeliveryLedger', () => {
  it('guarda cada intento y los devuelve tal cual, en orden', async () => {
    const ledger = await emptyLedger();

    await ledger.record(PENDING);
    await ledger.record(BLOCKED);
    await ledger.record({ ...PENDING, endpointId: 'ep_2' });

    expect(await ledger.attemptsOf('msg_1', 'ep_1')).toEqual([PENDING, BLOCKED]);
  });

  it('guarda y lee por qué no hubo respuesta', async () => {
    const ledger = await emptyLedger();
    const refused: AttemptRecord = { ...TIMED_OUT, attempt: 4, failure: 'network' };

    await ledger.record(TIMED_OUT);
    await ledger.record(refused);

    expect(await ledger.attemptsOf('msg_1', 'ep_1')).toEqual([TIMED_OUT, refused]);
  });

  it('sobre una tabla vieja guarda los intentos sin el motivo del fallo', async () => {
    await oldTable();
    const ledger = new PostgresDeliveryLedger(pool, { table: OLD_TABLE });

    await ledger.record(TIMED_OUT);

    expect(await ledger.attemptsOf('msg_1', 'ep_1')).toEqual([{ ...TIMED_OUT, failure: null }]);
  });

  it('correr el esquema de nuevo actualiza una tabla vieja', async () => {
    await oldTable();
    await new PostgresDeliveryLedger(pool, { table: OLD_TABLE }).record(PENDING);

    await pool.query(postgresLedgerSchema(OLD_TABLE));
    const ledger = new PostgresDeliveryLedger(pool, { table: OLD_TABLE });
    await ledger.record(TIMED_OUT);

    expect(await ledger.attemptsOf('msg_1', 'ep_1')).toEqual([PENDING, TIMED_OUT]);
  });

  it('un reenvío repite el número de intento sin chocar', async () => {
    const ledger = await emptyLedger();

    await ledger.record(PENDING);
    await ledger.record({ ...PENDING, at: PENDING.at + 60, state: 'delivered', nextAt: null });

    expect(await ledger.attemptsOf('msg_1', 'ep_1')).toHaveLength(2);
  });

  it('purgeBefore borra sólo los intentos anteriores', async () => {
    const ledger = await emptyLedger();
    await ledger.record(PENDING);
    await ledger.record(BLOCKED);

    expect(await ledger.purgeBefore(BLOCKED.at)).toBe(1);
    expect(await ledger.attemptsOf('msg_1', 'ep_1')).toEqual([BLOCKED]);
  });

  it('crear el esquema dos veces no falla', async () => {
    await expect(pool.query(postgresLedgerSchema(TABLE))).resolves.toBeDefined();
  });

  it('con esquema, los índices van sin esquema en el nombre', () => {
    const sql = postgresLedgerSchema('public.intentos');

    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.intentos');
    expect(sql).toContain('intentos_message_idx ON public.intentos');
    expect(sql).toContain('ALTER TABLE public.intentos ADD COLUMN IF NOT EXISTS failure text');
  });

  it.each(['Intentos', 'a b', 'x; DROP TABLE y', ''])(
    'rechaza el nombre de tabla «%s»',
    (table) => {
      expect(() => new PostgresDeliveryLedger(pool, { table })).toThrow(ConfigurationError);
      expect(() => postgresLedgerSchema(table)).toThrow(ConfigurationError);
    },
  );
});

describe('PostgresDeliveryLedger: resumen de fallos de un destino', () => {
  it.each(healthCases.map((c) => [c.name, c] as const))('%s', async (_name, c) => {
    await pool.query(`TRUNCATE ${TABLE} RESTART IDENTITY`);
    const ledger = new PostgresDeliveryLedger(pool, { table: TABLE });
    for (const [index, attempt] of c.attempts.entries()) {
      // Otro destino en el medio, que no tiene que contar.
      await ledger.record(recordOf('ep_otro', index, { at: attempt.at, delivery_class: 'gone' }));
      await ledger.record(recordOf('ep_1', index, attempt));
    }

    expect(await ledger.failuresOf('ep_1', c.since)).toEqual(expectedSummary(c));
  });
});
