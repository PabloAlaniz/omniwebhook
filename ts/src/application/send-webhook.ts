import { type AttemptOutcome, classifyDelivery, stateAfter } from '../domain/delivery';
import {
  type DestinationProblem,
  type DestinationVerdict,
  inspectDestination,
  selectAddress,
} from '../domain/destination';
import { ConfigurationError, positiveInteger, positiveNumber } from '../domain/errors';
import { type AllowedNetworks, allowedNetworks } from '../domain/ip-address';
import { DEFAULT_MAX_PAYLOAD_BYTES } from '../domain/message';
import { USER_AGENT } from '../domain/package-version';
import { checkRetryPolicy, nextAttempt, type RetryPolicy } from '../domain/retry';
import type {
  AttemptRecord,
  Clock,
  DeliveryLedger,
  DnsResolver,
  HttpTransport,
  MessageSigner,
  RandomSource,
  Timer,
} from './ports';

/** El tiempo de espera de un intento, en segundos, si no se indica otro. */
export const DEFAULT_TIMEOUT_SECONDS = 20;
/** El tipo de contenido del envío si no se indica otro. */
export const DEFAULT_CONTENT_TYPE = 'application/json';

// Caracteres ASCII visibles y espacios, sin espacios en los bordes: nada que corte la cabecera.
const HEADER_VALUE = /^[\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?$/;

function userAgent(value: string): string {
  if (typeof value !== 'string' || !HEADER_VALUE.test(value)) {
    throw new ConfigurationError(
      'userAgent tiene que ser un texto no vacío de caracteres ASCII visibles y espacios, sin ' +
        'espacios en los bordes ni saltos de línea',
    );
  }
  return value;
}

/** Un destino: a dónde se entrega. */
export interface Endpoint {
  /** Cómo llama al destino quien integra. Es lo que queda en el registro, en lugar de la URL. */
  readonly id: string;
  /** La URL a la que se envía. Tiene que pasar la política de URLs de destino (sección 8.1). */
  readonly url: string;
  /**
   * El firmante de este destino. Si viene, el mensaje se firma con él y no con el del emisor
   * (sección 7). Por defecto se usa el del emisor.
   */
  readonly signer?: MessageSigner;
}

/** Un intento a hacer: un mensaje, su destino y el número de intento. */
export interface Delivery {
  /** El destino. */
  readonly endpoint: Endpoint;
  /** El mismo `id` en todos los intentos de un mensaje. */
  readonly message: { readonly id: string; readonly payload: Uint8Array };
  /** El número de este intento. El primero es el 1. */
  readonly attempt: number;
}

/** Lo que necesita `SendWebhook`: los puertos y las opciones del envío. */
export interface SendWebhookDependencies {
  /** Firma cada intento. */
  readonly signer: MessageSigner;
  /** Hace el POST. */
  readonly transport: HttpTransport;
  /** Resuelve el nombre del destino, para validar las direcciones a las que apunta. */
  readonly resolver: DnsResolver;
  /** Dónde se registra cada intento. */
  readonly ledger: DeliveryLedger;
  /** La hora, en segundos: es la marca de tiempo de la firma y el `at` del registro. */
  readonly clock: Clock;
  /** Mide cuánto tardó el intento. */
  readonly timer: Timer;
  /** De dónde sale la variación de los reintentos. */
  readonly random: RandomSource;
  /** La política de reintentos. Por defecto, diez intentos con las esperas de la sección 8.3. */
  readonly retryPolicy?: RetryPolicy;
  /** Permite destinos `http`. Por defecto sólo se entrega a `https`. */
  readonly allowHttp?: boolean;
  /**
   * Redes, como `192.168.0.0/16`, a las que se permite entregar aunque estén en un rango
   * bloqueado. Por defecto ninguna. Los servicios de metadatos de las nubes no se permiten nunca.
   */
  readonly allowedNetworks?: readonly string[];
  /**
   * El tiempo de espera del intento completo, en segundos. Acepta decimales, como `2.5`. Por
   * defecto, 20.
   */
  readonly timeoutSeconds?: number;
  /** El valor de la cabecera `content-type`. Por defecto, `application/json`. */
  readonly contentType?: string;
  /**
   * El tamaño máximo del payload, en bytes. Uno más grande no se envía: `execute` lanza. Por
   * defecto, 262 144 (256 KiB).
   */
  readonly maxPayloadBytes?: number;
  /** Cabeceras extra. No pueden pisar las de la firma, el tipo de contenido ni `user-agent`. */
  readonly headers?: Readonly<Record<string, string>>;
  /**
   * El valor de la cabecera `user-agent`: un texto no vacío de caracteres ASCII visibles y
   * espacios, sin espacios en los bordes. Por defecto, `USER_AGENT`, que identifica al paquete y su
   * versión.
   */
  readonly userAgent?: string;
}

/** El resultado de un intento. Es lo mismo que se guarda en el registro. */
export type DeliveryResult = AttemptRecord;

interface Attempted {
  readonly outcome: AttemptOutcome;
  readonly retryAfter: string | null;
  readonly problem: DestinationProblem | null;
}

/**
 * Hacer un intento de entrega (sección 8): firmar, validar el destino, enviar, clasificar
 * y decir cuándo corresponde el próximo intento. No programa el reintento: eso lo hace
 * quien integra, llamando de nuevo con `attempt + 1` cuando llegue `nextAt`.
 */
export class SendWebhook {
  private readonly timeoutSeconds: number;
  private readonly maxPayloadBytes: number;
  private readonly baseHeaders: Readonly<Record<string, string>>;
  private readonly allowed: AllowedNetworks;

  constructor(private readonly deps: SendWebhookDependencies) {
    // Los nombres van en minúsculas para que una cabecera extra no conviva con la firma.
    this.baseHeaders = {
      ...Object.fromEntries(
        Object.entries(deps.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]),
      ),
      'content-type': deps.contentType ?? DEFAULT_CONTENT_TYPE,
      'user-agent': userAgent(deps.userAgent ?? USER_AGENT),
    };
    this.maxPayloadBytes = positiveInteger(
      'maxPayloadBytes',
      deps.maxPayloadBytes ?? DEFAULT_MAX_PAYLOAD_BYTES,
    );
    this.timeoutSeconds = positiveNumber(
      'timeoutSeconds',
      deps.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS,
    );
    checkRetryPolicy(deps.retryPolicy ?? {});
    this.allowed = allowedNetworks(deps.allowedNetworks ?? []);
  }

  /**
   * Hace un intento y devuelve lo que quedó en el registro. Un destino que falla, o que la
   * política de URLs rechaza, no lanza: queda dicho en `state`.
   *
   * Lanza `ConfigurationError` si `attempt` no es un entero mayor que cero, si el payload supera
   * el máximo o si el mensaje no se puede firmar. En esos casos no se envía ni se registra nada.
   */
  async execute(delivery: Delivery): Promise<DeliveryResult> {
    const { clock, timer, random, ledger } = this.deps;
    const attempt = positiveInteger('attempt', delivery.attempt);
    if (delivery.message.payload.byteLength > this.maxPayloadBytes) {
      throw new ConfigurationError(
        `el payload supera el máximo de ${this.maxPayloadBytes} bytes: no se envía`,
      );
    }

    const at = clock.now();
    const startedMs = timer.nowMs();
    const { outcome, retryAfter, problem } = await this.attempt(delivery, at);
    const durationMs = timer.nowMs() - startedMs;

    const deliveryClass = classifyDelivery(outcome);
    const next =
      deliveryClass === 'retryable'
        ? nextAttempt({
            attempt,
            now: clock.now(),
            random: random.next(),
            retryAfter,
            ...(this.deps.retryPolicy === undefined ? {} : { policy: this.deps.retryPolicy }),
          })
        : null;
    const nextAt = next !== null && !next.exhausted ? next.nextAt : null;

    const record: AttemptRecord = {
      messageId: delivery.message.id,
      endpointId: delivery.endpoint.id,
      attempt,
      at,
      deliveryClass,
      state: stateAfter(deliveryClass, nextAt !== null),
      status: 'status' in outcome ? outcome.status : null,
      problem,
      durationMs,
      nextAt,
      // Un intento bloqueado no lleva motivo del fallo: ya lo dicen su clase y `problem`.
      failure: 'failure' in outcome && outcome.failure !== 'blocked' ? outcome.failure : null,
    };
    await ledger.record(record);
    return record;
  }

  /**
   * Revisa un destino con la política de URLs completa (sección 8.1), sin enviar nada. Usa lo
   * mismo que cada intento: este `resolver`, `allowHttp` y `allowedNetworks`. Una IP literal no se
   * resuelve. Devuelve `allowed` o el motivo del rechazo, como `scheme` o `blocked_address`.
   *
   * Sirve para rechazar una URL cuando se registra. No reemplaza la revisión de cada intento: el
   * nombre puede resolver a otra dirección más adelante.
   *
   * Si el resolver falla, la promesa se rechaza con su error: un fallo de resolución no es un
   * veredicto.
   */
  async checkDestination(url: string): Promise<DestinationVerdict> {
    const inspected = inspectDestination(url, { allowHttp: this.deps.allowHttp === true });
    if (typeof inspected === 'string') return inspected;
    const addresses =
      inspected.literalAddress === null
        ? await this.deps.resolver.resolve(inspected.host)
        : [inspected.literalAddress];
    const selected = selectAddress(addresses, this.allowed);
    return typeof selected === 'string' ? selected : 'allowed';
  }

  private async attempt({ endpoint, message }: Delivery, at: number): Promise<Attempted> {
    const { transport, resolver } = this.deps;

    // El firmante del destino, si trae uno, gana sobre el del emisor.
    const signer = endpoint.signer ?? this.deps.signer;
    const signing = await signer.sign({
      id: message.id,
      timestamp: at,
      payload: message.payload,
      endpointId: endpoint.id,
    });
    if (signing.outcome !== 'signed') {
      throw new ConfigurationError(`no se puede firmar el mensaje: ${signing.outcome}`);
    }

    const blocked = (problem: DestinationProblem): Attempted => ({
      outcome: { failure: 'blocked' },
      retryAfter: null,
      problem,
    });
    const networkFailure: Attempted = {
      outcome: { failure: 'network' },
      retryAfter: null,
      problem: null,
    };

    const inspected = inspectDestination(endpoint.url, { allowHttp: this.deps.allowHttp === true });
    if (typeof inspected === 'string') return blocked(inspected);

    let addresses: readonly string[];
    if (inspected.literalAddress !== null) {
      addresses = [inspected.literalAddress];
    } else {
      try {
        addresses = await resolver.resolve(inspected.host);
      } catch {
        return networkFailure;
      }
    }
    const selected = selectAddress(addresses, this.allowed);
    if (typeof selected === 'string') return blocked(selected);

    try {
      const response = await transport.post({
        url: endpoint.url,
        address: selected.address,
        headers: { ...this.baseHeaders, ...signing.headers },
        body: message.payload,
        timeoutSeconds: this.timeoutSeconds,
      });
      return 'status' in response
        ? { outcome: { status: response.status }, retryAfter: response.retryAfter, problem: null }
        : { outcome: { failure: response.failure }, retryAfter: null, problem: null };
    } catch {
      return networkFailure;
    }
  }
}
