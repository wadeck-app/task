# dsl-views

YAML pages and widgets; each `.yaml` here is referenced by `manifest.json` (`manifest.test.ts`). The header comment of a view documents it.

- `tasks-page.yaml`: task list, one project or all
- `task-page.yaml`: one task. GENERATED from `variants/`, do not edit
- `new-task-page.yaml`: create a task
- `delete-page.yaml`: preview then confirm a deletion
- `board-page.yaml`: Kanban board of a project
- `tree-page.yaml`: task hierarchy
- `types-page.yaml`: task types
- `projects-page.yaml`: read-only project list
- `tasks-widget.yaml`: dashboard widget
- `project-board-panel.yaml`: board on the project module's project page
- `project-board-settings.yaml`: board configuration on the project module's "Board" tab
- `variants/`: sources of `task-page.yaml`: `_page.yaml` (sources, actions, base view), `_sections.yaml` (main column blocks), `_shared.yaml` (reusable fragments). No README there: `taskPageVariants.test.ts` pins the file list.
