# Storage `allowlist-distribute` (TASK-56 step 6)

A wrapper over any storage chain: reads come from the wrapped storage, each write is one message applied by every machine's actor (`actor.md`). Design: `.claude/plans/2026-12-28_storage-plugins-design.md`.

```yaml
storage: { type: allowlist-distribute, options: { storage: { type: local } } }
```

Needs `@wadeck-app/machine-distribute-client` >= 2026.12.31-709 (pinned by `product.test.ts`) and a daemon with actors, else nothing is sent; a message with files also needs the daemon to accept attachments.

**Update `machine` AND task on every machine before the first file.** A daemon from 709 refuses the send otherwise; with an older sending daemon, an older receiver records the message as failed and diverges for good. Task versions of the peers are not checked: an older task keeps the message waiting.

**Never run against a real daemon.**

| Code                                                                   | Holds                                                                                                                                                     |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `task-service/src/plugins/allowlist-distribute/product.ts`             | Every product fact and the ONLY import of the SDK (architecture rule `distribution-sdk-outside-product-file`): client, actor name, fix commands, manifest |
| same folder: `client.ts`, `verdict.ts`, `DistributeBackend.ts`, plugin | The port, the outcome table, the storage                                                                                                                  |
| `task-core/src/distribution/`                                          | The message (sender and actor share it) and the outcome errors                                                                                            |
| `task-service/src/actor/applyConfigSync.ts`, `storage/nodeState.ts`    | Config sync on the receiver; mismatch and divergence warnings                                                                                             |

## Set up replication

**Never run end to end.** Order matters: no machine may write before every machine has finished step 6.

1. Enroll the machines (`machine setup` on the first, `machine join` on each other one, `machine admin approve`). Each needs a running daemon (`machine status`) and task installed.
2. Register the project on each machine under exactly the same name (`project add <dir>`).
3. Stop all task writes on the project, then copy its task data folder `<registry>/projects/<id>/task/data` once from one machine to every other: `tasks/`, `task-index.json` (it holds the number counter), and `idempotency.json` and `attachments/` when present; not `.write-lock`. `<id>` differs per machine. Without identical data, a write on an existing id is refused on the machines that lack it and they diverge.
4. The actor `task` is defined by task itself (local, unsigned: user decision), after `task cli update` and by `task cli register`. By hand, with absolute paths: `machine actor set task -- <node> <npm root -g>/@wadeck-app/task-cli/task-actor.cjs`. Read it with `machine actor list`.
5. Check the actor on each machine: `<node> <task-actor.cjs> --self-check`, run from the home folder. The daemon's child gets a scrubbed environment **without `XDG_CONFIG_HOME`** (`scrubEnv` in `machine-exec`), so it reads the registry in `~/.config/project`: unset the variable for the check. A machine whose registry is elsewhere is not supported as is (on Unix, `/usr/bin/env XDG_CONFIG_HOME=<dir>` before `<node>` in the definition might work: untried).
6. Opt in on **every** machine: edit the project's own `config.yml` (`<registry>/projects/<id>/task/config/config.yml`) by hand, since config sync never sends `storage`:

    ```yaml
    storage: { type: allowlist-distribute, options: { storage: { type: local } } }
    ```

7. Allow the writes on every machine, the sending one included: `task storage manifest > task-manifest.json`, then `machine batch-allow <machine> --manifest task-manifest.json`; the owner signs the set (`machine admin allow-set <machine> <set-id> --all-entries` on the admin machine). Allowing the sending machine itself this way is not verified.
8. On the sending machine: `task storage check -p <project>`, `task config sync -p <project>`, then one test write; read it with `task show` on each machine.

Limits:

- Only the copy of step 3 brings existing tasks to another machine; replication carries later writes only.
- Refused: `labels sync`.
- Schema numbers: `claim` / `release` 4, `setAssignee` / `clearAssignee` 2. The manifest patterns do not hold them: nothing to sign again. A node on an older task keeps a newer message waiting; an older message applies with its old rules (`priority-claim.md`).

## Actor definition

Code: `task-cli/src/commands/install/actorDefinition.ts`, the only place task runs `machine` (without a shell; on Windows the script behind `machine.cmd`). It looks in `PATH`, then next to `node`. It never fails the update or `register`.

| Status (`register --json`, key `actor`) | Case                                                                                 |
| --------------------------------------- | ------------------------------------------------------------------------------------ |
| `defined`, `redefined`, `unchanged`     | no actor; another `<node> .../task-actor.cjs`; already equal (no write)              |
| `foreign`                               | any other program, wrappers included: left alone, warning with the replacing command |
| `not-installed`                         | no `machine`: nothing to do                                                          |
| `too-old`                               | no `machine actor set`: `machine cli update`, then `task cli register`               |
| `failed`                                | the call, its output or the 5 s limit: warning with the fix                          |
| `skipped-dev-build`                     | non-CalVer version, or not under `@wadeck-app/task-cli`                              |
| `switched-off`                          | `TASK_ACTOR_SETUP=off` (set by every test)                                           |

- After an update it runs inside `cli self-check`, only when `UPDATER_SELF_CHECK_CMD` is set: the previous version's updater process is already loaded, so this is the only new code it runs. The outcome is in `task cli update --log`; warnings also on stderr.
- A machine already up to date: `task cli register`.
- Never run against a real `machine`, nor through a real update.

## Message

`task <operation> -v <schema> -c <config hash> -p <project name>`, stdin = the catalogue input. `-v` and `-c` are optional for the actor. Project names: `[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}`.

## Wrapping rules

- `options.storage` required. Refused at open: a storage without `imposedStamps` (github, gitlab; a `remote` peer is checked at the first write), `migrating`, itself (no nesting). `task migrate` refuses a distributed side.
- Unsupported: `labels sync`, expected revision, an imposed stamp (`imposedStamps` false), a status the config does not list (capability `status: mapped`).
- Refused before anything is sent, with the domain error, whatever the local storage would refuse from this node's state (`task-core/src/tasks/taskRules.ts`): unknown task or comment, current status, own or cyclic parent, no parent, self, duplicate, second `duplicateOf`, cyclic or absent link, live lease, stale `expected`, keyed create with other content or in doubt, config sync orphaning a task, blank priority, assignee or comment. Deleting only missing ids sends nothing.
- This node's state can lag its own `--no-wait` or blocked writes: the check then judges the older state.
- `KEY-n` resolves as on the wrapped storage.
- `runBackendContract` runs on it (`distribute.contract.test.ts`; options `eventsBy: 'applier'`, `defaultCommentAuthor`: a comment without author gets the proposer's).
- An operation that arrived as an application (`delivery: application`) is written directly.

## Files

`task attach`, `task new --attach`, `task comment --attach`: same limits as on local (`commentAttachments.ts`); the wrapped storage must keep files (local).

- The files are no payload field: they go beside the message (SDK `attachments`), and `machine` declares, signs and moves them. The alt text travels in the declared name (`shot.png#the alt`, percent-encoded, at most 255 bytes together: `attachmentWire.ts`).
- The sender writes the bytes to a temp folder for the SDK and removes it after the call.
- `create` and `addComment` are schema 2 with files, 1 without; `addAttachments` is schema 2. A node on an older task keeps the message waiting.
- Success only when this node shows each file with the same bytes; else `WriteOutcomeUnknownError`.
- Each actor verifies size and sha256, then the storage copies the file before `done` (same record names on every node: they follow the log order). Deleting the task removes them on every node.
- `DaemonTooOldError` and `AttachmentError`: nothing submitted or written, the daemon's text and fix are shown, exit 1.
- Daemon 709 or later refuses a send with files (`attachments-unsupported`) while a target machine has not said it supports them: `machine cli update` there, `machine wake`, or revoke / leave it aside.
- A holder offline or a purged file blocks or fails the message: `machine status`.

**Signing:** one new entry, `add-attachments` (`task storage manifest`); no field or pattern of the others changes. Until it is signed on a machine, only `task attach` waits there; `new` and `comment` with files use the existing entries.

## Claim, release, next

- The winner is the first message in the log. An applier runs `decideClaim` on the message's `now` / `leaseUntil` (the lease end, sender's clock, as locally) and never looks at its clock or processes.
- Dead-holder takeover (D47): the sender probes and sends `goneHolderPid` / `goneHolderProcStart`; an applier treats that stored holder as gone (same machine only) and no other.
- Success only when this node shows the claim; a lost race is `TaskClaimedError` (`next` tries the following candidate) and records no divergence.
- Refused before sending: what this node already knows (live lease, nobody holds it, wrong holder).
- `release` without `--force` sends the holder read when proposing: a claim that got in between is not released.

## Outcomes (first match)

| Machines                                                       | Command                                                                                                                                                 |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| one `failed`; `applied` with `refused`                         | `DistributedWriteFailedError` (exit 1; module 502)                                                                                                      |
| all `refused`                                                  | `DistributedWriteRefusedError` with their reason, naming sleepers; `TaskConflictError` for `setParent` / `addLink` or an effect this node already shows |
| one `blocked` or `unavailable`                                 | `WriteBlockedError`: may apply later, do not resend (503); the retry names `blockedOn`                                                                  |
| `unreachable`, awaited, unknown state, none applied, call lost | `WriteOutcomeUnknownError` (504)                                                                                                                        |
| this machine (`self`) not `applied`                            | `WriteOutcomeUnknownError`                                                                                                                              |
| all awake applied                                              | success                                                                                                                                                 |

- "Applied here" is the `self` entry; a daemon too old to say: the effect must be read back (a later write changing it gives a false unknown, never a false success). A create or comment must be found in both cases (its id derives from the message id).
- Sleepers go to `deferredOn`; `ignored` machines are listed, not judged. Success adds `state: "applied"` and `deferredOn` to the CLI JSON.
- `blocked` / `unavailable` do not end the wait: the daemon answers at its ceiling (600 s by default). Interrupting does not cancel the write.
- `--no-wait`: `SUBMITTED, not applied`, exit 3, `state: "submitted"`. Refused on other storages; no effect on reads (said).
- Keyed create: the key travels; each node's journal dedupes.
- Client warnings (a machine lacks the allow entry, the message waits there): never a result. CLI prints `warning:` on stderr at submission; module answers carry `readNotices` (no view shows them) and the task log keeps them.

## Size limit

The daemon refuses a message over its `log.maxCommandBytes` before submitting it; its answer (size, limit, setting, fix) is passed through. task itself refuses only a payload over 64 KiB (the actor's bound). Long texts, large config syncs and big deletions can exceed the daemon's default.

## Queue warnings

Commands and `storage check` of a distributed project read the actor queue of THIS machine: blocked, unavailable or unusable is a warning with the fix; a daemon that cannot be asked is an error line. Other machines' queues show only in a write's answer. The module does not show these warnings.

## Config sync and warnings

- `task config sync`: sends `statuses, types, priorities, fields, defaults, board` as the project's layers write them; an absent key is removed on the receiver. Never `storage`.
- Receiver: replaces those sections only (other bytes kept), validates the whole config and the existing tasks, backup `config.yml.before-sync`. A file not in block style is left alone.
- Each message carries a hash of the sender's config as its project layers resolve it (the global `~/.task/config.yml` is left out: sync never sends it). A difference is applied, logged and warned by project commands and `storage check` until the hashes agree.
- A refusal of a message on a node (including a synced config it cannot load or edit) is kept in `<data>/distribution-state.json` as a divergence until the file is deleted (no command does it; the warning's fix says how to repair first).
- Not recorded: a claim or release that lost its race, and a refusal whose effect already holds on the node (same status, link present or absent as asked, no parent, comment gone, every id to delete gone).
- `type add|remove` and the board editors still write THIS machine only: run `task config sync` after.

## Allow patterns

`task storage manifest` prints on stderr how to define the actor (absolute paths of this install, also an `actor` line of `storage check`) and on stdout the `machine batch-allow` manifest: one permanent entry per operation, `actor: task`, stdin JSON with a closed `stdin.fields` list derived from the operation catalogue (`task-core/src/distribution/actorWire.ts`). Check with `machine batch-allow --check`.

`-c` and `-p` stay typed placeholders: the config hash changes with every config change, and one entry per project would pass the 50 entries of a manifest.

| Catalogue shape                        | On the wire                                   |
| -------------------------------------- | --------------------------------------------- |
| task or comment id                     | `name`: 1..64 letters, digits, `_`, inner `-` |
| nullable text (`setAssignee.expected`) | `''` for null                                 |
| list of ids (`deleteTasks.ids`)        | list of `{"id": ...}`, at most 500            |
| boolean (`force`, `renew`)             | enum `true` / `false`                         |
| `holder`, `goneHolder`                 | one key per member (`holderPid`: int)         |
| config object (`syncConfig`)           | one optional text of JSON per shareable key   |

What the format cannot express, checked by the actor only:

- Texts the catalogue does not limit (status, type, label, meta key and value, title, description, not-before): declared `text` max 65536, the payload bound.
- `idempotencyKey`: its minimum of 8 and its characters.
- The content of each `syncConfig` text.

## Golden fixtures

`task-cli/src/actor/golden/`: the messages of schemas 1 and 2 and their effect on disk. A difference means a new schema number; `UPDATE_GOLDEN=1` rewrites the effects.

## Limits of the client

- Reasons arrive ASCII only, cut at 200 characters: non-ASCII text in a refusal or a config sync note shows as `?`.
- No domain error type crosses machines: a refusal is its text.
- `skip` is not reported to task.

## Not built or unverified

- `KEY-n` numbers are given by each machine's copy: not verified to agree across machines.
- No ignore list of projects.
