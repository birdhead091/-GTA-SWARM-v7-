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
  for (const { pivot, mesh } of pivots) {
    assert.equal(pivot.parent, bodyG);
    assert.equal(mesh.castShadow, true);
    assert.equal(pivot.position.y, spec.wr);
  }
  let shared = 0, owned = 0;
  glass.geometry.addEventListener('dispose', () => shared++);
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
assert(local.info.pivots.every(w => w.pivot.parent === local.info.bodyG));
console.log('Jet geometry, pose, paint and resource ownership passed');
