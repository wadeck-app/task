# Source layout

A test sits next to its source. `src/index.ts` of each package is the public entry; the only deeper imports from another package are the test fakes (`task-service/fakeGitHub`, `fakeGitLab`) and `task-core/contract`.

## task-service/src

| Folder | Holds |
| --- | --- |
| root | `index.ts` (barrel), `errors.ts`, `describeError.ts` |
| `tasks/` | use cases on tasks (create, list, show, status, text, links, claim, priority, assignee, comments, labels, delete, progress, stats) and their field helpers |
| `projects/` | project resolution and storage, config layers (`projectConfig`, `boardConfig`), overview and health, registry remote |
| `context/` | `openContext` (the context every use case receives), `lazyBackend` |
| `strategy/` | `task strategy` use cases (`show`, `check`, `allow-entries`), transport and token checks |
| `events/` | event types, queue sink, declarations, JSON Schema subset checker |
| `migrate/` | migration engine, background worker, `migrationService`, `migrationEnd`, `workerLaunch` |
| `idempotency/`, `plugin-host/`, `plugins/`, `server/` | unchanged: see their sections in CLAUDE.md |
| `testing/` | shared test helpers |

## app-module-task/src/backend

See `module-routes-pages.md` (top table).

## Moving a file

Imports are relative, `.js` suffix. Check also: paths in `architecture/rules.ts` and `architecture.test.ts` (fsAllowlist, plugin seam), a quoted source path (`githubTokenGuide.ts`), and any run-time `'../..'` in a moved test.
