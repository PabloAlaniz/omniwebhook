/**
 * Los secretos de prueba se arman al correr: ninguno queda escrito con la forma de uno real.
 *
 * Un texto `whsec_…` literal en el repositorio dispara los detectores de secretos, aunque sea
 * inventado. Esta función da el mismo valor sin dejarlo escrito.
 */

/** El texto del que sale el secreto que usan los vectores de conformidad. */
export const VECTORS_SECRET_TEXT = 'omniwebhook-secreto-sintetico-01';

/** Un secreto sintético con la forma de Standard Webhooks: `whsec_` más `text` en base64. */
export function standardSecret(text: string = VECTORS_SECRET_TEXT): string {
  return `whsec_${btoa(text)}`;
}
