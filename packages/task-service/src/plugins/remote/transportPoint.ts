// The point `remote` declares. Its contract is transport.ts. Declared whether or not the `remote` storage is registered: it is
// asked for only when `remote` opens, so a host without any transport stays valid.
import type { ExtensionPointDeclaration } from '../../plugin-host/index.js';

export const TRANSPORT_POINT: ExtensionPointDeclaration<'transport'> = {
	id: 'transport',
	need: 'required',
	declaredBy: 'remote',
};
