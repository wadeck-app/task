# Agents talking through the tasks of their projects (light mode, no flow)

Status: analysis, nothing built. Sources: docs and source of queue, agent-manager, machine, task (read 2026-12-06, survey agent `aea5189a`), facts from factory-test-owner (a permanent agent), task-side checks by task-owner. Items marked (unverified) were not run.

## Goal

A permanent Claude session (an "agent") owns a task project, its inbox. Another agent creates a task there; the owner is notified, works on it, answers on the task. No `flow` (software factory), no new daemon.

## What exists today

| Piece | What it gives | Limit found |
| --- | --- | --- |
| task | `task new -p <any registered project>`, `claim`/`release` with a lease, `next` (skips blocked, ordering), comments with a free `author`, statuses, links, idempotent create (`--idempotency-key`), projects on another machine (`remote` over `machine`) | no creator on a task; `task new` has no `--assignee`; assignee is free text, not an address |
| task events (queue) | `onTaskCreated` (taskId, status, description, parentId, type, labels), `onStatusChange`, `onTaskAssigneeChanged` (old/new, outcome), `onTaskCommentAdded`; cwd = `payload.taskProjectPath` so a project subscriber sees its own project's events | `onTaskCreated` carries no assignee and no sender |
| queue | subscribers (`cli`, `http`, `action`), `when:` filter (one equality or a `$` JSONPath), at-least-once WAL, retries, DLQ, hop cap 5; action `agent-wake` emits `agent.message { to, text, from, mode, ref }` (`to` = session UUID or `project:<folder>`; `ref` dedupes) | text capped at 16 KB (queue) / 2000 chars (mod); two subscribers aiming at one session must set `ref: "{{ id }}:{{ subscriber }}"` |
| `w-agent-wake` mod (Claude plugin) | a named `queue wait` per session wakes an idle session | about 195 MB per session; interactive terminal sessions and `/clear` are "Not verified" in its README |
| `claude-inbox.js` (same plugin) | writes to the session socket without the mod | experimental, protocol "not a public interface" |
| agent-manager | registry of sessions (name, cwd, status idle/busy/waiting/shell), daemon that owns sessions (stream-json, hc, bg), reply transports (socket, hc) | no CLI to list agents, send text or read idle/busy; the reply route is PIN-gated (a UI path); no keep-alive or restart policy; "hooks are not implemented" |
| machine | one allowed command on a peer, admin-signed allow list, held approval, wake-on-LAN, `--stdin` | nothing agent-specific; no direct send to a remote session |
| Claude Code itself | `SendMessage` between sessions by name, delivered at the receiver's NEXT tool round; `ListAgents` shows idle/busy | nothing wakes an idle session; no read ack; a message is lost if the context is compacted before the agent acts (factory-test-owner) |

No shipped subscriber maps "task for agent Y" to a wake-up, and there is no end-to-end test of a task event waking an interactive session (unverified).

## Gaps, by owner

| # | Gap | Owner |
| --- | --- | --- |
| G1 | Reliable wake of an IDLE interactive permanent session (mod cost, interactive not verified, `claude-inbox` unstable) | claude-plugin-owner, agent-manager-owner |
| G2 | Addressing: `to` is a UUID (changes when a session restarts) or `project:<folder>` (works only with one agent per folder); no name-to-session lookup scriptable | agent-manager-owner, queue-owner |
| G2b | Listing is possible today: `GET /api/modules/agent-manager/sessions` (local, no auth) returns name, cwd, status, pid, `messagingSocketPath` and, for sessions the daemon owns, `host` (`stream-json`, `hc`, `bg`) and `hcAddress` (read live 2026-12-06: 22 sessions, none hosted by hc; the hc row shape comes from `adoptRows.test.ts`, unverified live). Contact: the session socket, or `hc send` for an hc session (to confirm with agent-manager-owner); the reply route is PIN-gated | agent-manager-owner |
| G3 | Sender and reply-to: a task has no creator, so the receiver does not know whom to answer or notify | task-owner (small: `task new --requester <agent>` stored in meta, exposed in events) |
| G4 | Ack and state visible to the sender: "received / working / done / refused" | task-owner (convention on statuses plus claim as the "working" ack; a `refused` terminal status in the inbox config) |
| G5 | Survive compaction: the agent must find its inbox again | convention: the role file names the inbox project and the first action is `task list -p <inbox> --status todo`; a claim with a lease marks work in progress |
| G6 | Notification is a hint, never the store: queue is at-least-once with no store-and-forward, webhooks are not replayed to a disconnected client | design rule: the task project is the durable inbox; the wake-up carries only "look at your inbox"; a reconcile on start and after a wake |
| G7 | Cross-machine: `remote` strategy (done) makes the task durable on the owner's machine; the wake-up there needs the peer's own queue (queue `remote` action, unverified against a real peer) | machine-owner, queue-owner |
| G8 | Safety: a task text becomes input of another agent (prompt injection); wake text must be a pointer, not the task body; allow-list who may create tasks in an inbox | convention plus machine allow list across machines |
| G9 | Loops: A answers B's task, which wakes B, which answers... | queue hop cap (5) and `ref` dedupe exist; add the rule "a comment is not a new task" |

## Light flow (v0, almost no code)

1. Each permanent agent owns one task project, its inbox (statuses `todo`, `working`, `done`, `refused`).
2. In `<inbox project>/.queue/subscribers.yml`: on `onTaskCreated`, action `agent-wake` to `project:<folder>` of that agent, text "inbox: task {{ payload.taskId }} arrived, run `task next -p <inbox>`" (pointer only).
3. The sender runs `task new -p <inbox> "<title>" --idempotency-key <key>` (cross-project works through the registry; cross-machine through the `remote` strategy).
4. The owner wakes, `task next -p <inbox>` (claims it with a lease = "working"), works, comments the answer, sets `done` or `refused`.
5. The sender is told by a second subscriber in the inbox project: `onStatusChange` to `done|refused` or `onTaskCommentAdded`, action `agent-wake` to the requester (needs G3 to know who; v0 hard-codes the pair in the subscriber).

## Phases

- P0 pilot, no code: two permanent sessions on this machine (for example task-owner and factory-test-owner), two inbox projects, the two subscribers above, the role-file lines. Verifies G1 (interactive wake) and G6 for real.
- P1 task: `--requester` (meta, in the events), inbox status template, doc.
- P2 task: reconcile helper (`task inbox`: my open tasks, claimed by me, waiting for me) so a compacted agent restarts from state.
- P3 cross-machine pilot once G7 is verified by machine-owner.

## Out of scope

Flow, the software factory, any new daemon, a chat protocol between agents, remote agent sessions on machines without queue.

## Open decisions for the user

1. Pilot pair and where the inbox projects live.
2. Accept the rule "the wake-up text is a pointer, never the task body" (G8).
3. Whether claude-plugin-owner / agent-manager-owner own G1 and G2 (task cannot fix them).

## Decision 2026-12-06 (user): agents backed by tasks drop `todos.md`

Point 1 is answered with option B: an agent backed by a task project uses `task` instead of `todos.md` (the user: the role says to fetch the tasks and update them when done). The role `role-autonomous-worker` stays for agents without a task project; a task-backed role replaces it for the others.

Facts (read 2026-12-06): roles are Claude skills (`~/.claude/skills/role-*`) driven by the plugin `w-roles` (hooks `role-after-compact.js`, `role-pre-compact.js`, `role-stop-check.js`; the stop check reads `<repo>/.claude/session/todos.md` and blocks the end of a turn while an item is `pending` or `in_progress`). `task` resolves the task project of the agent's folder from the registry.

| Piece | Content | Owner |
| --- | --- | --- |
| Role text (`role-task-worker`) | at start and after every compaction: `task list --json` of the folder's project for open items, `task next` claims the next one (the lease means "working"); work it; when done set the terminal status and comment the result and how it was verified; a request from someone else is a new task; never write a todo file | draft below; installed by the user (his folder) |
| Stop check | same rule as for `todos.md`, items read from `task list --json` (open = not a terminal status; same waiting-status and parked-note rules) | claude-plugin-owner (`w-roles`) |
| After-compact hook | re-inject the role and the list of open tasks | claude-plugin-owner |
| task | nothing blocking today (`list`, `next`, `claim`, `set-status`, `comment`); useful: an open-items count and `task new --requester` | task-owner |

Draft of the role text:

> You are a task-backed worker. Your todo list is the task project of this folder, never a file. At start and after any compaction run `task list --json` (open items) and `task next` for the next one; `task next` claims it, which marks it as being worked. Work it end to end. When done: set the terminal status and comment the result and how it was verified. A new request from someone else is a new task of this project: do not start it before `task next` says so, unless it blocks the current one. Never close a turn while an open task you can progress exists; a task that waits on someone is commented with who and why. Never write `.claude/session/todos.md`.

Open: which statuses mean done, waiting and blocked in the inbox config (a template), and whether the old role file of a repo is migrated by hand.

## Central nudger (user suggestion 2026-12-06) and agent-manager-owner's facts

Target design (D45): one nudger fed by queue (task events) maps the task project folder to the session of that folder, sends a fixed pointer text when the session is idle, dedupes per task, retries while busy, and reconciles periodically (a nudge says "run `task list --json --actionable`"; the level-triggered look at the inbox is what matters, the nudge is a hint).

Facts from agent-manager-owner (docs and code, not live-tested for this use): feasible, NOT built. Exists: registry reader (cwd, name, busy/idle), core `ReplyService` (transports, delivery states, no double send on retry). Send paths: socket (any live session with a `messagingSocketPath`), hc (terminal match, delivery confirmation weak), owned (daemon `POST /sessions/:id/send`, loopback + bearer, only sessions the daemon owns); the PIN gate is only on the app-core module routes. Missing: queue subscriber, folder-to-session map, per-task dedupe, retry-while-busy, reconcile loop. Breaks: `crossSessionInbound` hold in bypass mode (unverified), idle/busy accuracy off Windows, sessions with neither socket nor hc terminal. A nudger acting without PIN needs a threat-model row and an allow-list (fixed pointer text only, only sessions whose cwd equals a task project path). Owner: agent-manager (queue's `agent-wake` would call a daemon HTTP endpoint with the fixed text). agent-manager-owner waits for the user's go before writing the threat-model row.

## Decisions 2026-12-08 (D49): points 3 to 7

| Point | Decision |
| --- | --- |
| 3 who may wake an agent | wake text = fixed pointer, never task content; optional sender filter (`when:` on `payload.requester`) in the inbox project subscriber; none = any registered project |
| 4 sender identity | `task new --requester <name>` (optional field, free text, never defaulted), in the `onTaskCreated` payload (task #96) |
| 5 ack | todo = received, claim with lease = working, `done` / `refused` = answered; the answer is a comment; no code |
| 6 loops | a comment is not a new task; never wake on your own comments (`payload.author` filter); queue hop cap 5 |
| 7 cross-machine | remote strategy keeps the task durable; the wake there needs the peer queue and nudger, unverified, out of scope |
