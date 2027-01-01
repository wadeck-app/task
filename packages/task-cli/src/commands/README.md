# commands

Parsing and output only; the rules live in task-service.

- `projectCommands.ts`: map of the commands that need a project
- `removedCommands.ts`: replacement line for `claim` / `release`
- `globalConfigDir.test.ts`: `~/.task` is not migrated as a legacy log dir
- `tasks/`: commands on tasks
- `projects/`: views across projects
- `storage/`: storage, migration and distributed commands
- `install/`: `task cli ...`: registration, updates, actor setup
