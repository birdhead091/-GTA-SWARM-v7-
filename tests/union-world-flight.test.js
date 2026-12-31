'use strict';

const assert = require('node:assert/strict');
global.window = global;
global.THREE = require('../lib/three.min.js');
require('../js/core.js');
require('../js/world.js');
require('../js/vehicle.js');

const { world: w, vehicle: a, state, wq } = Game;
const rand = Game.u.mkRng(338);
for (let i = 0; i < 1200; i++) {
  const args = [rand() * 2200 - 1100, rand() * 15, rand() * 2200 - 1100,
    i % 3 ? rand() - .5 : 0, rand() * .02 - .01, i % 5 ? rand() - .5 : 0];
  let best = 3000, hit = null;
  for (const box of w.colliders) {
    const t = wq.rayBox(...args, box, best);
    if (t > 0 && t < best) { best = t; hit = box; }
  }
  const actual = w.raycast(...args, 3000);
  assert.equal(actual?.box ?? null, hit);
  if (hit) assert.equal(actual.t, best);
}
assert(w.isWater(800, 0) && w.collide(899.8, 0, .5));
assert.equal(w.groundHeight(368, -60), 0);
assert.equal(w.groundHeight(381, -60), .3);
assert.equal(w.surfaceAt(368, 0), 'road');
assert.equal(w.visualSurfaceHeight(368, 0), .112);
for (const r of w.ramps) assert.equal(w.groundHeight(r.x, r.z), r.h / 2);
const indoor = w.addColliders([{ minX: 1, maxX: 2, minZ: 3000, maxZ: 3002, h: 3 }]);
assert(w.collide(1, 3001, .5));
assert.equal(w.raycast(0, 1, 3001, 1, 0, 0, 5).box, indoor[0]);
w.removeColliders(indoor);
assert.equal(w.raycast(0, 1, 3001, 1, 0, 0, 5), null);

Game.scene = new THREE.Scene();
state.player = { pos: new THREE.Vector3() };
state.running = true;
Game.modules.vehicle.init();
function tick(keys, frames = 1) {
  Game.input = { keys };
  for (let i = 0; i < frames; i++) a.update(1 / 60);
}
tick({});
assert.equal(a.types.length, 23);
for (const type of a.types) {
  const model = a.createVisual(type);
  model.update(.1, { speed: 10, steer: .2 });
  model.dispose();
}
for (const type of ['helicopter', 'plane', 'jet']) {
  const v = state.vehicles.find(v => v.type === type && v.seeded);
  assert(v, type);
  state.player.pos.copy(v.pos);
  assert.equal(a.tryEnter(), v);
  if (v.spec.heli) tick({ Space: true }, 235);
  else {
    // Taxi from the apron onto the runway, then rotate.
    tick({ KeyW: true }, 25);
    for (let i = 0; i < 300 && v.pos.x < 363; i++) tick({});
    for (let i = 0; i < 400 && v.yaw > .005; i++) tick({ KeyD: true, Space: true, KeyS: true });

    for (let i = 0; i < 400 && v.pos.y < .35; i++) tick({ KeyW: true, ArrowDown: true });
  }
  assert(v.pos.y > .3 && !v.dead);
  assert.equal(a.exit(), null);
  if (v.spec.heli) tick({ ShiftLeft: true }, 180);
  else {
    for (let i = 0; i < 90 && v.pAng > -.14; i++) tick({ ArrowUp: true });
    for (let i = 0; i < 180 && v.pos.y > 0; i++) tick({ Space: true });
    assert(v.pos.z >= w.airport.runway.z0 && v.pos.z <= w.airport.runway.z1);
    tick({ KeyS: true, Space: true }, 200);
  }
  assert(!v.dead && v.pos.y <= .1);
  assert.equal(v.hp, v.maxHp);
  assert.equal(a.exit(), v);
  state.vehicles.splice(state.vehicles.indexOf(v), 1);
}
const car = a.spawn('taxi', 368, -110, 0);
state.player.pos.copy(car.pos);
assert.equal(a.tryEnter(), car);
tick({ KeyW: true, ShiftLeft: true }, 60);
assert(car.boosting && Math.abs(car.nitro - .8) < .001);
tick({}, 30);
assert(!car.boosting && car.nitro > .8);
a.ignite(car);
assert(car.burning && a.repair(car, car.maxHp));
assert(!car.burning && a.hpFraction(car) === 1);
a.exit();
const boat = a.spawn('boat', 600, 10, 0, { police: true, driver: 'cop' });
const sinking = a.spawn('sedan', 640, 10, 0);
tick({}, 90);
assert(boat.inWater && boat.police && !boat.sunk);
assert(sinking.sunk);
state.player.pos.set(800, 0, 0);
Game.net = { board: () => 'passenger' };
assert.equal(a.tryEnter(), 'passenger');
console.log('World and vehicle regression checks passed');
