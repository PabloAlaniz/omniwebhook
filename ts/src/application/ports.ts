import type { DeliveryClass, DeliveryState } from '../domain/delivery';
import type { DestinationProblem } from '../domain/destination';
import type { FailureSummary } from '../domain/endpoint-health';
import type { IncomingRequest } from '../domain/incoming-request';
import type { OutgoingMessage, Signing } from '../domain/message';
import type { ReceptionOutcome } from '../domain/reception';
import type { ClaimOutcome } from '../domain/reservation';
import type { Verification } from '../domain/verification';

/** Comprueba el origen de un pedido entrante. Cada esquema de firma es un adaptador de este puerto. */
export interface Verifier {
  /**
   * Devuelve `ok` con la clave del evento, o por qué se rechaza el pedido (sección 4). Un pedido
   * inválido no lanza: termina en un resultado.
   */
  verify(request: IncomingRequest): Promise<Verification>;
}

/** Firma un mensaje a emitir. El formato estándar es un adaptador de este puerto. */
export interface MessageSigner {
  /**
   * Devuelve `signed` con las cabeceras que lleva el envío, o el problema que impide firmar. Un
   * mensaje inválido no lanza: termina en un resultado.
   */
  sign(message: OutgoingMessage): Promise<Signing>;
}

/** El tiempo actual, en segundos desde la época Unix. */
export interface Clock {
  /** La hora actual, en segundos enteros desde la época Unix. */
  now(): number;
}

/** Genera el identificador con el que un proceso marca sus reservas. */
export interface TokenGenerator {
  /** Un token nuevo, distinto en cada llamada. */
  next(): string;
}

/** Lo que se le pide al almacén para reservar un evento (sección 6.1). */
export interface ClaimRequest {
  /** La clave del evento. */
  readonly key: string;
  /** El token de quien reserva. Es el que hay que presentar después para completar o liberar. */
  readonly token: string;
  /** La hora actual, en segundos. */
  readonly now: number;
  /** Cuánto dura la reserva, en segundos. Una vez vencida, otro proceso puede tomar el evento. */
  readonly leaseSeconds: number;
}

/** Lo que se le pide al almacén para dar por procesado un evento reservado (sección 6.1). */
export interface CompleteRequest {
  /** La clave del evento. */
  readonly key: string;
  /** El token con el que se hizo la reserva. */
  readonly token: string;
  /** La hora actual, en segundos. */
  readonly now: number;
  /** Cuánto se recuerda el evento ya procesado, en segundos. */
  readonly retentionSeconds: number;
}

/** Lo que se le pide al almacén para liberar una reserva cuyo procesamiento falló (sección 6.1). */
export interface ReleaseRequest {
  /** La clave del evento. */
  readonly key: string;
  /** El token con el que se hizo la reserva. */
  readonly token: string;
}

/** Lo que responde un validador de payload: el valor aceptado, o por qué lo rechaza. */
export type PayloadResult<T> =
  | { readonly value: T; readonly issues?: undefined }
  | { readonly issues: ReadonlyArray<unknown> };

/**
 * Valida el payload de un evento ya verificado (sección 6.2). Tiene la forma de la interfaz
 * común de las librerías de esquemas, así que un esquema de cualquiera de ellas sirve tal cual.
 */
export interface PayloadSchema<T> {
  /** La entrada de la interfaz común de las librerías de esquemas. */
  readonly '~standard': {
    /** Valida un valor ya interpretado como JSON. Puede responder con una promesa. */
    readonly validate: (value: unknown) => PayloadResult<T> | Promise<PayloadResult<T>>;
  };
}

/** Lo que se le informa al observador de cada recepción. Nunca incluye el cuerpo ni un secreto. */
export interface ReceptionObservation {
  /** Cómo terminó la recepción. */
  readonly outcome: ReceptionOutcome;
  /** La clave del evento; `null` si el pedido no llegó a verificarse. */
  readonly eventKey: string | null;
  /** Cuánto llevó la recepción completa, incluido el procesamiento, en milisegundos. */
  readonly durationMs: number;
}

/** Observa las recepciones (sección 6.4). No cambia el resultado: si lanza, el error se descarta. */
export interface ReceptionObserver {
  /**
   * Se llama una vez por cada recepción que termina en un resultado, cuando ya terminó. Si
   * `execute` lanza (por ejemplo, por un error del almacén de reservas), no se llama.
   */
  onReception(observation: ReceptionObservation): void;
}

/** El almacén de reservas (sección 6.1). Las tres operaciones tienen que ser atómicas. */
export interface IdempotencyStore {
  /**
   * Reserva la clave para `token`. Devuelve `claimed` si quedó reservada, `in_progress` si otro
   * la tiene reservada y su plazo no venció, o `duplicate` si el evento ya se completó y todavía
   * se recuerda.
   */
  claim(request: ClaimRequest): Promise<ClaimOutcome>;
  /** Devuelve si se aplicó: sólo si la clave sigue reservada con el mismo token. */
  complete(request: CompleteRequest): Promise<boolean>;
  /** Devuelve si se aplicó: sólo si la clave sigue reservada con el mismo token. */
  release(request: ReleaseRequest): Promise<boolean>;
}

/** El tiempo transcurrido, en milisegundos, para medir cuánto tardó un intento. */
export interface Timer {
  /** La lectura del reloj, en milisegundos. Sólo importa la diferencia entre dos lecturas. */
  nowMs(): number;
}

/** Números en [0, 1) para la variación de los reintentos. */
export interface RandomSource {
  /** Un número en [0, 1). */
  next(): number;
}

/** Resuelve un nombre a direcciones IP. */
export interface DnsResolver {
  /**
   * Devuelve las direcciones del nombre; una lista vacía si el nombre no existe. Si la
   * resolución falla por otro motivo, lanza: el intento cuenta como un error de red.
   */
  resolve(host: string): Promise<readonly string[]>;
}

/** Lo que el transporte tiene que enviar en un intento. */
export interface TransportRequest {
  /** La URL de destino. */
  readonly url: string;
  /** La dirección ya validada a la que hay que conectarse. */
  readonly address: string;
  /** Las cabeceras del envío, con las de la firma incluidas. */
  readonly headers: Readonly<Record<string, string>>;
  /** El cuerpo, byte a byte como se firmó. */
  readonly body: Uint8Array;
  /** El tiempo de espera del intento completo, en segundos. Puede tener decimales, como `2.5`. */
  readonly timeoutSeconds: number;
}

/**
 * Lo que devuelve el transporte: el estado HTTP y el valor de la cabecera `retry-after` (`null`
 * si no vino), o por qué no hubo respuesta.
 */
export type TransportResponse =
  | { readonly status: number; readonly retryAfter: string | null }
  | { readonly failure: 'network' | 'timeout' };

/** Hace el POST de un intento. No sigue redirecciones. */
export interface HttpTransport {
  /**
   * Envía el POST y devuelve el estado de la respuesta, o `network` o `timeout` si no la hubo.
   * Si lanza, el intento cuenta como un error de red.
   */
  post(request: TransportRequest): Promise<TransportResponse>;
}

/** Lo que queda registrado de cada intento (sección 8.4). Nunca incluye la URL de destino. */
export interface AttemptRecord {
  /** El identificador del mensaje. Es el mismo en todos sus intentos. */
  readonly messageId: string;
  /** El identificador del destino. */
  readonly endpointId: string;
  /** El número de intento. El primero es el 1. */
  readonly attempt: number;
  /** Cuándo empezó el intento, en segundos. */
  readonly at: number;
  /** La clase del intento (sección 8.2). */
  readonly deliveryClass: DeliveryClass;
  /** El estado en que quedó la entrega después de este intento. */
  readonly state: DeliveryState;
  /** El estado HTTP, si hubo respuesta. */
  readonly status: number | null;
  /** Por qué la política de URLs rechazó el intento, si lo rechazó. */
  readonly problem: DestinationProblem | null;
  /** Cuánto tardó el intento, en milisegundos. */
  readonly durationMs: number;
  /** Cuándo corresponde el próximo intento, en segundos; `null` si no hay más. */
  readonly nextAt: number | null;
  /**
   * Por qué no hubo respuesta: `timeout` si se agotó el tiempo de espera, `network` por cualquier
   * otro error de red. `null` si hubo respuesta o si la política de URLs rechazó el intento. Es
   * opcional para que un registro armado a mano siga compilando; el envío siempre lo completa.
   */
  readonly failure?: 'network' | 'timeout' | null;
}

/** El registro de entregas. */
export interface DeliveryLedger {
  /** Guarda un intento que ya terminó. */
  record(attempt: AttemptRecord): Promise<void>;
}

/** El estado de una entrada de la bandeja de salida (sección 8.5). */
export type OutboxState = DeliveryState | 'cancelled';

/** Lo que se encola en la bandeja de salida: un mensaje para un destino (sección 8.5). */
export interface EnqueueRequest {
  /** El identificador del mensaje. Es el mismo en todos sus intentos. */
  readonly messageId: string;
  /** El identificador del destino. La bandeja no guarda la URL. */
  readonly endpointId: string;
  /** El cuerpo, byte a byte como se va a enviar. */
  readonly payload: Uint8Array;
  /** La hora actual, en segundos. La entrada queda disponible desde ese momento. */
  readonly now: number;
}

/** Lo que se le pide a la bandeja de salida para tomar una tanda (sección 8.5). */
export interface OutboxClaimRequest {
  /** El token de quien toma la tanda. Hay que presentarlo después para cerrar cada entrada. */
  readonly token: string;
  /** La hora actual, en segundos. */
  readonly now: number;
  /** Cuántas entradas tomar, como mucho. */
  readonly limit: number;
  /** Cuánto dura la toma, en segundos. Una vez vencida, la entrada vuelve a salir. */
  readonly leaseSeconds: number;
}

/** Una entrega tomada de la bandeja: lo que hace falta para hacer el intento. */
export interface OutboxEntry {
  /** El identificador del mensaje. */
  readonly messageId: string;
  /** El identificador del destino. */
  readonly endpointId: string;
  /** El cuerpo, byte a byte como se encoló. */
  readonly payload: Uint8Array;
  /** El número del intento que toca. El primero es el 1. */
  readonly attempt: number;
}

/**
 * Cómo se cierra una entrada tomada (sección 8.5). Con `pending` queda para otro intento, que
 * corresponde en `nextAt` (en segundos); con cualquier otro estado queda cerrada y no vuelve a
 * salir, salvo que se la reencole con `requeue`.
 */
export type SettleRequest = {
  /** El identificador del mensaje. */
  readonly messageId: string;
  /** El identificador del destino. */
  readonly endpointId: string;
  /** El token con el que se tomó la entrada. */
  readonly token: string;
} & (
  | { readonly state: 'pending'; readonly nextAt: number }
  | { readonly state: Exclude<OutboxState, 'pending'> }
);

/** La bandeja de salida (sección 8.5). Las tres operaciones tienen que ser atómicas. */
export interface Outbox {
  /** Devuelve si se encoló: `false` si ese mensaje ya estaba para ese destino. */
  enqueue(request: EnqueueRequest): Promise<boolean>;
  /** Toma lo pendiente que ya venció, en orden, y lo deja tomado por `token`. */
  claim(request: OutboxClaimRequest): Promise<readonly OutboxEntry[]>;
  /** Devuelve si se aplicó: sólo si la entrada sigue pendiente y la tomó ese mismo token. */
  settle(request: SettleRequest): Promise<boolean>;
  /** Vuelve a poner como pendiente lo que se cerró sin entregar. Devuelve cuántas entradas eran. */
  requeue(request: RequeueRequest): Promise<number>;
}

/**
 * Qué entradas volver a poner como pendientes (sección 8.5): las de un destino que se cerraron
 * sin entregar y cuyo momento de disponibilidad (el del último intento que les tocaba) cae
 * dentro de un rango. Vuelven a salir desde el intento 1.
 */
export interface RequeueRequest {
  /** El identificador del destino. */
  readonly endpointId: string;
  /** El rango del momento de disponibilidad de las entradas, con los dos bordes incluidos. */
  readonly from: number;
  /** El final del rango, en segundos. */
  readonly to: number;
  /** La hora actual, en segundos. Las entradas quedan disponibles desde ese momento. */
  readonly now: number;
}

/** De dónde sale el resumen de fallos de un destino: lo cumplen los registros de entregas. */
export interface EndpointFailureSource {
  /**
   * El resumen de fallos del destino: los intentos de `since` (en segundos) en adelante que son
   * posteriores a su última entrega.
   */
  failuresOf(endpointId: string, since: number): Promise<FailureSummary>;
}

/** Lo que hace falta saber de un destino para entregarle. */
export interface ResolvedEndpoint {
  /** La URL a la que se entrega. */
  readonly url: string;
  /**
   * Desde cuándo cuenta la salud del destino, en segundos. Al rehabilitar uno que se había
   * deshabilitado, va el momento de la rehabilitación: así lo anterior no lo vuelve a tumbar.
   */
  readonly enabledAt?: number;
  /**
   * El firmante de este destino, como `standardSigner({ secrets: [actual, anterior] })` con sus
   * secretos. Si viene, sus mensajes se firman con él y no con el del emisor (sección 7). Por
   * defecto se usa el del emisor.
   */
  readonly signer?: MessageSigner;
}

/** Dónde quien integra guarda sus destinos. La bandeja sólo conoce el identificador. */
export interface EndpointDirectory {
  /** El destino, o `null` si no existe o está deshabilitado: su entrega se cancela. */
  resolve(endpointId: string): Promise<ResolvedEndpoint | null>;
}
