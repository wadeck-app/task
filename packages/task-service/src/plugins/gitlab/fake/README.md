# gitlab/fake

Test only. Fix the mock, never the fixture.

- `fakeGitLab.testkit.ts`: mock REST server (export `task-service/fakeGitLab`)
- `fakeGitLabGraphql.testkit.ts`: GraphQL half of the mock
- `fakeGitLabLedger.testkit.ts`: how well each mocked behaviour is known
- `gitlabConformance.testkit.ts`: replays recorded exchanges
- `gitlabMockServer.testkit.ts`: logic of `scripts/gitlab-mock-server.mjs`
- `gitlabUploadStub.testkit.ts`: recorded upload answer
