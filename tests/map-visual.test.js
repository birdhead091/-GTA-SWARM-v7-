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

// Recreate the fixed full-map markers, including story's three clinics.
const state = { blips: [
  ...w.shops.map(s => ({ type: 'shop', ...s.door })),
  ...w.safehouses.map(s => ({ type: 'safehouse', ...s.door })),
  ...[[-35.16, 21.54], [314.84, 60.33], [-37.16, 361.54]].map(([x, z]) => ({ type: 'shop', x, z })),
  { type: 'story', x: 292.6, z: 22.75 }
] };
const fixed = state.blips;
const drawLabels = vm.runInNewContext(ui.slice(ui.indexOf('const arrowPaths ='), ui.indexOf('const radarLayers =')) + '\nzoneLabels', {
  G, S: () => state, empty: [], worldHalf: () => w.size / 2, zoneZh: z => z.nameZh,
  hasPlace: b => b.type === 'shop' || b.type === 'safehouse'
});
let measures = 0;
function layout(side, markers = fixed) {
  const boxes = [], ext = Math.ceil(w.size / 2 * 1.12), k = side / (2 * ext);
  drawLabels({
    canvas: { width: side, height: side },
    measureText(label) { measures++; return { width: label.length * 20 }; },
    strokeText() {},
    fillText(label, x, y) {
      const half = label.length * 10 + 2;
      assert.ok(x >= half && x <= side - half && y >= 12 && y <= side - 12, label);
      for (const p of markers) {
        const r = p.type === 'story' ? 23 : 10;
        assert.ok(Math.abs(x - (p.x + ext) * k) >= half + r ||
          Math.abs(y - (p.z + ext) * k) >= 12 + r, label + ' overlaps ' + p.type);
      }
      for (const b of boxes) assert.ok(Math.abs(x - b.x) >= half + b.half || Math.abs(y - b.y) >= 24);
      boxes.push({ label, x, y, half });
    }
  }, ext, k);
  assert.deepEqual(boxes.map(b => b.label), G.world.zones.map(z => z.nameZh));
  return boxes;
}
const initial = layout(900);
const once = measures;
state.player = { pos: { x: -407, z: 0 } };
state.blips = [...fixed.map(p => ({ ...p })), { type: 'enemy', x: 27, z: 3 }, { type: 'shard', x: 0, z: 0 }];
assert.deepEqual(layout(900), initial);
assert.equal(measures, once, 'stable pins reuse layout');
layout(640);
assert.deepEqual(layout(900), initial);
// Moving a mission contact invalidates the layout even at the same list length.
state.blips = fixed.map(b => b.type === 'story' ? { ...b, x: -100, z: -347 } : b);
assert.notDeepEqual(layout(900, state.blips), initial);
state.blips = [];
layout(900, fixed.slice(0, w.shops.length + w.safehouses.length));
G.world = { ...w, zones: w.zones.map(z => ({ ...z, minX: -505, maxX: -505, minZ: -505, maxZ: -505 })) };
layout(900, []);
console.log('Full-map bounds, markers, stability and layout cache passed');
