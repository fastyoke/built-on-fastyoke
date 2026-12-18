# built-on-fastyoke

An open-source gallery of complex apps built on the FastYoke SDK. Everything runs
locally against a real FastYoke backend — **no cloud account**.

## See it in action
https://github.com/user-attachments/assets/b465729d-2f0e-46ad-b5d9-46507dd2d8d1

## Build your own with Claude

This repo doubles as a **Claude Code plugin marketplace**. Add it, install the
plugin, and Claude scaffolds a new FastYoke app, runs it on the local runtime, and
verifies a first workflow transition for you:

```
/plugin marketplace add fastyoke/built-on-fastyoke
/plugin install fastyoke
/fy-new-app
```

The plugin source lives in [`claude-plugin/`](claude-plugin/).

## Quick start
```bash
docker build -t fastyoke/backend:local .   # once, from the FastYoke backend repo (or pull the published image)
pnpm install
pnpm backend:up        # boots the backend (sandbox mode) on :8080
pnpm provision         # signs up a demo tenant + installs schemas/seed, writes .env.local
pnpm dev               # boots the app dev servers
```

## Apps
| App                                                                 | Port    | Hero primitive                                                                | Status   |
|---------------------------------------------------------------------|---------|-------------------------------------------------------------------------------|----------|
| [Agent Guardrail Sandbox](apps/agent-guardrail-sandbox)             | — (CLI) | FSM as an AI-agent guardrail · guards · idempotent retries                    | built    |
| [Methodology Guardrail Sandbox](apps/methodology-guardrail-sandbox) | — (CLI) | FSM as an AI-agent guardrail protecting capital · guards · idempotent retries | built    |
| [Support Desk](apps/support-desk)                                   | 5201    | FSM guards · forms · realtime                                                 | skeleton |
| [Issue Board](apps/issue-board)                                     | 5202    | authored custom:* extension block                                             | built    |
| [Last-Mile Dispatch](apps/last-mile-dispatch)                       | 5203    | FSM depth (self-loops, admin cancel)                                          | built    |
| [Field Service](apps/field-service)                                 | 5204    | e-signature · gated transition (Part 11)                                      | built    |
| [3D Workflow Explorer](apps/workflow-3d-explorer)                   | 5205    | three.js extension · live realtime stream · event_log inspector               | built    |

## How each app is built

Each app ships a **recipe**: `fixtures/<app>/*.fy-app.json` (declarative spec),
`*.schemas.json` (executable workflow), `*.seed.json` (demo data), plus a
walkthrough and an app README.

| App | Hero primitive | How it was built | README |
|-----|----------------|------------------|--------|
| Agent Guardrail Sandbox | **AI agent proposes, FSM decides** — illegal jumps refused, guard-gated payout, `client_key` replay | [docs/agent-guardrail-sandbox.md](docs/agent-guardrail-sandbox.md) | [readme](apps/agent-guardrail-sandbox/README.md) |
| Support Desk | ticket FSM + timeline (forms/realtime pending) | [docs/support-desk.md](docs/support-desk.md) | [readme](apps/support-desk/README.md) |
| Issue Board | authored `custom:kanban_board` **extension** loaded via `ExtensionRegistry`; drag = optimistic transition | [docs/issue-board.md](docs/issue-board.md) | [readme](apps/issue-board/README.md) |
| Last-Mile Dispatch | **FSM depth** — `from == to` self-loops + admin cancel override + SVG map | [docs/last-mile-dispatch.md](docs/last-mile-dispatch.md) | [readme](apps/last-mile-dispatch/README.md) |
| Field Service | **21 CFR Part 11 e-signature** gated transition (sign-off) | [docs/field-service.md](docs/field-service.md) | [readme](apps/field-service/README.md) |
| 3D Workflow Explorer | **any FSM in 3D** — a `custom:workflow_3d` extension (three.js bundled in) that rides live `transition` events along the graph and inspects `event_log` | [docs/workflow-3d-explorer.md](docs/workflow-3d-explorer.md) · [walkthrough](docs/workflow-3d-walkthrough.md) | [readme](apps/workflow-3d-explorer/README.md) |

## Design notes

- **Runtime** — the apps run against the real FastYoke backend booted locally in
  sandbox mode (`docker compose up`), not a cloud tenant. `provision` self-serve-
  signs-up a demo tenant, installs each app's schema + seed (and uploads the Issue
  Board extension), and writes `.env.local` for the dev servers.
- **SDK dependency** — the published `@fastyoke/sdk` (0.3.0) doesn't declare a few
  transitive UI dependencies it imports (`reactflow`, `elkjs`), so each app lists
  them directly.
- **Out of scope (v1)** — line items + payments: the backend supports those only on
  its built-in `order`/`quote`/`pos_transaction` entities (a compile-time registry),
  so they aren't reachable for a bespoke `work_order`. A v2 could add Inventory/WMS
  with a cross-app bridge into Dispatch.
