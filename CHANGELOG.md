# Changelog

All notable changes to this gallery are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- **3D Workflow Explorer** (`apps/workflow-3d-explorer`, port 5205): a FastYoke
  extension that draws any workflow in 3D with three.js. Each job is an orb
  that moves live along the transitions as the backend commits them. Clicking
  an orb opens the job's `event_log` and lets you fire a legal transition; a
  refused transition flashes red and shows where the job really is. It ships as
  a block (`custom:workflow_3d`) and as a page with a workflow picker, so it can
  be mounted inside a FastYoke app.
- **Shipment demo workflow and live traffic**: an eight-state
  `shipment_lifecycle` fixture with ten seeded shipments, and `pnpm traffic:3d`
  to keep jobs moving for demos.
- **Fresh-tenant walkthrough** (`docs/workflow-3d-walkthrough.md`): signup,
  installing the extension from Settings, mounting it in an app and using it,
  with screenshots from a real run.
- **`@gallery/extension-host`**: lets a gallery Vite app load FastYoke extension
  bundles the way the FastYoke shell does, with shared React and SDK modules
  and an `/api` dev proxy.

### Fixed

- **Gallery apps can load extensions again.** Bundles import `react` and
  `@fastyoke/sdk` by bare name, which only the FastYoke shell resolved, so the
  gallery apps failed to load any extension. Issue Board's Kanban board was
  broken by this.
- **Extension requests from gallery apps reach the backend.** FastYoke SDK
  0.3.0 drops the API address for an extension's own client, so its requests
  went to the Vite dev server. The `/api` proxy covers this until a fixed SDK
  is published.
- **Live updates in gallery apps.** App sockets now send the login token, so
  Issue Board no longer gets refused WebSocket connections.
- **Re-running `pnpm provision`** no longer fails on an extension that is
  already installed.
