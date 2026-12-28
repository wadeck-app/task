# Design: storage plugins (local, github, gitlab, migrating, remote, distribute) and the core `transport` point

Status (2026-12-28): PROPOSED by task-owner; NOT validated as a whole (the user validated individual points by ruling; he never said "validated, code"). No code is written from it. Out of scope: ssh transport, a real peer entry point, `allowlist-run` in v1. Remaining before code: see "Open before code". User ruling 2026-12-28 (D30): no extension point `distributed`; `allowlist-distribute` is a plain `storage` extension using the layer's client package inside the plugin; nothing on its side carries the product name. The 1-1 transport extension is named `allowlist-run` (user: named for the concept, not the implementation; `send` is only the implicit inbox, not a design element). Supersedes the "Remote transport" paragraph of `2026-12-25_distribute-plugin-design.md` (it wrongly said the remote strategy was removed by user decision; D-REMOVE-TASK-SERVE removed only `task serve`, the open server).

## Out of scope (user, 2026-12-27: "ssh => c'est hors scope, c'etait juste pour que l'architecture 'tienne'")

- `ssh` transport: stays only as the example proving the `transport` point is generic; v1 has the `local` transport only (reference, deterministic tests).
- A real peer entry point (forced command) for `remote`.
- `allowlist-run` in v1, until its allowed-command set is ruled.

## Vocabulary (user)

- Extension point: a slot with a contract, declared by task core or by a plugin; it asks for an extension, `required` or `optional`.
- Extension: an implementation put in an extension point.
- Plugin: one cohesive feature; it provides extensions. Never grouped with an unrelated feature. Plugin-declared points and several extensions per plugin are not built in v1: they wait for a second implementation (D30).
- Wrapper (meta plugin): a plugin with no implementation of its own; it uses other plugins through slots of its options, plus glue (`migrating` holds two storages; `remote` holds a transport).

The spec `2026-10-11_plugin-extension-system` (P-1) says plugins do not invent extension points: it stands in v1 (D30).

## Extension points of task core

| Point | Needs | Extensions |
| --- | --- | --- |
| `storage` (was `strategy`; where the tasks of a project live) | required, one per project, default `local` | `local`, `github`, `gitlab`, `migrating`, `remote`, `allowlist-distribute` |
| `ordering` | required, one | `priority-then-oldest` |
| `transport` (how this node talks to ONE other node) | required by `remote` | `local` (v1); `ssh` (example only, out of scope); `allowlist-run` (not in v1) |

The contract of `transport` belongs to core (it knows no network product). Capability, added with its first consumer (DEL-2): `call` (run ONE typed, closed operation on a peer; the call ends with one value of the closed set `applied | refused | failed | unreachable`, or with `OutcomeUnknownError` when the connection is lost after sending (see "`transport.call`: outcomes"), or never settles and the caller cancels it; `remote` maps each value onto the `TaskBackend` results and errors and lets `OutcomeUnknownError` through). No `messages` capability (`send`/inbox) until a consumer exists (DEL-2): `send` belongs to the `allowlist-run` extension only. Core also owns the operation catalogue: typed, closed, bounded operations with a schema number, reads included (get, list, find). A peer project is addressed by its reference in the `remote` options; capabilities are those the peer reports; a file attachment does not fit a bounded operation, so `remote` reports `taskAttachments` and `commentAttachments` as unsupported. No server, no open channel.

## Transports

| Transport | What it does | Why |
| --- | --- | --- |
| `ssh` (out of scope, example only) | runs the typed operation on another node over ssh and returns the answer | proves `transport` is generic; not built, no peer entry point |
| `local` | the "other node" is this machine | reference implementation of the contract; deterministic tests of `remote` without a network |
| `allowlist-run` (not in v1) | runs a signed, allowed command on a peer, answer back | authentication, signed rights and wake of sleeping machines come from machine; needs more preparation (enrolment, signed allow-set) |

- The ordered command log of machine is NOT a transport: it stays inside plugin `allowlist-distribute` (section below).
- `remote` is a storage, not a transport. A chain A -> B -> C needs nothing more: the peer runs the operation on ITS storage, whatever it is.
- The plugin that packages each transport is named by what it does, never grouped with another; its name is not decided here.

## Storage plugins that need a transport or a network

- `remote` (wrapper): a storage on another node, in direct communication. Options: the peer and `transport: { type, ... }` (a slot resolved and validated by the transport extension). Every `TaskBackend` call becomes `call(peer, operation, body)`; the peer applies it on its own storage. Brings nothing alone: it makes a distant storage available locally.
  - Hop limit: the constant 5 (D21, no option; the owner said "n=5 ou qqch du genre"); the count travels in the envelope of the typed operation (not a flag a person types), each peer checks it, it is never trusted as security (a peer could reset it; the trust model is the peers named in the `remote` options); the 6th hop is refused, with the chain and the fix (a test is required).
  - Reaching a cluster: a node A outside a cluster B-C-D uses `remote` to B; B's project is `allowlist-distribute`; the operation runs on B and goes through the cluster. B's call for A resolves only when B's write resolves; if A stops waiting first, A gets `OutcomeUnknownError`. A depends on B being reachable; waking a sleeping node exists only in an extension that provides it, and `remote` never assumes it.
- `allowlist-distribute`: every node holds all tasks (D-TASKS-ALL). Provides a distributed storage network built on a network layer (machine today) and hides it: if that layer changes, the features do not change. It holds no transport slot and declares no extension point: it uses the layer's client package directly, inside the plugin (D30). It provides the aliases and the allow-set (LAYER-3, D-PLUGIN-ALIAS stand as written). It WRAPS a storage given in its options (any storage, never assumed local); reads go to the wrapped storage; each write is an operation of the catalogue, applied by the deterministic applier of task (LAYER-5). The write resolves with applied, refused (same domain error on every node) or failed; when the outcome cannot be known it is `OutcomeUnknownError` (see "An unknown outcome is an error"). A write with no operation in the catalogue is an `UnsupportedByBackendError`, never a silent local write. Short, bounded commands only (D-CMD-SHORT).

## `allowlist-distribute` and the product it uses (answer to the coordinator, D-NO-PRODUCT-NAME; PROPOSED)

User ruling (via coordinator): `allowlist-run` stays in the `transport` table next to `local` (the 1-1 primitives; not in v1). What is excluded is a PLUGIN or a transport named `machine` as one thing: `machine distribute` is hidden inside plugin `allowlist-distribute`, and `machine` and any other transport are not packaged together.

### 1. What `allowlist-distribute` must provide (named by function)

- A project whose tasks every participating node holds, and where a write on any node ends up applied on all of them (how the nodes agree on an order is the layer below's job, invisible to task).
- Writes while a node sleeps are accepted and applied when it wakes; the caller learns applied, refused (same domain error everywhere) or failed, when the operation resolves; before that, nothing is known.
- Only the operations of the task catalogue are carried to the other nodes, and only those the nodes allow: `allowlist-distribute` provides the aliases and the allow-set (LAYER-3, D-PLUGIN-ALIAS).
- Short, bounded commands (D-CMD-SHORT); local reads.
- `allowlist-distribute` is a wrapper (see "Wrapper").

### 2. Where the product-specific code lives

- `allowlist-distribute` is a plain `storage` extension; it declares NO extension point (user, 2026-12-28, D30: one implementation is planned; if another layer exists one day, a point is added then).
- It uses the layer's client package directly, inside the plugin. The client is passed in by injection (a parameter of the plugin factory): tests pass a fake layer, no extension point, no config value.
- Internal functions of the plugin (derived from section 1, not a contract of a point):
  - `submit(operation)` is ASYNC: it settles with `applied` (+ `deferredOn`), `refused` or `failed` (see "Verdict of a distributed write"), or throws `OutcomeUnknownError` when the outcome cannot be known (layer rejects not-decided, daemon lost, aborted). While the promise is in flight nothing is shown; there is no "pending" state.
  - `allowedOperations()`: the list of allowed operations, rendered in the form the layer needs; task PRINTS it (in `task storage check --json`), it never installs it.
  - `entryContext()`: `{entryId, index, at, proposer}` when the current process was started by the layer as the application of an entry, otherwise absent (the front door).
  - `render(operation)` (used by `submit`): the command line of the allowed template and, for free text, the standard input. There is no `parse`: the applying node runs the ordinary command.
  - `identity()`: the name of this node, printed by `task storage check`.
  - `aliases()` and `check()`: see "Front door: events, answer, ids, failures".
  - Ordering and arbitration of concurrent writes belong to the layer below and are invisible here. The layer below dedupes and keeps the trace of an operation (id, proposer, index, outcome per node); task stores none of it (user, 2026-12-27, D26).
- The feature code (which operations to carry, the applier call, answer mapping, aliases and allow-set CONTENT as a list of catalogue operations) calls only these internal functions.
- Naming rule: nothing of ours (plugin id, folder, module, config value, class, error name) carries the product name. The product's facts (command words, rendering of the allow-set into its signed form, the operation-id variable, exit codes, environment, SDK package name) live in ONE internal file of the plugin, see "Adapter data".
- Replacing the layer = rewriting that internal file and the client passed in; no file of task core and no feature code changes.
- Counter-check, `remote` over `local`: `remote` needs only the core `transport` point (`call`); `local` implements `transport` only. A project with `remote` + `local` loads no plugin code of `allowlist-distribute` (a test proves it, like the local-mode test).
- The `allowlist-run` extension of `transport` (table above) (not in v1) is packaged apart from `local` and from `allowlist-distribute`, with its own module. It shares no code, plugin or slot with `allowlist-distribute`, even if both talk to the same product on the wire.
- OPEN for the owner and the coordinator: LAYER-3 says `allowlist-distribute` is the only place that knows machine, and the owner ruled that `allowlist-distribute` provides the allow-set; he also confirmed `allowlist-run` as a transport extension. Nothing says who produces the allowed-command set for that 1-1 extension, so until ruled it produces none and `remote` over `allowlist-run` is not specified. The id of the plugin that packages it is chosen at TASK-57 from his own words (no "machine" in it).

### 3. Rejected

| Alternative | Why rejected |
| --- | --- |
| `allowlist-distribute` using the core `transport` (1-1 `allowlist-run`) for its ordered log | `transport` is 1-1; the ordered log is a different contract, hidden in `allowlist-distribute` |
| `allowlist-distribute` provides a `transport` | a distributed store is a storage, not a way to reach one node |
| A plugin `transports` grouping several transports (`local`, `allowlist-run`) | one cohesive feature per plugin, never grouped (user ruling) |
| an ordered-log capability in core | core would know ordering, journal, nodes: that is the layer below's job; D-DISTRIBUTE-ABSTRACT |
| Product code spread beyond ONE internal file of the plugin | replacing the layer would touch the features |
| An extension point `distributed` with a single extension | one implementation planned; a point is added when a second exists (user, 2026-12-28, D30) |

The plugin id `allowlist-distribute` is the user's own (D24). Decided by task-owner (D17, reversible): deferred delivery (`send`) belongs only to the `allowlist-run` extension; `transport` has `call` only until a consumer exists.

## What the layer below offers today (machine-owner, 2026-12-27, from specs and code; nothing run)

Sources are in the machine repo: `.claude/specs/2026-12-25_ordered-log/tool-applier-contract.md` (the tool contract), `docs/tool-integration-rules.md`, `.claude/specs/2026-11-13_machine-network/command-aliases.md` and `allow-set-request.md`. Two of its docs are stale (contract section 8, `ordered-log.md` DRAFT).

- Its CLI: a submit waits a default 20 s, then prints `pending` (exit 0) when this node holds the proposal not decided and applied yet. The final state is then `done` or `failed`; there is NO later refusal state. A refusal by the tool arrives as `done` with the reason `refused by the tool: <reason>` (tool exit 10). Failure is per node, never global; the caller's result is the state on ITS node. A pending proposal survives a restart (saved before the id is returned, driven again with the same proposal id, not lost until 30 attempts). 
- Allowed-command set: the tool hands over a MANIFEST (`{"v":1,"name","entries":[{"id","text","why","for"|"times","stdin":{format json, max}}]}`, at most 64 KiB, 1 to 50 entries) and alias definitions per machine; an ADMIN installs them with one passphrase (`... manifest | machine admin allow-set-all --manifest -`); the tool installs nothing. The manifest must be identical on every node and allow the proposer on every node. So the allowed-command set is produced by `allowlist-distribute` (as the owner ruled) and rendered by the plugin into that manifest.
- Tool side: exit codes 0 done, 10 refused, 75 unsupported, anything else failed (marks the node divergent, never replayed); the layer applies an entry at most once per node, so task keeps no id; stay far below the 30 s limit.
- Interface (machine-owner, 2026-12-27): the applier path (the layer runs an allowed command as a process) is fixed; the way back for a caller is the awaited SDK call (`distribute()` / `result()`, built, private, not published). The CLI `machine distribute result <id>` is a poll: NOT used by this design.
- machine-owner, 2026-12-27 (direct answer; spec not read by task-owner): built and installed on yoga6, mac-m2, thinkcentre (build 2026.12.27-670-f76ca5ab, machine-owner); SDK package private, not published; not verified by task-owner. Shape: the call resolves `{id, index, complete, machines[{machine, state, code, exit, reason}]}` when every machine AWAKE at submission has finished (applied | refused | failed); sleepers are `pending-delivered-on-wake` and never block it; a machine silent after 3 missed probes is `unreachable` (the call still settles for the others); a command undecided at `log.awaitCeilingSeconds` (default 600) rejects with `NotDecidedError`. Consequences for `submit` of the plugin (task side, proposed): the operation is `applied` when every machine AWAKE at submission reported applied (D-QUORUM-AWAKE, D-STORE-FWD; sleepers are listed as `pending-delivered-on-wake`, never block, and the log applies the entry on their wake; D20, settled); `unreachable` or `NotDecidedError` ends in `OutcomeUnknownError` (never ok, no event); one `refused` or `failed` machine is reported with its machine name. The ceiling is machine's setting, not a per-call delay. Confirmed by machine-owner (same day): machine hands over the per-machine list plus `complete` and computes no verdict; the verdict is task's and follows D20 (applied when every machine awake at submission applied it; sleepers never block, are listed, and the log applies the entry on their wake). `unreachable` means UNKNOWN (the node may have applied; `result(id)` is the truth), so it is `OutcomeUnknownError`, never "not applied". At the ceiling the call resolves with still-silent machines `unreachable` (code `no-outcome-in-time`); an operation not even decided rejects with `NotDecidedError` (outcome unknown, do not resubmit blindly): also `OutcomeUnknownError`, not failed. The 30 attempts of the log are proposer rounds: exhausted = the command is `failed` at the origin with a `fix` text, never applied anywhere, reported as failed data (exact shape confirmed in their W5). The SDK is a Node package talking to the local daemon; the applier path (alias run as a process) is unchanged. 600 s and 3 probes x 5 s are starting values. Until the SDK ships, an unknown outcome stays neither ok nor refused.

## An unknown outcome is an error (user, 2026-12-27: "pending n'est pas utilisable normalement avec l'approche await")

An awaited write settles: applied, refused or failed. The CLI waits by default (D22). There is no `pending` state, value or exit code. No primitive guarantees an answer within a bound (local or async, handled properly, never assumed); the layer guarantees one thing: every machine applies in the SAME order, and a request made later may be applied first (rare), so the caller never knows who wins a claim before the outcome arrives. The 30 s limit concerns only the command the layer runs on each node, never the caller's wait. Rules:

- An awaited write that cannot know its outcome (layer rejects not-decided, daemon lost, aborted, connection lost after sending) ends in an ordinary error `OutcomeUnknownError { operationId? }` (name proposed). Its message gives the id when known, says the write may have been applied, says to check with the layer's own result tool, and never to resubmit blindly.
- A caller who interrupts the wait (Ctrl-C) gets the same message.
- No-wait mode (proposed `--no-wait`): prints that the operation was SUBMITTED, not applied, with the id. It acknowledges a submission, never a success of the write; its exit code is to rule.
- Unknown or in-flight is never success: no "created", "claimed" or "assigned"; nothing emitted (no event, no comment), events come only from the applier on a node that applied; a claim in doubt is not held, `next` returns nothing claimed, a create in doubt has no task id to give.
- The operation id lets the caller look again later; a repeat of a create in doubt is safe through the idempotency key (`task new --idempotency-key`).
- No settable delay: the longest wait is the layer's own ceiling. `local` has no unknown outcome.
- Tests need a layer that resolves late with `applied`, `refused` or `failed`, one that rejects not-decided, and one that never resolves (the caller interrupts), for every distributed write.
- Open, to specify before code: the wording per command and the exit code of `--no-wait`.
- The queue-events notification proposed earlier by machine-owner is cancelled (MACH-312); the way back is the awaited SDK call below.

## Push, not polling (owner, 2026-12-27)

No polling of `result <id>`. The owner wants an async/await style interface (an SDK or web) where the layer below comes back when the command was executed everywhere. What exists today already pushes into task: when an entry is decided the layer RUNS task's applier on every node, the proposer's included (seen once in a real run, on one entry; not verified for every entry), and its exit code is the outcome (0 applied, 10 refused, other failed).

- Target (the layer below plans it, MACH-313, not built): `submit` (internal function of the plugin) IS the awaited SDK call. The process that proposed awaits it; the layer comes back by itself, with the per-machine answers. The operation is `applied` when every machine awake at submission reported applied (sleepers: D20); `refused` or `failed` names the machine; `unreachable` and `NotDecidedError` end in `OutcomeUnknownError`; sleepers are listed in `deferredOn` (see "Verdict of a distributed write") (see the layer's facts above). No journal of pending operations, no wake of a local waiter, no polling: the awaiting process holds the promise. Events still come only from the applier running on each node.
- Who awaits: a long-lived process (the module, a web or SDK caller) awaits the promise to its end. The short-lived CLI waits by default (D22); the no-wait mode (proposed name `--no-wait`) prints that the operation was SUBMITTED, not applied, with the id (exit code to rule). The longest wait is the layer's own ceiling, never a setting of task; a user who interrupts (Ctrl-C) gets the `OutcomeUnknownError` message. A layer absent at open (SDK or daemon missing) is a configuration error with the fix, never an unknown outcome; present but silent ends in `OutcomeUnknownError`.
- Until the SDK package is published and used by the plugin there is no way back: the caller gets `OutcomeUnknownError` and `allowlist-distribute` is a test network only.

## Two doors of a distributed project (user, 2026-12-27, D26; PROPOSED as a whole)

`allowlist-distribute` adds NO command, hidden or not (no `apply`, no `-p` trick, no `--operation-id`; `-p <p:name>` in a template is the ordinary project reference): the storage is only configured, every other command is the ordinary one.

- Front door: a command typed by a person or agent (`task new`, `task claim`, ...) reaches the distributed storage, which wraps the LOCAL storage and submits the typed operation to the layer below.
- Back door: the layer below runs, on each node, an allowed ordinary command (template per catalogue operation, e.g. `task new -p <p:name> ...`). The layer sets an entry id in EVERY such run, outside the replicated text; the plugin reads it and builds the entry context (the variable is in "Adapter data", see below). Present: the command is the application of a log entry; the distributed storage applies on LOCAL storage and submits nothing; stderr says "applied locally, entry <id>". Absent: front door.
- No round trip to the layer, no new per-execution id (an entry is applied at most once per node, machine-owner). A nested `task` call inheriting the variable, or a forged one, is accepted (user, 2026-12-27: trusted network, not a risk): its write stays local to that node, which then differs from the others; `task storage check` does not detect it; the stderr line makes it visible.
- The layer's facts used: environment of the run is filtered (HOME / USERPROFILE, no `XDG_CONFIG_HOME`; cwd = daemon user's home), stdin only when the template declares an input, exit codes fixed (0 done, 10 refused with reason on first stderr line, 75 unsupported, other failed).
- Admin information (aliases, allowed-command manifest, problems) is part of the output of the generic `task storage check`; `task distribute apply|aliases|allow-set|check` disappear (re-signing aliases on yoga6, mac-m2, thinkcentre needed).
- machine-owner (MACH-324, accepted): `MACHINE_LOG_ID` is added, same value as `MACHINE_LOG_PROPOSAL_ID` (kept, deprecated, removed once task/queue/flow stop reading it). It is set in the single place that launches an alias, so every run has it, catch-up ones included (pinned by a test on their side). Shipped: build 2026.12.27-670-f76ca5ab installed on yoga6, mac-m2, thinkcentre (machine-owner, versions checked); the awaited-call daemon commands and the SDK package (`distribute()` / `result()`, package still private, not published) are in the same build. Task may code against `MACHINE_LOG_ID` only once the user validates the design.

## Long sleep: snapshot instead of replay (NOT v1, accepted; backlog TASK-63; user, 2026-12-28)

- Not v1. A node absent too long gets the CURRENT state of the project instead of replaying the missed entries (user, 2026-12-27: a machine asleep for a week must not replay a week of commands).
- "Too far behind" = absent 1 day or more, or 10 or more entries behind.
- The snapshot is the storage's export then import commands, implemented by task, queue, flow etc. No plugin command: when a node running the plugin wakes up, the layer says "lag detected" (the layer's owner was told; nothing started on his side).
- The local storage is replaced only after the FULL snapshot is read, together with the index it corresponds to; normal application then resumes after that index. No peer reachable: loud error with the fix, nothing replaced. A divergent local state is reported, never merged.
- Threat review: an import bypasses the ordered log; it needs a threat-model review before TASK-63 is built.
- Layer facts today (machine-owner, 2026-12-27, from spec and code): NO snapshot, NO compaction (the full log is kept); a new or long-absent node fetches EVERY decided entry from index 1 from a reachable peer and applies them in order through its alias (a returning machine votes only after catching up). Usable: `MACHINE_LOG_CATCHUP=1` in the environment of every late application (0 live); `machine distribute status --json` (applied vs decided index: "behind by N"). Not existing yet: a "too far behind" signal pushed to a node, any export/import hook.
- Replay (v1) and events: during a late application (`CATCHUP=1`) the applier emits NO event (PROPOSED): a week-old assignment must not start stale work; consumers reconcile at startup by reading their tasks (flow does, coordinator item 5). Tool effects outside task data are skipped the same way.

## Open before code

- Long sleep: not v1, accepted (TASK-63); the threat-model review of an import belongs to it.
- GATE: the same `KEY-n` counter on a node that joins late; the proposer applies through the same path (seen once); the 10000-character comment fits the layer's input limit; `onSubmitted(id)` in an installed build (machine-owner); publication of the layer's client package (machine-owner).
- Exit code of `--no-wait` (submitted, not applied) and the wording of `OutcomeUnknownError` per command.
- Allowed-command set of `allowlist-run` (see the open points below).
- GAP: today `task claim` / `task set-assignee` have no distributed mode; the target is the awaited call, and until then an unknown outcome is `OutcomeUnknownError` (a claim is never reported held).
- Vocabulary: say "extension point" for a point and "option" for an option (the word "slot" is used for both); two `local` (storage, transport) are told apart by their point.
- Audit notes resting on today's code (hop-limit commit, `TaskWire`, "today events fire only where", the claim gap) are not design: move them to an appendix.

Ids used in this plan: LAYER-3 = `allowlist-distribute` provides the aliases and the allowed-command set for its network; LAYER-5 = the applier is task's deterministic code applying a typed operation on LOCAL storage; LAYER-6 = sending a request to a worker belongs to flow; D-TASKS-ALL = every node holds all tasks; D-CMD-SHORT = commands run by the layer stay short and bounded. The other ids (D-*, DEL-*, T20, MACH-*) are in the spec and decision files of the repos named in the text.

## Applier side of `allowlist-distribute` (PROPOSED)

- Entry context: `{entryId, index, at, proposer}`, supplied by the plugin when the command was started by the layer; absent otherwise (front door). Feature code reads only this.
- Back-door command line: the allowed template is the ORDINARY command with its ordinary options: free text on standard input (`--stdin`, as a person would), `--expected <value>` of `set-assignee` (a compare-and-set a person may use too), the schema number, and the idempotency key of `task new`. Time is NOT an option (it comes from the entry context `at`); the author is the ordinary `--author` when the caller gave one (part of the replicated text), else the entry's `proposer`. Free text never goes into the command line; the template declares its input, bounded by the layer's limit; an operation above the limit is refused BEFORE sending, with the limit and the fix. Not verified: that a comment of 10000 characters fits.
- Exit under the back door: the plugin ends the process with the layer's codes (applied; refused with the reason on the first stderr line and no secret; unsupported by this build; any other = failed, which marks the node divergent). Mapping of task errors: domain refusals (validation, not found, claimed, closed, stale `expected`) = refused; `UnsupportedByBackendError`, an unknown schema number = unsupported; a lock timeout, an I/O error or a missing project = failed (a real fault: the node did NOT apply the entry, so it truly diverges). The numbers are in "Adapter data". At the front door the CLI keeps its own codes.
- On a distributed project the applier ignores any time typed by the caller and uses the entry context `at` for EVERY write that stores a time: creation, status history, activity, comment timestamps, claim lease dates; the author is the typed `--author`, else `proposer`.
- `set-assignee`: the operation carries `--expected <name>` or `--expected-none` (the assignee read when proposing); the applier sets it only when the stored value equals it, otherwise the entry is refused on every node.

## Contract of the `storage` point (PROPOSED; derived from the user's rules, not from the code)

- A storage holds the tasks of ONE project and offers the operations of the core catalogue (typed, closed, bounded; reads included). It answers with domain results and domain errors, never with a transport detail.
- Capabilities: each storage reports what it holds natively (e.g. attachments, claim, hierarchy). An operation it cannot hold is an `UnsupportedByBackendError` naming the `fills` key to declare; nothing is emulated unless declared, and a non-exact technique needs `fidelity: degrade`. No silent fallback, no silent local write.
- Options are validated when the project opens; an error names the file, the key and the fix. Secrets are references only (`tokenEnv`, `tokenFile`), never a literal value; no message, log or cache holds one.
- A project with no `storage` section is `local`; a declared type with no plugin is an error, never a fallback.
- A write that cannot finish in one step and may have partly happened is a distinct error naming what was written.
- Wrappers (`migrating`, `remote`) hold other storages or a transport in slots of their options; a wrapper's capabilities are derived from what it holds (`migrating`: the intersection).
- Every storage passes the same contract test suite; a new plugin brings no test of its own for the shared rules.
- Reads of a project that does not exist create nothing.
- An operation whose outcome cannot be known is `OutcomeUnknownError { operationId? }` thrown by the storage call, never a result variant that could be read as success. Use cases let it through; the CLI prints it as an ordinary error (its usual error code); `remote` passes the transport's through. The id is for the user and for the layer's own tools; task offers no command that consumes it. A caller finds the final state by re-reading with ordinary commands (`task show`, `task list --fresh`) or repeats the write with its idempotency key (`task new`).
- The CLI waits for the awaited answer by default and has a no-wait mode answering "submitted, not applied" at once (D22); an awaiting process (module, SDK caller) awaits the promise.
- Stated exception to "no silent local write": under the back door a forged or inherited entry id makes a local-only write (user ruling: trusted network); only the stderr line signals it.
- Operation catalogue and schema: core owns one file listing each typed operation (one per ordinary write or read command, its CLI text being the form the layer carries) with an integer schema number. Nodes or peers with different numbers refuse with both numbers and the fix "update the older node". v1 `allowlist-distribute` carries the writes whose input is text and fields; an operation carrying a file is an `UnsupportedByBackendError`; `claim`, `next` and `release` are carried once their `expected` semantics are specified.
- A write returns a typed write result with an optional list of notices (as `ReadNotice` does for reads); `deferredOn` is one, and appears as the JSON field `deferredOn` of the answer.
- Each extension validates its own option block when the project opens and reports file, key and fix.

## Creation applied on every node (PROPOSED)

The result of a create must be identical on every node. The plugin supplies an entry context `{entryId, index, at, proposer}`, values the layer below sets equal on all nodes for the same entry (machine-owner, 2026-12-27; the section "Adapter data" lists the variables).

| Need | Proposal | Why |
| --- | --- | --- |
| task id | derived from `entryId` (same function everywhere) | no id generated by the node; no option typed in the template |
| number of `KEY-n` | taken by the applier in apply order | every node applies in the SAME order (the one guarantee of the layer), so the counter gives the same n |
| time of the change | `at`, not the node clock | the clock differs per node |
| author | the typed `--author`, else `proposer` | known by the layer, not typed by a person |

Verified by machine-owner (2026-12-27, from code): `index` and `at` are identical on every node for one entry, also for a node that joins late or restarts (it fetches the same decided slots); `at` is the PROPOSER's clock, bounded and monotone in log order, NOT a certified time: it is the stored time of the change, never an exact wall clock across machines. Safe bases for ids: `entryId` + `index`. Still to verify (GATE before step 3, fallback: a snapshot of the counter or the number derived from `index`): that a node joining late reaches the same `KEY-n` counter (it replays the same decided slots, so it should). These values are read at the back door only; at the front door the operation carries what the caller typed.

## `transport.call`: outcomes and failures (PROPOSED)

One call ends with exactly one of four values, or never settles: `applied` (answer attached), `refused` (the peer's domain error, carried unchanged), `failed` (the peer ran it and reported an error it cannot classify, with the peer's text), `unreachable` (the peer could not be started or reached: connection refused, authentication refused, unknown host; the fix says which). No delay is set by task: a call that does not return stays unresolved (neither applied nor failed), the caller can cancel it, and a transport may use its own mechanism (its own keepalive settings, documented in its config). A connection lost AFTER the operation was sent ends in `OutcomeUnknownError` (outcome unknown, it may have applied), never `unreachable` or `failed`. Nothing is retried silently; a repeated typed operation is safe only where its own idempotence says so.

## Verdict of a distributed write (PROPOSED; D20 settled by the user)

| What the layer answers | Operation | The command shows |
| --- | --- | --- |
| every machine awake at submission applied it (D20, settled) | applied; `deferredOn` lists the sleepers, applied on their wake by the log | never a plain success: "applied on N machines; <names> apply on wake" (JSON `state: "applied"`, always with `deferredOn`, empty or not: non-empty means applied here, deferred elsewhere), naming the machines that apply on wake; each node's applier emits its own events, none during a late application (catch-up flag, see "Long sleep") |
| every machine refused (same domain error: same order, same state) | refused | the domain error, as in a local project |
| a machine failed | failed, naming the machine | error with the fix; that node is divergent for the layer |
| some applied and some refused | not expected (same order, same state); if it happens: failed `divergence` naming the machines | error |
| a machine `unreachable`, `NotDecidedError`, or the layer's call rejects | outcome unknown | `OutcomeUnknownError` with the id when known, no success text, no event |

`submit` therefore resolves with applied (+ `deferredOn`), refused or failed, and throws `OutcomeUnknownError` for the last row. `task storage check` reports a divergent node only if the layer exposes it (not verified).

## Configuration examples (PROPOSED)

```yaml
# local: no section, or
storage: { type: local }

# github: fidelity at the top, fills inside options
storage:
  type: github
  fidelity: strict
  options: { repo: owner/name, tokenEnv: GITHUB_TOKEN, statusMap: { ... }, fills: { ... } }

# migrating: two storages, agnostic of their kinds
storage:
  type: migrating
  options:
    current: { type: local }
    new: { type: github, options: { ... } }

# remote: a peer project reached by a transport (each transport defines its own options)
storage:
  type: remote
  options:
    peer: <project reference on the peer>
    transport: { type: local }

# allowlist-distribute: no option (the layer client is injected)
storage: { type: allowlist-distribute }
```

## Ids used in this plan (one line each)

D16 obsolete (the point `distributed` is removed, D30). D17 deferred delivery belongs only to `allowlist-run`; `transport` has `call` only until a consumer exists. D18 withdrawn (an event context for distributed events). D20 (settled; with D-QUORUM-AWAKE, D-STORE-FWD) applied when every machine awake at submission applied it, sleepers listed, applied on wake. D21 `maxHops` is the constant 5. D22 the CLI waits by default, with a no-wait mode. D24 the plugin names `allowlist-distribute` and `allowlist-run`. D26 the two doors. D29 pending is not a state (the awaited call settles or ends `OutcomeUnknownError`); long sleep = snapshot (not v1, TASK-63); ssh out of scope. D30 no extension point `distributed` (user, 2026-12-28): `allowlist-distribute` is a plain `storage` extension using the layer's client package inside the plugin; a point is added when a second implementation exists (YAGNI). D-PLUGIN-ALIAS = LAYER-3. D-NO-PRODUCT-NAME nothing on the `allowlist-distribute` side carries the product name. DEL-2 the coordinator's order of work. T20 the threat of call loops. D-REMOVE-TASK-SERVE the open server `task serve` was removed (only that). D-DISTRIBUTE-ABSTRACT core knows no ordering, journal or node: that is the layer's job. MACH-* tasks of the machine repo. TASK-56 register `allowlist-distribute`; TASK-57 restore `remote`.

## Further rules (PROPOSED)

- Idempotent create in a distributed project: the key travels in the operation (`--idempotency-key` is an ordinary option of `task new`); each node's existing journal dedupes the repeat (same order, same answer). A repeated create of unknown outcome is therefore safe with no new journal and no operation trace in task; the first task is the one every node holds.
- Project identity across nodes: the shared project is the project NAME in the allowed template; each node registers its project under that name. `task storage check` verifies the local name against the template; a node without it fails that entry (`failed`, naming the project) rather than writing elsewhere.
- Verdict precedence (the table is total): failed > divergence (applied and refused mixed) > refused > outcome unknown (a machine unreachable or undecided) > applied. Sleepers are not failures: they are `deferredOn`. The CLI prints one line per machine that failed, refused or is unreachable, and lists the sleepers as deferred.
- Transport outcomes onto the port: `applied` = the result; `refused` = the peer's domain error unchanged; `failed` = `RemoteFailedError` with the peer's text; `unreachable` = `PeerUnreachableError` with the fix; a connection lost after sending = `OutcomeUnknownError` (names are proposals). The catalogue has a `capabilities` operation so `remote` reads what the peer reports. A `remote` command is interrupted like any other (Ctrl-C = the `OutcomeUnknownError` message with the id); a transport uses its own keepalive configuration.
- v1 operations carried by `allowlist-distribute`: create, set-status, link and unlink, labels, meta, parent, text, type, comment add / edit / remove, set-priority, unset-priority, set-assignee (with `expected`), unset-assignee, set-not-before, unset-not-before (and `--not-before` of create), delete; `capabilities` is a catalogue-only read operation (no CLI command). `claim`, `next`, `release` and attachments are not carried: `UnsupportedByBackendError` naming the fill, until specified (the claim gap).
- Precondition to verify with the real layer before relying on it: the proposer's own node applies the entry through the same path (seen once, not for every entry); without it the proposer emits no event.
- `task storage check --json` carries the member `distributed: { manifest, aliases, problems }` (manifest emitted verbatim from the internal function `allowedOperations()`, aliases from `aliases()`; the admin pipes it to the layer's installer, task installs nothing); above the layer's limits (64 KiB, 50 entries) the check is an error naming the limit.
- `requester` is a field of the single create operation (`--requester`, ordinary option): a create is one operation, not two writes.
- `transport.call` has no operation id of its own: `OutcomeUnknownError.operationId` is then absent and the message names the peer, the operation and the time; the layer's rejections (`NotDecidedError`, daemon lost, aborted) carry the id once the daemon accepted the command; machine-owner adds `onSubmitted(id)` (called right after acceptance, before waiting; not in an installed build yet), and until then only a kill or failure while submitting leaves an unknown outcome without id (and a hard SIGINT that bypasses the abort path prints none).
- Plugin host: a plugin registers its extension as `{point, id, ...}`; v1 points are the core ones (`storage`, `ordering`, `transport`); plugin-declared points and several extensions per plugin are not built until a second implementation exists; ids are unique PER POINT (`storage:local` and `transport:local` are two different extensions); resolution takes the configured id, or the single registered one; loud errors: unknown point, unknown id, required point without extension, two extensions with one id (each naming the plugin and the fix).

## Front door: events, answer, ids, failures (PROPOSED)

- Events at the front door: a write result carries `eventsEmittedByApplier` when the storage's writes are applied by the applier of each node (`allowlist-distribute`); the use case then returns NO event for it. A test proves that every node, the proposer included, emits exactly one event per write (none during a late application).
- The answer of a distributed write: once `submit` settles `applied`, the front door re-reads the local task by the id derived from `entryId` and prints it as for a local write; when the node's idempotency journal answers `duplicate`, the applied result names the EXISTING task id and the front door reads that one (it re-derives only for a non-duplicate create). If this node is not among the machines that applied (it failed), the answer is the failure, never a guess.
- Task id from `entryId`: the `storage` contract has an optional `id` on create, honoured by `local` only (the id is chosen by the storage layer from `entryId`, never by a caller). The function is fixed (a hash of `entryId` to the existing id format); an id that already exists is "nothing changed" (the function is deterministic, so it is the same entry; task keeps no entry id per task, D26).
- Distributed failure error: `DistributedWriteFailedError { machines, appliedOn }` (also for a divergence): the message lists the machines that failed and those that applied and says "do not resubmit blindly" (the same rule as a partial write).
- Further internal functions of the plugin: `aliases()` (per-machine alias definitions for the admin) and `check()` (layer SDK and daemon present: otherwise a configuration error with the fix at open).
- SDK delivery: the plugin depends on the layer's client package (private today, not published: owner machine-owner). Until it is published a v1 write cannot complete end to end; tests inject a fake layer client (a parameter of the plugin factory).
- `--no-wait`: JSON `state: "submitted"` (never `applied`), a distinct non-zero exit code (to rule); it is an acknowledgement of submission only.
- A node that failed an entry (lock timeout, I/O, missing project) is divergent for the layer and never replayed: its recovery is a re-bootstrap, which is the snapshot (not v1, TASK-63); until then the fix text says so.
- Module (HTTP): refused = the domain error status; failed = 502 with the machines; `OutcomeUnknownError` = 504 with the id and the fix; a route never answers "submitted". The module awaits until the layer's ceiling (setting of the layer, not of task).
- Journal limits of the idempotent create (7 days, 5000 keys): beyond them a late replay is not deduped by it; the layer's at-most-once is the first guard. Two registered projects sharing a name or alias on one node is an error of `task storage check`.
- `migrating` or `task migrate` with a distributed side: refused in v1 with the fix.

## Adapter data: plugin internals that name the layer (the only place that names the product's facts)

ONE internal file of `allowlist-distribute` holds these facts (never an identifier) and reads today: `MACHINE_LOG_ID`, `MACHINE_LOG_INDEX`, `MACHINE_LOG_AT`, `MACHINE_LOG_PROPOSER` (and `MACHINE_LOG_CATCHUP`, read to suppress events during a late application); exit codes of an applying command 0 applied, 10 refused, 75 unsupported, other failed; filtered environment (HOME / USERPROFILE, no `XDG_CONFIG_HOME`; cwd = the daemon user's home); standard input only when the template declares an input.

## Open points with proposals (to put to the user, one at a time)

- Allowed-command set of `allowlist-run` (not in v1; 1-1 run on a peer): who produces it. (a) core renders it from its own operation catalogue, `allowlist-run` turns it into its signed form, an admin installs it: no plugin knows another; (b) `remote` declares the operations it needs: couples `remote` to a transport; (c) `allowlist-distribute` provides it: LAYER-3 says it provides the set for ITS network, not for 1-1 runs. Recommendation: (a).
- Whether flow has the same points as task (`storage`, `transport`) or its own: for flow-owner and the user.
- Open: step 5 of the order of work assumes removal of `task assign` / `task results` when flow has the replacement; whether to deprecate now with a message naming `set-assignee` and `task comment` is the user's call (recommended: yes).

## Configuration

Section `storage: { type, options }` of the project config.yml (the key `strategy:` is read with a loud deprecation naming the fix). `remote` takes `options.transport`; `allowlist-distribute` takes no option for the layer (its client is injected into the plugin factory; a test passes a fake layer, no config value). No environment variable picks a transport (`TASK_TRANSPORT` is not read by the new points; the interim variable of `task assign` disappears with `assign`, TASK-58). A `local` project loads no transport and no network code: a test proves it.

## Order of work (coordinator, DEL-2; the working e2e path stays green at every commit)

1. Plugin host: one extension per plugin, core points only (`storage`, `ordering`, `transport`), required or optional; plugin-declared points and several extensions per plugin are not built until a second implementation exists (when one day another layer exists, a point is added then); create the core point `transport` (for `remote`). The interim `TaskWire`/`TASK_TRANSPORT` of `task assign` is a DIFFERENT thing: it keeps its name and is deleted with `assign` (TASK-58); it is not renamed.
1b. Core operation catalogue (typed operations, schema number, the options `--expected` / `--expected-none` and `--no-wait`: names proposed here; the hop count lives in the envelope), a test per operation; before steps 3 and 4.
2. `strategy` -> `storage` (config key with a loud deprecation, `task strategy show|check|help` becoming `task storage show|check|help`, `REMOTE_REMOVED_HINT` removed), one commit.
3. `allowlist-distribute` registered as a storage plugin, layer client injected (TASK-56); tests: local mode never touches the layer below; a fake layer client changes no feature code.
4. `remote` with `call`, tested with the `local` transport (TASK-57); tests: hop limit (a loop A -> B -> C -> A is refused when the count passes 5; the test loops until the count is 6), `remote` + `local` loads no code of `allowlist-distribute`.
5. Removal of `task assign` / `task results` and their interim `TaskWire` (TASK-58), when flow has the replacement running end to end.

## Decided by task-owner (reversible)

- v1 transport is `local` only (reference, deterministic tests); `ssh` is out of scope (only the example proving `transport` is generic); `allowlist-run` stays out of v1 until its allowed-command set is ruled; the point stays open for more later.
- `task assign` / `task results` are NOT part of the transport point: sending a request to a worker belongs to flow (LAYER-6). They stay in their interim state (TASK-39, existing machine send adapter and its interim `TASK_TRANSPORT`, no new config) until TASK-58 removes them once flow offers the generic commands. Target: task calls generic flow commands and has no network code for them; to ask flow-owner whether flow offers them.

## Assignment and events with `allowlist-distribute` (answer to the coordinator, 2026-12-27; PROPOSED)

Assignment is `set-assignee` (user: "assign => ca doit passer par set-assignee"). Whoever acts on it subscribes to `onTaskAssigneeChanged`; the result of the work is `task comment --author <name>`.

- One winner (scenario 2): in a distributed project the typed command `set-assignee` carries the assignee read when it was proposed (`expected`: a name or none); the applier sets it only when the stored assignee equals `expected`, otherwise the entry is refused on every node. Whichever write the layer below orders first is the one the applier sees first and applies; the other is refused by `expected` (same domain error everywhere). Task never sees or decides the order. In a local project `set-assignee` is unchanged (no `expected` is required).

### Answers to the coordinator's challenge (2026-12-27; PROPOSED)

1. Once per node. The layer applies an entry at most once per node (never replayed; a crash after the start gives outcome-unknown, not a rerun), so task records no operation id and relies on state only as a second guard: an operation whose effect is already in the state (`set-status` to the same status, a link that exists) answers "nothing changed" with no event; an operation without such a marker (`comment add`) is protected by the layer alone. Tests: the applier is never called twice for one entry by the adapter; state-idempotent operations answer "nothing changed" and emit nothing when applied again. Limit, stated: a crash after the write and before the delivery of the event loses that event (at most once, never twice); the delivery failure rule of task already says a lost event never fails the command.
2. Events (user ruling 2026-12-27, supersedes the earlier "event context" proposal, D18 withdrawn): events stay LOCAL to each machine. The applier of each node emits the usual event of the change it applied, to that machine's own queue, exactly as in a local project; there is no event context, no `proposedHere`, no change of the event contract or of the `TaskBackend` port for it. A subscriber that must act on one machine only is configured on that machine (`subscribers.yml` is per machine and project). Replay safety rests on the layer's at-most-once guarantee: a replayed entry is not expected; one that arrives anyway finds its effect in the state or is refused, and emits nothing. User, same day: sending an event in a distributed way must be possible, and in the end it is "just" every machine's queue running the local event; that capability (a distributed push) belongs to the layers below and to queue, not to task: here the result is obtained because each node's applier emits locally.
3. Subscribers: none known for `task.*` on this machine; the owner of each `subscribers.yml` chooses on which machine the subscriber lives.
4. With local storage nothing changes: the same events, emitted by the same code.

5. At-most-once and the lost event (coordinator, 2026-12-27; PROPOSED): task core promises no exactly-once. The consumer (flow) reconciles at startup and after a wake: it reads the tasks assigned to its worker that have no run yet (`task list --assignee <worker>`, one read, no polling loop) and starts them, idempotent by the task's own state. A crash between the write and the delivery therefore never leaves an assignment nobody acts on. Subscribers found: factory's two subscribers.reference.yml have none, and queue-owner confirms none exists on this machine (~/.config/queue holds only distribute.yml and relay.yml); other machines are unverified.

## Idempotence of actor messages (REQUIREMENT, user 2026-12-28)

- One message is one transaction: replaying it from any cut point ends in the same state as one uncut application. Replay rolls forward, never back.
- Ids, times and author come from the message; every step checks its own effect; all validation before the first write; one user action is one message.
- Test per message type: cut after each write, replay, compare with an uncut run. A message type without it is not accepted.
- Not provided: isolation, rollback, anything across messages or actors.
- Not true today: a create cut between the task file and the index fails on replay ("already exists").

## Wrapper (user, 2026-12-28; replaces every "local storage" of the apply side)

- `options.storage` is any storage, itself possibly a chain of wrappers (encryption, encoding, remote, a database). Never assumed local.
- Two entries of the same wrapper: a command SUBMITS to the layer; the actor APPLIES on the wrapped storage (never through the distribute part itself).
- Every storage write accepts an imposed id, time and author and is idempotent by them; wrappers pass them through; the storage contract tests replay. A storage that cannot declares it: error at open naming the fix.
- distribute knows no storage type. Designing the network (for example two nodes pointing at one remote) is the user's responsibility; no check for it.
- An operation that is already an application is never submitted again (no loop through a distributed peer).
- Wrappers ABOVE distribute are not traversed by the actor (v1: distribute is the root).

## Claim and commit of actor messages (REQUIREMENT, user 2026-12-28; shape PROPOSED)

- States held by the layer below (task stores nothing): waiting -> claimed -> committed.
- The actor claims, applies, publishes the local events, then commits. Exit or deadline before commit: redelivered.
- A fixed bound on attempts: then the actor's queue is blocked with its reason, until an explicit retry or skip. Asked of machine-owner.

## Quality requirements (user, 2026-12-28)

- TDD; every scenario written as a test first; time, ids and network injected; no sleep, no real network in CI.
- Tests per layer: storage (cut after each write, replay); use cases; distribute wrapper (fake layer); actor protocol (in-memory streams); several simulated nodes (order, sleep, crash, redelivery, version skew).
- Diagnostic logs: one line per message and stage (message id, type, schema, attempt, node, duration, outcome, reason); task log, never stdout; no payload content, no secret.

## Message versions (PROPOSED; replaces "nodes with different schema numbers refuse")

- Each message type carries its own schema number.
- A newer task reads every older number (pure upgrade functions); kept as long as the log keeps entries.
- The effect of a given (type, number) never changes; a behaviour change is a new number. Guard: frozen replay fixtures.
- An older task receiving a newer number answers "unavailable: update task" (no divergence); its update triggers the retry.
- A new number needs a new admin signature of the actor declaration.
- OPEN: project config (statuses) is not replicated; two nodes with different configs could answer differently to the same message.

## After a failed message (user, 2026-12-28)

- `failed`: the actor's queue blocks until an explicit retry or skip; `refused` continues.
- The lag is visible: blocked actor, reason, number of waiting messages; `task` commands of the project warn about it.
