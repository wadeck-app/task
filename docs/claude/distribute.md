# Handing a task to a worker (`task assign`, `task results`)

Interim direct path of TASK-39. Task knows no worker, no ordering, no transport detail: flow owns the worker side and its document format (`agent-fleet/docs/flow-request-format.md`, v1).

## Flow

1. `task assign <id> [--to <machine>] --flow <id[@ver]> --worker-project <worker project> (not --project: that is the task project flag) [--param k=v]...` picks the worker (`--to`, else `flow worker select`), submits the claim for it through `machine distribute` (`<@task> claim`; a refused or pending claim sends nothing), then encodes the task as a flow request and sends it through the transport. Request id = task id, so a repeat is the same request. A comment is added to the task; its status is untouched.
2. The worker runs the flow and sends a flow result back, `ref` unchanged.
3. `task results [--json]` (run on the coordinator, per project) submits each result waiting in the inbox as the replicated command `<@task> result -p <p> --schema 1 --task <id> --outcome <completed|failed|cancelled|refused> --worker <name> --stdin` (body `{"comment", "executionId"?}`): every node writes the same comment (author `flow@<worker>`, idempotent: same text from the same author is the same result); the message is acknowledged once the network accepted the command (done or queued). There is no `--close` (closing a task is not replicated).

## Contract

| Item | Rule |
| --- | --- |
| Request / result | Flow's documents, encoded and decoded in `task-service/src/distribute/flowDocuments.ts` from the spec; tests hold copies of its examples. No shared package (coordinator decision 2026-12-25). |
| `ref` | `{kind:"task", id, key, project}`; `project` = registry id on the coordinator, routes a result to its project. |
| `params` | Default `{title, description?}`; `--param` replaces them, values accept `{title} {description} {key} {id}` (flow refuses unknown keys). |
| Size | Document at most 16 KiB; larger is refused before any send, never cut. |
| Ack | Only after the network accepted the `result` command. A crash in between redelivers the message: the second submission is "already applied" on every node, nothing is lost. |
| Left in the inbox | A result of another project (names `task results -p <project>`), without a task ref, malformed (unknown `v`, `kind`, `status`) or for an unknown task. Exit 1 when one failed. |
| Queued send | `machine send` exit 1 with a `waiting` document is not a failure: the network delivers later. A non-JSON answer is a failure. |

## Transport

The domain sees only `TaskWire` (`wire.ts`: `send`, `receive`, `ack`). `TASK_TRANSPORT` selects the adapter (`selectWire.ts`). There is NO default (user rule 2026-12-25: nothing builds on `machine send` while `distribute` is unfinished): unset = `NoTransportError` naming the fix, so no real machine call happens unless someone sets it.

| Value | State |
| --- | --- |
| `machine` | `machine send <peer> flow-request --stdin --key <id> --json`, `machine inbox --topic flow-result --json`, `machine inbox ack <id>`. Payload on stdin only; every word of the command line is validated. |
| `ssh` | Selectable, refuses "not implemented". `distribute` is no transport (replicated state goes through `distributeSubmit.ts`). |
| anything else | `UnknownTransportError` naming the valid values. |

Topics `flow-request` and `flow-result` need message rights on the receiving machine, installed by hand for now.

## Not verified

No run against a real machine pair: tests use a fake `machine`. Real run yoga6 -> mac-m2 waits for machine-owner step 8 and flow's worker loop (FLOW-93).
