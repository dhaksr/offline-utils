// Map arithmetic. Points are [longitude, latitude].
export const DETAIL_ZOOM = 14;
const RAD = Math.PI / 180;
const EARTH = 6371008.8;

export const tileX = (lon, z) => (lon + 180) / 360 * 2 ** z;
export const tileY = (lat, z) => {
  const s = Math.sin(Math.max(-85.05, Math.min(85.05, lat)) * RAD);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 2 ** z;
};
export const tileLon = (x, z) => x / 2 ** z * 360 - 180;
export const tileLat = (y, z) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / 2 ** z))) / RAD;

export function distance(a, b) {
  const dLat = (b[1] - a[1]) * RAD, dLon = (b[0] - a[0]) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function bearing(a, b) {
  const dLon = (b[0] - a[0]) * RAD, la = a[1] * RAD, lb = b[1] * RAD;
  const y = Math.sin(dLon) * Math.cos(lb);
  const x = Math.cos(la) * Math.sin(lb) - Math.sin(la) * Math.cos(lb) * Math.cos(dLon);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

const WINDS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
export const compass = (deg) => WINDS[Math.round(deg / 45) % 8];

export function formatDistance(m) {
  if (m < 10) return 'less than 10 m';
  if (m < 995) return `${Math.round(m / 10) * 10} m`;
  return `${(m / 1000).toFixed(m < 9950 ? 1 : 0)} km`;
}

// While moving, small steps show that the number is alive.
export const formatLeft = (m) => (m < 995 || m >= 99500 ? formatDistance(m) : `${(m / 1000).toFixed(m < 9995 ? 2 : 1)} km`);

export const formatWalk = (m) => formatTime(m / 1.25); // 4.5 km/h

export function formatTime(seconds) {
  const min = Math.max(1, Math.round(seconds / 60));
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}

export const inBox = ([lon, lat], [w, s, e, n]) => lon >= w && lon <= e && lat >= s && lat <= n;

function range(box, z) {
  const top = 2 ** z - 1;
  const clamp = (v) => Math.max(0, Math.min(top, Math.floor(v)));
  return [clamp(tileX(box[0], z)), clamp(tileY(box[3], z)), clamp(tileX(box[2], z)), clamp(tileY(box[1], z))];
}

export function countTiles(box, z) {
  const [x0, y0, x1, y1] = range(box, z);
  return (x1 - x0 + 1) * (y1 - y0 + 1);
}

// Every tile an area needs: the overview first, then the detail from the
// middle outwards, so that a download cut short is still useful.
export function areaTiles(box) {
  const all = [];
  for (let z = 0; z <= DETAIL_ZOOM; z++) {
    const [x0, y0, x1, y1] = range(box, z);
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, row = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) row.push({ z, x, y, d: Math.hypot(x - mx, y - my) });
    row.sort((a, b) => a.d - b.d);
    for (const t of row) all.push(`${z}/${t.x}/${t.y}`);
  }
  return all;
}

// How far along a line the nearest point is, and how far away from it.
export function alongLine(line, p) {
  const kx = Math.cos(p[1] * RAD) * EARTH * RAD, ky = EARTH * RAD;
  let done = 0, best = { off: Infinity, done: 0 };
  for (let i = 1; i < line.length; i++) {
    const ax = (line[i - 1][0] - p[0]) * kx, ay = (line[i - 1][1] - p[1]) * ky;
    const dx = (line[i][0] - line[i - 1][0]) * kx, dy = (line[i][1] - line[i - 1][1]) * ky;
    const len = Math.hypot(dx, dy);
    const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (len * len))) : 0;
    const off = Math.hypot(ax + t * dx, ay + t * dy);
    if (off < best.off) best = { off, done: done + t * len };
    done += len;
  }
  return { ...best, left: done - best.done, total: done };
}
