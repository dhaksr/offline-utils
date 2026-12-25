// A made-up city as map tiles, in the same layout as the real ones, so that
// tests need no internet. Streets run every 200 m around 103.85, 1.30.
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';

export const CENTRE = [103.85, 1.30];
const M = 1 / 111320;
export const at = (east, north) => [CENTRE[0] + east * M, CENTRE[1] + north * M];

const line = (properties, ...pts) => ({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates: pts.map((p) => at(...p)) } });
const point = (properties, e, n) => ({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: at(e, n) } });
const box = (properties, e0, n0, e1, n1) => ({ type: 'Feature', properties, geometry: { type: 'Polygon', coordinates: [[at(e0, n0), at(e1, n0), at(e1, n1), at(e0, n1), at(e0, n0)]] } });

const roads = [], names = [], buildings = [];
const R = 3000;
for (let i = -R; i <= R; i += 200) {
  // A river runs along north = 100 with one footbridge at east = 0.
  roads.push(line({ class: 'minor' }, [-R, i], [R, i]));
  roads.push(line({ class: 'minor' }, [i, -R], [i, 0]), line({ class: 'minor' }, [i, 200], [i, R]));
  names.push(line({ class: 'minor', name: `Test Street ${i}`, 'name:latin': `Test Street ${i}` }, [-R, i], [R, i]));
}
roads.push(line({ class: 'path', subclass: 'footway', brunnel: 'bridge' }, [0, 0], [0, 200]));
roads.push(line({ class: 'motorway', brunnel: 'bridge', layer: 1 }, [-R, 90], [R, 90]));
for (let e = -1000; e < 1000; e += 200) for (let n = -1000; n < 0; n += 200) buildings.push(box({ render_height: 10 }, e + 40, n + 40, e + 160, n + 160));

const LAYERS = {
  water: [box({ class: 'river' }, -R, 60, R, 140)],
  landuse: [box({ class: 'residential' }, -R, -R, R, 0)],
  park: [box({ class: 'park', name: 'Green Park' }, 400, 400, 800, 800), point({ class: 'park', name: 'Green Park', 'name:latin': 'Green Park' }, 600, 600)],
  building: buildings,
  transportation: roads,
  transportation_name: names,
  place: [point({ class: 'city', name: 'Testville', 'name:latin': 'Testville', rank: 1 }, 0, 0)],
  poi: [
    point({ class: 'lodging', subclass: 'hotel', name: '海滨酒店', 'name:latin': 'Harbour Hôtel', 'name:nonlatin': '海滨酒店', rank: 1 }, 600, 500),
    point({ class: 'railway', subclass: 'station', name: 'Central Station', 'name:latin': 'Central Station', rank: 1 }, -400, -200),
    point({ class: 'cafe', subclass: 'cafe', name: '<b>Bold</b> Café', 'name:latin': '<b>Bold</b> Café', rank: 9 }, 200, -210)
  ]
};
const index = Object.fromEntries(Object.entries(LAYERS).map(([name, features]) => [name,
  geojsonvt({ type: 'FeatureCollection', features }, { maxZoom: 14, indexMaxZoom: 5, extent: 4096, buffer: 64, tolerance: 1 })]));

export function cityTile(z, x, y) {
  const layers = {};
  for (const [name, i] of Object.entries(index)) { const t = i.getTile(z, x, y); if (t) layers[name] = t; }
  return Buffer.from(vtpbf.fromGeojsonVt(layers, { version: 2, extent: 4096 }));
}
