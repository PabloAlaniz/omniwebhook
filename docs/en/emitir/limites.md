# Headers, size and response

> **Translation.** This is a translation of the [Spanish original](../../emitir/limites.md). If the two disagree, the Spanish text wins.

## Custom headers

You can add headers to each send with `headers`. They cannot replace the signature headers, the
content type header, which is changed with `contentType` (`content_type`), or `user-agent`.

Each send identifies itself with `user-agent: omniwebhook/<versión> (<lenguaje>)`. The receiver
can use it to recognize the traffic in their logs; to check the origin there is the signature.

## Payload size

A payload of more than 256 KiB is not sent: `execute` raises a configuration error, as with an
invalid `id`. It is changed with `maxPayloadBytes` (`max_payload_bytes`), but it is better not to:
a small webhook that says what happened and where to look up the detail lets the receiver decide
what to fetch, and does not depend on their server's size limit.

## The endpoint's response

Only the status and the `retry-after` header of the response are used. The body is not read: an
endpoint cannot make you spend memory by responding with a huge one.
