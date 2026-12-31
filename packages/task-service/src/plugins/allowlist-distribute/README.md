# allowlist-distribute

Wrapper storage: reads wrapped, each write is one delivered message.

- `allowlistDistributePlugin.ts`: plugin declaration
- `DistributeBackend.ts`: the port
- `client.ts`: port to the delivering layer
- `product.ts`: the only file that knows the delivering SDK
- `verdict.ts`: what the answers of the machines mean
