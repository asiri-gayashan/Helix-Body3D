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
// `vite preview` serves the copy in dist/, so that is the one to look for (run `pnpm build` after).
const atlasBuilt = existsSync(
  fileURLToPath(new URL('../../apps/web/dist/models/bodyparts3d/manifest.json', import.meta.url)),
);

test.describe('BodyParts3D atlas', () => {
  test.skip(!atlasBuilt, 'Run `pnpm assets:bodyparts3d` to build the real atlas');

  test('loads the real skeleton and finds a bone by name', async ({ page }) => {
    await page.goto('/');
    await ready(page);
    await expect(page.locator('html')).toHaveAttribute('data-lod0-complete', 'true', {
      timeout: 20_000,
    });
    const interactive = await markTime(page, 'model-interactive');
    const full = await markTime(page, 'model-lod0-complete');
    console.log(
      `atlas: model-interactive ${interactive?.toFixed(0)} ms, model-lod0-complete ${full?.toFixed(0)} ms`,
    );
    expect(full!).toBeGreaterThanOrEqual(interactive!);
    if (process.env['STRICT_TIMING']) {
      // "Usable" means the whole low-detail default view is on screen (Product Owner decision).
      expect(full!).toBeLessThan(budgets.timing.modelInteractiveMs);
    }
    await expect(page.getByText(/Full view:/)).toBeVisible();
    await expect(page.getByText(/BodyParts3D/).first()).toBeVisible();
    await expect(page.getByText('Showing placeholder shapes')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Licence' })).toHaveAttribute(
      'href',
      'https://creativecommons.org/licenses/by/4.0/',
    );
    await page.getByRole('searchbox', { name: 'Search structures' }).fill('left femur');
    await page.getByRole('button', { name: /^Left femur/ }).click();
    await expect(page.getByRole('heading', { name: 'Left femur' })).toBeVisible();
    await expect(page.getByText('Skeletal · Lower limb')).toBeVisible();
  });
});

// Placeholder shapes may replace a missing atlas only in dev, or in builds made with
// VITE_DEMO_FALLBACK=true. The page says which kind of build it is (data-demo-fallback), so the
// same tests check the production error path and the CI fallback path.
const isFallbackBuild = async (page: Page) =>
  (await page.locator('html').getAttribute('data-demo-fallback')) === 'true';

const missingAtlas: Array<[string, { status: number; contentType?: string; body: string }]> = [
  ['HTTP 404', { status: 404, body: 'Not found' }],
  [
    'index.html served with HTTP 200 (SPA fallback)',
    { status: 200, contentType: 'text/html', body: '<!doctype html><title>Helix</title>' },
  ],
  [
    'a manifest served as octet-stream that is not JSON',
    { status: 200, contentType: 'application/octet-stream', body: 'not json' },
  ],
];

for (const [name, response] of missingAtlas) {
  test(`atlas missing (${name})`, async ({ page }) => {
    await page.route('**/models/bodyparts3d/manifest.json', (route) =>
      route.fulfill({
        status: response.status,
        body: response.body,
        ...(response.contentType ? { contentType: response.contentType } : {}),
      }),
    );
    await page.goto('/');
    if (await isFallbackBuild(page)) {
      await ready(page);
      await expect(page.getByText('Showing placeholder shapes, not real anatomy')).toBeVisible();
      await page.getByRole('searchbox', { name: 'Search structures' }).fill('femur');
      await expect(page.getByRole('button', { name: /demo shape/ }).first()).toBeVisible();
    } else {
      await expect(page.getByRole('alert')).toContainText('could not be loaded');
      await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
      await expect(page.locator('html')).not.toHaveAttribute('data-interactive', 'true');
      await expect(page.getByText('Showing placeholder shapes')).toHaveCount(0);
    }
  });
}

test('Retry loads the model once the file is back', async ({ page }) => {
  await page.route('**/models/demo/manifest.json', (route) =>
    route.fulfill({ status: 404, body: 'Not found' }),
  );
  await page.goto('/?models=demo');
  // ?models=demo never falls back (there is no other set), so every build shows the error.
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Rotate left' })).toBeDisabled();
  await page.unroute('**/models/demo/manifest.json');
  await page.getByRole('button', { name: 'Retry' }).click();
  await ready(page);
  await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0);
});

test('placeholder shapes always carry a banner', async ({ page }) => {
  await page.goto('/?models=demo');
  await ready(page);
  await expect(page.getByText('Showing placeholder shapes, not real anatomy')).toBeVisible();
});

test('when the names fail to load the info panel says so instead of loading forever', async ({
  page,
}) => {
  await page.route('**/assets/demo-*.js', (route) => route.abort());
  await page.goto('/?models=demo');
  await ready(page);
  await expect(page.getByText(/Names could not load/)).toBeVisible();
  const canvas = page.locator('canvas.viewer-canvas');
  const box = await canvas.boundingBox();
  if (!box) throw new Error('canvas not found');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.42);
  await expect(page.getByText('No name available')).toBeVisible();
  await expect(page.getByText('Loading names…')).toHaveCount(0);
});

test('the demo set shows the full-view timing in the status bar', async ({ page }) => {
  await page.goto('/?models=demo');
  await expect(page.locator('html')).toHaveAttribute('data-lod0-complete', 'true', {
    timeout: 20_000,
  });
  await expect(page.getByText(/Full view: \d/)).toBeVisible();
});

test('Reload names tries the names download again', async ({ page }) => {
  let blocked = true;
  await page.route('**/assets/demo-*.js', (route) => (blocked ? route.abort() : route.continue()));
  await page.goto('/?models=demo');
  await ready(page);
  await expect(page.getByText(/Names could not load/)).toBeVisible();
  const box = (await page.locator('canvas.viewer-canvas').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.42);
  await expect(page.getByText('No name available')).toBeVisible();
  blocked = false;
  await page.getByRole('button', { name: 'Reload names' }).click();
  await expect(page.locator('.structure-name')).toBeVisible();
});
