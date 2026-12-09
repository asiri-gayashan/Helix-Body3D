import { expect, test, type Page } from '@playwright/test';

type View = { position: number[]; target: number[] };

const ready = (page: Page) =>
  expect(page.locator('html')).toHaveAttribute('data-interactive', 'true', { timeout: 20_000 });

/**
 * `?test` exposes the viewer as window.__helixViewer so tests can read the camera.
 * Shortcuts only work while the 3D view has focus, so the helper focuses it first.
 */
const open = async (page: Page, { focus = true } = {}) => {
  await page.goto('/?models=demo&test');
  await ready(page);
  // The controls enable once the viewer exists.
  await expect(page.getByRole('button', { name: 'Reset view' })).toBeEnabled();
  if (focus) await page.locator('.stage-view').focus();
};

const getView = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __helixViewer: { getView(): View } }).__helixViewer.getView(),
  );

const distance = (a: number[], b: number[]) =>
  Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
const viewDistance = (a: View, b: View) =>
  Math.max(distance(a.position, b.position), distance(a.target, b.target));
const angle = (v: View) => Math.atan2(v.position[0]! - v.target[0]!, v.position[2]! - v.target[2]!);

/** Waits until the camera stops moving (animations are ~180 ms). */
async function settled(page: Page): Promise<View> {
  let last = await getView(page);
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(100);
    const next = await getView(page);
    if (viewDistance(next, last) < 1e-9) return next;
    last = next;
  }
  return last;
}

/** A quick mouse drag on the model (leaves OrbitControls damping momentum behind). */
async function flick(page: Page) {
  const box = (await page.locator('canvas.viewer-canvas').boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(cx + i * 25, cy);
  await page.mouse.up();
}

test.describe('view controls', () => {
  test('every control is present with an accessible name', async ({ page }) => {
    await open(page);
    await expect(page.getByRole('group', { name: 'View controls', exact: true })).toBeVisible();
    const names = [
      'Rotate left',
      'Rotate right',
      'Rotate up',
      'Rotate down',
      'Move left',
      'Move right',
      'Move up',
      'Move down',
      'Zoom in',
      'Zoom out',
      'Reset view',
      'Keyboard shortcuts',
    ];
    for (const name of names) {
      const button = page.getByRole('button', { name, exact: true });
      await expect(button).toBeVisible();
      await expect(button).toHaveAttribute('title', /\(.+\)/);
      await expect(button).toHaveAttribute('aria-keyshortcuts', /\S+/);
    }
    await expect(page.getByRole('button', { name: 'Rotate left' })).toHaveAttribute(
      'title',
      'Rotate left (←)',
    );
    await expect(page.getByRole('button', { name: 'Zoom in' })).toHaveAttribute(
      'aria-keyshortcuts',
      'Plus Equal',
    );
  });

  test('buttons are disabled until the viewer exists', async ({ page }) => {
    // The viewer is created after the renderer code downloads, so hold that back.
    await page.route('**/assets/three.*.js', async (route) => {
      await new Promise((r) => setTimeout(r, 1500));
      await route.continue();
    });
    await page.goto('/?models=demo&test');
    const button = page.getByRole('button', { name: 'Rotate left' });
    await expect(button).toBeDisabled();
    await button.click({ force: true }); // does nothing, and does not throw
    await ready(page);
    await expect(button).toBeEnabled();
  });

  test('a button changes the view and keeps the distance when rotating', async ({ page }) => {
    await open(page);
    const before = await settled(page);
    await page.getByRole('button', { name: 'Rotate left' }).click();
    const after = await settled(page);
    expect(after.position[0]).not.toBeCloseTo(before.position[0]!, 2);
    expect(distance(after.position, after.target)).toBeCloseTo(
      distance(before.position, before.target),
      4,
    );

    await page.getByRole('button', { name: 'Zoom in' }).click();
    const zoomed = await settled(page);
    expect(distance(zoomed.position, zoomed.target)).toBeCloseTo(
      distance(after.position, after.target) / 1.25,
      3,
    );

    await page.getByRole('button', { name: 'Move up' }).click();
    const panned = await settled(page);
    expect(panned.target[1]).not.toBeCloseTo(zoomed.target[1]!, 3);
  });

  test('keys change the view; Shift+arrow moves; zoom keys zoom', async ({ page }) => {
    await open(page);
    const start = await settled(page);
    await page.keyboard.press('ArrowRight');
    const rotated = await settled(page);
    expect(rotated.position[0]).toBeLessThan(start.position[0]! - 0.1);

    await page.keyboard.press('Shift+ArrowLeft');
    const panned = await settled(page);
    expect(panned.target[0]).toBeGreaterThan(rotated.target[0]! + 0.01);

    await page.keyboard.press('+');
    const closer = await settled(page);
    expect(distance(closer.position, closer.target)).toBeLessThan(
      distance(panned.position, panned.target),
    );
    await page.keyboard.press('-');
    const further = await settled(page);
    expect(distance(further.position, further.target)).toBeGreaterThan(
      distance(closer.position, closer.target),
    );
  });

  test('shortcuts keep working after pressing a control button', async ({ page }) => {
    await open(page, { focus: false });
    const start = await settled(page);
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await settled(page);
    await page.keyboard.press('r');
    expect(viewDistance(await settled(page), start)).toBeLessThan(1e-6);
  });

  test('handled keys call preventDefault, other keys do not', async ({ page }) => {
    await open(page);
    const results = await page.evaluate(() => {
      const press = (key: string, init: KeyboardEventInit = {}) => {
        const event = new KeyboardEvent('keydown', {
          key,
          bubbles: true,
          cancelable: true,
          ...init,
        });
        document.querySelector('.stage-view')!.dispatchEvent(event);
        return event.defaultPrevented;
      };
      return {
        down: press('ArrowDown'),
        zoom: press('='),
        reset: press('Home'),
        letter: press('x'),
        ctrl: press('ArrowDown', { ctrlKey: true }),
        ime: press('r', { keyCode: 229 } as KeyboardEventInit),
      };
    });
    expect(results).toEqual({
      down: true,
      zoom: true,
      reset: true,
      letter: false,
      ctrl: false,
      ime: false,
    });
  });

  test('R and Home reset to the start view exactly', async ({ page }) => {
    await open(page);
    const start = await settled(page);
    for (const key of ['ArrowLeft', 'ArrowUp', 'Shift+ArrowRight', '+']) {
      await page.keyboard.press(key);
    }
    const moved = await settled(page);
    expect(viewDistance(moved, start)).toBeGreaterThan(0.1);
    await page.keyboard.press('r');
    expect(viewDistance(await settled(page), start)).toBeLessThan(1e-9);

    await page.keyboard.press('ArrowLeft');
    await settled(page);
    await page.keyboard.press('Home');
    expect(viewDistance(await settled(page), start)).toBeLessThan(1e-9);

    await page.keyboard.press('ArrowDown');
    await settled(page);
    await page.getByRole('button', { name: 'Reset view' }).click();
    expect(viewDistance(await settled(page), start)).toBeLessThan(1e-9);
  });

  test('drag, then reset, lands exactly on the start view', async ({ page }) => {
    await open(page);
    const start = await settled(page);
    await flick(page); // leaves damping momentum that used to push Reset off course
    await page.keyboard.press('r');
    expect(viewDistance(await settled(page), start)).toBeLessThan(1e-6);
  });

  test('dragging cancels a running move', async ({ page }) => {
    await open(page);
    await settled(page);
    await page.getByRole('button', { name: 'Rotate left' }).click();
    await settled(page);
    const goal = await getView(page);
    const box = (await page.locator('canvas.viewer-canvas').boundingBox())!;
    // Start the move, then grab the model straight away. On a busy machine the 180 ms move can
    // finish before the grab arrives; that run proves nothing, so it is tried again (up to 5×).
    let grabbed: { start: View; held: View } | null = null;
    for (let attempt = 0; attempt < 5 && !grabbed; attempt++) {
      await page.keyboard.press('r');
      const start = await settled(page);
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.evaluate(() =>
        (window as unknown as { __helixViewer: { rotate(d: string): void } }).__helixViewer.rotate(
          'left',
        ),
      );
      await page.mouse.down();
      const held = await getView(page);
      if (viewDistance(held, goal) > 0.05) grabbed = { start, held };
      else await page.mouse.up();
    }
    expect(grabbed, 'the grab never landed while the move was running').not.toBeNull();
    const { start, held } = grabbed!;
    await page.waitForTimeout(400);
    const later = await getView(page);
    await page.mouse.up();
    expect(viewDistance(later, held)).toBeLessThan(1e-6); // no longer animating
    expect(viewDistance(later, goal)).toBeGreaterThan(0.05); // never reached the goal
    expect(viewDistance(start, later)).toBeLessThan(0.2);
  });

  test('typing in the search box does not move the view', async ({ page }) => {
    await open(page);
    const start = await settled(page);
    const search = page.getByRole('searchbox', { name: 'Search structures' });
    await search.click();
    await page.keyboard.type('rib-+?');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Shift+ArrowUp');
    await page.waitForTimeout(400);
    expect(await getView(page)).toEqual(start);
    await expect(search).toHaveValue('rib-+?');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('shortcuts are scoped to the 3D view (WCAG 2.1.4)', async ({ page }) => {
    await open(page, { focus: false });
    const start = await settled(page);
    // Focus is in a side panel, so keys do nothing to the view.
    await page.getByRole('checkbox').first().focus();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('r');
    await page.keyboard.press('?');
    await page.waitForTimeout(400);
    expect(await getView(page)).toEqual(start);
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // Clicking the model selects the 3D view; keys then work.
    const box = (await page.locator('canvas.viewer-canvas').boundingBox())!;
    await page.mouse.click(box.x + 20, box.y + 20); // empty background
    await expect(page.locator('.stage-view')).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    expect(viewDistance(await settled(page), start)).toBeGreaterThan(0.1);
  });

  test('browser shortcuts are left alone (Ctrl/Meta/Alt)', async ({ page }) => {
    await open(page);
    const start = await settled(page);
    await page.keyboard.press('Control+ArrowLeft');
    await page.keyboard.press('Alt+ArrowLeft');
    await page.keyboard.press('Control+r');
    await page.keyboard.press('Meta+-');
    await page.waitForTimeout(400);
    expect(await getView(page)).toEqual(start);
  });

  test('? opens the shortcuts dialog, Escape closes it and returns focus', async ({ page }) => {
    await open(page);
    const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await expect(dialog).toHaveCount(0);
    await page.keyboard.press('?');
    await expect(dialog).toBeVisible();
    await expect(page.getByRole('button', { name: 'Close shortcuts' })).toBeFocused();
    await expect(dialog.getByText('Reset view')).toBeVisible();
    await expect(dialog.getByText('Shift + ← → ↑ ↓')).toBeVisible();
    await expect(dialog.getByText('Arrows turn the model like dragging it.')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Keyboard shortcuts' })).toBeFocused();

    await page.getByRole('button', { name: 'Keyboard shortcuts' }).click();
    await expect(dialog).toBeVisible();
    await expect(page.getByRole('button', { name: 'Keyboard shortcuts' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await page.getByRole('button', { name: 'Close shortcuts' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Keyboard shortcuts' })).toBeFocused();
  });

  test('holding ? does not flicker the panel (repeat ignored)', async ({ page }) => {
    await open(page);
    await page.keyboard.down('?');
    await page.keyboard.down('?'); // auto-repeat
    await page.keyboard.down('?');
    await page.keyboard.up('?');
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test('repeated key presses add up without jumping back', async ({ page }) => {
    await open(page);
    const start = await settled(page);
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('ArrowLeft');
      await page.waitForTimeout(30);
    }
    const end = await settled(page);
    // Four 15 degree steps = 60 degrees around the vertical axis.
    expect(angle(end) - angle(start)).toBeCloseTo((60 * Math.PI) / 180, 3);
  });

  test('a long held key stops at 90 degrees ahead and never turns backwards', async ({ page }) => {
    await open(page);
    const start = await settled(page);
    await page.evaluate(() => {
      const viewer = (window as unknown as { __helixViewer: { rotate(d: string): void } })
        .__helixViewer;
      for (let i = 0; i < 13; i++) viewer.rotate('left'); // before any frame runs
    });
    const end = await settled(page);
    // 13 presses in one frame: only the first 6 (90 degrees) are queued.
    expect(angle(end) - angle(start)).toBeCloseTo(Math.PI / 2, 2);
  });

  test('instant move with reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page);
    const start = await settled(page);
    await page.getByRole('button', { name: 'Rotate left' }).click();
    const right = await getView(page); // straight after the click, no waiting
    const final = await settled(page);
    expect(viewDistance(right, final)).toBeLessThan(1e-9);
    expect(viewDistance(final, start)).toBeGreaterThan(0.1);
  });

  test('no console errors while using the controls', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('pageerror', (e) => errors.push(String(e)));
    await open(page);
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('?');
    await page.getByRole('button', { name: 'Zoom out' }).click();
    await settled(page);
    expect(errors).toEqual([]);
  });
});

/** The bar and sheets must stay inside the 3D view and never cover the side panels. */
async function expectInside(page: Page, selector: string) {
  const stage = (await page.locator('.stage').boundingBox())!;
  const box = (await page.locator(selector).first().boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(stage.x - 1);
  expect(box.x + box.width).toBeLessThanOrEqual(stage.x + stage.width + 1);
  expect(box.y).toBeGreaterThanOrEqual(stage.y - 1);
  expect(box.y + box.height).toBeLessThanOrEqual(stage.y + stage.height + 1);
  return { box, stage };
}

test.describe('compact layout: phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('one row of 44 px buttons, small, with a More sheet', async ({ page }) => {
    await open(page, { focus: false });
    const names = ['Rotate left', 'Rotate right', 'Zoom in', 'Zoom out', 'Reset view'];
    for (const name of names) {
      const box = (await page.getByRole('button', { name, exact: true }).boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
    const { box, stage } = await expectInside(page, '.vc-bar');
    expect(box.height).toBeLessThanOrEqual(56);
    expect(box.width).toBeLessThanOrEqual(300);
    expect(box.height / stage.height).toBeLessThan(0.18);
    expect(stage.height).toBeGreaterThan(844 * 0.5);

    // Up/down rotate, the four Move buttons and the shortcuts live in the sheet.
    await expect(page.getByRole('button', { name: 'Move left' })).toHaveCount(0);
    await page.getByRole('button', { name: 'More view controls' }).click();
    for (const name of [
      'Rotate up',
      'Rotate down',
      'Move left',
      'Move right',
      'Move up',
      'Move down',
      'Touch gestures', // touch screens: gestures instead of keys
    ]) {
      await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
    }
    await expect(page.getByRole('group', { name: 'Move' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Keyboard shortcuts' })).toHaveCount(0);
    await expectInside(page, '.vc-sheet');
    const before = await settled(page);
    await page.getByRole('button', { name: 'Move up' }).tap();
    expect(viewDistance(await settled(page), before)).toBeGreaterThan(0.01);
  });

  test('the touch gestures sheet is fully on screen and under no header', async ({ page }) => {
    await open(page, { focus: false });
    await page.getByRole('button', { name: 'More view controls' }).tap();
    await page.getByRole('button', { name: 'Touch gestures' }).tap();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('heading', { name: 'Touch gestures' })).toBeVisible();
    await expect(dialog.getByText('Pinch')).toBeVisible();
    const box = (await dialog.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(56);
    expect(box.y + box.height).toBeLessThanOrEqual(844);
    const close = (await page.getByRole('button', { name: 'Close shortcuts' }).boundingBox())!;
    expect(close.y).toBeGreaterThanOrEqual(56);
    expect(close.width).toBeGreaterThanOrEqual(44);
    // Nothing is painted over the close button (the header sits below the sheet).
    const top = await page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.closest('button')?.getAttribute('aria-label'),
      { x: close.x + close.width / 2, y: close.y + close.height / 2 },
    );
    expect(top).toBe('Close shortcuts');
  });
});

test.describe('compact layout: narrow 3D view on a mouse device', () => {
  for (const size of [
    { width: 830, height: 700 },
    { width: 844, height: 390 },
  ]) {
    test(`stays inside the 3D view at ${size.width}x${size.height}`, async ({ page }) => {
      await page.setViewportSize(size);
      await open(page, { focus: false });
      await expectInside(page, '.vc-bar');
    });
  }

  test('desktop with a roomy 3D view keeps the two pads', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await open(page, { focus: false });
    await expect(page.getByRole('button', { name: 'Move left' })).toBeVisible();
    await expectInside(page, '.vc-bar');
  });
});

test.describe('compact layout: phone on its side', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

  test('the 3D view is wide enough and the bar fits inside it', async ({ page }) => {
    await open(page, { focus: false });
    const { box, stage } = await expectInside(page, '.vc-bar');
    expect(stage.width).toBeGreaterThan(440);
    expect(box.width).toBeLessThanOrEqual(stage.width);
    await page.getByRole('button', { name: 'More view controls' }).tap();
    await expectInside(page, '.vc-sheet');
  });
});

test('the More sheet closes when the layout stops being compact', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 800 });
  await open(page, { focus: false });
  await page.getByRole('button', { name: 'More view controls' }).click();
  await expect(page.locator('.vc-sheet')).toBeVisible();
  await page.setViewportSize({ width: 1600, height: 900 });
  await expect(page.locator('.vc-sheet')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Move left' })).toBeVisible();
});

test('desktop shows a hint that keys need the 3D view to be selected', async ({ page }) => {
  await open(page, { focus: false });
  await expect(page.getByText(/Click the model first/).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Keyboard shortcuts' })).toHaveAttribute(
    'title',
    /Click the model first/,
  );
});
