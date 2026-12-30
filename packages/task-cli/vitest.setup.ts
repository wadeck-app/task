import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

// Isolate every test file from the developer's real ~/.config/task (invocation logs, projects.json registry):
// ConfigDir.get('task') honours XDG_CONFIG_HOME, and spawned child processes inherit it.
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'task-cli-xdg-'));
process.env['XDG_CONFIG_HOME'] = sandbox;
// The client of the distributing layer finds its daemon there: never the one of the machine running the tests.
delete process.env['MACHINE_CONFIG_DIR'];
// No test may run the real `machine` to define the actor (spawned children inherit this); the tests of it inject a runner.
process.env['TASK_ACTOR_SETUP'] = 'off';
// The shared project SDK has no off switch: it reads $XDG_CONFIG_HOME/project, else <home>/.config/project. HOME and
// USERPROFILE complete the isolation (the registry is a sub-folder of the sandbox, never the real one).
process.env['HOME'] = sandbox;
process.env['USERPROFILE'] = sandbox;

// Removal of the sandbox: scripts/testTempSetup.ts (first setup file) tracks it and removes it after the last test of the file.

// Second layer: QUEUE_SDK_OFF=1 makes the SDK send nothing, also in child processes spawned by tests (the packaged CLI),
// which the mock below cannot reach.
process.env['QUEUE_SDK_OFF'] = '1';

// The agent shell running the tests has a session id: task claim / next would guess a worker name from it (tests that cover that stub it).
delete process.env['CLAUDE_CODE_SESSION_ID'];

// No test may reach the real queue: runTaskCommand builds its event sink with createQueueEventSink, whose delivery goes
// through @wadeck-app/queue-sdk (finds the daemon, may start it with `queue start`). On a machine with queue installed that
// would push real events and cost seconds per mutating command. Every test file gets an instant sink instead. Files that
// exercise the real sink (TaskIndex.events.test.ts) call vi.unmock('@wadeck-app/task-service') and mock the SDK module
// itself (vi.mock('@wadeck-app/queue-sdk')).
// Plain functions, not vi.fn(): the config's mockReset would wipe the implementation before each test.
vi.mock('@wadeck-app/task-service', async importOriginal => {
	const actual = await importOriginal<typeof import('@wadeck-app/task-service')>();
	return {
		...actual,
		createQueueEventSink: (): import('@wadeck-app/task-service').QueueEventSink => ({
			deliver: () => Promise.resolve({ delivered: true }),
			// Declares nothing and writes no marker: `dropped` is what the SDK answers when switched off.
			declareEvents: () => Promise.resolve({ status: 'dropped', reason: 'queue sink faked by vitest.setup.ts' }),
			flush: () => Promise.resolve(),
		}),
	};
});

// TaskIndex.integration.test.ts runs `npm run bundle`, which runs `app-core-cli package`; that schedules a DETACHED background
// updater reading <XDG_CONFIG_HOME>/app-core-cli/config.yml. Without `autoUpdate: false` it runs a real `npm install -g` of
// app-core-cli on the developer's machine (seen: "app-core-cli updated to ..." in this sandbox on every run) and recreates the
// sandbox after it was removed. With it, the updater only logs and exits at once.
fs.mkdirSync(path.join(sandbox, 'app-core-cli'), { recursive: true });
fs.writeFileSync(path.join(sandbox, 'app-core-cli', 'config.yml'), 'autoUpdate: false\n');
