# idempotency

A keyed create in front of any storage.

- `idempotentCreate.ts`: journal, storage create, journal
- `idempotencyJournal.ts`: `<data>/idempotency.json` and its lock
- `idempotencyErrors.ts`: invalid, reused or uncertain key
