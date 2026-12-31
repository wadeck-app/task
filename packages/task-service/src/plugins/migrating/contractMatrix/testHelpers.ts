// Named testHelpers.ts in its own folder: it is test code of the migrating storage (the architecture rules treat it as such).
import { LOCAL_CAPABILITIES } from '@wadeck-app/task-core';
import type { BackendCapabilities, CreateTaskInput, TaskBackend } from '@wadeck-app/task-core';
import { runBackendContract } from '@wadeck-app/task-core/contract';
import type { BackendFixture } from '@wadeck-app/task-core/contract';

import { PAIR_KINDS, wrap } from '../testHelpers.js';
import type { Pair, Wrapped } from '../testHelpers.js';

// The shared backend contract against the migrating storage, over TWO different pairs, so that what the wrapper does is proved to depend
// on the capabilities of the sides and on nothing else:
//  - two sides of the same kind: the intersection is the whole of what each does;
//  - a side that stores the tasks itself and a side behind an HTTP API (a fake server): where the second cannot do what a case does, the
//    case asserts the loud refusal (UnsupportedByBackendError) from the wrapper, though the first could do it.
// One file per state, the longest states one per pair too (MigratingBackend.contract.<state>[.<pair>].test.ts): the matrix is long, and a
// file runs on one worker only.
//
// And in EVERY state a task can be in: the fixture makes each task the contract creates reach that state before the case uses it.
//   made-in-new  the task is born in new (what a creation through the wrapper does)
//   in-a         the task exists in current only, as before any move
//   moving       current is the truth and new holds an equal copy that every write is mirrored to
//   in-b         the task was moved: new is the truth, the copy in current is kept
export type State = 'made-in-new' | 'in-a' | 'moving' | 'in-b';

// What both a side with files and the fake API (with its metadata fill) can do, written out (not computed by the code under test).
const SHARED_WITH_THE_API: BackendCapabilities = {
	hierarchy: 'limited',
	linkTypes: ['blockedBy'],
	status: 'mapped',
	history: 'derived',
	activity: 'native',
	delete: 'yes',
	search: 'native',
	concurrency: 'check-then-write',
	ids: 'assigned',
	labels: true,
	meta: true,
	comments: true,
	commentAttachments: false,
	taskAttachments: false,
	priority: true,
	assignee: true,
	claim: true,
	imposedStamps: false,
	writes: 'full',
	indexedGraph: false,
	events: 'client',
};

const EXPECTED: Record<'local + local' | 'local + API (fake server)', BackendCapabilities> = {
	'local + local': {
		...LOCAL_CAPABILITIES,
		commentAttachments: false,
		taskAttachments: false,
		imposedStamps: false,
	},
	'local + API (fake server)': SHARED_WITH_THE_API,
};

const ACCEPT_ALL = { acceptedLosses: ['all'] } as const;

/** The wrapper, but a creation puts the task in the state under test (the contract only ever creates through the port). */
function inState(pair: Pair, wrapped: Wrapped, state: State): TaskBackend {
	const { backend } = wrapped;
	if (state === 'made-in-new') return backend;
	return new Proxy(backend, {
		get(target, property, receiver): unknown {
			if (property !== 'create') return Reflect.get(target, property, receiver) as unknown;
			return async (input: CreateTaskInput) => {
				const created = await pair.a.create(input);
				if (state === 'moving' || state === 'in-b') {
					const outcome = await target.moves.moveTask(created.id, ACCEPT_ALL);
					if (outcome.outcome !== 'moved') {
						throw new Error(`the fixture could not move task ${created.id}: ${JSON.stringify(outcome)}`);
					}
					if (state === 'moving') {
						// A copy as equal as after a catch-up, current the truth again: the state a move spends most of its time in.
						const row = wrapped.index.snapshot().byPublicId(created.id)!;
						await pair.bRaw.setMeta(row.b!, 'migrating.authority', 'current');
						wrapped.index.mutateRow(created.id, { mustExist: true }, current => {
							const { state: _state, ...rest } = current!;
							void _state;
							return { ...rest, state: 'moving', accepted: ['all'] };
						});
					}
				}
				// A creation through the port says who publishes; the reread does not.
				return { ...(await target.get(created.id)), eventsBy: 'caller' as const };
			};
		},
	});
}

/** The contract over every pair of sides (or the one named `pair`), with the tasks in `state`. */
export function runMigratingContract(state: State, pair?: keyof typeof EXPECTED): void {
	const kinds = PAIR_KINDS.filter(kind => pair === undefined || kind.name === pair);
	if (kinds.length === 0) throw new Error(`no pair of sides is named "${pair}"`);
	for (const kind of kinds) {
		runBackendContract(
			`migrating storage, ${kind.name}, tasks ${state}`,
			async (): Promise<BackendFixture> => {
				const pair = await kind.open();
				const wrapped = wrap(pair);
				return { backend: inState(pair, wrapped, state), dispose: () => pair.dispose() };
			},
			EXPECTED[kind.name as keyof typeof EXPECTED],
			{
				// A forge writes the comment as the user of the token: the intersection cannot let a person choose the author.
				authoredComments: kind.name === 'local + local',
				// Until a task moved, its comments are written by current, which has no user of its own.
				systemCommentAuthor: state === 'made-in-new' || state === 'in-b',
				// The identity block is written after the creation (or the task was moved): updatedAt moves on.
				freshStampsEqual: state === 'in-a' || state === 'moving',
			}
		);
	}
}
