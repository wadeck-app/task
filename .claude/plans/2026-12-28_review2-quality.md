**Findings**

1. **[HIGH] Redelivery cannot reliably republish events** - *Events and assignment; Idempotence*
   - **Problem:** The actor publishes, then commits, and a redelivery must republish. On replay, each step sees its effect already stored, so `oldStatus`, unblocked tasks and the cascade-deleted set can no longer be derived. Task also stores no operation trace. Redelivery after a restart may carry `catchup` too, and no precedence is stated.
   - **Fix:** Persist the computed events per message id before the first write and drop them after commit. Or state that a redelivery may lose events. Say whether `catchup` or `redelivery` wins, and cover it in the cut/replay tests.

2. **[HIGH] Config sync may be unable to repair a drift** - *Config sync; Safety rules*
   - **Problem:** The message carries the "expected previous hash". A node that has drifted, or was never initialised, has another hash. It would refuse exactly when the sync is needed, and the result shows as `divergence`.
   - **Fix:** Show the diff per node and let an explicit `--overwrite` replace only the listed keys, with a backup. Define what the refusing node reports.

3. **[HIGH] A node that ignores a message has no verdict** - *Messages; Writes, outcomes, verdict*
   - **Problem:** "Committed, not applied" is none of applied, refused, failed, blocked or unreachable, so no table row matches. It also never satisfies "every machine awake applied". With `ignoreProjects`, that would happen on every write.
   - **Fix:** Add an `ignored` per-machine state, shown by name and excluded from the verdict. An ignoring proposer node gets its own error with the fix.

4. **[HIGH] Recovery and diagnostics have no interface** - *Failed message; `allowlist-distribute`*
   - **Problem:**
     - "Project commands warn" about a blocked queue, but the internal functions include no status query.
     - "Retry or skip" names no command or owner.
     - Nothing says where skips and config mismatches are recorded, although task "stores nothing".
     - `divergence` and `skip` have no v1 repair.
   - **Fix:** Specify a `status()` on the injected client and its cost per command. Name the retry and skip commands and put them in the error text. Name the local diagnostic file and a manual repair procedure.

5. **[MEDIUM] The order of work cannot stay end-to-end green** - *Order of work*
   - **Problem:** The awaited SDK is unpublished, so step 6 ships a wrapper whose default path cannot complete. The `--no-wait` exit code is still open.
   - **Fix:** Make the SDK publication an explicit gate for step 6, and keep the plugin unregistered until then. Define e2e per step: fake machine before the gate, real client after it.

6. **[MEDIUM] Envelope concerns leak into the core catalogue** - *Storage contract; Order of work step 2*
   - **Problem:** The hop count belongs to `remote`. The command/application marker belongs to distribute. Both become part of every operation in core.
   - **Fix:** Keep the catalogue to operation, input, result and schema number. Put delivery metadata in an envelope owned by the wrappers.

7. **[MEDIUM] `transport` is a core point with only a test implementation** - *Extension points; Transports*
   - **Problem:** `local` is the only v1 extension. The point, its registration, the no-default rule and "a transport validates its options" are generality nothing exercises.
   - **Fix:** Make it an interface inside `remote`, injected in tests. Promote it to a core point when a second transport exists.

8. **[MEDIUM] The module contract is incomplete** - *Unknown outcome*
   - **Problem:** The HTTP mapping has no status for `blocked`. It does not say how `deferredOn` or the blocked-queue warning reach the pages.
   - **Fix:** Give one table of outcome to CLI exit code, JSON, HTTP status and UI text.

9. **[MEDIUM] The time rule is contradictory** - *Idempotence*
   - **Problem:** Time is the proposer's clock and also "monotone in log order". Several unsynchronised clocks cannot guarantee that, and ordering by time (`priority-then-oldest`, history, `statusSince`) depends on it.
   - **Fix:** Drop the monotonic claim, or state a deterministic clamp rule and test it with skewed clocks.

10. **[LOW] Names mislead** - *Vocabulary; Extension points*
    - **Problem:** `allowlist-` names a mechanism, against "named by what it does". `distribute` reuses the word of the removed command. `local` is both a storage and a transport with a different meaning.
    - **Fix:** Use something like `replicated`, and `same-machine` for the transport.

**Best points**
1. The command path and the actor apply path are separate, which rules out resubmission loops by construction.
2. Outcomes are honest: `blocked` and unknown are never shown as success, and nothing falls back or retries silently.
3. Replay is testable: ids come from the message, each message type needs a cut/replay test, clock and ids are injected, and effects are frozen in golden fixtures.

**Score: 7/10.** The layering and failure stance are strong. The gaps are where replay, ignored nodes and config drift meet the contracts.

This is a document review only; I did not check the design against the code or machine.
