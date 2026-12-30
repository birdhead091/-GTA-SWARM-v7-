'use strict';

var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ROOT = path.resolve(__dirname, '..');

function makeThreeMock() {
  function Vec3(x, y, z) { this.x = x || 0; this.y = y || 0; this.z = z || 0; }
  Vec3.prototype.set = function (x, y, z) { this.x = x; this.y = y; this.z = z; return this; };
  Vec3.prototype.copy = function (v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; };

  function Obj3D() {
    this.position = new Vec3();
    this.rotation = { x: 0, y: 0, z: 0, order: 'XYZ', set: function (x, y, z) { this.x = x; this.y = y; this.z = z; } };
    this.scale = new Vec3(1, 1, 1);
    this.children = [];
    this.userData = {};
    this.parent = null;
    this.visible = true;
    this.matrix = {};
  }
  Obj3D.prototype.add = function (c) { c.parent = this; this.children.push(c); return this; };
  Obj3D.prototype.remove = function (c) {
    var i = this.children.indexOf(c);
    if (i >= 0) this.children.splice(i, 1);
    c.parent = null;
    return this;
  };
  Obj3D.prototype.lookAt = function () {};
  Obj3D.prototype.updateMatrix = function () {};

  function BufferGeo() { this.attributes = {}; }
  BufferGeo.prototype.setAttribute = function (k, v) { this.attributes[k] = v; };
  BufferGeo.prototype.getAttribute = function (k) { return this.attributes[k]; };
  BufferGeo.prototype.computeVertexNormals = function () {};
  BufferGeo.prototype.computeBoundingSphere = function () {};
  BufferGeo.prototype.translate = function () {};
  BufferGeo.prototype.rotateX = function () {};
  BufferGeo.prototype.dispose = function () {};

  function Attr(arr, n) { this.array = arr; this.itemSize = n; this.needsUpdate = false; }

  function Mesh(geo, mat) { Obj3D.call(this); this.geometry = geo; this.material = mat; }
  Mesh.prototype = Object.create(Obj3D.prototype);

  function SkinnedMesh(geo, mat) { Mesh.call(this, geo, mat); this.skeleton = null; }
  SkinnedMesh.prototype = Object.create(Mesh.prototype);
  SkinnedMesh.prototype.bind = function (sk) { this.skeleton = sk; };

  function InstancedMesh(geo, mat, n) {
    Mesh.call(this, geo, mat);
    this.count = n;
    this.instanceMatrix = { needsUpdate: false, setUsage: function () {} };
  }
  InstancedMesh.prototype = Object.create(Mesh.prototype);
  InstancedMesh.prototype.setMatrixAt = function () {};

  function Skeleton(bones) { this.bones = bones; }
  Skeleton.prototype.dispose = function () {};

  return {
    Vector3: Vec3,
    Object3D: Obj3D,
    Group: Obj3D,
    Bone: Obj3D,
    BufferGeometry: BufferGeo,
    ConeGeometry: BufferGeo,
    RingGeometry: BufferGeo,
    Float32BufferAttribute: Attr,
    Uint16BufferAttribute: Attr,
    Mesh: Mesh,
    SkinnedMesh: SkinnedMesh,
    InstancedMesh: InstancedMesh,
    Skeleton: Skeleton,
    MeshLambertMaterial: function (o) { Object.assign(this, o || {}); },
    MeshBasicMaterial: function (o) { Object.assign(this, o || {}); },
    DoubleSide: 2,
    FrontSide: 0,
    AdditiveBlending: 2,
    DynamicDrawUsage: 35048
  };
}

function makeWorld(colliders) {
  var cols = colliders || [];
  return {
    size: 600,
    colliders: cols,
    roads: [],
    collide: function (x, z, r) {
      r = r || 0.5;
      var best = null, bp = 0;
      for (var i = 0; i < cols.length; i++) {
        var c = cols[i];
        var px = x < c.minX ? c.minX : (x > c.maxX ? c.maxX : x);
        var pz = z < c.minZ ? c.minZ : (z > c.maxZ ? c.maxZ : z);
        var dx = x - px, dz = z - pz, d2 = dx * dx + dz * dz;
        if (d2 >= r * r) continue;
        var nx, nz, pen;
        if (d2 > 1e-8) { var d = Math.sqrt(d2); nx = dx / d; nz = dz / d; pen = r - d; }
        else {
          var l = x - c.minX, rt = c.maxX - x, t = z - c.minZ, bt = c.maxZ - z, m = Math.min(l, rt, t, bt);
          nx = 0; nz = 0;
          if (m === l) { nx = -1; pen = l + r; } else if (m === rt) { nx = 1; pen = rt + r; }
          else if (m === t) { nz = -1; pen = t + r; } else { nz = 1; pen = bt + r; }
        }
        if (pen > bp) { bp = pen; best = { x: x + nx * pen, z: z + nz * pen, nx: nx, nz: nz, pen: pen }; }
      }
      return best;
    },
    isWater: function () { return false; },
    groundHeight: function () { return 0; },
    zoneAt: function () { return { id: 'downtown', type: 'city', nameZh: '霓虹灣市中心' }; },
    randomRoadPoint: function () { return null; },
    randomSidewalkPoint: function () { return null; }
  };
}

function createHarness(opts) {
  opts = opts || {};
  var THREE = makeThreeMock();
  var coreCode = fs.readFileSync(path.join(ROOT, 'js', 'core.js'), 'utf8');
  var aiCode = fs.readFileSync(path.join(ROOT, 'js', 'ai.js'), 'utf8');
  var win = {};
  var ctx = {
    window: win,
    THREE: THREE,
    Math: Math,
    Uint16Array: Uint16Array,
    Float32Array: Float32Array,
    console: { error: function () {}, warn: function () {}, log: function () {} },
    setTimeout: setTimeout,
    clearTimeout: clearTimeout
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(coreCode, ctx, { filename: 'js/core.js' });

  var G = win.Game;
  G.scene = new THREE.Group();
  G.world = makeWorld(opts.colliders || []);
  G.settings = { quality: 'low', shadows: false };
  G.state = {
    running: true,
    player: {
      pos: new THREE.Vector3(0, 0, 0),
      yaw: 0,
      hp: 100,
      money: 500,
      wanted: 0,
      vehicle: null,
      alive: true
    },
    peds: [],
    cops: [],
    vehicles: [],
    helis: [],
    search: null
  };
  G.setWanted = function (lvl) {
    G.state.player.wanted = lvl;
    G.emit('wantedChanged', { level: lvl });
  };
  G.vehicle = opts.vehicle || {
    types: ['sedan', 'police'],
    spawn: function () { return null; }
  };

  vm.runInNewContext(aiCode, ctx, { filename: 'js/ai.js' });
  G.modules.ai.init(G);
  return { Game: G, THREE: THREE };
}

function step(G, seconds, dt) {
  dt = dt || 0.1;
  var n = Math.ceil(seconds / dt);
  for (var i = 0; i < n; i++) G.modules.ai.update(dt, G);
}

var passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('ok - ' + name);
}

// 1. 1-star and 3-star hidden behind a wall collider inside S.search clears to wanted === 0
test('1-star and 3-star hidden behind wall inside S.search decay to 0 with evadeProgress 0 -> >0 -> 0', function () {
  var wallRoom = [
    { minX: -20, maxX: 20, minZ: 4, maxZ: 6, h: 12 },
    { minX: -20, maxX: 20, minZ: -6, maxZ: -4, h: 12 },
    { minX: 4, maxX: 6, minZ: -20, maxZ: 20, h: 12 },
    { minX: -6, maxX: -4, minZ: -20, maxZ: 20, h: 12 }
  ];

  [1, 3].forEach(function (stars) {
    var h = createHarness({ colliders: wallRoom });
    var G = h.Game;
    G.setWanted(stars);
    // Spawn a foot cop outside the wall so the player is genuinely hiding behind cover
    G.ai.spawnCop(12, 0, false);

    assert.strictEqual(G.state.evadeProgress, 0, stars + '* starts with evadeProgress 0');
    assert.strictEqual(G.state.wantedSeen, true, stars + '* starts seen');

    var sawProgress = false;
    var sawSearchInside = false;
    var maxProgress = 0;
    var elapsed = 0;
    while (G.state.player.wanted > 0 && elapsed < 40) {
      G.modules.ai.update(0.1, G);
      elapsed += 0.1;
      if (G.state.search) {
        var s = G.state.search;
        var dx = G.state.player.pos.x - s.x, dz = G.state.player.pos.z - s.z;
        if (dx * dx + dz * dz < s.r * s.r) sawSearchInside = true;
      }
      if (G.state.evadeProgress > 0) {
        sawProgress = true;
        if (G.state.evadeProgress > maxProgress) maxProgress = G.state.evadeProgress;
      }
    }

    assert.strictEqual(G.state.player.wanted, 0, stars + '* wanted must decay to 0 inside S.search');
    assert.strictEqual(sawSearchInside, true, stars + '* player stayed inside S.search while evading');
    assert.strictEqual(sawProgress, true, stars + '* evadeProgress must become > 0');
    assert.ok(maxProgress > 0.5, stars + '* evadeProgress must advance toward 1');
    assert.strictEqual(G.state.evadeProgress, 0, stars + '* evadeProgress resets to 0 on clear');
    assert.strictEqual(G.state.wantedSeen, false, stars + '* wantedSeen resets to false on clear');
    assert.strictEqual(G.state.search, null, stars + '* search resets to null on clear');
  });
});

// 2. Escaping outside S.search clears faster than hiding inside S.search
test('escaping outside S.search clears wanted faster than hiding inside S.search', function () {
  var wallRoom = [
    { minX: -20, maxX: 20, minZ: 4, maxZ: 6, h: 12 },
    { minX: -20, maxX: 20, minZ: -6, maxZ: -4, h: 12 },
    { minX: 4, maxX: 6, minZ: -20, maxZ: 20, h: 12 },
    { minX: -6, maxX: -4, minZ: -20, maxZ: 20, h: 12 }
  ];

  function measureClearTime(escapeOutside) {
    var h = createHarness({ colliders: wallRoom });
    var G = h.Game;
    G.setWanted(2);
    var elapsed = 0;
    var escaped = false;
    while (G.state.player.wanted > 0 && elapsed < 40) {
      G.modules.ai.update(0.1, G);
      elapsed += 0.1;
      // Keep any spawned cops away so we purely measure search-circle decay speed
      for (var i = 0; i < G.state.cops.length; i++) {
        G.state.cops[i].pos.set(200, 0, 200);
      }
      if (escapeOutside && G.state.search && !escaped) {
        escaped = true;
        G.state.player.pos.set(G.state.search.x + 150, 0, G.state.search.z);
      }
    }
    assert.strictEqual(G.state.player.wanted, 0, 'wanted should clear');
    return elapsed;
  }

  var tInside = measureClearTime(false);
  var tOutside = measureClearTime(true);
  assert.ok(tOutside < tInside - 3, 'escaping outside (' + tOutside.toFixed(1) + 's) must be noticeably faster than hiding inside (' + tInside.toFixed(1) + 's)');
});

// 3. Foot cop at 10m and cop car at 12m behind a solid wall collider do NOT spot the player
test('foot cop at 10m and cop car at 12m behind solid wall do not spot player', function () {
  // Solid wall along x in [4, 6], spanning z in [-30, 30]
  var wall = [{ minX: 4, maxX: 6, minZ: -30, maxZ: 30, h: 10 }];
  var spawnedCar = null;
  var h = createHarness({
    colliders: wall,
    vehicle: {
      types: ['police'],
      spawn: function (type, x, z, yaw) {
        var v = {
          type: type,
          pos: new h.THREE.Vector3(x, 0, z),
          yaw: yaw || 0,
          speed: 0,
          dead: false,
          driver: 'cop',
          control: { throttle: 0, steer: 0, brake: 0 },
          mesh: new h.THREE.Group()
        };
        h.Game.state.vehicles.push(v);
        spawnedCar = v;
        return v;
      }
    }
  });
  var G = h.Game;
  G.world.randomRoadPoint = function () { return { x: 100, z: 0, yaw: 0 }; };
  G.setWanted(1);

  // Place a foot cop at 10m behind the wall and a cop car at 12m behind the wall
  var cop = G.ai.spawnCop(10, 0, false);
  var carEnt = G.ai.spawnCopCar();
  assert.ok(carEnt && spawnedCar, 'cop car should spawn');
  spawnedCar.pos.set(12, 0, 0);

  // Advance past knownT (3.0s) + seenT (0.25s) while pinning units behind the wall
  for (var i = 0; i < 40; i++) {
    cop.pos.set(10, 0, 0);
    spawnedCar.pos.set(12, 0, 0);
    // Keep any extra spawned cops far away
    for (var j = 0; j < G.state.cops.length; j++) {
      if (G.state.cops[j] !== cop) G.state.cops[j].pos.set(200, 0, 200);
    }
    G.modules.ai.update(0.1, G);
  }

  assert.strictEqual(G.state.wantedSeen, false, 'foot cop at 10m and cop car at 12m behind wall must NOT see player');
  assert.strictEqual(G.ai.seen, false, 'Game.ai.seen must be false behind wall');
});

// 4. 4-star helicopter loses sight behind tall building collider (h = 24), allowing wanted to decay to 0
test('4-star helicopter loses sight behind tall building (h=24) and wanted decays to 0', function () {
  // Tall building enclosure (h = 24) around player at (0,0) with walls at 6..18m
  var tallBuildings = [
    { minX: -22, maxX: 22, minZ: 6, maxZ: 18, h: 24 },
    { minX: -22, maxX: 22, minZ: -18, maxZ: -6, h: 24 },
    { minX: 6, maxX: 18, minZ: -22, maxZ: 22, h: 24 },
    { minX: -18, maxX: -6, minZ: -22, maxZ: 22, h: 24 }
  ];
  var h = createHarness({ colliders: tallBuildings });
  var G = h.Game;
  G.setWanted(4);

  var heli = G.ai.spawnHeli();
  // Put helicopter directly across the east 24m building, spotlight aimed right at player
  heli.pos.set(28, 28, 0);
  heli.aimX = 0;
  heli.aimZ = 0;

  // Step past knownT (3.0s) + seenT (0.25s)
  for (var i = 0; i < 40; i++) {
    for (var j = 0; j < G.state.cops.length; j++) G.state.cops[j].pos.set(200, 0, 200);
    G.modules.ai.update(0.1, G);
  }
  assert.strictEqual(G.state.wantedSeen, false, '4-star helicopter must lose sight behind h=24 building');

  // Continue ticking until 4-star wanted decays completely to 0
  var elapsed = 4.0;
  while (G.state.player.wanted > 0 && elapsed < 45) {
    for (var k = 0; k < G.state.cops.length; k++) G.state.cops[k].pos.set(200, 0, 200);
    G.modules.ai.update(0.1, G);
    elapsed += 0.1;
  }

  assert.strictEqual(G.state.player.wanted, 0, '4-star wanted must decay to 0 while occluded from helicopter');
  assert.strictEqual(G.state.wantedSeen, false, 'wantedSeen false after 4-star clear');
  assert.strictEqual(G.state.evadeProgress, 0, 'evadeProgress 0 after 4-star clear');
  assert.strictEqual(heli.leave, true, 'helicopter should leave once wanted clears');
});

// 5. 4-star heli burst started in the open immediately cancels when player moves behind a building collider
test('4-star heli burst cancels immediately with zero further damage when player moves behind building', function () {
  var building = [{ minX: 6, maxX: 18, minZ: -20, maxZ: 20, h: 24 }];
  var h = createHarness({ colliders: building });
  var G = h.Game;
  var dmgCalls = 0;
  G.damagePlayer = function () { dmgCalls++; };
  G.state.player.pos.set(24, 0, 0);
  G.setWanted(4);

  var heli = G.ai.spawnHeli();
  heli.pos.set(40, 28, 0);
  heli.aimX = 24;
  heli.aimZ = 0;
  heli.cool = 0;

  var origRandom = Math.random;
  Math.random = function () { return 0; };
  try {
    // Tick 1 in open: starts 4-round burst
    for (var j = 0; j < G.state.cops.length; j++) G.state.cops[j].pos.set(200, 0, 200);
    G.modules.ai.update(0.1, G);
    assert.strictEqual(heli.burst, 4, 'burst must start in the open');

    // Tick 2 in open: fires 1 round and damages player
    heli.pos.set(40, 28, 0);
    for (var k = 0; k < G.state.cops.length; k++) G.state.cops[k].pos.set(200, 0, 200);
    G.modules.ai.update(0.1, G);
    assert.strictEqual(heli.burst, 3, 'burst must advance while player is in the open');
    assert.strictEqual(dmgCalls, 1, 'burst must deal damage while unoccluded');

    // Move player behind building collider; active burst must cancel immediately with zero further damage
    G.state.player.pos.set(0, 0, 0);
    for (var stepIdx = 0; stepIdx < 6; stepIdx++) {
      heli.pos.set(40, 28, 0);
      for (var c = 0; c < G.state.cops.length; c++) G.state.cops[c].pos.set(200, 0, 200);
      G.modules.ai.update(0.1, G);
      assert.strictEqual(heli.burst, 0, 'burst must be cancelled immediately when occluded (step ' + stepIdx + ')');
      assert.strictEqual(dmgCalls, 1, 'must deal zero further damage once occluded (step ' + stepIdx + ')');
    }
  } finally {
    Math.random = origRandom;
  }
});

// 6. 4.5m-tall gas station building collider blocks low heli sight ray (rayY ~ 2.33m < 4.5m)
test('4.5m gas station building blocks heli sight ray and wanted decays cleanly', function () {
  var gasStation = [{ minX: 1, maxX: 9, minZ: -8, maxZ: 8, h: 4.5 }];
  var h = createHarness({ colliders: gasStation });
  var G = h.Game;
  G.setWanted(4);

  var heli = G.ai.spawnHeli();
  // Ray from (32, 28, 0) to (0, 1.5, 0) crosses x=1 at t=31/32 -> rayY = 28 - 26.5*(31/32) ~= 2.33m < 4.5m
  for (var i = 0; i < 40; i++) {
    heli.pos.set(32, 28, 0);
    heli.aimX = 0;
    heli.aimZ = 0;
    for (var j = 0; j < G.state.cops.length; j++) G.state.cops[j].pos.set(200, 0, 200);
    G.modules.ai.update(0.1, G);
  }
  assert.strictEqual(G.state.wantedSeen, false, '4.5m gas station must block heli sight ray');

  var elapsed = 4.0;
  while (G.state.player.wanted > 0 && elapsed < 45) {
    heli.pos.set(32, 28, 0);
    heli.aimX = 0;
    heli.aimZ = 0;
    for (var k = 0; k < G.state.cops.length; k++) G.state.cops[k].pos.set(200, 0, 200);
    G.modules.ai.update(0.1, G);
    elapsed += 0.1;
  }
  assert.strictEqual(G.state.player.wanted, 0, 'wanted must decay cleanly to 0 behind 4.5m gas station');
  assert.strictEqual(G.state.wantedSeen, false, 'wantedSeen false after decay');
  assert.strictEqual(G.state.evadeProgress, 0, 'evadeProgress 0 after decay');
  assert.strictEqual(heli.leave, true, 'helicopter should leave after wanted clears');
});

// 7. Direct Game.ai.clearCops() resets evadeProgress and wantedSeen
test('Game.ai.clearCops() resets evadeProgress and wantedSeen', function () {
  var wallRoom = [
    { minX: -20, maxX: 20, minZ: 4, maxZ: 6, h: 12 },
    { minX: -20, maxX: 20, minZ: -6, maxZ: -4, h: 12 },
    { minX: 4, maxX: 6, minZ: -20, maxZ: 20, h: 12 },
    { minX: -6, maxX: -4, minZ: -20, maxZ: 20, h: 12 }
  ];
  var h = createHarness({ colliders: wallRoom });
  var G = h.Game;

  // Case A: evading with non-zero evadeProgress
  G.setWanted(2);
  for (var i = 0; i < 80 && G.state.evadeProgress <= 0; i++) {
    for (var j = 0; j < G.state.cops.length; j++) G.state.cops[j].pos.set(200, 0, 200);
    G.modules.ai.update(0.1, G);
  }
  assert.ok(G.state.evadeProgress > 0, 'precondition: evadeProgress > 0 while evading');
  G.ai.clearCops();
  assert.strictEqual(G.state.evadeProgress, 0, 'clearCops must reset evadeProgress to 0');
  assert.strictEqual(G.state.wantedSeen, false, 'clearCops must reset wantedSeen to false');
  assert.strictEqual(G.state.search, null, 'clearCops must reset search to null');

  // Case B: actively spotted with wantedSeen === true
  G.setWanted(0);
  G.setWanted(2);
  assert.strictEqual(G.state.wantedSeen, true, 'precondition: wantedSeen true after setWanted');
  G.ai.clearCops();
  assert.strictEqual(G.state.wantedSeen, false, 'clearCops must reset wantedSeen to false when spotted');
  assert.strictEqual(G.state.evadeProgress, 0, 'clearCops must keep evadeProgress at 0');
});

console.log('ALL ' + passed + ' WANTED DECAY TESTS PASSED');
