import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import budgets from '../perf/budgets.json' with { type: 'json' };

const markTime = (page: Page, name: string) =>
  page.evaluate((mark) => performance.getEntriesByName(mark)[0]?.startTime ?? null, name);

const ready = (page: Page) =>
  expect(page.locator('html')).toHaveAttribute('data-interactive', 'true', { timeout: 20_000 });

// The demo shapes are in git, so these tests run the same everywhere (CI included).
test.describe('demo shapes', () => {
  test('shows the preview at once, then a usable 3D model', async ({ page }) => {
    await page.goto('/?models=demo');
    await expect(page.locator('#preview')).toBeVisible();
    await ready(page);
    await expect(page.locator('#preview')).toHaveClass(/hidden/);

    const preview = await markTime(page, 'preview-visible');
    const interactive = await markTime(page, 'model-interactive');
    console.log(
      `preview-visible: ${preview?.toFixed(0)} ms, model-interactive: ${interactive?.toFixed(0)} ms`,
    );
    expect(preview).not.toBeNull();
    expect(interactive).not.toBeNull();

    // Strict timing only where hardware is representative (set STRICT_TIMING=1).
    if (process.env['STRICT_TIMING']) {
      expect(preview!).toBeLessThan(budgets.timing.previewVisibleMs);
      expect(interactive!).toBeLessThan(budgets.timing.modelInteractiveMs);
    }
  });

  test('search selects a structure and shows its details', async ({ page }) => {
    await page.goto('/?models=demo');
    await ready(page);
    await page.getByRole('searchbox', { name: 'Search structures' }).fill('femur');
    await page.getByRole('button', { name: /Left femur/ }).click();
    await expect(page.getByRole('heading', { name: 'Left femur (demo shape)' })).toBeVisible();
    await expect(page.getByText('Femur sinistrum')).toBeVisible();
    await expect(page.getByText(/not yet checked by an anatomy expert/)).toBeVisible();
  });

  test('tapping the model selects what is under the pointer', async ({ page }) => {
    await page.goto('/?models=demo');
    await ready(page);
    const canvas = page.locator('canvas.viewer-canvas');
    const box = await canvas.boundingBox();
    if (!box) throw new Error('canvas not found');
    // The rib cage sits a little above the middle of the default view.
    await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.42);
    await expect(page.locator('.structure-name')).toBeVisible();
  });

  test('turning on a system loads it', async ({ page }) => {
    await page.goto('/?models=demo');
    await ready(page);
    await page.getByLabel('Respiratory').check();
    await page.getByRole('searchbox', { name: 'Search structures' }).fill('lung');
    await page.getByRole('button', { name: /Left lung/ }).click();
    await expect(page.getByRole('heading', { name: 'Left lung (demo shape)' })).toBeVisible();
  });
});

// The real atlas is built locally with `pnpm assets:bodyparts3d` and is not in git.
const atlasBuilt = existsSync(
  fileURLToPath(new URL('../../apps/web/public/models/bodyparts3d/manifest.json', import.meta.url)),
);

test.describe('BodyParts3D atlas', () => {
  test.skip(!atlasBuilt, 'Run `pnpm assets:bodyparts3d` to build the real atlas');

  test('loads the real skeleton and finds a bone by name', async ({ page }) => {
    await page.goto('/');
    await ready(page);
    await expect(page.getByText(/BodyParts3D/).first()).toBeVisible();
    await page.getByRole('searchbox', { name: 'Search structures' }).fill('left femur');
    await page.getByRole('button', { name: /^Left femur/ }).click();
    await expect(page.getByRole('heading', { name: 'Left femur' })).toBeVisible();
    await expect(page.getByText('Skeletal · Lower limb')).toBeVisible();
  });
});

test('falls back to the demo shapes when the atlas is missing', async ({ page }) => {
  await page.route('**/models/bodyparts3d/manifest.json', (route) =>
    route.fulfill({ status: 404, body: 'Not found' }),
  );
  await page.goto('/');
  await ready(page);
  await page.getByRole('searchbox', { name: 'Search structures' }).fill('femur');
  await expect(page.getByRole('button', { name: /demo shape/ }).first()).toBeVisible();
});
