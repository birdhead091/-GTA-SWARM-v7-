'use strict';

var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ROOT = path.resolve(__dirname, '..');

function makeThreeMock() {
  function Vec2(x, y) { this.x = x || 0; this.y = y || 0; }
  function Vec3(x, y, z) { this.x = x || 0; this.y = y || 0; this.z = z || 0; }
  Vec3.prototype.set = function (x, y, z) { this.x = x; this.y = y; this.z = z; return this; };
  Vec3.prototype.copy = function (v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; };
  Vec3.prototype.clone = function () { return new Vec3(this.x, this.y, this.z); };

  function Euler(x, y, z) { this.x = x || 0; this.y = y || 0; this.z = z || 0; }
  function Quat() { this.x = 0; this.y = 0; this.z = 0; this.w = 1; }
  Quat.prototype.copy = function (q) { this.x = q.x; this.y = q.y; this.z = q.z; this.w = q.w; return this; };

  function Mat4() { this.elements = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]; }
  Mat4.prototype.makeRotationFromEuler = function () { return this; };
  Mat4.prototype.setPosition = function (x, y, z) { this.elements[12] = x; this.elements[13] = y; this.elements[14] = z; return this; };
  Mat4.prototype.lookAt = function () { return this; };
  Mat4.prototype.multiply = function () { return this; };
  Mat4.prototype.decompose = function (p, q, s) {
    if (p) p.set(this.elements[12], this.elements[13], this.elements[14]);
    if (s) s.set(1, 1, 1);
    return this;
  };

  function Color(hex) {
    this.r = 1; this.g = 1; this.b = 1;
    if (hex !== undefined) this.setHex(hex);
  }
  Color.prototype.setHex = function (hex) {
    hex = hex | 0;
    this.r = ((hex >> 16) & 255) / 255;
    this.g = ((hex >> 8) & 255) / 255;
    this.b = (hex & 255) / 255;
    return this;
  };
  Color.prototype.setRGB = function (r, g, b) { this.r = r; this.g = g; this.b = b; return this; };

  function Obj3D() {
    this.position = new Vec3();
    this.rotation = { x: 0, y: 0, z: 0 };
    this.scale = new Vec3(1, 1, 1);
    this.quaternion = new Quat();
    this.matrixWorld = new Mat4();
    this.children = [];
    this.parent = null;
    this.visible = true;
    this.castShadow = false;
    this.frustumCulled = true;
    this.renderOrder = 0;
  }
  Obj3D.prototype.add = function (c) { c.parent = this; this.children.push(c); return this; };
  Obj3D.prototype.remove = function (c) {
    var i = this.children.indexOf(c);
    if (i >= 0) this.children.splice(i, 1);
    c.parent = null;
    return this;
  };
  Obj3D.prototype.updateMatrixWorld = function () {};
  Obj3D.prototype.rotateX = function (a) { this.rotation.x += a; };
  Obj3D.prototype.rotateZ = function (a) { this.rotation.z += a; };

  function Attr(arr, itemSize) {
    this.array = Array.isArray(arr) ? new Float32Array(arr) : arr;
    this.itemSize = itemSize;
    this.count = this.array.length / itemSize;
    this.needsUpdate = false;
  }

  function BufferGeo() {
    this.attributes = {};
    this.index = null;
    this.drawRange = { start: 0, count: Infinity };
  }
  BufferGeo.prototype.setAttribute = function (k, v) { this.attributes[k] = v; return this; };
  BufferGeo.prototype.setIndex = function (v) { this.index = v; return this; };
  BufferGeo.prototype.setDrawRange = function (s, c) { this.drawRange = { start: s, count: c }; };
  BufferGeo.prototype.clone = function () {
    var g = new BufferGeo();
    for (var k in this.attributes) {
      var a = this.attributes[k];
      g.attributes[k] = new Attr(new a.array.constructor(a.array), a.itemSize);
    }
    return g;
  };
  BufferGeo.prototype.toNonIndexed = function () { return this.clone(); };
  BufferGeo.prototype.applyMatrix4 = function () { return this; };
  BufferGeo.prototype.translate = function () { return this; };
  BufferGeo.prototype.rotateX = function () { return this; };
  BufferGeo.prototype.rotateY = function () { return this; };
  BufferGeo.prototype.rotateZ = function () { return this; };
  BufferGeo.prototype.scale = function () { return this; };
  BufferGeo.prototype.computeVertexNormals = function () {
    var p = this.attributes.position;
    if (p) this.attributes.normal = new Attr(new Float32Array(p.array.length), 3);
  };
  BufferGeo.prototype.dispose = function () { this._disposed = true; };

  function PrimGeo() {
    BufferGeo.call(this);
    this.setAttribute('position', new Attr([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
    this.setAttribute('uv', new Attr([0, 0, 1, 0, 0, 1], 2));
  }
  PrimGeo.prototype = Object.create(BufferGeo.prototype);

  function Shape() {}
  Shape.prototype.moveTo = function () {};
  Shape.prototype.lineTo = function () {};
  Shape.prototype.closePath = function () {};

  function Mesh(geo, mat) { Obj3D.call(this); this.geometry = geo; this.material = mat; }
  Mesh.prototype = Object.create(Obj3D.prototype);

  function Points(geo, mat) { Obj3D.call(this); this.geometry = geo; this.material = mat; }
  Points.prototype = Object.create(Obj3D.prototype);

  function makeMatCtor(typeName) {
    function Mat(o) {
      this.type = typeName;
      this.needsUpdate = false;
      Object.assign(this, o || {});
      if (typeof this.color === 'number') this.color = new Color(this.color);
      else if (!this.color) this.color = new Color(0xffffff);
    }
    Mat.prototype.clone = function () {
      var copy = new Mat(this);
      copy.color = new Color().setRGB(this.color.r, this.color.g, this.color.b);
      return copy;
    };
    Mat.prototype.dispose = function () { this._disposed = true; };
    return Mat;
  }

  function SpotLight(color, intensity, distance, angle, penumbra, decay) {
    Obj3D.call(this);
    this.color = color;
    this.intensity = intensity;
    this.distance = distance;
    this.angle = angle;
    this.penumbra = penumbra;
    this.decay = decay;
    this.target = null;
  }
  SpotLight.prototype = Object.create(Obj3D.prototype);

  return {
    Vector2: Vec2,
    Vector3: Vec3,
    Euler: Euler,
    Quaternion: Quat,
    Matrix4: Mat4,
    Color: Color,
    Object3D: Obj3D,
    Group: Obj3D,
    BufferAttribute: Attr,
    Float32BufferAttribute: Attr,
    BufferGeometry: BufferGeo,
    BoxGeometry: PrimGeo,
    SphereGeometry: PrimGeo,
    CylinderGeometry: PrimGeo,
    RingGeometry: PrimGeo,
    TorusGeometry: PrimGeo,
    PlaneGeometry: PrimGeo,
    LatheGeometry: PrimGeo,
    ExtrudeBufferGeometry: PrimGeo,
    Shape: Shape,
    Mesh: Mesh,
    Points: Points,
    MeshStandardMaterial: makeMatCtor('MeshStandardMaterial'),
    MeshBasicMaterial: makeMatCtor('MeshBasicMaterial'),
    MeshLambertMaterial: makeMatCtor('MeshLambertMaterial'),
    ShaderMaterial: makeMatCtor('ShaderMaterial'),
    SpotLight: SpotLight,
    CanvasTexture: function () { this.encoding = 0; },
    CubeTexture: function () { this.encoding = 0; this.needsUpdate = false; },
    DoubleSide: 2,
    AdditiveBlending: 2,
    NormalBlending: 1,
    sRGBEncoding: 3001
  };
}

function makeWallWorld(wallZ, opts) {
  opts = opts || {};
  var stats = { hits: 0 };
  return {
    stats: stats,
    envIntensity: opts.envIntensity,
    collide: function (x, z, r) {
      if (wallZ == null) return null;
      var pen = (z + r) - wallZ;
      if (pen > 0) {
        stats.hits++;
        return { x: x, z: wallZ - r, nx: 0, nz: -1, pen: pen };
      }
      return null;
    },
    groundHeight: typeof opts.groundHeight === 'function' ? opts.groundHeight : function () { return 0; },
    surfaceHeight: typeof opts.surfaceHeight === 'function' ? opts.surfaceHeight : undefined,
    isWater: function () { return false; }
  };
}

function createHarness(opts) {
  opts = opts || {};
  var THREE = makeThreeMock();
  var coreCode = fs.readFileSync(path.join(ROOT, 'js', 'core.js'), 'utf8');
  var vehCode = fs.readFileSync(path.join(ROOT, 'js', 'vehicle.js'), 'utf8');
  var win = {};
  var ctx = {
    window: win,
    THREE: THREE,
    Math: Math,
    Map: Map,
    Int32Array: Int32Array,
    Uint16Array: Uint16Array,
    Float32Array: Float32Array,
    console: { error: function () {}, warn: function () {}, log: function () {} }
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(coreCode, ctx, { filename: 'js/core.js' });

  var G = win.Game;
  G.scene = new THREE.Group();
  if (opts.sceneEnv) G.scene.environment = opts.sceneEnv;
  G.world = opts.world || makeWallWorld(null);
  G.settings = { quality: 'low', shadows: opts.shadows !== undefined ? opts.shadows : true };
  G.state = {
    time: 0,
    timeOfDay: opts.timeOfDay !== undefined ? opts.timeOfDay : 0.5,
    weather: { rain: 0 },
    player: {
      pos: new THREE.Vector3(0, 0, 0),
      yaw: 0,
      hp: 100,
      vehicle: null,
      alive: true
    },
    peds: [],
    cops: [],
    vehicles: []
  };

  vm.runInNewContext(vehCode, ctx, { filename: 'js/vehicle.js' });
  G.modules.vehicle.init(G);
  return { Game: G, THREE: THREE };
}

var passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('ok - ' + name);
}

// 1. Full-HP sports (200 HP) hitting a wall at 30 m/s with all 3 sample points simultaneously takes a single capped hit and does NOT explode
test('sports (200 HP) hitting wall at 30 m/s across all 3 samples takes one capped hit and does not explode', function () {
  var world = makeWallWorld(1.0);
  var h = createHarness({ world: world });
  var G = h.Game;
  // Slightly angled so offs[0], offs[1], offs[2] penetrate progressively deeper and all 3 samples hit in one step
  var v = G.vehicle.spawn('sports', 0, 0.2, Math.PI / 2 + 0.1);
  assert.strictEqual(v.maxHp, 200, 'sports maxHp must be 200');
  assert.strictEqual(v.hp, 200, 'sports starts at 200 HP');

  v.vel.x = 0;
  v.vel.z = 30;
  G.modules.vehicle.update(0.001, G);

  assert.ok(world.stats.hits >= 3, 'all 3 sample points should hit the wall simultaneously (got ' + world.stats.hits + ')');
  assert.strictEqual(v.dead, false, 'sports must NOT explode on a single 30 m/s wall hit');
  var dmg = 200 - v.hp;
  assert.ok(dmg > 20 && dmg <= 200 * 0.30, 'single hit damage (' + dmg.toFixed(2) + ') must be positive and capped at 30% maxHp (60)');
  assert.ok(Math.abs(v.crashCd - 0.28) < 1e-6, 'crashCd must be set to 0.28 after crash');

  // Extreme 80 m/s impact must still respect the 30% maxHp cap
  var v2 = G.vehicle.spawn('sports', 20, 0.2, Math.PI / 2 + 0.1);
  v2.vel.x = 0;
  v2.vel.z = 80;
  G.modules.vehicle.update(0.001, G);
  assert.strictEqual(v2.dead, false, '80 m/s single wall impact must not one-shot full-HP sports');
  assert.ok(Math.abs((200 - v2.hp) - 60) < 1e-6, 'extreme wall impact must cap at 30% maxHp (60)');
});

// 2. Repeated wall scrapes while v.crashCd > 0 deal 0 additional damage
test('repeated wall scrapes while crashCd > 0 deal 0 additional damage', function () {
  var world = makeWallWorld(1.0);
  var h = createHarness({ world: world });
  var G = h.Game;
  var v = G.vehicle.spawn('sports', 0, 0.1, Math.PI / 2);
  v.vel.z = 30;
  G.modules.vehicle.update(0.001, G);

  var hpAfterFirst = v.hp;
  assert.ok(v.crashCd > 0.25, 'precondition: crashCd > 0 after first hit');

  // Repeatedly slam back into the wall over 0.20s (still within 0.28s cooldown)
  for (var i = 0; i < 10; i++) {
    v.pos.z = 0.2;
    v.vel.x = 0;
    v.vel.z = 25;
    G.modules.vehicle.update(0.02, G);
  }
  assert.strictEqual(v.hp, hpAfterFirst, 'must deal 0 additional damage while crashCd > 0');
});

// 3. Light wall bump (< 6 m/s) deals 0 damage
test('light wall bump (< 6 m/s) deals 0 damage', function () {
  var world = makeWallWorld(1.0);
  var h = createHarness({ world: world });
  var G = h.Game;
  var v = G.vehicle.spawn('sedan', 0, 0.1, Math.PI / 2);
  assert.strictEqual(v.maxHp, 240, 'sedan maxHp must be 240');

  v.vel.x = 0;
  v.vel.z = 5.5;
  G.modules.vehicle.update(0.001, G);

  assert.ok(world.stats.hits >= 1, 'precondition: collider triggered');
  assert.strictEqual(v.hp, 240, 'light wall bump (< 6 m/s) must deal 0 damage');
  assert.strictEqual(v.dead, false);
});

// 4. Two sedans (240 HP) colliding at medium speed do NOT explode and each respects its own crashCd independently
test('two sedans (240 HP) colliding at medium speed do not explode and respect independent crashCd', function () {
  var h = createHarness();
  var G = h.Game;

  // Case A: fresh head-on medium-speed collision
  var a = G.vehicle.spawn('sedan', 0, 0, 0);
  var b = G.vehicle.spawn('sedan', 0, 3.8, Math.PI);
  a.vel.z = 12;
  b.vel.z = -12;
  G.modules.vehicle.update(0.01, G);

  assert.strictEqual(a.dead, false, 'sedan A must not explode on medium collision');
  assert.strictEqual(b.dead, false, 'sedan B must not explode on medium collision');
  assert.ok(a.hp < 240 && a.hp > 180, 'sedan A took softened damage (hp=' + a.hp.toFixed(2) + ')');
  assert.ok(b.hp < 240 && b.hp > 180, 'sedan B took softened damage (hp=' + b.hp.toFixed(2) + ')');
  assert.ok(Math.abs(a.crashCd - 0.28) < 1e-6, 'sedan A crashCd set to 0.28');
  assert.ok(Math.abs(b.crashCd - 0.28) < 1e-6, 'sedan B crashCd set to 0.28');

  // Case B: independent crashCd (c is cooling down, d is ready)
  var c = G.vehicle.spawn('sedan', 30, 0, 0);
  var d = G.vehicle.spawn('sedan', 30, 3.8, Math.PI);
  c.crashCd = 0.20;
  d.crashCd = 0;
  c.vel.z = 10;
  d.vel.z = -10;
  G.modules.vehicle.update(0.01, G);

  assert.strictEqual(c.hp, 240, 'cooling-down sedan C must take 0 damage');
  assert.ok(c.crashCd < 0.20 && c.crashCd > 0.15, 'sedan C crashCd must NOT be clobbered (got ' + c.crashCd.toFixed(3) + ')');
  assert.ok(d.hp < 240 && !d.dead, 'ready sedan D must take softened damage without exploding');
  assert.ok(Math.abs(d.crashCd - 0.28) < 1e-6, 'sedan D crashCd must be set to 0.28');
});

// 5. Low-HP fire drain starting at 11.9% HP survives > 10 seconds before exploding
test('low-HP fire drain starting at 11.9% HP survives > 10 seconds before exploding', function () {
  var h = createHarness();
  var G = h.Game;
  var v = G.vehicle.spawn('sedan', 0, 0, 0);
  // 12.5% HP must not burn yet
  v.hp = v.maxHp * 0.125;
  G.modules.vehicle.update(1.0, G);
  assert.strictEqual(v.hp, v.maxHp * 0.125, '12.5% HP must not drain (>= 12% threshold)');

  // Starting at 11.9% HP must survive > 10s and still eventually explode
  v.hp = v.maxHp * 0.119;
  var elapsed = 0;
  var dt = 0.1;
  while (!v.dead && elapsed < 25) {
    G.modules.vehicle.update(dt, G);
    elapsed += dt;
    if (Math.abs(elapsed - 10.0) < 1e-6) {
      assert.strictEqual(v.dead, false, 'vehicle at 11.9% HP must still be alive at 10.0s');
      assert.ok(v.hp > 0, 'vehicle HP must remain > 0 at 10.0s');
    }
  }
  assert.strictEqual(v.dead, true, 'burning vehicle must eventually explode');
  assert.ok(elapsed > 10.0 && elapsed < 18.0, 'burnout time (' + elapsed.toFixed(2) + 's) should be ~12-16s');
});

// 6. Sustained heavy damage (gunfire via Game.vehicle.damage) still triggers explode() properly
test('sustained heavy damage via Game.vehicle.damage triggers explode()', function () {
  var h = createHarness();
  var G = h.Game;
  var explosions = 0;
  G.on('explosion', function () { explosions++; });

  var v = G.vehicle.spawn('sedan', 0, 0, 0);
  for (var i = 0; i < 8; i++) {
    G.vehicle.damage(v, 30);
  }
  assert.strictEqual(v.hp, 0, 'HP must reach 0 after sustained gunfire');
  assert.strictEqual(v.dead, true, 'vehicle must explode when HP reaches 0');
  assert.strictEqual(explosions, 1, 'explosion event must fire exactly once');
});

// 7. PBR, sRGB->linear vertex colors, PMREM environmentReady + listener dedup, contact shadow fade, physical headlight
test('vehicle PBR materials, sRGB-to-linear vertex colors, PMREM sync, shadow fade and headlight intensity', function () {
  var world = makeWallWorld(null, { envIntensity: 0.6 });
  var h = createHarness({ world: world, shadows: true, timeOfDay: 0.05 });
  var G = h.Game;

  // Re-init must not duplicate environmentReady listener
  var beforeCount = G.listenerCount('environmentReady');
  G.modules.vehicle.init(G);
  assert.strictEqual(G.listenerCount('environmentReady'), beforeCount, 're-init must not leak duplicate environmentReady listeners');

  var v = G.vehicle.spawn('sports', 0, 0, 0, { color: 0x808080 });
  // sRGB 0x80/255 (~0.502) -> linear ~0.2158 (strictly < 0.30, not raw 0.502)
  var bCol = v.info.bodyGeo.attributes.color.array;
  assert.ok(bCol[0] > 0.18 && bCol[0] < 0.25, 'body paint vertex color must be sRGB->linear converted (got ' + bCol[0].toFixed(4) + ')');

  // Glass upgraded to MeshStandardMaterial
  assert.strictEqual(v.info.glass.material.type, 'MeshStandardMaterial', 'glass must use MeshStandardMaterial');
  assert.strictEqual(v.info.glass.material.roughness, 0.08);
  assert.strictEqual(v.info.glass.material.metalness, 0.12);

  // PMREM environmentReady switches envMap to null and flags needsUpdate
  G.scene.environment = { isTexture: true };
  G.emit('environmentReady');
  assert.strictEqual(v.info.bodyMat.envMap, null, 'bodyMat envMap switches to null on environmentReady');
  assert.strictEqual(v.info.bodyMat.needsUpdate, true);
  assert.strictEqual(v.info.glass.material.envMap, null, 'glass envMap switches to null on environmentReady');

  // Contact shadow stays visible with sun shadows ON and fades linearly over 1.2m height
  G.modules.vehicle.update(0.016, G);
  assert.strictEqual(v.info.shadow.visible, true, 'contact shadow visible on ground even when sun shadows ON');
  assert.ok(Math.abs(v.info.shadowMat.opacity - 0.24) < 1e-3, 'ground shadow opacity with shadows ON is 0.24');
  v.pos.y = 0.6;
  v.vy = 0;
  G.modules.vehicle.update(0.001, G);
  assert.strictEqual(v.info.shadow.visible, true);
  assert.ok(v.info.shadowMat.opacity < 0.14 && v.info.shadowMat.opacity > 0.10, 'shadow opacity fades linearly near 0.6m');
  v.pos.y = 1.3;
  v.vy = 0;
  G.modules.vehicle.update(0.001, G);
  assert.strictEqual(v.info.shadow.visible, false, 'shadow hidden at height >= 1.2m');

  // Physical headlight spot (decay=2, night target intensity=180)
  v.pos.y = 0;
  v.driver = 'player';
  G.state.player.vehicle = v;
  var spot = null;
  for (var i = 0; i < G.scene.children.length; i++) {
    if (G.scene.children[i].decay !== undefined) spot = G.scene.children[i];
  }
  assert.ok(spot, 'headlight SpotLight must exist in scene');
  assert.strictEqual(spot.decay, 2, 'headlight decay must be 2');
  for (var k = 0; k < 20; k++) G.modules.vehicle.update(0.1, G);
  assert.ok(spot.intensity > 170, 'night headlight intensity approaches 180 (got ' + spot.intensity.toFixed(1) + ')');
});

// 8. Local vehicle contact shadow pins to visible road surface (0.112 -> 0.127) and stays pinned on jump with faded opacity
test('local vehicle contact shadow pins above visible road surface and stays pinned during jumps', function () {
  var world = makeWallWorld(null, {
    groundHeight: function () { return 0; },
    surfaceHeight: function () { return 0.112; }
  });
  var h = createHarness({ world: world, shadows: true });
  var G = h.Game;

  var v = G.vehicle.spawn('sedan', 0, 0, 0);
  assert.strictEqual(v.info.shadow.renderOrder, 3, 'contact shadow renderOrder must be 3');
  assert.strictEqual(v.info.shadowMat.polygonOffset, true);
  assert.strictEqual(v.info.shadowMat.polygonOffsetFactor, -4);
  assert.strictEqual(v.info.shadowMat.polygonOffsetUnits, -4);

  G.modules.vehicle.update(0.016, G);
  assert.strictEqual(v.info.shadow.visible, true, 'shadow visible on road');
  assert.ok(Math.abs((v.pos.y + v.info.shadow.position.y) - 0.127) < 1e-6, 'on-road shadow world Y must be 0.127 (got ' + (v.pos.y + v.info.shadow.position.y) + ')');
  assert.ok(Math.abs(v.info.shadowMat.opacity - 0.24) < 1e-6, 'on-road shadow opacity with shadows ON must be 0.24');

  // Jump to y = 0.6: world Y stays pinned at 0.127 while opacity fades to (1 - 0.6 / 1.2) * 0.24 = 0.12
  v.pos.y = 0.6;
  v.vy = 0;
  G.modules.vehicle.update(0.0001, G);
  var worldY = v.pos.y + v.info.shadow.position.y;
  assert.strictEqual(v.info.shadow.visible, true, 'shadow stays visible at y=0.6');
  assert.ok(Math.abs(worldY - 0.127) < 1e-6, 'airborne shadow world Y must stay pinned at 0.127 (got ' + worldY + ')');
  assert.ok(Math.abs(v.info.shadowMat.opacity - 0.24 * (1 - 0.6 / 1.2)) < 1e-4, 'airborne shadow opacity must fade to 0.12 (got ' + v.info.shadowMat.opacity + ')');

  // Clean fallback to groundHeight when surfaceHeight is absent
  delete world.surfaceHeight;
  v.pos.y = 0;
  v.vy = 0;
  G.modules.vehicle.update(0.016, G);
  assert.ok(Math.abs((v.pos.y + v.info.shadow.position.y) - 0.015) < 1e-6, 'fallback shadow world Y must be groundHeight + 0.015');
});

// 9. Remote createVisual() syncs PMREM environmentReady, night envMapIntensity, shadow height fade, and cleans up on dispose()
test('remote createVisual syncs PMREM env, night envMapIntensity, shadow height hiding, and dispose cleanup', function () {
  var world = makeWallWorld(null, {
    envIntensity: 0.7,
    groundHeight: function () { return 0; },
    surfaceHeight: function () { return 0.112; }
  });
  var h = createHarness({ world: world, shadows: true, timeOfDay: 0.5 });
  var G = h.Game;

  var vis = G.vehicle.createVisual('sedan', 0x336699);
  assert.strictEqual(vis.info.shadow.visible, true, 'remote shadow visible on init');
  assert.ok(Math.abs((vis.mesh.position.y + vis.info.shadow.position.y) - 0.127) < 1e-6, 'remote shadow pinned to 0.127 on init');

  // Simulate fallback cubemap set before HDRI PMREM finishes baking
  var fallbackEnv = { isCubeTexture: true };
  vis.info.bodyMat.envMap = fallbackEnv;
  vis.info.bodyMat.needsUpdate = false;

  G.scene.environment = { isTexture: true };
  G.emit('environmentReady');
  assert.strictEqual(vis.info.bodyMat.envMap, null, 'remote bodyMat.envMap must clear to null on environmentReady');
  assert.strictEqual(vis.info.bodyMat.needsUpdate, true, 'remote bodyMat.needsUpdate must be flagged on environmentReady');

  // Night envIntensity sync + shadow hidden at y = 3.0 even if caller only moves vis.mesh.position
  world.envIntensity = 0.22;
  G.state.timeOfDay = 0.02;
  vis.mesh.position.y = 3.0;
  G.modules.vehicle.update(0.016, G);
  var expectedNightEnvi = Math.max(0.25, Math.min(1.15, 0.22 * 1.45)) * 1.15;
  assert.ok(Math.abs(vis.info.bodyMat.envMapIntensity - expectedNightEnvi) < 1e-4, 'remote bodyMat.envMapIntensity must sync to night intensity (got ' + vis.info.bodyMat.envMapIntensity + ', expected ' + expectedNightEnvi + ')');
  assert.strictEqual(vis.info.shadow.visible, false, 'remote contact shadow must hide at y = 3.0');

  // vis.update() pins shadow and fades opacity at y = 0.6
  vis.mesh.position.y = 0.6;
  vis.update(0.016, { speed: 5, steer: 0.2 });
  assert.strictEqual(vis.info.shadow.visible, true, 'remote shadow visible at y = 0.6');
  assert.ok(Math.abs((vis.mesh.position.y + vis.info.shadow.position.y) - 0.127) < 1e-6, 'remote shadow world Y stays pinned at 0.127');
  assert.ok(Math.abs(vis.info.shadowMat.opacity - 0.12) < 1e-4, 'remote shadow opacity fades to 0.12 at y = 0.6');

  // After dispose(), remote visual is no longer referenced by environmentReady or update()
  vis.dispose();
  vis.info.bodyMat.envMap = fallbackEnv;
  vis.info.bodyMat.needsUpdate = false;
  vis.info.bodyMat.envMapIntensity = 9.9;
  vis.info.shadow.visible = true;
  vis.mesh.position.y = 3.0;
  G.emit('environmentReady');
  G.modules.vehicle.update(0.016, G);
  assert.strictEqual(vis.info.bodyMat.envMap, fallbackEnv, 'disposed remote visual must not be touched by environmentReady');
  assert.strictEqual(vis.info.bodyMat.needsUpdate, false, 'disposed remote visual must not be flagged by environmentReady');
  assert.strictEqual(vis.info.bodyMat.envMapIntensity, 9.9, 'disposed remote visual must not be updated by vehicle.update()');
  assert.strictEqual(vis.info.shadow.visible, true, 'disposed remote visual shadow must not be updated after dispose()');
});

console.log('ALL ' + passed + ' VEHICLE DURABILITY TESTS PASSED');
