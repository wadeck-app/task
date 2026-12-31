// `storage:` was called `strategy:` in config.yml. The old key is still read, loudly; a file holding both is refused.
import { LEGACY_STORAGE_KEY, renameLegacyStorageKey } from '@wadeck-app/task-core';

import { StorageConfigError } from '../storage/storageConfig.js';
import { appendTaskLog } from '../tasks/shared/taskLog.js';
import { getTaskLogDir } from './configDir.js';

export type ConfigWarningHandler = (message: string) => void;

const logWarning: ConfigWarningHandler = message => {
	appendTaskLog(getTaskLogDir(), 'warn', message);
};

let handler = logWarning;
const said = new Set<string>();

/** Where config deprecations are said (the CLI: stderr). Undefined restores the default, the task log. Each is said once. */
export function setConfigWarningHandler(next: ConfigWarningHandler | undefined): void {
	handler = next ?? logWarning;
	said.clear();
}

export interface NormalizedValues {
	values: Record<string, unknown>;
	/** Set when the file still uses the old key: the sentence naming the file and the fix. */
	deprecation?: string;
}

/** Says a config deprecation once. */
export function warnDeprecation(deprecation: string): void {
	if (said.has(deprecation)) return;
	said.add(deprecation);
	handler(deprecation);
}

/** The values of the config file `file` under the current key, saying the deprecation of the old one. */
export function readStorageKey(file: string, values: Record<string, unknown>): NormalizedValues {
	if (values[LEGACY_STORAGE_KEY] === undefined) return { values };
	if (values['storage'] !== undefined) {
		throw new StorageConfigError(
			file,
			LEGACY_STORAGE_KEY,
			'the file holds both "storage:" and "strategy:" (the old name of "storage:")',
			'Delete the "strategy:" section, keeping in "storage:" the settings you want.'
		);
	}
	const deprecation = `"strategy:" is deprecated. Fix: rename it to "storage:" (keep its content) in ${file}`;
	warnDeprecation(deprecation);
	return { values: renameLegacyStorageKey(values), deprecation };
}
