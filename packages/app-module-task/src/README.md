# app-module-task/src

app-core module `task`: routes `/api/modules/task/*` and pages over task-service. `app-core-cli check` fixes the folder names. Tests sit next to their source.

- `backend/`: routes and view models (`index.ts` is the module entry)
- `dsl-views/`: YAML pages and widgets named by `manifest.json`
- `dsl-components/`: registers the `task:<Name>` components of dsl-lib-task
- `commons/`: shared with the browser side, no Node import
