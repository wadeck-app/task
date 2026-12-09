# Three-layer components (dsl-view model) for dsl-lib-task

Source: dsl-owner, 2026-12-09 (rules in `app-core-cli check` >= 2026.12.9-306; reference `dsl-view/.claude/docs/dsl-renderer-consumer-reference.md`, "The three layers of an app"; inventory `dsl-view/.claude/docs/inventory.md`).

## Measure (task, 2026-12-09, local tools: app-core-cli 2026.12.9-308, dsl-renderer 2026.12.9-485)

- `npm run check` in `packages/app-module-task`: 1194 problems = 1190 `no-styling-in-business` + 3 `no-duplicate-of-dsl-ui` + 1 version skew (dsl-ui 485 is newer than the shell's 484).
- All findings are in `packages/dsl-lib-task/src/components/` (44 non-test `.tsx` files).
- With the lockfile of before the update (app-core-cli 2026.11.21, dsl-renderer 2026.11.27) the rules do not run: CI is green. Moving the lockfile without the work below turns `check` (a CI step) red.

## Rules

| Layer | Where | Contains |
| --- | --- | --- |
| Business | `src/components` | logic and calls to dsl-ui, no markup, no `className`, no `lucide-react` |
| Fork | `src/components/forks/` | markup and classes, each with a true `@fork` block (`@upstream`, `@lacks` >= 20 characters, `@considered` = existing dsl-ui components) |

A duplicate of dsl-ui (our `Dialog`) is replaced by the dsl-ui component when it does the job, else renamed and justified as a fork.

## Phases

1. Mechanical, no behaviour change: for each styled component, read the inventory; use the dsl-ui component when it does the job; otherwise move the file to `forks/` with a true `@fork` block. Entries (`npm run entries`) and imports follow. Generate `src/generated/known-keys.json` (`generateKnownKeysManifest`, committed, freshness-tested).
2. Gate: the lockfile moves (app-core-cli, dsl-renderer, dsl-ui) in the SAME commit as the work, never before: `check` must be green. dsl-ui stays at the version the shell serves until the shell updates.
3. Later, per fork: hand a mature generic component to dsl-owner (`@upstream`), then replace the fork by the dsl-ui component.

## Verification

Every visual change is checked in a real shell at 1440 and 390 px (CLAUDE.md, Task page, Kanban board, Tree page). The unit tests of dsl-lib-task stay green; `npm run entries` and `npm run css` freshness tests stay green.

## Out of scope here

Softening the rules (`$severity`) is a stop-gap only if phase 1 cannot finish in one go; it is logged with the files and counts it hides.

## Phase 3 candidates (review of the 44 @fork blocks, 2026-12-09)

Batch 1 (todo #99, dsl-ui 484): `ChipRow` REPLACED by `HorizontalStack` with `wrap: true` (views, TaskList, sortControls; fork and test deleted). `ProgressSummary` KEPT (Progress: no ring, no segments, text placement and bar height differ; only TaskChecklist uses it). `TabPanels` DELETED (D52: no view or component used it; Tabs and PageTabs have no count per tab, so a fork comes back only when a view needs counts). Domain-specific (`@upstream none`) stay forks. `ActionSelect` is the only one with a generic upstream name proposed.
