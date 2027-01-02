# 0016. IPv6 addresses that carry an IPv4 one inside are blocked whole

> **Translation.** This is a translation of the [Spanish original](../../adr/0016-ipv6-que-llevan-una-ipv4.md). If the two disagree, the Spanish text wins.

- Status: accepted
- Date: 2027-01-02

## Context

The URL policy already blocked `64:ff9b::/96`, the prefix with which a NAT64 gateway translates an
IPv6 address to the IPv4 one it carries in its last 32 bits. Three other ranges do the same and
were not on the list:

| Range | What it is | Where the IPv4 address goes |
|---|---|---|
| `64:ff9b:1::/48` | Local-use NAT64 (RFC 8215) | In the last 32 bits |
| `2001::/32` | Teredo (RFC 4380) | The client's, inverted, in the last 32 bits; the server's, after the prefix |
| `2002::/16` | 6to4 (RFC 3056) | In the 32 bits that follow the prefix |

On a network that has one of those gateways, `2002:a00:1::` reaches `10.0.0.1`. To the list of
blocked ranges it was just another public address.

## Decision

1. The three ranges are added to the blocked ones of section 8.1.
2. They are blocked **whole**, without extracting the IPv4 address to evaluate it, unlike
   `::ffff:0:0/96`. An IPv6 address that wraps an IPv4 one is that IPv4 address to the operating
   system; in these ranges the translation is done by the network, each one keeps the IPv4 address
   somewhere else and Teredo also inverts it. Three more extractors are three places to get it
   wrong, to enable traffic that barely exists: 6to4 and Teredo are deprecated.
3. They are ordinary blocked ranges: an allowed network enables them, like any other. They are
   not among those that are never allowed.

## Consequences

- An endpoint with a 6to4 or Teredo address, or behind a local-use NAT64, stops receiving: the
  attempt ends `blocked` with `blocked_address`. Whoever needs it enables it with an allowed
  network.
- The list is the same in the three packages, and `entregar/direcciones` gains the edges of each
  range.
- It is a change of behaviour within version `0` of the specification, which allows it between
  minor versions.
