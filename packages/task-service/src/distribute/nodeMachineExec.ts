// The real MachineExec: spawns the `machine` binary. On Windows the npm shim is a .cmd that Node cannot spawn directly, so it goes through
// cmd.exe; safe because every word of the arguments was validated by machineWire.ts and the payload is on stdin.
import { spawn } from 'node:child_process';

import type { MachineExec } from './machineWire.js';
import { WireError } from './wire.js';

const TIMEOUT_MS = 60_000;

/** Spawns the named CLI (`machine`, `flow`): only a fixed program name, never a user word. */
export function createNodeCliExec(binary: 'machine' | 'flow', platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): MachineExec {
	return (args, stdin) =>
		new Promise((resolve, reject) => {
			// Windows: every word was validated (no quote, no shell metacharacter outside the alias word); each is quoted so that < and > of an
			// alias word like <@task> are text for cmd.exe, not redirections.
			const windows = platform === 'win32';
			const [file, fileArgs] = windows
				? [env['ComSpec'] ?? 'cmd.exe', ['/d', '/s', '/c', `"${[binary, ...args.map(arg => `"${arg}"`)].join(' ')}"`]]
				: [binary, args];
			const child = spawn(file as string, fileArgs as string[], { stdio: ['pipe', 'pipe', 'pipe'], env, windowsHide: true, windowsVerbatimArguments: windows });
			let stdout = '';
			let stderr = '';
			const timer = setTimeout(() => child.kill(), TIMEOUT_MS);
			child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
			child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
			child.on('error', error => {
				clearTimeout(timer);
				reject(
					new WireError(
						`The ${binary} CLI could not be started: ${error.message}`,
						`Install the ${binary} CLI (or fix the PATH) so that \`${binary} --help\` works in this terminal.`
					)
				);
			});
			child.on('close', exitCode => {
				clearTimeout(timer);
				resolve({ exitCode, stdout, stderr });
			});
			child.stdin.on('error', () => undefined);
			child.stdin.end(stdin ?? '');
		});
}

export function createNodeMachineExec(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): MachineExec {
	return createNodeCliExec('machine', platform, env);
}
