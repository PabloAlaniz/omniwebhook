import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { afterAll, describe, expect, it } from 'vitest';
import {
  ConfigurationError,
  type D1Like,
  d1Client,
  type SqliteClient,
  SqliteOutbox,
  sqliteClient,
  sqliteOutboxSchema,
} from '../../src/index';
import { describeOutbox } from '../contracts/outbox';

const NOW = 1_700_000_000;
const payload = new TextEncoder().encode('{"n":1}');

function database(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(sqliteOutboxSchema());
  return db;
}

/**
 * Una base D1 de mentira sobre `node:sqlite`. Como el binding, devuelve cada BLOB como un
 * arreglo de números (`Array.from`), no como bytes.
 */
function fakeD1(db: DatabaseSync): D1Like {
  return {
    prepare: (sql) => ({
      bind: (...values) => ({
        all: async () => ({
          results: db
            .prepare(sql)
            .all(...(values as never[]))
            .map((row) =>
              Object.fromEntries(
                Object.entries(row).map(([key, value]) => [
                  key,
                  value instanceof Uint8Array ? Array.from(value) : value,
                ]),
              ),
            ),
        }),
      }),
    }),
  };
}

describeOutbox('SqliteOutbox', () => new SqliteOutbox(sqliteClient(database())));

describeOutbox('SqliteOutbox sobre D1', () => new SqliteOutbox(d1Client(fakeD1(database()))));

const folders: string[] = [];

afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

function databaseFile(journalMode: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'omniwebhook-bandeja-'));
  folders.push(folder);
  const file = join(folder, 'bandeja.db');
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode = ${journalMode}`);
  db.exec(sqliteOutboxSchema());
  db.close();
  return file;
}

// Cada hilo abre su propia conexión al archivo, como un proceso aparte.
const CONNECTION = `
const { parentPort, workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(workerData.file);
db.exec('PRAGMA busy_timeout = 10000');
parentPort.on('message', ({ id, sql, params }) => {
  try {
    parentPort.postMessage({ id, rows: db.prepare(sql).all(...params) });
  } catch (error) {
    parentPort.postMessage({ id, error: String(error) });
  }
});
`;

/** Un cliente que corre cada sentencia en una conexión propia, dentro de otro hilo. */
function connectionInAnotherThread(file: string): { client: SqliteClient; worker: Worker } {
  const worker = new Worker(CONNECTION, { eval: true, workerData: { file } });
  const waiting = new Map<number, (reply: { rows?: unknown[]; error?: string }) => void>();
  let next = 0;
  worker.on('message', (reply: { id: number; rows?: unknown[]; error?: string }) => {
    waiting.get(reply.id)?.(reply);
    waiting.delete(reply.id);
  });
  return {
    worker,
    client: {
      all: (sql, params) =>
        new Promise((resolve, reject) => {
          const id = next++;
          waiting.set(id, ({ rows, error }) =>
            error === undefined ? resolve(rows ?? []) : reject(new Error(error)),
          );
          worker.postMessage({ id, sql, params });
        }),
    },
  };
}

describe('SqliteOutbox con varias conexiones sobre el mismo archivo', () => {
  it.each(['wal', 'delete'])(
    'en modo %s, las tomas simultáneas se reparten todo sin repetir',
    async (journalMode) => {
      const file = databaseFile(journalMode);
      const setup = new DatabaseSync(file);
      const outbox = new SqliteOutbox(sqliteClient(setup));
      for (let index = 0; index < 200; index++) {
        await outbox.enqueue({ messageId: `msg_${index}`, endpointId: 'ep_1', payload, now: NOW });
      }
      setup.close();

      const connections = Array.from({ length: 4 }, () => connectionInAnotherThread(file));
      try {
        const outboxes = connections.map(({ client }) => new SqliteOutbox(client));
        const claim = (number: number, round: number) =>
          (outboxes[number] as SqliteOutbox).claim({
            token: `d-${number}-${round}`,
            now: NOW,
            limit: 5,
            leaseSeconds: 300,
          });
        // Un hilo que arranca antes se llevaría todo solo: primero se espera a que las cuatro
        // conexiones estén abiertas, y la primera toma de cada una sale junta con las demás.
        await Promise.all(connections.map(({ client }) => client.all('SELECT 1', [])));
        const first = await Promise.all(outboxes.map((_, number) => claim(number, 0)));
        // Después, cada conexión sigue tomando de a cinco hasta que no queda nada.
        const taken = await Promise.all(
          first.map(async (batch, number) => {
            const mine = batch.map((entry) => entry.messageId);
            for (let round = 1; ; round++) {
              const next = await claim(number, round);
              if (next.length === 0) return mine;
              mine.push(...next.map((entry) => entry.messageId));
            }
          }),
        );

        const all = taken.flat();
        expect(new Set(all).size).toBe(all.length);
        expect(all.length).toBe(200);
        expect(first.map((batch) => batch.length)).toEqual([5, 5, 5, 5]);
      } finally {
        await Promise.all(connections.map(({ worker }) => worker.terminate()));
      }
    },
    20_000,
  );
});

describe('SqliteOutbox', () => {
  it('crear el esquema dos veces no falla', () => {
    const db = database();
    expect(() => db.exec(sqliteOutboxSchema())).not.toThrow();
  });

  it('lo encolado en una transacción que se deshace no existe', async () => {
    const db = database();
    const outbox = new SqliteOutbox(sqliteClient(db));

    db.exec('BEGIN IMMEDIATE');
    await outbox.enqueue({ messageId: 'msg_1', endpointId: 'ep_1', payload, now: NOW });
    db.exec('ROLLBACK');

    expect(await outbox.claim({ token: 'd-1', now: NOW, limit: 10, leaseSeconds: 300 })).toEqual(
      [],
    );
  });

  it('lo encolado en una transacción confirmada sale, con el payload byte a byte', async () => {
    const db = database();
    const outbox = new SqliteOutbox(sqliteClient(db));
    const bytes = Uint8Array.from([0, 255, 10, 13, 128]);

    db.exec('BEGIN IMMEDIATE');
    await outbox.enqueue({ messageId: 'msg_1', endpointId: 'ep_1', payload: bytes, now: NOW });
    db.exec('COMMIT');

    const [entry] = await outbox.claim({ token: 'd-1', now: NOW, limit: 10, leaseSeconds: 300 });
    expect(entry).toEqual({ messageId: 'msg_1', endpointId: 'ep_1', payload: bytes, attempt: 1 });
  });

  it('sobre D1, el payload vuelve byte a byte', async () => {
    const outbox = new SqliteOutbox(d1Client(fakeD1(database())));
    const bytes = Uint8Array.from([0, 255, 10, 13, 128]);
    await outbox.enqueue({ messageId: 'msg_1', endpointId: 'ep_1', payload: bytes, now: NOW });

    const [entry] = await outbox.claim({ token: 'd-1', now: NOW, limit: 10, leaseSeconds: 300 });
    expect(entry?.payload).toEqual(bytes);
  });

  it('acepta el payload como ArrayBuffer y rechaza una forma desconocida', async () => {
    const row = { message_id: 'm', endpoint_id: 'e', attempt: 1, available_at: NOW, seq: 1 };
    const returning = (value: unknown): SqliteClient => ({
      all: async () => [{ ...row, payload: value }],
    });
    const claim = { token: 't', now: NOW, limit: 1, leaseSeconds: 60 };

    const [entry] = await new SqliteOutbox(returning(Uint8Array.from([1, 2]).buffer)).claim(claim);
    expect(entry?.payload).toEqual(Uint8Array.from([1, 2]));
    await expect(new SqliteOutbox(returning('texto')).claim(claim)).rejects.toThrow(TypeError);
  });

  it('usa la tabla indicada', async () => {
    const db = new DatabaseSync(':memory:');
    db.exec(sqliteOutboxSchema('bandeja'));
    const outbox = new SqliteOutbox(sqliteClient(db), { table: 'bandeja' });

    await outbox.enqueue({ messageId: 'msg_1', endpointId: 'ep_1', payload, now: NOW });

    expect(db.prepare('SELECT message_id, state, attempt FROM bandeja').all()).toEqual([
      { message_id: 'msg_1', state: 'pending', attempt: 1 },
    ]);
  });

  it('purga sólo las entregas cerradas y viejas', async () => {
    const outbox = new SqliteOutbox(sqliteClient(database()));
    await outbox.enqueue({ messageId: 'cerrada', endpointId: 'ep_1', payload, now: NOW });
    await outbox.enqueue({ messageId: 'pendiente', endpointId: 'ep_1', payload, now: NOW });
    await outbox.claim({ token: 'd-1', now: NOW, limit: 1, leaseSeconds: 300 });
    await outbox.settle({
      messageId: 'cerrada',
      endpointId: 'ep_1',
      token: 'd-1',
      state: 'delivered',
    });

    expect(await outbox.purgeSettledBefore(NOW)).toBe(0);
    expect(await outbox.purgeSettledBefore(NOW + 1)).toBe(1);
    const rest = await outbox.claim({ token: 'd-2', now: NOW, limit: 10, leaseSeconds: 300 });
    expect(rest.map((entry) => entry.messageId)).toEqual(['pendiente']);
  });

  it.each(['Bandeja', 'a b', 'x; DROP TABLE y', '', 'main.bandeja'])(
    'rechaza el nombre de tabla «%s»',
    (table) => {
      const client = sqliteClient(database());
      expect(() => new SqliteOutbox(client, { table })).toThrow(ConfigurationError);
      expect(() => sqliteOutboxSchema(table)).toThrow(ConfigurationError);
    },
  );
});
