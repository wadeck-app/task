# github

The `github` storage.

- `githubPlugin.ts`: plugin declaration
- `githubOptions.ts`: parses `storage.options`
- `githubToken.ts`: token source
- `githubCheck.ts`: `task storage check`
- `credentialRequirements.ts`: token permission per capability
- `githubTraits.ts`: what is kept and the limits, for migration
- `githubCostModel.ts`: cost of a migration into GitHub
- `api/`: HTTP client and cache
- `mapping/`: issue to task and back
- `backend/`: the `TaskBackend` implementation
- `fake/`: fake server and conformance harness, tests only
- `fixtures/`: recorded live exchanges
