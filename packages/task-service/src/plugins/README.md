# plugins

Built-in plugins, registered statically. Only `builtinPlugins.ts` imports a plugin folder.

- `builtinPlugins.ts`: registers every built-in
- `kinds.ts`: plugin kinds of task and their instance types
- `githubTokenGuide.ts`: source of the GitHub token guide
- `registryWithout.testkit.ts`: registry minus some storages, for tests
- `local/`: storage on local files
- `github/`: storage on GitHub issues
- `gitlab/`: storage on GitLab issues
- `forge-common/`: code shared by github and gitlab
- `migrating/`: storage moving from one storage to another
- `remote/`: storage that calls a peer project
- `local-transport/`: transport to a peer on this machine
- `allowlist-distribute/`: storage whose writes go to every machine
- `ordering/`: order of `task next`
