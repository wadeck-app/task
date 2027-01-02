# http

Request and answer plumbing of the routes.

- `request.ts`: request and answer types, query and body parsing
- `errors.ts`: typed errors to HTTP status, inline and form errors
- `viewAnswer.ts`: answer type of a view source
- `changeStream.ts`: Server-Sent Events streams of the live pages
- `requestScope.ts`: releases the contexts a request opened, collects read notices
- `undelivered.ts`: event delivery and the undelivered answer fields
- `serverErrorLog.ts`: records 5xx failures in stderr and the task log
- `deleteRequest.ts`: reads delete requests, shapes preview and outcome
- `pathKey.ts`: base64url key of a free text in a URL path
- `labelKey.ts`: key of a label
- `metaKey.ts`: key of a metadata key
