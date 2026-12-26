# Design: the `distribute` plugin of task (applier built and tested locally; no real network, nothing signed)

Status: accepted by the coordinator 2026-12-25. Sources: machine `.claude/specs/2026-12-25_ordered-log/tool-applier-contract.md` section 9 (PROPOSED), `2026-11-13_machine-network/command-aliases.md`. Built: `task-service/src/distribute/apply/` (applier, tested with simulated `MACHINE_LOG_*`). Not built: `task apply` entry, staged launcher, aliases and allow-set printers. Not verified on real machines.

## Principle

Task owns, in this plugin: the alias definitions, the allow-set, the applier. Machine reads nothing from it and knows no tool; the admin signs with existing verbs (`machine admin alias`, `machine batch-allow --manifest`). Interactive `task new` stays the proposer: it submits `machine distribute --stdin -- <@task> new ...` (result: `machine distribute result <id>`) and does not write locally. Two layers (user rule 2026-12-25: task core and CLI are machine-agnostic): GENERIC, in task: `task apply <op> -p <project> --entry <id> --at <iso> --actor <name> --self <name> --schema <n> [--stdin]`, which knows no transport. ADAPTER, in the plugin (`task-service/src/distribute/machine/`, staged as `task-apply.cjs`): reads machine's context (`MACHINE_LOG_*`), maps it onto those options and calls the generic command. The alias `<@task>` expands to the adapter. An architecture rule forbids `MACHINE_LOG_` outside the plugin.

## Typed command catalogue (first two)

| Alias command (replicated text) | Stdin body | Applier effect on every node |
| --- | --- | --- |
| `<@task> new -p <p:name> --schema <s:number> --stdin` | JSON `{title, description?}` only (schema 1), utf8-text, max 16 KiB | id = 8 base-36 chars derived from `--entry` (the adapter passes the proposal id); the project counter gives the number; time = `--at`; requester = `--actor` |
| `<@task> claim -p <p:name> --schema <s:number> --task <t:name> --claimant <c:name>` | none | first claim by log order wins; a live lease held by another claimant fails with cause `already claimed by <claimant>`; lease starts at `--at` |
| `<@task> result -p <p:name> --schema <s:number> --task <t:name> --outcome <o:name> --worker <w:name> --stdin` | JSON `{comment (1 to 2000), executionId?}`, utf8-text | a comment `Flow <outcome> on <worker> (run <id>): <comment>` by `flow@<worker>` on the task; the same text twice is a no-op; outcome outside completed/failed/cancelled/refused is refused (exit 10); no status change |

- One command per operation, values typed, free text only in the stdin body. An operation the admin does not list (for example delete) cannot run. Next operations: set-status, comment, set-*, link, release, delete (later, each its own entry).
- Who acts: the adapter maps the authenticated `MACHINE_LOG_PROPOSER` to `--actor`, and never reads `MACHINE_LOG_ORIGIN`. The claimant of a claim is a NAME CARRIED IN THE COMMAND (`--claimant`), never the origin: the origin is not authenticated (MACH-280), so until that is fixed an enrolled machine can forge any claimant. `holder` host/pid are NOT carried (not deterministic).
- `task next` is not replicated: it picks locally. A worker proposes `claim <id>` on the task it chose; the log decides.
- The duration range and the `name` type of ids are to be fixed with `machine run --explain-pattern` (existing task ids are 8 base-36 characters, not hex).

## Alias definitions per OS

One alias `task` per target node, signed by its admin. Text = printable ASCII, single spaces, max 512, `[A-Za-z0-9._/:@+-]` only in a typed entry.

| OS | Text (example, the admin chooses per node) |
| --- | --- |
| Windows | `C:/App/nodejs/node.exe <global modules>/@wadeck-app/task-cli/bin/task.js distribute apply` |
| Linux, macOS | `<node>/bin/node <node prefix>/lib/node_modules/@wadeck-app/task-cli/bin/task.js distribute apply` |

- OPEN (blocks Windows default installs): a path with a space (`Program Files`) or `~` (8.3 name) cannot be a fixed word of a typed entry. The node needs a space-free `node` path. Task cannot fix it; `task distribute check` says so.
- D-ALIAS-GLOBAL-INSTALL (user, 2026-12-25): the alias points at the GLOBAL npm install (`<package>/bin/task.js distribute apply`), no staged script. `task distribute apply <op> ...` reads the entry from the environment (task-service adapter) and runs the generic `task apply`; exit 3 becomes 10, 4 becomes 75. D-ALIAS-REINSTALL: when the install path changes, the only consequence is signing the new alias text again; nothing compensates. `task distribute check --signed <text>` says when the signed text is not this install's.
- The staged `apply/task-apply.cjs` and its staging in `task cli register` are removed (TASK-48); the old files on the nodes were deleted by hand.
- `task distribute aliases [--json]` prints the exact text per OS for this machine; the admin runs `machine admin alias`.

## Allow-set

Machine-owner builds ONE admin-signed network-wide document per tool (`distribute-allow`, typed templates, same grammar as `task strategy allow-entries --json`). `task distribute allow-set` PRINTS that body: one template per operation (the two catalogue lines; stdin json / utf8-text / 16k for `new`), nothing per (target, proposer) pair. Task submits nothing. A node whose set lacks an operation refuses it and diverges; `task distribute check` prints what this node should have.

## Apply-schema and upgrade rule

Every command carries `--schema <n>` (current: 1). The applier refuses an unknown number loudly, with cause and the fix `update task on this node (task cli update)`, and never guesses. Rule: every node runs the new task BEFORE a new operation or schema is proposed; an entry replayed on a not-yet-updated node fails there and its state diverges.

## Idempotence

Declared `idempotent: true`. Task has no single atomic write across a task file and its index, so dedupe is by STATE, not by journal: `new` finds the derived id already present and exits 0; `claim` finds the same proposer already holding and exits 0. A crash replay with the same `--entry` is therefore a no-op. The applier writes through the existing local backend (write lock, `writeFileAtomic`).

## Project identity

The replicated project reference is the registry NAME (`-p <p:name>`), the same on every node. A node without that project fails the command (`unknown project <name>`, the log goes on, no repair). Existing tasks of a project are not imported: only later commands replicate. `task distribute check` lists the projects missing here.

## Effects outside the state

Queue events fire only on the node where `--self` equals `--actor` (the adapter maps `MACHINE_LOG_SELF` and `MACHINE_LOG_PROPOSER`; rule of contract 9.2 (7)); the others apply silently. Attachments do not replicate (16 KiB limit, O-5 undesigned): refused at submit with the fix.

## Remote transport

`task serve` and the `remote` strategy are being removed (user decision 2026-12-25); typed commands of this plugin replace them. Nothing here depends on them.

## Exit codes (machine distribute)

The applier ends 0 done (also already applied), 10 refused (the entry loses or is wrong on every node: a second claimant, a bad body), 75 unsupported (unknown schema or operation: update task on this node), any other non-zero failed. Generic `task apply` uses 0, 1 failed, 3 refused, 4 unsupported; the staged adapter maps 3 to 10 and 4 to 75.

## Allow-set per target

No message-rights manifest and no `distribute-allow` document (machine-owner, 2026-12-25): `task distribute allow-set` prints the templates, and the admin builds a `batch-allow` manifest v1 per target from them.
