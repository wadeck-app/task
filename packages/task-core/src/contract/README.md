# contract

Contract suites run unchanged by every backend; imported as `@wadeck-app/task-core/contract`. Test-only (imports vitest). Tests sit next to their source.

- `index.ts`: barrel of the suites
- `backendContract.ts`: read and write cases
- `readOnlyContract.ts`: cases of a read-only backend
- `replayContract.ts`: cut-and-replay cases for imposed stamps
- `restrictedBackend.ts`: local backend with fewer capabilities, to test the gated cases
