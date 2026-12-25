import { expect, test } from '@playwright/test';
import { at, cityTile } from './city.js';

const geo = ([longitude, latitude], accuracy = 8) => ({ longitude, latitude, accuracy });
let server;

test.beforeEach(async ({ context, page }) => {
  server = { up: true, tiles: 0 };
  await context.route('https://tiles.openfreemap.org/**', async (route) => {
    if (!server.up) return route.abort('internetdisconnected');
    const url = new URL(route.request().url()), headers = { 'access-control-allow-origin': '*' };
    if (url.pathname === '/planet') return route.fulfill({ headers, json: { tiles: ['https://tiles.openfreemap.org/planet/test/{z}/{x}/{y}.pbf'] } });
    const [z, x, y] = url.pathname.match(/(\d+)\/(\d+)\/(\d+)\.pbf$/).slice(1).map(Number);
    server.tiles++;
    if (server.failAfter && server.tiles > server.failAfter) return route.abort('internetdisconnected');
    return route.fulfill({ headers, contentType: 'application/x-protobuf', body: cityTile(z, x, y) });
  });
  page.problems = [];
  page.on('pageerror', (e) => page.problems.push(String(e)));
});
test.afterEach(({ page }) => { expect(page.problems).toEqual([]); });

async function open(page) {
  await page.goto('map/?debug');
  await expect(page.locator('html[data-ready=yes]')).toBeAttached();
}
const look = (page, center, zoom = 15) => page.evaluate(([center, zoom]) => {
  window.offlineMap.map.jumpTo({ center, zoom });
  return new Promise((ok) => window.offlineMap.map.once('idle', ok));
}, [center, zoom]);
const tapMap = async (page, spot) => {
  const p = await page.evaluate((c) => { const q = window.offlineMap.map.project(c), r = document.getElementById('map').getBoundingClientRect(); return { x: q.x + r.left, y: q.y + r.top }; }, spot);
  await page.mouse.click(p.x, p.y);
};

async function saveTestville(page) {
  await open(page);
  await page.getByRole('button', { name: 'Close' }).click();
  await look(page, at(0, 0), 13);
  await page.getByRole('button', { name: /Save this area/ }).click();
  await expect(page.getByText(/^About \d+ MB/)).toBeVisible();
  await page.getByLabel('Name of this map').fill('Testville');
  await page.getByRole('button', { name: 'Save map' }).click();
  await expect(page.getByRole('heading', { name: 'Testville is saved' })).toBeVisible({ timeout: 40000 });
  await page.getByRole('button', { name: 'OK' }).click();
  await page.evaluate(() => navigator.serviceWorker.ready);
}

test('works with no internet: open, find me, search, walk, save a place', async ({ page, context, browserName }, info) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(geo(at(0, -400)));
  await saveTestville(page);
  await page.waitForFunction(() => navigator.serviceWorker.controller);

  server.up = false;
  if (browserName === 'chromium') await context.setOffline(true); // others also block the saved copy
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
  await expect(page.locator('#left')).toHaveText(/^\d+ min · 1\.5 km$/);
  await page.waitForTimeout(900);
  await page.screenshot({ path: info.outputPath('route.png') });

  await context.setGeolocation(geo(at(0, -300)));
  await expect(page.locator('#left')).toHaveText(/1\.4 km$/);
  await context.setGeolocation(geo(at(600, 495)));
  await expect(page.getByText('You have arrived at Harbour Hôtel')).toBeVisible();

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
  await look(page, at(0, 0), 13);
  await page.getByRole('button', { name: /Save this area/ }).click();
  await page.getByLabel('Name of this map').fill('Half');
  server.failAfter = server.tiles + 12;
  await page.getByRole('button', { name: 'Save map' }).click();
  await expect(page.getByText(/connection was lost/)).toBeVisible({ timeout: 40000 });
  await expect(page.locator('#coverage')).toHaveText(/Not saved/);
  server.failAfter = 0;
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
  await look(page, at(0, -200), 15.5);
  await tapMap(page, at(-60, -300));
  await expect(page.locator('#card h2')).toHaveText(/Near|Dropped/);
  await page.getByRole('button', { name: 'Walk here' }).click();
  await expect(page.getByText(/Tap the map where you want to start/)).toBeVisible();
  await tapMap(page, at(100, -200));
  await expect(page.locator('#left')).toBeVisible();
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
  await page.goto('./');
  await page.getByRole('link', { name: /Offline map/ }).click();
  await expect(page).toHaveURL(/\/map\/$/);
});
