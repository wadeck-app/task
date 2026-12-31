# backend

The `TaskBackend` port every storage implements, and `LocalFileBackend`. Port files import no Node module. Tests sit next to their source.

- `index.ts`: barrel of the port
- `TaskBackend.ts`: the port types
- `capabilities.ts`: what a backend can do
- `traits.ts`: how faithfully it keeps data (used by migrate)
- `backendErrors.ts`: unsupported, stale revision, partial write, transport errors
- `compound.ts`: user actions that need several writes
- `LocalFileBackend.ts`: the local backend over `TaskStore`
- `localReplay.testkit.ts`: replay fixture of the local backend (test only)
