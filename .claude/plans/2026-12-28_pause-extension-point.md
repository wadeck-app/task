# Optional core point: pause during a snapshot export (PROPOSED, not v1, TASK-65)

Need (user, 2026-12-28): while a node exports its state, application on that node is paused so the export matches one index.

## Point

- Declared by task core, `optional`. Proposed name: `pause`.
- Contract: `pause() -> { resume() }`. A refusal or failure is an error; the export does not run.
- No extension (`local`, `github`, `gitlab`): the export runs without pause.

## Extension

- Provided by `allowlist-distribute`; it translates `pause` / `resume` into the request to the layer below.
- The index of the export stays in the layer below; task stores none (D26).

## Rules

- Core knows only pause and resume: no index, node or ordering.
- `resume` runs after the export, on success and on error.
- If the exporting process dies, the layer below resumes by itself. Task sets no delay.
- A paused node delays only its own application; other nodes continue.

## Needed from the layer below (not asked yet, not offered today as far as known)

- A pause/resume of application on one node, released automatically when the requester disappears.
- The index reached at pause, attached by the layer to the exported snapshot.
