# views

View models built from service results: what `../../dsl-views/` binds to. Also holds the tests of the YAML pages.

- `taskViews.ts`: task list, detail (contract in the header), children, trees, types
- `rowViews.ts`: task, tree and link rows with their links
- `allProjectsViews.ts`: all-projects lists, widget rows, skipped projects
- `taskFieldViews.ts`: priority, assignee, lease
- `taskPresentation.ts`: tones, activity feed, ancestor chips, link groups
- `display.ts`: short titles and times
- `projectVersion.ts`: version of a whole project for `GET /events`
- `hrefs.ts`: page addresses and scope queries
- `dslNodes.ts`: DSL nodes built by routes (a view cannot loop)
