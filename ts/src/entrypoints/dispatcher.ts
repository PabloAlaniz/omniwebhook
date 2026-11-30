import { systemClock } from '../adapters/clock/system-clock';
import { randomTokens } from '../adapters/tokens/random-tokens';
import { DispatchDue, type DispatchDueDependencies } from '../application/dispatch-due';
import type { Clock, TokenGenerator } from '../application/ports';

/** Las opciones de `createDispatcher`: las de `DispatchDue`, con reloj y tokens opcionales. */
export interface DispatcherOptions extends Omit<DispatchDueDependencies, 'clock' | 'tokens'> {
  /** La hora, en segundos, para saber qué venció. Por defecto, el reloj del sistema. */
  readonly clock?: Clock;
  /** Genera el token con el que se toma cada tanda. Por defecto, tokens aleatorios. */
  readonly tokens?: TokenGenerator;
}

/**
 * Arma el despacho de la bandeja de salida (sección 8.5) con el reloj del sistema y tokens
 * aleatorios por defecto. Devuelve un `DispatchDue`: cada llamada a `execute` despacha una tanda.
 *
 * Lanza `ConfigurationError` si `limit`, `leaseSeconds` o un valor de `health.policy` no es un
 * entero mayor que cero.
 *
 * @example
 * ```ts
 * import { createDispatcher, PostgresOutbox } from 'omniwebhook';
 *
 * const despacho = createDispatcher({
 *   outbox: new PostgresOutbox(pool),
 *   endpoints: { resolve: async (id) => db.destinoHabilitado(id) }, // { url } o null
 *   sender: send, // lo que devuelve createNodeSender
 * });
 *
 * const tanda = await despacho.execute();
 * ```
 */
export function createDispatcher(options: DispatcherOptions): DispatchDue {
  return new DispatchDue({
    ...options,
    clock: options.clock ?? systemClock,
    tokens: options.tokens ?? randomTokens,
  });
}
