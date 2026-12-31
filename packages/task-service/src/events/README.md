# events

What a change publishes on the queue.

- `events.ts`: event types and delivery
- `queueEventSink.ts`: publishes through queue-sdk, one event at a time
- `queueEventDeclarations.ts`: schema and example of every event
- `declareTaskEvents.ts`: declares them to the queue
- `jsonSchemaCheck.ts`: checker for the schema subset the declarations use
