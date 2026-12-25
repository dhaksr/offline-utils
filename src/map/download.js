// Saves an area. OpenFreeMap allows at most 3,000 tiles, 50 MB and four
// requests at a time per download: https://openfreemap.org/tos/
import { areaTiles, countTiles, DETAIL_ZOOM } from './geo.js';
import * as store from './store.js';
import { currentTemplate, fetchTile } from './tiles.js';

export const MAX_TILES = 3000;
export const MAX_BYTES = 48e6;
const PARALLEL = 4;
const TYPICAL_TILE = 45e3;

export function estimate(box) {
  let tiles = 0;
  for (let z = 0; z <= DETAIL_ZOOM; z++) tiles += countTiles(box, z);
  const bytes = countTiles(box, DETAIL_ZOOM) * TYPICAL_TILE + 2e6;
  return { tiles, bytes, tooBig: tiles > MAX_TILES || bytes > MAX_BYTES };
}

const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

// Resolves with the area. area.done is false when the size limit was reached.
export async function download(area, { signal, onProgress }) {
  const version = await currentTemplate(signal);
  const list = areaTiles(area.box);
  const wanted = [];
  for (const key of list) {
    const t = await store.get('tiles', key);
    if (t?.v !== version) wanted.push(key);
  }
  const record = { ...area, version, done: false, at: Date.now(), tiles: list.length };
  await store.put('areas', area.id, record);

  let got = list.length - wanted.length, bytes = 0, next = 0, full = false, failure;
  const stop = new AbortController();
  const cancel = () => stop.abort();
  signal?.addEventListener('abort', cancel);
  if (signal?.aborted) stop.abort();
  onProgress?.(got, list.length);

  async function worker() {
    while (next < wanted.length && !stop.signal.aborted) {
      if (bytes >= MAX_BYTES) { full = true; return; }
      const key = wanted[next++];
      for (let attempt = 0; ; attempt++) {
        try {
          bytes += await store.putTile(key, version, await fetchTile(key, stop.signal, 30000));
          break;
        } catch (e) {
          if (stop.signal.aborted) return;
          if (attempt === 3 || e.name === 'QuotaExceededError') { failure ||= e; stop.abort(); return; }
          await pause(1000 * 2 ** attempt);
        }
      }
      onProgress?.(++got, list.length);
    }
  }
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  signal?.removeEventListener('abort', cancel);

  if (failure) throw failure;
  if (signal?.aborted) throw new DOMException('Stopped', 'AbortError');
  record.done = !full;
  record.bytes = await sizeOf(list);
  await store.put('areas', area.id, record);
  return record;
}

async function sizeOf(list) {
  let n = 0;
  for (const key of list) n += (await store.get('tiles', key))?.body.byteLength || 0;
  return n;
}

// Areas can share tiles, so only what no other area needs is removed.
export async function removeArea(id) {
  const areas = await store.all('areas');
  const gone = areas.find((a) => a.id === id);
  if (!gone) return;
  const kept = new Set(areas.filter((a) => a.id !== id).flatMap((a) => areaTiles(a.box)));
  await store.removeMany('tiles', areaTiles(gone.box).filter((k) => !kept.has(k)));
  await store.remove('names', id);
  await store.remove('areas', id);
}
