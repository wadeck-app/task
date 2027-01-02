# Actor (`task-actor.cjs`, TASK-56 step 5)

Applies the messages `machine` delivers, one child process per queue. Design: `.claude/plans/2026-12-28_storage-plugins-design.md`; protocol: `machine` repo, `.claude/plans/2026-12-28_actor-delivery.md` (MACH-331, draft).

| Code                             | Holds                                                                                                       |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `task-cli/src/actor/protocol.ts` | The whole wire format (lines, command shape, `at`): a protocol change edits this file                       |
| `task-cli/src/actor/` (rest)     | Loop, redaction, transient record, entry. Imports task-service, task-core and `node:` only; never `console` |
| `task-service/src/actor/`        | Payload rules, project lookup, operation to use case, recorded reads, error table, self-check               |

The bundle sits at the root of the installed task-cli package. It reads messages on stdin; `--self-check` exits 1 on a problem. Diagnostics go to stderr and `task cli logs` (`actor: ...`).

## Message

- `command`: `task <catalogue operation> [-v <schema>] [-c <sender config hash>] -p <exact registry name>` (`distribute.md`); a newer schema is `unavailable`. `stdin`: the operation's JSON input, at most 65536 bytes, in its wire form (`distribute.md`, "Allow patterns").
- Carried: `create`, `updateStatus`, `setText`, `setType`, `clearType`, labels, meta (not-before is the meta key `notBefore`), parent, links, comments, priority, assignee, `claim`, `release` (schema 4; `distribute.md`, "Claim, release, next"), `syncConfig`, `deleteTasks` (1 to 500 ids, cascade already resolved by the sender), `addAttachments`. Refused: reads, `syncLabels`, `expectedRevision`, `attachments` inside `stdin`.
- Files: the line's `attachments: [{name, size, sha256, path}]`, only on `create`, `addComment`, `addAttachments` (`distribute.md`, "Files"). `path` is read-only and may vanish after `done`: the storage copies before the answer. A missing file, another size or sha256, or a schema 2 message delivered without files is `unavailable`, nothing written. A redelivery of an applied message does not read them.
- Ids are full ids: a prefix or `KEY-n` is refused.
- `index` is required (`machine` a6c788c or later; absent = `unavailable`), `stdin` optional.
- `at` is in SECONDS (`machine`'s clock). The stamp time is `at` plus `index % 1000` milliseconds: messages of one second are distinct and ordered, except across a multiple of 1000 of the index.

## Opt-in (fail closed)

Only a project whose OWN `config.yml` says this is written; `options.storage` (required) is the storage written to:

```yaml
storage: { type: allowlist-distribute, options: { storage: { type: local } } }
```

Anything else (no section, another type, no `options.storage`, another option or `fidelity` on the wrapper) is `unavailable` with that fix, no write.

## Answers

| Result        | When                                                                                                                                                              |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `applied`     | Written, or a duplicate keyed create (the reason names the task)                                                                                                  |
| `refused`     | Domain refusal, bad payload                                                                                                                                       |
| `ignored`     | No project of that exact name in a registry that lists others                                                                                                     |
| `unavailable` | No project of that name while the registry is replicated (`isReplicationOn`: its `project add` may not have arrived), unreadable or empty registry, two projects of that name, config, credentials, unreachable, storage without `imposedStamps`, unknown operation or protocol version |
| `failed`      | Anything else (lock timeout, I/O, partial write)                                                                                                                  |

## Redelivery

- The stamp id is the message id; the storage derives task and comment ids from it.
- `<config dir>/actor/<id>.json` holds the reads made before the first write, then the events and the answer. A redelivery answers those reads from the record, so the use case builds the same events; once applied, it only republishes them.
- The file is removed when the NEXT message arrives, not at `done`, so a lost answer is still found.
- A keyed create cut midway runs again (the journal entry records `operationId`).
- Events are published before `done`; none with `catchup` (each is logged). A partly done write publishes what was stored; a retry may repeat it.

## Not built or unverified

- No actor declaration or ignore list.
- Status, type and priority are checked against the local config (the design says no re-validation): a drifted node answers `refused`.
- The protocol carries no schema number: the command does.
- Never run under `machine`. Its child gets a scrubbed environment and the home dir as cwd: run `--self-check` there.
