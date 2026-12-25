import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alongLine, areaTiles, bearing, compass, distance, formatDistance, formatWalk } from '../src/map/geo.js';
import { estimate, MAX_TILES } from '../src/map/download.js';
import { collectNames, searchNames } from '../src/map/names.js';
import { buildNetwork, corridor, findRoute, readLines } from '../src/map/router.js';
import { at, cityTile } from './city.js';

const route = (from, to, margin = 700) => findRoute(buildNetwork(readLines(corridor(from, to, margin).map((t) => ({ ...t, data: cityTile(14, t.x, t.y) })))), from, to);
const near = (value, want, slack) => assert.ok(Math.abs(value - want) <= slack, `${value} should be about ${want}`);
// Plain networks in tile units, close to the equator (0.597 m each).
const net = (...lines) => buildNetwork(lines.map(([level, ...pts]) => ({ level, cost: 1, pts: pts.map(([x, y]) => [x + 8192 * 4096, y + 8192 * 4096]) })));
const pt = (x, y) => [(x / 4096 / 16384) * 360, -(y / 4096 / 16384) * 360];
const metres = (n, a, b) => findRoute(n, pt(...a), pt(...b), 30)?.metres;

test('walks round the blocks', () => near(route(at(-400, -400), at(400, -800)).metres, 1200, 15));
test('crosses the river only on the footbridge, never on the motorway', () => {
  const r = route(at(600, 0), at(600, 200));
  near(r.metres, 1400, 15);
  assert.ok(r.line.some((p) => distance(p, at(0, 0)) < 5));
});
test('joins streets across many tiles', () => near(route(at(-2800, -2800), at(2800, -200)).metres, 8200, 60));
test('a point in the middle of a block starts on the nearest street', () => near(route(at(100, -80), at(100, -400)).metres, 80 + 200 + 400, 15));
test('both ends on one street', () => near(route(at(20, -200), at(170, -200)).metres, 150, 3));
test('nothing walkable nearby', () => assert.equal(route(at(9000, 9000), at(9500, 9000)), null));

test('a walk does not start in a tunnel or a building when a street is near', () => {
  const lines = (hidden) => buildNetwork([[hidden, [0, 0], [500, 0]], [false, [0, 20], [500, 20]], [false, [0, 0], [0, 20]]].map(([h, ...pts]) => ({ level: 0, cost: 1, hidden: h, pts: pts.map(([x, y]) => [x + 8192 * 4096, y + 8192 * 4096]) })));
  near(findRoute(lines(false), pt(200, 5), pt(400, 5)).line[1][1], pt(0, 0)[1], 1e-7);
  near(findRoute(lines(true), pt(200, 5), pt(400, 5)).line[1][1], pt(0, 20)[1], 1e-7);
});

test('streets that cross at one level are joined', () => near(metres(net([0, [0, 100], [200, 100]], [0, [100, 0], [100, 200]]), [0, 100], [100, 0]), 200 * .597, 1));
test('a bridge is not joined to the road under it', () => assert.equal(metres(net([0, [0, 100], [200, 100]], [1, [100, 0], [100, 200]]), [0, 100], [100, 0]), undefined));
test('the end of a bridge is joined to the road it lands on', () => near(metres(net([0, [0, 100], [200, 100]], [1, [100, 0], [100, 99]]), [0, 100], [100, 0]), 200 * .597, 2));
test('an end that just misses a line is joined, one further off is not', () => {
  assert.ok(metres(net([0, [0, 0], [500, 0]], [0, [250, 1], [250, 300]]), [0, 0], [250, 300]));
  assert.equal(metres(net([0, [0, 0], [500, 0]], [0, [250, 6], [250, 300]]), [0, 0], [250, 300]), undefined);
});
test('long steep lines are joined too', () => assert.ok(metres(net([0, [0, 0], [3000, 4000]], [0, [1500, 2000], [1600, 1000]]), [0, 0], [1600, 1000])));

test('distances, directions and words', () => {
  near(distance([0, 0], [0, 1]), 111195, 5);
  assert.equal(compass(bearing([0, 0], [1, 1])), 'north-east');
  assert.equal(compass(bearing([0, 0], [-.01, 1])), 'north');
  assert.deepEqual([4, 996, 1240, 12400].map(formatDistance), ['less than 10 m', '1.0 km', '1.2 km', '12 km']);
  assert.deepEqual([20, 750, 6000].map(formatWalk), ['1 min', '10 min', '1 h 20 min']);
});
test('progress along a route', () => {
  const r = alongLine([at(0, 0), at(100, 0), at(100, 100)], at(105, 50));
  near(r.off, 5, .3); near(r.left, 50, .5); near(r.total, 200, .7);
});
test('area tiles are unique, ordered, and within the server’s limits', () => {
  const box = [103.6, 1.2, 104.05, 1.48], list = areaTiles(box);
  assert.equal(new Set(list).size, list.length);
  assert.equal(list[0], '0/0/0');
  assert.equal(list.length, estimate(box).tiles);
  assert.equal(estimate(box).tooBig, false);
  assert.equal(estimate([100, 0, 105, 5]).tooBig, true);
  assert.ok(list.length < MAX_TILES);
});
test('names are found without accents, once each, nearest first', () => {
  const found = new Map();
  for (const t of corridor(at(-900, -900), at(900, 900), 500)) collectNames(found, { z: 14, ...t, data: cityTile(14, t.x, t.y) });
  const list = [...found.values()];
  const [hotel, ...rest] = searchNames(list, 'harbour hotel');
  assert.equal(hotel.name, 'Harbour Hôtel');
  assert.equal(hotel.local, '海滨酒店');
  assert.equal(rest.length, 0);
  near(distance(hotel.at, at(600, 500)), 0, 2);
  assert.equal(searchNames(list, '海滨')[0], hotel);
  assert.ok(searchNames(list, 'test street 200').length >= 1);
  assert.deepEqual(searchNames(list, '  '), []);
});
