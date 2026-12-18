import { test, expect } from '@playwright/test';

// NOTE: requires the backend up, `pnpm build && pnpm provision` (which uploads
// the workflow-3d extension), and the explorer dev server. WebGL runs on
// SwiftShader in headless Chromium, so the canvas renders without a GPU.
// Orbs are canvas pixels, so the smoke drives the inspector through its
// accessible job picker rather than a raycast click.
test('renders the 3D graph, inspects a job, and fires a committed transition', async ({ page }) => {
  await page.goto('http://localhost:5205');
  await expect(page.getByTestId('workflow-3d-canvas')).toBeVisible();
  await expect(page.getByTestId('workflow-3d-count')).not.toHaveText('0');

  // Pick a seeded shipment still in Booked and dispatch it.
  const picker = page.getByLabel('Inspect job');
  const booked = picker.locator('option', { hasText: 'Booked' }).first();
  await picker.selectOption(await booked.getAttribute('value') ?? '');
  const inspector = page.getByTestId('workflow-3d-inspector');
  await expect(inspector.getByTestId('workflow-3d-state')).toHaveText('Booked');

  await inspector.getByRole('button', { name: /dispatch → Dispatched/ }).click();
  await expect(inspector.getByTestId('workflow-3d-state')).toHaveText('Dispatched');
  // The committed move is read back from event_log, not just the optimistic UI.
  await expect(inspector.getByText('Booked → Dispatched')).toBeVisible();
});
