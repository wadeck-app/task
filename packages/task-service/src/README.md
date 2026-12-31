# task-service/src

Use cases shared by the CLI, the app-module and the actor: no console, no `process.exit`. `index.ts` is the public entry. Tests sit next to their source.

- `index.ts`: public barrel of the package
- `errors.ts`: typed errors of the use cases
- `describeError.ts`: error kind, message and hint for the adapters
- `tasks/`: use cases on tasks
- `projects/`: project resolution, storage places, config layers, overview
- `context/`: the context every use case receives
- `storage/`: `task storage show|check` and the storage config
- `events/`: task events, queue sink and declarations
- `migrate/`: `task migrate` and the background migration
- `idempotency/`: repeatable `task new --idempotency-key`
- `actor/`: one delivered message applied on a project storage
- `plugin-host/`: generic plugin mechanism, knows nothing of task
- `plugins/`: built-in storages, transport and ordering
- `testing/`: test helpers shared by several folders
