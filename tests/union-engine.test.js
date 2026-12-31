'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const T = require('../lib/three.min.js');
const calls = [], frames = [], events = {}, draws = [];
const mats = [0, 1, 2].map(() => new T.MeshStandardMaterial({ skinning: true }));
const groups = mats.map((m, i) => ({ materialIndex: i, start: 3 * i, count: 3 }));
const geo = { groups, drawRange: { start: 0, count: Infinity } };
const rig = { isSkinnedMesh: true, material: mats };
const depth = new T.MeshDepthMaterial({ skinning: true });
class Renderer {
  constructor() {
    this.shadowMap = { render: () => {
      for (const g of groups) this.renderBufferDirect(null, null, geo, depth, rig, g);
    } };
  }
  setPixelRatio(dpr) { this.dpr = dpr; }
  setSize() {}
  render() { calls.push('render'); }
  renderBufferDirect(cam, scene, geometry, mat, obj, group) { draws.push(group.count); }
}
const element = () => ({ style: { setProperty() {} }, appendChild() {} });
const canvas = element();
const win = {
  innerWidth: 800, innerHeight: 600, devicePixelRatio: 3,
  addEventListener(name, fn) { events[name] = fn; }
};
let quality = 'mid';
const ctx = vm.createContext({
  window: win, console, THREE: { ...T, WebGLRenderer: Renderer },
  document: { createElement: element, body: { insertBefore() {} },
    getElementById: id => id === 'game-canvas' ? canvas : null },
  localStorage: {
    getItem: key => key === 'gta_swarm_quality' ? quality : null,
    setItem(key, q) { if (key === 'gta_swarm_quality') quality = q; }
  },
  performance: { now: () => 0 }, requestAnimationFrame: fn => frames.push(fn)
});
const load = name => vm.runInContext(fs.readFileSync(require.resolve('../js/' + name), 'utf8'), ctx);
load('core');
const G = win.Game, st = G.state;
const order = 'cutscene world vehicle player ai story net ui audio'.split(' ');
G.charRig = { getMaterials: () => mats };
G.world = { setQuality: q => calls.push(q), sunDir: new T.Vector3(0, 1, 0) };
G.cutscene = { late: dt => calls.push('late' + dt) };
for (const name of order) G.modules[name] = {
  init() { calls.push(name); }, update(dt) { calls.push(name + dt); }
};
load('main');
load('core');
load('main');
assert.equal(win.Game.state, st);
assert.equal(frames.length, 1);
assert.deepEqual(calls.splice(0), [...order, 'mid']);
assert.equal(G.renderer.dpr, 1.25);
events.keydown({ code: 'F4' });
assert.equal(quality, 'low');
assert.equal(G.renderer.shadowMap.enabled, false);
G.cycleQuality();
assert.equal(G.quality, 'high');
assert.equal(G.renderer.dpr, 2);
assert.equal(G.renderer.shadowMap.enabled, true);
G.start();
let hits = 0;
G.absorbDamage = n => { hits++; return n / 2; };
G.damagePlayer(10);
st.cutscene = true;
G.damagePlayer(12);
G.pause(true);
assert.equal(st.paused, false);
assert.equal(st.player.hp, 95);
assert.equal(hits, 1);
calls.length = 0;
st.timeScale = 0.5;
frames.shift()(100);
assert.deepEqual(calls.splice(0), ['cutscene0.05', 'world0.025', 'ui0.025', 'audio0.025', 'late0.05', 'render']);
assert.equal(st.time, 0);
st.cutscene = false;
frames.shift()(150);
assert.equal(st.time, 0.025);
assert.deepEqual(calls.splice(0), ['cutscene0.05', ...order.slice(1).map(n => n + 0.025), 'late0.05', 'render']);
assert.equal(G.errors.length, 0);

function shadowCounts() {
  G.renderer.shadowMap.render();
  return draws.splice(0);
}
assert.deepEqual(shadowCounts(), [9]);
for (const [obj, key, changed] of [
  [mats[1], 'side', T.DoubleSide], [mats[1], 'transparent', true],
  [mats[1], 'alphaTest', 0.1], [mats[1], 'visible', false],
  [rig, 'material', mats.slice()], [rig, 'customDepthMaterial', depth],
  [geo.drawRange, 'count', 6], [geo.drawRange, 'start', 3]
]) {
  const saved = obj[key];
  obj[key] = changed;
  assert.deepEqual(shadowCounts(), [3, 3, 3], key);
  obj[key] = saved;
}
console.log('PASS: engine lifecycle, quality, armor, cutscene timing and rig shadows');
