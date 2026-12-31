// The log writer a storage plugin gets: lines go to the task log (`task cli logs`), where the other diagnostics already are.
import { getTaskLogDir } from '../projects/configDir.js';
import type { StorageContext } from '../plugins/kinds.js';
import { appendTaskLog } from '../tasks/shared/taskLog.js';

/** Never throws: a log that cannot be written must not fail a read. */
export function taskLogWriter(): StorageContext['log'] {
	return (level, message) => {
		appendTaskLog(getTaskLogDir(), level, message);
	};
}
