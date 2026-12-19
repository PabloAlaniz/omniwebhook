import { describe, expect, it, vi } from 'vitest';
import {
  type AttemptRecord,
  ConfigurationError,
  MemoryDeliveryLedger,
  SendWebhook,
  type SendWebhookDependencies,
  type TransportRequest,
  type TransportResponse,
  USER_AGENT,
} from '../../src/index';
import { standardScheme, standardSigner } from '../../src/standard';
import { standardSecret } from '../support/secrets';
import { loadVector } from '../support/vectors';

const NOW = 1_700_000_000;
const SECRETS = [standardSecret()];
const PAYLOAD = new TextEncoder().encode('{"type":"pedido.creado"}');
const PUBLIC = '93.184.216.34';

function build(
  overrides: Partial<SendWebhookDependencies> = {},
  response: TransportResponse = { status: 200, retryAfter: null },
) {
  const ledger = new MemoryDeliveryLedger();
  const post = vi.fn(async (_request: TransportRequest) => response);
  const resolve = vi.fn(async (_host: string): Promise<readonly string[]> => [PUBLIC]);
  let ms = 0;
  const send = new SendWebhook({
    signer: standardSigner({ secrets: SECRETS }),
    transport: { post },
    resolver: { resolve },
    ledger,
    clock: { now: () => NOW },
    timer: { nowMs: () => (ms += 40) },
    random: { next: () => 0 },
    ...overrides,
  });
  const execute = (attempt = 1, url = 'https://hooks.ejemplo.test/entrada') =>
    send.execute({
      endpoint: { id: 'ep_1', url },
      message: { id: 'msg_1', payload: PAYLOAD },
      attempt,
    });
  const checkDestination = (url: string) => send.checkDestination(url);
  return { execute, checkDestination, post, resolve, ledger };
}

function sent(post: ReturnType<typeof build>['post']): TransportRequest {
  const request = post.mock.calls[0]?.[0];
  if (request === undefined) throw new Error('no se envió nada');
  return request;
}

describe('SendWebhook', () => {
  it('entrega: firma, envía a la dirección validada y registra el intento', async () => {
    const { execute, post, ledger } = build();

    const result = await execute();

    const expected: AttemptRecord = {
      messageId: 'msg_1',
      endpointId: 'ep_1',
      attempt: 1,
      at: NOW,
      deliveryClass: 'delivered',
      state: 'delivered',
      status: 200,
      problem: null,
      durationMs: 40,
      nextAt: null,
      failure: null,
    };
    expect(result).toEqual(expected);
    expect(ledger.attempts()).toEqual([expected]);
    expect(sent(post)).toMatchObject({
      url: 'https://hooks.ejemplo.test/entrada',
      address: PUBLIC,
      body: PAYLOAD,
      timeoutSeconds: 20,
    });
  });

  it('lo que envía lo verifica un receptor con el mismo secreto', async () => {
    const { execute, post } = build();

    await execute();

    const { headers, body } = sent(post);
    const verification = await standardScheme({
      secrets: SECRETS,
      clock: { now: () => NOW },
    }).verify({
      headers: Object.entries(headers),
      query: [],
      body,
    });
    expect(verification).toEqual({ outcome: 'ok', eventKey: 'standard:msg_1', timestamp: NOW });
    expect(headers['content-type']).toBe('application/json');
  });

  it('las cabeceras extra no pisan la firma, el tipo de contenido ni user-agent', async () => {
    const { execute, post } = build({
      headers: {
        'X-Origen': 'tienda',
        'Webhook-Id': 'falso',
        'Content-Type': 'text/plain',
        'User-Agent': 'otro/1.0',
      },
      contentType: 'application/cloudevents+json',
    });

    await execute();

    const { headers } = sent(post);
    expect(headers).toMatchObject({
      'x-origen': 'tienda',
      'webhook-id': 'msg_1',
      'content-type': 'application/cloudevents+json',
      'user-agent': USER_AGENT,
    });
    expect(Object.keys(headers)).toHaveLength(6);
  });

  it('por defecto el user-agent identifica al paquete', async () => {
    const { execute, post } = build();

    await execute();

    expect(sent(post).headers['user-agent']).toBe(USER_AGENT);
    expect(USER_AGENT).toMatch(/^omniwebhook\//);
  });

  it('el user-agent se reemplaza con su opción y no con las cabeceras extra', async () => {
    const { execute, post } = build({
      userAgent: 'MiTienda-Webhooks/2.1',
      headers: { 'User-Agent': 'otro/1.0' },
    });

    await execute();

    const { headers } = sent(post);
    expect(headers['user-agent']).toBe('MiTienda-Webhooks/2.1');
    expect(Object.keys(headers)).toHaveLength(5);
  });

  it.each([
    '',
    ' ',
    ' MiTienda/1.0',
    'MiTienda/1.0 ',
    'Mi\r\nX-Falsa: 1',
    'Mi\nTienda',
    'Mi\tTienda',
    'Mi\u0000',
    'Mi\u007f',
    'Tienda/ñ',
    42 as unknown as string,
  ])('rechaza el user-agent %j', (userAgent) => {
    expect(() => build({ userAgent })).toThrow(/userAgent/);
  });

  it('un fallo que se puede reintentar deja la entrega pendiente con su próximo intento', async () => {
    const { execute } = build({}, { status: 503, retryAfter: null });

    const result = await execute(2);

    expect(result).toMatchObject({
      deliveryClass: 'retryable',
      state: 'pending',
      status: 503,
      nextAt: NOW + 300,
    });
  });

  it('respeta retry-after y la variación', async () => {
    const { execute } = build({ random: { next: () => 0.5 } }, { status: 429, retryAfter: '1000' });

    const result = await execute(1);

    expect(result.nextAt).toBe(NOW + 1000 + 50);
  });

  it('usa la política de reintentos propia', async () => {
    const { execute } = build(
      { retryPolicy: { schedule: [7], jitterRatio: 0 } },
      { status: 500, retryAfter: null },
    );

    expect((await execute(1)).nextAt).toBe(NOW + 7);
    expect(await execute(2)).toMatchObject({ state: 'exhausted', nextAt: null });
  });

  it('después del último intento la entrega queda agotada', async () => {
    const { execute } = build({}, { failure: 'timeout' });

    const result = await execute(10);

    expect(result).toMatchObject({
      deliveryClass: 'retryable',
      state: 'exhausted',
      status: null,
      nextAt: null,
      failure: 'timeout',
    });
  });

  it.each(['timeout', 'network'] as const)(
    'registra por qué no hubo respuesta: %s',
    async (failure) => {
      const { execute, ledger } = build({}, { failure });

      const result = await execute();

      expect(result).toMatchObject({ deliveryClass: 'retryable', status: null, failure });
      expect(ledger.attempts()).toEqual([result]);
    },
  );

  it.each([200, 503, 404])('con respuesta %d no hay motivo de fallo', async (status) => {
    const { execute } = build({}, { status, retryAfter: null });

    expect((await execute()).failure).toBeNull();
  });

  it.each([
    [410, 'gone'],
    [404, 'rejected'],
    [302, 'rejected'],
  ] as const)('un estado %d no se reintenta: %s', async (status, state) => {
    const { execute } = build({}, { status, retryAfter: '5' });

    const result = await execute();

    expect(result).toMatchObject({ deliveryClass: state, state, status, nextAt: null });
  });

  it.each([
    ['esto no es una url', 'invalid_url'],
    ['http://hooks.ejemplo.test/entrada', 'scheme'],
    ['https://ana:clave@hooks.ejemplo.test/entrada', 'credentials'],
    ['https://127.0.0.1/entrada', 'blocked_address'],
  ] as const)('la política de URLs bloquea «%s» sin enviar nada', async (url, problem) => {
    const { execute, post } = build();

    const result = await execute(1, url);

    expect(result).toMatchObject({
      deliveryClass: 'blocked',
      state: 'blocked',
      problem,
      status: null,
      nextAt: null,
      failure: null,
    });
    expect(post).not.toHaveBeenCalled();
  });

  it.each([
    [['10.0.0.5'], 'blocked_address'],
    [[PUBLIC, '169.254.169.254'], 'blocked_address'],
    [[], 'unresolved'],
  ] as const)('bloquea un nombre que resuelve a %j', async (addresses, problem) => {
    const { execute, post } = build({ resolver: { resolve: async () => addresses } });

    const result = await execute();

    expect(result).toMatchObject({ state: 'blocked', problem, failure: null });
    expect(post).not.toHaveBeenCalled();
  });

  it('entrega a una dirección privada de una red permitida, conectando a esa dirección', async () => {
    const { execute, post } = build({
      allowedNetworks: ['192.168.0.0/16'],
      resolver: { resolve: async () => ['192.168.1.20'] },
    });

    const result = await execute();

    expect(result.state).toBe('delivered');
    expect(sent(post).address).toBe('192.168.1.20');
  });

  it('una red permitida no habilita los metadatos de la nube', async () => {
    const { execute, post } = build({
      allowedNetworks: ['0.0.0.0/0'],
      resolver: { resolve: async () => ['169.254.169.254'] },
    });

    expect(await execute()).toMatchObject({ state: 'blocked', problem: 'blocked_address' });
    expect(post).not.toHaveBeenCalled();
  });

  it('una red permitida inválida es un error de configuración al construir', () => {
    expect(() => build({ allowedNetworks: ['10.0.0.1/8'] })).toThrow(ConfigurationError);
  });

  it('con permiso expreso entrega a http', async () => {
    const { execute } = build({ allowHttp: true });

    expect((await execute(1, 'http://hooks.ejemplo.test/entrada')).state).toBe('delivered');
  });

  it('una dirección literal no se resuelve', async () => {
    const { execute, resolve, post } = build();

    await execute(1, 'https://93.184.216.34/entrada');

    expect(resolve).not.toHaveBeenCalled();
    expect(sent(post).address).toBe(PUBLIC);
  });

  it('si la resolución falla, cuenta como error de red y se reintenta', async () => {
    const { execute, post } = build({
      resolver: { resolve: () => Promise.reject(new Error('SERVFAIL')) },
    });

    const result = await execute();

    expect(result).toMatchObject({
      deliveryClass: 'retryable',
      state: 'pending',
      problem: null,
      nextAt: NOW + 5,
      failure: 'network',
    });
    expect(post).not.toHaveBeenCalled();
  });

  it('si el transporte lanza, cuenta como error de red', async () => {
    const { execute } = build({
      transport: { post: () => Promise.reject(new Error('ECONNRESET')) },
    });

    expect(await execute()).toMatchObject({
      deliveryClass: 'retryable',
      state: 'pending',
      failure: 'network',
    });
  });

  it('el registro nunca guarda la URL de destino', async () => {
    const { execute, ledger } = build();

    await execute(1, 'https://hooks.ejemplo.test/entrada?token=secreto');

    expect(JSON.stringify(ledger.attempts())).not.toContain('ejemplo.test');
  });

  it('sin secretos no envía: es un error de configuración', async () => {
    const { execute, post, ledger } = build({ signer: standardSigner({ secrets: [] }) });

    await expect(execute()).rejects.toThrow(ConfigurationError);
    expect(post).not.toHaveBeenCalled();
    expect(ledger.attempts()).toEqual([]);
  });

  it('un payload del tamaño máximo se envía', async () => {
    const { execute, post } = build({ maxPayloadBytes: PAYLOAD.byteLength });

    expect((await execute()).state).toBe('delivered');
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('un payload más grande que el máximo no se firma, no se envía ni se registra', async () => {
    const sign = vi.fn();
    const { execute, post, ledger } = build({
      maxPayloadBytes: PAYLOAD.byteLength - 1,
      signer: { sign },
    });

    await expect(execute()).rejects.toThrow(ConfigurationError);
    expect(sign).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
    expect(ledger.attempts()).toEqual([]);
  });

  it('por defecto el máximo es de 256 KiB', async () => {
    const { post } = build();
    const send = (bytes: number) =>
      new SendWebhook({
        signer: standardSigner({ secrets: SECRETS }),
        transport: { post },
        resolver: { resolve: async () => [PUBLIC] },
        ledger: new MemoryDeliveryLedger(),
        clock: { now: () => NOW },
        timer: { nowMs: () => 0 },
        random: { next: () => 0 },
      }).execute({
        endpoint: { id: 'ep_1', url: 'https://hooks.ejemplo.test/entrada' },
        message: { id: 'msg_1', payload: new Uint8Array(bytes) },
        attempt: 1,
      });

    expect((await send(262_144)).state).toBe('delivered');
    await expect(send(262_145)).rejects.toThrow(/262144/);
  });

  it.each([0, -1, 1.5])('rechaza el número de intento %s', async (attempt) => {
    const { execute } = build();

    await expect(execute(attempt)).rejects.toThrow(/attempt/);
  });

  it('un tiempo de espera con decimales llega al transporte', async () => {
    const { execute, post } = build({ timeoutSeconds: 2.5 });

    expect((await execute()).state).toBe('delivered');
    expect(sent(post).timeoutSeconds).toBe(2.5);
  });

  it.each([
    ['timeoutSeconds', { timeoutSeconds: 0 }],
    ['timeoutSeconds', { timeoutSeconds: -2.5 }],
    ['timeoutSeconds', { timeoutSeconds: Number.NaN }],
    ['timeoutSeconds', { timeoutSeconds: Number.POSITIVE_INFINITY }],
    ['timeoutSeconds', { timeoutSeconds: true as unknown as number }],
    ['maxPayloadBytes', { maxPayloadBytes: 0 }],
    ['schedule', { retryPolicy: { schedule: [5, -1] } }],
    ['schedule', { retryPolicy: { schedule: [1.5] } }],
    ['maxDelaySeconds', { retryPolicy: { maxDelaySeconds: 0 } }],
    ['jitterRatio', { retryPolicy: { jitterRatio: -0.1 } }],
    ['jitterRatio', { retryPolicy: { jitterRatio: Number.NaN } }],
  ])('rechaza un %s inválido al construirse', (name, overrides) => {
    expect(() => build(overrides)).toThrow(new RegExp(name));
  });
});

describe('SendWebhook.checkDestination', () => {
  const resolving = (addresses: readonly string[]) =>
    vi.fn(async (_host: string): Promise<readonly string[]> => addresses);

  const urls = loadVector<{
    name: string;
    url: string;
    allow_http: boolean;
    allowed_networks: string[];
    resolved: string[];
    expected: { result: string };
  }>('entregar/url');

  it.each(urls.cases.map((c) => [c.name, c] as const))('vector de url: %s', async (_name, c) => {
    const { checkDestination, post } = build({
      allowHttp: c.allow_http,
      allowedNetworks: c.allowed_networks,
      resolver: { resolve: resolving(c.resolved) },
    });

    expect(await checkDestination(c.url)).toBe(c.expected.result);
    expect(post).not.toHaveBeenCalled();
  });

  const addresses = loadVector<{ name: string; address: string; expected: { blocked: boolean } }>(
    'entregar/direcciones',
  );

  it.each(addresses.cases.map((c) => [c.name, c] as const))(
    'vector de direcciones: %s',
    async (_name, c) => {
      const resolve = resolving([c.address]);
      const { checkDestination } = build({ resolver: { resolve } });

      expect(await checkDestination('https://hooks.ejemplo.test/entrada')).toBe(
        c.expected.blocked ? 'blocked_address' : 'allowed',
      );
      expect(resolve).toHaveBeenCalledWith('hooks.ejemplo.test');
    },
  );

  it('una dirección literal no se resuelve', async () => {
    const resolve = resolving(['10.0.0.1']);
    const { checkDestination } = build({ resolver: { resolve } });

    expect(await checkDestination(`https://${PUBLIC}/entrada`)).toBe('allowed');
    expect(await checkDestination('https://[::1]/entrada')).toBe('blocked_address');
    expect(resolve).not.toHaveBeenCalled();
  });

  it('una URL que no pasa no llega a resolverse', async () => {
    const { checkDestination, resolve } = build();

    expect(await checkDestination('http://hooks.ejemplo.test/entrada')).toBe('scheme');
    expect(resolve).not.toHaveBeenCalled();
  });

  it('si el resolver falla, propaga su error', async () => {
    const { checkDestination } = build({
      resolver: { resolve: () => Promise.reject(new Error('SERVFAIL')) },
    });

    await expect(checkDestination('https://hooks.ejemplo.test/entrada')).rejects.toThrow(
      'SERVFAIL',
    );
  });
});
