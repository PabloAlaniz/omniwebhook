/** Qué devolvió el almacén al pedir la reserva de un evento (sección 6.1). */
export type ClaimOutcome = 'claimed' | 'in_progress' | 'duplicate';

/** Cuánto dura una reserva, en segundos, si no se indica otro plazo. */
export const DEFAULT_LEASE_SECONDS = 300;
/** Cuánto se recuerda un evento ya procesado, en segundos, por defecto: siete días. */
export const DEFAULT_RETENTION_SECONDS = 604_800;
