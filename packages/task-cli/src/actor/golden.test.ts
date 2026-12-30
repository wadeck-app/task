// The effect of a (operation, schema number) is FROZEN: a node may apply a message long after it was written. These fixtures hold the
// messages of schema 1 and what they leave on disk. A difference is a behaviour change: give the operation a new schema number.
// `#n` in a fixture is the task made by message n, `@n` the comment made by message n.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
	ACTOR_OPERATIONS,
	decodeActorPayload,
	OPERATION_CATALOGUE,
	derivedCommentId,
	derivedTaskId,
	encodeActorMessage,
} from '@wadeck-app/task-core';
import type { ActorOperationName } from '@wadeck-app/task-core';
import { ownConfigFile } from '@wadeck-app/task-service';

import { harness } from './actor.testkit.js';

const GOLDEN = path.join(import.meta.dirname, 'golden');
interface GoldenMessage {
	operation: ActorOperationName;
	input: object;
}
const read = (schema: number): GoldenMessage[] =>
	JSON.parse(fs.readFileSync(path.join(GOLDEN, `messages-schema-${schema}.json`), 'utf8')) as GoldenMessage[];
const SCHEMAS = [1, 3];
const messageId = (n: number): string => `golden-${String(n).padStart(4, '0')}`;
const resolved = (input: object): object =>
	JSON.parse(
		JSON.stringify(input)
			.replace(/"#(\d+)"/g, (_m, n: string) => `"${derivedTaskId(messageId(Number(n)))}"`)
			.replace(/"@(\d+)"/g, (_m, n: string) => `"${derivedCommentId(messageId(Number(n)))}"`)
	) as object;

describe('golden messages', () => {
	it('cover every carried operation at its schema number', () => {
		const covered = SCHEMAS.flatMap(schema =>
			[...new Set(read(schema).map(m => m.operation))].map(o => [o, schema])
		);
		expect(covered.sort()).toEqual(ACTOR_OPERATIONS.map(o => [o, OPERATION_CATALOGUE[o].schema]).sort());
	});

	it.each(SCHEMAS)(
		'of schema %s: what the sender writes is what the actor takes, with the same effect as ever',
		async schema => {
			// Schema 3 works on the tasks the messages of schema 1 leave.
			const messages = schema === 1 ? read(1) : [...read(1), ...read(3)];
			const EXPECTED = path.join(GOLDEN, `effects-schema-${schema}.json`);
			const h = await harness();
			const answers: string[] = [];
			for (const [index, { operation, input }] of messages.entries()) {
				const wire = resolved(input) as Record<string, unknown>;
				const { input: decoded } = decodeActorPayload(operation, wire) as { input: unknown };
				const message = encodeActorMessage(operation, decoded as never, h.project.name, '0123456789ab');
				expect(JSON.parse(message.stdin)).toEqual(wire);
				// The project name of the harness is not stable across runs: the command is checked, not frozen.
				const answer = await h.send({
					id: messageId(index + 1),
					operation,
					command: message.command,
					stdin: message.stdin,
				});
				answers.push(`${index + 1} ${operation} ${answer.result}`);
			}
			expect(answers.filter(a => !a.endsWith(' applied'))).toEqual([]);
			const files = h.snapshot();
			const effects = {
				tasks: Object.fromEntries(
					Object.keys(files)
						.filter(name => name.startsWith('tasks/'))
						.sort()
						.map(name => [name, JSON.parse(files[name]!) as unknown])
				),
				config: fs.readFileSync(ownConfigFile(h.project.storage), 'utf8'),
			};
			if (process.env['UPDATE_GOLDEN'] === '1')
				fs.writeFileSync(EXPECTED, `${JSON.stringify(effects, null, '\t')}\n`);
			expect(effects).toEqual(JSON.parse(fs.readFileSync(EXPECTED, 'utf8')));
		}
	);
});
