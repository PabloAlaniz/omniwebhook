/** Por qué se rechazó un pedido (sección 4). El orden es el de las comprobaciones. */
export type Rejection =
  | 'unconfigured'
  | 'missing'
  | 'ambiguous'
  | 'malformed'
  | 'invalid'
  | 'stale';

/** Un pedido cuyo origen se comprobó. */
export interface Verified {
  /** Siempre `ok`. */
  readonly outcome: 'ok';
  /** La clave que identifica al evento para no procesarlo dos veces. */
  readonly eventKey: string;
  /** La marca de tiempo firmada, en segundos; `null` si el esquema no lleva una. */
  readonly timestamp: number | null;
}

/** Un pedido rechazado. */
export interface Rejected {
  /** Por qué se rechazó. */
  readonly outcome: Rejection;
}

/** El resultado de verificar un pedido (sección 4): se comprobó su origen, o por qué se rechaza. */
export type Verification = Verified | Rejected;

export function rejected(outcome: Rejection): Rejected {
  return { outcome };
}
