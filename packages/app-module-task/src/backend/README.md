# backend

Module backend. The paths of `index.ts` and `teardown.ts` are imposed by app-core. Tests sit next to their source; those at this level cover the whole module.

- `index.ts`: entry, registers the routes
- `routes.ts`: assembles every route group, queue sink, change hub
- `teardown.ts`: closes the change streams, flushes queue pushes
- `vitest.setup.ts`: queue off, temp registry and home
- `routes/`: HTTP routes by domain
- `views/`: view models the YAML binds to
- `projects/`: project opening and cross-project reads
- `board/`: Kanban data and live stream
- `http/`: request parsing, errors, answers
- `testing/`: test harness and helpers
