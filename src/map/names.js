// The searchable names inside map tiles.
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { tileLat, tileLon } from './geo.js';

const LAYERS = ['place', 'poi', 'transportation_name', 'park', 'aerodrome_label', 'water_name', 'mountain_peak'];

export const fold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const KINDS = {
  bus: 'Bus stop', railway: 'Station', fast_food: 'Fast food', lodging: 'Hotel', art_gallery: 'Gallery',
  town_hall: 'Public building', place_of_worship: 'Place of worship', attraction: 'Sight', aerodrome_label: 'Airport',
  transportation_name: 'Street', water_name: 'Water', mountain_peak: 'Peak', grocery: 'Supermarket', atm: 'Cash machine',
  toilets: 'Toilets', artwork: 'Artwork', aerialway: 'Cable car', shop: 'Shop', clothing_store: 'Clothes shop', alcohol_shop: 'Alcohol shop', drinking_water: 'Drinking water'
};

export function kindOf(layer, p) {
  if (layer === 'transportation_name' || layer === 'aerodrome_label' || layer === 'water_name' || layer === 'mountain_peak') return KINDS[layer];
  if (layer === 'park') return 'Park';
  if (layer === 'poi' && p.subclass === 'subway_entrance') return 'Station entrance';
  const c = p.class || layer;
  return KINDS[p.subclass] || KINDS[c] || (c[0].toUpperCase() + c.slice(1)).replaceAll('_', ' ');
}

export function titleOf(p) {
  const name = p['name:latin'] || p.name_en || p.name;
  const local = p['name:nonlatin'];
  return name || local ? { name: name || local, local: name && local !== name ? local : undefined } : null;
}

function middle(f) {
  const parts = f.loadGeometry();
  const line = parts.reduce((a, b) => (b.length > a.length ? b : a));
  if (f.type !== 3) {
    // Halfway along, not the middle point: a straight street has only two.
    const step = (i) => Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y);
    let left = 0;
    for (let i = 1; i < line.length; i++) left += step(i) / 2;
    for (let i = 1; i < line.length; i++) {
      const len = step(i);
      if (len && left <= len) return { x: line[i - 1].x + (line[i].x - line[i - 1].x) * left / len, y: line[i - 1].y + (line[i].y - line[i - 1].y) * left / len };
      left -= len;
    }
    return line[0];
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of line) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
}

// Adds one tile's names to `into`, a Map that keeps each name once per
// neighbourhood: a long street appears in many tiles and many pieces.
export function collectNames(into, { z, x, y, data }) {
  if (!data?.byteLength) return;
  const tile = new VectorTile(new PbfReader(new Uint8Array(data)));
  for (const id of LAYERS) {
    const layer = tile.layers[id];
    if (!layer) continue;
    const wide = id === 'poi' ? 0 : id === 'transportation_name' ? 1 : 3;
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i), title = titleOf(f.properties);
      if (!title) continue;
      const p = middle(f);
      if (p.x < 0 || p.y < 0 || p.x > layer.extent || p.y > layer.extent) continue;
      const kind = kindOf(id, f.properties);
      const key = `${title.name}|${kind}|${x >> wide}|${y >> wide}` + (id === 'poi' ? `|${p.x >> 8}|${p.y >> 8}` : '');
      if (into.has(key)) continue;
      const all = [title.name, title.local, f.properties.name_en].filter(Boolean).join(' ');
      into.set(key, {
        ...title, kind, find: fold(all),
        at: [+tileLon(x + p.x / layer.extent, z).toFixed(6), +tileLat(y + p.y / layer.extent, z).toFixed(6)]
      });
    }
  }
}

const GENERAL = /^(City|Town|Suburb|Neighbourhood|Quarter|Village|Island|Airport|Station|Park|Sight|Museum)$/;

// near: [lon, lat] to prefer close results. Names must contain every word.
export function searchNames(list, text, near, limit = 25) {
  const q = fold(text).trim(), words = q.split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const hits = [];
  for (const n of list) {
    if (!words.every((w) => n.find.includes(w))) continue;
    let score = n.find === q || fold(n.name) === q ? 0 : n.find.startsWith(q) ? 2 : (' ' + n.find).includes(' ' + words[0]) ? 4 : 7;
    if (GENERAL.test(n.kind)) score -= 1.5;
    if (near) score += Math.min(4, Math.hypot((n.at[0] - near[0]) * Math.cos(near[1] * Math.PI / 180), n.at[1] - near[1]) * 20);
    hits.push([score, n]);
  }
  // A long street is listed once, at its best match.
  const streets = new Set();
  return hits.sort((a, b) => a[0] - b[0]).map((h) => h[1])
    .filter((n) => n.kind !== 'Street' || (!streets.has(n.name) && streets.add(n.name))).slice(0, limit);
}
