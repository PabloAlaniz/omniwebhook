/**
 * Adaptadores que necesitan los módulos de red de Node. Viven en una entrada aparte
 * para que la entrada principal siga funcionando en entornos sin ellos.
 */
import { nodeDnsResolver } from './adapters/dns/node';
import { nodeTransport } from './adapters/transport/node';
import type { DnsResolver } from './application/ports';
import type { SendWebhook } from './application/send-webhook';
import { createSender, type SenderOptions } from './entrypoints/sender';

export { type NodeDnsResolverOptions, nodeDnsResolver } from './adapters/dns/node';
export { nodeTransport } from './adapters/transport/node';
export {
  type NodeIncomingRequestOptions,
  nodeIncomingRequest,
  writeNodeResponse,
} from './entrypoints/node-http';

/** Las opciones de `createNodeSender`: las de `createSender`, con el resolver opcional. */
export interface NodeSenderOptions extends Omit<SenderOptions, 'resolver'> {
  /** Resuelve el nombre del destino. Por defecto, el sistema operativo (`nodeDnsResolver`). */
  readonly resolver?: DnsResolver;
}

/**
 * Arma el caso de uso de envío para Node: resuelve con el sistema y fija la dirección validada.
 * Devuelve un `SendWebhook`: cada llamada a `execute` hace un intento.
 *
 * Lanza `ConfigurationError` en los mismos casos que `createSender`.
 *
 * @example
 * ```ts
 * import { randomMessageId } from 'omniwebhook';
 * import { createNodeSender } from 'omniwebhook/node';
 * import { standardSigner } from 'omniwebhook/standard';
 *
 * const send = createNodeSender({ signer: standardSigner({ secrets: [secreto] }), ledger });
 *
 * const attempt = await send.execute({
 *   endpoint: { id: 'ep_42', url: 'https://cliente.example/webhooks' },
 *   message: { id: randomMessageId(), payload },
 *   attempt: 1,
 * });
 * ```
 */
export function createNodeSender(options: NodeSenderOptions): SendWebhook {
  return createSender({
    ...options,
    transport: options.transport ?? nodeTransport(),
    resolver: options.resolver ?? nodeDnsResolver(),
  });
}
