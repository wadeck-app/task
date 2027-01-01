# tasks

- `ReadCommands.ts`: list, show, history, links, children, parents, tree, labels
- `WriteCommands.ts`: new, status, links, types, labels, parent, meta, title, description
- `CommentCommands.ts`: comment, comments, comment-edit, comment-rm
- `AttachCommand.ts`: attach
- `DeleteCommand.ts`: delete
- `PriorityAssigneeCommands.ts`: set/unset priority and assignee
- `NextCommand.ts`: next
- `ListFlags.ts`: flag values shared by `list` and `next`
- `StatusCommand.ts`: status list
- `TypeCommand.ts`: type list, add, remove

Tests without a source of the same name:

- `CommentAttach.test.ts`: `comment --attach` on github
- `HistoryCommand.test.ts`: history
- `HolderPidAuto.test.ts`: `--holder-pid auto`
- `ListAndNextCommands.test.ts`: list filters and next
- `TextCommands.test.ts`: new, title, description, find, labels
