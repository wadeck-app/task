# Idempotent create (todo #68)

Status: plan, nothing built. From queue-owner via machine-owner (2026-11-29): `machine run` has no idempotency, a retry after a lost answer re-executes, the remote command is killed after 60 s; a caller that retries `task new` over a `remote` project must not create twice.

## Goal

`task new <text> --idempotency-key <k>` run twice (same project, same key, same content) creates ONE task; the second run answers the first task, flagged `duplicate`, and raises no event. A caller-chosen task id is impossible (ids are assigned by the storage: `generateExecutionId()` `TaskStore.ts:250`, issue number on GitHub `githubWrites.ts:746`, `iid` on GitLab `gitlabWrites.ts:609`), so the caller chooses a key, not an id.

The command is `task new` (`WriteCommands.ts:86`), not `task add`; every adapter creates through `createTask` (`createTask.ts:49`: CLI, module `taskWriteRoutes.ts:119`, flows).

## Facts that decide the design

| Fact | Evidence |
| --- | --- |
| Every backend creates in its own file; none has a key or a lookup by marker | local `LocalFileBackend.ts:199` -> `TaskStore.ts:236`; github `githubWrites.ts:648,723`; gitlab `gitlabWrites.ts:592`; remote `RemoteBackend.ts:372`; migrating `MigratingBackend.ts:306` -> `routedWrites.ts:300` |
| The only marker today is `migratedFrom`, found by READING EVERY target task | `migratePlan.ts:595-611` (`scanMarkers` -> `readRecords`): a full scan, fine for a migration, not for a create |
| GitHub / GitLab lists lag after a create | `githubWrites.ts:747` ("the issue list shows it seconds late", `client.note('created')`); GitHub search is `search: 'native'` (`GitHubBackend.ts:76`) with its own rate limit; a retry seconds after a timeout would miss the task |
| A marker on a forge needs `fills.meta` (labels: 50 chars each; body-block: degrade) | `githubWrites.ts:686,929`; gitlab has the managed block of the description (`gitlabWrites.ts:61`) |
| The project write lock is SYNCHRONOUS: `run<T>(operation: () => T)` | `projectLock.ts:112`: it cannot be held across an awaited forge request |
| `task serve --stdio` is ONE process per request | CLAUDE.md remote section, `stdioServer.ts`: a journal must be a file, not memory |
| The create body is strict: an unknown key is a 400 `invalid-request`, an unknown HEADER is ignored silently | `requestValidation.ts:245` (`exactObject`, "a typo must not be silently ignored") |
| A create answers 201, other writes 200 | `requestHandler.ts:300` |
| Client learns what the server can do from `info.capabilities` | `RemoteBackend.ts:135` (`learn`), `protocol.ts:255-266` (`ServerInfo`) |
| The data folder exists for every project (`TaskStorage.dataDir`) and file writes go through the SDK `writeFileAtomic` | CLAUDE.md "Shared project registry" |

## Options

| | A. Journal file in the data folder, in front of the backend (task-service) | B. Marker stored IN the task, lookup by marker |
| --- | --- | --- |
| Where the key lives | `<data>/idempotency.json`: `key -> { fingerprint, state, taskId?, at }` | meta of the task (`idempotencyKey`) |
| Lookup | O(1), local file | local: index entry (cheap); forges: list/search scan, lagging, rate limited, and a meta fill required |
| Backend work | none (remote passes the key to the server) | every backend: store + find + contract cases + request-budget changes (`GitHubBackend.requestBudget.test.ts`) |
| Forge requests | 0 extra on a first create, 1 `get` on a duplicate hit | +1 search/list per keyed create |
| Truth across machines | per writing machine (the box for remote: single writer, R6) | shared by the storage |
| Weak point | two MACHINES writing a forge directly with the same key; lost data folder | lag misses a recent task = the duplicate it must prevent; needs `fills.meta` |
| Size | ~14 source files | ~25 files + forge fills |

**Recommendation: A.** The case that exists (a caller retrying through one writer: the box, or one machine) is covered exactly; B's lag fails on the very retry it is for. B stays an option later for direct multi-machine forge writers (needs its own plan).

## Design (A)

1. **Journal** `task-service/src/idempotency/idempotencyJournal.ts`, per project, `<data>/idempotency.json`, written with `writeFileAtomic`, serialised by a `ProjectWriteLock` on `<data>/.idempotency-lock` (new lock file, same class). Entry: `{ fingerprint: sha256 of the canonical input (title, description, parent id), state: 'creating' | 'created', taskId?, at }`. The text of a task is never stored.
2. **Flow** (three steps, because the lock is synchronous): lock, look up, write `creating`, unlock; `await backend.create(...)`; lock, write `created` + id, unlock.
   - same key, `created`, same fingerprint: read the task (`get`), return it with `duplicate: true`, no event. The task gone (deleted, or id changed by a finished migration): the entry is stale, create anew, said in the answer text.
   - same key, different fingerprint: `IdempotencyKeyReuseError` (400), hint: a new key for a new task. Never returns the first task for other content.
   - same key, `creating`: the earlier attempt is running or died between the request and the journal write. In the same process it is serialised by the server write queue (`writeQueue.ts`); otherwise `IdempotencyUncertainError` naming the title, the time and the check (`task list --fresh`), fix: verify, then a NEW key. Never a guess, never a second create.
   - journal damaged: loud error naming the file, never replaced silently (same rule as the migrate journal, `MigrationStateError`).
3. **Lifetime**: entries expire after 7 days (constant first; a `defaults` key later if asked), purged on every write; 5000 entries at most, over that after purging: error with the fix. A key is scoped to its project (the file is per project), so callers never collide across projects; callers generate UUIDs.
4. **Key format**: 8 to 128 characters of `[A-Za-z0-9._:-]`, refused otherwise with the allowed set. Never in a log or an event payload; the journal holds it as a file key only.
5. **Use case**: `createTask(ctx, input, { idempotencyKey? })` returns `{ task, events, duplicate }`; a duplicate returns `events: []`.
   - project whose store reports `capabilities.idempotentCreate === true` (a remote client over a server that has it): the key goes to the server, which owns the journal (the box is the single writer); the client keeps NO journal.
   - any other store: the local journal above, in front of `ctx.store.create`.
   - a keyed create over a remote server WITHOUT the capability: loud refusal (`RemoteIncompatibleError`: names `task cli update` on the box and why), never a keyless send: the caller asked for safety.
6. **Protocol (additive, no bump)**: optional body field `idempotencyKey` of `create` (`requestValidation.ts:131,245`); answer `200` instead of `201` and `duplicate: true` in the write envelope on a hit, events empty; `ServerInfo.capabilities.idempotentCreate = true` (optional row of `BackendCapabilities`, absent = false, like `priority`). An old server reads the new body field as an unknown key and answers 400: the client never gets there because it checks `info` first. Protocol stays 1..2 (only ROUTES are versioned).
7. **Server**: the `create` handler (`serverOperations.ts:96`) runs the same journal flow on the server's data folder, then the existing event build; a duplicate answers the task and `events: []`. `serverEvents.parity.test.ts` gets the duplicate case (no event on local, client, server).
8. **CLI**: `task new ... --idempotency-key <k>`; JSON answer gains `duplicate: true|false` ONLY when a key was given (additive); text mode prints the task and one stderr line `already created (same idempotency key)`. Exit 0 in both cases. Retry policy unchanged: the remote client never retries by itself; the caller re-runs the command with the same key.
9. **Events**: none on a duplicate. The first create raises `onTaskCreated` as today.
10. **Migrating wrapper**: the journal sits above the backend, so `MigratingBackend.create` (`routedWrites.ts:300`) is untouched; a journal id that no longer resolves after `finalize` is the stale-entry case above. `task migrate` creates through the backend (`taskCopier.ts:190`, `migrateRun.ts:403`) with its own journal and marker: untouched, no keys.
11. **Module**: `POST /tasks` accepts the same optional `idempotencyKey` in slice 3 only.

## Residual risk (to state in the docs)

- Two different machines creating on a forge directly with the same key at the same time are not serialised (forges have no conditional create); the key is meant for ONE caller retrying.
- A crash between the forge answer and the `created` journal write leaves `creating`: the next try refuses (uncertain), it does not duplicate.
- A task deleted after its create, then the key retried within 7 days, is created again.

## Threat model (add T21 to `docs/threat-model-task-serve.md`)

- The key is not a secret and not authentication; whoever holds the transport (token / `machine` allow entry) can already list tasks, so a hit leaks nothing new.
- The fingerprint stops a key from being reused to read or replace other content.
- The journal grows with callers: 7 days, 5000 entries, loud over that; no text of a task inside it.
- The write queue and the lock make a replay within one writer harmless; a replay through another machine's direct forge write is the documented residual risk.

## Slices and files

**Slice 1: journal + use case + CLI (direct projects, and the engine the server reuses).**
- new `task-service/src/idempotency/idempotencyJournal.ts`, `idempotentCreate.ts`, `idempotencyErrors.ts` (+ tests with a fake clock: states, TTL, cap, fingerprint mismatch, uncertain, damaged file, concurrency through two journal instances on one folder)
- `task-service/src/createTask.ts` (option, `duplicate`), `index.ts` (exports), `errors` mapping in `describeError` (400 / hint)
- `architecture/rules.ts` (`fsAllowlist` entry for the journal file: why)
- `task-cli/src/commands/WriteCommands.ts` (flag, `duplicate` in JSON, stderr line), `cli/help.ts`, `WriteCommands` tests
- docs: new `docs/claude/idempotent-create.md`, CLAUDE.md short section, `docs/threat-model-task-serve.md` T21

**Slice 2: remote (what queue-owner needs).**
- `task-core/src/backend/capabilities.ts` (row `idempotentCreate?`), `TaskBackend.ts` (optional input field or `createKeyed`), `remote/protocol.ts` (`WriteEnvelope.duplicate`, doc)
- `task-service/src/server/requestValidation.ts` (body key + type), `serverOperations.ts` (journal flow), `requestHandler.ts` (200 vs 201), `server/*.test.ts`, `stdioServer.test.ts`
- `plugins/remote/RemoteBackend.ts` (send key, read `duplicate`, capability gate via `learn`), `RemoteBackend.test.ts` / `RemoteBackend.fields.test.ts`, `serverEvents.parity.test.ts`, `RemoteBackend.machine.contract.test.ts` (keyed create through the machine fake)
- `runBackendContract` (`task-core/src/contract/backendContract.ts`): cases gated on `capabilities.idempotentCreate`; today only the remote backend over a capable server declares it
- `docs/claude/storage-remote.md`, CLAUDE.md remote line

**Slice 3 (later): module route `POST /tasks` field, flows reuse, optional marker-in-task (option B) for direct multi-machine forge writers.**

Slices 1 and 2 ship together for queue-owner (slice 2 alone has no engine).

## Test plan

- Journal unit suite (fake clock): first create, hit, stale entry, reuse with other content, `creating` leftover, TTL purge, cap, damaged file, two instances on one folder.
- `createTask` over the local backend and the fake GitHub: first keyed create = same requests as a keyless one (the request-budget test stays unchanged), duplicate hit = 1 read, no event.
- Remote: client + server in process (`RemoteBackend.test.ts` style) and stdio (one process per request, journal shared through the file); an old-server fake (no `idempotentCreate`) refuses a keyed create loudly; a keyless create unchanged.
- Machine fake: a lost answer, then the same keyed request again: one task.
- CLI: flag parsing, JSON `duplicate`, help text, invalid key text.
- `npm test` twice, lint, `npm run check` in `packages/app-module-task`, `violations check` = 0, `test:architecture`.

## Open questions for the user

None blocking: key reuse with other content is an error (decided), the lifetime is 7 days (a constant, reversible), the key is per project (decided). To confirm with queue-owner: the retry is theirs (re-run `task new` with the same key), the remote client does not retry.
