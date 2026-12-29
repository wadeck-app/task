// task-actor entry point -- bundled separately as task-actor.cjs. Run by the program that delivers messages, as a child process:
// protocol on stdin/stdout, diagnostics on stderr, ends when stdin closes. `--self-check` checks the environment and exits.
import { format } from 'node:util';

import {
	checkActorEnvironment,
	createQueueEventSink,
	getTaskConfigDir,
	getTaskLogDir,
	setConfigWarningHandler,
} from '@wadeck-app/task-service';

import { runActor } from './runActor.js';

const log = (line: string): void => void process.stderr.write(`[task-actor] ${line}\n`);

// stdout carries the protocol only: anything a library prints goes to stderr.
console.log = console.info = console.debug = (...args: unknown[]) => log(format(...args));

process.on('unhandledRejection', reason => {
	log(`error unhandled failure, exiting: ${reason instanceof Error ? reason.message : String(reason)}`);
	process.exit(1);
});

async function main(args: readonly string[]): Promise<number> {
	if (args.length === 1 && args[0] === '--self-check') {
		const check = checkActorEnvironment(process.env);
		process.stdout.write(`${check.lines.join('\n')}\n`);
		return check.ok ? 0 : 1;
	}
	if (args.length > 0) {
		log(`error unknown arguments: run it without any (messages on stdin) or with --self-check`);
		return 2;
	}
	const configDir = getTaskConfigDir();
	setConfigWarningHandler(message => log(`warn ${message}`));
	await runActor({
		input: process.stdin,
		write: line =>
			new Promise<void>((resolve, reject) => {
				process.stdout.write(line, error => (error ? reject(error) : resolve()));
			}),
		log,
		env: process.env,
		configDir,
		createSink: sinkLog =>
			createQueueEventSink({ getLogDir: () => getTaskLogDir(configDir), writeStderr: text => sinkLog(text.trim()) }),
	});
	return 0;
}

main(process.argv.slice(2)).then(
	code => process.exit(code),
	(error: unknown) => {
		log(`error ${error instanceof Error ? error.message : String(error)}`);
		process.exit(1);
	}
);
