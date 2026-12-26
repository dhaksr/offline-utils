// Follows one trip: how fast it goes, how long is left, and when to warn that
// the destination is near. Walking is measured along the route. Anything faster
// may not follow the walking route, so it is measured in a straight line.
import { distance } from './geo.js';

export const NEAR_WALKING = 500, NEAR_FAST = 1000;
const WALK = 1.25; // metres a second, 4.5 km/h
const FAST = 2.5, SLOW = 1.8; // 9 km/h and 6.5 km/h
const STOPPED_FOR = 45000; // a bus at a red light is still a bus

export class Trip {
  speed = 0;
  fast = false;
  #steady = 0;
  #slowSince = null;
  #last = null;
  #walkFrom = NEAR_WALKING;
  #fastFrom = NEAR_FAST;
  #walkArmed = false;
  #fastArmed = false;

  // fix: { at, time, accuracy, speed }, speed in m/s or null. Returns the metres
  // left when it is time for the alert, otherwise null.
  update(fix, left, straight) {
    if (fix.accuracy > 200) return null; // too vague to judge by
    this.#measure(fix);
    if (straight > this.#fastFrom) this.#fastArmed = true;
    if (left > this.#walkFrom) this.#walkArmed = true;
    if (this.fast) {
      if (left <= NEAR_WALKING) this.#walkArmed = false;
      if (!this.#fastArmed || straight > NEAR_FAST) return null;
      this.#fastArmed = false;
      this.#fastFrom = NEAR_FAST * 1.5; // hovering around the limit is one arrival
      return straight;
    }
    if (!this.#walkArmed || left > NEAR_WALKING) return null;
    this.#walkArmed = this.#fastArmed = false;
    this.#walkFrom = NEAR_WALKING * 1.5;
    this.#fastFrom = NEAR_FAST * 1.5;
    return left;
  }

  secondsFor(left) { return left / (this.fast ? Math.max(this.#steady, FAST) : WALK); }

  #measure({ at, time, accuracy, speed }) {
    const last = this.#last;
    if (!last) { this.#last = { at, time }; if (speed > 0) this.speed = this.#steady = speed; }
    else {
      const dt = (time - last.time) / 1000;
      if (dt < .5) return;
      if (!(speed >= 0) || speed === null) {
        const moved = distance(last.at, at);
        // Standing still, GPS wanders by about its own accuracy.
        speed = moved > Math.min(accuracy, 50) || dt > 15 ? moved / dt : 0;
        if (!speed && dt < 15) return;
      }
      this.#last = { at, time };
      this.speed += (speed - this.speed) * (1 - Math.exp(-dt / 8));
      this.#steady += (speed - this.#steady) * (1 - Math.exp(-dt / 60));
    }
    if (this.speed >= FAST) { this.fast = true; this.#slowSince = null; }
    else if (this.speed < SLOW && this.fast) {
      this.#slowSince ??= time;
      if (time - this.#slowSince >= STOPPED_FOR) { this.fast = false; this.#slowSince = null; }
    } else this.#slowSince = null;
  }
}
