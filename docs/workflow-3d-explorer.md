# How the 3D Workflow Explorer was built

1. **Declarative spec** — `fixtures/workflow-3d-explorer/workflow-3d-explorer.fy-app.json`:
   a `Shipment` entity and an eight-state `shipment_lifecycle` with a branch
   (customs hold), a rework loop (`release`, `retry`), a `checkpoint` self-loop
   and two terminal states (`Delivered`, `Returned`).
2. **The extension** — `extensions/workflow-3d/` declares one
   `custom:workflow_3d` block. The code is split by responsibility:
   - `src/graph.ts` — pure logic, unit tested: schema parsing (states collected
     like the backend's `known_states()`), BFS-layered layout, forward / rework /
     self-loop classification, orb slotting.
   - `src/scene.ts` — an imperative three.js class (stations, conduits, orbs,
     raycast picking, render loop). No three.js object ever enters React state.
   - `src/Workflow3D.tsx` — data and UI: loads the schema and jobs through
     `useFastYoke()`, subscribes to the provider's multiplexed `realtime`
     client, reconciles with `jobs.list()` every 15 s, and drives the inspector.
   `build.mjs` (esbuild) bundles three.js in and keeps `react`, `react-dom` and
   `@fastyoke/sdk` external.
3. **Install** — `scripts/provision.mjs` uploads the manifest + bundle via
   multipart `POST /api/v1/tenant/extensions`.
4. **Render** — `apps/workflow-3d-explorer` wraps `ExtensionProvider` and renders
   the block from `componentsByBlockType.get('custom:workflow_3d')`.

## Contract notes

- **Realtime auth.** `/api/v1/ws` derives the tenant from a verified JWT passed
  as `?token=` (or the same-origin session cookie). The published SDK 0.3.0
  `RealtimeClient` only appends `tenant_id`, so the app passes a
  `socketFactory` that adds the token. Inside the FastYoke shell the session
  cookie covers it and the block needs nothing.
- **Echo suppression.** The inspector animates its own transition before the
  request returns. It records `job|event|to` before the call, and the realtime
  handler swallows that one echo so the orb doesn't ride the conduit twice.
- **What the stream cannot show.** The backend broadcasts only *committed*
  transitions, so a refusal is visible only to the viewer whose request was
  refused. The explorer keeps refusals apart from `event_log`, which they never
  reach.
- **What this is not.** The brainstorm this started from assumed an
  `fsm.snapshot` / `fsm.transition` socket protocol, an `admin_page` mount, and
  idempotency keys on log rows. None of those exist: the snapshot is a REST
  `jobs.list()`, the stream is the SDK's `{"kind":"transition"}` envelope, the
  mount is a `custom:*` block, and the log shows the real `event_log` columns.
