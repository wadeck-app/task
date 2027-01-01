# dsl-lib-task/src

Browser components the module ships as `task:<Name>`. Markup lives only in `forks/` folders.

- `index.ts`: `createTaskLibEntries`, public types
- `runtime-config.ts`: where the host mounts the module
- `components/`: registered components with markup
- `business/`: registered components without markup
- `generated/`: registry entries and known keys
- `kanban/`, `tasklist/`, `tree/`: parts of the board, task list and Tree page
- `models/`: logic of single components
- `actions/`: page actions and their failures
- `ui/`: shared blocks, tokens, DOM hooks
- `shared/`: small helpers
- `compat/`: older shells
- `styles/`: stylesheet source
- `testing/`: test support
- `tests/`: tests across folders
