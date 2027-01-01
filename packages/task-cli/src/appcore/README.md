# appcore

What task declares to app-core and the queue.

- `AppCoreRegistration.ts`: register the app-module, outcome wording
- `appModuleStaging.ts`: copies the installed module to `<config dir>/app-module/<version>/` (`fs` and `path` only)
- `registerAfterUpdate.ts`: registration by the updater after an update
- `QueueEventsDeclaration.ts`: declares the task events to the queue, once per declaration
