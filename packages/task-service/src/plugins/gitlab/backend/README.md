# gitlab/backend

The port over REST and GraphQL, and the behaviour tests of the storage.

- `GitLabBackend.ts`: reads and the port
- `gitlabWrites.ts`: write path
- `gitlabWriteHost.ts`: what the writer needs from the backend
- `gitlabWorkItems.ts`: hierarchy and native type
- `gitlabAttachments.ts`: comment images
- `gitlabBackend.testkit.ts`: backend over the mock
