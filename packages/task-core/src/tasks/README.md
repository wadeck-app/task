# tasks

Rules on a task shared by every storage. Pure: no file, no network. Tests sit next to their source.

- `taskFields.ts`: priority, assignee, claim decision
- `taskRules.ts`: refusals that depend on stored state (links, parent, status)
- `taskClosedError.ts`: claim of a closed task
- `taskComments.ts`: comment limits and errors
- `commentAttachments.ts`: attachment limits and comment body
- `taskAttachments.ts`: attachment record and file naming of local tasks
- `pruneForest.ts`: keep matching tree nodes and their ancestors
