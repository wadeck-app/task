# Storage `allowlist-distribute` (TASK-56 step 6)

A wrapper over any storage chain: reads come from the wrapped storage, each write is one message applied by every machine's actor (`actor.md`). Design: `.claude/plans/2026-12-28_storage-plugins-design.md`.

```yaml
storage: { type: allowlist-distribute, options: { storage: { type: local } } }
```

Needs `@wadeck-app/machine-distribute-client` >= 2026.12.29-691 (pinned by `product.test.ts`; older ones run the message as a shell command) and a daemon with actors, else nothing is sent. **Never run against a real daemon.**

| Code                                                                   | Holds                                                                                                                                                     |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `task-service/src/plugins/allowlist-distribute/product.ts`             | Every product fact and the ONLY import of the SDK (architecture rule `distribution-sdk-outside-product-file`): client, actor name, fix commands, manifest |
| same folder: `client.ts`, `verdict.ts`, `DistributeBackend.ts`, plugin | The port, the outcome table, the storage                                                                                                                  |
| `task-core/src/distribution/`                                          | The message (sender and actor share it) and the outcome errors                                                                                            |
| `task-service/src/actor/applyConfigSync.ts`, `storage/nodeState.ts`    | Config sync on the receiver; mismatch and divergence warnings                                                                                             |

## Message

`task <operation> -v <schema> -c <config hash> -p <project name>`, stdin = the catalogue input. `-v` and `-c` are optional for the actor. Project names: `[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}`.

## Wrapping rules

- `options.storage` required. Refused at open: a storage without `imposedStamps` (github, gitlab; a `remote` peer is checked at the first write), `migrating`, itself (no nesting). `task migrate` refuses a distributed side.
- Unsupported: claim, release, `next`, attachments, `labels sync`, expected revision.
- An operation that arrived as an application (`delivery: application`) is written directly.

## Outcomes (first match)

| Machines                                                       | Command                                                                                |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| one `failed`; `applied` with `refused`                         | `DistributedWriteFailedError` (exit 1; module 502)                                     |
| all `refused`                                                  | `DistributedWriteRefusedError` with their reason (text only, not the domain error)     |
| one `blocked` or `unavailable`                                 | `WriteBlockedError`: may apply later, do not resend (503); the retry names `blockedOn` |
| `unreachable`, awaited, unknown state, none applied, call lost | `WriteOutcomeUnknownError` (504)                                                       |
| this machine (`self`) not `applied`                            | `WriteOutcomeUnknownError`                                                             |
| all awake applied                                              | success                                                                                |

- "Applied here" is the `self` entry; a daemon too old to say: the effect must be read back (a later write changing it gives a false unknown, never a false success). A create or comment must be found in both cases (its id derives from the message id).
- Sleepers go to `deferredOn`; `ignored` machines are listed, not judged. Success adds `state: "applied"` and `deferredOn` to the CLI JSON.
- `blocked` / `unavailable` do not end the wait: the daemon answers at its ceiling (600 s by default). Interrupting does not cancel the write.
- `--no-wait`: `SUBMITTED, not applied`, exit 3, `state: "submitted"`. Refused on other storages; no effect on reads (said).
- Keyed create: the key travels; each node's journal dedupes.

## Size limit

The daemon refuses a message (`{text, stdin, actor}` as JSON) over its `log.maxCommandBytes` (default 6000, at most 16384) before submitting it; task adds the fix, and refuses above 16384 without calling it. Long texts, large config syncs and big deletions hit it. The manifest allows 16k of stdin.

## Queue warnings

Commands and `storage check` of a distributed project read the actor queue of THIS machine: blocked, unavailable or unusable is a warning with the fix; a daemon that cannot be asked is an error line. Other machines' queues show only in a write's answer. The module does not show these warnings.

## Config sync and warnings

- `task config sync`: sends `statuses, types, priorities, fields, defaults, board` as the project's layers write them; an absent key is removed on the receiver. Never `storage`.
- Receiver: replaces those sections only (other bytes kept), validates the whole config and the existing tasks, backup `config.yml.before-sync`. A file not in block style is left alone.
- Each message carries a hash of the sender's effective config. A difference is applied, logged and warned by project commands and `storage check` until the hashes agree.
- A refusal of a message on a node is kept in `<data>/distribution-state.json` as a divergence until the file is deleted.
- `type add|remove` and the board editors still write THIS machine only: run `task config sync` after.

## Allow patterns

`task storage manifest` prints the `machine batch-allow` manifest: one permanent entry per operation, `actor: task`, typed `-v`, `-c`, `-p`, open JSON stdin (no `stdin.fields`). Check with `machine batch-allow --check` (not run here).

## Golden fixtures

`task-cli/src/actor/golden/`: the messages of schema 1 and their effect on disk. A difference means a new schema number; `UPDATE_GOLDEN=1` rewrites the effects.

## Limits of the client

- Reasons arrive ASCII only, cut at 200 characters: non-ASCII text in a refusal or a config sync note shows as `?`.
- No domain error type: a refusal is its text.
- `skip` is not reported to task.

## Not built or unverified

- `runBackendContract` is not run on this storage.
- `distribute.ignoreProjects`, the actor declaration in `storage check --json`.
- The module board refreshes such a project at the 30 s cadence.
