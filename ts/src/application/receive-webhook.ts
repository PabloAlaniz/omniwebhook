import { ConfigurationError, positiveInteger } from '../domain/errors';
import type { IncomingRequest } from '../domain/incoming-request';
import { DEFAULT_MAX_BODY_BYTES } from '../domain/reception';
import { DEFAULT_LEASE_SECONDS, DEFAULT_RETENTION_SECONDS } from '../domain/reservation';
import type { Rejected } from '../domain/verification';
import type {
  Clock,
  IdempotencyStore,
  PayloadSchema,
  ReceptionObserver,
  Timer,
  TokenGenerator,
  Verifier,
} from './ports';

/** Lo que recibe la función que procesa el evento: sólo existe si el pedido se verificó. */
export interface VerifiedEvent {
  readonly eventKey: string;
  readonly timestamp: number | null;
  readonly request: IncomingRequest;
}

/** Un evento verificado cuyo payload, además, pasó por el validador. */
export interface ValidatedEvent<T> extends VerifiedEvent {
  /** El payload tal como lo devolvió el validador. */
  readonly payload: T;
}

/** El evento que recibe quien procesa: con payload sólo si se configuró un validador. */
export type ReceivedEvent<T> = [T] extends [never] ? VerifiedEvent : ValidatedEvent<T>;

/**
 * La función que procesa el evento. Corre sólo si el pedido se verificó y el evento quedó
 * reservado. Si lanza, la recepción termina en `failed` y la reserva se libera.
 */
export type EventHandler<T = never> = (event: ReceivedEvent<T>) => void | Promise<void>;

/**
 * Cómo terminó una recepción (sección 6.2). `outcome` dice qué pasó; salvo en `too_large` y en
 * los rechazos de la verificación, viene la clave del evento. `failed` trae el error que lanzó
 * la función que procesa.
 */
export type Reception =
  | { readonly outcome: 'ok' | 'duplicate' | 'in_progress'; readonly eventKey: string }
  | { readonly outcome: 'failed'; readonly eventKey: string; readonly error: unknown }
  | { readonly outcome: 'too_large' }
  | {
      readonly outcome: 'unprocessable';
      readonly eventKey: string;
      /** Por qué el validador rechazó el payload. */
      readonly issues: ReadonlyArray<unknown>;
    }
  | Rejected;

/** Lo que necesita `ReceiveWebhook`: los puertos y las opciones de la recepción. */
export interface ReceiveWebhookDependencies<T = never> {
  /** El esquema de firma del emisor: comprueba el origen de cada pedido. */
  readonly verifier: Verifier;
  /** El almacén de reservas: recuerda qué eventos ya se procesaron. */
  readonly store: IdempotencyStore;
  /** La hora, en segundos, para los plazos de las reservas. */
  readonly clock: Clock;
  /** Genera el token de cada reserva. */
  readonly tokens: TokenGenerator;
  /**
   * Cuánto dura una reserva, en segundos. Tiene que ser más de lo que puede tardar el
   * procesamiento: una vez vencida, otro proceso puede tomar el evento. Por defecto, 300.
   */
  readonly leaseSeconds?: number;
  /**
   * Cuánto se recuerda un evento ya procesado, en segundos. Tiene que cubrir la ventana en la
   * que el emisor reintenta. Por defecto, 604 800 (siete días).
   */
  readonly retentionSeconds?: number;
  /**
   * El tamaño máximo del cuerpo, en bytes. Uno más grande termina en `too_large` sin
   * verificarse. Por defecto, 1 048 576 (1 MiB).
   */
  readonly maxBodyBytes?: number;
  /** Reemplaza la clave del evento por una propia, calculada del pedido ya verificado. */
  readonly eventKey?: (event: VerifiedEvent) => string;
  /** Recibe el resultado y la duración de cada recepción (sección 6.4). Necesita `timer`. */
  readonly observer?: ReceptionObserver;
  /** Mide la duración que recibe `observer`. */
  readonly timer?: Timer;
  /**
   * Valida el payload después de verificar y antes de reservar. Uno que no es JSON o que el
   * validador rechaza termina en `unprocessable`, sin escribir en el almacén.
   */
  readonly payload?: PayloadSchema<T>;
}

/** Interpreta el cuerpo como JSON estricto en UTF-8 (sección 6.2). */
function parseJson(body: Uint8Array): { readonly value: unknown } | null {
  try {
    // Con `ignoreBOM` la marca de orden de bytes queda en el texto y deja de ser JSON.
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body);
    return { value: JSON.parse(text) };
  } catch {
    return null;
  }
}

/**
 * Recibir un webhook (sección 6.2): acotar el tamaño, verificar, reservar, procesar y completar. Si el
 * procesamiento falla, la reserva se libera para que el reintento del emisor funcione.
 */
export class ReceiveWebhook<T = never> {
  private readonly leaseSeconds: number;
  private readonly retentionSeconds: number;
  private readonly maxBodyBytes: number;

  constructor(private readonly deps: ReceiveWebhookDependencies<T>) {
    this.leaseSeconds = positiveInteger('leaseSeconds', deps.leaseSeconds ?? DEFAULT_LEASE_SECONDS);
    this.retentionSeconds = positiveInteger(
      'retentionSeconds',
      deps.retentionSeconds ?? DEFAULT_RETENTION_SECONDS,
    );
    this.maxBodyBytes = positiveInteger(
      'maxBodyBytes',
      deps.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES,
    );
    if (deps.observer !== undefined && deps.timer === undefined) {
      throw new ConfigurationError('observer necesita timer para medir la duración');
    }
  }

  /**
   * Recibe un pedido y devuelve cómo terminó. `handler` corre sólo si el pedido se verificó y el
   * evento quedó reservado; cuando termina sin lanzar, se le pide al almacén que lo dé por
   * procesado. Si la reserva ya había vencido y otro proceso la tomó, eso no se aplica, y el
   * resultado es `ok` igual.
   *
   * Un pedido inválido no lanza, y un `handler` que lanza tampoco: termina en `failed`, con el
   * error adjunto. Un error del almacén de reservas sí se propaga.
   */
  async execute(request: IncomingRequest, handler: EventHandler<T>): Promise<Reception> {
    const { observer, timer } = this.deps;
    if (observer === undefined || timer === undefined) return this.receive(request, handler);

    const startedMs = timer.nowMs();
    const reception = await this.receive(request, handler);
    try {
      observer.onReception({
        outcome: reception.outcome,
        eventKey: 'eventKey' in reception ? reception.eventKey : null,
        durationMs: timer.nowMs() - startedMs,
      });
    } catch {
      // Una falla al medir no cambia el resultado de la recepción.
    }
    return reception;
  }

  private async receive(request: IncomingRequest, handler: EventHandler<T>): Promise<Reception> {
    const { verifier, store, clock, tokens } = this.deps;

    // Antes que la firma: un pedido sin autenticar no elige cuánto trabajo cuesta rechazarlo.
    if (request.body.byteLength > this.maxBodyBytes) return { outcome: 'too_large' };

    const verification = await verifier.verify(request);
    if (verification.outcome !== 'ok') return verification;

    const verified = this.eventOf(request, verification.eventKey, verification.timestamp);
    const key = verified.eventKey;

    // Después de verificar, porque un cuerpo sin autenticar no se interpreta; antes de
    // reservar, porque un payload inválido no tiene nada que escribir en el almacén.
    let event = verified as ReceivedEvent<T>;
    if (this.deps.payload !== undefined) {
      const parsed = parseJson(request.body);
      if (parsed === null) {
        return {
          outcome: 'unprocessable',
          eventKey: key,
          issues: [{ message: 'el cuerpo no es JSON' }],
        };
      }
      const result = await this.deps.payload['~standard'].validate(parsed.value);
      if (result.issues !== undefined) {
        return { outcome: 'unprocessable', eventKey: key, issues: result.issues };
      }
      event = { ...verified, payload: result.value } as ReceivedEvent<T>;
    }
    const token = tokens.next();

    const claim = await store.claim({
      key,
      token,
      now: clock.now(),
      leaseSeconds: this.leaseSeconds,
    });
    if (claim !== 'claimed') return { outcome: claim, eventKey: key };

    try {
      await handler(event);
    } catch (error) {
      await store.release({ key, token });
      return { outcome: 'failed', eventKey: key, error };
    }

    await store.complete({ key, token, now: clock.now(), retentionSeconds: this.retentionSeconds });
    return { outcome: 'ok', eventKey: key };
  }

  private eventOf(
    request: IncomingRequest,
    eventKey: string,
    timestamp: number | null,
  ): VerifiedEvent {
    const event = { eventKey, timestamp, request };
    return this.deps.eventKey ? { ...event, eventKey: this.deps.eventKey(event) } : event;
  }
}
