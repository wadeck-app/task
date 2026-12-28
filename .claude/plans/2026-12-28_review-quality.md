## Findings

**1. [HIGH] Nodes can diverge with no detection** - Claim then commit, Failed message, v2
- **Problem:** "Every node holds all tasks", but `skip` drops a message on one node, possibly half applied. A sleeper's later `refused` is committed after the caller has already been told `applied`. The `KEY-n` counters can then drift. State comparison only arrives in v2.
- **Fix:** In v1, record every skip and late refusal durably and show it in `task storage check`. Add a manual state-hash compare between nodes, and make `skip` name the consequence before it runs.

**2. [HIGH] Events are dropped silently on catch-up** - Events and assignment
- **Problem:** `catchup` is also true after a daemon restart or update. A running consumer then never receives `onTaskAssigneeChanged`, and it only reconciles at startup. Assignment is lost with no error.
- **Fix:** Publish with a `catchup: true` payload flag, or emit one summary event after the catch-up. At minimum, log each suppressed event.

**3. [HIGH] "ANY storage" includes shared ones** - `allowlist-distribute`
- **Problem:** If two actors apply over the same forge or remote, writes repeat or race. This gives duplicate effects and events, or false `refused` answers. "No check" leaves it silent.
- **Fix:** Require a declared `replicated: per-node` capability and refuse shared backends at open. If they stay allowed, specify what replaying onto an already-written target does.

**4. [HIGH] Replay is not deterministic across nodes** - Idempotence, Config sync
- The idempotency journal expires after 7 days or 5000 keys, measured per node. A late node can create what others deduped.
- The actor skips config validation, but `expected`, defaults and the backend's `statusMap` may still depend on local config.
- "Proposer clock, monotone in log order" cannot hold across several proposers.
- **Fix:** Put all resolved values (defaults included) in the message. Dedupe on state derived from message ids, not on an expiring journal. Drop or define the monotonicity claim, and test two nodes with different configs and journals.

**5. [MEDIUM] `transport` and `remote` have no real v1 use** - Extension points, Order 1 and 7
- **Problem:** The only transport is `local`, and there is no real peer entry point. This adds a point, hop counting, an error table and a rule exception for test-only behaviour. It also contradicts "wait for a second implementation".
- **Fix:** Move `transport` and `remote` out of v1 until one real transport exists.

**6. [MEDIUM] Distribution concepts leak into core** - Storage contract, Actor
- **Problem:** `deferredOn`, hop count, the command/application marker and "who publishes" sit in the generic contract. The actor speaks machine's claim/commit protocol as a task-cli bundle. That conflicts with "product facts in ONE internal plugin file", and the actor's place in the dependency direction is not stated.
- **Fix:** Keep the core result to an outcome plus opaque notices. Put the actor protocol in its own adapter folder or package, with an explicit import rule.

**7. [MEDIUM] Stalled queues are poorly visible** - Failed message, answers table
- **Problem:** One queue per actor means one failure in project A blocks all projects, but only "the project" warns. `unavailable` can stay at the head forever with no warning. It is also unclear how commands learn of a block or a config mismatch when "task stores nothing".
- **Fix:** Define the status source (a daemon query or a local marker file) and its cost. Warn in every distributed project, for `unavailable` too, and name the exact retry and skip commands.

**8. [MEDIUM] Order of work does not guarantee green** - Order of work
- **Problems:**
  - No end-to-end write can complete until the SDK is published.
  - The transport point has no consumer from step 1 to step 7.
  - Config sync, the hash warning, blocked warnings and golden fixtures have no step.
  - Removing `REMOTE_REMOVED_HINT` leaves old `type: remote` configs with a confusing error.
- **Fix:** Start with the riskiest slice (one operation through a fake machine to the actor), add the missing steps and name the SDK gate. Keep a specific error for the old remote keys.

**9. [MEDIUM] The verdict and waiting rules have holes** - Writes, Transports
- **Problem:** "Every machine awake applied" is vacuously true with zero awake machines, and the re-read then finds nothing. A `remote` call may never settle, has no machine ceiling, and specifies no progress output.
- **Fix:** Require the proposer's own `applied`. Print "waiting on X, Ctrl-C leaves the outcome unknown", and give a truth-table test over the state combinations.

**10. [LOW] Names collide** - Vocabulary, throughout
- **Problem:** `local` is both a storage and a transport. "claim" means both a task claim and a message claim. "Command" means both a CLI command and an operation kind. `allowlist-distribute` names a mechanism rather than what it does.
- **Fix:** For example `loopback`, `start`/`commit` (if machine allows), `submission`/`application` and `replicated`.

## Best 3 points
1. The outcome model is honest: unknown and blocked are never success, never retried silently, and tell the user what not to do.
2. Capabilities are declared, with no silent fallback, one contract suite and one operation per user action.
3. Idempotence has a concrete test rule ("cut after each write; no test, no type") and admits the known create defect.

## Score: 6.5/10
The contracts and failure wording are strong. The weak part is what happens after the caller leaves (divergence, lost events, stalled queues), and v1 carries an unused `remote`/`transport` layer.
