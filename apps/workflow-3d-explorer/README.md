# 3D Workflow Explorer

**Hero primitive:** a FastYoke **extension** that renders *any* FSM schema as a
3D station graph and streams live transitions through it.

![3D Workflow Explorer](../../docs/img/workflow-3d-explorer.png)

<sub>Rendered by the real extension bundle in headless Chromium, against a mocked
API and socket (the job data and the admin-override row are fixtures).</sub>

The explorer is the `custom:workflow_3d` block in
[`extensions/workflow-3d`](../../extensions/workflow-3d). three.js is bundled
into the extension; React and `@fastyoke/sdk` are external, so the uploaded
bundle runs on the host's shared instances. This app only mounts the block
through the SDK's `ExtensionRegistry`, exactly like Issue Board.

What you see:

- **Stations** — one per state, laid out left → right by BFS depth from
  `initial_state`; branches fan out in depth. Teal = initial, violet = terminal.
- **Conduits** — blue arcs are forward edges, amber high arcs are rework edges
  back to an earlier layer, violet loops with a ring are `from == to`
  self-loops. Each is labelled with its `event_type`.
- **Orbs** — one per job. When the backend commits a transition, the
  `{"kind":"transition"}` envelope arrives on `/api/v1/ws` and the orb rides
  the matching conduit. A self-loop spins its ring and flashes the orb, because
  `current_state` alone does not change.
- **Inspector** — click an orb (or use the *Inspect job* picker) to open the
  job's `event_log`, newest first, with `actor` / `reason`. Admin overrides
  (`__admin_cancel__`, merges) are marked. The inspector lists the edges legal
  from the current state; firing one moves the orb **optimistically**, and if
  the backend answers 409 / 422 the orb returns to its state and flashes red.
  Refused transitions are never written to `event_log`, so they show in a
  separate, browser-only list.

## Run

From the repo root:

```bash
pnpm build                      # emits extensions/workflow-3d/dist/bundle.mjs
pnpm backend:up && pnpm provision
pnpm --filter @gallery/workflow-3d-explorer dev    # http://localhost:5205
pnpm traffic:3d                 # in another terminal: live demo traffic
```

`traffic:3d` fires random *legal* transitions on the shipment jobs through the
real transition endpoint and books new shipments when fewer than five are still
moving. Open the explorer in two windows and fire the same edge from both to
watch the second one get refused.

## Reusing the block

Point it at any workflow in your tenant:

```json
{ "type": "custom:workflow_3d",
  "config": { "schema_name": "issue_lifecycle", "entity_kind": "issue", "title_field": "title", "height": "640px" } }
```

`schema_name` is required. Jobs on every version of that schema are shown.
