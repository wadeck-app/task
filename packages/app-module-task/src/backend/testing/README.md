# testing

Test-only helpers of the backend tests.

- `testHelpers.ts`: temp world with registered projects, recording event sink
- `routeHarness.ts`: routes on a fake module context, called as `{status, body}`
- `leaseSeed.ts`: seeds a lease through the service (no route takes one)
