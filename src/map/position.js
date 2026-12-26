// Where the person is, from the phone's own GPS, and which way it faces.
export const here = { state: 'off', at: null, accuracy: 0, time: 0 }; // off, finding, on, denied, none
const listeners = new Set();
let watch, slow, facingOn, askedAt = 0;

export const onPosition = (fn) => listeners.add(fn);
const tell = () => listeners.forEach((fn) => fn(here));

export function startPosition() {
  if (!navigator.geolocation) { here.state = 'none'; tell(); return; }
  if (watch !== undefined) navigator.geolocation.clearWatch(watch);
  if (here.state !== 'on') here.state = 'finding';
  here.slow = false;
  askedAt = Date.now();
  clearTimeout(slow);
  slow = setTimeout(() => { if (here.state === 'finding') { here.slow = true; tell(); } }, 12000);
  watch = navigator.geolocation.watchPosition((p) => {
    clearTimeout(slow);
    Object.assign(here, { state: 'on', slow: false, at: [p.coords.longitude, p.coords.latitude], accuracy: p.coords.accuracy, speed: p.coords.speed, time: Date.now() });
    tell();
  }, (e) => {
    // Only a refusal is final. No signal yet is normal, and the watch goes on.
    if (e.code === 1) {
      here.state = 'denied';
      navigator.geolocation.clearWatch(watch);
      watch = undefined;
    } else if (here.state !== 'on') here.slow = true;
    tell();
  }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 60000 });
  tell();
}

// iPhones ask before sharing the compass, and only answer a tap.
export async function startFacing() {
  if (facingOn || typeof DeviceOrientationEvent === 'undefined') return;
  facingOn = true;
  try {
    if (DeviceOrientationEvent.requestPermission && await DeviceOrientationEvent.requestPermission() !== 'granted') return;
  } catch { facingOn = false; return; }
  let last = 0;
  const turn = (e) => {
    const deg = e.webkitCompassHeading ?? (e.absolute && e.alpha !== null ? 360 - e.alpha : undefined);
    if (deg === undefined || performance.now() - last < 100) return;
    last = performance.now();
    const side = screen.orientation?.angle ?? window.orientation ?? 0;
    here.facing = (deg + side + 360) % 360;
    tell();
  };
  addEventListener('ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation', turn);
}

// A watch can go quiet while you stand still, and Safari can stop one while the
// page is in the background. Asking again brings a fresh reading,
// but not too often, as each ask starts the search over.
setInterval(() => {
  if (here.state === 'on' && document.visibilityState === 'visible' && Date.now() - Math.max(here.time, askedAt) > 20000) startPosition();
}, 5000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && watch !== undefined) startPosition();
});
