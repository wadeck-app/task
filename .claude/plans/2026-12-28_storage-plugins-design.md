# Design: storage plugins and the `transport` point of `remote`
PROPOSED, not validated (the 2026-12-27 version was validated on 2026-12-28, then changed by the actor design). "(proposed)" marks what is not ruled. Facts about machine come from its owner or specs, unverified by task-owner; its actor support is not verified as built.

Not in v1: `ssh` transport (only the example proving `transport` is generic), a real peer entry point for `remote`, `allowlist-run` (until its allowed-command set is ruled), snapshot and checkpoints (v2).

## Need
Several machines work on the same project's tasks: every node holds all of them, and a write made on one is applied on all, sleepers included.

## Vocabulary
- Extension point: a slot with a contract, declared by task core or by a plugin; asks for an extension, `required` or `optional`. Extension: an implementation put in it.
- Plugin: one cohesive feature providing extensions, never grouped with an unrelated one. Wrapper: a plugin with no implementation of its own; it uses other plugins through its options, plus glue.
- Actor: the program machine delivers messages to.

## Extension points
| Point (declared by) | Needs | Extensions |
| --- | --- | --- |
| `storage`, was `strategy` (core) | required, one per project, default `local` | `local`, `github`, `gitlab`, `migrating`, `remote`, `allowlist-distribute` |
| `ordering` (core) | required, one | `priority-then-oldest` |
| `transport`, how this node talks to ONE other node (plugin `remote`) | required by `remote` | `local`; `ssh`, `allowlist-run` not in v1 |

Plugin host: a plugin registers `{point, id, ...}`, ids unique per point (`storage:local`, `transport:local`); each point declares its default (`storage`: `local`) or none (`transport`: a missing `type` is an error); `transport` is required only when `remote` opens. Unknown point or id, required point without extension, or duplicate id: error naming plugin and fix. A plugin may declare points (`remote` declares `transport`): it owns the contract, published as the one file other plugins may import from it; an extension of a point whose plugin is absent is an error. Several extensions per plugin wait for a need.

## Storage contract
- Holds one project's tasks; offers the core catalogue operations (typed, closed, bounded; reads included); answers domain results and errors, never transport details.
- Reports what it holds natively; otherwise `UnsupportedByBackendError` naming the `fills` key. Nothing emulated unless declared, non-exact needs `fidelity: degrade`, no silent fallback.
- Imposed id, time and author (with idempotence by them) is a DECLARED capability; wrappers pass it through. A wrapper that needs it (`allowlist-distribute`) errors at open, naming the fix, when what it wraps lacks it; a storage used alone (github, gitlab) is unaffected.
- One storage operation per user action, compound inputs included (create with requester, cascade delete of a set): use cases make one call, so one action is one message.
- A write result says who publishes the events (the caller, or the actor); use cases obey it.
- Options validated at open (file, key, fix). Secrets are references only (`tokenEnv`, `tokenFile`), never in messages, logs or caches.
- No `storage` section = `local`; a type with no plugin is an error. A partly done multi-step write is a distinct error naming what was written.
- A wrapper's capabilities derive from what it holds (`migrating`: intersection). Reads of a missing project create nothing.
- One contract test suite for all, write replay included. Writes return a typed result with optional notices (`deferredOn`).
- Catalogue: one core file, each operation with an integer schema number; the envelope says whether it is a command or an application. `remote` peers with different numbers refuse with both and "update the older node"; messages follow "Message versions".

## Transports and `remote`
- `transport` is declared by `remote` (user, 2026-12-28), which owns its contract; it knows no network product: `call` only (`send`/inbox waits for a consumer), no server, no open channel. A transport's plugin is named by what it does, never grouped.
- `local`: the other node is this machine; reference implementation and deterministic tests of `remote`. `ssh`: runs the typed operation over ssh. `allowlist-run`: runs a signed, allowed command on a peer, answer back (machine brings authentication, rights, wake).
- `remote` is a storage on another node. Options: `peer` (project reference there) and `transport: { type, ... }`, validated by the transport. Every storage call is `call(peer, operation, body)`, applied on the peer's storage, whatever it is.
- Capabilities are the peer's (operation `capabilities`); attachments do not fit a bounded operation: unsupported.
- Hop limit: constant 5, counted in the envelope, checked by each peer; the 6th is refused with chain and fix. Not a security measure.
- A node outside a cluster uses `remote` to one `allowlist-distribute` node, which must be reachable; `remote` never assumes it can wake one.

`call` ends with one value or never settles (the caller cancels; task sets no delay, a transport may use its own keepalive). Nothing is retried silently.

| Outcome | `remote` returns |
| --- | --- |
| `applied` / `refused` | the result / the peer's domain error unchanged |
| `failed` (peer ran it, unclassified) | `RemoteFailedError` with the peer's text (proposed) |
| `unreachable` (never sent) | `PeerUnreachableError` with the fix (proposed) |
| connection lost after sending | `OutcomeUnknownError` |

## `allowlist-distribute`
Every node holds all tasks. A plain `storage` extension: a wrapper over ANY storage chain in `options.storage` (encryption, encoding, `remote`, a database). No extension point, no transport, no storage-type list. Network design (e.g. two nodes on one remote) is the user's responsibility; no check.

| Path (two programs, hence no loop) | Does |
| --- | --- |
| Command, by CLI or module (`task new`, ...) | reads the wrapped storage; SUBMITS each write to machine |
| Actor | APPLIES the message on the wrapped storage, never through the distribute part |

- An operation that is already an application is never submitted again, also through a distributed peer.
- Distribute is the root in v1: the actor traverses no wrapper above it. `migrating` or `task migrate` with a distributed side is refused with the fix.
- A write with no catalogue operation is `UnsupportedByBackendError`, never a silent local write. No plugin command: only configuration.
- Nothing of ours (ids, folders, config values, class and error names) carries the product name; product facts (SDK package, message rendering) sit in ONE internal plugin file.
- The machine client is injected into the plugin factory (tests pass a fake). Internal functions (proposed): `submit`, `actorDeclaration` (types and schemas for the admin), `identity`, `check` (SDK and daemon present, else configuration error with the fix).
- Ordering and arbitration belong to machine; task stores no operation trace.

## Actor
- Third adapter over task-service/task-core beside CLI and module; a second bundle of the task-cli package; does not use the machine client.
- machine supports standard patterns (child process stdin/stdout; HTTP call to an existing daemon, e.g. queue) and holds only how to contact the actor, never business.
- machine runs the admin-signed start command as a child process, writes JSON lines on stdin, reads answers on stdout (protocol only; logs on stderr), closes stdin when the actor queue is empty. No process kept in RAM (keep-alive delay: per-actor machine setting, default 0). One actor process at a time; no daemon, port, socket or ticket in task.

### Messages
- `{actor, type, payload}`, plus message id, time, author, schema number, `redelivery` flag (field names not ruled).
- Signed closed schema per type: string (charset, max length), int range, enum, bool; unknown field refused; any change needs a new admin signature; machine enforces shape only. 5 display variants exist; the user picks.
- One user action is one message; over the limit is refused before sending, with limit and fix.
- The project is identified by its NAME (proposed: in the payload), registered on each node; a node without it IGNORES the message noisily (committed, not applied, warning naming the project; the queue continues). A voluntary ignore list in task's own node-level config, under the distribute plugin, silences it (never synced; key name proposed: `distribute.ignoreProjects`).

### Claim then commit
- One queue per actor (user, 2026-12-28: not per project); order only within an actor. machine holds the states (waiting, claimed, committed); task stores nothing. The actor answers `claim` when it starts a message, then `commit` with its outcome.
- The actor applies, publishes the local events, THEN commits. Exit or deadline before commit: only that message comes back, before later ones, `redelivery: true`; bounded attempts, then the queue blocks.

| Answer | Effect |
| --- | --- |
| `applied` | committed |
| `refused` (validation, not found, claimed, closed, stale `expected`) | committed; queue continues |
| `failed` (lock timeout, I/O) | queue blocks |
| `unavailable` (wrapped storage unreachable, newer schema number) | stays at head, not counted as an attempt; redelivered on events only (next message, daemon start, explicit retry), no `retryAfter` timer (proposed) |

### Failed message and blocked queue
- `failed` blocks the queue until an explicit retry or skip. The lag is visible: blocked actor, reason, number waiting; `task` commands of the project warn.
- A machine with a blocked queue answers an awaited call at once with per-machine state `blocked` (failed message id and reason): not applied yet, may apply after retry. Not final, never a success, never "failed"; the caller must not resend.

### Timers
No polling, no periodic renewal of an awaited call. Kept as health checks: 5 s probe of silent machines during a call, 1 s/30 s reconnect. One-shot deadline per message, fixed on the machine side and configured per actor (user, 2026-12-28): on expiry kill, redeliver, block after the attempts bound; and one after closing stdin.

### Idempotence (requirement)
- One message = one transaction: replay from any cut ends as one uncut run; it rolls forward, never back. Validate all before the first write; every step checks its own effect (a target value already stored is done, not a stale `expected`).
- Test per message type: cut after each write, replay, compare; no test, no type. Not provided: isolation, rollback, anything across messages or actors.
- Known not true today: a create cut between the task file and the index fails on replay.
- Task and comment ids derive from the message id (an existing id = already applied); `KEY-n` stays an increment, same apply order. Time and author come from the message (author: `--author`, else the proposer; time: the proposer's clock, monotone in log order, not certified).

### Message versions (proposed)
- Schema number per type; a newer task reads all older numbers as long as the log keeps messages; an older one answers `unavailable: update task`.
- The effect of a (type, number) is frozen (golden fixtures); a behaviour change is a new number.
- Project config differences: see "Config sync".

### Carried in v1
Create (`--requester`, `--not-before`, `--idempotency-key`), set-status, link/unlink, labels, meta, parent, text, type, comment add/edit/remove, set/unset priority, assignee, not-before, delete. Not until specified: `claim`, `next`, `release`, attachments (`UnsupportedByBackendError`). The idempotency key travels in the payload; each node's journal dedupes (7 days, 5000 keys).

## Config sync (user, 2026-12-28)
- ON DEMAND, by a message carrying the shareable config; documented as the recommended step when a project is initialised; never enforced.
- Command (proposed, core, not plugin-specific): `task config sync`; unsupported storages say so.
- Shared by explicit list: statuses, types, priorities, fields, defaults, board. Never shared: the `storage` section, local paths, tokens, anything node-specific.
- The actor applies a message without re-validating it against the local config.
- A difference is NOISY: each message carries a hash of the sender's shareable config; on mismatch the actor applies, logs and warns, and the project's `task` commands and `task storage check` show it with the fix, until aligned.

## Safety rules (from the reviews of 2026-12-28)
- The command side resolves every reference (task, parent, link target, delete set) to the canonical id before submitting; the actor accepts ids only, never `KEY-n` or prefixes.
- The actor matches the project by exact name and writes only a project whose own `storage.type` is `allowlist-distribute`; ambiguous or not opted in: error, no write.
- Storages enforce a strict pattern on imposed task and comment ids (no path characters); the actor re-validates every payload. Traversal tests.
- The actor lists the environment variables and directories it needs; a self-check runs in the actor's real environment and names the registry path and any missing variable, never its value. Bundle missing (update in progress) = `unavailable`; a declaration that no longer matches is refused before sending, with the re-sign step.
- Config sync merges only the listed keys and keeps every other byte; unknown keys refused; the whole resulting config is validated (existing tasks, forge `statusMap`) before an atomic write with a backup; no expected previous hash (a drifted node is the one to repair): the sync overwrites the listed keys only, and shows the diff per node.
- Everything the actor emits (stderr, reasons) goes through token redaction and is length-bounded. machine's log retention of payloads is to be documented.
- A subscriber on several nodes runs once per node: a worker subscriber matches its own worker name.
- A message applied during a catch-up emits no event, redelivered or not; each suppressed event is logged. `skip` states its consequence before it runs and is recorded and shown by `task storage check`.
- `applied` requires the proposer's own node among the machines that applied; otherwise `OutcomeUnknownError`.

## Second review rules (2026-12-28)
- A project is ignored only after the registry was read successfully from the expected path; a missing, unreadable or empty registry, or a failed self-check, answers `unavailable` before any message.
- Per-machine state `ignored`: listed by name, excluded from the verdict; when the proposer's own node ignores, the command errors with the fix.
- Error-to-answer table, one test per row: domain refusals = `refused`; environment, credential, config, rate limit, unreachable storage = `unavailable`; anything unlisted = `failed`, never `refused`.
- A refusal of an already accepted message is recorded on that node as a divergence, shown by `task storage check` with the manual repair.
- Compound payloads (id sets, labels) have a stated encoding, id pattern and maximum count; the whole set is validated before the first write.
- Events on replay: the actor saves the computed events to a local transient file before the first write and deletes it after commit, so a redelivery republishes them unchanged (not a trace).
- The declaration carries environment variable NAMES only; `tokenFile` recommended for the actor.
- The catalogue holds operation, input, result, schema number; delivery metadata (command/application marker, hop count) belongs to the wrappers' envelope.
- Blocked queue: retry and skip are machine's commands (`machine distribute retry <actor>`, skip), named in the error text; its status is read from machine.
- Publication of the machine client gates step 6; before it, end-to-end runs use a fake machine. An old `type: remote` config gets an error naming the new shape.

## Writes, outcomes, verdict
The CLI waits by default. `submit` settles `applied` (+ `deferredOn`), `refused`, `failed` or `blocked` (`WriteBlockedError`), or throws `OutcomeUnknownError { operationId? }`. No `pending` state. machine returns per-machine states and `complete`; task computes the verdict, first match wins:

| Answers | Command shows |
| --- | --- |
| one `failed` | `DistributedWriteFailedError { machines, appliedOn }` (proposed): failed and applied machines, "do not resubmit blindly" |
| `applied` and `refused` mixed (not expected) | same error, `divergence` |
| all `refused` | the domain error, as in a local project |
| a machine `blocked` | not final: machine, failed message id, reason, "may apply after retry, do not resend"; non-zero exit, no success, no event (`WriteBlockedError`, proposed: the state is known, so not `OutcomeUnknownError`) |
| a machine `unreachable` or `unavailable`, `NotDecidedError`, call rejects | `OutcomeUnknownError` |
| every machine awake at submission applied | `applied`; sleepers in `deferredOn`, never blocking |

- Applied shows "applied on N machines; <names> apply on wake"; JSON `state: "applied"`, `deferredOn` always present. One line per failed, refused, blocked or unreachable machine.
- The answer is re-read from the wrapped storage (create: the derived id, or the existing one on `duplicate`).
- SDK: awaited `distribute()` / `result()`, private, not published (until then a v1 write cannot complete end to end); no polling of `result`.

### Unknown outcome
- `OutcomeUnknownError` (name proposed): undecided at machine's ceiling, daemon lost, aborted, Ctrl-C, connection lost after sending. `local` has none.
- Never success: no "created" or "claimed", no event, no comment; a create has no id to give.
- Message: the id when known (`onSubmitted(id)` is not in an installed build; `transport.call` has none: peer, operation, time), "may have been applied", never resubmit blindly. Re-read (`task show`, `task list --fresh`) or repeat a create with its key.
- The longest wait is machine's ceiling, never a task setting.
- `--no-wait` (proposed): "SUBMITTED, not applied" with the id, `state: "submitted"`, distinct non-zero exit code (to rule).
- Module (HTTP): refused = domain status; failed = 502 with machines; unknown = 504 with id and fix; never answers "submitted".

## Events and assignment
- Events stay local: each node's actor publishes the usual events to its own queue, proposer included; the command path returns none. No event context, contract unchanged; a one-machine subscriber is configured on that machine.
- A message applied during a catch-up (machine flags it) emits NO event: task logic, to adjust later if needed (user, 2026-12-28). machine's `catchup` flag is wider than sleep: also true after a daemon restart or update, and for an entry fetched from the log; a message held behind a blocked queue keeps it false.
- A redelivery republishes the message's events (at least once); consumers tolerate duplicates.
- Consumers reconcile at startup by reading their tasks (`task list --assignee <worker>`), no polling loop.
- Assignment is `set-assignee`; consumers subscribe to `onTaskAssigneeChanged`; the result is `task comment --author <name>`. Distributed, the message carries `expected` (assignee read when proposing: name or none), else refused everywhere: one winner.

## Configuration
`storage: { type, options }` in the project `config.yml`; `strategy:` is read with a loud deprecation naming the fix. No environment variable picks a transport. A `local` project loads no transport or network code (test).

```yaml
storage: { type: local }   # or no section
storage: { type: github, fidelity: strict, options: { repo: <owner/name>, tokenEnv: <NAME>, statusMap: { ... }, fills: { ... } } }
storage: { type: migrating, options: { current: { type: <type> }, new: { type: <type> } } }
storage: { type: remote, options: { peer: <project on the peer>, transport: { type: local } } }
storage: { type: allowlist-distribute, options: { storage: { type: <type> } } }
```
`task storage check --json` carries the actor declaration and problems for the admin (proposed; task installs nothing) and reports two projects sharing the shared name on one node.

## Quality
- TDD, every scenario a test first; time, ids, network injected; no sleep or real network in CI.
- Per layer: storage (cut, replay), use cases, wrapper (fake machine), actor protocol (in-memory streams), several simulated nodes (order, sleep, crash, redelivery, blocked, version skew). Every distributed write: late `applied`/`refused`/`failed`, `blocked`, not-decided, never resolves.
- Logs: one line per message and stage (id, type, schema, attempt, node, duration, outcome, reason), task log, never stdout; no payload content or secret.

## Order of work (working e2e path green at every commit)
1. Plugin host with plugin-declared points; `remote` declares `transport`.
2. Operation catalogue (one operation per user action, schema numbers, `expected`, command/application marker, hop count, event publisher in the write result), a test per operation.
3. `strategy` -> `storage` (config key, `task strategy ...` -> `task storage ...`, `REMOTE_REMOVED_HINT` removed), one commit.
4. Imposed id, time, author and idempotence in storages (create cut fixed).
5. Actor: schemas, protocol, second bundle.
6. `allowlist-distribute` wrapper with `--no-wait` (TASK-56); local mode never touches machine.
7. `remote` over `local` (TASK-57): loop A -> B -> C -> A refused past 5 hops; loads no `allowlist-distribute` code.

Tests and additions per step: 1 registration, defaults and errors; 3 old key and old `type: remote` messages; 4 cut and replay per operation, id traversal; 5 actor self-check and fake machine; 6 `task config sync`, mismatch and blocked warnings, golden fixtures; threat-model rows written before step 5.

## v2: snapshot and checkpoints (TASK-63)
- A node 1+ day or 10+ messages behind gets the state by export/import instead of replay (machine signals the lag; not built). Checkpoint every X messages (configurable): compare a state hash, export/import on mismatch.
- Replace only after the full snapshot and its index are read; no peer: loud error, nothing replaced; never merge. Threat-model review first (an import bypasses the ordered log).
- The optional core point `pause` (`2026-12-28_pause-extension-point.md`) may be unnecessary: with serial delivery the export is just a message in the queue.

## Open
Settled at implementation, reversible: `--no-wait` exit code, error wording per command. Not task's: flow's own points.

| Item | Recommendation |
| --- | --- |
| Who produces the `allowlist-run` allowed-command set: (a) core renders its catalogue, (b) `remote` declares it (couples it to a transport), (c) `allowlist-distribute` (its set is for its own network) | (a) |

To verify: a late node reaches the same `KEY-n` counter; the proposer's node gets the message by the same path; a 10000-character comment fits machine's limit; publication of the machine client.
