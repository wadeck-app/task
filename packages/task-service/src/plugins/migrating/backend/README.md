# migrating/backend

The `TaskBackend` over two sides.

- `MigratingBackend.ts`: the port
- `routedReads.ts`: reads from the side that holds each task
- `routedWrites.ts`: writes to that side
- `summaryGraph.ts`: hierarchy queries from summaries
- `capabilityIntersection.ts`: promises only what both sides do
- `traitsCombination.ts`: tighter limits of both sides
