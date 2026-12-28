**Goldfish result: 6/10 PASS, fix the gaps before starting.** The file calls itself "PROPOSED, not validated" (header).

**1. Problem and wrapping**
- Problem: **NOT DOCUMENTED**. The closest is "Every node holds all tasks" (§ `allowlist-distribute`), which states a property, not a need. "allowlist" is not explained either.
- Wraps: any storage chain in `options.storage` (encryption, encoding, `remote`, a database). No transport, no storage-type list (§ `allowlist-distribute`).

**2. Submit and apply** (§ `allowlist-distribute`, table)
- The command path (CLI or module) reads the wrapped storage and submits each write to machine.
- The actor applies the message on the wrapped storage, never through the distribute part.
- No loop: they are two programs, and an operation that is already an application is never submitted again.

**3. `task new` from A to B**
1. A's command submits one message for one user action (§ `allowlist-distribute`, § Messages).
2. The message carries type, payload, id, time, author and schema number. The project is identified by name (proposed) (§ Messages).
3. machine runs B's actor, which answers `claim`, applies, publishes local events, then commits (§ Actor, § Claim then commit).
4. The task id derives from the message id; `KEY-n` is a local increment in the same apply order (§ Idempotence).
5. A shows "applied on N machines" and re-reads the task from its wrapped storage (§ Writes, outcomes, verdict).

Whether A's own node gets the message by this path is listed as **to verify** (§ Open).

**4. Actor dies after writing, before answering**
- Only that message comes back, before later ones, with `redelivery: true`. Attempts are bounded, then the queue blocks (§ Claim then commit).
- The replay rolls forward, and a step whose value is already stored counts as done (§ Idempotence).
- Events are republished, at least once (§ Events and assignment).
- A create cut between the task file and the index fails on replay today (§ Idempotence); step 4 fixes it.

**5. `refused`, `failed`, `unavailable`**

| Answer | Queue (§ Claim then commit) | Caller (§ Writes, outcomes, verdict) |
| --- | --- | --- |
| `refused` | committed, continues | all refused: domain error; mixed with applied: `divergence` |
| `failed` | blocks until retry or skip | `DistributedWriteFailedError` |
| `unavailable` | stays at head, attempt not counted | `OutcomeUnknownError` |

**6. Events** (§ Events and assignment)
- Normal apply: each node's actor publishes the usual events to its own queue; the command path returns none.
- Redelivery: the events are republished.
- Catch-up: no event.
- **Conflict:** nothing says which rule wins for a redelivery flagged as catch-up. This is likely, since `catchup` is also true after a daemon restart or update.

**7. Different task versions** (§ Message versions, proposed)
- A newer task reads all older schema numbers as long as the log keeps the messages.
- An older one answers `unavailable: update task`.
- The effect of each (type, number) is frozen.
- `remote` peers with different numbers refuse with "update the older node" (§ Storage contract).

**8. Project configuration** (§ Config sync)
- Sync is on demand (`task config sync`, proposed), recommended at project initialisation, never enforced.
- Shared: statuses, types, priorities, fields, defaults, board.
- Never shared: the `storage` section, local paths, tokens, anything node-specific.
- A hash mismatch still applies, with a log line and warnings until aligned.

**9. Steps 1 to 4** (§ Order of work)

| Step | Work | Tests |
| --- | --- | --- |
| 1 | Plugin host (core points), `transport` point | **NOT DOCUMENTED** |
| 2 | Operation catalogue | a test per operation |
| 3 | `strategy` -> `storage`, one commit | **NOT DOCUMENTED** |
| 4 | Imposed id, time, author and idempotence | not tied to the step; § Quality gives storage cut and replay |

§ Quality asks for test-first on every scenario, and § Order of work for a green end-to-end path at every commit.

**10. Out of v1**
- `ssh` transport, a real peer entry point for `remote`, `allowlist-run`, snapshot and checkpoints (header).
- `claim`, `next`, `release`, attachments (§ Carried in v1).
- `migrating` or `task migrate` with a distributed side (§ `allowlist-distribute`).
- Plugin-declared points and several extensions per plugin (§ Extension points).

| # | Result |
| --- | --- |
| 1 | GAP |
| 2 | PASS |
| 3 | GAP |
| 4 | PASS |
| 5 | PASS |
| 6 | FAIL |
| 7 | PASS |
| 8 | PASS |
| 9 | GAP |
| 10 | PASS |

**Score: 6/10 PASS. Fix gaps before starting.**

**Also found while reading**
- `submit` settles only `applied`, `refused`, `failed` or unknown, but the verdict table also has `blocked` -> `WriteBlockedError` (§ Writes, outcomes, verdict).
- `task config sync` is in neither § Carried in v1 nor § Order of work.
- There is one queue per actor, not per project, and a missing project is `failed`. So one unregistered project blocks writes for every project on that node.

**Suggested fixes:** state the problem in one sentence, let "catch-up" or "redelivery" explicitly win, add tests to steps 1, 3 and 4, and say whether `config sync` is in v1.
