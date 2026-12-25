// Where map tiles come from: the device first, then the internet.
import * as store from './store.js';

const SOURCE = 'https://tiles.openfreemap.org/planet';
const QUIET = 15000;
let template, failedAt = -Infinity;

// A phone abroad often claims to be online while nothing gets through, so a
// failure stops further tries for a while instead of leaving requests hanging.
export const looksOnline = () => navigator.onLine !== false && performance.now() - failedAt > QUIET;
export const forgetFailure = () => { failedAt = -Infinity; };

async function load(url, ms, signal) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ms);
  const cancel = () => stop.abort();
  signal?.addEventListener('abort', cancel);
  if (signal?.aborted) stop.abort();
  try {
    const res = await fetch(url, { signal: stop.signal });
    if (res.status === 404 || res.status === 204) return new ArrayBuffer(0);
    if (!res.ok) throw Object.assign(new Error(`The map server answered ${res.status}`), { answered: true });
    return await res.arrayBuffer();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

// The address of the tiles changes with each weekly map, so it is looked up.
export async function currentTemplate(signal) {
  if (template) return template;
  const info = JSON.parse(new TextDecoder().decode(await load(SOURCE, 15000, signal)));
  if (!info.tiles?.[0]) throw new Error('The map server gave no tiles');
  return template = info.tiles[0];
}

export async function fetchTile(key, signal, ms = 12000) {
  const [z, x, y] = key.split('/');
  const url = (await currentTemplate(signal)).replace('{z}', z).replace('{x}', x).replace('{y}', y);
  return load(url, ms, signal);
}

export async function tile(key, signal) {
  const saved = await store.getTile(key).catch(() => null);
  if (saved) return saved;
  if (!looksOnline()) throw new Error('Not saved on this device');
  try {
    return await fetchTile(key, signal);
  } catch (e) {
    if (!signal?.aborted && !e.answered) failedAt = performance.now();
    throw e;
  }
}
