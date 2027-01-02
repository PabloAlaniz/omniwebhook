# 0015. A Go package that starts with sending

> **Translation.** This is a translation of the [Spanish original](../../adr/0015-paquete-de-go.md). If the two disagree, the Spanish text wins.

- Status: accepted
- Date: 2027-01-02

## Context

The [roadmap](../mantenimiento/roadmap.md) left a third language out. In the meantime, a service
written in Go that sends webhooks had to rewrite the rules of section 8 by hand and copy the
vectors to check them. It worked, and it showed two things: that the rules can be written in Go
with no dependency at all, and that every service doing this on its own ends up with a copy that
nobody compares with the others.

What a Go service needs first is to send: sign, not deliver to internal addresses, classify the
response and know when to retry. Receiving, with its fourteen schemes and its stores, is several
times more code and nobody was asking for it.

## Decision

1. The repository gains a Go package in `go/`, with the module
   `github.com/PabloAlaniz/omniwebhook/go`. It carries the same version as the other two.
2. **It covers the sending side**: both signatures of section 7, the URL policy, classification,
   retries, endpoint health, event types and a delivery attempt over `net/http` that connects to
   the validated address. It does not receive, and it has no ledger on a database, no outbox and
   no dispatch.
3. It has the same four layers as [decision 0001](0001-arquitectura-en-capas.md): `domain`,
   `application`, `adapters` and the root package as the entry point. The direction of the
   dependencies is checked by a test of the package itself, which also fails if a dependency
   appears that is not from the standard library.
4. The vectors are not copied: the tests read them from `spec/vectors`. The package runs all of
   `firmar/` and those of `entregar/` except the outbox one.
5. The Go agent joins the interoperability test for what it implements. What it signs is verified
   by the other two packages, and the delivery rules are compared across the three.
6. The domain uses whole seconds for the time, like the specification, and not `time.Time`: the
   clock is injected and what is stored in the shared tables is seconds.
7. A Go module is published with a tag. Since it lives in a folder, the tag carries the folder in
   front (`go/v1.2.3`), and it is created by the same workflow that publishes the other packages.

## Consequences

- A Go service sends with the same rules as the others without writing them again, and can use
  only `domain` if it already has its own sender.
- "The same behaviour in every language" no longer holds for everything: it holds for what each
  package implements. The table in the README says what each one includes.
- A change to section 7 or 8 is now made in three packages. The interoperability test shows it if
  one falls behind.
- If the Go package later receives, the schemes come in as adapters with the `verificar/`
  vectors, just as in the other two. This decision neither prevents nor promises it.
- The Go transport does not reuse connections: each attempt connects to the address that was
  validated for that attempt. It is slower than keeping them open and leaves no doubt about where
  each one goes.
