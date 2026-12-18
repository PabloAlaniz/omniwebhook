import { systemClock } from '../adapters/clock/system-clock';
import { fetchTransport } from '../adapters/transport/fetch';
import type { Clock, HttpTransport, RandomSource, Timer } from '../application/ports';
import { SendWebhook, type SendWebhookDependencies } from '../application/send-webhook';

/**
 * Las opciones de `createSender`: las de `SendWebhook`, con el transporte, el reloj, el medidor
 * de tiempo y el azar opcionales. Son obligatorias `signer`, `ledger` y `resolver`.
 */
export interface SenderOptions
  extends Omit<SendWebhookDependencies, 'clock' | 'timer' | 'random' | 'transport'> {
  /**
   * Hace el POST. Por defecto, el transporte sobre la API Fetch (`fetchTransport`); con
   * `createNodeSender`, el de Node (`nodeTransport`).
   */
  readonly transport?: HttpTransport;
  /** La hora, en segundos. Por defecto, el reloj del sistema. */
  readonly clock?: Clock;
  /** Mide cuánto tardó el intento. Por defecto, `Date.now()`. */
  readonly timer?: Timer;
  /** De dónde sale la variación de los reintentos. Por defecto, `Math.random()`. */
  readonly random?: RandomSource;
}

/**
 * Arma el caso de uso de envío con el reloj del sistema y, si no se indica otro, el
 * transporte sobre la API Fetch. Devuelve un `SendWebhook`: cada llamada a `execute` hace un
 * intento.
 *
 * El transporte sobre la API Fetch no puede fijar la dirección validada: donde haya sockets
 * conviene `createNodeSender`.
 *
 * Lanza `ConfigurationError` si `timeoutSeconds` no es un número finito mayor que cero, si
 * `maxPayloadBytes` no es un entero mayor que cero, si `retryPolicy` no es válida, si alguna de
 * las `allowedNetworks` no tiene la forma de la sección 8.1 o si `userAgent` no sirve como valor
 * de cabecera.
 *
 * @example
 * ```ts
 * import { createSender, dohResolver } from 'omniwebhook';
 * import { standardSigner } from 'omniwebhook/standard';
 *
 * const send = createSender({
 *   signer: standardSigner({ secrets: [secreto] }),
 *   ledger,
 *   resolver: dohResolver(),
 * });
 * ```
 */
export function createSender(options: SenderOptions): SendWebhook {
  return new SendWebhook({
    ...options,
    transport: options.transport ?? fetchTransport(),
    clock: options.clock ?? systemClock,
    timer: options.timer ?? { nowMs: () => Date.now() },
    random: options.random ?? { next: () => Math.random() },
  });
}
