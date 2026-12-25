// Slow work, kept away from the page so that the map stays smooth.
import { areaTiles, distance } from './geo.js';
import { collectNames, searchNames } from './names.js';
import { buildNetwork, corridor, findRoute, readLines } from './router.js';
import * as store from './store.js';
import { tile } from './tiles.js';

export const FARTHEST = 25000;
let names, network = {};

const jobs = {
  async index({ id, box }) {
    const found = new Map();
    for (const key of areaTiles(box)) {
      const [z, x, y] = key.split('/').map(Number);
      if (z === 14) collectNames(found, { z, x, y, data: await store.getTile(key) });
    }
    await store.put('names', id, [...found.values()]);
    names = null;
    return found.size;
  },

  forget() { names = null; },

  async search({ text, near }) {
    if (!names) {
      const seen = new Map();
      for (const list of await store.all('names')) for (const n of list) seen.set(n.name + n.kind + n.at, n);
      names = [...seen.values()];
    }
    return searchNames(names, text, near);
  },

  async route({ from, to }) {
    const far = distance(from, to);
    if (far > FARTHEST) return { problem: 'far' };
    const first = Math.max(700, Math.min(2500, far * .2));
    let missing = false;
    for (const margin of [first, first * 2.5]) {
      const want = corridor(from, to, margin);
      const key = want.map((t) => t.key).join();
      if (network.key !== key) {
        const tiles = [];
        let gaps = 0;
        for (let i = 0; i < want.length; i += 6) {
          await Promise.all(want.slice(i, i + 6).map(async (t) => {
            try { tiles.push({ ...t, data: await tile(t.key) }); } catch { gaps++; }
          }));
        }
        network = { key: gaps ? null : key, gaps, net: buildNetwork(readLines(tiles)) };
      }
      missing ||= network.gaps > 0;
      const found = findRoute(network.net, from, to);
      if (found) return found;
    }
    return { problem: missing ? 'missing' : 'none' };
  }
};

self.onmessage = async ({ data: { n, job, args } }) => {
  try {
    self.postMessage({ n, result: await jobs[job](args) });
  } catch (e) {
    self.postMessage({ n, error: String(e?.message || e) });
  }
};
