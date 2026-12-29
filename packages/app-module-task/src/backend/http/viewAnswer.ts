// The type of a view source. One route answers several shapes (a scope, `?blank=true`, an inline error): a view binds fields of
// any of them, so every field of every shape is there, optional.
import type { InlineErrorBody } from './errors.js';
import type { BlankBody } from './request.js';

type KeysOf<Union> = Union extends unknown ? keyof Union : never;
type ValueOf<Union, Key> = Union extends unknown ? (Key extends keyof Union ? Union[Key] : never) : never;
export type Merged<Union> = Pick<Union, keyof Union> & {
	[Key in Exclude<KeysOf<Union>, keyof Union>]?: ValueOf<Union, Key>;
};

/** `readNotices` is added by the route kit to any object answer. */
export type ViewAnswer<Success> = Merged<Success | BlankBody | InlineErrorBody | { readNotices: string[] }>;
