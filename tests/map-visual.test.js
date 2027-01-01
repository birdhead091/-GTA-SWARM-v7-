'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
global.window = global;
require('../js/core.js');
require('../js/world.js');

// Exercise the shared mini/full terrain cache without bringing up WebGL or the HUD.
const ui = fs.readFileSync(require.resolve('../js/ui.js'), 'utf8');
const start = ui.indexOf('const TER =');
const end = ui.indexOf('// Blips', start);
assert.ok(start >= 0 && end > start);
const w = Game.world;
const G = { world: w };
const warnings = [];
const terrain = vm.runInNewContext(ui.slice(start, end) + '\nterrain', {
  G, empty: [], nowMs: () => 100, worldHalf: () => G.world.size / 2,
  isWaterAt: (x, z) => w.isWater(x, z), rawZone: w.zoneAt,
  console: { warn: message => warnings.push(message) },
  makeCanvas(width) {
    const canvas = { width, rects: [] };
    return { canvas, ctx: {
      createImageData: (x, y) => ({ data: new Uint8ClampedArray(x * y * 4) }),
      putImageData() {}, drawImage() {}, setTransform() {},
      beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, stroke() {},
      fillRect(x, z, dx, dz) { canvas.rects.push({ x, z, dx, dz, color: this.fillStyle }); }
    } };
  }
});
const base = terrain();
assert.ok(base);
assert.equal(base, terrain());
function colorAt(x, z) {
  return base.rects.findLast(r => x >= r.x && x < r.x + r.dx && z >= r.z && z < r.z + r.dz)?.color;
}
assert.equal(colorAt(365, -60), '#575762', 'runway');
assert.equal(colorAt(351, -80), '#85858b', 'apron');
assert.equal(colorAt(340, -415), '#d9bb87', '3 m marina pier');
assert.equal(colorAt(-380, -480), undefined, 'invisible boundary wall');
assert.equal(colorAt(-100, -350), '#707078', 'causeway');
assert.equal(colorAt(-100, -320), undefined, 'canal');
assert.equal(colorAt(308, 13), '#707078', 'Ocean Drive');
assert.notEqual(colorAt(312, 13), '#707078', 'promenade');
assert.equal(colorAt(-398, 40), '#917551', 'wetland track');
for (const r of w.roadSurfaces) {
  for (let x = r.x0 + 1; x < r.x1; x += 2) {
    for (let z = r.z0 + 1; z < r.z1; z += 2) {
      assert.ok(!w.isWater(x, z), 'road atlas must respect mesh water cutouts');
    }
  }
}

// A failed rebuild must never return the previous world's pixels.
G.world = { ...w, get colliders() { throw Error('unavailable'); } };
assert.equal(terrain(), null);
assert.equal(terrain(), null);
assert.equal(warnings.length, 1);
G.world = w;
assert.ok(terrain());
assert.notEqual(terrain(), base);
console.log('Map surfaces and terrain cache passed');
