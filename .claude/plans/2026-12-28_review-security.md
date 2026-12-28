**1. [CRITICAL] A short reference can hit a different task on another node**
- **Section:** "Idempotence", "Carried in v1", "Failed message and blocked queue".
- **Scenario:** `KEY-n` is a per-node increment, and the plan leaves counter equality "to verify". After one skipped create, the counters differ. A `delete`, `set-status` or `link` carrying `KEY-12` then hits another task there, and nothing reports it. A cascade delete removes its subtasks and attachments too.
- **Fix:** the proposer resolves every reference (task, parent, link target, delete set) to the canonical id before submitting. The actor's schema accepts ids only, never `KEY-n` or prefixes. A skip marks the node divergent.

**2. [HIGH] The signed declaration does not limit which project is written**
- **Section:** "Actor", "Messages".
- **Scenario:** the signature covers the start command and the payload shape, and machine enforces shape only. Any sender of a valid message can name any registered project, including one that is purely `local` or `github` on that node. The actor writes the "wrapped storage" but has no stated rule for a project that wraps nothing. The existing resolver also accepts ids, id prefixes and aliases, so a "name" can match something else.
- **Fix:** match the exact name only. Require that project's own `storage.type` to be `allowlist-distribute`. An ambiguous name or a non-opted-in project is an error with no write. State that the signature authorizes every operation in the schema, deletes and config sync included.

**3. [HIGH] Imposed ids allow path traversal**
- **Section:** "Idempotence", "Messages".
- **Scenario:** ids now come from the message, and the local store has no id pattern (threat model L2). L2's protection, looking the id up in the index, does not apply to a create. An id such as `..\..\x` could write a task file or attachment folder outside the data directory, and a later delete could remove it. The signed charset depends on what was declared and approved.
- **Fix:** storages enforce a strict pattern on imposed task and comment ids, independently of machine. The actor re-validates every payload itself. Add traversal tests.

**4. [HIGH] The actor's environment and config discovery are unspecified**
- **Section:** "Actor".
- **Scenario:** machine's daemon starts the child with its own environment and working directory. A missing `tokenEnv` variable gives `failed` and blocks the queue. A different `HOME` or `XDG_CONFIG_HOME` reads another registry and writes to the wrong project. A different `PATH` or queue setting loses events. `task storage check` run in the user's shell still passes.
- **Fix:** list the variables and directories the actor depends on. Include an actor self-check that machine runs in the actor's real environment. Reports name the registry path used and any missing variable, never its value.

**5. [HIGH] A signed start command does not pin the code, and updates can break it**
- **Section:** "Actor", "Messages".
- **Scenario:** the bundle ships in the auto-updated npm package. Each publish changes what the signed command runs, without a new signature. npm also replaces the package folder during an update, so a start in that window fails. A new CLI version with a changed schema sends messages that the old signature refuses, at different times on different nodes.
- **Fix:** decide and record whether the signature trusts "whatever the updater installs". Consider a staged, versioned actor path, as the app module uses. Define the outcome for "bundle missing" (`unavailable`) and for "declaration out of date" (refused before sending, with the re-sign step).

**6. [HIGH] One bad project blocks replication for every project**
- **Section:** "Claim then commit", "Messages" (a node without the project answers `failed`).
- **Scenario:** you create a scratch project on one node and write to it. Every node lacking it answers `failed`, and its single actor queue stops for all projects. The same happens with an expired token or a project stuck in `unavailable` at the head. Commands only warn in the failing project, so the others lag silently.
- **Fix:** keep the single queue if ruled, but answer "project not registered here" as a committed, reported skip, or check registration on all nodes before submitting. Show a blocked actor in every project's `task` commands and in `storage check`.

**7. [HIGH] Config sync can switch off distribution or corrupt a project**
- **Section:** "Config sync", "Configuration".
- **Scenario:**
  - The plan lists what is shared, not how it is written. Rewriting `config.yml` from the message drops the `storage` section, and no section means `local`. That node then silently stops distributing.
  - Replacing `statuses` can break a forge `statusMap` or orphan tasks in a removed status.
  - A sync from a stale node reverts newer config.
  - The closed field types (string, int, enum, bool) cannot describe nested config, so it would likely travel as an unchecked string.
- **Fix:** merge only the listed keys and keep every other byte. Validate the whole resulting config, including existing tasks and `statusMap`, before an atomic write and keep a backup. Refuse unknown keys (`hooks`, `storage`). Require the expected previous hash.

**8. [MEDIUM] Task text and error text persist on every node**
- **Section:** "Claim then commit", "Message versions", "Quality".
- **Scenario:** machine's log keeps full payloads, so deleted tasks, comments or a pasted token remain on all nodes. The "no payload content or secret" rule covers only task's own log. Actor stderr, `failed` reasons and `RemoteFailedError` peer text can carry paths, content or forge responses into machine's storage.
- **Fix:** record machine's retention and purge behaviour. Run `redactToken` on everything the actor emits (stderr and reasons), and bound the length of reasons.

**9. [MEDIUM] A write on one machine now triggers subscribers on all of them**
- **Section:** "Events and assignment".
- **Scenario:** every actor publishes to its own queue. A subscriber copied to several nodes, for example through a committed `.queue/subscribers.yml`, runs once per node. An agent can be launched several times for one assignment, with task text as input. `expected` picks one winner for the write, not for the execution.
- **Fix:** record it in the threat model. Require worker subscribers to match their own worker name, and document that committed subscribers run on every node.

**10. [MEDIUM] The threat model has no row for this design**
- **Section:** whole plan; threat model "Review triggers" (command execution, new mutating route, new strategy).
- **Scenario:** the model still assumes changes are made only by local processes, and `remote` was removed from it. The new exposures get implemented without recorded answers.
- **Fix:** add rows before step 5 of "Order of work" for:
  - remote-originated writes and deletes;
  - what the signature covers;
  - uncertified `author` and time;
  - machine log retention;
  - divergence after a skip, with no repair until v2;
  - for `allowlist-run`, arguments never passing through a shell.

**Verdict:** not ready to implement the actor or the wrapper until 1–3 and 7 are specified; 4–6 must be settled before real multi-node use.
