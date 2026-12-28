**1. [CRITICAL] A wrong actor environment can discard every message**
- **Section:** "Messages" (ignore rule), "Safety rules" (actor environment).
- **Scenario:** machine starts the actor without the right `HOME` or `XDG_CONFIG_HOME`, or the registry is unreadable. Every project then looks unregistered, so each message is committed and not applied. v1 has no way to resync (the snapshot is v2). The self-check names the registry path, but no answer is defined for this failure.
- **Fix:** ignore a project only after the registry was read successfully from the expected path. A missing, unreadable or empty registry, or a failed self-check, answers `unavailable` before any message is processed.

**2. [HIGH] A config mismatch still writes values the node does not know**
- **Section:** "Config sync" ("applies a message without re-validating it"), against "Safety rules" ("re-validates every payload").
- **Scenario:** a sender with a newer config sets a status, type or priority that this node lacks. The actor writes it, leaving data that local reads or a forge `statusMap` may not accept, possibly blocking or breaking the project.
- **Fix:** keep "apply on hash mismatch" only for values the local config accepts. Otherwise answer `unavailable` with the `config sync` fix, or specify and test how unknown values are read.

**3. [HIGH] Failures are not mapped to answers, so one project can stall all of them, or a write can be lost**
- **Section:** "Claim then commit" (answer table), "Failed message and blocked queue".
- **Scenario:**
  - A refused token, missing `tokenEnv`, `ConfigSchemaError`, `PartialWriteError`, rate limit, remote `OutcomeUnknownError` or "not opted in" error has no defined class.
  - Read as `failed`, it blocks the one queue for every project. Read as `refused`, it commits and drops the write.
- **Fix:** an exhaustive error-to-answer table with a test per row and a default of `failed`, never `refused`. Environment, credential and config errors are `unavailable` or `failed`.

**4. [HIGH] A late refusal or a `skip` leaves nodes permanently different, and nobody is told**
- **Section:** "Claim then commit" (`refused` = committed), "Writes, outcomes, verdict" (sleepers in `deferredOn`), "Safety rules" (`skip`).
- **Scenario:** the caller gets `applied`, then a sleeper later answers `refused` (not found after an earlier skip, or local divergence). The mixed-answer check only covers machines awake at submission. v1 has no state comparison.
- **Fix:** record every refusal of an already-accepted message as a persistent divergence on that node. Show it in `task storage check` and task commands, like the config mismatch, and state the manual repair.

**5. [HIGH] The signed schema cannot bound compound payloads**
- **Section:** "Messages" (only string, int, enum, bool) against "Storage contract" (cascade delete of a set, compound create).
- **Scenario:** id sets, labels or metadata must be packed into a string. The admin then signs "a string", not "at most N canonical ids". A malformed or oversized delete set passes machine, and only actor code limits it.
- **Fix:** specify the encoding, an id pattern and a maximum count per message type. The actor parses strictly and validates the whole set before the first delete. Show the admin that delete accepts a set.

**6. [MEDIUM] The signature does not say who may send, and delete skips the existing confirmations**
- **Section:** "Actor", "Carried in v1" (delete).
- **Scenario:** today, a module delete needs `confirm=true` and the host PIN. The actor accepts any schema-valid delete that machine delivers, so any local process able to send to machine deletes on every node without either. The declaration bounds the start command and the message shape, not the intent or the sender.
- **Fix:** document what machine checks about a sender (not verified here). Record in the threat model that the PIN protects only the module route.

**7. [MEDIUM] `expected` previous hash can stop `config sync` from repairing drift**
- **Section:** "Config sync", "Safety rules".
- **Scenario:** a node already differs, so its hash is not the expected one. The sync is refused and committed, which is exactly the case it was meant to fix. It is also unspecified whether the hash covers the merged config or the project's own layer. With parent layers, hashes may never match.
- **Fix:** define the hashed form. Carry the expected hash for concurrency, and give an explicit force path with a backup that shows the diff.

**8. [MEDIUM] Tokens in the actor environment have no defined route**
- **Section:** "Safety rules" (environment variables the actor needs).
- **Scenario:** a wrapped forge or remote chain with `tokenEnv` needs a token in a process started by machine. The easy route is to put the value in the signed declaration or in machine's config, where it gets copied and logged.
- **Fix:** the declaration carries variable names only. Recommend `tokenFile` for actor use, and have `storage check` refuse a value in the declaration.

**9. [MEDIUM] The threat model is missing rows, and they are due too late for some**
- **Section:** "Order of work" (rows before step 5).
- **Missing rows:**
  - Task and comment text kept in machine's log on every node, surviving a delete.
  - The actor as a new command-execution and write path, running a bundle that auto-updates under an unchanged signature.
  - Config sync writing `config.yml` from a message.
  - `skip` and divergence.
  - The `remote` peer boundary and `transport`. `remote` was removed from the threat model on 2026-12-25 and needs its rows again.
- **Fix:** write these rows now, and update the Scope and Review triggers sections. A removed-and-returning `remote` should not rely on the old text.

**Verdict:** not ready for step 5 until findings 1–5 are specified; steps 1–4 can proceed. This is a design-only review, and I did not check any code or machine's behaviour.
