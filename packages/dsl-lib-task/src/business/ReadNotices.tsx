import React from 'react';
import { Notice, VerticalStack } from '@wadeck-app/dsl-ui';
import { reportOnce } from '../shared/reportOnce.js';

export interface ReadNoticesProps {
	/**
	 * The answers of the view's sources and actions (`[$sources.tasks, $ctx.created]`); their `readNotices` are shown.
	 * One not answered yet is skipped.
	 * @resolveDeep
	 */
	answers: unknown[];
}

/** The `readNotices` texts of the answers, each once, in order of appearance. */
function noticesOf(answers: unknown[]): string[] {
	const texts = answers.flatMap(answer => {
		const notices = typeof answer === 'object' && answer !== null ? (answer as { readNotices?: unknown }).readNotices : undefined;
		return Array.isArray(notices) ? notices.filter((text): text is string => typeof text === 'string') : [];
	});
	return [...new Set(texts)];
}

/**
 * What the server wants the user to know about the answers of a page (stale data, a deprecated config key, the warning of a
 * distributed write), one warning per distinct text. Draws nothing when there is none.
 *
 * IN SCOPE: the `readNotices` of answers. OUT OF SCOPE: errors and results of an action (a Notice of the view).
 *
 * @registryCategory composite
 * @registryTags notice warning feedback
 */
export function ReadNotices({ answers }: ReadNoticesProps): React.ReactElement | null {
	if (!Array.isArray(answers)) {
		reportOnce('[ReadNotices] "answers" must be a list, e.g. answers: [$sources.tasks, $ctx.created]: no notice is shown.');
		return null;
	}
	const texts = noticesOf(answers);
	if (texts.length === 0) return null;
	return (
		<VerticalStack gap="gap-2">
			{texts.map(text => (
				<Notice key={text} label={text} variant="warning" />
			))}
		</VerticalStack>
	);
}
