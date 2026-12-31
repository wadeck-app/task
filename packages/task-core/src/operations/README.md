# operations

Every storage operation as typed data, and how one is run. Tests sit next to their source.

- `catalogue.ts`: the closed, bounded operations with their schema numbers
- `runOperation.ts`: runs one received operation on a backend
- `operationStamp.ts`: imposed id, time and author of a write
- `idempotencyKey.ts`: key of a repeatable create
