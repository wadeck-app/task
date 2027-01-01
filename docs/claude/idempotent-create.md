# Idempotent create (`task new --idempotency-key`)

A create whose answer was lost (a timeout, a killed process) can be repeated without making a second task. Plan: `.claude/plans/2026-11-29_idempotent-create.md`.

## Contract

- `task new <text> --idempotency-key <key>`: same project + same key + same content = ONE task. The repeat answers the first task with `"duplicate": true`, raises no event, exit 0, and prints `already created (same idempotency key)` on stderr.
- The JSON gains `duplicate` ONLY when a key was given; a keyless create is byte-for-byte what it was.
- Key: 8 to 128 characters of `[A-Za-z0-9._:-]` (a UUID works), invented by the caller, scoped to the project. One definition for the CLI and the journal: `task-core/src/operations/idempotencyKey.ts`.
- Content = the title, description, parent id, status and files (content hash, name, alt, in order) that reach the storage (`fingerprintOf`; a hash, never the text). An entry written before files were covered refuses a repeat that carries files. The same key with other content is refused (`IdempotencyKeyReuseError`, "use a NEW key").
- A repeat completes a half-done create. Files: only content (hash) absent from the task-level attachments is attached; a stored file that cannot be read, or an attach that fails, is `CreatedTaskIncompleteError` naming `task attach`.
- A caller-chosen task id is impossible: the storage assigns ids (issue number, generated id).

## The journal

- File `<data>/idempotency.json` (lock `<data>/.idempotency-lock`, same class as the project write lock, atomic write): `key -> { fingerprint, state: creating | created, taskId?, at }`. In front of ANY storage, so local, github, gitlab and migrating behave the same; no request is added to a keyless create or to the first keyed create (`GitHubBackend.requestBudget.test.ts` unchanged).
- Three short locked steps around the unlocked create (the lock is synchronous, a forge request cannot be held inside it): `creating`, the storage create, `created` + id. Code: `task-service/src/idempotency/`.
- Same key, `created`: the task is read (`get`) and returned. Gone (deleted, renumbered by a migration): created again, the CLI says so on stderr.
- Same key, `creating`: an earlier attempt never recorded its end (crash between the storage and the journal): `IdempotencyUncertainError` (conflict) naming the check (`task list --fresh`); nothing is created again with that key.
- A failure that certainly wrote nothing (`BackendRejectedError`, `UnsupportedByBackendError`, `TaskNotFoundError`, `WriteLockTimeoutError`) frees the key; any other (a timeout, an unknown error) leaves `creating`.
- Lifetime 7 days (purged at each write), 5000 keys at most (a new key over the cap is refused with the fix). A damaged file is an error naming it, never replaced silently.

## Limits

- Two machines creating on a forge DIRECTLY with the same key at the same time are not serialised (forges have no conditional create): the key is for one caller retrying.
- A task deleted after its create and the key retried within 7 days is created again.
- A create left in doubt is a person's check, not a guess (T21).
- Not built: the module route `POST /tasks` (no `idempotencyKey` there), a marker stored in the task for direct multi-machine writers.

Tests: `idempotency/*.test.ts`, `createTask.idempotency.test.ts`, `plugins/github/backend/GitHubBackend.idempotentCreate.test.ts`, the parity scenario, `task-cli/src/tests/tasks/TaskIndex.idempotency.test.ts`.
