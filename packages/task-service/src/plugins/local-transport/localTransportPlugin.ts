// The built-in transport `local` (plugins.local-transport.default, alias local): the other node is this machine. The peer is opened by
// its registry reference, through whatever storage it is configured with, and the operation runs in this process. The reference
// implementation of the point, and what the tests of `remote` run on.
import { OutcomeUnknownError, receiveCall } from '../remote/transport.js';
import type { PeerHandle, TransportAnswer, TransportContext, TransportPlugin } from '../remote/transport.js';

function createLocalTransport(context: TransportContext) {
	// One opened peer per route and read policy, so what one call prepares serves the next (`prepare`, caches).
	const peers = new Map<string, Promise<PeerHandle>>();
	return {
		async call(
			peer: string,
			operation: string,
			body: unknown,
			{ signal }: { signal?: AbortSignal } = {}
		): Promise<TransportAnswer> {
			if (signal?.aborted === true) return { outcome: 'unreachable', reason: 'cancelled before sending' };
			const sentAt = context.now().toISOString();
			const answer = receiveCall(peer, operation, body, options => {
				const key = JSON.stringify([peer, options]);
				let handle = peers.get(key);
				if (handle === undefined) {
					handle = context.openPeer(peer, options);
					peers.set(key, handle);
					// A failed opening is tried again by the next call.
					handle.catch(() => peers.delete(key));
				}
				return handle;
			});
			if (signal === undefined) return answer;
			const lost = new Promise<never>((_resolve, reject) => {
				const unknown = (): void => reject(new OutcomeUnknownError({ peer, operation, sentAt }));
				if (signal.aborted) unknown();
				else signal.addEventListener('abort', unknown, { once: true });
			});
			return Promise.race([lost, answer]);
		},
		async dispose(): Promise<void> {
			const opened = [...peers.values()];
			peers.clear();
			const failures: string[] = [];
			for (const pending of opened) {
				try {
					await (await pending).dispose();
				} catch (error) {
					failures.push(error instanceof Error ? error.message : String(error));
				}
			}
			if (failures.length > 0) throw new Error(`could not release the peer: ${failures.join('; ')}`);
		},
	};
}

export const localTransportPlugin: TransportPlugin = {
	extensionPoint: 'transport',

	validate(options) {
		const [first] = Object.keys(options);
		return first === undefined
			? undefined
			: `${first}: unknown option for transport "local" (it takes none: the peer is a project of this machine)`;
	},

	describe() {
		return {
			summary: 'The peer is a project of this machine, found by its reference in the shared project registry.',
			options: {},
			snippet: 'transport:\n    type: local',
		};
	},

	create: (_options, context) => Promise.resolve(createLocalTransport(context)),
};
