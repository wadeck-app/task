# actor

`task-actor.cjs`: applies delivered messages on a project storage. Protocol on stdin/stdout, diagnostics on stderr. Imports task-service, task-core and `node:` only, never `console`.

- `task-actor-entry.ts`: bundle entry, `--self-check`
- `runActor.ts`: claim, apply, publish events, answer
- `protocol.ts`: the whole wire format
- `redact.ts`: hides secrets in everything the actor says
- `transientStore.ts`: record that makes a redelivery end like one delivery
- `actor.testkit.ts`: test harness
- `actor.test.ts`: validation, ignored projects, error table
- `actor.attachments.test.ts`: files of a message
- `actor.claim.test.ts`: claim and release
- `actor.interleavings.test.ts`: seeded interleavings of a log over several nodes
- `actor.replay.test.ts`: redelivery after a cut write
- `actorBundle.integration.test.ts`: the real bundle as a child process
- `protocol.test.ts`: wire format
- `golden.test.ts`: frozen effect of each operation schema
- `golden/`: its fixtures
