import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatLeft, formatTime } from '../src/map/geo.js';
import { Trip } from '../src/map/trip.js';

// Moves towards the destination and returns where the alerts came.
function travel(legs, { from, gps = true, trip = new Trip(), detour = 1, accuracy = 8 }) {
  let left = from, time = 0;
  const alerts = [];
  for (const [speed, seconds] of legs) for (let s = 0; s < seconds && left > 0; s++) {
    left -= speed; time += 1000;
    const near = trip.update({ at: [0, left / 111195], time, accuracy, speed: gps ? speed : null }, left * detour, left);
    if (near !== null) alerts.push(Math.round(near));
  }
  return { alerts, trip, left };
}
const about = (list, ...want) => { assert.equal(list.length, want.length, `alerts at ${list}`); want.forEach((w, i) => assert.ok(Math.abs(list[i] - w) < 35, `${list[i]} should be about ${w}`)); };

test('walking: one alert, 500 m before the end', () => about(travel([[1.3, 2000]], { from: 1500 }).alerts, 500));
test('walking without a speed from the phone', () => about(travel([[1.3, 2000]], { from: 1500, gps: false }).alerts, 500));
test('walking is measured along the route, not across it', () => about(travel([[1.3, 2000]], { from: 1500, detour: 2 }).alerts, 500));
for (const [name, speed] of [['cycling', 4.5], ['a bus', 12], ['a train', 25]]) {
  test(`${name}: one alert, 1 km before the end`, () => about(travel([[speed, 2000]], { from: 8000 }).alerts, 1000));
  test(`${name}, without a speed from the phone`, () => about(travel([[speed, 2000]], { from: 8000, gps: false }).alerts, 1000));
}
test('a bus that waits at a stop is still a bus', () => about(travel([[12, 550], [0, 30], [12, 200]], { from: 8000 }).alerts, 1000));
test('off the bus early, then walking: warned again at 500 m', () => about(travel([[12, 600], [1.3, 900]], { from: 8000 }).alerts, 1000, 500));
test('off the bus closer than 500 m: not warned twice', () => about(travel([[12, 640], [1.3, 900]], { from: 8000 }).alerts, 1000));
test('a trip that starts close by does not ring at once', () => assert.deepEqual(travel([[1.3, 400]], { from: 400 }).alerts, []));
test('back after a gap, already inside the limit: rings straight away', () => {
  const { trip } = travel([[1.3, 60]], { from: 1500 });
  assert.equal(trip.update({ at: [0, 300 / 111195], time: 900000, accuracy: 8, speed: 1.3 }, 300, 300), 300);
});
test('a vague position neither rings nor counts as speed', () => {
  const { alerts, trip } = travel([[1.3, 2000]], { from: 1500, accuracy: 900 });
  assert.deepEqual(alerts, []);
  assert.equal(trip.fast, false);
});
test('time left follows the speed', () => {
  const walk = travel([[1.3, 60]], { from: 3000 }).trip, bus = travel([[12, 300]], { from: 8000 }).trip;
  assert.equal(formatTime(walk.secondsFor(1500)), '20 min');
  assert.ok(Math.abs(bus.secondsFor(6000) - 500) < 15);
  assert.deepEqual([420, 1944, 9999, 12440].map(formatLeft), ['420 m', '1.94 km', '10.0 km', '12.4 km']);
});
