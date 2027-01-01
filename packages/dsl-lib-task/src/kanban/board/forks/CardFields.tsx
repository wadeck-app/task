/**
 * @fork
 * @upstream none
 * @lacks the fields of a board card in the styles the card layout editor offers, with a clamp of the title lines; Card has no field layout
 * @considered Card, Badge, Text
 */
import { Tooltip } from '@wadeck-app/dsl-ui';
import { CornerDownRight, Timer } from 'lucide-react';
import React from 'react';
import { PILL_RADIUS } from '../../../ui/forks/tokens.js';
import { TONE_DOT, TONE_PILL, toneOf } from '../../../shared/tones.js';
import { shortDate } from '../../cardLayout.js';
import type { CardFieldLayout, TitleLines } from '../../cardLayout.js';
import type { BoardCardData } from '../../boardModel.js';

/** The class of the title for each number of lines (literal strings: the stylesheet scan is static). */
export const TITLE_CLAMP: Record<TitleLines, string> = {
	1: 'line-clamp-1',
	2: 'line-clamp-2',
	3: 'line-clamp-3',
};

/** The dsl-ui tooltip of a field (the native title is mouse only); the wrapper keeps the field from shrinking. */
function Tip({ text, describe = true, children }: { text: string; describe?: boolean; children: React.ReactNode }): React.ReactElement {
	return (
		<Tooltip content={text} describe={describe} className="shrink-0">
			{children}
		</Tooltip>
	);
}

function priorityTone(priority: string): 'danger' | 'warning' | 'neutral' {
	const key = priority.toLowerCase();
	return key === 'urgent' ? 'danger' : key === 'high' ? 'warning' : 'neutral';
}

/** One or two capital letters of a name: the first letters of its first two words (split on space, dot, dash, underscore, at). */
export function initialsOf(name: string): string {
	const words = name.split(/[\s._@-]+/).filter(word => word !== '');
	return words
		.slice(0, 2)
		.map(word => word.charAt(0).toUpperCase())
		.join('');
}

const FIELD_BASE = 'shrink-0';

/** The mark beside an assignee who holds the task under a lease (or whose lease ran out). Shared with the task list. */
export function LeaseMark({ leaseText }: { leaseText: string }): React.ReactElement {
	return <Timer size={12} role="img" aria-label={`Leased: ${leaseText}`} className="shrink-0 text-muted" />;
}

/** The assignee of a card with its lease mark; the lease end is in the tooltip (`tip` when it says more). */
function Leased({ leaseText, tip, children }: { leaseText: string | undefined; tip?: string; children: React.ReactElement }): React.ReactElement {
	return leaseText === undefined || leaseText === '' ? (
		children
	) : (
		<Tip text={tip ?? leaseText} describe={false}>
			<span className="inline-flex shrink-0 items-center gap-2">
				{children}
				<LeaseMark leaseText={leaseText} />
			</span>
		</Tip>
	);
}

/**
 * One field of a card, or null when the card has nothing for it (a missing assignee, parent or date draws nothing, never a
 * placeholder). `showStatus` is what the `auto` style of the status looks at: the column holds several statuses.
 */
export function renderCardField(
	entry: CardFieldLayout,
	card: BoardCardData,
	showStatus: boolean
): React.ReactElement | null {
	switch (entry.field) {
		case 'id':
			return (
				<span data-testid="card-field-id" className={`${FIELD_BASE} font-mono text-xs				text-muted`}>
				{card.taskKey}
				</span>
			);
		case 'priority': {
			if (card.priority === undefined || card.priority === '') {
				return null;
			}
			const text = card.priorityText ?? card.priority;
			if (entry.style === 'text') {
				return (
					<span data-testid="card-field-priority" data-style="text" className={`${FIELD_BASE} text-muted`}>
						{text}
					</span>
				);
			}
			if (entry.style === 'dot') {
				return (
					<Tip text={text} describe={false}>
						<span
							data-testid="card-field-priority"
							data-style="dot"
							role="img"
							aria-label={`Priority: ${text}`}
							className={`inline-block h-2 w-2 ${FIELD_BASE} ${PILL_RADIUS} ${TONE_DOT[priorityTone(card.priority)]}`}
						/>
					</Tip>
				);
			}
			return (
				<span
					data-testid="card-field-priority"
					data-style="pill"
					className={`inline-flex ${FIELD_BASE} items-center ${PILL_RADIUS} px-2 text-xs font-medium ${TONE_PILL[priorityTone(card.priority)]}`}
				>
					{text}
				</span>
			);
		}
		case 'assignee': {
			if (card.assignee === undefined || card.assignee === '') {
				return null;
			}
			if (entry.style === 'initials') {
				const initials = (
					<span
						data-testid="card-field-assignee"
						data-style="initials"
						role="img"
						aria-label={`Assignee: ${card.assignee}`}
						className={`inline-flex h-5 min-w-[1.25rem] ${FIELD_BASE} items-center justify-center ${PILL_RADIUS} bg-muted-bg px-1 text-xs font-medium text-content`}
					>
						{initialsOf(card.assignee)}
					</span>
				);
				const held = card.leaseText === undefined || card.leaseText === '';
				return held ? (
					<Tip text={card.assignee} describe={false}>
						{initials}
					</Tip>
				) : (
					<Leased leaseText={card.leaseText} tip={`${card.assignee}: ${card.leaseText ?? ''}`}>
						{initials}
					</Leased>
				);
			}
			return (
				<Leased leaseText={card.leaseText}>
					<span data-testid="card-field-assignee" data-style="text" className={`${FIELD_BASE} text-muted`}>
						{card.assignee}
					</span>
				</Leased>
			);
		}
		case 'status': {
			const status = card.status ?? '';
			if (status === '' || (entry.style === 'auto' && !showStatus)) {
				return null;
			}
			const tone = toneOf(card.tone);
			if (entry.style === 'dot') {
				return (
					<Tip text={status} describe={false}>
						<span
							data-testid="card-field-status"
							data-style="dot"
							role="img"
							aria-label={`Status: ${status}`}
							className={`inline-block h-2 w-2 ${FIELD_BASE} ${PILL_RADIUS} ${TONE_DOT[tone]}`}
						/>
					</Tip>
				);
			}
			return (
				<span
					data-testid="card-field-status"
					data-style={entry.style === 'pill' ? 'pill' : 'auto'}
					className={`inline-flex ${FIELD_BASE} items-center ${PILL_RADIUS} px-2 text-xs font-medium ${TONE_PILL[tone]}`}
				>
					{status}
				</span>
			);
		}
		case 'created': {
			const day = shortDate(card.createdAt);
			return day === undefined ? null : (
				<Tip text={`Created ${card.createdAt}`}>
					<span data-testid="card-field-created" className={`${FIELD_BASE} text-muted`}>
						{day}
					</span>
				</Tip>
			);
		}
		case 'statusSince': {
			const day = shortDate(card.statusSince);
			return day === undefined ? null : (
				<Tip text={`In this status since ${card.statusSince}`}>
					<span data-testid="card-field-statusSince" className={`${FIELD_BASE} text-muted`}>
						{`since ${day}`}
					</span>
				</Tip>
			);
		}
		case 'parent':
			return card.parentId === undefined || card.parentId === '' ? null : (
				<Tip text={`Parent task ${card.parentId}`}>
					<span
						data-testid="card-field-parent"
						className={`inline-flex ${FIELD_BASE} items-center gap-1 font-mono text-muted`}
					>
						<CornerDownRight size={12} aria-hidden="true" />
						{card.parentId}
					</span>
				</Tip>
			);
	}
}
