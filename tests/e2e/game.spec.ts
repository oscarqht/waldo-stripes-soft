import { type Page, expect, test } from '@playwright/test';

interface ItemInfo {
  key: string;
  label: string;
  district: string;
  x: number;
  y: number;
  z: number;
  heading: number;
  slot: number;
  found: boolean;
  onScreen: boolean;
}

/** Minimal shape of the developer hooks installed by `?dev` (see src/dev/devTools.ts). */
interface Dev {
  game: {
    getState(): {
      status: string;
      seed: string;
      wrongClicks: number;
      hintsUsed: number;
      paused: boolean;
      elapsedMs: number;
      secondary: { id: string; label: string; found: boolean }[];
      itemMarks: { id: string; x: number; y: number }[];
    };
    setPaused(on: boolean): void;
    setWaiting(on: boolean): void;
    setReducedMotion(on: boolean): void;
    newPuzzle(seed?: string): void;
    requestHint(): void;
    zoomBy(factor: number): void;
    heroOnScreen(): boolean;
    recompose(): void;
  };
  engine: {
    rig: { state: { x: number; z: number; ppm: number; azimuth: number }; size: { width: number; height: number }; camera: unknown };
    renderer: { info: { memory: { geometries: number; textures: number } } };
  };
  town: {
    hero: { person: number; spot: { x: number; y: number; z: number } };
    crowdUniforms: { uMoveTime: { value: number }; uPoseTime: { value: number } };
    build: { people: { count: number; get(i: number): { x: number; y: number; z: number; motion: number; scale: number } } };
    cullNow(engine: unknown): number;
  };
  view(v: { x?: number; z?: number }): void;
  heroScreen(): { x: number; y: number };
  items(): ItemInfo[];
  itemHitPoint(slot: number): { x: number; y: number } | null;
  focusItem(slot: number): void;
  puzzle(): {
    items: (Omit<ItemInfo, 'slot' | 'found' | 'onScreen'> & { visibility: { body: number; pixels: number } })[];
    itemsOnOpeningScreen: boolean;
  };
}
declare global {
  interface Window {
    __waldo?: Dev;
    __boot?: { stage: string };
  }
}

/** Load the game; by default also press Start on the how-to-play card so the puzzle is under way. */
async function open(page: Page, query: string, start = true): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto(`/?dev${query}`);
  await page.waitForFunction(() => window.__waldo !== undefined || String(window.__boot?.stage).startsWith('failed'), null, { timeout: 80_000 });
  expect(await page.evaluate(() => String(window.__boot?.stage))).toBe('playing');
  if (start) {
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(page.locator('.wss-howto-card')).toBeHidden();
  }
  return errors;
}

const state = (page: Page) => page.evaluate(() => window.__waldo!.game.getState());
const view = (page: Page) => page.evaluate(() => ({ ...window.__waldo!.engine.rig.state }));
const items = (page: Page) => page.evaluate(() => window.__waldo!.items());
const spots = (page: Page) => page.evaluate(() => window.__waldo!.puzzle().items.map(({ key, district, x, y, z, heading }) => ({ key, district, x, y, z, heading })));

/** Pan to an item and click it where it is really visible; resolves with the canvas point clicked. */
async function find(page: Page, slot: number): Promise<{ x: number; y: number }> {
  await page.evaluate((s) => window.__waldo!.focusItem(s), slot);
  await page.waitForTimeout(300);
  const hit = await page.evaluate((s) => window.__waldo!.itemHitPoint(s), slot);
  expect(hit).not.toBeNull();
  await page.mouse.click(hit!.x, hit!.y);
  await expect.poll(async () => (await items(page))[slot]?.found, { timeout: 10_000 }).toBe(true);
  return hit!;
}

/** Opaque pixels drawn into each thumbnail canvas of the list. */
const thumbnailInk = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLCanvasElement>('canvas.wss-chip-thumb')].map((c) => {
      const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if ((d[i] as number) > 0) n++;
      return n / (c.width * c.height);
    }),
  );

test('opens on a busy scene with five things listed, none of them on screen, and no leaderboard', async ({ page }) => {
  const errors = await open(page, '&seed=e2e-open');
  const puzzle = await page.evaluate(() => window.__waldo!.puzzle());
  expect(puzzle.items).toHaveLength(5);
  expect(new Set(puzzle.items.map((i) => i.key)).size).toBe(5);
  /* spread over five different districts, each clearly visible where it was put */
  expect(new Set(puzzle.items.map((i) => i.district)).size).toBe(5);
  for (const i of puzzle.items) {
    expect(i.visibility.pixels).toBeGreaterThan(0);
    expect(i.visibility.body).toBeGreaterThanOrEqual(0.6);
  }
  /* none on the opening screen */
  expect(puzzle.itemsOnOpeningScreen).toBe(false);
  expect((await items(page)).some((i) => i.onScreen)).toBe(false);

  /* the list along the bottom: five names, each with a drawn 3D picture, none ticked yet */
  const list = page.locator('.wss-finds');
  await expect(list).toBeVisible();
  const chips = list.locator('.wss-chip');
  await expect(chips).toHaveCount(5);
  await expect(list.locator('.wss-chip-text')).toHaveText(puzzle.items.map((i) => i.label));
  await expect(list.locator('.wss-chip[data-found="true"]')).toHaveCount(0);
  await expect(list.locator('.wss-finds-count')).toHaveText('0 / 5');
  for (const ink of await thumbnailInk(page)) expect(ink).toBeGreaterThan(0.08);
  const box = (await list.boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(viewport.height - (box.y + box.height)).toBeLessThan(40);

  /* the clock stays in the top right; no top ten, no save-my-time form, no Share on X */
  await expect(page.getByRole('timer')).toBeVisible();
  const clock = (await page.getByRole('timer').boundingBox())!;
  expect(clock.y).toBeLessThan(60);
  expect(viewport.width - (clock.x + clock.width)).toBeLessThan(40);
  await expect(page.locator('.wss-side-board, .wss-board, .wss-side-open')).toHaveCount(0);
  await expect(page.getByRole('link', { name: /share/i })).toHaveCount(0);
  const text = (await page.locator('#ui').innerText()).toLowerCase();
  expect(text).not.toContain('leaderboard');
  /* the only hint on offer is the Hint button in the list header (nothing is revealed until it is pressed) */
  await expect(page.locator('.wss-finds-head').getByRole('button', { name: /^Hint/ })).toBeEnabled();
  expect((await state(page)).hintsUsed).toBe(0);
  expect(await page.locator('#app canvas').count()).toBe(1);
  expect(errors).toEqual([]);
});

test('the town only appears once its opening view is set, so nothing jumps while it loads', async ({ page }) => {
  /* sample every frame from the very start: is the canvas showing, and is the game ready? */
  await page.addInitScript(() => {
    const samples: { ready: string; opacity: string }[] = [];
    (window as unknown as { __reveal: typeof samples }).__reveal = samples;
    const tick = (): void => {
      const app = document.getElementById('app');
      const canvas = app?.querySelector('canvas');
      if (app && canvas) samples.push({ ready: app.dataset['ready'] ?? '', opacity: getComputedStyle(canvas).opacity });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const errors = await open(page, '&seed=e2e-reveal', false);
  await expect(page.locator('#app')).toHaveAttribute('data-ready', 'true');
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.querySelector('#app canvas')!).opacity)).toBe('1');
  const samples = await page.evaluate(() => (window as unknown as { __reveal: { ready: string; opacity: string }[] }).__reveal);
  const firstReady = samples.findIndex((s) => s.ready === 'true');
  /* while loading (warm-up renders and item checks all over town) the canvas was never visible */
  expect(firstReady).toBeGreaterThan(5);
  expect(samples.slice(0, firstReady).every((s) => s.ready === 'false' && s.opacity === '0')).toBe(true);
  /* once shown it stays shown */
  expect(samples.slice(firstReady).every((s) => s.ready === 'true')).toBe(true);
  /* and it was shown already at the opening view: the view has not moved since */
  const { reveal, now, opening } = await page.evaluate(() => {
    const boot = window.__boot as unknown as { revealView: { x: number; z: number; ppm: number } };
    const s = window.__waldo!.engine.rig.state;
    const o = (window.__waldo!.puzzle() as unknown as { view: { x: number; z: number; ppm: number } }).view;
    return { reveal: boot.revealView, now: { x: s.x, z: s.z, ppm: s.ppm }, opening: { x: o.x, z: o.z, ppm: o.ppm } };
  });
  expect(reveal).toEqual(opening);
  expect(now).toEqual(opening);
  await expect(page.locator('.wss-howto-card')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a debug seed reproduces the things and their spots; an ordinary visit gets a fresh seed', async ({ page }) => {
  await open(page, '&seed=e2e-repro');
  const first = await spots(page);
  await open(page, '&seed=e2e-repro');
  expect(await spots(page)).toEqual(first);
  await open(page, '');
  const seedA = (await state(page)).seed;
  const a = await spots(page);
  await open(page, '');
  const seedB = (await state(page)).seed;
  const b = await spots(page);
  expect(seedA).not.toBe(seedB);
  expect(a).not.toEqual(b);
});

test('the player pans by dragging or touchpad scrolling and zooms with the mouse wheel or a pinch', async ({ page }) => {
  const errors = await open(page, '&seed=e2e-pan');
  const start = await view(page);
  const base = start.ppm;
  const box = (await page.locator('#app canvas').boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height * 0.4;
  const settle = () => page.waitForTimeout(600);

  /* drag pans at the same scale */
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx - 220, cy - 90, { steps: 12 });
  await page.mouse.up();
  await settle();
  const dragged = await view(page);
  expect(Math.hypot(dragged.x - start.x, dragged.z - start.z)).toBeGreaterThan(3);
  expect(dragged.ppm).toBe(base);

  /* touchpad two-finger scrolling (small pixel steps with sideways movement) pans */
  for (let i = 0; i < 12; i++) await page.mouse.wheel(2, 9);
  await settle();
  const scrolled = await view(page);
  expect(Math.hypot(scrolled.x - dragged.x, scrolled.z - dragged.z)).toBeGreaterThan(1);
  expect(scrolled.ppm).toBe(base);

  /* a mouse wheel zooms in about the cursor, up to 4x */
  const groundUnder = () =>
    page.evaluate(([x, y]) => {
      const s = window.__waldo!.engine.rig.state;
      const { width, height } = window.__waldo!.engine.rig.size;
      const ca = Math.cos(s.azimuth);
      const sa = Math.sin(s.azimuth);
      const right = (x - width / 2) / s.ppm;
      const up = -(y - height / 2) / (s.ppm * Math.sin(0.72));
      return { x: s.x + right * ca - up * sa, z: s.z - right * sa - up * ca };
    }, [cx - box.x + 150, cy - box.y] as const);
  await page.mouse.move(cx + 150, cy);
  const anchor = await groundUnder();
  await page.mouse.wheel(0, -100);
  await settle();
  const zoomed = await view(page);
  expect(zoomed.ppm).toBeGreaterThan(base * 1.08);
  const after = await groundUnder();
  expect(Math.hypot(after.x - anchor.x, after.z - anchor.z)).toBeLessThan(0.5);
  for (let i = 0; i < 30; i++) await page.mouse.wheel(0, -100);
  await settle();
  expect((await view(page)).ppm).toBeCloseTo(base * 4, 3);

  /* and out again, down to 0.35x (or as far as still shows only town) */
  for (let i = 0; i < 40; i++) await page.mouse.wheel(0, 100);
  await settle();
  const out = (await view(page)).ppm;
  expect(out).toBeLessThan(base * 0.5);
  expect(out).toBeGreaterThanOrEqual(base * 0.35 - 1e-6);

  /* a touchpad pinch arrives as ctrl + wheel: it zooms the town, not the page */
  const beforePinch = (await view(page)).ppm;
  await page.keyboard.down('Control');
  for (let i = 0; i < 10; i++) await page.mouse.wheel(0, -6);
  await page.keyboard.up('Control');
  await settle();
  expect((await view(page)).ppm).toBeGreaterThan(beforePinch * 1.4);
  expect(await page.evaluate(() => window.visualViewport?.scale ?? 1)).toBe(1);

  /* a two-finger pinch on a touchscreen zooms too */
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', d: number) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x: cx - d, y: cy, id: 1 }, { x: cx + d, y: cy, id: 2 }],
    });
  const beforeTouch = (await view(page)).ppm;
  await touch('touchStart', 40);
  for (let d = 50; d <= 120; d += 10) await touch('touchMove', d);
  await touch('touchEnd', 120);
  await settle();
  const pinched = await view(page);
  expect(pinched.ppm).toBeGreaterThan(beforeTouch * 1.8);
  expect(await page.evaluate(() => window.visualViewport?.scale ?? 1)).toBe(1);

  /* the angle never changes, and no key zooms or rotates */
  const keyBefore = await view(page);
  for (const key of ['+', '=', '-', 'q', 'e', '0', 'Meta+Shift+KeyC', 'Control+Shift+KeyC']) await page.keyboard.press(key);
  await page.waitForTimeout(400);
  const keyAfter = await view(page);
  expect(keyAfter.ppm).toBe(keyBefore.ppm);
  expect(keyAfter.azimuth).toBe(start.azimuth);
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(500);
  await page.keyboard.up('ArrowRight');
  await page.waitForTimeout(400);
  const keyed = await view(page);
  expect(Math.hypot(keyed.x - keyAfter.x, keyed.z - keyAfter.z)).toBeGreaterThan(1);
  expect(keyed.azimuth).toBe(start.azimuth);

  /* things are still found by clicking them while zoomed */
  await page.evaluate(() => window.__waldo!.focusItem(0));
  await page.waitForTimeout(400);
  expect((await view(page)).ppm).not.toBe(base);
  await find(page, 0);
  await expect(page.locator('.wss-chip[data-found="true"]')).toHaveCount(1);
  expect((await state(page)).wrongClicks).toBe(0);
  expect(errors).toEqual([]);
});

test('anything else is a wrong click, Waldo included; finding all five lights them up and wins', async ({ page }) => {
  const errors = await open(page, '&seed=e2e-win');
  /* an ordinary bystander in the opening view */
  const bystander = await page.evaluate(() => {
    const w = window.__waldo!;
    const { width, height } = w.engine.rig.size;
    const s = w.engine.rig.state;
    const ca = Math.cos(s.azimuth);
    const sa = Math.sin(s.azimuth);
    const el = 0.72;
    const people = w.town.build.people;
    for (let i = 0; i < people.count; i++) {
      const p = people.get(i);
      if (i === w.town.hero.person || p.motion >= 0 || p.scale < 0.9 || Math.abs(p.y) > 0.2) continue;
      const dx = p.x - s.x;
      const dz = p.z - s.z;
      const x = width / 2 + (dx * ca - dz * sa) * s.ppm;
      const y = height / 2 - (-dx * sa - dz * ca) * s.ppm * Math.sin(el) - 1.0 * s.ppm * Math.cos(el);
      if (x > width * 0.3 && x < width * 0.7 && y > height * 0.3 && y < height * 0.6) return { x, y };
    }
    return null;
  });
  expect(bystander).not.toBeNull();
  let clicked = 0;
  for (const dy of [0, -8, 8, -16]) {
    await page.mouse.click(bystander!.x, bystander!.y + dy);
    clicked++;
    await page.waitForTimeout(350);
    if ((await state(page)).wrongClicks > 0) break;
  }
  const afterMiss = await state(page);
  expect(afterMiss.status).toBe('playing');
  expect(afterMiss.wrongClicks).toBeGreaterThan(0);
  expect(afterMiss.wrongClicks).toBeLessThanOrEqual(clicked);

  /* Waldo is just another townsperson now: clicking him is a wrong click too */
  await page.evaluate(() => {
    const w = window.__waldo!;
    w.view({ x: w.town.hero.spot.x, z: w.town.hero.spot.z });
    w.game.recompose();
    w.town.cullNow(w.engine);
  });
  await page.waitForTimeout(400);
  const hero = await page.evaluate(() => window.__waldo!.heroScreen());
  await page.mouse.click(hero.x, hero.y);
  await expect.poll(async () => (await state(page)).wrongClicks, { timeout: 5_000 }).toBe(afterMiss.wrongClicks + 1);
  expect((await state(page)).status).toBe('playing');
  expect((await items(page)).some((i) => i.found)).toBe(false);

  /* the first thing: its entry lights up with a tick and a glowing tick appears over it in town */
  const list = await items(page);
  const first = list[0]!;
  const hit = await find(page, 0);
  const chip = page.locator(`.wss-chip[data-id="${first.key}"]`);
  await expect(chip).toHaveAttribute('data-found', 'true');
  await expect(chip.locator('.wss-chip-tick')).toBeVisible();
  await expect(chip).toHaveCSS('background-color', 'rgb(242, 210, 122)');
  await expect(page.locator('.wss-chip[data-found="true"]')).toHaveCount(1);
  await expect(page.locator('.wss-finds-count')).toHaveText('1 / 5');
  const mark = page.locator(`.wss-item-mark[data-id="${first.key}"]`);
  await expect(mark.locator('.wss-item-mark-tick')).toBeVisible();
  const markBox = (await mark.locator('.wss-item-mark-tick').boundingBox())!;
  expect(Math.abs(markBox.x + markBox.width / 2 - hit.x)).toBeLessThan(60);
  expect(hit.y - (markBox.y + markBox.height)).toBeGreaterThan(-10);
  expect(hit.y - (markBox.y + markBox.height)).toBeLessThan(120);
  const wrongBefore = (await state(page)).wrongClicks;

  /* clicking a found thing again changes nothing */
  const again = await page.evaluate(() => window.__waldo!.itemHitPoint(0));
  await page.mouse.click(again!.x, again!.y);
  await page.waitForTimeout(500);
  const afterAgain = await state(page);
  expect(afterAgain.wrongClicks).toBe(wrongBefore);
  expect(afterAgain.secondary.filter((t) => t.found)).toHaveLength(1);

  /* the rest; the clock stops on the fifth */
  for (let slot = 1; slot < 5; slot++) {
    expect((await state(page)).status).toBe('playing');
    await find(page, slot);
  }
  await expect.poll(async () => (await state(page)).status, { timeout: 5_000 }).toBe('won');
  await expect(page.locator('.wss-chip[data-found="true"]')).toHaveCount(5);
  await expect(page.locator('.wss-finds-count')).toHaveText('5 / 5');
  const won = await state(page);
  expect(won.wrongClicks).toBe(wrongBefore);
  await page.waitForTimeout(700);
  expect((await state(page)).elapsedMs).toBe(won.elapsedMs);

  const card = page.locator('.wss-win-card');
  await expect(card).toBeVisible();
  await expect(card).toContainText('Congrats!');
  await expect(card.locator('.wss-win-time')).toHaveText(/^You found all 5 things in \d+:\d\d\.\d$/);
  await expect(card.locator('.wss-win-wrong')).toHaveText(`Wrong clicks: ${won.wrongClicks}`);
  await expect(card.locator('.wss-win-hints')).toBeHidden();
  await expect(page.getByRole('button', { name: /^Hint/ })).toBeDisabled();
  /* no leaderboard of any kind */
  await expect(card.getByRole('link')).toHaveCount(0);
  await expect(card.locator('input, form, .wss-board')).toHaveCount(0);
  expect((await card.innerText()).toLowerCase()).not.toMatch(/share|save my time|leaderboard|username/);
  expect(errors).toEqual([]);
});

/** Resolves once the camera has stopped gliding. */
async function settled(page: Page): Promise<void> {
  let last = await view(page);
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(120);
    const now = await view(page);
    if (now.x === last.x && now.z === last.z && now.ppm === last.ppm) return;
    last = now;
  }
  throw new Error('the view never settled');
}

test('the Hint button ticks off the closest thing and glides the view onto it', async ({ page }) => {
  const errors = await open(page, '&seed=e2e-hint', false);
  /* before Start a hint does nothing */
  await page.evaluate(() => window.__waldo!.game.requestHint());
  expect((await state(page)).hintsUsed).toBe(0);
  await page.getByRole('button', { name: 'Start' }).click();
  const button = page.getByRole('button', { name: /^Hint/ });
  await expect(button).toBeVisible();
  await expect(button).toBeEnabled();
  /* the button sits in the list header and leaves the strip clear of the play area it already used */
  const strip = (await page.locator('.wss-finds').boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(viewport.height - strip.y).toBeLessThan(190);

  /* zoomed out first: the hint zooms back in to (at least) the normal scale */
  const base = (await view(page)).ppm;
  await page.evaluate(() => window.__waldo!.game.zoomBy(0.6));
  await settled(page);
  expect((await view(page)).ppm).toBeLessThan(base * 0.95);

  for (let n = 1; n <= 5; n++) {
    await settled(page);
    const from = await view(page);
    const list = await items(page);
    let expected = -1;
    let best = Infinity;
    list.forEach((it, i) => {
      const d = Math.hypot(it.x - from.x, it.z - from.z);
      if (!it.found && d < best) {
        best = d;
        expected = i;
      }
    });
    await button.click();
    await expect.poll(async () => (await items(page))[expected]?.found, { timeout: 5_000 }).toBe(true);
    const s = await state(page);
    expect(s.hintsUsed).toBe(n);
    expect(s.wrongClicks).toBe(0);
    expect(s.secondary.filter((t) => t.found)).toHaveLength(n);
    const target = list[expected]!;
    await expect(page.locator(`.wss-chip[data-id="${target.key}"]`)).toHaveAttribute('data-found', 'true');
    await expect(page.locator('.wss-finds-count')).toHaveText(`${n} / 5`);
    if (n === 1) {
      /* it glides there (not a jump): part-way through, the view is between the start and the item */
      await page.waitForTimeout(40);
      const mid = await view(page);
      const total = Math.hypot(target.x - from.x, target.z - from.z);
      expect(total).toBeGreaterThan(5);
      expect(Math.hypot(target.x - mid.x, target.z - mid.z)).toBeLessThan(total);
    }
    /* once settled the item is in view at a readable scale, with its glowing tick above the list */
    await settled(page);
    const at = await view(page);
    expect(at.ppm).toBeGreaterThanOrEqual(base * 0.999);
    expect((await items(page))[expected]?.onScreen).toBe(true);
    const tick = (await page.locator(`.wss-item-mark[data-id="${target.key}"] .wss-item-mark-tick`).boundingBox())!;
    expect(tick.x).toBeGreaterThan(0);
    expect(tick.x + tick.width).toBeLessThan(viewport.width);
    expect(tick.y).toBeGreaterThan(0);
    expect(tick.y + tick.height).toBeLessThan(strip.y);
    expect(await page.evaluate((s) => window.__waldo!.itemHitPoint(s), expected)).not.toBeNull();
  }

  /* the fifth hint wins; nothing is left to hint at */
  await expect.poll(async () => (await state(page)).status, { timeout: 5_000 }).toBe('won');
  await expect(button).toBeDisabled();
  const card = page.locator('.wss-win-card');
  await expect(card).toBeVisible();
  await expect(card.locator('.wss-win-hints')).toHaveText('Hints used: 5');
  await expect(card.locator('.wss-win-wrong')).toHaveText('Wrong clicks: 0');
  await page.evaluate(() => window.__waldo!.game.requestHint());
  expect((await state(page)).hintsUsed).toBe(5);
  expect(errors).toEqual([]);
});

test('pause freezes motion and reduced motion stops locomotion', async ({ page }) => {
  await open(page, '&seed=e2e-motion');
  const clocks = () => page.evaluate(() => ({ move: window.__waldo!.town.crowdUniforms.uMoveTime.value, pose: window.__waldo!.town.crowdUniforms.uPoseTime.value }));
  const a = await clocks();
  await page.waitForTimeout(500);
  const b = await clocks();
  expect(b.move).toBeGreaterThan(a.move);
  await page.evaluate(() => window.__waldo!.game.setPaused(true));
  await page.waitForTimeout(150);
  const c = await clocks();
  await page.waitForTimeout(500);
  const d = await clocks();
  expect(d.move).toBe(c.move);
  expect(d.pose).toBe(c.pose);
  /* searching still works while paused */
  const start = await view(page);
  for (let i = 0; i < 12; i++) await page.mouse.wheel(2, 9);
  await page.waitForTimeout(400);
  expect((await view(page)).z).not.toBe(start.z);
  await page.evaluate(() => {
    window.__waldo!.game.setPaused(false);
    window.__waldo!.game.setReducedMotion(true);
  });
  await page.waitForTimeout(150);
  const e = await clocks();
  await page.waitForTimeout(600);
  const f = await clocks();
  expect(f.move).toBe(e.move);
  expect(f.pose).toBeGreaterThan(e.pose);
  expect(f.pose - e.pose).toBeLessThan(0.4);
});

test('resizing keeps the same puzzle and a new puzzle reuses the town', async ({ page }) => {
  await open(page, '&seed=e2e-resize');
  const before = { spots: await spots(page), seed: (await state(page)).seed, people: await page.evaluate(() => window.__waldo!.town.build.people.count) };
  await page.setViewportSize({ width: 420, height: 860 });
  await page.waitForTimeout(600);
  const portrait = await page.evaluate(() => ({ state: window.__waldo!.game.getState(), ppm: window.__waldo!.engine.rig.state.ppm }));
  expect(await spots(page)).toEqual(before.spots);
  expect(portrait.state.seed).toBe(before.seed);
  expect(portrait.state.status).toBe('playing');
  expect(portrait.ppm).toBeGreaterThanOrEqual(26);
  expect(portrait.ppm).toBeLessThan(34);
  /* the list still fits across a phone-sized screen */
  const list = (await page.locator('.wss-finds').boundingBox())!;
  expect(list.x).toBeGreaterThanOrEqual(0);
  expect(list.x + list.width).toBeLessThanOrEqual(420);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(400);
  const memory = () => page.evaluate(() => ({ ...window.__waldo!.engine.renderer.info.memory }));
  const m0 = await memory();
  const layouts: string[] = [];
  for (const seed of ['e2e-next-1', 'e2e-next-2', 'e2e-next-3']) {
    await page.evaluate((s) => window.__waldo!.game.newPuzzle(s), seed);
    await expect.poll(async () => (await state(page)).seed, { timeout: 15_000 }).toBe(seed);
    await expect.poll(async () => (await state(page)).status, { timeout: 15_000 }).toBe('playing');
    const now = await spots(page);
    expect(now).toHaveLength(5);
    layouts.push(JSON.stringify(now));
    expect((await items(page)).some((i) => i.onScreen)).toBe(false);
    await expect(page.locator('.wss-chip-text')).toHaveText(await page.evaluate(() => window.__waldo!.puzzle().items.map((i) => i.label)));
  }
  expect(new Set(layouts).size).toBe(3);
  const m1 = await memory();
  expect(m1.geometries).toBeLessThanOrEqual(m0.geometries + 2);
  expect(m1.textures).toBeLessThanOrEqual(m0.textures + 1);
  expect(await page.evaluate(() => window.__waldo!.town.build.people.count)).toBe(before.people);
});

test('a how-to-play card holds the clock and the town until Start', async ({ page }) => {
  const errors = await open(page, '&seed=e2e-intro', false);
  const card = page.locator('.wss-howto-card');
  const startButton = page.getByRole('button', { name: 'Start' });
  await expect(card).toBeVisible();
  await expect(card).toContainText('Find 5 things');
  await expect(card.getByRole('listitem')).toHaveCount(3);
  await expect(card).toContainText('listed along the bottom of the screen');
  await expect(card).toContainText('Find all five to win');
  await expect(card).toContainText('Press Hint');
  /* it explains the rules only: no word on where anything is, and nothing about Waldo or a leaderboard */
  const words = (await card.innerText()).toLowerCase();
  expect(words).not.toMatch(/near|district|waldo|leaderboard/);
  for (const label of (await state(page)).secondary.map((t) => t.label)) expect(words).not.toContain(label);
  await expect(startButton).toBeFocused();

  /* while it is up the clock waits, the crowd keeps moving and the town cannot be moved */
  const before = await view(page);
  const moveBefore = await page.evaluate(() => window.__waldo!.town.crowdUniforms.uMoveTime.value);
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(400);
  await page.keyboard.up('ArrowRight');
  await page.mouse.move(300, 460);
  await page.mouse.down();
  await page.mouse.move(120, 370, { steps: 8 });
  await page.mouse.up();
  await page.mouse.wheel(0, 300);
  await page.waitForTimeout(600);
  const held = await view(page);
  expect(Math.hypot(held.x - before.x, held.z - before.z)).toBe(0);
  expect((await state(page)).elapsedMs).toBe(0);
  await expect(page.getByRole('timer')).toHaveText('00:00');
  expect(await page.evaluate(() => window.__waldo!.town.crowdUniforms.uMoveTime.value)).toBeGreaterThan(moveBefore);

  /* Start: the card goes, the clock runs, the list is there and dragging works */
  await startButton.click();
  await expect(card).toBeHidden();
  await expect(page.locator('.wss-finds')).toBeVisible();
  await expect.poll(async () => (await state(page)).elapsedMs, { timeout: 5_000 }).toBeGreaterThan(300);
  await page.mouse.move(640, 400);
  await page.mouse.down();
  await page.mouse.move(440, 320, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  const dragged = await view(page);
  expect(Math.hypot(dragged.x - held.x, dragged.z - held.z)).toBeGreaterThan(2);
  expect(errors).toEqual([]);
});
