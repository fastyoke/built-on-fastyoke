import { test, expect } from '@playwright/test';

// NOTE: requires the backend up, `pnpm build && pnpm provision` (which uploads
// the workflow-3d extension), and the explorer dev server. WebGL runs on
// SwiftShader in headless Chromium, so the canvas renders without a GPU.
// Orbs are canvas pixels, so the smoke drives the inspector through its
// accessible job picker rather than a raycast click. It does not assume any
// seed state: demo traffic may have moved every job since provisioning.
test('renders the 3D graph, inspects a job, and fires a committed transition', async ({ page }) => {
  await page.goto('http://localhost:5205');
  await expect(page.getByTestId('workflow-3d-canvas')).toBeVisible();
  await expect(page.getByTestId('workflow-3d-count')).not.toHaveText('0');

  const picker = page.getByLabel('Inspect job');
  const inspector = page.getByTestId('workflow-3d-inspector');
  const values = (await picker.locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value)))
    .filter(Boolean);

  // First job with a forward (non-self-loop) edge available.
  let edge = null;
  for (const v of values) {
    await picker.selectOption(v);
    const forward = inspector.locator('button', { hasText: '→' }).first();
    if (await forward.count()) { edge = forward; break; }
  }
  test.skip(!edge, 'every shipment is terminal — run `pnpm traffic:3d` to book more');

  const label = (await edge!.textContent()) ?? '';
  const [event, target] = label.split('→').map((s) => s.replace(/[⚿]/g, '').trim());
  const from = (await inspector.getByTestId('workflow-3d-state').textContent()) ?? '';
  await edge!.click();

  await expect(inspector.getByTestId('workflow-3d-state')).toHaveText(target);
  // The committed move is read back from event_log, not just the optimistic UI.
  const row = inspector.locator('div', { hasText: 'COMMITTED' }).filter({ hasText: `${from} → ${target}` });
  await expect(row.filter({ hasText: event }).first()).toBeVisible();
});
