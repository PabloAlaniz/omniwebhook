# Signing: rotation, private keys and what to tell the receiver

> **Translation.** This is a translation of the [Spanish original](../../emitir/firma.md). If the two disagree, the Spanish text wins.

## Rotating the signing secret

With more than one secret, each message goes out with one signature per secret. The receiver
accepts any of them, so you can move from the old secret to the new one without coordinating the
exact moment:

```ts
standardSigner({ secrets: [nuevo, anterior] });
```

## Signing with a private key

With a shared secret, the receiver could sign just as you do. With the asymmetric variant of the
format, you sign with a private key and the receiver verifies with the public one: if it leaks
from them, nobody can impersonate you.

```ts
import { generateStandardKeyPair, standardKeySigner } from 'omniwebhook/standard';

const par = await generateStandardKeyPair(); // { secretKey: 'whsk_…', publicKey: 'whpk_…' }
const firmante = standardKeySigner({ secretKeys: [par.secretKey] });
```

```python
from omniwebhook.standard import generate_standard_key_pair, standard_key_signer

par = generate_standard_key_pair()
firmante = standard_key_signer(secret_keys=[par.secret_key])
```

It is used like any signer, in `signer`. In Python it needs `omniwebhook[ed25519]`. The private
key goes to your secrets manager; you give the receiver the public key and the identifier of
their endpoint, which is part of what is signed. That is why that identifier cannot contain dots,
and changing it invalidates the receiver's verifications.

To rotate, pass the new key and the previous one: one signature goes out for each. To migrate from
the shared secret without coordinating the moment with each receiver, send both signatures
together:

```ts
import { combinedSigner, standardKeySigner, standardSigner } from 'omniwebhook/standard';

const lasDos = combinedSigner([
  standardSigner({ secrets: [secreto] }),
  standardKeySigner({ secretKeys: [nuevo] }),
]);
```

`combined_signer` in Python. Each receiver looks only at the signature of its variant.

## What you tell the receiver

The receiver can verify your webhooks with any implementation of Standard Webhooks, or with this
same package:

```ts
standardScheme({ secrets: [secretoCompartido] });
```
