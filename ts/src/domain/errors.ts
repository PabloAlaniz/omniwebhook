/**
 * Error de configuración: lo lanza un constructor cuando recibe una opción inválida, y
 * `SendWebhook.execute` cuando el mensaje no se puede enviar por un error de quien integra.
 * Nunca lo provoca un pedido entrante; eso siempre termina en un resultado tipado.
 */
export class ConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigurationError';
  }
}

/** Devuelve `value` si es un entero mayor que cero; si no, lanza `ConfigurationError`. */
export function positiveInteger(name: string, value: number): number {
  if (!Number.isInteger(value) || value <= 0) {
    throw new ConfigurationError(`${name} tiene que ser un entero mayor que cero`);
  }
  return value;
}

/**
 * Devuelve `value` si es un número finito mayor que cero, con decimales o sin; si no, lanza
 * `ConfigurationError`.
 */
export function positiveNumber(name: string, value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new ConfigurationError(`${name} tiene que ser un número finito mayor que cero`);
  }
  return value;
}
