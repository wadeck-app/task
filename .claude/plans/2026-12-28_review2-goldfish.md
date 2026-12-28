## Answers

**1. Problem and what it wraps** (§Need, §`allowlist-distribute`)
Several machines work on the same project's tasks. Every node holds all of them, and a write on one is applied on all, sleepers included. It is a `storage` wrapper over any storage chain in `options.storage` (encryption, encoding, `remote`, a database).

**2. Who submits, who applies, why no loop** (§`allowlist-distribute`)
- The command side (CLI or module) reads the wrapped storage and submits each write to machine.
- The actor applies the message on the wrapped storage, never through the distribute part. These are two programs, hence no loop.
- An operation that is already an application is never submitted again, including through a distributed peer.

**3. `task new` from A to B** (§Messages, §Actor, §Claim then commit, §Safety rules, §Writes)
1. The CLI on A resolves references to canonical ids and builds one message (create, with compound inputs). It carries message id, time, author, schema number, project name and config hash. An over-limit message is refused before sending.
2. The CLI submits to machine and waits.
3. On B, machine runs the admin-signed start command and writes JSON lines to stdin. The actor claims the message.
4. The actor matches the project by exact name, checks it is opted in and validates the payload.
5. It applies to the wrapped storage. The task id derives from the message id, and `KEY-n` is incremented.
6. It publishes B's local events, then commits `applied`.
7. A re-reads the task and shows "applied on N machines".

That the proposer's node gets the message by the same path is listed under §Open "To verify". The awaited SDK call is not published (§Writes).

**4. Actor dies after writing, before answering** (§Claim then commit, §Idempotence)
The same message comes back before later ones, with `redelivery: true`. Replay rolls forward, and each step skips an effect already stored. Attempts are bounded, then the queue blocks. A create cut between the task file and the index fails on replay today; step 4 fixes it.

**5. `refused`, `failed`, `unavailable`** (§Claim then commit, §Failed message, §Writes)

| Answer | Queue | Caller |
| --- | --- | --- |
| `refused` | committed, continues | domain error if all refused; `divergence` if mixed with `applied` |
| `failed` | blocks until retry or skip | `DistributedWriteFailedError`; later calls get `blocked` |
| `unavailable` | stays at head, no attempt counted, redelivered on events only | `OutcomeUnknownError` |

**6. Events** (§Events and assignment, §Safety rules)
- Normal apply: each node's actor publishes the usual events locally, proposer included. The command path publishes none.
- Redelivery: the events are republished (at least once).
- Catch-up: no event, redelivered or not. Each suppressed event is logged.

**7. Different task versions** (§Message versions (proposed), §Storage contract)
A newer task reads all older schema numbers while the log keeps messages. An older one answers `unavailable: update task`. The effect of a (type, number) is frozen. `remote` peers with different numbers refuse with "update the older node".

**8. Config alignment** (§Config sync, §Safety rules)
- Alignment is on demand through `task config sync` (proposed name), never enforced.
- Synced: statuses, types, priorities, fields, defaults, board.
- Never synced: the `storage` section, local paths, tokens, anything node-specific.
- The merge touches only listed keys, validates the whole result and writes atomically with a backup.
- Each message carries a config hash. A mismatch is applied, but logged and warned until aligned.

**9. Steps 1 to 4** (§Order of work)

| Step | Work | Tests |
| --- | --- | --- |
| 1 | Plugin host, `transport` point | registration, defaults, errors |
| 2 | Operation catalogue | one test per operation |
| 3 | Rename `strategy` to `storage` | old key and old `type: remote` messages |
| 4 | Imposed id, time, author, idempotence | cut and replay per operation, id traversal |

**10. Out of v1** (header, §Carried in v1, §v2)
- `ssh` transport, a real `remote` peer entry point, `allowlist-run`.
- Snapshot and checkpoints (v2).
- `claim`, `next`, `release` and attachments, until specified.

## Gaps
- **Q6, events on replay:** a redelivery republishes the events, but already-stored steps are skipped. The file does not say how event payloads (for example the old status) are rebuilt once the old value is overwritten.
- **Q8, syncing a diverged node:** the sync message carries an "expected previous hash". A node that already differs would seemingly fail that check, which is the node that needs the sync. The file gives no way to align it, nor says whose previous hash is expected.

Smaller points, not counted in the score:
- §Safety rules says a missing bundle answers `unavailable`, but not what answers when the actor cannot run.
- §Writes lists no per-machine line for `unavailable`, so "update task" may never reach the user.
- `task config sync` is missing from "Carried in v1" and appears in §Order of work only among step 6's tests.
- Step 3 tests old `type: remote` messages but removes `REMOTE_REMOVED_HINT`, and the replacement message is not given.

| # | Result |
| --- | --- |
| 1 | PASS |
| 2 | PASS |
| 3 | PASS |
| 4 | PASS |
| 5 | PASS |
| 6 | GAP |
| 7 | PASS |
| 8 | GAP |
| 9 | PASS |
| 10 | PASS |

**Score: 8/10 PASS**

**Fix gaps before starting.** Both gaps affect steps 4 to 6 (replay and config sync), so steps 1 to 3 could start now.
