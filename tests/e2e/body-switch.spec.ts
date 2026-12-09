import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const built = (set: string) =>
  existsSync(
    fileURLToPath(new URL(`../../apps/web/dist/models/${set}/manifest.json`, import.meta.url)),
  );

test.skip(
  !built('bodyparts3d') || !built('hra-female'),
  'Run `pnpm assets:bodyparts3d`, `pnpm assets:hra-female` and `pnpm build` first',
);

const loaded = (page: Page) =>
  expect(page.locator('html')).toHaveAttribute('data-lod0-complete', 'true', { timeout: 30_000 });

const search = (page: Page) => page.getByRole('searchbox', { name: 'Search structures' });

test.describe('Male / Female switch', () => {
  test('male is the default: no incomplete notice, all 12 systems available', async ({ page }) => {
    await page.goto('/');
    await loaded(page);
    await expect(page.getByRole('radio', { name: 'Male', exact: true })).toBeChecked();
    await expect(page.getByText('Incomplete model')).toHaveCount(0);
    await expect(page.getByRole('checkbox', { name: 'Endocrine' })).toBeEnabled();
  });

  test('?body=female shows the female body with its notice, defaults and disabled systems', async ({
    page,
  }) => {
    await page.goto('/?body=female');
    await loaded(page);
    await expect(page.getByRole('radio', { name: 'Female' })).toBeChecked();
    await expect(page.getByText('Incomplete model.')).toBeVisible();

    await page.getByRole('button', { name: "What's missing" }).click();
    await expect(page.getByText('Skull and jaw')).toBeVisible();
    await expect(page.getByText('Ribs and costal cartilages')).toBeVisible();
    await page.getByRole('button', { name: "What's missing" }).click();
    await expect(page.getByText('Skull and jaw')).toHaveCount(0);

    // Default view: skin, skeleton, heart and vessels, lungs. Endocrine has no parts.
    for (const name of ['Skin', 'Skeletal', 'Cardiovascular', 'Respiratory']) {
      await expect(page.getByRole('checkbox', { name })).toBeChecked();
    }
    await expect(page.getByRole('checkbox', { name: 'Muscular' })).not.toBeChecked();
    await expect(page.getByRole('checkbox', { name: /Endocrine/ })).toBeDisabled();
    await expect(page.getByText(/Endocrine.*no parts in this model/)).toBeVisible();
  });

  test('switching recreates the viewer, updates the URL and the notice, both ways', async ({
    page,
  }) => {
    await page.goto('/?test');
    await loaded(page);
    await page.getByRole('radio', { name: 'Female' }).check();
    await expect(page).toHaveURL(/body=female/);
    await expect(page).toHaveURL(/test/); // other parameters are kept
    await expect(page.getByText('Incomplete model.')).toBeVisible();
    await loaded(page);
    await expect(page.getByRole('checkbox', { name: 'Skin' })).toBeChecked();

    // Names come from the female set.
    await search(page).fill('celiac');
    await page.getByRole('button', { name: /Celiac trunk/ }).click();
    await expect(page.getByRole('heading', { name: 'Celiac trunk' })).toBeVisible();
    await expect(page.getByText(/not yet checked by an anatomy expert/)).toBeVisible();

    await page.getByRole('radio', { name: 'Male', exact: true }).check();
    await expect(page).not.toHaveURL(/body=/);
    await expect(page.getByText('Incomplete model')).toHaveCount(0);
    await expect(page.getByRole('checkbox', { name: 'Skin' })).not.toBeChecked();
    await expect(page.getByRole('checkbox', { name: 'Skeletal' })).toBeChecked();
    await expect(page.getByRole('heading', { name: 'Celiac trunk' })).toHaveCount(0);
    await loaded(page);
  });

  test('the switch can be used with the keyboard', async ({ page }) => {
    await page.goto('/');
    await loaded(page);
    await page.getByRole('radio', { name: 'Male', exact: true }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('radio', { name: 'Female' })).toBeChecked();
    await expect(page).toHaveURL(/body=female/);
  });

  test('tapping the female body selects an inner part, not the see-through skin', async ({
    page,
  }) => {
    await page.goto('/?body=female');
    await loaded(page);
    const box = (await page.locator('canvas.viewer-canvas').boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.4);
    await expect(page.locator('.structure-name')).toBeVisible();
    await expect(page.locator('.structure-name')).not.toHaveText(/^Skin/);
  });

  test('search finds a merged structure by its old ID (alias)', async ({ page }) => {
    await page.goto('/');
    await loaded(page);
    await search(page).fill('FMA:14812');
    await expect(page.getByRole('button', { name: /Celiac artery/ })).toBeVisible();
  });

  test('search finds a merged structure by its other name', async ({ page }) => {
    await page.goto('/');
    await loaded(page);
    await search(page).fill('celiac trunk');
    await expect(page.getByRole('button', { name: /Celiac artery/ })).toBeVisible();
  });

  test('browser Back returns to the previous body', async ({ page }) => {
    await page.goto('/');
    await loaded(page);
    await page.getByRole('radio', { name: 'Female' }).check();
    await expect(page.getByText('Incomplete model.')).toBeVisible();
    await page.goBack();
    await expect(page).not.toHaveURL(/body=/);
    await expect(page.getByRole('radio', { name: 'Male', exact: true })).toBeChecked();
    await expect(page.getByText('Incomplete model')).toHaveCount(0);
  });

  test('the alias list is not part of the first download', async ({ page }) => {
    const urls: string[] = [];
    page.on('request', (r) => urls.push(r.url()));
    await page.goto('/');
    await loaded(page);
    expect(urls.some((u) => /atlas/.test(u))).toBe(false);
    await search(page).fill('FMA:14812');
    await expect(page.getByRole('button', { name: /Celiac artery/ })).toBeVisible();
    expect(urls.some((u) => /atlas/.test(u))).toBe(true);
  });
});
