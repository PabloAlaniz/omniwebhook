# 0013. One signer per endpoint, coming from the directory

> **Translation.** This is a translation of the [Spanish original](../../adr/0013-firmante-por-destino.md). If the two disagree, the Spanish text wins.

- Status: accepted
- Date: 2026-12-18

## Context

A sender with many customers gives each endpoint its own secret: if one leaks, the others are not
exposed, and each customer rotates theirs whenever they want. Until now there was a single signer
per `SendWebhook`. Decision 0009 left a way out: passing the dispatcher, instead of
`SendWebhook`, something that picked the sender by `delivery.endpoint.id`.

That way out forces building one sender per endpoint, or keeping them in a map that has to be
kept up to date when a customer rotates their secret. And the lookup that really knows the secret
of an endpoint already exists: the endpoint directory, which has a synchronous and an asynchronous
variant and where the integrator already reads the URL from their database.

## Decision

1. An endpoint can bring its own signer: `signer` in `ResolvedEndpoint`, what the directory
   returns, and in `Endpoint`, the endpoint of a delivery. It is optional; without it the
   sender's signer is used, as until now.
2. The dispatcher passes the directory's signer into the delivery, and `SendWebhook` signs with
   the endpoint's one if present, or with its own otherwise.
3. What travels is a signer, never loose secrets. That way the endpoint is not tied to a scheme:
   it can be `standard_signer(secrets=[actual, anterior])`, one with a private key or a combined
   one, with the same rules of section 7 of the specification.
4. An endpoint signer that cannot sign is the same integrator error as today: the attempt is
   neither made nor recorded, and in the dispatcher the entry is not settled and the error comes
   out in the result of the batch.

## Consequences

- It is an addition: whoever does not use `signer` sees no change, and the specification does not
  change version.
- Rotating a customer's secret is changing what the directory returns. With the new secret and
  the previous one, each message goes out with both signatures, in that order.
- The directory is queried on every delivery, so building the signer there costs once per
  attempt. If the lookup is expensive, caching is up to the integrator.
- The signer goes through the sender's memory together with the endpoint; it does not stay in the
  outbox or in the ledger, which keep storing only the identifier.
- The way out of decision 0009, an object that picks the sender by endpoint, keeps working, but
  is no longer the recommended one.
