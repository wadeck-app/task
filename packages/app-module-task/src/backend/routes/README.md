# routes

One `register*Routes(kit)` file per domain, assembled by `../routes.ts`. Rules are task-service's; routes parse, call and shape.

- `routeKit.ts`: the one registration path: project opening, errors, event delivery
- `listQuery.ts`: filters and order of `GET /tasks`
- `taskReadRoutes.ts`: list, search, detail, history, hierarchy, links, tree
- `taskWriteRoutes.ts`: create, status, labels, parent, type, meta, text, links
- `commentRoutes.ts`: comments of a task
- `fieldRoutes.ts`: priority and assignee
- `typeAndDeleteRoutes.ts`: task types, previewed and confirmed deletion
- `boardRoutes.ts`: board data, column and card layout
- `projectRoutes.ts`: projects and summary
- `figureRoutes.ts`: live counts of the shell (manifest `count`)
- `crumbRoutes.ts`: breadcrumb names
- `relatedRoutes.ts`: contribution to the project module's project page
- `healthRoutes.ts`: `GET /health`
