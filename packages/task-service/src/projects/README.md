# projects

Projects of the shared registry: resolution, config, cross-project reads.

- `resolveProject.ts`: `-p`, `TASK_PROJECT` or cwd to a project
- `knownProjects.ts`: projects listed across views, by importance
- `storage.ts`: data and config places of a project
- `storageKey.ts`: deprecated `strategy:` key
- `removedConfigKey.ts`: keys no longer read
- `projectConfig.ts`: config layers
- `boardConfig.ts`: `board` key
- `configDir.ts`: global config and log folders
- `listStatuses.ts`: valid statuses
- `projectsHealth.ts`: whether each project is usable
- `projectsOverview.ts`: reads over every project
