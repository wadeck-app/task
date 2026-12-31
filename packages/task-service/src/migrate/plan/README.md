# migrate/plan

Reads the source and decides, before any write.

- `migratePlan.ts`: the plan of every task and the losses
- `mapTask.ts`: what one source task becomes on the target
- `migrateSelection.ts`: the subset picked by `--only-open`, `--status`, `--ids`, `--limit`
- `hierarchyPlan.ts`: creation order, parents first
- `lossLedger.ts`: collects the loss table
- `canonicalJson.ts`: canonical text and hash for comparisons
- `sourceContent.ts`: hashes of a source task, to detect a change before a switch
- `holder.ts`: which project holds the tasks of a `remote` side
