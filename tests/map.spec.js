import { expect, test } from '@playwright/test';
import { at, cityTile } from './city.js';
import { serve } from './server.js';

const geo = ([longitude, latitude], accuracy = 8) => ({ longitude, latitude, accuracy });
let server;

test.beforeEach(async ({ page }) => {
  server = await serve(0, cityTile);
  page.problems = [];
  page.on('pageerror', (e) => page.problems.push(String(e)));
});
test.afterEach(({ page }) => { server.close(); expect(page.problems).toEqual([]); });

async function open(page) {
  await page.goto(`${server.address}/offline-utils/map/?debug`);
  await expect(page.locator('html[data-ready=yes]')).toBeAttached();
}
const look = (page, center, zoom = 15) => page.evaluate(([center, zoom]) => {
  window.offlineMap.map.jumpTo({ center, zoom });
  return new Promise((ok) => window.offlineMap.map.once('idle', ok));
}, [center, zoom]);
// Taps a part of the map that nothing covers: 0 is the top left, 0.5 the middle.
const freeSpot = (page, which) => page.evaluate((which) => {
    const free = [];
    for (let y = 20; y < innerHeight - 20; y += 20) for (let x = 20; x < innerWidth - 20; x += 20) {
      if ([-8, 8].every((d) => document.elementFromPoint(x + d, y + d)?.matches('canvas'))) free.push({ x, y });
    }
    return free[Math.floor(free.length * which)];
  }, which);
const tapMap = async (page, which) => {
  const p = await freeSpot(page, which);
  await page.mouse.click(p.x, p.y);
};

async function saveTestville(page) {
  await open(page);
  await page.getByRole('button', { name: 'Close' }).click();
  await look(page, at(0, 0), 12);
  await page.getByRole('button', { name: /Save this area/ }).click();
  await expect(page.getByText(/^About \d+ MB/)).toBeVisible();
  await page.getByLabel('Name of this map').fill('Testville');
  await page.getByRole('button', { name: 'Save map' }).click();
  await expect(page.getByRole('heading', { name: 'Testville is saved' })).toBeVisible({ timeout: 40000 });
  await page.getByRole('button', { name: 'OK' }).click();
  await page.evaluate(() => navigator.serviceWorker.ready);
}

test('works with no internet: open, find me, search, walk, save a place', async ({ page, context }, info) => {
  test.setTimeout(120000);
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(geo(at(0, -400)));
  await saveTestville(page);
  await page.waitForFunction(() => navigator.serviceWorker.controller);

  server.cut();
  await page.reload();
  await expect(page.locator('html[data-ready=yes]')).toBeAttached();
  await look(page, at(0, 0), 15);
  expect(await page.evaluate(() => window.offlineMap.map.queryRenderedFeatures({ layers: ['minor'] }).length)).toBeGreaterThan(3);

  await page.getByRole('button', { name: 'Where am I?' }).click();
  await expect(page.getByRole('img', { name: 'You are here' })).toBeInViewport();
  await expect(page.locator('#coverage')).toHaveText('✓ Saved for offline');

  await page.getByLabel('Search a place or city').fill('harbour hotel');
  await page.getByRole('button', { name: /Harbour Hôtel/ }).first().click();
  await expect(page.locator('#card')).toContainText('海滨酒店');
  await expect(page.locator('#card .far')).toHaveText('1.1 km north-east of you');
  await page.getByRole('button', { name: 'Walk here' }).click();
  await expect(page.locator('#left')).toHaveText(/^\d+ min · 1\.50 km$/);
  await page.waitForTimeout(900);
  await page.screenshot({ path: info.outputPath('route.png') });

  await context.setGeolocation(geo(at(0, -300)));
  await expect(page.locator('#left')).toHaveText(/1\.40 km/, { timeout: 35000 });
  await context.setGeolocation(geo(at(600, 495)));
  await expect(page.getByText('You have arrived at Harbour Hôtel')).toBeVisible({ timeout: 35000 });

  await page.getByRole('button', { name: 'Save place' }).click();
  await page.getByLabel('Name of this place').fill('My hotel');
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Close' }).click();
  await page.reload();
  await page.getByRole('button', { name: 'My places' }).click();
  await page.locator('#sheet').getByRole('button', { name: /^My hotel/ }).click();
  await expect(page.getByRole('heading', { name: 'My hotel' })).toBeVisible();
});

test('a lost connection keeps what was saved, and Continue finishes it', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Close' }).click();
  await look(page, at(0, 0), 12);
  await page.getByRole('button', { name: /Save this area/ }).click();
  await page.getByLabel('Name of this map').fill('Half');
  server.tilesAllowed = server.tiles + 12;
  await page.getByRole('button', { name: 'Save map' }).click();
  await expect(page.getByText(/connection was lost/)).toBeVisible({ timeout: 40000 });
  await expect(page.locator('#coverage')).toHaveText(/Not saved/);
  server.tilesAllowed = Infinity;
  const before = server.tiles;
  await page.getByRole('button', { name: 'Offline maps' }).click();
  await expect(page.getByText('Not complete')).toBeVisible();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Half is saved' })).toBeVisible({ timeout: 40000 });
  expect(server.tiles).toBeGreaterThan(before);

  await page.getByRole('button', { name: 'OK' }).click();
  await page.getByRole('button', { name: 'Offline maps' }).click();
  await page.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Really delete?' }).click();
  await expect(page.getByText('Saved on this device')).toHaveCount(0);
  expect(await page.evaluate(() => window.offlineMap.store.keys('tiles'))).toEqual([]);
});

test('refused location explains what to do', async ({ page, browserName }) => {
  test.skip(browserName === 'firefox', 'Firefox waits for an answer that a test cannot give');
  await open(page);
  await page.getByRole('button', { name: 'Where am I?' }).click();
  await expect(page.getByRole('heading', { name: 'Location is turned off for this map' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
});

test('without a position, a walk can start from a point on the map', async ({ page, browserName }) => {
  test.skip(browserName === 'firefox', 'Firefox waits for an answer that a test cannot give');
  await open(page);
  await page.getByRole('button', { name: 'Close' }).click();
  await look(page, at(0, -500), 15.5);
  await tapMap(page, 0);
  await expect(page.locator('#card h2')).toHaveText(/Near|Dropped/);
  await page.getByRole('button', { name: 'Walk here' }).click();
  await expect(page.getByText(/tap the map where you want to start/)).toBeVisible();
  await tapMap(page, 0.5);
  await expect(page.locator('#card')).toContainText('From the point you picked');
});

// Asks to walk to a spot, by moving it to an open part of the screen and tapping it.
async function headFor(page, spot) {
  const p = await freeSpot(page, 0.5);
  await page.evaluate(([center, p]) => {
    const { map } = window.offlineMap;
    map.jumpTo({ center, zoom: 16.5 });
    map.panBy([innerWidth / 2 - p.x, innerHeight / 2 - p.y], { duration: 0 });
  }, [spot, p]);
  await page.waitForTimeout(800);
  await page.mouse.click(p.x, p.y);
  await page.getByRole('button', { name: 'Walk here' }).click();
}
const metres = async (page) => {
  const [, n, unit] = (await page.locator('#left').textContent()).match(/([\d.]+) (km|m)\b(?!in)/);
  return n * (unit === 'km' ? 1000 : 1);
};

test('a walk asked for before the position is known counts down once it is', async ({ page }) => {
  // A phone that takes its time: no answer until the test sends one.
  await page.addInitScript(() => {
    let tell;
    Object.defineProperty(Navigator.prototype, 'geolocation', { configurable: true, value: { watchPosition: (ok) => { tell = ok; return 1; }, clearWatch: () => {} } });
    window.sendFix = ([longitude, latitude]) => tell({ coords: { longitude, latitude, accuracy: 8, speed: 1.3 } });
  });
  await open(page);
  await page.getByRole('button', { name: 'Close' }).click();
  await headFor(page, at(1000, -500));
  await expect(page.getByText(/tap the map where you want to start/)).toBeVisible();
  await tapMap(page, 0.2);
  await expect(page.locator('#card')).toContainText('From the point you picked');
  await page.evaluate((p) => window.sendFix(p), at(-1500, -400));
  await expect(page.locator('#card')).toContainText('Alerts you 500 m before');
  await expect.poll(() => metres(page)).toBeGreaterThan(1800);
  const first = await metres(page);
  await page.evaluate((p) => window.sendFix(p), at(-1300, -400));
  await expect.poll(() => metres(page)).toBeLessThan(first - 100);
});

test('a ride off the route keeps counting down, and rings once near the end', async ({ page, context }) => {
  test.setTimeout(120000);
  await page.addInitScript(() => { window.shakes = []; Object.defineProperty(Navigator.prototype, 'vibrate', { configurable: true, value: (p) => { window.shakes.push(p); return true; } }); });
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(geo(at(-2700, -2700)));
  await open(page);
  await page.getByRole('button', { name: 'Close' }).click();
  await page.locator('#locate').click();
  await expect(page.getByRole('img', { name: 'You are here' })).toBeVisible();
  await headFor(page, at(1000, -500));
  await expect(page.locator('#left')).toBeVisible();
  await expect(page.locator('#alert')).toBeHidden();
  let before = await metres(page);
  for (const [e, n] of [[-1900, -2310], [-1100, -1710], [-300, -1290]]) { // through the blocks, not on the streets
    await context.setGeolocation(geo(at(e, n)));
    await expect.poll(() => metres(page), { timeout: 35000 }).toBeLessThan(before - 200);
    before = await metres(page);
  }
  await expect(page.locator('#alert')).toBeHidden();
  await context.setGeolocation(geo(at(400, -700)));
  await expect(page.locator('#alert')).toContainText('Almost there', { timeout: 35000 });
  expect(await page.evaluate(() => window.shakes.filter(Array.isArray).length)).toBe(1);
  await page.getByRole('button', { name: 'OK' }).click();
  await expect(page.locator('#alert')).toBeHidden();
  await context.setGeolocation(geo(at(500, -650)));
  await page.waitForTimeout(1500);
  await expect(page.locator('#alert')).toBeHidden();
});

test('too far to walk: the straight distance is shown and followed', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(geo(at(-60000, 0)));
  await open(page);
  await page.getByRole('button', { name: 'Close' }).click();
  await page.locator('#locate').click();
  await expect(page.getByRole('img', { name: 'You are here' })).toBeVisible();
  await headFor(page, at(0, 0));
  await expect(page.locator('#card')).toContainText('more than 25 km away');
  await expect(page.locator('#left')).toHaveText(/^(59|60)\.\d km east$/);
  await context.setGeolocation(geo(at(-50000, 0)));
  await expect(page.locator('#left')).toHaveText(/^(\d+ h )?\d+ min · (49|50)\.\d km$/, { timeout: 35000 });
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('button', { name: 'Walk here' })).toBeVisible();
});

// Like Safari: the screen lock is refused unless it is asked for during a tap.
const strictLock = () => {
  window.locks = 0;
  let tapped = false;
  addEventListener('click', () => { tapped = true; setTimeout(() => { tapped = false; }); }, true);
  Object.defineProperty(Navigator.prototype, 'wakeLock', { configurable: true, value: { request: async () => {
    if (!tapped) throw new DOMException('Permission was denied', 'NotAllowedError');
    window.locks++;
    const lock = new EventTarget();
    lock.release = async () => { window.locks--; lock.dispatchEvent(new Event('release')); };
    window.dropLock = lock.release;
    return lock;
  } } });
};

test('the screen stays on, in the dark too, and the alert ends the dark', async ({ page, context }) => {
  test.setTimeout(120000);
  await page.addInitScript(strictLock);
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(geo(at(-1000, -400)));
  await open(page);
  await page.getByRole('button', { name: 'Close' }).click();
  await page.locator('#locate').click();
  await expect(page.getByRole('img', { name: 'You are here' })).toBeVisible();
  await headFor(page, at(1000, -500));
  await expect(page.locator('#awake')).toHaveText('The screen stays on by itself.');
  await expect(page.getByRole('button', { name: 'Test alert' })).toHaveCount(0);

  await page.evaluate(() => window.dropLock()); // as when the phone is locked by hand
  await expect(page.locator('#awake')).toContainText('may turn the screen off');
  await page.getByRole('button', { name: 'Dark screen' }).click();
  await expect(page.locator('#dark-note')).toHaveText('Don’t press the side button.');
  await expect(page.locator('#dark-left')).toContainText('km');
  expect(await page.evaluate(() => window.locks)).toBe(1);

  const hold = page.locator('#dark-hold');
  await hold.click();
  await expect(page.locator('#dark')).toBeVisible();
  await hold.click({ delay: 1200 });
  await expect(page.locator('#dark')).toBeHidden();

  await page.getByRole('button', { name: 'Dark screen' }).click();
  await context.setGeolocation(geo(at(500, -500)));
  await expect(page.locator('#alert')).toContainText('Almost there', { timeout: 35000 });
  await expect(page.locator('#dark')).toBeHidden();
  await page.getByRole('button', { name: 'OK' }).click();
  await page.locator('#card').getByRole('button', { name: 'Close' }).click();
  expect(await page.evaluate(() => window.locks)).toBe(0);
});

test('an iPhone gets the steps for a locked alarm, others do not', async ({ page, context }, info) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(geo(at(-1000, -400)));
  await open(page);
  await page.getByRole('button', { name: 'Close' }).click();
  await page.locator('#locate').click();
  await expect(page.getByRole('img', { name: 'You are here' })).toBeVisible();
  await headFor(page, at(1000, -500));
  await expect(page.locator('#awake')).toBeVisible();
  const guide = page.getByRole('button', { name: 'Alarm for a locked iPhone' });
  if (!await page.evaluate(() => /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))) { await expect(guide).toHaveCount(0); return; }
  await page.screenshot({ path: info.outputPath('card.png') });
  await guide.click();
  await expect(page.getByRole('button', { name: /^Copy 1\.29\d+, 103\.85\d+$/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open Shortcuts' })).toHaveAttribute('href', 'shortcuts://');
  await expect(page.locator('#sheet')).toContainText('There is no distance to type');
  await page.screenshot({ path: info.outputPath('guide.png') });
});

test('the alert can be heard once, from the checklist', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Offline maps' }).click();
  const row = page.locator('.check', { hasText: 'You know the alert' });
  await row.getByRole('button', { name: 'Test' }).click();
  await expect(page.locator('#alert')).toBeVisible();
  await page.getByRole('button', { name: 'OK' }).click();
  await page.getByRole('button', { name: 'Offline maps' }).click();
  await expect(row.getByRole('button')).toHaveCount(0);
});

test('names from the map are shown as text', async ({ page }) => {
  await saveTestville(page);
  await page.getByLabel('Search a place or city').fill('bold');
  await expect(page.locator('#results button').first()).toContainText('<b>Bold</b> Café');
});

test('a city can be found and framed, and one too big is refused', async ({ page }, info) => {
  await open(page);
  await page.screenshot({ path: info.outputPath('welcome.png') });
  await page.getByLabel('Search a place or city').fill('kuala lum');
  await page.getByRole('button', { name: /Kuala Lumpur/ }).click();
  await expect(page.getByLabel('Name of this map')).toHaveValue('Kuala Lumpur');
  await expect(page.getByRole('button', { name: 'Save map' })).toBeEnabled();
  await page.waitForTimeout(900);
  await page.screenshot({ path: info.outputPath('frame.png') });
  await page.evaluate(() => window.offlineMap.map.jumpTo({ zoom: 6 }));
  await expect(page.getByText(/too big/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save map' })).toBeDisabled();
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('#bar')).toBeVisible();
});

test('every button fits on the screen', async ({ page }, info) => {
  await open(page);
  for (const id of ['locate', 'open-areas', 'open-places', 'query']) await expect(page.locator(`#${id}`)).toBeInViewport({ ratio: 1 });
  const clash = await page.evaluate(() => {
    const r = (id) => document.getElementById(id).getBoundingClientRect(), a = r('locate'), b = r('bottom');
    return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  });
  expect(clash).toBe(false);
  await page.getByRole('button', { name: 'Offline maps' }).click();
  await expect(page.getByRole('heading', { name: 'Ready for your trip?' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('sheet.png') });
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('#sheet')).toBeHidden();
});

test('the home page opens the map', async ({ page }) => {
  await page.goto(`${server.address}/offline-utils/`);
  await page.getByRole('link', { name: /Offline map/ }).click();
  await expect(page).toHaveURL(/\/map\/$/);
});
