// The payload of a message as it travels: closed fields that an allow pattern can declare, derived from the operation catalogue.
// Some catalogue shapes have no closed form there and are rewritten: a null text is '', a list of ids is a list of {id}, the
// config object is one text of JSON per shareable key, a boolean is 'true' or 'false', and an object of texts and numbers (claim
// holder) is one key per member (`holderPid`).
import { OPERATION_CATALOGUE } from '../operations/catalogue.js';
import type { FieldSpec, OperationName } from '../operations/catalogue.js';

/** The largest payload of a message: also the bound of a text the catalogue does not limit. */
export const ACTOR_INPUT_MAX_BYTES = 65536;
/** The largest id set of one message. */
export const ACTOR_MAX_DELETE_IDS = 500;
/** The fields of an input that name a stored task or comment. */
export const ACTOR_ID_FIELDS = ['id', 'parentId', 'targetId', 'commentId'];
/** Fields of the catalogue no message carries. */
export const ACTOR_UNCARRIED_FIELDS = ['attachments', 'expectedRevision'];

export type ActorWireField = { key: string; optional: boolean; member?: { group: string; name: string } } & (
	| { kind: 'id' }
	| { kind: 'text'; max: number; nullable: boolean }
	| { kind: 'int'; min: number; max: number }
	| { kind: 'flag' }
	| { kind: 'enum'; values: readonly string[] }
	| { kind: 'idList'; max: number }
	/** One key of the object field `group`, written as JSON text. */
	| { kind: 'jsonText'; max: number; group: string }
);

function fieldsOf(operation: OperationName, key: string, spec: FieldSpec): ActorWireField[] {
	const optional = spec.optional === true;
	const isId = ACTOR_ID_FIELDS.includes(key);
	if (spec.type === 'string') {
		return isId
			? [{ key, optional, kind: 'id' }]
			: [
					{
						key,
						optional,
						kind: 'text',
						max: spec.max ?? ACTOR_INPUT_MAX_BYTES,
						nullable: spec.nullable === true,
					},
				];
	}
	if (spec.type === 'enum') return [{ key, optional, kind: 'enum', values: spec.values }];
	if (spec.type === 'strings' && key === 'ids') return [{ key, optional, kind: 'idList', max: ACTOR_MAX_DELETE_IDS }];
	if (spec.type === 'object' && Object.values(spec.fields).every(sub => sub.type === 'json')) {
		return Object.keys(spec.fields).map(sub => ({
			key: sub,
			optional: true,
			kind: 'jsonText',
			max: ACTOR_INPUT_MAX_BYTES,
			group: key,
		}));
	}
	if (spec.type === 'boolean') return [{ key, optional, kind: 'flag' }];
	if (
		spec.type === 'object' &&
		Object.values(spec.fields).every(sub => sub.type === 'string' || sub.type === 'integer')
	) {
		return Object.entries(spec.fields).map(([name, sub]): ActorWireField => {
			const base = {
				key: `${key}${name[0]!.toUpperCase()}${name.slice(1)}`,
				optional: optional || sub.optional === true,
				member: { group: key, name },
			};
			return sub.type === 'integer'
				? { ...base, kind: 'int', min: sub.min, max: sub.max ?? Number.MAX_SAFE_INTEGER }
				: {
						...base,
						kind: 'text',
						max: (sub as { max: number | null }).max ?? ACTOR_INPUT_MAX_BYTES,
						nullable: false,
					};
		});
	}
	// Never an open field by default: a new shape needs its own closed form.
	throw new Error(`${operation}.${key}: a ${spec.type} field has no closed form in a message`);
}

/** The keys a payload of `operation` may hold, and what each may be. */
export function actorWireFields(operation: OperationName): ActorWireField[] {
	return Object.entries(OPERATION_CATALOGUE[operation].input)
		.filter(([key]) => !ACTOR_UNCARRIED_FIELDS.includes(key))
		.flatMap(([key, spec]) => fieldsOf(operation, key, spec));
}

/** A catalogue input as a payload holds it. */
export function toActorWire(operation: OperationName, input: Record<string, unknown>): Record<string, unknown> {
	const wire = { ...input };
	for (const field of actorWireFields(operation)) {
		if (field.member !== undefined) {
			const group = input[field.member.group] as Record<string, unknown> | undefined;
			delete wire[field.member.group];
			if (group?.[field.member.name] !== undefined) wire[field.key] = group[field.member.name];
		} else if (field.kind === 'flag') {
			if (input[field.key] !== undefined) wire[field.key] = String(input[field.key]);
		} else if (field.kind === 'jsonText') {
			const group = input[field.group] as Record<string, unknown>;
			delete wire[field.group];
			if (group[field.key] !== undefined) wire[field.key] = JSON.stringify(group[field.key]);
		} else if (field.kind === 'text' && field.nullable && input[field.key] === null) {
			wire[field.key] = '';
		} else if (field.kind === 'idList') {
			wire[field.key] = (input[field.key] as string[]).map(id => ({ id }));
		}
	}
	return wire;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The catalogue input of a payload, or what makes the payload one that the declared fields would not take. Keys it does not know
 * stay, for the catalogue check to refuse. No problem quotes the payload.
 */
export function decodeActorPayload(operation: OperationName, wire: unknown): { input: unknown } | { problem: string } {
	if (!isObject(wire)) return { input: wire };
	const input: Record<string, unknown> = { ...wire };
	const fail = (key: string, why: string): { problem: string } => ({ problem: `${operation}.${key}: ${why}` });
	const groups = new Map<string, Record<string, unknown>>();
	for (const field of actorWireFields(operation)) {
		const { key, member } = field;
		if (member !== undefined && !groups.has(member.group) && Object.hasOwn(wire, member.group)) {
			return fail(member.group, 'is not a field of a message');
		}
		if (field.kind === 'jsonText' && !groups.has(field.group)) {
			if (Object.hasOwn(wire, field.group)) return fail(field.group, 'is not a field of a message');
			groups.set(field.group, {});
		}
		if (!Object.hasOwn(wire, key)) continue;
		const value = wire[key];
		if (value === null) return fail(key, 'null is not carried by a message');
		// The raw length: a pattern counts the spaces the storage trims.
		if (
			(field.kind === 'text' || field.kind === 'jsonText') &&
			typeof value === 'string' &&
			value.length > field.max
		)
			return fail(key, `has ${value.length} characters, the maximum is ${field.max}`);
		if (member !== undefined) {
			delete input[key];
			// The catalogue check judges the value: type, bounds, required members.
			groups.set(member.group, { ...groups.get(member.group), [member.name]: value });
		} else if (field.kind === 'flag') {
			if (value !== 'true' && value !== 'false') return fail(key, 'must be "true" or "false"');
			input[key] = value === 'true';
		} else if (field.kind === 'text' && field.nullable && value === '') {
			input[key] = null;
		} else if (field.kind === 'idList') {
			const items = Array.isArray(value) ? value : undefined;
			if (items?.every(item => isObject(item) && Object.keys(item).join() === 'id') !== true)
				return fail(key, 'must be a list of {"id": ...}');
			input[key] = items.map(item => (item as { id: unknown }).id);
		} else if (field.kind === 'jsonText') {
			delete input[key];
			if (typeof value !== 'string') return fail(key, 'must be a text of JSON');
			let parsed: unknown;
			try {
				parsed = JSON.parse(value);
			} catch {
				return fail(key, 'is not a text of JSON');
			}
			groups.get(field.group)![key] = parsed;
		}
	}
	for (const [group, value] of groups) input[group] = value;
	return { input };
}
