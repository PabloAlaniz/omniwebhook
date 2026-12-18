# Headers, size and response

> **Translation.** This is a translation of the [Spanish original](../../emitir/limites.md). If the two disagree, the Spanish text wins.

## Custom headers

You can add headers to each send with `headers`. They cannot replace the signature headers, the
content type header, which is changed with `contentType` (`content_type`), or `user-agent`, which
is changed with `userAgent` (`user_agent`).

By default, each send identifies itself with `user-agent: omniwebhook/<versión> (<lenguaje>)`. The
receiver can use it to recognize the traffic in their logs; to check the origin there is the
signature.

If you already sent webhooks with another `user-agent` and some receiver only lets that exact
value through, keep it when migrating:

```ts
const send = createNodeSender({ signer, ledger, userAgent: 'MiTienda-Webhooks/2.1' });
```

```python
send = create_sender(signer=signer, ledger=ledger, user_agent="MiTienda-Webhooks/2.1")
```

It has to be a non-empty text of visible ASCII characters and spaces, with no spaces at the edges:
a line break or a control character is a configuration error when the sender is built.

## Payload size

A payload of more than 256 KiB is not sent: `execute` raises a configuration error, as with an
invalid `id`. It is changed with `maxPayloadBytes` (`max_payload_bytes`), but it is better not to:
a small webhook that says what happened and where to look up the detail lets the receiver decide
what to fetch, and does not depend on their server's size limit.

## The endpoint's response

Only the status and the `retry-after` header of the response are used. The body is not read: an
endpoint cannot make you spend memory by responding with a huge one.
