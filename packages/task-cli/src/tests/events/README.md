# events

Queue delivery observed at the SDK boundary (faked).

- `TaskIndex.events.test.ts`: events of the task commands
- `TaskIndex.comments.events.test.ts`: comment events
- `TaskIndex.priorityAssignee.events.test.ts`: priority and assignee events
- `TaskIndex.githubEvents.test.ts`, `TaskIndex.gitlabEvents.test.ts`: same events on the forges
- `TaskIndex.requester.test.ts`: `new --requester`
- `TaskIndex.appCore.test.ts`: `cli register|unregister` routing
