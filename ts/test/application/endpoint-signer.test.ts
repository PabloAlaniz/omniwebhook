import { describe, expect, it, vi } from 'vitest';
import {
  ConfigurationError,
  createDispatcher,
  MemoryDeliveryLedger,
  MemoryOutbox,
  type MessageSigner,
  type ResolvedEndpoint,
  SendWebhook,
  type TransportRequest,
} from '../../src/index';
import {
  generateStandardKeyPair,
  standardKeySigner,
  standardPublicKeyScheme,
  standardScheme,
  standardSigner,
} from '../../src/standard';
import { standardSecret } from '../support/secrets';

// Un destino puede traer su propio firmante (sección 7 y decisión 0013).

const NOW = 1_700_000_000;
const PAYLOAD = new TextEncoder().encode('{"type":"pedido.creado"}');
const URL = 'https://hooks.ejemplo.test/entrada';
const SENDER_SECRET = standardSecret();
// Secretos sintéticos, armados acá para que no parezcan secretos reales en el código.
const CURRENT = standardSecret('cliente-1-secreto-actual-sintetico');
const PREVIOUS = standardSecret('cliente-1-secreto-anterior-sintetico');

function build() {
  const ledger = new MemoryDeliveryLedger();
  const post = vi.fn(async (_request: TransportRequest) => ({ status: 200, retryAfter: null }));
  const send = new SendWebhook({
    signer: standardSigner({ secrets: [SENDER_SECRET] }),
    transport: { post },
    resolver: { resolve: async () => ['93.184.216.34'] },
    ledger,
    clock: { now: () => NOW },
    timer: { nowMs: () => 0 },
    random: { next: () => 0 },
  });
  const sent = (): TransportRequest => {
    const request = post.mock.calls[0]?.[0];
    if (request === undefined) throw new Error('no se envió nada');
    return request;
  };
  const verifies = async (secrets: string[]) => {
    const { headers, body } = sent();
    const verification = await standardScheme({ secrets, clock: { now: () => NOW } }).verify({
      headers: Object.entries(headers),
      query: [],
      body,
    });
    return verification.outcome === 'ok';
  };
  const execute = (signer?: MessageSigner) =>
    send.execute({
      endpoint: { id: 'ep_1', url: URL, ...(signer === undefined ? {} : { signer }) },
      message: { id: 'msg_1', payload: PAYLOAD },
      attempt: 1,
    });
  const dispatch = async (endpoint: ResolvedEndpoint) => {
    const outbox = new MemoryOutbox();
    await outbox.enqueue({ messageId: 'msg_1', endpointId: 'ep_1', payload: PAYLOAD, now: NOW });
    const result = await createDispatcher({
      outbox,
      endpoints: { resolve: async () => endpoint },
      sender: send,
      clock: { now: () => NOW },
      tokens: { next: () => 'd-1' },
    }).execute();
    const stillClaimed =
      (await outbox.claim({ token: 'otro', now: NOW, limit: 10, leaseSeconds: 60 })).length === 0;
    return { result, state: outbox.stateOf('msg_1', 'ep_1'), stillClaimed };
  };
  return { execute, dispatch, post, ledger, sent, verifies };
}

async function signature(secrets: string[]): Promise<string> {
  const signing = await standardSigner({ secrets }).sign({
    id: 'msg_1',
    timestamp: NOW,
    payload: PAYLOAD,
    endpointId: 'ep_1',
  });
  if (signing.outcome !== 'signed') throw new Error(signing.outcome);
  return signing.headers['webhook-signature'] ?? '';
}

describe('el firmante de un destino', () => {
  it('gana sobre el del emisor', async () => {
    const { execute, verifies } = build();

    await execute(standardSigner({ secrets: [CURRENT] }));

    expect(await verifies([CURRENT])).toBe(true);
    expect(await verifies([SENDER_SECRET])).toBe(false);
  });

  it('sin él firma el del emisor', async () => {
    const { execute, verifies } = build();

    await execute();

    expect(await verifies([SENDER_SECRET])).toBe(true);
    expect(await verifies([CURRENT])).toBe(false);
  });

  it('con dos secretos manda las dos firmas, en orden', async () => {
    const { execute, sent, verifies } = build();

    await execute(standardSigner({ secrets: [CURRENT, PREVIOUS] }));

    expect(sent().headers['webhook-signature']?.split(' ')).toEqual([
      await signature([CURRENT]),
      await signature([PREVIOUS]),
    ]);
    expect(await verifies([PREVIOUS])).toBe(true);
  });

  it('si no puede firmar, es un error de configuración: no envía ni registra', async () => {
    const { execute, post, ledger } = build();

    await expect(execute(standardSigner({ secrets: [] }))).rejects.toThrow(
      /no se puede firmar el mensaje: unconfigured/,
    );
    expect(post).not.toHaveBeenCalled();
    expect(ledger.attempts()).toEqual([]);
  });
});

describe('el despacho con el firmante que trae el directorio', () => {
  it('firma con él', async () => {
    const { dispatch, sent } = build();

    const { result, state } = await dispatch({
      url: URL,
      signer: standardSigner({ secrets: [CURRENT, PREVIOUS] }),
    });

    expect(result.dispatched).toMatchObject([{ messageId: 'msg_1', state: 'delivered' }]);
    expect(state).toBe('delivered');
    expect(sent().headers['webhook-signature']).toBe(await signature([CURRENT, PREVIOUS]));
  });

  it('sin firmante en el directorio firma con el del emisor', async () => {
    const { dispatch, verifies } = build();

    await dispatch({ url: URL });

    expect(await verifies([SENDER_SECRET])).toBe(true);
  });

  it('uno que no puede firmar deja la entrada sin cerrar y lo informa', async () => {
    const { dispatch, post, ledger } = build();

    const { result, state, stillClaimed } = await dispatch({
      url: URL,
      signer: standardSigner({ secrets: [] }),
    });

    expect(result.dispatched).toEqual([]);
    expect(result.failures).toMatchObject([{ messageId: 'msg_1', endpointId: 'ep_1' }]);
    expect(result.failures[0]?.error).toBeInstanceOf(ConfigurationError);
    expect({ state, stillClaimed }).toEqual({ state: 'pending', stillClaimed: true });
    expect(post).not.toHaveBeenCalled();
    expect(ledger.attempts()).toEqual([]);
  });

  it('puede ser uno con clave privada', async () => {
    const { dispatch, sent } = build();
    const pair = await generateStandardKeyPair();

    const { result } = await dispatch({
      url: URL,
      signer: standardKeySigner({ secretKeys: [pair.secretKey] }),
    });

    expect(result.dispatched).toMatchObject([{ state: 'delivered' }]);
    const { headers, body } = sent();
    expect(headers['webhook-signature']).toMatch(/^v2a,/);
    const verification = await standardPublicKeyScheme({
      publicKeys: [pair.publicKey],
      endpointId: 'ep_1',
      clock: { now: () => NOW },
    }).verify({ headers: Object.entries(headers), query: [], body });
    expect(verification).toEqual({ outcome: 'ok', eventKey: 'standard:msg_1', timestamp: NOW });
  });
});
