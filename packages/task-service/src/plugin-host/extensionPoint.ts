// An extension point: a slot with a contract, declared by the host's core or by a plugin, which asks for an extension. The
// contract is a type (the host's `TByKind[id]`, published by the declarer); the declaration carries what resolution needs.

export interface ExtensionPointDeclaration<TId extends string = string> {
	readonly id: TId;
	/** `required`: opening the point needs an extension; `optional`: an unconfigured point without default stays empty. */
	readonly need: 'required' | 'optional';
	/** The id taken when the config names none; absent: the config has to name one. */
	readonly default?: string;
	/** `core`, or the name of the plugin that owns the contract. */
	readonly declaredBy: string;
}
