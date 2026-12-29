// Everything the actor says (logs, answer reasons) goes through here: secrets hidden, one line, bounded.

const SECRET_NAME = /TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|_KEY$/i;
const SECRET_SHAPE = /\b(?:gh[opsu]_|github_pat_|glpat-|xox[a-z]-)[\w-]+|\bBearer\s+\S+/g;
/** Shorter values would blank ordinary words. */
const MIN_SECRET = 6;

export class Redactor {
	private readonly secrets = new Set<string>();

	constructor(private readonly env: NodeJS.ProcessEnv) {
		for (const name of Object.keys(env)) if (SECRET_NAME.test(name)) this.add(name);
	}

	/** Hides the value of the variable `name` from now on. */
	add(name: string): void {
		const value = this.env[name];
		if (value !== undefined && value.length >= MIN_SECRET) this.secrets.add(value);
	}

	clean(text: string, max: number): string {
		let clean = text.replace(SECRET_SHAPE, '***');
		for (const secret of this.secrets) clean = clean.split(secret).join('***');
		clean = clean.replace(/\p{Cc}+/gu, ' ');
		return clean.length > max ? `${clean.slice(0, max - 3)}...` : clean;
	}
}
