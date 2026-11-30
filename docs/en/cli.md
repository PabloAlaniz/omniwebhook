# Debugging from the terminal

> **Translation.** This is a translation of the [Spanish original](../cli.md). If the two disagree, the Spanish text wins.

Both packages install the same command, `omniwebhook`, for testing an integration without writing
code. With npm you run it with `npx omniwebhook`; with Python, `omniwebhook` or
`python -m omniwebhook`.

```bash
export FIRMA='el secreto del emisor'

# Send a signed event to your local server
omniwebhook send --scheme stripe --secret-env FIRMA --body evento.json \
  --url http://localhost:3000/webhooks

# See the request the sender would send, and save it
omniwebhook sign --scheme stripe --secret-env FIRMA --body evento.json > pedido.json

# Verify a saved request: it prints the outcome and exits with 0 only if it is ok
omniwebhook verify --scheme stripe --secret-env FIRMA --request pedido.json
```

The secret is read from an environment variable and never goes as an argument, so that it does not
end up in the terminal history. `--timestamp` signs with a different time, to provoke a `stale`;
`--body -` and `--request -` read from standard input. It works for the signature schemes, the same
ones the testing helpers cover; the token ones are not included. The
public key ones are signed with the private key in the environment variable and verified with the
public one; `standard-v2a` also requires `--endpoint-id`. `omniwebhook keygen` generates a new
pair.

It is a development tool: `send` sends to whatever URL you give it, without the destination URL policy
that sending applies.
