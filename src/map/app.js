import * as maplibre from './maplibre-gl.mjs';
import { canVibrate, prepareSound, ring, stopRinging } from './alarm.js';
import { alongLine, bearing, compass, distance, formatDistance, formatLeft, formatTime, formatWalk, inBox } from './geo.js';
import { download, estimate, removeArea } from './download.js';
import { fold, kindOf, titleOf } from './names.js';
import { here, onPosition, startFacing, startPosition } from './position.js';
import * as store from './store.js';
import { mapStyle } from './style.js';
import { forgetFailure, looksOnline, tile } from './tiles.js';
import { Trip } from './trip.js';
import { $, button, el, icon, megabytes, toast } from './ui.js';

const CROSS = 'm6 6 12 12M18 6 6 18';
const STAR = 'm12 3 2.800 5.700 6.200.9-4.500 4.400 1.100 6.200-5.600-2.900-5.600 2.900 1.100-6.200L3 9.600l6.200-.9z';
const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const SINGAPORE = [103.6, 1.2, 104.05, 1.48];

// ---------- background worker ----------
const worker = new Worker(new URL('worker.js', import.meta.url), { type: 'module' });
const waiting = new Map();
let asked = 0;
worker.onmessage = ({ data }) => {
  const w = waiting.get(data.n);
  waiting.delete(data.n);
  if (data.error) w?.fail(new Error(data.error)); else w?.ok(data.result);
};
worker.onerror = () => { for (const w of waiting.values()) w.fail(new Error('Something went wrong')); waiting.clear(); };
const ask = (job, args) => new Promise((ok, fail) => { waiting.set(++asked, { ok, fail }); worker.postMessage({ n: asked, job, args }); });

// ---------- map ----------
const dark = matchMedia('(prefers-color-scheme: dark)');
const base = new URL('./', location.href).href;
maplibre.setWorkerUrl(new URL('maplibre-gl-worker.mjs', import.meta.url).href);
maplibre.addProtocol('saved', async ({ url }, stop) => ({ data: await tile(url.slice('saved://'.length), stop.signal) }));

let areas = [], places = [], mode = null, target = null, route = null, saving = null, follow = false;
const view = (() => { try { return JSON.parse(localStorage.getItem('offline-map-view')); } catch { return null; } })();
const canvas = document.createElement('canvas');
if (!canvas.getContext('webgl2')) {
  document.body.replaceChildren(el('p', { class: 'stop' }, 'This browser can’t draw the map. Update it, or turn on graphics acceleration (WebGL) in its settings, and open this page again.'));
  document.documentElement.dataset.ready = 'no';
  throw new Error('WebGL2 is missing');
}
const map = new maplibre.Map({
  container: 'map', style: mapStyle(dark.matches, base), attributionControl: false,
  center: view?.center || [103.82, 1.352], zoom: view?.zoom ?? 10.3, minZoom: 1, maxZoom: 19.5, maxPitch: 0, pitchWithRotate: false,
  localIdeographFontFamily: 'system-ui, "PingFang SC", "Hiragino Sans", "Noto Sans CJK SC", sans-serif'
});
map.touchPitch?.disable();
map.addControl(new maplibre.AttributionControl({ compact: true }), 'bottom-left');
map.addControl(new maplibre.ScaleControl({ maxWidth: 90 }), 'bottom-left');
map.on('error', (e) => { if (!/Not saved|Abort|fetch|load failed|network/i.test(String(e.error?.message))) console.warn(e.error); });
map.once('idle', () => document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'));

function drawRoute() {
  if (!map.getSource('route')) {
    map.addSource('route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    const before = map.getLayer('number') ? 'number' : undefined;
    const layout = { 'line-cap': 'round', 'line-join': 'round' };
    map.addLayer({ id: 'route-edge', type: 'line', source: 'route', layout, paint: { 'line-color': '#fff', 'line-width': 10 } }, before);
    map.addLayer({ id: 'route', type: 'line', source: 'route', layout, paint: { 'line-color': '#1a73e8', 'line-width': 6 } }, before);
  }
  map.getSource('route').setData(route?.line
    ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: route.line } }
    : { type: 'FeatureCollection', features: [] });
}
map.on('style.load', drawRoute);
dark.addEventListener('change', () => map.setStyle(mapStyle(dark.matches, base), { diff: false }));

// Put the page's furniture where the map needs to know about it.
const dock = new ResizeObserver(() => {
  document.documentElement.style.setProperty('--dock', `${$('bottom').offsetHeight}px`);
  if (mode === 'save') placeFrame();
});
dock.observe($('bottom'));

const room = () => (innerHeight < 480
  ? { top: 50, left: $('bottom').offsetWidth + 30, right: 60, bottom: 30 }
  : { top: 130, left: 40, right: 60, bottom: Math.min($('bottom').offsetHeight + 40, innerHeight / 2) });
const boxOf = (points) => points.reduce(([w, s, e, n], [x, y]) => [Math.min(w, x), Math.min(s, y), Math.max(e, x), Math.max(n, y)], [180, 90, -180, -90]);
const fit = ([w, s, e, n], more = {}) => map.fitBounds([[w, s], [e, n]], { padding: room(), maxZoom: 17, duration: 700, ...more });

// ---------- online or not ----------
function refreshTiles() {
  forgetFailure();
  map.getSource('osm')?.setTiles([`saved://{z}/{x}/{y}`]);
}
addEventListener('online', () => { refreshTiles(); showCoverage(); });
addEventListener('offline', showCoverage);

const savedHere = (p) => areas.find((a) => a.done && inBox(p, a.box));
function showCoverage() {
  const chip = $('coverage'), c = map.getCenter().toArray();
  const saved = savedHere(c);
  chip.hidden = !!mode || !$('results').hidden || map.getZoom() < 9;
  chip.className = saved ? 'yes' : '';
  if (saved) chip.replaceChildren('✓ Saved for offline');
  else if (navigator.onLine === false) chip.replaceChildren('Not saved. Connect to Wi-Fi to save it.');
  else chip.replaceChildren('Not saved for offline. ', el('b', {}, 'Save this area'));
}
$('coverage').addEventListener('click', () => { if (savedHere(map.getCenter().toArray())) openAreas(); else startSave(); });
map.on('moveend', () => {
  const c = map.getCenter();
  try { localStorage.setItem('offline-map-view', JSON.stringify({ center: [c.lng, c.lat], zoom: map.getZoom() })); } catch { /* private window */ }
  showCoverage();
});
map.on('rotate', () => { $('north').hidden = Math.abs(map.getBearing()) < 1; $('north').firstElementChild.style.transform = `rotate(${-map.getBearing()}deg)`; });
$('north').addEventListener('click', () => map.easeTo({ bearing: 0 }));
$('zoom-in').addEventListener('click', () => map.zoomIn());
$('zoom-out').addEventListener('click', () => map.zoomOut());

// ---------- the card at the bottom ----------
function setCard(next, ...children) {
  mode = next;
  $('card').hidden = !next;
  $('card').replaceChildren(...children.filter(Boolean));
  $('card').scrollTop = 0;
  $('bar').hidden = next === 'save' || next === 'download';
  $('frame').hidden = next !== 'save';
  document.body.classList.toggle('saving', next === 'save');
  $('side').hidden = next === 'save' || next === 'download';
  $('search').hidden = next === 'save' || next === 'download';
  showCoverage();
}
const heading = (title, close, local) => el('div', { class: 'top' },
  el('div', {}, el('h2', {}, title), local && el('p', {}, local)),
  close && el('button', { type: 'button', class: 'x', 'aria-label': 'Close', onclick: close }, icon(CROSS)));

// ---------- my position ----------
const dot = el('div', { class: 'me', role: 'img', 'aria-label': 'You are here' });
const meMarker = new maplibre.Marker({ element: dot, rotationAlignment: 'map' });
let ringAt = '';

function drawMe() {
  if (!here.at) return;
  meMarker.setLngLat(here.at).addTo(map);
  dot.classList.toggle('old', Date.now() - here.time > 60000 || here.state !== 'on');
  dot.classList.toggle('facing', here.facing !== undefined);
  if (here.facing !== undefined) dot.style.setProperty('--facing', `${here.facing}deg`);
  const key = `${here.at}|${Math.round(here.accuracy)}`;
  if (key !== ringAt || !map.getSource('ring')) drawRing(key);
}
function drawRing(key) {
  if (!map.isStyleLoaded() && !map.getSource('ring')) return;
  ringAt = key;
  const [lon, lat] = here.at, r = Math.min(here.accuracy, 5000), ring = [];
  for (let i = 0; i <= 48; i++) {
    const a = i / 24 * Math.PI;
    ring.push([lon + r * Math.cos(a) / (111320 * Math.cos(lat * Math.PI / 180)), lat + r * Math.sin(a) / 110574]);
  }
  const data = { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } };
  if (map.getSource('ring')) map.getSource('ring').setData(data);
  else {
    map.addSource('ring', { type: 'geojson', data });
    map.addLayer({ id: 'ring', type: 'fill', source: 'ring', paint: { 'fill-color': '#1a73e8', 'fill-opacity': .14 } });
  }
}
map.on('idle', drawMe);
setInterval(drawMe, 15000);

function showLocate() {
  const b = $('locate'), busy = here.state === 'finding';
  b.classList.toggle('busy', busy);
  b.classList.toggle('on', follow && here.state === 'on');
  b.classList.toggle('quiet', here.state === 'on');
  b.lastElementChild.textContent = busy ? 'Finding you…' : 'Where am I?';
  b.setAttribute('aria-label', busy ? 'Finding you' : 'Where am I?');
}
const goToMe = (more = {}) => map.easeTo({ center: here.at, zoom: Math.max(map.getZoom(), 16), duration: 700, ...more });

let wantMe = false;
$('locate').addEventListener('click', () => {
  startFacing();
  follow = true;
  if (here.state === 'on') { goToMe(); showLocate(); return; }
  wantMe = true;
  startPosition();
});
map.on('dragstart', () => { follow = false; showLocate(); });

let toldSlow = false;
onPosition(() => {
  showLocate();
  if (here.state === 'on') {
    toldSlow = false;
    if (wantMe) { wantMe = false; goToMe(); if (!savedHere(here.at) && !looksOnline()) toast('You are outside your saved maps, so only the dot is exact here.'); }
    else if (follow && !map.isMoving()) map.easeTo({ center: here.at, duration: 500 });
    updateRoute();
    if (mode === 'place') refreshPlaceDistance();
    if (mode === 'help') closeHelp();
  } else if (here.state === 'denied' || here.state === 'none') {
    if (wantMe) showLocationHelp();
    if (mode === 'pick') $('card').querySelector('[role=status]').textContent = 'Location is turned off for this map, so it can’t start from where you are.';
    wantMe = false;
    follow = false;
  } else if (here.slow && wantMe && !toldSlow) {
    toldSlow = true;
    toast('Still finding you. Without data this can take a few minutes. Stand outside with a clear view of the sky.', 9000);
  }
  drawMe();
});

const closeHelp = () => { if (route) showRoute(); else setCard(null); };
function showLocationHelp() {
  const lines = isApple ? [
    'Open the iPhone Settings app, then Privacy & Security, then Location Services. Turn it on.',
    'In the same list, tap Safari Websites and choose While Using the App, with Precise Location on.',
    installed ? 'Close this map fully and open it again. If it still can’t find you, open the same address in Safari instead.' : 'Come back here and tap Where am I? again.'
  ] : ['Allow location for this page in your browser’s site settings, and check that location is on for the device.', 'Then tap Where am I? again.'];
  setCard('help', heading('Location is turned off for this map', closeHelp),
    el('ol', {}, lines.map((l) => el('li', {}, l))),
    el('div', { class: 'acts' }, button('Try again', () => { wantMe = true; closeHelp(); startPosition(); }, 'btn go')));
}

// ---------- a chosen place ----------
const pin = new maplibre.Marker({ color: '#b3261e' });
const starMarkers = [];

function drawPlaces() {
  while (starMarkers.length) starMarkers.pop().remove();
  for (const p of places) {
    const star = el('button', { type: 'button', class: 'star', 'aria-label': p.name, onclick: (e) => { e.stopPropagation(); if (mode !== 'save' && mode !== 'download') choose(p); } }, icon(STAR, ''));
    starMarkers.push(new maplibre.Marker({ element: star }).setLngLat(p.at).addTo(map));
  }
}

function placeDistance() {
  if (!here.at || !target) return 'Tap Where am I? to see how far it is.';
  return `${formatDistance(distance(here.at, target.at))} ${compass(bearing(here.at, target.at))} of you`;
}
function refreshPlaceDistance() { const p = $('card').querySelector('.far'); if (p) p.textContent = placeDistance(); }

function choose(place, move = true) {
  closeSearch();
  stopRoute(false);
  target = place;
  if (place.id) pin.remove(); else pin.setLngLat(place.at).addTo(map);
  showPlace();
  follow = false;
  showLocate();
  if (move) map.easeTo({ center: place.at, zoom: Math.max(map.getZoom(), 16), padding: { bottom: 120 }, duration: 700 });
}
function closePlace() { target = null; pin.remove(); setCard(null); }

function showPlace() {
  const saved = target.id && places.some((p) => p.id === target.id);
  setCard('place', heading(target.name, closePlace, [target.local, target.kind].filter(Boolean).join(' · ')),
    el('p', { class: 'far' }, placeDistance()),
    el('div', { class: 'acts' },
      button('Walk here', () => walkTo(target), 'btn go'),
      saved ? button('Rename or delete', editPlace) : button('Save place', savePlace)));
}

async function savePlace() {
  const p = { id: newId(), name: target.name, local: target.local, kind: target.kind, at: target.at, time: Date.now() };
  try { await store.put('places', p.id, p); } catch { toast('This device would not save the place. Its storage may be full.'); return; }
  places.push(p);
  drawPlaces();
  pin.remove();
  target = p;
  editPlace();
}

function editPlace() {
  const p = target;
  const field = el('input', { class: 'field', value: p.name, maxLength: 80, 'aria-label': 'Name of this place', enterKeyHint: 'done' });
  const keep = async () => {
    p.name = field.value.trim() || p.name;
    await store.put('places', p.id, p).catch(() => toast('The new name could not be saved.'));
    drawPlaces();
    if (target === p) showPlace();
  };
  field.addEventListener('keydown', (e) => { if (e.key === 'Enter') keep(); });
  setCard('edit', heading('Saved in My places', keep), field,
    el('div', { class: 'acts' }, button('Done', keep, 'btn go'), button('Delete place', async () => {
      await store.remove('places', p.id);
      places = places.filter((q) => q !== p);
      drawPlaces();
      closePlace();
      toast(`${p.name} deleted`);
    })));
}

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

function featureAt(point) {
  const near = [[point.x - 14, point.y - 14], [point.x + 14, point.y + 14]];
  const layers = ['station', 'station-dot', 'poi-best', 'poi-best-dot', 'poi', 'poi-dot', 'airport', 'suburb', 'town-name', 'city'].filter((l) => map.getLayer(l));
  for (const f of map.queryRenderedFeatures(near, { layers })) {
    const title = titleOf(f.properties);
    if (title && f.geometry.type === 'Point') return { ...title, kind: kindOf(f.sourceLayer, f.properties), at: f.geometry.coordinates.slice() };
  }
  return null;
}
function streetNear(point) {
  const f = map.queryRenderedFeatures([[point.x - 60, point.y - 60], [point.x + 60, point.y + 60]], { layers: ['street'] })[0];
  return f && titleOf(f.properties)?.name;
}

map.on('click', (e) => {
  if (!$('results').hidden || document.activeElement === $('query')) { closeSearch(); return; }
  if (mode === 'pick') { const at = e.lngLat.toArray(); walkTo(target, at); return; }
  if (mode === 'save' || mode === 'download' || mode === 'edit' || mode === 'route') return;
  const found = featureAt(e.point);
  if (found) choose(found, false);
  else if (mode) { if (mode === 'place') closePlace(); else setCard(null); }
  else if (map.getZoom() >= 13) {
    const street = streetNear(e.point);
    choose({ name: street ? `Near ${street}` : 'Dropped pin', at: e.lngLat.toArray() }, false);
  }
});

// ---------- walking ----------
// route: { to, line, metres, why, start }. Without a line the way isn't known, and
// the straight distance is shown. With a start it is a plan from a picked point,
// which turns into a live trip as soon as the phone knows where it is.
const REACH = 25000;
let routeRun = 0, offCount = 0, trip = null, waitingForMe = false, asking = false, askedFrom = null, askedTime = 0;

// Keeping the screen on. An iPhone grants this only during a tap, so it is asked
// for first thing in the tap that starts a trip or a download, and again on any
// later tap if the phone took it back.
let lock = null, wantAwake = false, lockAsked = false;
function keepAwake(on) {
  wantAwake = on;
  if (!on) { lock?.release().catch(() => {}); lock = null; return; }
  if (lock || lockAsked || !navigator.wakeLock || document.visibilityState !== 'visible') return;
  lockAsked = true;
  navigator.wakeLock.request('screen').then((got) => {
    if (!wantAwake) { got.release().catch(() => {}); return; }
    lock = got;
    got.addEventListener('release', () => { if (lock === got) lock = null; showAwake(); });
  }).catch((e) => console.warn('Screen lock:', e?.message)).finally(() => { lockAsked = false; showAwake(); });
}
const wakeAgain = () => { if (wantAwake && !lock) keepAwake(true); };
document.addEventListener('visibilitychange', wakeAgain);
document.addEventListener('click', wakeAgain, true);
function showAwake() {
  const p = $('awake');
  if (p) p.textContent = lock ? 'The screen stays on by itself.' : 'Your phone may turn the screen off. Tap the map to keep it on.';
  $('dark-note').textContent = lock ? 'Don’t press the side button.' : 'The screen may turn off by itself. Hold here, then try again.';
}

const startMarker = new maplibre.Marker({ color: '#1a73e8', scale: .8 });

function pickStart() {
  waitingForMe = true;
  setCard('pick', heading(`Walk to ${target.name}`, () => { waitingForMe = false; keepAwake(false); showPlace(); }),
    el('p', { role: 'status' }, 'Finding you. The route appears as soon as your position is known.'),
    el('p', {}, 'You can also tap the map where you want to start.'));
}

async function walkTo(to, start) {
  prepareSound();
  keepAwake(true);
  waitingForMe = false;
  if (!start && !here.at) {
    if (here.state !== 'finding') { wantMe = false; startPosition(); }
    pickStart();
    return;
  }
  const run = ++routeRun, from = start || here.at;
  let found = { problem: 'far' };
  if (distance(from, to.at) <= REACH) {
    setCard('route', heading(`Walk to ${to.name}`, stopRoute), el('p', { role: 'status' }, 'Finding the way…'));
    try { found = await ask('route', { from, to: to.at }); } catch (e) { console.warn(e); found = { problem: 'none' }; }
    if (run !== routeRun) return;
  }
  if (found.problem && start) {
    keepAwake(false);
    setCard('place', heading(`Walk to ${to.name}`, closePlace), el('p', { class: 'bad' }, WHY[found.problem]),
      el('p', {}, `It is ${formatDistance(distance(from, to.at))} to the ${compass(bearing(from, to.at))} in a straight line.`));
    return;
  }
  route = { to, start, line: found.line, metres: found.metres, why: found.problem };
  drawRouteSafely();
  if (start) startMarker.setLngLat(start).addTo(map); else goLive(from);
  follow = false;
  showLocate();
  fit(boxOf(route.line || [from, to.at]));
  showRoute();
  if (!start) updateRoute();
}

const WHY = {
  far: 'It is more than 25 km away, too far for a walking route.',
  missing: 'Part of the way isn’t saved on this device, so there is no walking route.',
  none: 'The map shows no walkable way there.'
};

function goLive(from) {
  route.start = null;
  startMarker.remove();
  trip = new Trip();
  offCount = 0;
  askedFrom = from;
  askedTime = Date.now();
  keepAwake(true);
}

// Metres left, on the route if there is one.
function metresLeft() {
  if (route.start || !here.at) return route.metres;
  if (!route.line) return distance(here.at, route.to.at);
  const { off, left } = alongLine(route.line, here.at);
  return left + (off > strayed() ? off : 0);
}
const strayed = () => Math.max(40, Math.min(here.accuracy * 1.5, 150));

function progressText() {
  const left = metresLeft();
  if (route.start) return `${formatWalk(left)} · ${formatDistance(left)}`;
  const time = formatTime(trip.secondsFor(left));
  return route.line || trip.fast ? `${time} · ${formatLeft(left)}` : `${formatLeft(left)} ${compass(bearing(here.at, route.to.at))}`;
}

function showRoute() {
  const live = !route.start;
  setCard('route', heading(`${route.line ? 'Walk' : 'Heading'} to ${route.to.name}`, stopRoute),
    el('p', { class: 'big', id: 'left' }, progressText()),
    route.line ? !live && el('p', {}, 'From the point you picked. This follows you once your position is known.')
      : el('p', {}, `${WHY[route.why]} This is the distance in a straight line.`),
    live && el('p', {}, 'Alerts you 500 m before the end, or 1 km if you go faster than walking. It works only while this page is on screen.'),
    live && el('p', { id: 'awake' }),
    el('div', { class: 'acts' }, live && button('Follow me', () => { follow = true; goToMe({ zoom: 17 }); showLocate(); }, 'btn go'),
      live ? button('Dark screen', goDark) : button('Stop', () => stopRoute()),
      live && isApple && button('Alarm for a locked iPhone', openLockedAlarm)));
  showAwake();
}

function updateRoute() {
  if (waitingForMe && mode === 'pick' && target) { walkTo(target); return; }
  if (!route) return;
  if (route.start) {
    if (distance(here.at, route.to.at) > REACH) return;
    goLive(here.at);
    askedTime = 0; // the line starts somewhere else, so ask for a new one now
    offCount = 3;
    showRoute();
  }
  const straight = distance(here.at, route.to.at);
  if (straight < 25 && here.accuracy < 100) {
    const to = route.to;
    stopRoute(false);
    target = to;
    showPlace();
    toast(`You have arrived at ${to.name}`);
    return;
  }
  const near = trip.update(here, metresLeft(), straight);
  if (near !== null) alertNear(near);
  offCount = route.line && alongLine(route.line, here.at).off > strayed() ? offCount + 1 : 0;
  // A few readings in a row away from the line mean a different way was taken.
  if ((offCount >= 3 || !route.line || askedTime === 0) && straight <= REACH) askAgain();
  const text = $('left');
  if (text && route) text.textContent = progressText();
  if (route) $('dark-left').textContent = progressText();
}

// Looks for a new route while the old one stays on screen. One at a time, and
// not on every reading, as a long route takes a phone some seconds.
async function askAgain() {
  const rest = route.line ? 8000 : 20000, step = route.line ? 25 : 200;
  if (asking || (askedTime && (Date.now() - askedTime < rest || distance(askedFrom, here.at) < step))) return;
  const { to } = route, run = routeRun;
  asking = true;
  askedFrom = here.at;
  askedTime = Date.now();
  try {
    const found = await ask('route', { from: here.at, to: to.at });
    if (run !== routeRun || !route) return;
    if (found.problem) { if (route.line) return; route.why = found.problem; } else {
      Object.assign(route, { line: found.line, metres: found.metres, why: undefined });
      drawRouteSafely();
    }
    offCount = 0;
    showRoute();
  } catch (e) { console.warn(e); } finally { asking = false; }
}

function stopRoute(back = true) {
  routeRun++;
  waitingForMe = false;
  const to = route?.to || target;
  route = trip = null;
  drawRouteSafely();
  startMarker.remove();
  keepAwake(false);
  hideAlert();
  $('dark').hidden = true;
  if (back !== false && to) { target = to; showPlace(); }
}
function drawRouteSafely() { if (map.getSource('route')) drawRoute(); }

// ---------- the alert ----------
function showAlert(title, detail) {
  $('alert').replaceChildren(el('div', {}, el('b', {}, title), el('span', {}, detail)), button('OK', hideAlert));
  $('alert').hidden = false;
}
function hideAlert() { stopRinging(); $('alert').hidden = true; }
function alertNear(metres) {
  $('dark').hidden = true;
  showAlert('Almost there', `${formatDistance(metres)} to ${route.to.name}${trip.fast && route.line ? ' in a straight line' : ''}`);
  ring();
}

// A black screen for the pocket: the page stays open, so the alert works, and
// touches do nothing until the text is held.
function goDark() {
  prepareSound();
  keepAwake(true);
  $('dark-left').textContent = progressText();
  $('dark').hidden = false;
}
let holding;
const letGo = () => { clearTimeout(holding); $('dark-hold').classList.remove('held'); };
$('dark-hold').addEventListener('pointerdown', () => { $('dark-hold').classList.add('held'); holding = setTimeout(() => { letGo(); $('dark').hidden = true; }, 900); });
for (const e of ['pointerup', 'pointercancel', 'pointerleave']) $('dark-hold').addEventListener(e, letGo);
$('dark').addEventListener('contextmenu', (e) => e.preventDefault());

// A web page gets no location while an iPhone is locked, but the iPhone's own
// Shortcuts app does. It has to be set up by hand, so this makes it short.
function openLockedAlarm() {
  const { to } = route, spot = to.at.slice().reverse().map((n) => n.toFixed(5)).join(', ');
  const copy = button(`Copy ${spot}`, async () => {
    try { await navigator.clipboard.writeText(spot); copy.textContent = 'Copied'; } catch { toast(`Copying was blocked. Type ${spot} instead.`, 9000); }
  }, 'btn go');
  const steps = (...list) => el('ol', {}, list.map((t) => el('li', {}, t)));
  openSheet('Alarm for a locked iPhone',
    el('p', {}, 'Your iPhone’s own Shortcuts app can ring when you get near, even while locked. Set it while you have internet.'),
    copy, el('a', { class: 'btn link', href: 'shortcuts://' }, 'Open Shortcuts'),
    el('h2', {}, 'The first time'),
    steps('In Shortcuts, tap + to make a new shortcut. Add the action Start Timer, set it to 1 second, and name the shortcut Arrival alarm.',
      'iOS 27: tap Edit, then Automation, then Arrive. Older iOS: open the Automation tab, tap +, then Arrive.',
      'Next to Location, tap Choose. Paste what you copied into the search. If nothing is found, search for the name or address instead.',
      'Pick the place. A map opens with a blue circle around it, and the alarm rings inside that circle. There is no distance to type: drag the blue circle outwards to make it bigger. It starts small, so pinch the map to zoom out first.',
      'iOS 27: turn off Confirm Before Run. Then tap Edit, the Info button, Privacy, and turn on Allow Running When Locked. Older iOS: choose Run Immediately, tap Next, and pick Arrival alarm.',
      'In the Clock app, open Timers and check that When Timer Ends is a loud sound, not Stop Playing.'),
    el('h2', {}, 'Next trips'),
    el('p', {}, 'Copy the new place here, open the same automation, tap its location, and choose the new place. Then check the circle again.'),
    el('h2', {}, 'Size of the circle'),
    el('p', {}, 'Judge it by the map: drag until the edge reaches a street or stop you will pass about 750 m before the end when walking, 1.5 km by bus or car, or 2.5 km by train. An iPhone waits until you are well inside, so these are larger than the distance you want.'),
    el('h2', {}, 'If you see no circle'),
    el('p', {}, 'The circle is only on the map where you choose the place, not in the shortcut or the Clock app. In the automation, tap the location to open that map. If it still isn’t there, choose a stop or shop you pass before your destination as the location instead.'),
    el('h2', {}, 'How far to trust it'),
    el('p', {}, 'It can ring late. Keep Wi-Fi and Location switched on, even without a connection, and try it once near home first. For the exact distance, use Dark screen and don’t lock the phone.'));
}

async function testAlert() {
  prepareSound();
  showAlert('This is the alert', canVibrate ? 'You should hear it and feel it.' : 'You should hear it. This browser can’t vibrate.');
  try { localStorage.setItem('offline-map-heard', 'yes'); } catch { /* private window */ }
  if (!await ring() && !$('alert').hidden) showAlert('No sound', canVibrate ? 'This browser blocked the sound. It can only vibrate.' : 'This browser blocked the sound. Turn the volume up and try again.');
}

// ---------- search ----------
let cities, searchRun = 0;
async function findCities(text) {
  cities ||= await fetch('cities.json').then((r) => r.json()).then((list) => {
    const country = new Intl.DisplayNames(['en'], { type: 'region' });
    return list.map(([name, code, lon, lat, size]) => ({ name, country: country.of(code), at: [lon, lat], size, find: fold(name) }));
  });
  const q = fold(text).trim();
  if (q.length < 2) return [];
  return cities.filter((c) => c.find.startsWith(q) || c.find.includes(' ' + q)).slice(0, 5);
}

async function search() {
  const text = $('query').value, run = ++searchRun;
  $('clear').hidden = !text;
  if (!text.trim()) { $('results').hidden = true; showCoverage(); return; }
  const near = here.at || map.getCenter().toArray();
  const [found, towns] = await Promise.all([
    areas.length ? ask('search', { text, near }).catch(() => []) : [],
    findCities(text).catch(() => [])
  ]);
  if (run !== searchRun) return;
  const q = fold(text);
  const mine = places.filter((p) => fold(p.name).includes(q));
  const item = (title, detail, act) => el('li', {}, el('button', { type: 'button', onclick: act }, title, el('small', {}, detail)));
  const items = [
    ...mine.map((p) => item(p.name, 'My places', () => choose(p))),
    ...found.map((p) => item(p.name, [p.kind, p.local, formatDistance(distance(near, p.at))].filter(Boolean).join(' · '), () => choose({ ...p }))),
    ...towns.map((c) => item(c.name, `${c.country} · see or save this city`, () => { closeSearch(); startSave(c); }))
  ];
  if (!items.length) items.push(el('li', {}, el('p', {}, areas.length ? 'Nothing found in your saved maps. Check the spelling, or try fewer words.' : 'Save a map first to search its streets and places. City names work now.')));
  $('results').replaceChildren(...items);
  $('results').scrollTop = 0;
  $('results').hidden = false;
  showCoverage();
}
function closeSearch() {
  searchRun++;
  $('query').value = '';
  $('query').blur();
  $('clear').hidden = true;
  $('results').hidden = true;
  showCoverage();
}
let typing;
$('query').addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(search, 180); });
$('search').addEventListener('submit', (e) => { e.preventDefault(); $('results').querySelector('button')?.click(); });
$('clear').addEventListener('click', () => { closeSearch(); $('query').focus(); });
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('sheet').open) closeSearch(); });

// ---------- saving an area ----------
function cityBox(c) {
  if (c.name === 'Singapore') return SINGAPORE;
  const km = c.size > 5e6 ? 16 : c.size > 1e6 ? 12 : c.size > 2e5 ? 8 : 5;
  const dLat = km / 110.6, dLon = km / (111.3 * Math.cos(c.at[1] * Math.PI / 180));
  return [c.at[0] - dLon, c.at[1] - dLat, c.at[0] + dLon, c.at[1] + dLat];
}

function placeFrame() {
  const r = frameRect(), f = $('frame').style;
  Object.assign(f, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.right - r.left}px`, height: `${r.bottom - r.top}px` });
}
function frameRect() {
  const css = getComputedStyle(document.documentElement), inset = (n) => parseFloat(css.getPropertyValue(n)) || 0;
  const wide = innerWidth > 760 || innerHeight < 480;
  const bottom = innerHeight - (wide ? 24 : $('bottom').offsetHeight + 18);
  return { left: wide ? $('bottom').offsetWidth + 24 : 18, right: innerWidth - 18, top: Math.max(24, inset('--top') + 20), bottom };
}
function frameBox() {
  const r = frameRect();
  const a = map.unproject([r.left, r.bottom]), b = map.unproject([r.right, r.top]);
  return [a.lng, a.lat, b.lng, b.lat];
}
function fitFrame(box) {
  const r = frameRect();
  map.fitBounds([[box[0], box[1]], [box[2], box[3]]], { padding: { left: r.left, right: innerWidth - r.right, top: r.top, bottom: innerHeight - r.bottom }, bearing: 0, duration: 700 });
}

async function startSave(city) {
  if (navigator.onLine === false) { toast('Connect to Wi-Fi first, then save a map.'); return; }
  if ($('sheet').open) $('sheet').close();
  if (route) stopRoute(false);
  target = null; pin.remove();
  follow = false; showLocate();
  const c = map.getCenter().toArray();
  await findCities('zz').catch(() => {}); // makes sure the list is loaded
  const closest = city || (cities || []).reduce((a, b) => { const d = distance(c, b.at); return d < a.d ? { d, name: b.name } : a; }, { d: 30000, name: 'My area' });
  const field = el('input', { class: 'field', value: closest.name, maxLength: 60, 'aria-label': 'Name of this map', enterKeyHint: 'done' });
  field.addEventListener('keydown', (e) => { if (e.key === 'Enter') field.blur(); });
  const size = el('p', { id: 'size', role: 'status' });
  const go = button('Save map', () => runDownload({ id: newId(), name: field.value.trim() || 'My area', box: frameBox() }), 'btn go');
  saving = { size, go };
  setCard('save', heading('Which area do you need?', () => { saving = null; setCard(null); }), el('p', {}, 'Move and zoom the map until your area is inside the frame.'), field, size, el('div', { class: 'acts' }, go));
  document.documentElement.style.setProperty('--dock', `${$('bottom').offsetHeight}px`);
  placeFrame();
  if (city) fitFrame(cityBox(city));
  else {
    // What was in the middle of the screen moves to the middle of the frame.
    const r = frameRect();
    map.easeTo({ center: c, bearing: 0, zoom: Math.max(map.getZoom(), 10), offset: [(r.left + r.right - innerWidth) / 2, (r.top + r.bottom - innerHeight) / 2] });
  }
  showSize();
}
function showSize() {
  if (mode !== 'save' || !saving) return;
  const e = estimate(frameBox());
  saving.size.className = e.tooBig ? 'bad' : '';
  saving.size.textContent = e.tooBig ? 'This area is too big for one map. Zoom in a little, and save the rest as another map.' : `About ${megabytes(e.bytes)}. Use Wi-Fi.`;
  saving.go.disabled = e.tooBig;
  $('frame').classList.toggle('big', e.tooBig);
}
map.on('move', showSize);
addEventListener('resize', () => { if (mode === 'save') { placeFrame(); showSize(); } });

async function runDownload(area) {
  const stop = new AbortController();
  const bar = el('progress', { max: 1, value: 0, 'aria-label': 'Download progress' });
  const status = el('p', { role: 'status' }, 'Starting…');
  if ($('sheet').open) $('sheet').close();
  setCard('download', heading(`Saving ${area.name}`), bar, status, el('p', {}, 'Keep this page open and the screen on until it finishes.'),
    el('div', { class: 'acts' }, button('Stop', () => stop.abort())));
  keepAwake(true);
  navigator.storage?.persist?.().catch(() => {});
  let problem;
  try {
    const done = await download(area, {
      signal: stop.signal,
      onProgress: (n, total) => { bar.max = total; bar.value = n; status.textContent = `${Math.floor(n / total * 100)}% saved`; }
    });
    status.textContent = 'Preparing search…';
    await ask('index', { id: area.id, box: area.box });
    if (!done.done) problem = 'This map reached the size limit for one download. Tap Continue in Offline maps to get the rest.';
  } catch (e) {
    problem = e.name === 'AbortError' ? 'Stopped. You can continue it later in Offline maps.'
      : e.name === 'QuotaExceededError' ? 'This device ran out of storage. Free some space, or save a smaller area.'
        : 'The connection was lost before the map was complete. Tap Continue in Offline maps to get the rest.';
    if (e.name !== 'AbortError') console.warn(e);
  }
  keepAwake(false);
  await loadSaved();
  setCard(null);
  refreshTiles();
  if (problem) { toast(problem, 9000); return; }
  setCard('saved', heading(`${area.name} is saved`, () => setCard(null)),
    el('p', {}, 'It now works without internet. To check, turn on airplane mode and tap Where am I? outdoors.'),
    el('div', { class: 'acts' }, button('OK', () => setCard(null), 'btn go')));
}

// ---------- the two lists ----------
function openSheet(title, ...body) {
  $('sheet-title').textContent = title;
  $('sheet-body').replaceChildren(...body.flat().filter(Boolean));
  if (!$('sheet').open) $('sheet').showModal();
}
$('sheet-close').addEventListener('click', () => $('sheet').close());
$('sheet').addEventListener('click', (e) => { if (e.target === $('sheet')) $('sheet').close(); });

// Deleting takes a second tap on the same button instead of a pop-up.
function deleteButton(act) {
  const b = button('Delete', () => {
    if (b.textContent === 'Delete') { b.textContent = 'Really delete?'; setTimeout(() => { b.textContent = 'Delete'; }, 4000); } else act();
  }, 'plain bad');
  return b;
}

async function openAreas() {
  const ready = !!navigator.serviceWorker?.controller || !!(await navigator.serviceWorker?.getRegistration().catch(() => null))?.active;
  const heard = (() => { try { return localStorage.getItem('offline-map-heard') === 'yes'; } catch { return false; } })();
  const check = (ok, title, detail, act) => el('div', { class: `check${ok ? ' ok' : ''}` }, el('span', { class: 'mark' }, ok ? '✓' : '○'), el('div', {}, title, detail && el('small', {}, detail)), act);
  openSheet('Offline maps',
    button('Save a new map', () => startSave(), 'btn go'),
    areas.length > 0 && el('h2', {}, 'Saved on this device'),
    areas.map((a) => el('div', { class: 'row' },
      el('button', { type: 'button', class: 'grow', onclick: () => { $('sheet').close(); setCard(null); fit(a.box); } }, a.name,
        el('small', {}, a.done ? `${megabytes(a.bytes)} · ${new Date(a.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}` : 'Not complete')),
      button(a.done ? 'Update' : 'Continue', () => { if (navigator.onLine === false) toast('Connect to Wi-Fi first.'); else runDownload({ id: a.id, name: a.name, box: a.box }); }, 'plain'),
      deleteButton(async () => { await removeArea(a.id); ask('forget'); await loadSaved(); openAreas(); }))),
    el('h2', {}, 'Ready for your trip?'),
    check(ready, 'The map program is saved', ready ? 'It opens without internet.' : 'Keep this page open on Wi-Fi for a moment.'),
    check(areas.some((a) => a.done), 'A map is saved', areas.some((a) => a.done) ? undefined : 'Search a city, or save the area on screen.'),
    check(here.state === 'on', 'Your location works', here.state === 'on' ? `Accurate to about ${Math.round(here.accuracy)} m.` : 'Test it before you travel.',
      here.state !== 'on' && button('Test', () => { $('sheet').close(); $('locate').click(); }, 'plain')),
    check(heard, 'You know the alert', heard ? undefined : 'Hear it once, with the phone on silent too.', !heard && button('Test', () => { $('sheet').close(); testAlert(); }, 'plain')),
    isApple && check(installed, 'Opened from the Home Screen', installed ? 'Your iPhone keeps the maps.' : 'In Safari, tap Share, then Add to Home Screen, and save your maps from there. Safari can delete maps after a week without use.'),
    el('p', { class: 'version' }, `Version ${VERSION}`)
  );
}

function openPlaces() {
  openSheet('My places',
    places.length ? places.map((p) => el('div', { class: 'row' }, el('button', { type: 'button', class: 'grow', onclick: () => { $('sheet').close(); choose(p); } }, p.name,
      el('small', {}, [p.kind, here.at && `${formatDistance(distance(here.at, p.at))} ${compass(bearing(here.at, p.at))}`].filter(Boolean).join(' · ') || 'Pin'))))
      : el('p', {}, 'Nothing saved yet. Search for your hotel or tap it on the map, then choose Save place.'));
}
$('open-areas').addEventListener('click', openAreas);
$('open-places').addEventListener('click', openPlaces);

async function loadSaved() {
  try { [areas, places] = await Promise.all([store.all('areas'), store.all('places')]); } catch { toast('This browser window can’t save maps. Private windows often block it.', 9000); }
  areas.sort((a, b) => a.name.localeCompare(b.name));
  places.sort((a, b) => a.time - b.time);
  drawPlaces();
  showCoverage();
}

function welcome() {
  setCard('welcome', heading('Find your way without data', () => setCard(null)),
    el('p', {}, 'Save a city now on Wi-Fi. Later, your phone’s GPS shows where you are on it, even with no signal.'),
    isApple && !installed && el('p', {}, 'On iPhone, first tap Share, then Add to Home Screen, and open the map from there. That way your iPhone keeps it.'),
    el('div', { class: 'acts' },
      button('Save Singapore', async () => { await findCities('zz'); startSave(cities.find((c) => c.name === 'Singapore')); }, 'btn go'),
      button('Another city', () => { setCard(null); $('query').focus(); })));
}

// ---------- start ----------
// The page keeps running its old copy until it is opened again.
if (navigator.serviceWorker?.controller) navigator.serviceWorker.addEventListener('controllerchange', () => toast('A new version is ready. Close the map and open it again to use it.', 9000), { once: true });
navigator.serviceWorker?.register('../sw.js', { scope: '../' }).catch((e) => console.warn(e));
showLocate();
await loadSaved();
if (!areas.length) welcome();
navigator.permissions?.query({ name: 'geolocation' }).then((p) => { if (p.state === 'granted' && here.state === 'off') startPosition(); }).catch(() => {});
document.documentElement.dataset.ready = 'yes';
if (new URLSearchParams(location.search).has('debug')) window.offlineMap = { map, here, store, ask };
