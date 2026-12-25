// Finds walking routes on the roads and paths inside map tiles.
//
// Tiles hold drawings, not a road network. Lines are slightly simplified, cut
// at tile edges and overlap there, so two streets that meet may not share a
// point. The network is rebuilt here: lines at the same level are joined where
// they cross or touch, and the end of any line is joined to whatever it touches.
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { DETAIL_ZOOM, tileLat, tileLon, tileX, tileY } from './geo.js';

const UNITS = 4096; // per tile; about 0.6 m each at the equator
const TOUCH = 1.6;
const CELL = 64;
const NO_WALK = /^(motorway|rail|transit|raceway|ferry|aerialway|busway|bus_guideway|bridge)$|_construction$/;
const STEPS = 1.25, BUSY = 1.35;

function pace(p) {
  if (NO_WALK.test(p.class)) return 0;
  if (p.foot === 'no' || p.foot === 'private' || (p.access === 'no' && !p.foot)) return 0;
  if (p.subclass === 'steps') return STEPS;
  if (p.class === 'trunk' || p.class === 'primary') return BUSY;
  if (p.class === 'secondary') return 1.15;
  if (p.class === 'path') return 1;
  return 1.05;
}

function levelOf(p) {
  if (Number.isFinite(Number(p.layer)) && p.layer !== undefined && Number(p.layer) !== 0) return Number(p.layer);
  return p.brunnel === 'bridge' ? 1 : p.brunnel === 'tunnel' ? -1 : 0;
}

// tiles: [{ x, y, data }] at the detail zoom.
export function readLines(tiles) {
  const lines = [];
  for (const { x, y, data } of tiles) {
    if (!data.byteLength) continue;
    const layer = new VectorTile(new PbfReader(new Uint8Array(data))).layers.transportation;
    if (!layer) continue;
    const k = UNITS / layer.extent;
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i);
      if (f.type === 1) continue;
      const cost = pace(f.properties);
      if (!cost) continue;
      const level = levelOf(f.properties);
      // A walk never starts or ends on these just because they are closest: the
      // point is usually in the street above, or outside the building.
      const hidden = level < 0 || f.properties.indoor === 1 || f.properties.subclass === 'corridor';
      for (const part of f.loadGeometry()) {
        lines.push({ cost, level, hidden, pts: part.map((p) => [x * UNITS + p.x * k, y * UNITS + p.y * k]) });
      }
    }
  }
  return lines;
}

export function buildNetwork(lines) {
  const xs = [], ys = [], nodeAt = new Map();
  let ox = Infinity, oy = Infinity;
  for (const l of lines) for (const [x, y] of l.pts) { ox = Math.min(ox, x); oy = Math.min(oy, y); }
  const addNode = (x, y) => { xs.push(x); ys.push(y); return xs.length - 1; };
  const nodeFor = (x, y) => {
    const key = Math.round(x - ox) * 67108864 + Math.round(y - oy);
    let n = nodeAt.get(key);
    if (n === undefined) nodeAt.set(key, n = addNode(x, y));
    return n;
  };

  // Segments, and the grid cells they pass through.
  const sa = [], sb = [], sCost = [], sLevel = [], sHidden = [], isEnd = [], levels = [];
  const grid = new Map();
  const cellOf = (x, y) => Math.floor((x - ox) / CELL) * 4194304 + Math.floor((y - oy) / CELL);
  for (const l of lines) {
    let prev = -1, first = -1;
    for (const [x, y] of l.pts) {
      const n = nodeFor(x, y);
      if (n === prev) continue;
      if (first < 0) first = n;
      (levels[n] ||= new Set()).add(l.level);
      if (prev >= 0) {
        const s = sa.length;
        sa.push(prev); sb.push(n); sCost.push(l.cost); sLevel.push(l.level); sHidden.push(l.hidden ? 1 : 0);
        cover(s, xs[prev], ys[prev], xs[n], ys[n]);
      }
      prev = n;
    }
    if (prev >= 0) isEnd[first] = isEnd[prev] = true;
  }
  function cover(s, x0, y0, x1, y1) {
    if (x0 > x1) [x0, y0, x1, y1] = [x1, y1, x0, y0];
    const c0 = Math.floor((x0 - TOUCH - ox) / CELL), c1 = Math.floor((x1 + TOUCH - ox) / CELL);
    for (let c = c0; c <= c1; c++) {
      // The part of the segment inside this column, with room to touch.
      const l = Math.max(x0, ox + c * CELL - TOUCH), r = Math.min(x1, ox + (c + 1) * CELL + TOUCH);
      const slope = x1 > x0 ? (y1 - y0) / (x1 - x0) : 0;
      const ya = x1 > x0 ? y0 + (l - x0) * slope : y0, yb = x1 > x0 ? y0 + (r - x0) * slope : y1;
      const r0 = Math.floor((Math.min(ya, yb) - TOUCH - oy) / CELL), r1 = Math.floor((Math.max(ya, yb) + TOUCH - oy) / CELL);
      for (let q = r0; q <= r1; q++) {
        const key = c * 4194304 + q, list = grid.get(key);
        if (list) list.push(s); else grid.set(key, [s]);
      }
    }
  }

  const splits = new Map();
  const split = (s, t, n) => { const l = splits.get(s); if (l) l.push([t, n]); else splits.set(s, [[t, n]]); };

  // Points that touch a segment.
  const count = xs.length;
  for (let n = 0; n < count; n++) {
    const list = grid.get(cellOf(xs[n], ys[n]));
    if (!list) continue;
    for (const s of list) {
      const a = sa[s], b = sb[s];
      if (a === n || b === n) continue;
      if (!isEnd[n] && !levels[n].has(sLevel[s])) continue;
      const dx = xs[b] - xs[a], dy = ys[b] - ys[a];
      const t = ((xs[n] - xs[a]) * dx + (ys[n] - ys[a]) * dy) / (dx * dx + dy * dy);
      const c = Math.max(0, Math.min(1, t));
      if (Math.hypot(xs[a] + c * dx - xs[n], ys[a] + c * dy - ys[n]) <= TOUCH) split(s, c, n);
    }
  }
  // Segments at the same level that cross.
  for (const [key, list] of grid) {
    for (let i = 0; i < list.length; i++) {
      const s = list[i], a = sa[s], b = sb[s], ax = xs[a], ay = ys[a], dx = xs[b] - ax, dy = ys[b] - ay;
      for (let j = i + 1; j < list.length; j++) {
        const u = list[j], c = sa[u], d = sb[u];
        if (sLevel[s] !== sLevel[u] || a === c || a === d || b === c || b === d) continue;
        const ex = xs[d] - xs[c], ey = ys[d] - ys[c], det = dx * ey - dy * ex;
        if (!det) continue;
        const t = ((xs[c] - ax) * ey - (ys[c] - ay) * ex) / det;
        const v = ((xs[c] - ax) * dy - (ys[c] - ay) * dx) / det;
        if (t <= 0 || t >= 1 || v <= 0 || v >= 1) continue;
        const px = ax + t * dx, py = ay + t * dy;
        if (cellOf(px, py) !== key) continue; // counted once, in the cell that holds it
        const n = addNode(px, py);
        split(s, t, n); split(u, v, n);
      }
    }
  }

  const ea = [], eb = [], eCost = [], eHidden = [];
  const metre = 40075016.686 * Math.cos(tileLat((lines.length ? ys[0] : 0) / UNITS, DETAIL_ZOOM) * Math.PI / 180) / (2 ** DETAIL_ZOOM * UNITS);
  const edge = (a, b, cost, hidden) => {
    if (a === b) return;
    ea.push(a); eb.push(b); eHidden.push(hidden);
    eCost.push(Math.hypot(xs[a] - xs[b], ys[a] - ys[b]) * metre * cost);
  };
  for (let s = 0; s < sa.length; s++) {
    const mid = splits.get(s);
    let from = sa[s];
    if (mid) for (const [, n] of mid.sort((p, q) => p[0] - q[0])) { edge(from, n, sCost[s], sHidden[s]); from = n; }
    edge(from, sb[s], sCost[s], sHidden[s]);
  }

  // Neighbours of each node, and which nodes hang together.
  const start = new Uint32Array(xs.length + 1), group = new Int32Array(xs.length).map((_, i) => i);
  const root = (i) => { while (group[i] !== i) i = group[i] = group[group[i]]; return i; };
  for (let e = 0; e < ea.length; e++) { start[ea[e] + 1]++; start[eb[e] + 1]++; group[root(ea[e])] = root(eb[e]); }
  for (let i = 0; i < xs.length; i++) start[i + 1] += start[i];
  const fill = start.slice(), links = new Uint32Array(ea.length * 2);
  for (let e = 0; e < ea.length; e++) { links[fill[ea[e]]++] = e; links[fill[eb[e]]++] = e; }
  for (let i = 0; i < xs.length; i++) group[i] = root(i);
  return { xs, ys, ea, eb, eCost, eHidden, start, links, group, metre };
}

// The closest edge to a point, for every separate piece of the network.
function nearest(net, x, y, reach, hidden) {
  const { xs, ys, ea, eb, eHidden, group } = net, best = new Map();
  for (let e = 0; e < ea.length; e++) {
    if (eHidden[e] && !hidden) continue;
    const ax = xs[ea[e]], ay = ys[ea[e]], dx = xs[eb[e]] - ax, dy = ys[eb[e]] - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    const px = ax + t * dx, py = ay + t * dy, d = Math.hypot(px - x, py - y);
    if (d > reach) continue;
    const g = group[ea[e]], b = best.get(g);
    if (!b || d < b.d) best.set(g, { d, e, t, x: px, y: py });
  }
  return best;
}

// Returns { line, metres } or null when no walkable way joins the two points.
export function findRoute(net, from, to, reachMetres = 600) {
  const unit = (p) => [tileX(p[0], DETAIL_ZOOM) * UNITS, tileY(p[1], DETAIL_ZOOM) * UNITS];
  const [fx, fy] = unit(from), [tx, ty] = unit(to), reach = reachMetres / net.metre;
  let S, T, best = Infinity;
  for (const hidden of [false, true]) {
    if (S) break;
    const starts = nearest(net, fx, fy, reach, hidden), ends = nearest(net, tx, ty, reach, hidden);
    for (const [g, s] of starts) {
      const t = ends.get(g);
      if (t && s.d + t.d < best) { best = s.d + t.d; S = s; T = t; }
    }
  }
  if (!S) return null;

  const { xs, ys, ea, eb, eCost, start, links, metre } = net;
  const N = xs.length, cost = new Float64Array(N).fill(Infinity), via = new Int32Array(N).fill(-1), done = new Uint8Array(N);
  const ahead = (n) => Math.hypot(xs[n] - T.x, ys[n] - T.y) * metre;
  const heap = [];
  const push = (n, f) => {
    let i = heap.push([f, n]) - 1;
    for (let p; i && heap[p = (i - 1) >> 1][0] > heap[i][0]; i = p) [heap[p], heap[i]] = [heap[i], heap[p]];
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ;) {
        let c = 2 * i + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
        if (heap[c][0] >= heap[i][0]) break;
        [heap[c], heap[i]] = [heap[i], heap[c]]; i = c;
      }
    }
    return top[1];
  };
  const seed = (n, c) => { if (c < cost[n]) { cost[n] = c; push(n, c + ahead(n)); } };
  let total = S.e === T.e ? Math.abs(S.t - T.t) * eCost[S.e] : Infinity, last = -1;
  seed(ea[S.e], S.t * eCost[S.e]);
  seed(eb[S.e], (1 - S.t) * eCost[S.e]);
  while (heap.length && heap[0][0] < total) {
    const n = pop();
    if (done[n]) continue;
    done[n] = 1;
    if (n === ea[T.e] || n === eb[T.e]) {
      const c = cost[n] + (n === ea[T.e] ? T.t : 1 - T.t) * eCost[T.e];
      if (c < total) { total = c; last = n; }
    }
    for (let i = start[n]; i < start[n + 1]; i++) {
      const e = links[i], m = ea[e] === n ? eb[e] : ea[e], c = cost[n] + eCost[e];
      if (c < cost[m]) { cost[m] = c; via[m] = e; push(m, c + ahead(m)); }
    }
  }
  if (total === Infinity) return null;
  const pts = [[T.x, T.y]];
  for (let n = last; n >= 0;) {
    pts.push([xs[n], ys[n]]);
    const e = via[n];
    if (e < 0) break;
    n = ea[e] === n ? eb[e] : ea[e];
  }
  pts.push([S.x, S.y]);
  pts.reverse();
  let units = S.d + T.d;
  for (let i = 1; i < pts.length; i++) units += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  const line = pts.map(([x, y]) => [tileLon(x / UNITS, DETAIL_ZOOM), tileLat(y / UNITS, DETAIL_ZOOM)]);
  return { line: [from, ...line, to], metres: units * metre };
}

// The tiles near the straight line between two points.
export function corridor(from, to, margin) {
  const z = DETAIL_ZOOM, size = 40075016.686 * Math.cos(from[1] * Math.PI / 180) / 2 ** z, m = margin / size;
  const ax = tileX(from[0], z), ay = tileY(from[1], z), bx = tileX(to[0], z), by = tileY(to[1], z);
  const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy || 1, out = [];
  for (let x = Math.floor(Math.min(ax, bx) - m); x <= Math.max(ax, bx) + m; x++) {
    for (let y = Math.floor(Math.min(ay, by) - m); y <= Math.max(ay, by) + m; y++) {
      const t = Math.max(0, Math.min(1, ((x + .5 - ax) * dx + (y + .5 - ay) * dy) / len2));
      const gapX = Math.abs(ax + t * dx - x - .5) - .5, gapY = Math.abs(ay + t * dy - y - .5) - .5;
      if (Math.max(gapX, gapY) <= m) out.push({ x, y, key: `${z}/${x}/${y}` });
    }
  }
  return out;
}
