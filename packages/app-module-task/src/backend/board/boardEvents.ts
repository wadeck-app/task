// GET /board/events: the change stream of the live Kanban board (see ../http/changeStream.ts). Its version changes if and only if
// a card or a column does (boardVersion).
import type { ModuleContext } from '@wadeck-app/app-core-sdk';

import { boardVersion, listBoardTasks } from './boardView.js';
import { registerChangeStream } from '../http/changeStream.js';
import type { ChangeHub } from '../http/changeStream.js';
import type { RouteKit } from '../routes/routeKit.js';

export function registerBoardEventRoutes(
	kit: RouteKit,
	ctx: ModuleContext,
	hub: ChangeHub,
	report: (text: string) => void
): void {
	registerChangeStream(kit, ctx, hub, report, {
		route: '/board/events',
		subject: 'the board',
		version: async opened => boardVersion(opened, await listBoardTasks(opened)),
	});
}
