'use strict';

const assert = require('node:assert/strict');
global.window = global;
global.THREE = require('../lib/three.min.js');
require('../js/core.js');
require('../js/world.js');
require('../js/vehicle.js');

const { vehicle, state } = Game;
Game.settings = { quality: 'high', shadows: true };
Game.scene = new THREE.Scene();
state.player = { pos: new THREE.Vector3() };
state.running = true;
Game.modules.vehicle.init();
Game.input = { keys: {} };
vehicle.update(1 / 60);

const local = state.vehicles.find(v => v.seeded && v.type === 'jet');
const counts = {};
for (const quality of ['high', 'mid', 'low']) {
  Game.settings.quality = quality;
  const jet = vehicle.createVisual('jet', 0x8d96a0);
  const other = vehicle.createVisual('jet', 0x1d2a44);
  const { info } = jet;
  const { spec, bodyG, bodyGeo, trimGeo, glass, pivots, tpl } = info;
  assert.equal(spec, local.spec);
  assert.equal(spec.span, 11);
  assert.equal(spec.L, 12.6);
  assert.equal(glass.geometry, other.info.glass.geometry);
  assert.notEqual(bodyGeo, other.info.bodyGeo);
  assert.notDeepEqual(bodyGeo.attributes.color.array, other.info.bodyGeo.attributes.color.array);
  assert.equal(trimGeo.drawRange.count, tpl.trimCut, 'hide distant wheel proxies');
  assert(tpl.trimCut < trimGeo.attributes.position.count);
  assert(glass.material.transparent);
  assert.equal(pivots.length, 3);
  jet.mesh.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(info.body);
  for (const wheel of info.wheels) bounds.expandByObject(wheel);
  assert(Math.abs(bounds.min.y) < .001);
  assert(Math.abs(bounds.max.z - spec.L / 2) < .001);
  assert(Math.abs(bounds.max.x - spec.span / 2) < .001);
  assert(Math.abs(bounds.min.x + spec.span / 2) < .001);
  for (const geo of [bodyGeo, trimGeo, glass.geometry]) {
    assert(geo.attributes.position.array.every(Number.isFinite));
    assert(geo.attributes.normal.array.every(Number.isFinite));
    assert.equal(geo.attributes.position.count, geo.attributes.normal.count);
  }
  counts[quality] = bodyGeo.attributes.position.count + tpl.trimCut + glass.geometry.attributes.position.count;
  jet.mesh.position.y = 30;
  jet.update(1 / 60, { pitch: .28, bank: -.52, speed: 75 });
  assert.equal(bodyG.rotation.x, -.28);
  assert.equal(bodyG.rotation.z, .52);
  assert.equal(info.shadow.visible, false);
  jet.setShadows(true);
  for (const { pivot, mesh, hinge, leg } of pivots) {
    assert(pivot.parent === hinge && hinge.parent === bodyG);
    assert.equal(mesh.castShadow, true);
    assert(Math.abs(pivot.position.y + hinge.position.y - spec.wr) < 1e-6);
    assert(!hinge.visible && !leg.visible);
  }
  assert.equal(trimGeo.drawRange.count, tpl.gearCut);
  assert(tpl.gearCut > 0 && tpl.gearCut < tpl.trimCut);
  assert.equal(other.info.trimGeo.drawRange.count, tpl.trimCut);
  const { gear } = info;
  function at(height, frames, gY = 100) {
    jet.mesh.position.y = 100 + height;
    for (let frame = 0; frame < frames; frame++) jet.update(1 / 60, { gY, speed: 70 });
  }
  for (let cycle = 0; cycle < 3; cycle++) {
    at(9, 90);
    assert.equal(gear.travel, 1);
    for (let i = 0; i <= 90; i++) at(9 - i * .08, 1);
    assert.equal(gear.travel, 0, 'fully extended before touchdown');
    at(0, 10);
    at(10, 90);
    assert.equal(gear.travel, 0, 'stay extended in the hysteresis band');
    at(15, 40);
    assert(gear.travel > .4 && gear.travel < .6);
    assert(pivots.every(w => w.leg.visible && w.hinge.visible));
    assert(pivots[0].hinge.rotation.x > 0);
    assert(pivots[1].hinge.rotation.z < 0 && pivots[2].hinge.rotation.z > 0);
    at(30, 60);
    assert.equal(gear.travel, 1);
    assert(pivots.every(w => !w.hinge.visible));
    assert.equal(trimGeo.drawRange.count, tpl.gearCut);
  }
  at(0, 1);
  assert.equal(gear.travel, 0);
  assert.equal(trimGeo.drawRange.count, tpl.trimCut);
  assert(pivots.every(w => w.hinge.visible && !w.leg.visible));
  jet.mesh.position.set(368, 40, 0);
  for (let i = 0; i < 100; i++) jet.update(1 / 60, { speed: 75 });
  assert.equal(gear.travel, 1, 'legacy pose uses terrain');
  jet.mesh.position.y = 0;
  jet.update(.016, { gY: NaN });
  assert.equal(gear.travel, 0);
  let shared = 0, owned = 0;
  glass.geometry.addEventListener('dispose', () => shared++);
  pivots[0].leg.geometry.addEventListener('dispose', () => shared++);
  bodyGeo.addEventListener('dispose', () => owned++);
  jet.dispose();
  jet.dispose();
  assert.equal(owned, 1);
  assert.equal(shared, 0);
  other.update(.1, { speed: 12 });
  other.dispose();
}
assert(counts.low < counts.mid);
assert.equal(counts.mid, counts.high);
assert(local.info.pivots.every(w => w.hinge.parent === local.info.bodyG));
// Police AI drives the mesh directly without calling the network pose API.
const patrol = vehicle.createVisual('jet');
patrol.mesh.position.set(368, 90, 0);
vehicle.update(1 / 60);
assert.equal(patrol.info.gear.travel, 1);
patrol.mesh.position.y = 0;
vehicle.update(1 / 60);
assert.equal(patrol.info.gear.travel, 0);
patrol.dispose();
// Far LOD must not restore the proxy wheels when crossing the distance cutoff.
local.pos.set(368, 60, -115);
local.speed = 65;
local.vy = 0;
local.pAng = 0;
for (let i = 0; i < 95; i++) vehicle.update(1 / 60);
assert.equal(local.info.lod, 1);
assert.equal(local.info.gear.travel, 1);
assert.equal(local.info.trimGeo.drawRange.count, local.info.tpl.gearCut);
state.player.pos.copy(local.pos);
vehicle.update(1 / 60);
assert.equal(local.info.lod, 0);
assert.equal(local.info.trimGeo.drawRange.count, local.info.tpl.gearCut);
local.pos.set(368, 10, -120);
local.speed = 45;
local.vy = -6;
local.pAng = -.14;
local.yaw = 0;
let extended = false;
for (let i = 0; i < 200 && local.pos.y > 0; i++) {
  state.player.pos.copy(local.pos);
  vehicle.update(1 / 60);
  if (local.pos.y > 1 && local.info.gear.travel === 0) extended = true;
}
assert(extended && !local.dead);
assert.equal(local.pos.y, 0);
assert.equal(local.info.gear.travel, 0);
assert(local.info.bodyG.rotation.x <= 0);
console.log('Jet geometry, pose, paint and resource ownership passed');
