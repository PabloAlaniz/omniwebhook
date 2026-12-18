# The destination URL policy

> **Translation.** This is a translation of the [Spanish original](../../emitir/seguridad-de-destinos.md). If the two disagree, the Spanish text wins.

A destination URL is written by a third party. Without care, someone can register one that points
to your cloud's metadata service or to an internal service. Before each attempt the package
checks:

- that the URL is `https` (or `http`, only if you allow it explicitly);
- that it carries no user or password;
- that it has a strict shape: no backslashes, no spaces or control characters, no abbreviated
  forms of an IP address;
- that **none** of the addresses the name resolves to is in a private, local or reserved range.

It then connects to the address it validated and does not resolve the name again. Redirects are
not followed.

It is worth checking the destination also when the customer registers it, to tell them right
away. `checkDestination` (`check_destination` in Python) applies the whole policy with the same
configuration as every attempt: the same resolver, the permission for `http` and the allowed
networks. A literal IP address is not resolved.

```ts
const veredicto = await send.checkDestination(url);
if (veredicto !== 'allowed') throw new Error(`URL no válida: ${veredicto}`);
```

```python
veredicto = send.check_destination(url)  # con create_async_sender: await send.check_destination(url)
if veredicto != "allowed":
    raise ValueError(f"URL no válida: {veredicto}")
```

It returns `allowed` or the reason for the rejection, one of those in section 8.1 of the
[specification](../../../spec/SPEC.en.md): `invalid_url`, `scheme`, `credentials`, `unresolved` or
`blocked_address`. If the resolver fails there is no verdict: the
call throws the resolver's error, and the sensible thing is to ask the customer to try again.

A URL that passes at registration is not approved forever: the name's DNS is controlled by its
owner and can change later, for instance to point to an internal address. That is why every
attempt resolves again, checks the addresses again and connects to the one it validated.

To check only the URL, without resolving anything, there is `inspectDestination`:

```ts
import { inspectDestination } from 'omniwebhook';

const revisada = inspectDestination(url);
if (typeof revisada === 'string') throw new Error(`URL no válida: ${revisada}`);
```

```python
from omniwebhook import inspect_destination

revisada = inspect_destination(url)
if isinstance(revisada, str):
    raise ValueError(f"URL no válida: {revisada}")
```

That check looks only at the URL: its shape, its scheme and its credentials.

A name with characters outside ASCII has to come in its ASCII form (`xn--…`).

## Delivering to your own network

If the sender runs in your infrastructure and has to deliver to services on the same network
(another container, a machine on the local network, a VPN), you can allow those networks
explicitly. An address in an allowed network is accepted even if it is in a blocked range:

```ts
const send = createNodeSender({
  signer,
  ledger,
  allowedNetworks: ['192.168.0.0/16', 'fd00::/8'],
});
```

```python
send = create_sender(signer=signer, ledger=ledger, allowed_networks=["192.168.0.0/16", "fd00::/8"])
```

- Each network is written `address/prefix`, with the bits outside the prefix set to zero:
  `10.0.0.0/8` yes, `10.0.0.1/8` no. A badly written network is a configuration error when the
  sender is built.
- The clouds' metadata services (`169.254.0.0/16`, `100.100.100.200`, `fd00:ec2::254`) are never
  allowed, even if a network in the list includes them.
- The rest of the policy does not change: strict shape, no credentials, `https` unless explicitly
  allowed, and connection to the validated address.

Allow only what you need. If the endpoints are registered by third parties, any network in the
list is within their reach.

## Which transport to use

| Transport | Connects to the validated address |
|---|---|
| `createNodeSender` (`omniwebhook/node`) | Yes |
| `createSender` with the Fetch API | **No**: the Fetch API does not let you choose the address |
| `create_sender` and `create_async_sender` (Python) | Yes |
| `AsyncHttpxTransport` (`omniwebhook.httpx`) | Yes |

With the Fetch API, between the validation and the connection the name could resolve to another
address. Use that transport only where there is no other, and knowing that the protection is
partial.

## No system DNS: Workers and edge functions

`createSender` needs a resolver to validate the addresses. Where there is no system DNS
(Cloudflare Workers, Deno Deploy, edge functions), `dohResolver` resolves with DNS over HTTPS:

```ts
import { createSender, dohResolver } from 'omniwebhook';
import { standardSigner } from 'omniwebhook/standard';

const send = createSender({
  signer: standardSigner({ secrets: [secreto] }),
  ledger,
  resolver: dohResolver(),
});
```

By default it asks Cloudflare's service; `endpoint` picks another one that speaks the JSON format,
such as `https://dns.google/resolve`. The names of the endpoints travel to that service. A name
that does not exist leaves the attempt `blocked` with `unresolved`; if the service does not
respond, the attempt counts as a network error and is retried.

The connection still cannot be pinned to the validated address, because the transport is the Fetch
API. On Cloudflare Workers it is worth adding the `global_fetch_strictly_public` option in
`wrangler.toml`, which prevents `fetch` from reaching internal addresses.

The timeout (`timeoutSeconds`, `timeout_seconds`; 20 seconds by default) is the deadline for the
whole attempt in every transport: a server that responds one byte at a time does not stretch it.
It accepts decimals: with `2.5`, the attempt is cut off after two and a half seconds.
