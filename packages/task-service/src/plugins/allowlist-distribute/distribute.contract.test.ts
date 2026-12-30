// The backend contract on a distributed project: a fake delivering layer applies each message with the real actor use cases on a
// local storage.
import { LOCAL_CAPABILITIES } from '@wadeck-app/task-core';
import { runBackendContract } from '@wadeck-app/task-core/contract';

import { DISTRIBUTED, createDistributionSandbox } from '../../testing/distributionSandbox.js';
import { distributedCapabilities } from './DistributeBackend.js';

runBackendContract(
	'allowlist-distribute over local',
	async () => {
		const box = createDistributionSandbox();
		await box.project('demo', DISTRIBUTED);
		const instance = await box.open('demo').openStorageInstance!();
		await instance.ready?.();
		return { backend: instance.backend, dispose: () => box.cleanup() };
	},
	distributedCapabilities(LOCAL_CAPABILITIES),
	{ eventsBy: 'applier', defaultCommentAuthor: true }
);
