# Walkthrough: installing the 3D Workflow Explorer on a fresh tenant

This is a real run, start to finish, against a FastYoke backend booted locally
from a clean database. Every screenshot below was taken by a Playwright script
driving headless Chromium; nothing in them is mocked. (WebGL ran on SwiftShader,
which is why the 3D scene looks a little soft.)

Tenant: a new self-service signup, `demo@built-on-fastyoke.invalid`.

## 1. Sign up and onboard

Sign up from `/signup` with an email, password, workspace name and country.
Signup lands on the industry picker; we picked **Something else**.

![Signup form](img/walkthrough/01-signup.png)
![Onboarded, empty workspace](img/walkthrough/03-onboarded.png)

## 2. Install the extension from Settings

Build the bundle first:

```bash
pnpm --filter @gallery/workflow-3d build
```

Then open **Settings → Developer → Extensions**. A fresh tenant has none.

![No extensions installed](img/walkthrough/04-extensions-empty.png)

**Install** asks for `manifest.json` and the bundle (`dist/bundle.mjs`). Before
it lets you install, it shows the scopes the manifest asks for (`data:read`,
`workflow:read`, `workflow:execute`) and what the bundle registers: one block
(`custom:workflow_3d`) and one page (`/workflow-3d`). You have to tick the trust
box to continue.

![Scope review](img/walkthrough/05-install-scope-review.png)
![Installed and active](img/walkthrough/06-installed-active.png)

Scope enforcement is live: the extension gets its own token, and any call
outside those three scopes returns 403.

## 3. Provision the demo workflow

`provision.mjs` loads the `shipment_lifecycle` schema and ten seeded shipments
(and the other gallery apps). It sees the extension is already installed and
skips it:

```bash
FASTYOKE_API_URL=http://127.0.0.1:8787 FASTYOKE_TOKEN=<admin token> pnpm provision
```

## 4. Put the page in an app

A custom page only renders inside an app. The page points at the extension's
`/workflow-3d` page; the app gives it a nav entry:

```bash
curl -X POST $FASTYOKE_API_URL/api/v1/tenant/pages \
  -H "Authorization: Bearer $FASTYOKE_TOKEN" -H 'content-type: application/json' \
  -d '{"tenant_id":"<tenant>","name":"3D Workflows","slug":"workflows-3d",
       "page_type":"custom","ext_id":"example.workflow-3d","ext_page_path":"/workflow-3d"}'

curl -X POST $FASTYOKE_API_URL/api/v1/tenant/apps \
  -H "Authorization: Bearer $FASTYOKE_TOKEN" -H 'content-type: application/json' \
  -d '{"tenant_id":"<tenant>","name":"Logistics","slug":"logistics",
       "navigation_json":[{"label":"3D Workflows","page_slug":"workflows-3d"}]}'
```

Open `/workspace/app/logistics/workflows-3d`:

![The page inside FastYoke](img/walkthrough/09-page-in-fastyoke.png)

## 5. Inspect a job and fire a transition

Click an orb (a raycast pick) or choose a job from **Inspect job**. The panel
shows the job's real `event_log` and one button per legal transition from its
current state.

![Orb clicked, inspector open](img/walkthrough/10-orb-clicked-inspector.png)

Clicking `release → In_Transit` moves the orb along the conduit straight away,
before the backend replies:

![Optimistic ride](img/walkthrough/11-optimistic-ride.png)

When the backend commits, the new row comes back from `event_log`, with the
actor:

![Committed and logged](img/walkthrough/12-committed-event-log.png)

## 6. Two people, one job

Two tabs open on the same job in `Dispatched`. Tab 1 fires `depart`; tab 2,
still showing `Dispatched`, fires `depart` a moment later. The backend refuses
the second one with a 409. Tab 2 flashes the orb red, re-reads the job, and
shows it where it really is (`In_Transit`, moved there by tab 1). The refusal
stays in this browser only, because refused transitions never reach
`event_log`.

![Refusal in the second tab](img/walkthrough/14b-after-race-tab2.png)

## 7. Live traffic

`pnpm traffic:3d` fires random legal transitions and books new shipments when
fewer than five are open. Every open view picks them up over the WebSocket; the
HUD counts live events.

```bash
FASTYOKE_API_URL=http://127.0.0.1:8787 FASTYOKE_TOKEN=<admin token> pnpm traffic:3d
```

![After live traffic](img/walkthrough/16-live-traffic-2.png)

## 8. Any workflow in the tenant

The **Workflow** picker lists every active schema that has transitions, so the
same page renders the gallery's other workflows too (here `issue_lifecycle`):

![Another workflow](img/walkthrough/18-other-workflow.png)

## 9. Outside FastYoke: the gallery app

`apps/workflow-3d-explorer` (port 5205) loads the same installed bundle into a
standalone Vite app and stays in sync with the same live stream:

![Gallery app](img/walkthrough/20-gallery-app-live.png)

The import-map fix described below also brought Issue Board's Kanban
extension back:

![Issue Board Kanban](img/walkthrough/21-issue-board-kanban.png)

## What the walkthrough found and fixed

- **Refusal after a race showed the wrong state.** The 409 handler moved the
  orb back to the state it was in when the user clicked, not where the job
  really was. It now re-reads the job after a refusal.
- **Gallery apps could not load any extension.** The bundles import `react` and
  `@fastyoke/sdk` as bare specifiers, which only the FastYoke shell's import
  map resolves. Issue Board's Kanban was broken the same way.
  `packages/extension-host` now gives a Vite app the same import map
  (`fyExtensionHost()` plus `exposeSharedModules()`).
- **Extension calls from a gallery app went to the Vite origin.** SDK 0.3.0's
  `ExtensionScopedProvider` drops `baseUrl` and `socketFactory`, so the scoped
  client calls relative `/api/...`. The extension-host plugin adds a Vite proxy
  for `/api` (with WebSocket support) until a fixed SDK is published.
- **Camera framing.** The fixed camera clipped the graph in the narrower shell
  panel. It now fits the graph to the panel's aspect ratio.
- **Re-running `pnpm provision`** failed with 409 on an extension that was
  already installed; it now skips it. `pnpm traffic:3d` ignored
  `FASTYOKE_API_URL` from `.env`; fixed.
