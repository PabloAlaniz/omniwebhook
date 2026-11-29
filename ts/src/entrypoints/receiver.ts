import { systemClock } from '../adapters/clock/system-clock';
import { randomTokens } from '../adapters/tokens/random-tokens';
import type { Clock, Timer, TokenGenerator } from '../application/ports';
import { ReceiveWebhook, type ReceiveWebhookDependencies } from '../application/receive-webhook';

/**
 * Las opciones de `createReceiver`: las de `ReceiveWebhook`, con el reloj, los tokens y el
 * medidor de tiempo opcionales. Sólo `verifier` y `store` son obligatorias.
 */
export interface ReceiverOptions<T = never>
  extends Omit<ReceiveWebhookDependencies<T>, 'clock' | 'tokens' | 'timer'> {
  /** Mide la duración que recibe `observer`. Por defecto, `Date.now()`. */
  readonly timer?: Timer;
  /** La hora, en segundos, para los plazos de las reservas. Por defecto, el reloj del sistema. */
  readonly clock?: Clock;
  /** Genera el token de cada reserva. Por defecto, tokens aleatorios. */
  readonly tokens?: TokenGenerator;
}

/**
 * Arma el caso de uso de recepción con el reloj del sistema y tokens aleatorios por defecto.
 * Devuelve un `ReceiveWebhook`: cada llamada a `execute` recibe un pedido.
 *
 * Lanza `ConfigurationError` si `leaseSeconds`, `retentionSeconds` o `maxBodyBytes` no es un
 * entero mayor que cero.
 *
 * @example
 * ```ts
 * import { createReceiver, MemoryIdempotencyStore, stripeScheme } from 'omniwebhook';
 *
 * const receive = createReceiver({
 *   verifier: stripeScheme({ secrets: [process.env.WEBHOOK_SECRET ?? ''] }),
 *   store: new MemoryIdempotencyStore(),
 * });
 *
 * const reception = await receive.execute(pedido, (event) => {
 *   console.log(`procesado ${event.eventKey}`);
 * });
 * ```
 */
export function createReceiver<T = never>(options: ReceiverOptions<T>): ReceiveWebhook<T> {
  return new ReceiveWebhook<T>({
    ...options,
    clock: options.clock ?? systemClock,
    tokens: options.tokens ?? randomTokens,
    timer: options.timer ?? { nowMs: () => Date.now() },
  });
}
