# Source layout

A test sits next to its source. `src/index.ts` of each package is the public entry; the only deeper imports from another package are the test fakes (`task-service/fakeGitHub`, `fakeGitLab`) and `task-core/contract`.

## task-core/src

Each folder has a `README.md` listing its files.

| Folder          | Holds                                                 |
| --------------- | ----------------------------------------------------- |
| root            | `index.ts` (barrel), `errors.ts`, `formatDuration.ts` |
| `backend/`      | the `TaskBackend` port and the local backend          |
| `contract/`     | backend contract suites (`task-core/contract`)        |
| `store/`        | `TaskStore`, project numbering, write lock            |
| `tasks/`        | pure rules of fields, comments, attachments, trees    |
| `operations/`   | operation catalogue, runner, stamps, idempotency key  |
| `config/`       | config loading and editing, type validation           |
| `holder/`       | the process behind a claim                            |
| `distribution/` | actor message and outcome errors                      |

## task-service/src

| Folder                                     | Holds                                                                                                                                                      |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| root                                       | `index.ts` (barrel), `errors.ts`, `describeError.ts`                                                                                                       |
| `tasks/`                                   | use cases on tasks (create, list, show, status, text, links, claim, priority, assignee, comments, labels, delete, progress, stats) and their field helpers |
| `projects/`                                | project resolution and storage, config layers (`projectConfig`, `boardConfig`), overview and health                                                        |
| `context/`                                 | `openContext` (the context every use case receives), `lazyBackend`                                                                                         |
| `storage/`                                 | `task storage` use cases (`show`, `check`), token checks                                                                                                   |
| `events/`                                  | event types, queue sink, declarations, JSON Schema subset checker                                                                                          |
| `migrate/`                                 | migration engine, background worker, `migrationService`, `migrationEnd`, `workerLaunch`                                                                    |
| `idempotency/`, `plugin-host/`, `plugins/` | unchanged: see their sections in CLAUDE.md                                                                                                                 |
| `testing/`                                 | shared test helpers                                                                                                                                        |

## task-cli/src

| Folder              | Holds                                                                                                                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| root                | the bundle entries and files that locate themselves: `TaskIndex.ts`, `task-updater-entry.ts`, `version.ts`, `appModuleManifest.ts` (its default base folder is the folder of the running code: never move it) |
| `commands/`, `cli/` | command classes and argument helpers (unchanged)                                                                                                                                                              |
| `appcore/`          | app-core registration, queue-events declaration, module staging, registration after an update                                                                                                                 |
| `release/`          | updater and publish checks: bin shim, launcher, publish workflow, config-dir parity, isolated spawn env, fake npm registry                                                                                    |
| `tests/`            | end-to-end CLI tests (`TaskIndex.*.test.ts`), safety nets, `testHelpers.ts`                                                                                                                                   |

## app-module-task/src/backend

See `module-routes-pages.md` (top table).

## Moving a file

Imports are relative, `.js` suffix. Check also: paths in `architecture/rules.ts` and `architecture.test.ts` (fsAllowlist, plugin seam), a quoted source path (`githubTokenGuide.ts`), and any run-time `'../..'` in a moved test.
