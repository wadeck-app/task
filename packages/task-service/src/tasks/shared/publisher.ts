import type { EventPublisher } from '@wadeck-app/task-core';

import type { TaskEvent } from '../../events/events.js';

/** The events this process publishes for a write: all of them, or none when the write's result says the applier does. */
export function ownEvents(written: { readonly eventsBy: EventPublisher }, events: TaskEvent[]): TaskEvent[] {
	return written.eventsBy === 'caller' ? events : [];
}
