# 0014. The `user-agent` can be replaced, with an option of its own

> **Translation.** This is a translation of the [Spanish original](../../adr/0014-user-agent-configurable.md). If the two disagree, the Spanish text wins.

- Status: accepted
- Date: 2026-12-18

## Context

The first sprint of the [roadmap](../mantenimiento/roadmap.md) added a `user-agent` header of our
own when sending, `omniwebhook/<versión> (<lenguaje>)`, and added it to the ones the integrator
cannot replace. The idea was that the receiver could always recognize the traffic.

In practice, whoever adopts the package almost never starts from scratch: they already send
webhooks with their own code, and their receivers already know it. Some receivers only let
through requests with an exact `user-agent`, in the firewall, in a WAF or in their own code. With
a fixed header, migrating to the library changes that value and cuts delivery to those receivers
until each of them updates its rule. That does not depend on the sender, so the migration gets
stuck.

The signature is the proof of origin; the `user-agent` never was. Being able to change it takes
nothing away from the receiver's security.

## Decision

1. The `user-agent` can be replaced with an option of its own, `user_agent` (`userAgent` in
   TypeScript), like the content type. By default it is still the package's one.
2. The extra headers (`headers`) still cannot replace it. That way there is a single place where
   it is decided, and an extra header set without thinking does not change it.
3. The value is checked when the sender is built: a non-empty text of visible ASCII characters and
   spaces, with no spaces at the edges. A line break could add headers to the request, and a
   character outside ASCII is rejected differently by each transport; a configuration error is
   better than an attempt that always fails.

## Consequences

- It replaces what the roadmap said about the `user-agent`: it is no longer among the headers that
  cannot be changed, although it still cannot be changed with `headers`.
- It is an addition: whoever does not use the option sends the same as before, and the
  specification does not change version.
- With a value of their own, the receiver can no longer tell from the header that the sender uses
  this library. If that matters, the custom value can include it, as in
  `MiTienda/2.1 omniwebhook/0.4.0`.
