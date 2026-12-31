// The receiving side of the catalogue: one operation and its input, run on a backend. Used where an operation arrives as data (the peer
// of the `remote` storage). The input is checked by the caller of this function (`checkOperationInput`), at the boundary it crosses.
import { UnsupportedByBackendError } from '../backend/backendErrors.js';
import type { TaskBackend } from '../backend/TaskBackend.js';
import { OperationInputError } from './catalogue.js';
import type { OperationInputs, OperationName } from './catalogue.js';
import type { OperationStamp } from './operationStamp.js';

type Call<N extends OperationName> = (backend: TaskBackend, input: OperationInputs[N], stamp: Stamped) => unknown;
type Stamped = { stamp?: OperationStamp };

const terminal =
	(statuses: readonly string[]) =>
	(status: string): boolean =>
		statuses.includes(status);

/** A write on one task: the revision of the input and the stamp of the envelope, as the port's options. */
const options = ({ expectedRevision }: { expectedRevision?: string }, stamped: Stamped) => ({
	...(expectedRevision === undefined ? {} : { expectedRevision }),
	...stamped,
});

/** The operations a backend answers (`projectSettings` comes from the project's config). */
export type BackendOperation = Exclude<OperationName, 'projectSettings'>;

const CALLS: { [N in BackendOperation]: Call<N> } = {
	capabilities: backend => backend.capabilities,
	list: backend => backend.list(),
	listPage: (backend, input) => backend.listPage(input),
	get: (backend, { id }) => backend.get(id),
	getMany: (backend, { ids }) => backend.getMany(ids),
	findByPrefix: (backend, { prefix }) => backend.findByPrefix(prefix),
	resolve: (backend, { prefix }) => backend.resolve(prefix),
	listLabels: backend => backend.listLabels(),
	getLinks: (backend, { id }) => backend.getLinks(id),
	getLinksLenient: (backend, { id }) => backend.getLinksLenient(id),
	getOpenBlockers: (backend, { id, terminalStatuses }) => backend.getOpenBlockers(id, terminal(terminalStatuses)),
	getUnblockedBy: (backend, { blockerId, terminalStatuses }) =>
		backend.getUnblockedBy(blockerId, terminal(terminalStatuses)),
	getChildren: (backend, { id }) => backend.getChildren(id),
	getTree: (backend, { id }) => backend.getTree(id),
	getForest: (backend, input) => backend.getForest(input),
	getDescendants: (backend, { id }) => backend.getDescendants(id),
	getFullTree: (backend, { id }) => backend.getFullTree(id),
	getAncestors: (backend, { id }) => backend.getAncestors(id),
	prepare: (backend, input) => backend.prepare?.(input),
	create: (backend, { idempotencyKey: _key, ...input }, stamped) => backend.create(input, stamped),
	updateStatus: (backend, { id, status, ...rest }, s) => backend.updateStatus(id, status, options(rest, s)),
	setText: (backend, { id, expectedRevision, ...change }, s) =>
		backend.setText(id, change, options({ expectedRevision }, s)),
	setType: (backend, { id, type, ...rest }, s) => backend.setType(id, type, options(rest, s)),
	clearType: (backend, { id, ...rest }, s) => backend.clearType(id, options(rest, s)),
	addLabel: (backend, { id, label, ...rest }, s) => backend.addLabel(id, label, options(rest, s)),
	removeLabel: (backend, { id, label, ...rest }, s) => backend.removeLabel(id, label, options(rest, s)),
	setMeta: (backend, { id, key, value, ...rest }, s) => backend.setMeta(id, key, value, options(rest, s)),
	removeMeta: (backend, { id, key, ...rest }, s) => backend.removeMeta(id, key, options(rest, s)),
	setParent: (backend, { id, parentId, ...rest }, s) => backend.setParent(id, parentId, options(rest, s)),
	removeParent: (backend, { id, ...rest }, s) => backend.removeParent(id, options(rest, s)),
	addLink: (backend, { id, type, targetId, ...rest }, s) => backend.addLink(id, type, targetId, options(rest, s)),
	removeLink: (backend, { id, type, targetId, ...rest }, s) =>
		backend.removeLink(id, type, targetId, options(rest, s)),
	addComment: (backend, { id, text, expectedRevision, ...extra }, s) =>
		backend.addComment(id, text, { ...extra, ...options({ expectedRevision }, s) }),
	editComment: (backend, { id, commentId, text, ...rest }, s) =>
		backend.editComment(id, commentId, text, options(rest, s)),
	removeComment: (backend, { id, commentId, ...rest }, s) => backend.removeComment(id, commentId, options(rest, s)),
	setPriority: (backend, { id, priority, ...rest }, s) => backend.setPriority!(id, priority, options(rest, s)),
	clearPriority: (backend, { id, ...rest }, s) => backend.clearPriority!(id, options(rest, s)),
	setAssignee: (backend, { id, assignee, expectedRevision, ...extra }, s) =>
		backend.setAssignee!(id, assignee, { ...extra, ...options({ expectedRevision }, s) }),
	clearAssignee: (backend, { id, ...rest }, s) => backend.clearAssignee!(id, options(rest, s)),
	claim: (backend, { id, ...request }, stamped) => backend.claim!(id, { ...request, ...stamped }),
	release: (backend, { id, ...rest }, stamped) => backend.release!(id, { ...rest, ...stamped }),
	addAttachments: (backend, { id, attachments, ...rest }, s) =>
		backend.addAttachments!(id, attachments, options(rest, s)),
	deleteTasks: async (backend, { ids, expectedRevision }, stamped) => {
		if (expectedRevision === undefined) return backend.deleteTasks(ids, stamped);
		// The port compares a revision for one task only (`deleteTask`).
		const [id] = ids;
		if (ids.length !== 1 || id === undefined) {
			throw new OperationInputError('deleteTasks', 'expectedRevision', 'needs exactly one id');
		}
		const deleted = await backend.deleteTask(id, { expectedRevision, ...stamped });
		return { deleted: deleted ? [id] : [], eventsBy: 'caller' };
	},
	syncLabels: (backend, input) => {
		if (backend.syncLabels === undefined) {
			throw new UnsupportedByBackendError(
				backend.kind,
				'syncLabels',
				'labels',
				`The ${backend.kind} storage has no remote labels to create: "task labels sync" is for a project that keeps its tasks on GitHub or GitLab.`
			);
		}
		return backend.syncLabels(input);
	},
	syncConfig: (backend, input) => {
		if (backend.syncConfig === undefined) {
			throw new UnsupportedByBackendError(
				backend.kind,
				'syncConfig',
				'imposedStamps',
				`The ${backend.kind} storage does not send its config to other machines: run "task config sync" on a project whose storage does.`
			);
		}
		return backend.syncConfig(input.config);
	},
};

/** Runs `operation` on `backend`. `stamp` is the imposed identity of a write, when the envelope carries one. */
export async function runOperation(
	backend: TaskBackend,
	operation: BackendOperation,
	input: object,
	{ stamp }: Stamped = {}
): Promise<unknown> {
	const call = CALLS[operation] as Call<OperationName>;
	return call(backend, input as OperationInputs[OperationName], stamp === undefined ? {} : { stamp });
}
