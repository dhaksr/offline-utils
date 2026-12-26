// The arrival alert: sound and vibration. iPhones let no web page vibrate, and
// only play sound after a tap, so the sound is prepared on the tap that starts
// the trip.
const RINGS = 4, EVERY = 2.2;
let audio, playing, quiet, shaking = false;

export const canVibrate = typeof navigator.vibrate === 'function';

export function prepareSound() {
  try {
    if (!audio) {
      audio = new (window.AudioContext || window.webkitAudioContext)();
      const silent = audio.createBufferSource();
      silent.buffer = audio.createBuffer(1, 1, audio.sampleRate);
      silent.connect(audio.destination);
      silent.start();
      setTimeout(() => { if (!playing) audio.suspend().catch(() => {}); }, 300);
    }
  } catch { audio = null; }
}

const session = (type) => { try { if (navigator.audioSession) navigator.audioSession.type = type; } catch { /* older iPhone */ } };

// Resolves with true if the sound could start.
export async function ring() {
  stopRinging();
  if (canVibrate) shaking = navigator.vibrate(Array.from({ length: RINGS }, () => [500, 150, 500, 150, 500, EVERY * 1000 - 1800]).flat());
  if (!audio) return false;
  session('playback'); // heard even with the iPhone's silent switch on
  try {
    // Without a recent tap some browsers leave this unanswered.
    await Promise.race([audio.resume(), new Promise((ok) => setTimeout(ok, 1000))]);
  } catch { /* checked below */ }
  if (audio.state !== 'running') { session('auto'); return false; }
  const out = audio.createGain();
  out.gain.value = .9;
  out.connect(audio.destination);
  playing = out;
  const now = audio.currentTime + .05;
  for (let r = 0; r < RINGS; r++) [880, 1175, 1568].forEach((hz, i) => {
    const t = now + r * EVERY + i * .28, o = audio.createOscillator(), g = audio.createGain();
    o.type = 'triangle';
    o.frequency.value = hz;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(1, t + .02);
    g.gain.setValueAtTime(1, t + .2);
    g.gain.linearRampToValueAtTime(0, t + .27);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + .3);
  });
  quiet = setTimeout(stopRinging, RINGS * EVERY * 1000);
  return true;
}

export function stopRinging() {
  clearTimeout(quiet);
  if (shaking) { navigator.vibrate(0); shaking = false; }
  if (!playing) return;
  playing.disconnect();
  playing = null;
  audio.suspend().catch(() => {});
  session('auto'); // lets other music continue
}
