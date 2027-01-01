# Code map

Paths are under `packages/`. Source folders of every package have a `README.md` (except `app-module-task/src/dsl-views/variants/`).

| Concept                                | Where                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------ |
| `task` command, entry point            | `task-cli/src/TaskIndex.ts`, `task-cli/src/commands/`                          |
| task commands                          | `task-cli/src/commands/tasks/`                                                 |
| `list --all-projects`, summary         | `task-cli/src/commands/projects/`                                              |
| storage and migration commands         | `task-cli/src/commands/storage/`                                               |
| `task cli ...`, actor definition       | `task-cli/src/commands/install/`                                               |
| arguments, `--help`                    | `task-cli/src/cli/parsing/`                                                    |
| CLI output, `--follow`, file inputs    | `task-cli/src/cli/io/`                                                         |
| exit, unhandled errors, update notice  | `task-cli/src/cli/process/`                                                    |
| updater, publish checks                | `task-cli/src/task-updater-entry.ts`, `task-cli/src/release/`                  |
| app-core registration                  | `task-cli/src/appcore/`                                                        |
| machine actor                          | `task-cli/src/actor/`, `task-service/src/actor/`                               |
| CLI tests across folders               | `task-cli/src/tests/`                                                          |
| use cases (public entry)               | `task-service/src/index.ts`                                                    |
| list, show, search, stats              | `task-service/src/tasks/read/`                                                 |
| create, status, text, comments, delete | `task-service/src/tasks/write/`                                                |
| links, parents                         | `task-service/src/tasks/relations/`                                            |
| assignee, claim, priority, `next`      | `task-service/src/tasks/assignment/`                                           |
| context opening, `KEY-n`               | `task-service/src/context/`                                                    |
| project resolution and config          | `task-service/src/projects/`                                                   |
| storage selection, `storage check`     | `task-service/src/storage/`                                                    |
| plugin mechanism, built-in list        | `task-service/src/plugin-host/`, `task-service/src/plugins/`                   |
| storages                               | `task-service/src/plugins/<id>/`                                               |
| fake GitHub and GitLab                 | `task-service/src/plugins/{github,gitlab}/fake/`                               |
| queue events                           | `task-service/src/events/`                                                     |
| migration                              | `task-service/src/migrate/`, `task-service/src/plugins/migrating/`             |
| `TaskBackend` port, local backend      | `task-core/src/backend/` (`TaskBackend`, `createLocalBackend`)                 |
| task files and index                   | `task-core/src/store/`                                                         |
| backend contract suites                | `task-core/src/contract/`                                                      |
| module routes                          | `app-module-task/src/backend/routes.ts`, `app-module-task/src/backend/routes/` |
| module view models (what views bind)   | `app-module-task/src/backend/views/`                                           |
| module projects, cross-project reads   | `app-module-task/src/backend/projects/`                                        |
| Kanban data and live stream            | `app-module-task/src/backend/board/`                                           |
| module requests, errors, delivery      | `app-module-task/src/backend/http/`                                            |
| module test harness                    | `app-module-task/src/backend/testing/`                                         |
| pages                                  | `app-module-task/src/dsl-views/`                                               |
| task page sources                      | `app-module-task/src/dsl-views/variants/`                                      |
| component registration, props checks   | `app-module-task/src/dsl-components/`                                          |
| module code shared with the browser    | `app-module-task/src/commons/`                                                 |
| pages, extension points                | `app-module-task/manifest.json`                                                |
| browser components (entry)             | `dsl-lib-task/src/index.ts`                                                    |
| registered components                  | `dsl-lib-task/src/components/<domain>/forks/`, `dsl-lib-task/src/business/`    |
| Kanban board parts                     | `dsl-lib-task/src/kanban/`                                                     |
| task list parts                        | `dsl-lib-task/src/tasklist/`                                                   |
| global Tree page parts                 | `dsl-lib-task/src/tree/`                                                       |
| page actions in components             | `dsl-lib-task/src/actions/`, `dsl-lib-task/src/compat/`                        |
| control tokens, icons, shared blocks   | `dsl-lib-task/src/ui/`                                                         |
| entries, known keys, CSS generators    | `dsl-lib-task/scripts/`                                                        |
| package direction rules                | `architecture/rules.ts` (repository root)                                      |
