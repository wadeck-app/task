# actor

One delivered operation applied on the storage of a project, for the actor adapter of task-cli.

- `actorInput.ts`: validates the payload of a message
- `actorProject.ts`: finds the project and the storage a message is for
- `actorFiles.ts`: reads and verifies the delivered files
- `applyOperation.ts`: runs the operation as the matching use case
- `applyConfigSync.ts`: receiving side of `task config sync`
- `recordedBackend.ts`: port that stamps writes and records reads, so a redelivery ends the same
- `actorFailure.ts`: maps errors to the answer of the actor
- `checkActorEnvironment.ts`: self-check of registry and variables
