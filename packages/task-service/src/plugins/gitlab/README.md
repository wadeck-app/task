# gitlab

The `gitlab` storage.

- `gitlabPlugin.ts`: plugin declaration
- `gitlabOptions.ts`: parses `storage.options`
- `gitlabToken.ts`: token source
- `gitlabCheck.ts`: `task storage check`
- `credentialRequirements.ts`: token permission per capability
- `gitlabTraits.ts`: what is kept and the limits, for migration
- `api/`: HTTP client and API shapes
- `mapping/`: issue to task and back
- `backend/`: the `TaskBackend` implementation
- `fake/`: mock server and conformance harness, tests only
- `fixtures/`: recorded live exchanges
