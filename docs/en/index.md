---
layout: home
title: omniwebhook
hero:
  name: omniwebhook
  text: Signed webhooks, the same on any stack
  tagline: Verify the signature, process each event exactly once and send with Standard Webhooks. The same behaviour in TypeScript and in Python.
  actions:
    - theme: brand
      text: Getting started
      link: /en/primeros-pasos
    - theme: alt
      text: Receive webhooks
      link: /en/recibir
    - theme: alt
      text: Send webhooks
      link: /en/emitir
    - theme: alt
      text: Specification
      link: /en/especificacion
features:
  - title: The same rules for receiving
    details: Verify the signature, reject what is stale, reject what is ambiguous and process each event exactly once, with a typed result instead of exceptions.
  - title: An open format for sending
    details: Outgoing messages are signed with Standard Webhooks, with retries defined as data and a policy that refuses to deliver to internal addresses.
  - title: Any provider, database or HTTP client
    details: The core knows none of them. They are ports, and each one is filled in by an adapter.
  - title: The same behaviour in every language
    details: One specification and shared conformance vectors. Both packages run the same cases and a test compares them request by request.
---

## Installation

```bash
npm install omniwebhook                   # TypeScript
npm install standardwebhooks              # only for omniwebhook/standard

pip install omniwebhook                   # Python
pip install "omniwebhook[standard]"       # with the Standard Webhooks reference library
```

Both packages are published and cover the whole specification, but before 1.0 the API can change
between minor versions. The [compatibility](compatibilidad.md) page says what can be taken as
stable.

## Where to go next

| | |
|---|---|
| [Getting started](primeros-pasos.md) | From installing to the first webhook received and the first one sent |
| [Guide to receiving](recibir.md) | Schemes, stores, event keys and responses |
| [Guide to sending](emitir.md) | Signing, URL policy, retries, outbox and endpoint health |
| [Telemetry](telemetria.md) | Metrics and traces with OpenTelemetry |
| [Examples](../../examples/README.en.md) | Minimal receivers and an outbox, tested in continuous integration |
| [Specification](../../spec/SPEC.en.md) | The behaviour all the packages share |
| [Troubleshooting](diagnostico.md) | What to look at when a webhook is not processed or does not arrive |
| [Glossary](glosario.md) | The terms of this documentation and what they are called in the code |
| [Architecture decisions](adr/README.md) | Why it is built this way |
