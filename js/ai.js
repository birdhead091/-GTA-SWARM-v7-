/* js/ai.js */
(function () {
  'use strict';
  var Game = window.Game = window.Game || { modules: {}, state: {} };
  Game.modules = Game.modules || {};
  Game.state = Game.state || {};
  var S = Game.state;
  const { clamp, rand, pick, wrap, hexRgb: rgb, bindEvents } = Game.u;
  const { isWater, waterLevel: waterY, groundAt: groundY, visualSurfaceAt, zoneAt } = Game.wq;
  const { GeomBuilder, disposeObj } = Game.gfx;
  S.peds = S.peds || [];
  S.cops = S.cops || [];
  S.vehicles = S.vehicles || [];
  S.helis = S.helis || [];
  if (S.search === undefined) S.search = null;
  if (S.wantedSeen === undefined) S.wantedSeen = false;
  if (S.evadeProgress === undefined) S.evadeProgress = 0;

  // ---------- tunables ----------
  var PED_SPAWN_MIN = 20, PED_SPAWN_MAX = 72, PED_DESPAWN = 108;
  var TRAFFIC_SPAWN_MIN = 38, TRAFFIC_SPAWN_MAX = 125, TRAFFIC_DESPAWN = 160;
  var HEAT_LEVELS = [1, 4, 8, 14, 22];
  var FOOT_COPS = [0, 2, 3, 4, 5, 6];
  var COP_CARS = [0, 1, 2, 3, 4, 5];            // v7 police tuning: cars per star level (hard cap COP_CAR_MAX total)
  var COP_CAR_MAX = 6, COP_SPAWN_GAP = 12, COP_SPEED_FRAC = 0.85;
  function lowQ() { return !!(Game.settings && Game.settings.quality === 'low'); }
  function shadowsOn() { return !!(Game.settings && Game.settings.shadows !== false && !lowQ()); }
  function pedTarget() { return lowQ() ? 18 : 44; }
  function trafficTarget() { return lowQ() ? 8 : 16; }
  function boatTarget() { return lowQ() ? 1 : 3; }
  function gatorTarget() { return lowQ() ? 1 : 3; }

  // ---------- helpers ----------
  function dist2(ax, az, bx, bz) { var dx = ax - bx, dz = az - bz; return dx * dx + dz * dz; }
  function wpick(list) {
    var t = 0, i;
    for (i = 0; i < list.length; i++) t += list[i][1];
    var r = Math.random() * t;
    for (i = 0; i < list.length; i++) {
      r -= list[i][1];
      if (r <= 0) return list[i][0];
    }
    return list[0][0];
  }
  function shade(hex, f) {
    var r = Math.min(255, Math.round(((hex >> 16) & 255) * f));
    var g = Math.min(255, Math.round(((hex >> 8) & 255) * f));
    var b = Math.min(255, Math.round((hex & 255) * f));
    return (r << 16) | (g << 8) | b;
  }

  var DUMMY_P = { pos: new THREE.Vector3(), alive: true, wanted: 0 };
  var clock = 0;
  function plr() { return S.player || DUMMY_P; }
  function ppos() { return plr().pos || DUMMY_P.pos; }
  function worldOK() { return !!Game.world; }
  function vehOK() { return !!(Game.vehicle && Game.vehicle.spawn); }
  function addToScene(o) { if (Game.scene && o) Game.scene.add(o); }
  function rmFromScene(o) {
    if (o && o.parent) o.parent.remove(o);
    else if (Game.scene && o) Game.scene.remove(o);
  }
  function emit(n, d) { if (Game.emit) Game.emit(n, d); }
  function feed(text) { emit('killFeed', { text: text }); }
  function hasType(t) { var ts = Game.vehicle && Game.vehicle.types; return !!(ts && ts.indexOf && ts.indexOf(t) >= 0); }
  function isBoatType(t) {
    var V = Game.vehicle;
    if (V && typeof V.isBoat === 'function') { try { return !!V.isBoat(t); } catch (e) {} }
    return t === 'boat';
  }
  function isBoatVeh(v) { return !!(v && (v.isBoat || isBoatType(v.type))); }

  // ---------- world queries (all guarded) ----------
  function worldHalf() { var w = Game.world; return ((w && w.size) || 600) / 2; }
  function placeHuman(o, ground = groundY(o.pos.x, o.pos.z)) {
    const { x, y, z } = o.pos;
    const lift = Math.max(0, visualSurfaceAt(x, z) - ground);
    const fade = clamp(1 - ((y || 0) - ground) / 0.25, 0, 1);
    o.mesh.position.set(x, (y || 0) + lift * fade, z);
  }
  function zoneType(x, z) {
    var zn = zoneAt(x, z);
    if (zn && zn.type) return zn.type;
    var w = Game.world, bx = (w && typeof w.beachX === 'number') ? w.beachX : worldHalf() * 0.87;
    if (!zn && x > bx) return 'beach';
    return 'city';
  }
  var ZONE_DEFAULT_NAME = { beach: '霓虹灣海灘', swamp: '鋸草濕地', marina: '霓虹灣遊艇碼頭', industrial: '哈爾登港', suburb: '棕櫚林住宅區', highway: '索拉拉堤道', city: '霓虹灣市中心' };
  function zoneName(x, z) {
    var zn = zoneAt(x, z);
    if (zn && (zn.nameZh || zn.name)) return zn.nameZh || zn.name;
    return ZONE_DEFAULT_NAME[zoneType(x, z)] || '霓虹灣';
  }
  function blocked(x, z, r) {
    var w = Game.world;
    if (!w || !w.collide) return false;
    try { return !!w.collide(x, z, r); } catch (e) { return false; }
  }
  function inWorld(x, z) { var h = worldHalf() - 6; return x > -h && x < h && z > -h && z < h; }
  function collide(pos, r) {
    var w = Game.world;
    if (!w || !w.collide) return false;
    var c = w.collide(pos.x, pos.z, r);
    if (c && typeof c.pen === 'number' && typeof c.nx === 'number') {
      pos.x += c.nx * c.pen; pos.z += c.nz * c.pen;
      return true;
    }
    return false;
  }
  function sidewalkPoint() {
    var w = Game.world;
    if (w && w.randomSidewalkPoint) { try { return w.randomSidewalkPoint(); } catch (e) {} }
    return null;
  }
  function pointNearPlayer(minD, maxD) {
    var pp = ppos(), i, p;
    for (i = 0; i < 14; i++) {
      p = sidewalkPoint();
      if (!p) break;
      var d2 = dist2(p.x, p.z, pp.x, pp.z);
      if (d2 > minD * minD && d2 < maxD * maxD && !isWater(p.x, p.z)) return { x: p.x, z: p.z };
    }
    for (i = 0; i < 10; i++) {
      var a = Math.random() * Math.PI * 2, d = rand(minD, maxD);
      var x = pp.x + Math.sin(a) * d, z = pp.z + Math.cos(a) * d;
      if (!isWater(x, z) && !blocked(x, z, 0.5)) return { x: x, z: z };
    }
    var a2 = Math.random() * Math.PI * 2, d3 = rand(minD, maxD);
    return { x: pp.x + Math.sin(a2) * d3, z: pp.z + Math.cos(a2) * d3 };
  }
  // world.js draws 80 m slabs with 6 m perimeter paving. Its audio surfaceAt
  // and randomSidewalkPoint fallback are not guarantees of walkable pavement.
  // Keep centre-safe strips in small cells, excluding unpaved shoulder centre lines.
  let walkWorld, walkCells;
  const FOOT = 0.46;
  function walkKey(x, z) { return (x >> 5) * 64 + (z >> 5); }
  function buildWalks(w) {
    walkWorld = w;
    walkCells = new Map();
    function strip(x0, z0, x1, z1) {
      const s = { x0: x0 + FOOT, z0: z0 + FOOT, x1: x1 - FOOT, z1: z1 - FOOT,
        vertical: z1 - z0 > x1 - x0 };
      for (let i = x0 >> 5; i <= x1 >> 5; i++) for (let j = z0 >> 5; j <= z1 >> 5; j++) {
        const key = i * 64 + j;
        if (!walkCells.has(key)) walkCells.set(key, []);
        walkCells.get(key).push(s);
      }
    }
    for (const {cx: x, cz: z, park} of w.blocks) {
      if (park) {
        strip(x - 40, z - 2.5, x + 40, z + 2.5);
        strip(x - 2.5, z - 40, x + 2.5, z + 40);
        continue;
      }
      for (const d of [-37, 37]) {
        strip(x + d - 3, z - 40, x + d + 3, z + 40);
        strip(x - 40, z + d - 3, x + 40, z + d + 3);
      }
    }
    // Hotel frontage is interrupted by every east-west road.
    for (let z = -300; z <= 300; z += 100) strip(284, z - 40, 290, z + 40);
    strip(310, -360, 318, 445);
    strip(318, -360, 326, 445);
    strip(260, 360, 310, 368);
    strip(300, -368, w.shoreX, -360);
    strip(-345, -425, 300, -411);
  }
  function walksAt(x, z) {
    if (!Game.world || !Game.world.blocks) return null;
    if (walkWorld !== Game.world) buildWalks(Game.world);
    return walkCells.get(walkKey(Math.floor(x), Math.floor(z)));
  }
  function insideWalk(s, x, z) {
    return x >= s.x0 && x <= s.x1 && z >= s.z0 && z <= s.z1;
  }
  function walkAt(x, z, previous) {
    const list = walksAt(x, z);
    let found = null;
    if (list) for (const s of list) if (insideWalk(s, x, z)) {
      if (s !== previous) return s;
      found = s;
    }
    return found;
  }
  function clearFoot(x, z) {
    // flatW drops whole 2 m cells by their centres. The quay starts at
    // -345, so its cut extends one metre beyond both canal boundaries.
    if (!inWorld(x, z) || Game.world.collide(x, z, FOOT) || isWater(x, z)) return false;
    if (z < -291 + FOOT && x > -113 - FOOT && x < -87 + FOOT) return false;
    return true;
  }
  function walkable(x, z) { return !!walkAt(x, z) && clearFoot(x, z); }
  function findSpawnPoint(minD, maxD) {
    const pp = ppos();
    for (let i = 0; i < 32; i++) {
      const a = Math.random() * Math.PI * 2, d = i < 12 ? rand(minD, maxD) : maxD;
      const px = pp.x + Math.sin(a) * d, pz = pp.z + Math.cos(a) * d;
      const list = walksAt(px, pz);
      if (!list) continue;
      const s = pick(list);
      const x = s.vertical ? rand(s.x0, s.x1) : clamp(px, s.x0, s.x1);
      const z = s.vertical ? clamp(pz, s.z0, s.z1) : rand(s.z0, s.z1);
      const dd = dist2(x, z, pp.x, pp.z);
      if (dd < minD * minD || dd > maxD * maxD || !clearFoot(x, z)) continue;
      if (S.peds.some(p => p && p.pos && dist2(x, z, p.pos.x, p.pos.z) < 1)) continue;
      return { x, z, zone: zoneType(x, z) };
    }
    return null;
  }

  // ---------- merged vertex-colour geometry builder ----------
  // Props need tapered boxes, rotated cylinders and optional rigid bone indices.
  const faces = [[0, 2, 6, 4], [1, 3, 7, 5], [0, 1, 5, 4], [2, 3, 7, 6], [0, 1, 3, 2], [4, 5, 7, 6]];
  function transform(x, y, z, { rx = 0, ry = 0, rz = 0 } = {}) {
    const sx = Math.sin(rx), cx = Math.cos(rx), sy = Math.sin(ry), cy = Math.cos(ry);
    const sz = Math.sin(rz), cz = Math.cos(rz);
    return (u, v, w) => {
      const dy = v * cx - w * sx, dz = v * sx + w * cx, dx = u * cz - dy * sz;
      return [x + (dx * cy + dz * sy), y + (u * sz + dy * cz), z + (-dx * sy + dz * cy)];
    };
  }
  class PropBuilder extends GeomBuilder {
    constructor(skinned) {
      super();
      this.bones = skinned ? [] : null;
    }
    face(a, b, c, x, y, z, color, bone) {
      const u = b[0] - a[0], v = b[1] - a[1], w = b[2] - a[2];
      const i = c[0] - a[0], j = c[1] - a[1], k = c[2] - a[2];
      const nx = v * k - w * j, ny = w * i - u * k, nz = u * j - v * i;
      if (nx * nx + ny * ny + nz * nz < 1e-16) return;
      const outward = nx * (a[0] - x) + ny * (a[1] - y) + nz * (a[2] - z) >= 0;
      this.addTri(a, outward ? b : c, outward ? c : b, color, [nx, ny, nz]);
      if (this.bones) this.bones.push(bone, bone, bone);
    }
    box(x, y, z, w, h, d, hex, bone = 0, options = {}) {
      const point = transform(x, y, z, options), color = rgb(hex);
      const vertices = Array.from({ length: 8 }, (_, i) => {
        const width = i & 2 ? options.tw ?? w : w, depth = i & 2 ? options.td ?? d : d;
        return point(i & 1 ? width / 2 : -width / 2, i & 2 ? h / 2 : -h / 2,
          i & 4 ? depth / 2 : -depth / 2).map(Math.fround);
      });
      for (const [a, b, c, e] of faces) {
        this.face(vertices[a], vertices[b], vertices[c], x, y, z, color, bone);
        this.face(vertices[a], vertices[c], vertices[e], x, y, z, color, bone);
      }
      return this;
    }
    cyl(x, y, z, rt, rb, h, segments, hex, bone = 0, options) {
      const point = transform(x, y, z, options), colors = [].concat(hex).map(rgb);
      const top = point(0, h / 2, 0), bottom = point(0, -h / 2, 0);
      let t0 = point(0, h / 2, rt), b0 = point(0, -h / 2, rb);
      for (let i = 0; i < segments; i++) {
        const a = (i + 1) / segments * 6.28318, color = colors[i % colors.length];
        const t1 = point(Math.sin(a) * rt, h / 2, Math.cos(a) * rt);
        const b1 = point(Math.sin(a) * rb, -h / 2, Math.cos(a) * rb);
        this.face(t0, b0, b1, x, y, z, color, bone);
        this.face(t0, b1, t1, x, y, z, color, bone);
        if (rt > 0) this.face(top, t0, t1, x, y, z, color, bone);
        if (rb > 0) this.face(bottom, b0, b1, x, y, z, color, bone);
        t0 = t1;
        b0 = b1;
      }
      return this;
    }
    build() {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
      if (this.bones) {
        const indices = new Uint16Array(this.bones.length * 4), weights = new Float32Array(indices.length);
        for (let i = 0; i < this.bones.length; i++) {
          indices[4 * i] = this.bones[i];
          weights[4 * i] = 1;
        }
        g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(indices, 4));
        g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4));
      }
      g.computeVertexNormals();
      g.computeBoundingSphere();
      return g;
    }
  }

  var MATS = {};
  // fallback for headless test mocks that omit MeshStandardMaterial
  function stdMatCtor() { return THREE.MeshStandardMaterial || THREE.MeshLambertMaterial; }
  function skinMat() { return MATS.sk || (MATS.sk = new (stdMatCtor())({ vertexColors: true, skinning: true, roughness: 0.78, metalness: 0.03, envMapIntensity: 0.48 })); }
  function vcMat(ds) {
    var k = ds ? 'vcd' : 'vc';
    return MATS[k] || (MATS[k] = new (stdMatCtor())({ vertexColors: true, roughness: 0.70, metalness: 0.08, envMapIntensity: 0.55, side: ds ? THREE.DoubleSide : THREE.FrontSide }));
  }
  function bone(parent, x, y, z) { var b = new THREE.Bone(); b.position.set(x, y, z); if (parent) parent.add(b); return b; }
  function makeSkinned(geo, bones, materials) {
    var m = new THREE.SkinnedMesh(geo, materials || skinMat());
    m.add(bones[0]);
    m.bind(new THREE.Skeleton(bones));
    m.rotation.order = 'YXZ';
    return m;
  }

  // NPC profiles, social behaviour, interiors and aircraft from guo11223344/guo11223344-gta-swarm (09d9afc).
  // ---------- people: palettes & looks ----------
  var SKIN = [0xffdfc4, 0xf6d2b4, 0xf1c8a0, 0xe8b88e, 0xe0ac80, 0xd9a577, 0xc68642, 0xb07a4a, 0xa86b3c, 0x8d5524, 0x75481f, 0x6b4226, 0x5c3a21];
  var HAIRC = [0x111111, 0x1e140c, 0x2b1a10, 0x3a2414, 0x5a3519, 0x8a5a2b, 0xc9a050, 0xe2cf8e, 0xa0301c, 0x111111, 0x2b1a10, 0x5a3519];
  var HAIRDYE = [0xff4fa3, 0x4fc3ff, 0x9b5de5, 0x34d399, 0xff7a2f];
  var EYES = [0x3b2314, 0x5a3a1a, 0x2e6fa8, 0x3f7f4f, 0x222222, 0x6b5a3a];
  var BRIGHT = [0xe63946, 0x2a9df4, 0x2ec4b6, 0xffbe0b, 0xfb5607, 0xff006e, 0x8338ec, 0x06d6a0, 0xef476f, 0x118ab2, 0xf4a261, 0x9b5de5];
  var CASUAL = [0x2c3e50, 0x7f8c8d, 0xc0392b, 0x2980b9, 0x27ae60, 0xf1c40f, 0x8e44ad, 0xecf0f1, 0xe67e22, 0x16a085, 0x34495e, 0xd35400, 0x95a5a6, 0x1abc9c];
  var PANTS = [0x2c3e50, 0x34495e, 0x1b1b1b, 0x6b4f2a, 0x4a6fa5, 0x555555, 0x7a6a4f, 0x3b5a3b, 0x3b5b8a, 0x23395d];
  var SHORTS = [0xc8b48a, 0x4a6fa5, 0x2c3e50, 0x8a7f5a, 0xe0d6c0, 0x556b2f, 0x1b1b1b, 0xd4a373];
  var PASTEL = [0xffc8dd, 0xbde0fe, 0xcaffbf, 0xfdffb6, 0xffd6a5, 0xa0c4ff, 0xf1f1f1, 0xffadad];
  var SUITS = [0x1c2430, 0x2b2b2b, 0x3a3f4a, 0x4a3a2a, 0x22303f, 0x5a5f66];
  var TIES = [0xa4161a, 0x1d3557, 0x6a040f, 0xe9c46a, 0x2a9d8f, 0x5e548e];
  var SWIM = [0xff4d6d, 0x00b4d8, 0xffd60a, 0x80ed99, 0xff9f1c, 0xb5179e, 0x3a86ff, 0xf72585, 0x111111];
  var CAMO = [[0x5b6236, 0x3d4226], [0x6b5b3e, 0x473a28], [0x4f5b3a, 0x2f3622]];
  var FLANNEL = [[0xa4161a, 0x3a0a0a], [0x1d3557, 0x0b1a2e], [0x2d6a4f, 0x14302a], [0x8a5a2b, 0x3a2a18]];
  var GANGS = {
    industrial: { name: '港口之王幫', col: 0xb01818 },
    swamp: { name: '鋸草濕地幫', col: 0x2e7d32 },
    def: { name: '霓虹毒蛇幫', col: 0x6a1b9a }
  };
  var ZONE_KINDS = {
    beach: [['swim', 45], ['beachwear', 28], ['jogger', 15], ['tourist', 12]],
    city: [['business', 28], ['tourist', 18], ['casual', 44], ['jogger', 5], ['elder', 5]],
    marina: [['sailor', 28], ['yacht', 28], ['tourist', 16], ['casual', 28]],
    swamp: [['hunter', 40], ['overalls', 35], ['casual', 25]],
    industrial: [['worker', 58], ['casual', 42]],
    suburb: [['casual', 55], ['jogger', 20], ['elder', 15], ['tourist', 10]],
    highway: [['casual', 80], ['worker', 20]]
  };
  var FEM_NAMES = ['布蘭妮', '小露', '瑪莉亞', '蒂娜', '蒂蒂', '艾咪', '凱拉', '羅莎', '潔西', '妮雅', '小蘇', '艾許莉', '葛蘿莉', '小薇'];
  var MALE_NAMES = ['里科', '蓋瑞', '漢克', '麥可', '薩爾', '肯尼', '法蘭克', '彼特', '雷', '伊恩', '巴巴', '里歐', '卡姆', '德韋恩', '查德'];
  var HANDLES = {
    beach: ['neonbeachbabe', 'sandytoes305', 'tanlines_tina', 'beachbum_rico', 'surfnturf_leo', 'sunburnt_steve'],
    swamp: ['gatorgary', 'bayou_bubba', 'grassriver_hank', 'airboat_amy', 'swampthing_95'],
    marina: ['yachtlife_vic', 'marina_mike', 'saltydog_sal', 'captain_kenny', 'boatbro_chad'],
    industrial: ['forklift_frank', 'portside_pete', 'nightshift_nia', 'dockworker_dwayne'],
    city: ['neonbay_now', 'solara_local', 'brunch_brittany', 'downtown_dee', 'oceandrive_daily', 'neon_nights_val'],
    suburb: ['soccer_mom_sue', 'hoa_harold', 'culdesac_cam', 'karen_from_kelly_st'],
    highway: ['roadrage_ray', 'i95_ian', 'tollbooth_tina']
  };

  function genLook(zone, kind) {
    var L = {}, fem = Math.random() < 0.5;
    if (kind === 'gang' || kind === 'worker' || kind === 'hunter') fem = Math.random() < 0.18;
    if (kind === 'cop' || kind === 'swat') fem = Math.random() < 0.2;
    L.sex = fem ? 'f' : 'm'; L.kind = kind; L.zone = zone;
    L.skin = pick(SKIN); L.eyeCol = pick(EYES);
    L.lip = fem ? pick([0xb5485a, 0xc06070, 0xa8404f, 0xd07a7a]) : shade(L.skin, 0.72);
    L.hairCol = pick(HAIRC);
    L.build = wpick([['slim', 25], ['avg', 45], ['heavy', 18], ['muscle', 12]]);
    L.bw = L.build === 'slim' ? 0.9 : (L.build === 'heavy' ? 1.12 : (L.build === 'muscle' ? 1.08 : 1));
    L.height = rand(0.94, 1.07) * (fem ? 0.96 : 1);
    L.elder = kind === 'elder' || (Math.random() < 0.06 && kind !== 'gang' && kind !== 'jogger' && kind !== 'cop' && kind !== 'swat');
    L.kid = !L.elder && (kind === 'casual' || kind === 'tourist' || kind === 'swim') && Math.random() < 0.07;
    if (L.elder) L.hairCol = pick([0xbbbbbb, 0xdddddd, 0x999999, 0xeeeeee]);
    L.hairStyle = fem ? pick(['long', 'long', 'wavy', 'pony', 'bun', 'bob', 'short', 'curly', 'afro', 'long', 'bob']) : pick(['short', 'sidepart', 'short', 'buzz', 'bald', 'curly', 'afro', 'sidepart', 'buzz', 'spiky', 'mohawk', 'short']);
    if (Math.random() < 0.05 && !L.elder) L.hairCol = pick(HAIRDYE);
    L.seed = (Math.random() * 4294967295) >>> 0;
    L.mouth = pick(['smile', 'smile', 'neutral', 'neutral', 'frown']); L.freckles = Math.random() < 0.08; L.eyeDroop = Math.random() * 0.6 - 0.2; L.browTilt = Math.random() * 0.18 - 0.09;
    L.limb = rand(0.94, 1.08); L.shw = rand(0.95, 1.06); L.hpw = rand(0.95, 1.06);
    if (Math.random() < 0.2) L.hairHi = shade(L.hairCol, 1.35);
    if (L.elder && !fem && Math.random() < 0.5) L.hairStyle = 'bald';
    L.beard = (!fem && !L.kid && Math.random() < 0.3) ? pick(['full', 'goatee', 'stubble']) : null;
    L.top = 'tee'; L.topCol = pick(CASUAL); L.topCol2 = pick(CASUAL); L.sleeves = 'short';
    L.bottom = 'pants'; L.botCol = pick(PANTS); L.shoeCol = pick([0x111111, 0xf0f0f0, 0x5a3a1a, 0x2c3e50, 0x8b0000]);
    L.botTex = Math.random() < 0.45 ? 'denim' : null; L.knit = Math.random() < 0.4; L.shoeType = pick(['sneaker', 'sneaker', 'sneaker', 'dress']);
    if (Math.random() < 0.18) L.watch = pick([0x222222, 0xd9b84a, 0xc0c0c0]); if (fem && Math.random() < 0.3) L.earring = pick([0xd9b84a, 0xe0e0e0, 0xff6f91]); if (Math.random() < 0.12) L.ring = true;
    L.hat = null; L.hatCol = pick(CASUAL); L.glasses = null; L.prop = 'phone';
    var r = Math.random();
    switch (kind) {
      case 'business':
        L.top = 'suit'; L.topCol = pick(SUITS); L.topCol2 = pick(TIES); L.sleeves = 'long';
        L.bottom = fem && Math.random() < 0.5 ? 'skirt' : 'pants'; L.botCol = L.topCol; L.shoeCol = 0x111111;
        if (Math.random() < 0.25) L.glasses = 'reg'; L.belt = 0x111111; L.pinstripe = Math.random() < 0.3; L.botTex = 'pin'; L.shoeType = fem && L.bottom === 'skirt' ? 'heel' : 'dress'; L.watch = pick([0xd9b84a, 0xc0c0c0, 0x222222]);
        if (L.hairStyle === 'afro' || L.hairStyle === 'curly') L.hairStyle = fem ? 'bun' : 'short';
        if (Math.random() < 0.3) L.sidebag = 0x3a2a1a;
        break;
      case 'tourist':
        L.top = 'hawaii'; L.topCol = pick(BRIGHT); L.topCol2 = pick([0xffffff, 0xfff3b0, 0xffb703, 0x8ecae6]);
        L.bottom = 'shorts'; L.botCol = pick(SHORTS); L.shoeCol = pick([0xf0f0f0, 0x5a3a1a, 0x2a9df4]);
        L.hat = pick(['sun', 'bucket', 'cap', null]); L.hatCol = pick([0xe9d8a6, 0xf4f1de, 0x2a9df4, 0xffffff]);
        if (Math.random() < 0.7) L.camera = true; if (Math.random() < 0.3) L.backpack = pick(BRIGHT);
        if (Math.random() < 0.5) L.glasses = 'sun';
        if (Math.random() < 0.3) L.skin = 0xf2a08a; // sunburnt
        break;
      case 'jogger':
        L.top = Math.random() < 0.5 ? 'tank' : 'tee'; L.sleeves = L.top === 'tank' ? 'none' : 'short';
        L.topCol = pick(BRIGHT); L.bottom = 'shorts'; L.botCol = pick([0x111111, 0x2c3e50, 0x555555]);
        L.shoeCol = pick(BRIGHT); L.hat = Math.random() < 0.4 ? 'cap' : (Math.random() < 0.5 ? 'band' : null); L.hatCol = pick(BRIGHT);
        if (Math.random() < 0.4) L.glasses = 'sun'; L.prop = 'phone';
        break;
      case 'swim':
        if (fem) { L.top = 'bikini'; L.bottom = 'bikini'; } else { L.top = 'none'; L.bottom = 'trunks'; }
        L.sleeves = 'none'; L.swimCol = pick(SWIM); L.botCol = L.swimCol; L.topCol = L.swimCol;
        L.barefoot = Math.random() < 0.5; L.shoeCol = pick(BRIGHT);
        if (Math.random() < 0.55) L.glasses = 'sun';
        if (Math.random() < 0.25) { L.hat = 'sun'; L.hatCol = pick([0xe9d8a6, 0xf4f1de, 0xffffff]); }
        break;
      case 'beachwear':
        L.top = 'tank'; L.sleeves = 'none'; L.topCol = pick(BRIGHT.concat(PASTEL)); L.bottom = fem && Math.random() < 0.4 ? 'skirt' : 'shorts';
        L.botCol = pick(SHORTS); L.shoeCol = pick(BRIGHT); if (Math.random() < 0.6) L.glasses = 'sun';
        L.hat = pick(['cap', 'sun', null, null]); L.hatCol = pick(BRIGHT); if (!fem && Math.random() < 0.3) L.chain = true;
        break;
      case 'sailor':
        if (Math.random() < 0.6) { L.top = 'stripe'; L.topCol = 0xf4f4f4; L.topCol2 = 0x1d3557; } else { L.top = 'polo'; L.topCol = 0xf4f4f4; L.topCol2 = 0x1d3557; }
        L.bottom = Math.random() < 0.5 ? 'pants' : 'shorts'; L.botCol = pick([0x1d3557, 0xf0f0f0, 0x23395d]); L.shoeCol = 0x6b4226;
        L.hat = Math.random() < 0.35 ? 'captain' : (Math.random() < 0.5 ? 'cap' : null); L.hatCol = 0x1d3557;
        if (!fem && Math.random() < 0.4) L.beard = 'full';
        break;
      case 'yacht':
        L.top = 'polo'; L.topCol = pick(PASTEL); L.topCol2 = 0xffffff; L.bottom = 'shorts'; L.botCol = pick([0xf0f0f0, 0xc8b48a, 0x1d3557]);
        L.shoeCol = 0x8a5a2b; L.glasses = 'sun'; if (Math.random() < 0.3) { L.hat = 'cap'; L.hatCol = 0xffffff; }
        break;
      case 'hunter':
        var cm = pick(CAMO); L.top = 'camo'; L.topCol = cm[0]; L.topCol2 = cm[1]; L.sleeves = 'long';
        L.bottom = 'pants'; L.botCol = Math.random() < 0.5 ? cm[0] : 0x4a3b28; L.shoeCol = 0x3a2a18; L.boots = true;
        L.hat = pick(['trucker', 'cap', 'bucket']); L.hatCol = Math.random() < 0.5 ? cm[1] : 0xff6f00; L.topCol3 = 0x4a3b28;
        if (!fem && Math.random() < 0.55) L.beard = 'full';
        break;
      case 'overalls':
        var fl = pick(FLANNEL); L.top = 'overalls'; L.topCol = fl[0]; L.topCol2 = fl[1]; L.sleeves = Math.random() < 0.5 ? 'long' : 'short';
        L.bottom = 'pants'; L.botCol = 0x3b5b8a; L.shoeCol = 0x3a2a18; L.boots = true;
        if (Math.random() < 0.6) { L.hat = 'trucker'; L.hatCol = pick([0x2e7d32, 0xb01818, 0x1d3557, 0xff6f00]); }
        if (!fem && Math.random() < 0.5) L.beard = pick(['full', 'stubble']);
        break;
      case 'worker':
        L.top = 'hivis'; L.topCol = pick([0x5a6b7a, 0x2c3e50, 0xe0e0e0, 0x3b5b8a]); L.vestCol = pick([0xff7b00, 0xd4ff00, 0xffd000]);
        L.sleeves = Math.random() < 0.5 ? 'long' : 'short'; L.bottom = 'pants'; L.botCol = pick([0x3a3a3a, 0x2c3e50, 0x3b5b8a, 0x4a3b28]);
        L.shoeCol = 0x3a2a18; L.boots = true; L.belt = 0x222222;
        if (Math.random() < 0.8) { L.hat = 'hard'; L.hatCol = pick([0xffd000, 0xf4f4f4, 0xff7b00, 0x2a9df4]); }
        if (Math.random() < 0.4) L.gloves = 0x8a6a3a;
        break;
      case 'elder':
        L.elder = true; L.top = Math.random() < 0.5 ? 'shirt' : 'polo'; L.topCol = pick(PASTEL.concat([0xc8b48a, 0x95a5a6]));
        L.topCol2 = 0xffffff; L.bottom = fem && Math.random() < 0.5 ? 'skirt' : 'pants'; L.botCol = pick([0xc8b48a, 0x7f8c8d, 0x34495e]);
        L.shoeCol = 0xf0f0f0; if (Math.random() < 0.5) L.glasses = 'reg'; if (Math.random() < 0.4) { L.hat = fem ? 'sun' : 'bucket'; L.hatCol = 0xe9d8a6; }
        break;
      case 'gang':
        var gg = GANGS[zone] || GANGS.def; L.gangCol = gg.col;
        L.top = Math.random() < 0.5 ? 'tank' : 'hoodie'; L.sleeves = L.top === 'tank' ? 'none' : 'long';
        L.topCol = Math.random() < 0.5 ? gg.col : pick([0xf4f4f4, 0x111111]); L.topCol2 = shade(gg.col, 0.6);
        L.bottom = 'pants'; L.botCol = pick([0x1b1b1b, 0x3b5b8a, 0x4a4a4a]); L.shoeCol = pick([0xf0f0f0, 0x111111]);
        L.hat = Math.random() < 0.6 ? 'bandana' : 'cap'; L.capBack = true; L.hatCol = gg.col;
        if (Math.random() < 0.6) L.chain = true; if (Math.random() < 0.5) L.glasses = 'sun'; L.prop = 'gun';
        if (L.hairStyle === 'long' || L.hairStyle === 'bun') L.hairStyle = 'pony';
        L.tattoo = Math.random() < 0.7; L.botTex = Math.random() < 0.6 ? 'denim' : null; L.earring = Math.random() < 0.4 ? 0xd9b84a : null;
        break;
      case 'vendor':
        L.top = 'tee'; L.topCol = pick([0xffffff, 0xe63946, 0x2a9df4, 0xffbe0b]); L.apron = true; L.hat = 'cap'; L.hatCol = pick([0xe63946, 0xffffff, 0x2a9df4]);
        L.bottom = 'pants'; L.botCol = pick(PANTS);
        break;
      case 'cop':
        L.top = 'police'; L.topCol = 0x1f3a7a; L.topCol2 = 0xd4af37; L.sleeves = 'short'; L.bottom = 'pants'; L.botCol = 0x14213d;
        L.shoeCol = 0x0a0a0a; L.belt = 0x0a0a0a; L.hat = 'police'; L.hatCol = 0x10151f; L.prop = 'gun'; L.kid = false; L.elder = false; L.duty = true; L.shoeType = 'dress'; L.hairStyle = L.hairStyle === 'afro' || L.hairStyle === 'mohawk' || L.hairStyle === 'spiky' ? 'short' : L.hairStyle; L.watch = 0x222222;
        if (Math.random() < 0.3) L.glasses = 'sun';
        break;
      case 'swat':
        L.top = 'swat'; L.topCol = 0x1d232b; L.sleeves = 'long'; L.bottom = 'pants'; L.botCol = 0x141414; L.shoeCol = 0x0a0a0a; L.boots = true;
        L.hat = 'helmet'; L.gloves = 0x111111; L.prop = 'gun'; L.belt = 0x0a0a0a; L.kid = false; L.elder = false; L.build = 'muscle'; L.bw = 1.1; L.duty = true; L.mask = true; L.knee = true; L.glasses = null; L.beard = null;
        break;
      default: // casual
        L.top = pick(['tee', 'tee', 'shirt', 'polo', 'hoodie', 'tank']); L.sleeves = L.top === 'tank' ? 'none' : (L.top === 'hoodie' ? 'long' : (Math.random() < 0.6 ? 'short' : 'long'));
        L.bottom = fem && Math.random() < 0.35 ? 'skirt' : (Math.random() < 0.35 ? 'shorts' : 'pants');
        L.botCol = L.bottom === 'shorts' ? pick(SHORTS) : pick(PANTS);
        if (r < 0.15) L.hat = 'cap'; else if (r < 0.22) L.hat = 'beanie';
        if (Math.random() < 0.15) L.glasses = Math.random() < 0.5 ? 'sun' : 'reg';
        var r2 = Math.random(); if (r2 < 0.14) L.backpack = pick(CASUAL); else if (r2 < 0.28) L.sidebag = pick(CASUAL);
        if (!fem && Math.random() < 0.12) L.chain = true;
        if (Math.random() < 0.25) L.print = pick(BRIGHT);
        if (Math.random() < 0.14) { L.top = 'jacket'; L.sleeves = 'long'; L.topCol2 = shade(pick([0x2c3e50, 0x5a3a1a, 0x7f8c8d, 0x1b1b1b, 0x6b4f2a, 0x3b5a3b]), 1); L.print = null; }
        else if (fem && Math.random() < 0.2) { L.top = 'dress'; L.sleeves = Math.random() < 0.5 ? 'short' : 'none'; L.topCol = pick(BRIGHT.concat(PASTEL)); L.bottom = 'skirt'; L.botCol = L.topCol; L.dots = Math.random() < 0.4; L.shoeType = pick(['sneaker', 'sandal', 'heel']); L.print = null; }
        else if (Math.random() < 0.15) L.plaid = true;
        if (fem && Math.random() < 0.05) { L.hat = 'scarf'; L.hatCol = pick(BRIGHT.concat(PASTEL)); }
        if (Math.random() < 0.08) L.scarf = pick(BRIGHT);
    }
    if (L.topCol === 0xffffff) L.topCol = 0xf2f2f2; // keep distinct from material white (story tintPed)
    L.shirt = L.topCol; L.pants = L.botCol; // v1 field names
    return L;
  }
  function sstep(a, b, x) { var t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  // ---------- shared bind geometry, per-instance colors and skeleton ----------
  // Minimal fallback only when Game.charRig is absent in headless unit tests.
  function humanGeoFallback(L) {
    var g = new PropBuilder(true);
    g.box(0, 0.95, 0, 0.36, 0.7, 0.22, L.topCol || 0x888888, 6);
    g.box(0, 1.66, 0, 0.22, 0.25, 0.22, L.skin || 0xe0ac80, 7);
    return { geo: g.build(), lx: 0.1, sx: 0.25 };
  }

  function lookPalette(L) {
    return {
      skin: L.skin, hair: L.hairCol, lip: L.lip, stubble: shade(L.skin, 0.63),
      top: L.topCol, top2: L.topCol2, top3: L.topCol3 || L.topCol2, lapel: shade(L.topCol, 1.32),
      vest: L.vestCol, bot: L.botCol, shoe: L.shoeCol, belt: L.belt, backpack: L.backpack,
      sidebag: L.sidebag, print: L.print, gloves: L.gloves, hat: L.hatCol
    };
  }
  // Only geometry variations belong in the key. Height and age scale the mesh.
  const templates = new Map();
  const optionalParts = ['barefoot', 'boots', 'apron', 'belt', 'backpack', 'sidebag',
    'chain', 'camera', 'print', 'gloves', 'capBack', 'vestCol'];
  // Bucket continuous v8 proportions so similar looks can reuse tube profiles.
  function proportion(v) { return Math.round(clamp(v || 1,.9,1.1)*20)/20; }
  function humanTemplate(L,lod) {
    let flags = 0;
    for (let i = 0; i < optionalParts.length; i++) {
      if (L[optionalParts[i]]) flags |= 1 << i;
    }
    const key = [L.sex, L.build, L.bw || 1, L.top, L.bottom, L.sleeves,
      L.prop, L.glasses, L.beard, L.hairStyle, L.hat, flags, lod, L.mouth, L.eyeDroop > .15,
      proportion(L.limb), proportion(L.shw), proportion(L.hpw)].join('|');
    let template = templates.get(key);
    if (template) templates.delete(key);
    else {
      template = humanGeoOrganic(L,lod);
      // Eviction drops only the cache reference. Live wrappers still own their buffers.
      if (templates.size >= 96) templates.delete(templates.keys().next().value);
    }
    templates.set(key, template);
    return template;
  }

  // r128 deletes every attached VBO on dispose. Only the last rendered copy
  // may release the shared VBOs. Off-camera spawns never upload them.
  function trackBuffers(mesh, template) {
    const geo = mesh.geometry;
    let rendered = false;
    mesh.onBeforeRender = function () {
      rendered = true;
      template.rendered++;
      this.onBeforeRender = THREE.Object3D.prototype.onBeforeRender;
    };
    geo.addEventListener('dispose', function release() {
      geo.removeEventListener('dispose', release);
      if (rendered && --template.rendered === 0) return;
      geo.index = null;
      geo.attributes = { color: geo.attributes.color };
    });
  }

  // Tubes have no shared seams. Cache them separately so a new combination of
  // clothes, hair and accessories can reuse their normals, UVs and weights.
  const profiles = new Map();
  function assembleHuman(parts) {
    const geo = new THREE.BufferGeometry();
    const regions = geo.userData.colorRegions = Object.create(null);
    const attributes = parts[0].attributes;
    let vertices = 0, indices = 0;
    for (const part of parts) {
      vertices += part.attributes.position.count;
      indices += part.index.count;
    }
    for (const key in attributes) {
      if (key === 'uv2') continue;
      const { array, itemSize } = attributes[key];
      const buffer = new array.constructor(vertices * itemSize);
      let offset = 0;
      for (const part of parts) {
        const data = part.attributes[key].array;
        buffer.set(data, offset);
        offset += data.length;
      }
      geo.setAttribute(key, new THREE.BufferAttribute(buffer, itemSize));
    }
    geo.setAttribute('uv2', geo.attributes.uv);
    // Preserve the rig's material and triangle order.
    const index = new Uint16Array(indices);
    let cursor = 0;
    for (let slot = 0; slot < Game.charRig.slots.length; slot++) {
      let base = 0, start = cursor;
      for (const part of parts) {
        if (part.groups[0].materialIndex === slot) {
          const faces = part.index.array;
          for (let i = 0; i < faces.length; i++) index[cursor++] = base + faces[i];
          for (const key in part.userData.colorRegions) {
            const region = regions[key] ||= [];
            for (const i of part.userData.colorRegions[key]) region.push(base + i);
          }
        }
        base += part.attributes.position.count;
      }
      if (cursor > start) geo.addGroup(start, cursor - start, slot);
    }
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    return geo;
  }

  function humanGeoOrganic(L,lod) {
    var R = Game.charRig, parts = [], blend = R.smoothBlendWeight;
    var fem = L.sex === 'f', heavy = L.build === 'heavy', muscle = L.build === 'muscle', bw = L.bw || 1;
    var sh = (fem ? 190 : 220) * proportion(L.shw) * bw * (muscle ? 1.1 : 1), waist = (fem ? 150 : 170) * bw * (heavy ? 1.16 : 1);
    var hip = (fem ? 180 : 170) * proportion(L.hpw) * bw * (heavy ? 1.1 : 1), sx = sh + 50, lx = Math.max(85, hip * 0.58);
    var top = L.top, dark = 0x17191e, gold = 0xe3b84a;
    var cloth = /^(suit|swat|police|camo|hivis)$/.test(top) ? 'fabric' : 'cotton';
    var pants = cloth === 'fabric' ? cloth : 'denim', belly = heavy ? 168 : 119, chest = muscle ? 149 : fem ? 139 : 126;
    var vest = top === 'swat' ? 0x303840 : L.vestCol, bare = top === 'none' || top === 'bikini';

    // Horizontal profiles in mm [height, x radius, z radius, forward, sideways].
    // A paint is a palette key for the instance or a fixed RGB value for every copy.
    function tube(bn, mat, paint, x, rows, n, weights, thin, uv, open) {
      n = Math.max(4, Math.round(n * [1,.75,.5][lod]));
      // Blend weights are determined by bone and ring height, eye UVs by x/y.
      const key = JSON.stringify([bn, mat, paint, x, rows, n, !!weights, thin, !!uv, open]);
      if (profiles.has(key)) return parts.push(profiles.get(key));
      const profile = R.createBuilder(16);
      const fixed = typeof paint === 'number';
      R.loftTube(profile, {
        bone: bn, matSlot: mat, col: fixed ? paint : 0xffffff, region: fixed ? 'fixed' : paint, segments: n, thin,
        tile: mat === 'skin' ? 12 : 4.5, uv: uv, seamGroup: mat,
        capStart: open !== 'start', capEnd: open !== 'end',
        rings: rows.map(function (r) {
          return { p: [(x + (r[4] || 0)) / 1000, r[0] / 1000, (r[3] || 0) / 1000], rx: r[1] / 1000, rz: r[2] / 1000, weights: weights && weights(r[0]) };
        }),
        shape: function (p, a, i) {
          var r = rows[i];
          p.set((x + (r[4] || 0) + r[1] * Math.sin(a)) / 1000, r[0] / 1000, ((r[3] || 0) + r[2] * Math.cos(a)) / 1000);
        }
      });
      if (profiles.size >= 1024) profiles.delete(profiles.keys().next().value);
      const geo = profile.build();
      profiles.set(key, geo);
      parts.push(geo);
    }
    // Duplicate cuff row so skin and cloth keep independent colors and UV scales (0 cuff bleed).
    function limb(bn, x, rows, n, weights, hem, mat, paint) {
      var edge = rows.findIndex(function (r) { return r[0] >= hem; });
      if (edge !== 0) tube(bn, 'skin', 'skin', x, edge < 0 ? rows : rows.slice(0, edge + 1), n, weights, null, null, edge > 0 ? 'end' : null);
      if (edge >= 0) tube(bn, mat, paint, x, rows.slice(edge), n, weights, null, null, edge > 0 ? 'start' : null);
    }
    function oval(bn, mat, paint, x, y, z, w, h, d, thin) {
      tube(bn, mat, paint, x, [
        [y - h, w * 0.32, d * 0.32, z], [y - h * 0.45, w * 0.9, d * 0.9, z],
        [y + h * 0.3, w, d, z], [y + h, w * 0.36, d * 0.36, z]
      ], 6, null, thin, mat === 'eye' ? function (p) { return [0.5 + (p.x * 1000 - x) / 44, 0.5 + (p.y * 1000 - y) / 44]; } : null);
    }
    function trunk(y) { return blend(y - 1010, 105, 1, 6); }

    // Hips, skirt, torso & neck
    tube(1, pants, 'bot', 0, [[810, hip * 0.73, 83], [866, hip + 10, 118, -9], [926, hip + 8, 121, -6], [996, waist, 111]], 14);
    if (L.bottom === 'skirt') tube(1, pants, 'bot', 0, [[548, hip + 72, 235], [790, hip + 32, 142], [940, hip + 15, 127], [986, waist + 5, 116]], 14);
    const torso = bare ? 'skin' : top === 'swat' ? 0x303840 : vest ? 'vest' : 'top';
    tube(6, bare ? 'skin' : vest ? 'fabric' : cloth, torso, 0, [
      [964, waist + 9, 119], [1040, waist + 3, belly], [1120, waist, belly], [1210, waist + 9, belly * 0.94],
      [1280, sh * 0.9, chest * 0.94], [1350, sh, chest, fem ? 9 : 4], [1415, sh + 9, 119], [1450, sh, 99],
      [1480, sh * 0.69, muscle ? 95 : 81], [1504, 76, 72]
    ], 14, trunk);
    tube(6, 'skin', 'skin', 0, [[1480, 72, 69], [1528, 60, 63], [1592, 68, 69]], 10);

    // Torso clothing details & accessories
    if (top === 'bikini') tube(6, 'fabric', 'top', 0, [[1260, sh * 0.94, 140, 9], [1350, sh + 5, chest + 6, 9], [1380, sh + 10, 145, 6]], 14);
    if (!bare) tube(6, cloth, top === 'polo' ? 'top2' : 'top', 0, [[1483, 110, 90], [1513, 77, 78]], 12);
    if (top === 'hoodie') oval(6, cloth, 'top', 0, 1420, -109, 163, 99, 70);
    if (top === 'stripe' || L.vestCol) {
      for (var j = 0; j < 3; j++) {
        var sy = 1050 + j * 144, sw = j === 2 ? sh + 5 : waist + 15, sd = j === 2 ? chest + 9 : belly + 9;
        tube(6, cloth, L.vestCol ? 0xe5ebdf : 'top2', 0, [[sy, sw, sd, 3], [sy + 30, sw + 3, sd, 3]], 14, trunk);
      }
    }
    if (top === 'suit') {
      tube(6, 'cotton', 0xfaf6ef, 0, [[1260, 15, 12, chest], [1456, 94, 28, 98]], 8);
      tube(6, 'fabric', 'top2', 0, [[1210, 6, 9, belly + 16], [1270, 30, 15, chest + 12], [1440, 16, 13, 126], [1460, 25, 11, 117]], 6);
    }
    if (L.apron || top === 'overalls' || top === 'swat') {
      tube(6, L.apron ? 'cotton' : top === 'swat' ? 'fabric' : 'denim', L.apron ? 0xf4efe2 : top === 'swat' ? dark : 'bot', 0,
        [[L.apron ? 680 : 990, waist + 8, 42, 109], [1120, waist, 44, belly - 11], [1390, 124, 38, chest - 12]], 10, trunk);
    }
    if (L.belt) {
      tube(1, 'leather', 'belt', 0, [[946, Math.max(hip, waist) + 14, 128], [988, waist + 14, 132]], 14);
      oval(1, 'metal', 0xb8ad96, 0, 967, 131, 35, 22, 8);
    }
    var accOvals = [
      [L.prop === 'gun', 1, 'leather', dark, -hip - 17, 898, 5, 46, 100, 54],
      [top === 'police', 6, 'metal', gold, 84, 1360, chest, 29, 37, 12],
      [L.backpack, 6, 'fabric', 'backpack', 0, 1260, -165, 173, 237, 93],
      [L.sidebag, 1, 'leather', 'sidebag', hip + 29, 908, 12, 56, 134, 132],
      [L.chain, 6, 'metal', gold, 0, 1320, chest + 18, 22, 27, 9],
      [L.camera, 6, 'metal', dark, 0, 1190, belly + 33, 100, 64, 50],
      [L.camera, 6, 'metal', 0x475567, 0, 1190, belly + 78, 40, 39, 22],
      [L.print, 6, cloth, 'print', 0, 1330, chest + 8, 71, 61, 12]
    ];
    for (const [enabled, ...part] of accOvals) {
      if (enabled) oval(...part);
    }

    // Symmetric limbs (+X Left, -X Right), feet, hands, straps & patterns
    [-1, 1].forEach(function (s) {
      var x = s * lx, a = s * sx, thigh = s > 0 ? 2 : 4, arm = s > 0 ? 8 : 10;
      var hem = { pants: 0, shorts: 650, trunks: 740 }[L.bottom];
      var legs = [[79, 51, 57], [156, 52, 59], [284, 69, 78, -12], [360, 74, 82, -11], [445, 65, 70],
        [480, 69, 77, 8], [525, 70, 78, 5], [650, 83, 94], [740, 88, 101], [831, 94, 112, -4], [920, 90, 103], [964, 70, 80]];
      if (L.bottom === 'skirt') legs.splice(7, 5, [620, 70, 75]);
      legs.forEach(function (r) { r[1] *= bw * proportion(L.limb); });
      limb(thigh, x, legs, 10, function (y) {
        return y < 700 ? blend(y - 480, 83, thigh + 1, thigh) : blend(y - 891, 78, thigh, 1);
      }, hem, pants, 'bot');
      tube(thigh + 1, L.barefoot ? 'skin' : 'leather', L.barefoot ? 'skin' : 'shoe', x, [
        [0, 64, 131, 46], [25, 73, 141, 46], [55, 71, 138, 43], [85, 62, 101, 17],
        [113, 55, 70], [L.boots ? 222 : 129, L.boots ? 70 : 49, L.boots ? 79 : 56]
      ], 10);
      if (L.barefoot) for (var t = 0; t < 4; t++) oval(thigh + 1, 'skin', 'skin', x + s * (t * 29 - 44), 23, 179 - t * 5, 16, 19, 27);
      var arms = [[866, 36, 39, 16], [951, 43, 49, 9], [1040, 55, 62], [1110, 49, 55], [1140, 49, 54, -4],
        [1190, 53, 57], [1260, 61, 70], [1340, 66, 76], [1380, 72, 81, 0, -s * 10], [1416, 69, 77, 0, -s * 26],
        [1441, 57, 65, 0, -s * 51], [1457, 34, 44, 0, -s * 81], [1464, 18, 28, 0, -s * 111]];
      arms.forEach(function (r) { r[1] *= bw * proportion(L.limb); });
      limb(arm, a, arms, 9, function (y) {
        return y < 1300 ? blend(y - 1140, 72, arm + 1, arm) : blend(y - 1416, 48, arm, 6);
      }, L.sleeves === 'long' ? 0 : L.sleeves === 'short' ? 1260 : Infinity, cloth, 'top');
      var hMat = L.gloves ? 'leather' : 'skin', hCol = L.gloves ? 'gloves' : 'skin';
      oval(s > 0 ? 13 : 14, hMat, hCol, a, 817, 23, 41, 82, 50);
      oval(s > 0 ? 13 : 14, hMat, hCol, a - s * 26, 833, 63, 20, 42, 23);
      if (s > 0 && /^(suit|polo|police)$/.test(top)) tube(arm + 1, 'metal', dark, a, [[880, 43, 47, 15], [906, 44, 49, 15]], 8);
      if (top === 'suit' || top === 'overalls' || L.apron || L.backpack || L.chain || L.camera) {
        var lapel = top === 'suit', chain = L.chain, strap = top === 'overalls' ? 'denim' : chain ? 'metal' : 'fabric';
        const stCol = lapel ? 'lapel' : chain ? gold : L.apron ? 0xffffff : top === 'overalls' ? 'bot' : dark;
        tube(6, strap, stCol, 0, [
          [L.camera ? 1200 : 1315, chain ? 5 : 20, 12, chest + 14, s * (L.backpack ? 127 : 15)],
          [1400, lapel ? 36 : chain ? 5 : 19, 15, 123, s * (L.backpack ? 130 : 65)],
          [1475, chain ? 5 : 23, 20, 72, s * 101]
        ], 6);
      }
      if (/^(hawaii|camo|overalls|swat)$/.test(top)) {
        for (var k = 0; k < 4; k++) {
          const pCol = top === 'swat' ? 0x414850 : k % 2 ? 'top2' : 'top3';
          oval(6, cloth, pCol, s * (82 + 34 * (k % 2)), 1100 + 80 * k, k < 2 ? belly - 5 : chest - 7, 36, 27, 16);
        }
      }
    });

    // Head, face, hair, hats & prop
    tube(7, 'skin', 'skin', 0, [[1532, 46, 55, 39], [1551, 73, 85, 21], [1600, 96, 104, 7], [1653, 107, 117],
      [1705, 108, 119, -4], [1752, 96, 108, -9], [1790, 65, 77, -9], [1803, 25, 32, -9]], 14);
    tube(7, 'skin', 'skin', 0, [[1618, 14, 11, 116], [1632, 17, 20, 117], [1678, 8, 9, 111]], 7, null, 0.30);
    oval(7, 'skin', 'lip', 0, 1589, 111, 31, 7, 6);
    if (L.mouth && L.mouth !== 'neutral') for (const side of [-1,1])
      oval(7,'skin','lip',side*25,L.mouth==='smile'?1593:1585,108,10,4,5);
    [-1, 1].forEach(function (s) {
      oval(7, 'skin', 'skin', s * 105, 1638, 0, 17, 35, 19, 0.85);
      oval(7, 'eye', 0xc8beb2, s * 42, 1661, 104, 23, 11, 10);
      oval(7, 'skin', 'skin', s * 42, L.eyeDroop > .15 ? 1669 : 1672, 106, 25, 6, 9);
      oval(7, 'hair', 'hair', s * 43, 1686, 106, 29, 6, 8);
      if (L.glasses) oval(7, 'metal', L.glasses === 'sun' ? dark : 0x829aa3, s * 46, 1661, 121, 45, 26, 8);
    });
    if (L.glasses) oval(7, 'metal', dark, 0, 1669, 125, 17, 4, 5);
    if (L.beard) oval(7, 'hair', L.beard === 'stubble' ? 'stubble' : 'hair',
      0, 1556, 81, L.beard === 'goatee' ? 36 : 77, L.beard === 'full' ? 43 : 25, 34);
    var style = L.hairStyle, hat = L.hat;
    if (style === 'bob' || style === 'wavy') {
      for (const side of [-1,1]) tube(7,'hair','hair',side*90,[
        [style === 'bob'?1550:1430,22,48,-42],[1610,30,74,-28],[1725,20,59,-8]],8);
    }
    if (style !== 'bald') {
      var puff = hat || style === 'long' ? 0 : style === 'afro' ? 46 : style === 'curly' ? 24 : style === 'buzz' ? 0 : 10;
      tube(7, 'hair', 'hair', 0, [[1699, 112, 123, -6], [1745, 110 + puff, 121 + puff, -9],
        [1788 + puff, 78 + puff, 91 + puff, -9], [1811 + puff, 29, 39, -9]], style === 'long' ? 14 : 12);
      if (style === 'pony' || style === 'bun') oval(style === 'pony' ? 15 : 7, 'hair', 'hair', 0, style === 'bun' ? 1760 : 1580, -148, 58, style === 'bun' ? 60 : 171, 57);
      if (style === 'long') {
        // Rear scalp bridge + 5 hair locks (0 rear-scalp exposure).
        tube(7, 'hair', 'hair', 0, [[1580, 94, 48, -75], [1630, 109, 75, -56], [1699, 111, 93, -40], [1730, 99, 83, -37]], 14);
        for (var h = -2; h <= 2; h++) {
          var side = Math.abs(h);
          tube(7, 'hair', 'hair', h * 45, [
            [1380 + side * 23, 11, 15, -145 + side * 27], [1480, 32, 37, -120 + side * 31],
            [1630, 38, 49, -98 + side * 34], [1710, 33, 42, -84 + side * 30, -h * 4],
            [1760, 19, 24, -65 + side * 23, -h * 12]
          ], 8);
        }
      } else if (style !== 'buzz') {
        for (var jh = -2; jh <= 2; jh++) oval(7, 'hair', 'hair', jh * 46, 1701 + puff / 2, -73 + Math.abs(jh) * 26, 35 + puff / 2, 72 + puff, 60 + puff);
      }
    }
    if (hat) {
      const hc = hat === 'helmet' ? dark : 'hat';
      var isBand = hat === 'band' || hat === 'bandana', brim = hat === 'sun' ? 213 : hat === 'bucket' ? 162 : 139;
      if (!isBand) {
        var whiteCrown = hat === 'captain' || hat === 'trucker';
        tube(7, 'fabric', whiteCrown ? 0xf5f5f5 : hc, 0, [
          [1706, 129, 144], [1760, 132, 145], [hat === 'beanie' ? 1860 : 1813, 99, 109], [hat === 'beanie' ? 1880 : 1832, 41, 51]
        ], 12);
      }
      tube(7, 'fabric', hc, 0, [[1698, 130, 145], [1731, 133, 146]], 12);
      if (/^(sun|bucket|hard)$/.test(hat)) tube(7, 'fabric', hc, 0, [[1694, brim, brim + 14], [1715, 131, 145]], 14);
      if (/^(cap|trucker|captain|police)$/.test(hat)) {
        var darkVisor = /captain|police/.test(hat);
        oval(7, 'fabric', darkVisor ? dark : hc, 0, 1702, L.capBack ? -141 : 141, 117, 11, 91);
      }
      if (/captain|police/.test(hat)) oval(7, 'metal', gold, 0, 1757, 145, 24, 28, 7);
      if (hat === 'bandana') oval(7, 'fabric', hc, 0, 1714, -149, 38, 28, 28);
      if (hat === 'helmet') oval(7, 'metal', 0x263749, 0, 1661, 113, 111, 44, 36);
    }
    if (L.prop === 'gun') {
      tube(12, 'metal', dark, -sx, [[787, 19, 62, 20], [844, 22, 66, 20]], 6);
      tube(12, 'metal', 0x32363d, -sx, [[634, 24, 24, 83], [868, 24, 24, 83]], 8);
    } else if (L.prop === 'phone') {
      tube(12, 'metal', dark, -sx, [[770, 13, 38, 59], [905, 13, 38, 59]], 6);
    }

    tube(16,'fabric',0xe5dbc8,-sx,[[784,4,4,74],[859,4,4,74]],5);
    return { geo: assembleHuman(parts), lx: lx / 1000, sx: sx / 1000, rendered: 0 };
  }

  function makeHumanRig(lx, sx) {
    var root = bone(null, 0, 0, 0), hips = bone(root, 0, 0.92, 0);
    var thL = bone(hips, lx, 0, 0), shL = bone(thL, 0, -0.44, 0), thR = bone(hips, -lx, 0, 0), shR = bone(thR, 0, -0.44, 0);
    var spine = bone(hips, 0, 0.08, 0), head = bone(spine, 0, 0.52, 0);
    var uaL = bone(spine, sx, 0.44, 0), faL = bone(uaL, 0, -0.3, 0), uaR = bone(spine, -sx, 0.44, 0), faR = bone(uaR, 0, -0.3, 0);
    var prop = bone(faR, 0, -0.32, 0.04);
    var handL = bone(faL, 0, -0.3, 0), handR = bone(faR, 0, -0.3, 0), tail = bone(head, 0, 0.17, -0.11), cig = bone(faR, 0, -0.3, 0);
    return [root, hips, thL, shL, thR, shR, spine, head, uaL, faL, uaR, faR, prop, handL, handR, tail, cig];
  }

  function makeHuman(L,lod=0) {
    const R = Game.charRig;
    const template = R ? humanTemplate(L,lod) : humanGeoFallback(L);
    const geo = R ? R.ensureUniqueColors(template.geo) : template.geo;
    if (R) R.paintSlots(geo, lookPalette(L));
    if (THREE.Sphere) geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.65);
    const arr = makeHumanRig(template.lx, template.sx);
    const mesh = makeSkinned(geo, arr, R && R.getMaterials(true));
    if (R) trackBuffers(mesh, template);
    var rig = {
      root: arr[0], hips: arr[1], thL: arr[2], shL: arr[3], thR: arr[4], shR: arr[5],
      spine: arr[6], head: arr[7], uaL: arr[8], faL: arr[9], uaR: arr[10], faR: arr[11], prop: arr[12],
      handL:arr[13], handR:arr[14], tail:arr[15], cig:arr[16]

    };
    rig.cig.scale.set(.001,.001,.001);
    Object.assign(mesh.userData,{look:L,lod,recolors:[]});
    rig.prop.scale.set(0.001, 0.001, 0.001);
    Object.assign(mesh.userData, { legL: rig.thL, legR: rig.thR, armL: rig.uaL, armR: rig.uaR, rig });
    var hs = (L.height || 1) * (L.kid ? 0.72 : 1), ws = L.kid ? 0.82 : 1;
    mesh.scale.set(hs * ws, hs, hs * ws);
    mesh.castShadow = false;
    mesh.frustumCulled = true;
    return { mesh: mesh, rig: rig };
  }

  // recolour vertices of one colour (used for story role tints)
  function recolor(mesh, fromHex, toHex) {
    var col = mesh && mesh.geometry && mesh.geometry.getAttribute && mesh.geometry.getAttribute('color');
    if (!col) return;
    if (Game.charRig && mesh.geometry.userData && mesh.geometry.userData.colorRegions) {
      mesh.userData.recolors?.push([fromHex,toHex]);
      Game.charRig.recolorRegion(mesh.geometry, fromHex, toHex);
      return;
    }
    var a = rgb(fromHex), b = rgb(toHex), arr = col.array;
    for (var i = 0; i < arr.length; i += 3) {
      if (Math.abs(arr[i] - a[0]) < 0.003 && Math.abs(arr[i + 1] - a[1]) < 0.003 && Math.abs(arr[i + 2] - a[2]) < 0.003) { arr[i] = b[0]; arr[i + 1] = b[1]; arr[i + 2] = b[2]; }
    }
    col.needsUpdate = true;
  }
  function wantedLod(d2) {
    var q = lowQ();
    if (d2 < (q ? 14 : 26) * (q ? 14 : 26)) return 0;
    if (d2 < (q ? 40 : 62) * (q ? 40 : 62)) return 1;
    return 2;
  }

  let buildBudget = 1;
  function setLod(o,lod) {
    const mesh = o?.mesh, data = mesh?.userData;
    if (!Game.charRig || !data?.look || lod === data.lod || ![0,1,2].includes(lod) || buildBudget <= 0) return false;
    buildBudget--;
    const template = humanTemplate(data.look,lod);
    const geo = Game.charRig.ensureUniqueColors(template.geo);
    Game.charRig.paintSlots(geo,lookPalette(data.look));
    for (const pair of data.recolors) Game.charRig.recolorRegion(geo,...pair);
    geo.boundingSphere = mesh.geometry.boundingSphere;
    mesh.geometry.dispose();
    mesh.geometry = geo;
    trackBuffers(mesh,template);
    data.lod = lod;
    return true;
  }
  // ---------- pose / animation (bones) ----------
  function startReact(o, type, dur) { o.react = type; o.reactD = dur || 2; o.reactT = dur || 2; }
  function fidgetPick(o) {
    var L = o.look || {}, w = [['look', 30], ['hips', 12], ['scratch', 10], ['watch', 12], ['stretch', 8], ['phone', 14], ['shrug', 6]];
    if (o.smoker === undefined) o.smoker = ((L.seed || 0) % 5 === 0) || L.kind === 'worker' && Math.random() < 0.5;
    if (o.smoker) w.push(['smoke', 24]);
    return wpick(w);
  }
  function poseHuman(o, dt, speed) {
    var B = o.rig; if (!B) return;
    dt = Math.min(dt, 0.12);
    var k = Math.min(1, dt * 12), id = o.id || 0, mode = o.mode, L = o.look || {};
    var T = o.pt = (o.pt || 0) + dt;
    var tL = 0, tR = 0, sL = 0, sR = 0, uaL = 0.06, uaR = 0.06, faL = -0.2, faR = -0.2, zL = 0.07, zR = -0.07, yL = 0, yR = 0;
    var spine = 0, spineY = 0, spineZ = 0, hx = 0, hy = 0, hz = 0, rootY = 0, rootX = 0, hipY = 0, hipZ = 0, prop = 0, cig = 0, hdL = 0, hdR = 0, tail = 0;
    var br = Math.sin(T * 1.6 + id) * 0.012;
    uaL += br; uaR += br; spine += br * 0.8;
    if (L.elder) spine += 0.12;
    var moving = speed > 0.15, calm = !moving && o.alive !== false;
    if (moving) {
      o.ph = (o.ph || 0) + dt * (3 + speed * 1.7);
      var amp = Math.min(1.0, 0.3 + speed * 0.14), s = Math.sin(o.ph), run = speed > 3;
      // The knee-length skirt is bound to the hips and limits stride.
      if (o.look && o.look.bottom==='skirt') amp = Math.min(amp,0.26);
      tL = s * amp; tR = -s * amp;
      sL = Math.max(0, Math.sin(o.ph + 1.2)) * amp * 1.3;
      sR = Math.max(0, -Math.sin(o.ph + 1.2)) * amp * 1.3;
      uaL = -s * amp * 0.85; uaR = s * amp * 0.85;
      faL = faR = run ? -1.3 : -0.3;
      spine += run ? 0.18 : 0.04;
      rootY = Math.abs(Math.cos(o.ph)) * (run ? 0.06 : 0.025) - (run ? 0.03 : 0.01);
      var c = Math.cos(o.ph);
      hipY = s * amp * 0.2; spineY = -s * amp * 0.26; spineZ = c * 0.025; hipZ = -c * 0.02; hy = s * amp * 0.1; hz = -c * 0.015;
      zL = run ? 0.12 : 0.05; zR = -zL;
      tail = -s * 0.18;
    } else {
      hipZ = Math.sin(T * 0.45 + id) * 0.025; spineZ = -hipZ * 0.6; hz = -hipZ * 0.5;
      tail = Math.sin(T * 1.1 + id) * 0.05;
    }
    var st = o.state, aggressive = o.isCop || st === 'hostile' || (o.role === 'gang' && o.alive);
    // ---- idle fidgets
    var fw = 0;
    if (calm && !o.isCop && (st === undefined || st === 'walk') && !o.handsUp && (mode === undefined || mode === 0 || mode === 'normal' || mode === 'jog' || mode === 'couple') && !(o.reactT > 0) && !(o.filmT > 0)) {
      if (o.fidT === undefined) o.fidT = 2 + (id % 5);
      if (!o.fid) { o.fidT -= dt; if (o.fidT <= 0) { o.fid = fidgetPick(o); o.fidL = o.fid === 'look' ? 3.6 : (o.fid === 'smoke' ? 6 : (o.fid === 'stretch' ? 2.6 : 3.2)); o.fidF = 0; } }
      if (o.fid) {
        o.fidF += dt; var fr = o.fidF / o.fidL;
        if (fr >= 1) { o.fid = null; o.fidT = 3 + Math.random() * 7; }
        else {
          fw = Math.min(sstep(0, 0.14, fr), sstep(1, 0.86, fr)); var f = o.fidF;
          switch (o.fid) {
            case 'look': hy += Math.sin(f * 1.7) * 0.95 * fw; spineY += Math.sin(f * 1.7) * 0.25 * fw; break;
            case 'stretch': uaL = lerp(uaL, -2.95, fw); uaR = lerp(uaR, -2.95, fw); faL = lerp(faL, -0.25, fw); faR = lerp(faR, -0.25, fw); spine = lerp(spine, -0.2, fw); hx = lerp(hx, -0.3, fw); zL = lerp(zL, -0.2, fw); zR = lerp(zR, 0.2, fw); break;
            case 'watch': uaL = lerp(uaL, -0.45, fw); faL = lerp(faL, -1.95, fw); zL = lerp(zL, 0.35, fw); hx = lerp(hx, 0.32, fw); hy = lerp(hy, 0.2, fw); break;
            case 'smoke': uaR = lerp(uaR, -0.55 - Math.max(0, Math.sin(f * 1.1)) * 0.2, fw); faR = lerp(faR, -2.1, fw); zR = lerp(zR, 0.12, fw); hx = lerp(hx, -0.08 - Math.max(0, Math.sin(f * 1.1)) * 0.2, fw); cig = 1; hdR = 0.3 * fw; break;
            case 'hips': zL = lerp(zL, -0.85, fw); zR = lerp(zR, 0.85, fw); faL = lerp(faL, -1.6, fw); faR = lerp(faR, -1.6, fw); uaL = lerp(uaL, 0.15, fw); uaR = lerp(uaR, 0.15, fw); hy += Math.sin(f * 1.2) * 0.4 * fw; break;
            case 'scratch': uaR = lerp(uaR, -2.5, fw); faR = lerp(faR, -1.95 + Math.sin(f * 13) * 0.22, fw); zR = lerp(zR, 0.2, fw); hz += 0.12 * fw; break;
            case 'phone': uaR = lerp(uaR, -0.45, fw); faR = lerp(faR, -1.4, fw); hx = lerp(hx, 0.38, fw); prop = fw > 0.2 ? 1 : 0; break;
            case 'shrug': uaL = lerp(uaL, -0.35, fw); uaR = lerp(uaR, -0.35, fw); zL = lerp(zL, -0.6, fw); zR = lerp(zR, 0.6, fw); faL = lerp(faL, -1.2, fw); faR = lerp(faR, -1.2, fw); hz += 0.15 * fw; hdL = hdR = -0.5 * fw; break;
          }
        }
      }
    } else if (o.fid) { o.fid = null; o.fidT = 2; }
    // ---- modes
    if (o.handsUp) { uaL = uaR = -2.9; faL = faR = -0.2; zL = -0.25; zR = 0.25; hdL = hdR = 0.2; hx = -0.1; spine = -0.05; }
    else if (aggressive) {
      if (o.aiming || st === 'hostile' || o.role === 'gang') { uaR = -1.5; faR = -0.05; zR = 0; uaL = -1.35; faL = -0.35; zL = 0.5; prop = 1; hx = 0.05; spine += 0.05; }
      if (o.crouch) { tL = tR = -1.25; sL = sR = 1.9; rootY = -0.36; spine = 0.25; }
    } else if (st === 'flee' && o.panic) {
      o.ph = (o.ph || 0) + dt * 4;
      uaL = -2.8 + Math.sin(o.ph * 1.7) * 0.35; uaR = -2.8 + Math.sin(o.ph * 1.7 + 1.5) * 0.35;
      zL = -0.35; zR = 0.35; faL = faR = -0.3; hx = 0.1; hy = Math.sin(o.ph * 0.9) * 0.4; hdL = hdR = 0.9;
    } else if (st === 'cower') {
      tL = tR = -1.25; sL = sR = 1.9; rootY = -0.42 + Math.sin(T * 22) * 0.006; spine = 0.55; uaL = uaR = -2.2; faL = faR = -2.1; zL = -0.35; zR = 0.35; hx = 0.5; hy = Math.sin(T * 1.3) * 0.4; hdL = hdR = 1;
    } else if (st === 'fight' || o.comFight) {
      uaL = -0.95; faL = -1.75; uaR = -0.95; faR = -1.75; zL = -0.1; zR = 0.1; spine = 0.14; hdL = hdR = 1;
      if (o.punchT > 0) { uaR = -1.55; faR = -0.1; spine = 0.25; spineY = 0.35; }
    } else if (st !== 'flee' && st !== 'dead') {
      if (mode === 'sit') {
        if ((o.seatY || 0) > 0.2) { tL = tR = -1.5708; sL = sR = 1.5708; rootY = o.seatY + 0.04 - 0.92; uaL = uaR = -0.35; faL = faR = -0.7; spine = 0.04; }
        else { tL = tR = -1.45; sL = sR = 0.25; rootY = -0.8; spine = -0.3; uaL = uaR = 0.55; faL = faR = 0; zL = -0.15; zR = 0.15; }
        hipZ = 0; hipY = 0; spineY = 0; hz = 0; hy += Math.sin(T * 0.6 + id) * 0.25;
      } else if (mode === 'phone') { uaR = -0.45; faR = -1.35; hx = 0.35; prop = 1; hdR = 0.4; hy += Math.sin(T * 0.4 + id) * 0.12; }
      else if (mode === 'chat') {
        o.talkT = (o.talkT || 0) + dt;
        var tt = o.talkT, ph1 = tt * 3.7 + id, ph2 = tt * 2.3 + id * 2, spk = Math.sin(tt * 0.5 + id) > -0.2;
        uaR = -0.55 + Math.sin(ph1) * 0.45; faR = -1.0 + Math.sin(tt * 2.9 + id) * 0.5; zR = 0.25 + Math.sin(ph1 * 0.5) * 0.2;
        uaL = -0.3 + Math.sin(ph2) * 0.3; faL = -0.9 + Math.sin(ph2 * 1.3) * 0.4; zL = -0.2;
        hy = Math.sin(tt * 0.7 + id) * 0.32; hx = (spk ? Math.sin(tt * 4.1) * 0.08 : 0.02); spineY = hy * 0.2; hdL = hdR = 0.6;
      } else if (mode === 'vendor') {
        if (o.waving > 0) { uaR = -2.75; faR = -0.4 + Math.sin(o.waving * 12) * 0.5; zR = 0.25; hdR = -0.5; }
        else { uaL = uaR = -0.5; faL = faR = -1.2; hdL = hdR = 0.4; }
      } else if (mode === 'couple') { zL = -0.3; uaL = Math.min(uaL, -0.15); }
      else if (mode === 'jog' && moving) { hdL = hdR = 1; }
      if (o.filmT > 0) { uaR = -1.2; faR = -1.05; zR = -0.15; uaL = -1.0; faL = -1.15; zL = 0.35; prop = 1; hx = -0.05; }
    }
    if (o.filmT > 0 || (mode === 'vendor' && o.waving > 0)) hy = clamp(wrap(Math.atan2(o.lookX - o.pos.x, o.lookZ - o.pos.z) - o.yaw), -1.1, 1.1);
    // ---- visible reactions
    if (o.reactT > 0 && o.alive !== false) {
      o.reactT -= dt; var rf = o.reactD - o.reactT, rw = Math.min(sstep(0, 0.18, rf), sstep(0, 0.22, o.reactT)), ty = o.react;
      if (ty === 'wave') { uaR = lerp(uaR, -2.75, rw); faR = lerp(faR, -0.45 + Math.sin(rf * 13) * 0.55, rw); zR = lerp(zR, 0.3, rw); hz += 0.1 * rw; hdR = 0; }
      else if (ty === 'laugh') { spine = lerp(spine, -0.18 + Math.sin(rf * 22) * 0.05, rw); hx = lerp(hx, -0.45 + Math.sin(rf * 22) * 0.1, rw); uaL = lerp(uaL, -0.4, rw); faL = lerp(faL, -1.5, rw); uaR = lerp(uaR, -0.3, rw); faR = lerp(faR, -1.3, rw); rootY += Math.abs(Math.sin(rf * 11)) * 0.015 * rw; }
      else if (ty === 'angry') { uaL = lerp(uaL, -1.0, rw); uaR = lerp(uaR, -1.0, rw); faL = lerp(faL, -1.95, rw); faR = lerp(faR, -1.95, rw); hy += Math.sin(rf * 17) * 0.28 * rw; spine = lerp(spine, 0.2, rw); hx = lerp(hx, 0.25, rw); rootY += Math.abs(Math.sin(rf * 9)) * 0.02 * rw; hdL = hdR = 1; }
      else if (ty === 'highfive') { uaR = lerp(uaR, -2.5, rw); faR = lerp(faR, -0.25, rw); zR = lerp(zR, 0.12, rw); hdR = -0.3; hy = lerp(hy, 0, rw); }
      else if (ty === 'cheer') { uaL = lerp(uaL, -3.0, rw); uaR = lerp(uaR, -3.0, rw); zL = lerp(zL, -0.4, rw); zR = lerp(zR, 0.4, rw); faL = lerp(faL, -0.2, rw); faR = lerp(faR, -0.2, rw); rootY += Math.abs(Math.sin(rf * 9)) * 0.1 * rw; hx = lerp(hx, -0.25, rw); }
      else if (ty === 'thanks') { spine = lerp(spine, 0.55, rw); hx = lerp(hx, 0.3, rw); uaL = lerp(uaL, 0.2, rw); uaR = lerp(uaR, 0.2, rw); faL = lerp(faL, -0.5, rw); faR = lerp(faR, -0.5, rw); }
      else if (ty === 'shrug') { uaL = lerp(uaL, -0.4, rw); uaR = lerp(uaR, -0.4, rw); zL = lerp(zL, -0.7, rw); zR = lerp(zR, 0.7, rw); faL = lerp(faL, -1.25, rw); faR = lerp(faR, -1.25, rw); hz += 0.18 * rw; hdL = hdR = -0.6; }
      else if (ty === 'point') { uaR = lerp(uaR, -1.5, rw); faR = lerp(faR, 0, rw); zR = lerp(zR, 0.05, rw); hy = lerp(hy, clamp(o.pointRel || 0, -1, 1), rw); spineY = lerp(spineY, clamp(o.pointRel || 0, -1, 1) * 0.4, rw); }
      else if (ty === 'beg') { uaL = lerp(uaL, -0.75, rw); uaR = lerp(uaR, -0.75, rw); faL = lerp(faL, -1.95, rw); faR = lerp(faR, -1.95, rw); zL = lerp(zL, -0.1, rw); zR = lerp(zR, 0.1, rw); hx = lerp(hx, 0.25, rw); spine = lerp(spine, 0.18, rw); hdL = hdR = -0.7; }
      else if (ty === 'photo') { uaR = lerp(uaR, -2.6, rw); faR = lerp(faR, -0.6, rw); zR = lerp(zR, 0.5, rw); uaL = lerp(uaL, -0.3, rw); zL = lerp(zL, -0.5, rw); hz += 0.2 * rw; hdR = 0.5; }
      else if (ty === 'drink') { uaR = lerp(uaR, -0.65, rw); faR = lerp(faR, -2.25, rw); hx = lerp(hx, -0.28 * (0.6 + 0.4 * Math.sin(rf * 3)), rw); cig = 0; }
      else if (ty === 'talk') { uaR = lerp(uaR, -0.7 + Math.sin(rf * 5) * 0.45, rw); faR = lerp(faR, -1.0 + Math.sin(rf * 4.3) * 0.5, rw); uaL = lerp(uaL, -0.4 + Math.sin(rf * 3.1) * 0.3, rw); faL = lerp(faL, -1.0, rw); hx = lerp(hx, Math.sin(rf * 5) * 0.08, rw); }
      else if (ty === 'scared') { uaL = lerp(uaL, -2.2, rw); uaR = lerp(uaR, -2.2, rw); faL = lerp(faL, -2.0, rw); faR = lerp(faR, -2.0, rw); spine = lerp(spine, -0.2, rw); hx = lerp(hx, -0.2, rw); rootY -= 0.04 * rw; }
      else if (ty === 'give') { uaR = lerp(uaR, -1.3, rw); faR = lerp(faR, -0.3, rw); zR = lerp(zR, 0.1, rw); spine = lerp(spine, 0.12, rw); }
      else if (ty === 'clap') { uaL = lerp(uaL, -1.2, rw); uaR = lerp(uaR, -1.2, rw); faL = lerp(faL, -1.6 + Math.sin(rf * 18) * 0.2, rw); faR = lerp(faR, -1.6 + Math.sin(rf * 18) * 0.2, rw); zL = lerp(zL, 0.35, rw); zR = lerp(zR, -0.35, rw); }
      else if (ty === 'flinch') { uaL = lerp(uaL, -1.4, rw); uaR = lerp(uaR, -0.7, rw); spine = lerp(spine, 0.35, rw); hx = lerp(hx, 0.3, rw); hz += 0.2 * rw; }
      if (o.reactT <= 0) o.react = null;
    }
    // ---- swimming
    if (mode === 'swim' && o.swimming && o.alive !== false) {
      const TAU = 2 * Math.PI;
      o.ph = (o.ph || 0) + dt * 3.4; var sw = o.ph;
      rootX = 1.38; rootY = 0;
      uaL = -(sw % TAU); uaR = -((sw + Math.PI) % TAU); faL = -0.35; faR = -0.35; zL = -0.1; zR = 0.1;
      tL = Math.sin(sw * 2.4) * 0.35; tR = -Math.sin(sw * 2.4) * 0.35; sL = Math.max(0, tL) * 0.6; sR = Math.max(0, tR) * 0.6;
      hx = -0.9; hy = Math.sin(sw * 0.5) * 0.4; spine = 0; spineY = Math.sin(sw) * 0.14; hipZ = 0;
    }
    if (o.hitT > 0) { o.hitT -= dt; var hf = Math.min(1, o.hitT / 0.35); spine += 0.3 * hf; hx += 0.25 * hf; uaL = lerp(uaL, -1.3, hf); uaR = lerp(uaR, -0.8, hf); hz += 0.2 * hf; }
    // ---- apply (smoothed)
    var rp = k;
    B.thL.rotation.x += (tL - B.thL.rotation.x) * rp; B.thR.rotation.x += (tR - B.thR.rotation.x) * rp;
    B.shL.rotation.x += (sL - B.shL.rotation.x) * rp; B.shR.rotation.x += (sR - B.shR.rotation.x) * rp;
    B.uaL.rotation.x += (uaL - B.uaL.rotation.x) * rp; B.uaR.rotation.x += (uaR - B.uaR.rotation.x) * rp;
    B.uaL.rotation.z += (zL - B.uaL.rotation.z) * rp; B.uaR.rotation.z += (zR - B.uaR.rotation.z) * rp;
    B.faL.rotation.x += (faL - B.faL.rotation.x) * rp; B.faR.rotation.x += (faR - B.faR.rotation.x) * rp;
    B.spine.rotation.x += (spine - B.spine.rotation.x) * rp; B.spine.rotation.y += (spineY - B.spine.rotation.y) * rp; B.spine.rotation.z += (spineZ - B.spine.rotation.z) * rp;
    B.hips.rotation.y += (hipY - B.hips.rotation.y) * rp; B.hips.rotation.z += (hipZ - B.hips.rotation.z) * rp;
    B.head.rotation.x += (hx - B.head.rotation.x) * rp; B.head.rotation.y += (hy - B.head.rotation.y) * rp; B.head.rotation.z += (hz - B.head.rotation.z) * rp;
    B.root.position.y += (rootY - B.root.position.y) * rp; B.root.rotation.x += (rootX - B.root.rotation.x) * rp;
    B.handL.rotation.x += (hdL - B.handL.rotation.x) * rp; B.handR.rotation.x += (hdR - B.handR.rotation.x) * rp;
    B.tail.rotation.x += (tail - B.tail.rotation.x) * rp;
    var ps = prop ? 1 : 0.001;
    if (B.prop.scale.x !== ps) B.prop.scale.set(ps, ps, ps);
    var cs = cig ? 1 : 0.001;
    if (B.cig.scale.x !== cs) B.cig.scale.set(cs, cs, cs);
  }

  // ---------- crimes / wanted / search ----------
  var heat = 0, lastLevel = 0, crimeCool = 0, copHitCool = 0, radioT = 6, bustT = 0;
  var seen = true, knownT = 0, seenT = 0, lostT = 0, hideT = 0, lastKX = 0, lastKZ = 0, searchAge = 0;
  var searchObj = { x: 0, z: 0, r: 0 };

  var DISPATCH = [
    ['無線電：接獲騷動通報，各單位前往處理', '無線電：嫌犯徒步逃逸，附近單位注意', '無線電：接獲槍響通報，巡邏車趕往現場'],
    ['無線電：嫌犯持有武器，十分危險', '無線電：正在追捕嫌犯，請求支援', '無線電：封鎖所有路線，嫌犯正在逃逸'],
    ['無線電：警員倒下！所有單位集結', '無線電：特警出動，授權使用致命武力', '無線電：已鎖定嫌犯，請求空中支援']
  ];
  function dispatchLine(w) { feed(pick(DISPATCH[w <= 2 ? 0 : (w === 3 ? 1 : 2)])); }
  function levelFromHeat(h) {
    var l = 0;
    for (var i = 0; i < HEAT_LEVELS.length; i++) if (h >= HEAT_LEVELS[i]) l = i + 1;
    return l;
  }
  function heatFromLevel(l) { return l <= 0 ? 0 : HEAT_LEVELS[Math.min(l, 5) - 1]; }
  function resetWantedUi() {
    S.search = null;
    S.wantedSeen = false;
    S.evadeProgress = 0;
  }
  function applyWanted(level) {
    var p = plr();
    if (Game.setWanted) Game.setWanted(level);
    else { p.wanted = level; emit('wantedChanged', { level: level }); }
    lastLevel = level;
    if (level <= 0) resetWantedUi();
  }
  function spotted() {
    var pp = ppos();
    seen = true; knownT = 3.0; lostT = 0; hideT = 0; lastKX = pp.x; lastKZ = pp.z; S.search = null;
    S.wantedSeen = true; S.evadeProgress = 0;
  }
  function onCrime(d) {
    var sev = (d && d.severity) || 1;
    var p = plr();
    if (p.alive === false) return;
    heat += sev;
    spotted();
    var l = levelFromHeat(heat);
    if (l > (p.wanted || 0)) applyWanted(l);
  }
  function crime(sev) {
    if (Game.emit) Game.emit('crime', { severity: sev });
    else onCrime({ severity: sev });
  }
  var lastLevelAnnounced = 0;
  function onWantedChanged(d) {
    var l = (d && d.level) || 0;
    if (l > 0) { dispatchLine(l); radioT = rand(7, 11); }
    if (l >= 4 && lastLevelAnnounced < 4) feed('無線電：請求直升機支援');
    if (l >= 3 && l > lastLevelAnnounced) chaos(l >= 5 ? 'wanted5' : 'chase', ppos().x, ppos().z);
    if (l > lastLevelAnnounced) spotted();
    if (l <= 0) resetWantedUi();
    lastLevelAnnounced = l;
  }
  function heliOccluded(h, pp) {
    var w = Game.world, cols = w && w.colliders;
    var ax = h.pos.x, ay = typeof h.pos.y === 'number' ? h.pos.y : 28, az = h.pos.z;
    var bx = pp.x, by = (pp.y || 0) + 1.5, bz = pp.z;
    if (!Array.isArray(cols)) return !lineClear(ax, az, bx, bz);
    var dx = bx - ax, dy = by - ay, dz = bz - az;
    const parallelX = Math.abs(dx) < 1e-6, parallelZ = Math.abs(dz) < 1e-6;
    const minX = Math.min(ax, bx), maxX = Math.max(ax, bx);
    const minZ = Math.min(az, bz), maxZ = Math.max(az, bz);
    for (const b of cols) {
      if (!b || b.maxX < minX || b.minX > maxX || b.maxZ < minZ || b.minZ > maxZ) continue;
      if (parallelX && (ax < b.minX || ax > b.maxX)) continue;
      if (parallelZ && (az < b.minZ || az > b.maxZ)) continue;
      const foot = Math.max(b.maxX - b.minX, b.maxZ - b.minZ);
      const height = typeof b.h === 'number' ? b.h : foot > 4 ? 20 : 0;
      if (height <= 0 || (foot <= 3 && height < 3.5)) continue;
      // Only the middle 98% of the sight line counts, including rays starting inside a footprint.
      const near = Math.max(.01, parallelX ? 0 : ((dx > 0 ? b.minX : b.maxX) - ax) / dx,
        parallelZ ? 0 : ((dz > 0 ? b.minZ : b.maxZ) - az) / dz);
      const far = Math.min(.99, parallelX ? 1 : ((dx > 0 ? b.maxX : b.minX) - ax) / dx,
        parallelZ ? 1 : ((dz > 0 ? b.maxZ : b.minZ) - az) / dz);
      if (near <= far && ay + dy * (dy < 0 ? far : near) < height) return true;
    }
    return false;
  }
  function heliCanSee(h, pp) {
    return dist2(h.pos.x, h.pos.z, pp.x, pp.z) < 65 * 65 && !heliOccluded(h, pp);
  }
  function computeSeen() {
    var pp = ppos(), i, d2;
    for (i = 0; i < S.cops.length; i++) {
      var c = S.cops[i];
      if (!c.alive) continue;
      d2 = dist2(c.pos.x, c.pos.z, pp.x, pp.z);
      if (d2 < 4.5 * 4.5 || (d2 < 38 * 38 && lineClear(c.pos.x, c.pos.z, pp.x, pp.z))) return true;
    }
    for (i = 0; i < copCars.length; i++) {
      var v = copCars[i].v;
      if (!v || v.dead) continue;
      d2 = dist2(v.pos.x, v.pos.z, pp.x, pp.z);
      if (d2 < 5.5 * 5.5 || (d2 < 46 * 46 && lineClear(v.pos.x, v.pos.z, pp.x, pp.z))) return true;
    }
    for (i = 0; i < S.helis.length; i++) {
      var h = S.helis[i];
      if (!h.alive || h.leave) continue;
      if (heliCanSee(h, pp) && (dist2(h.aimX, h.aimZ, pp.x, pp.z) < 8.5 * 8.5 || dist2(h.pos.x, h.pos.z, pp.x, pp.z) < 15 * 15)) return true;
    }
    return false;
  }
  function decayTime(w) { return 5 + 2.5 * w; }
  function updateWanted(dt) {
    var p = plr(), w = p.wanted || 0, pp = ppos();
    if (w !== lastLevel) { heat = heatFromLevel(w); lastLevel = w; }
    if (crimeCool > 0) crimeCool -= dt;
    if (copHitCool > 0) copHitCool -= dt;
    if (w > 0 && p.alive !== false) {
      seenT -= dt;
      if (knownT > 0) knownT -= dt;
      if (seenT <= 0) { seenT = 0.25; seen = knownT > 0 || computeSeen(); if (seen) { lastKX = pp.x; lastKZ = pp.z; } }
      if (seen) { lostT = 0; hideT = 0; if (S.search) S.search = null; }
      else {
        lostT += dt;
        if (!S.search && lostT >= 1.8) {
          searchObj.x = lastKX; searchObj.z = lastKZ; searchObj.r = 22 + 6 * w; searchAge = 0; hideT = 0;
          S.search = searchObj;
          feed('無線電：失去嫌犯目視，請搜索周邊');
        }
        if (S.search) {
          var s = S.search;
          searchAge += dt;
          var rMax = 40 + 12 * w, rMin = 18 + 5 * w;
          if (searchAge < 8) s.r = Math.min(rMax, s.r + dt * 3); else s.r = Math.max(rMin, s.r - dt);
          if (dist2(pp.x, pp.z, s.x, s.z) < s.r * s.r) hideT += dt * 0.75;
          else hideT += dt * 1.4;
          if (hideT >= decayTime(w)) {
            heat = 0; hideT = 0; lostT = 0;
            feed('無線電：嫌犯已逃脫，恢復巡邏');
            applyWanted(0);
          }
        }
      }
      var curW = p.wanted || 0;
      S.wantedSeen = curW > 0 && seen;
      S.evadeProgress = (curW > 0 && !seen && S.search) ? clamp(hideT / decayTime(curW), 0, 1) : 0;
      radioT -= dt;
      if (radioT <= 0) { radioT = rand(10, 16); dispatchLine(w); }
    } else {
      heat = 0; lostT = 0; hideT = 0; radioT = 6; seen = true;
      resetWantedUi();
    }
  }

  // busted: player on foot, <=2 stars, >=2 cops within 3 m for 4 s
  function updateBusted(dt) {
    var p = plr(), w = p.wanted || 0;
    if (w < 1 || w > 2 || p.vehicle || p.alive === false || (typeof p.hp === 'number' && p.hp <= 0)) { bustT = 0; return; }
    var pp = ppos(), n = 0, i, c;
    for (i = 0; i < S.cops.length; i++) {
      c = S.cops[i];
      if (c.alive && dist2(c.pos.x, c.pos.z, pp.x, pp.z) < 9) n++;
    }
    if (n >= 2) {
      bustT += dt;
      if (bustT >= 4) {
        bustT = 0;
        feed('被逮捕了！-$200');
        var m = typeof p.money === 'number' ? p.money : 200;
        if (Game.addMoney) Game.addMoney(-Math.min(200, Math.max(0, m)));
        heat = 0;
        chaos('busted', pp.x, pp.z);
        applyWanted(0);
        clearCops();
        emit('busted', {});
      }
    } else bustT = Math.max(0, bustT - dt * 2);
  }

  // ---------- cash pickups (3 draw calls each) ----------
  var pickups = [], pickupPool = [];
  var billGeo = null, sparkGeo = null, ringGeo = null, sparkMat = null, ringMat = null;
  function makePickupMesh() {
    if (!billGeo) {
      var g = new PropBuilder(false);
      g.box(0, 0, 0, 0.5, 0.03, 0.26, 0x2ecc40);
      g.box(0, 0.04, 0, 0.5, 0.03, 0.26, 0x27ae38, 0, { ry: 0.5 });
      g.box(0, 0.02, 0, 0.16, 0.05, 0.28, 0xd8f5d0);
      billGeo = g.build();
      var s = new PropBuilder(false);
      for (var i = 0; i < 3; i++) { var a = i * 2.094; s.box(Math.cos(a) * 0.42, i * 0.1 - 0.1, Math.sin(a) * 0.42, 0.09, 0.09, 0.09, 0xfff7a0, 0, { rx: 0.78, rz: 0.78 }); }
      sparkGeo = s.build();
      sparkMat = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true });
      ringGeo = new THREE.RingGeometry(0.4, 0.55, 16); ringGeo.rotateX(-Math.PI / 2);
      ringMat = new THREE.MeshBasicMaterial({ color: 0x66ff88, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    }
    var grp = new THREE.Group();
    grp.add(new THREE.Mesh(billGeo, vcMat(false)));
    var ring = new THREE.Mesh(ringGeo, ringMat); ring.position.y = -0.55; grp.add(ring);
    var sp = new THREE.Mesh(sparkGeo, sparkMat); grp.add(sp);
    grp.userData.sp = sp; grp.userData.ring = ring;
    return grp;
  }
  function dropCash(x, z, amount) {
    if (pickups.length >= 14) { var old = pickups.shift(); rmFromScene(old.mesh); old.mesh.visible = true; pickupPool.push(old.mesh); }
    var g = pickupPool.pop() || makePickupMesh();
    g.visible = true;
    g.position.set(x, 0.6 + (IN.id ? 0 : groundY(x, z)), z);
    addToScene(g);
    pickups.push({ ii: !!IN.id, mesh: g, x: x, z: z, amount: amount || Math.floor(rand(10, 51)), t: Math.random() * 6, life: 60 });
  }
  function updatePickups(dt) {
    var pp = ppos(), p = plr(), r = p.vehicle ? 3.0 : 1.7, i;
    for (i = pickups.length - 1; i >= 0; i--) {
      var k = pickups[i];
      if (!!IN.id !== !!k.ii) continue;
      k.t += dt; k.life -= dt;
      var dd = dist2(k.x, k.z, pp.x, pp.z), collected = false;
      if (dd < 80 * 80) {
        k.mesh.rotation.y += dt * 3;
        k.mesh.position.y = 0.6 + Math.sin(k.t * 3) * 0.12;
        var sp = k.mesh.userData.sp, sc = 0.7 + 0.5 * Math.abs(Math.sin(k.t * 5));
        sp.rotation.y = -k.t * 4; sp.scale.set(sc, sc, sc);
        var rs = 1 + 0.12 * Math.sin(k.t * 4); k.mesh.userData.ring.scale.set(rs, 1, rs);
      }
      if (p.alive !== false && dd < r * r) {
        if (Game.addMoney) Game.addMoney(k.amount); else p.money = (p.money || 0) + k.amount;
        collected = true;
      }
      if (collected || k.life <= 0) {
        rmFromScene(k.mesh); k.mesh.visible = true;
        if (pickupPool.length < 20) pickupPool.push(k.mesh);
        pickups.splice(i, 1);
      } else if (k.life < 5) k.mesh.visible = Math.floor(k.life * 6) % 2 === 0;
    }
  }

  // ---------- chaos, phone filming, Swarmgram posts ----------
  var chaosEv = { id: 0, x: 0, z: 0, t: -999, kind: '' };
  var postCool = 8, postedId = -1, activeFilmers = 0;
  var POSTS = {
    explosion: ['{zone}剛剛有東西爆炸了，我在發抖 #索拉拉', '有人在{zone}炸了一台車哈哈', '今晚{zone}放的煙火跟我想的不一樣', '我耳朵還在嗡嗡叫。{zone}太瘋了'],
    shooting: ['{zone}附近有槍聲？？我現在躲在椰子樹後面', '有個人在{zone}開始亂射。很平常的星期二 #索拉拉', '{zone}又在砰砰砰了。我要搬去花蓮', '流彈差一點點就打中我的冰咖啡'],
    crash: ['這個駕駛剛剛在{zone}直接衝進車陣哈哈哈', '{zone}的保險費要漲了', '到底是誰給這個人駕照的 #索拉拉', '{zone}發生車禍，我在幫保險公司錄影'],
    boatcrash: ['有人剛把船開進棕櫚樹裡哈哈 #索拉拉', '老兄把他的船停在海灘上', '只有在索拉拉，船才會在陸地上飆車', '船長，這裡不是水啊'],
    chase: ['警察正在{zone}追一個瘋子，我全程錄下來了', '{zone}到處都是警察，誰幹了什麼', '{zone}現場直播：整場飛車追逐 #索拉拉', '{zone}警笛響個不停。拜託安靜點，我在睡覺'],
    wanted5: ['整個警局都來{zone}了', '{zone}出動特警？？這是在拍電影嗎', '直升機、路障，全套服務。{zone}完蛋了'],
    gator: ['人類 vs 鱷魚第二回合，地點{zone} #佛州人', '那隻鱷魚跟那個人絕對有過節', '大自然正在療癒（牠在吃人）{zone}'],
    fight: ['{zone}有人打架，我賭穿夾腳拖的那個贏', '兩個大人在{zone}扭打哈哈', '這是WORLDSTAR... 我是說 SWARMGRAM。{zone}有人打架'],
    kill: ['欸有人剛剛在{zone}被幹掉了', '我不敢相信我在{zone}看到的東西', '為{zone}祈禱'],
    heli: ['警用直升機在{zone}上空盤旋... 大家待在室內', '直升機就在我{zone}的泳池正上方', '警方免費提供{zone}上空燈光秀'],
    busted: ['他們終於在{zone}抓到那個人了哈哈 #正義', '4K畫質逮捕現場。{zone}真有料', '{zone}有人被銬走了'],
    gang: ['{zone}有幫派駁火，大家趴下', '{zone}的幫派又在火拚了 #索拉拉'],
    generic: ['只有索拉拉才有這種事。{zone}從不讓人失望', '這根本編不出來。{zone}現在的狀況', '拍下來要傳給群組 #索拉拉']
  };
  function chaos(kind, x, z) {
    if (IN.id) return;
    var now = clock;
    if (chaosEv.kind === kind && now - chaosEv.t < 4 && dist2(x, z, chaosEv.x, chaosEv.z) < 40 * 40) { chaosEv.x = x; chaosEv.z = z; chaosEv.t = now; }
    else { chaosEv.id++; chaosEv.kind = kind; chaosEv.x = x; chaosEv.z = z; chaosEv.t = now; }
    var n = activeFilmers;
    for (var i = 0; i < S.peds.length && n < 4; i++) {
      var p = S.peds[i];
      if (!p._aiPed || !p.alive || p.role || p.gang || p.state !== 'walk' || p.filmT > 0 || p.mode === 'vendor') continue;
      var d2 = dist2(p.pos.x, p.pos.z, x, z);
      if (d2 < 10 * 10 || d2 > 55 * 55) continue;
      p.filmEvSeen = chaosEv.id;
      if (Math.random() < 0.3) { startFilm(p); n++; }
    }
  }
  function startFilm(p) {
    p.filmT = rand(6, 12); p.filmPost = rand(2, 3.5); p.filmEv = chaosEv.id; p.idle = 0;
    p.lookX = chaosEv.x; p.lookZ = chaosEv.z;
  }
  function filmCheck(p, prob) {
    if (p.filmEvSeen === chaosEv.id || clock - chaosEv.t > 15 || activeFilmers >= 4 || p.role || p.gang) return;
    if (dist2(p.pos.x, p.pos.z, chaosEv.x, chaosEv.z) > 60 * 60) return;
    p.filmEvSeen = chaosEv.id;
    if (Math.random() < (prob || 0.25)) startFilm(p);
  }
  function handleFor(p) {
    if (!p.handle) {
      var z = (p.look && p.look.zone) || 'city', list = HANDLES[z] || HANDLES.city, h = pick(list);
      if (Math.random() < 0.4) h += Math.floor(rand(2, 99));
      p.handle = '@' + h;
      p.author = pick(p.look && p.look.sex === 'f' ? FEM_NAMES : MALE_NAMES);
    }
  }
  function postFrom(p, kind, x, z) {
    handleFor(p);
    var zn = zoneName(x, z), arr = POSTS[kind] || POSTS.generic;
    var text = pick(arr).replace('{zone}', zn);
    emit('socialPost', { author: p.author, handle: p.handle, text: text, likes: Math.floor(rand(30, 30000)), tag: 'chaos', zone: zn, kind: kind });
  }
  function tryPost(p) {
    if (p.filmEv !== chaosEv.id || postedId === chaosEv.id || postCool > 0) return;
    postedId = chaosEv.id; postCool = rand(16, 28);
    postFrom(p, chaosEv.kind, chaosEv.x, chaosEv.z);
  }

  // ---------- pedestrians ----------
  var pedIdCounter = 0, pedPool = {}, pooled = 0;
  var vendors = [], benchOcc = [], benchCache = null, benchSrcLen = -1;

  function pickWanderTarget(p) {
    if (p.swimmer) {
      if (!swimTarget(p)) { p.tx = p.homeX; p.tz = p.homeZ; }
      return;
    }
    const x = p.pos.x, z = p.pos.z, s = walkAt(x, z, p.walkStrip);
    if (!p.progressT) { p.progressX = x; p.progressZ = z; p.progressT = 0; }
    if (!s) return;
    p.walkStrip = s;
    const lo = s.vertical ? s.z0 : s.x0, hi = s.vertical ? s.z1 : s.x1;
    const u = s.vertical ? z : x;
    if (u < lo + 4) p.walkDir = 1;
    else if (u > hi - 4) p.walkDir = -1;
    const end = p.walkDir > 0 ? hi - 1 : lo + 1;
    const along = u + clamp(end - u, -32, 32);
    p.tx = s.vertical ? (s.x0 + s.x1) / 2 : along;
    p.tz = s.vertical ? along : (s.z0 + s.z1) / 2;
  }

  function killEntity(o, source, isCop) {
    o.alive = false; o.state = 'dead'; o.hp = 0;
    o.fall = 0; o.deadT = 0; o.panic = false; o.mode = 'dead'; o.filmT = 0;
    var dx = o.pos.x - ppos().x, dz = o.pos.z - ppos().z, l = Math.sqrt(dx * dx + dz * dz) || 1;
    o.vx = dx / l * 2.5; o.vz = dz / l * 2.5;
    o.rollZ = rand(-0.4, 0.4); o.faceDown = Math.random() < 0.42; o.sprawl = rand(-0.3, 0.3); o.handsUp = false; o.react = null; o.reactT = 0; o.swimming = false;
    if (o.comp) { o.comp = null; o.persist = false; }
    if (o.seat) freeSeat(o);
    if (o.isAnimal) {
      emit('animalKilled', { animal: o });
      if (source === 'player') feed(o.kind === 'gator' ? '鱷魚倒下了' : '動物倒下了');
      return;
    }
    if (isCop) {
      emit('copKilled', { cop: o });
      if (source === 'player') repChange(-8, 'killcop');
      if (source === 'player' || source === 'vehicle') {
        var bonus = o.swat ? 150 : 100;
        if (Game.addMoney) Game.addMoney(bonus);
        feed(o.swat ? '擊倒特警 +$150' : '擊倒警察 +$100');
        crime(3);
      }
      dropCash(o.pos.x, o.pos.z, Math.floor(rand(50, 101)));
    } else {
      emit('pedKilled', { ped: o });
      var byP = source === 'player' || (source === 'vehicle' && plr().vehicle && dist2(o.pos.x, o.pos.z, ppos().x, ppos().z) < 12 * 12);
      if (byP) repChange(o.gang && !o.role ? 1 : (o.role === 'clerk' ? -10 : -6), 'kill');
      if (o.gang && !o.role) {
        if (byP && copNear(o.pos.x, o.pos.z, 60)) crime(1);
        if (byP) feed('幫派分子倒下了');
        dropCash(o.pos.x, o.pos.z, Math.floor(rand(30, 121)));
        provokeGang(o, true);
      } else {
        if (source === 'player') { crime(2); feed('路人倒下了'); }
        else if (source === 'vehicle') { feed('路人倒下了'); if (byP) crime(1); }
        if (source === 'player' || source === 'vehicle' || Math.random() < 0.5) dropCash(o.pos.x, o.pos.z, Math.floor(rand(10, 51)));
      }
      if (byP) chaos('kill', o.pos.x, o.pos.z);
    }
  }
  function copNear(x, z, r) {
    for (var i = 0; i < S.cops.length; i++) if (S.cops[i].alive && dist2(S.cops[i].pos.x, S.cops[i].pos.z, x, z) < r * r) return true;
    return false;
  }
  function playerFists() { var P = Game.player; return !!(P && P.weapon && P.weapon.id === 'fists'); }

  function initPed(p, x, z, zone, kind) {
    var L = p.look;
    p.pos.set(x, groundY(x, z), z); p.yaw = Math.random() * 6.283;
    p.hp = (L.build === 'heavy' ? 50 : 40) + (p.brave ? 10 : 0); p.alive = true; p.state = 'walk';
    p.zone = zone; p.beach = zone === 'beach'; p.kind = kind;
    p.baseMode = kind === 'jogger' ? 'jog' : (Math.random() < 0.18 && kind !== 'gang' && kind !== 'vendor' ? 'phone' : 'normal');
    p.mode = p.baseMode;
    p.speed = p.mode === 'jog' ? rand(3.0, 3.8) : (L.elder ? rand(0.9, 1.2) : (p.mode === 'phone' ? rand(1.0, 1.4) : rand(1.3, 2.0)));
    p.tx = x; p.tz = z; p.idle = rand(0, 2); p.fleeT = 0; p.thx = 0; p.thz = 0; p.panic = false;
    p.ph = Math.random() * 6; p.scan = Math.random() * 0.2; p.vx = 0; p.vz = 0; p.deadT = 0; p.fall = 0; p.curSpeed = 0;
    p.talkT = Math.random() * 6; p.cx = 0; p.cz = 0; p.acc = 0; p.filmT = 0; p.filmPost = 0; p.filmEv = -1; p.filmEvSeen = -1;
    p.partner = null; p.isFollower = false; p.seat = null; p.seatY = 0; p.sitT = 0; p.fightT = 0; p.punchT = 0; p.atkCool = 0;
    p.hostileT = 0; p.cool = rand(0.8, 1.6); p.waving = 0; p.waveT = rand(1, 4); p.lookX = x; p.lookZ = z; p.cart = null;
    p.handsUp = false; p.persist = false; p.aiming = false; p.strafe = Math.random() < 0.5 ? -1 : 1;
    var m = p.mesh; m.rotation.set(0, p.yaw, 0); placeHuman(p); m.visible = true;
    var B = p.rig; B.root.position.y = 0; B.root.rotation.x = 0;
    initSocial(p); p.homeX = x; p.homeZ = z; p.swimmer = false; p.amphib = false; p.swimming = false; p.comFight = false; p.pt = 0; p.fidT = undefined;
    if (kind === 'swim' && zone === 'beach' && x >= 310 && z > -358 && z < 440 && Math.random() < 0.4) { p.swimmer = true; p.amphib = true; p.speed = rand(0.9, 1.3); }
    p.radius = 0.4; p.walkStrip = null; p.walkDir = Math.random() < 0.5 ? -1 : 1;
    p.detour = 0; p.crossing = null; p.progressT = 0;
    pickWanderTarget(p);
  }

  // Use the same finite rectangles as world.js flatW, including square
  // local-road end caps. Placements are rare, unlike per-frame walking.
  function safeFoot(x, z) {
    const w = Game.world;
    if (!w?.roadSurfaces) return true;
    const overlaps = r => x + FOOT >= r.x0 && x - FOOT <= r.x1 &&
      z + FOOT >= r.z0 && z - FOOT <= r.z1;
    if (w.roadSurfaces.some(overlaps) || overlaps(w.airport.runway) || overlaps(w.airport.apron)) return false;
    if (!clearFoot(x, z)) return false;
    // The terrain renderer drops 2.5 m tiles by centre; a pier can still
    // cover a removed tile. Test all tiles touched by the footprint.
    for (const dx of [-FOOT, FOOT]) for (const dz of [-FOOT, FOOT]) {
      const px = x + dx, pz = z + dz;
      if (isWater(px, pz)) return false;
      const cx = Math.floor(px / 2.5) * 2.5 + 1.25, cz = Math.floor(pz / 2.5) * 2.5 + 1.25;
      if (isWater(cx, cz) && !walkAt(px, pz) &&
          !w.decks.some(d => px >= d.x0 && px <= d.x1 && pz >= d.z0 && pz <= d.z1)) return false;
    }
    return true;
  }

  function encounterSpot(x, z, anchor, range, reserved = []) {
    const w = Game.world;
    if (!w?.roadSurfaces) return {x,z};
    let ground = null;
    function consider(px, pz) {
      if (dist2(px, pz, anchor.x, anchor.z) >= range * range || !safeFoot(px, pz)) return null;
      const near = q => dist2(px, pz, q.x, q.z) < 1;
      if (reserved.some(near) || S.peds.some(p => p?.pos && near(p.pos)) ||
          S.cops.some(p => p?.pos && near(p.pos))) return null;
      if (walkAt(px, pz)) return {x: px, z: pz};
      if (!ground) ground = {x: px, z: pz};
      return null;
    }
    const exact = consider(x, z);
    if (exact) return exact;
    const preferPaving = !ground && range >= 20;
    for (const r of [1.2, 2.5, 4, 6, 8, 11, 14, 17, 21, 26, 32, 40]) {
      if (ground && r > (preferPaving ? 21 : 4)) return ground;
      for (let i = 0; i < 24; i++) {
        const a = i * Math.PI / 12;
        const spot = consider(x + Math.sin(a) * r, z + Math.cos(a) * r);
        if (spot) return spot;
      }
    }
    return ground;
  }

  function encounterCenter(origin) {
    return encounterSpot(origin.x, origin.z, origin, 36);
  }

  // The stop is inside the lane, the waiting point outside. Reject
  // intersections by checking the pedestrian against every road rectangle.
  function pickupPair(origin) {
    const w = Game.world;
    let best = null, limit = 90 * 90;
    for (const r of w.roadSurfaces) {
      const vertical = r.z1 - r.z0 > r.x1 - r.x0;
      const u = vertical ? origin.z : origin.x;
      const lo = vertical ? r.z0 : r.x0, hi = vertical ? r.z1 : r.x1;
      for (const side of [-1, 1]) {
        const edge = vertical ? (side < 0 ? r.x0 : r.x1) : (side < 0 ? r.z0 : r.z1);
        const point = (a, b) => vertical ? {x: a, z: b} : {x: b, z: a};
        for (let i = 0; i <= 64; i++) {
          const along = clamp(u, lo + 4, hi - 4) + (i % 2 ? -1 : 1) * Math.ceil(i / 2) * 2;
          if (along < lo + 4 || along > hi - 4) continue;
          const stop = point(edge - side * 2.5, along);
          const d = dist2(stop.x, stop.z, origin.x, origin.z);
          if (d >= limit) continue;
          const wait = point(edge + side * 1.25, along);
          if (!walkable(wait.x, wait.z) || !safeFoot(wait.x, wait.z) ||
              isWater(stop.x, stop.z) || w.collide(stop.x, stop.z, 1.5) ||
              S.peds.some(p => p?.pos && dist2(wait.x, wait.z, p.pos.x, p.pos.z) < 1)) continue;
          best = {stop, wait}; limit = d;
        }
      }
    }
    return best;
  }

  function storySpot(x, z, opts) {
    if (opts.storyRole === 'clerk')
      return Game.world.shops.some(s => s.counter?.x === x && s.counter.z === z) &&
        safeFoot(x, z) ? {x,z} : null;
    if (!opts.anchor || !Number.isFinite(opts.range)) return null;
    return encounterSpot(x, z, opts.anchor, opts.range);
  }

  function spawnPed(x, z, beach, opts) {
    const w = Game.world;
    if (!w || !w.blocks) return makePed(x, z, beach, opts);
    if (opts && ['clerk', 'crew', 'gang', 'boxer', 'vip', 'fare'].includes(opts.storyRole)) {
      const spot = storySpot(x, z, opts);
      if (!spot) return null;
      const p = makePed(spot.x, spot.z, beach, opts);
      p.role = opts.storyRole;
      return p;
    }
    if (walkable(x, z)) return makePed(x, z, beach, opts);
    let best = null, limit = 24 * 24;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const list = walksAt(x + i * 32, z + j * 32);
      if (!list) continue;
      for (const s of list) {
        const px = clamp(x, s.x0, s.x1), pz = clamp(z, s.z0, s.z1);
        const d = dist2(x, z, px, pz);
        if (d < limit && clearFoot(px, pz)) { best = {x: px, z: pz}; limit = d; }
      }
    }
    return best && makePed(best.x, best.z, beach, opts);
  }

  function makePed(x, z, beach, opts) {
    opts = opts || {};
    var zone = typeof beach === 'string' ? beach : (beach ? 'beach' : (opts.zone || zoneType(x, z)));
    var kind = opts.kind || wpick(ZONE_KINDS[zone] || ZONE_KINDS.city);
    var ped = null;
    var pl = pedPool[zone];
    if (!opts.kind && !opts.look && pl && pl.length) { ped = pl.pop(); pooled--; kind = ped.look.kind; }
    if (!ped) {
      var look = opts.look || genLook(zone, kind);
      var hm = makeHuman(look, wantedLod(dist2(x, z, ppos().x, ppos().z)));
      ped = {
        id: ++pedIdCounter, look: look, mesh: hm.mesh, rig: hm.rig, pos: new THREE.Vector3(), yaw: 0, hp: 40, radius: 0.4,
        alive: true, state: 'walk', mode: 'normal', isCop: false, isPed: true, _aiPed: true
      };
      ped.gang = kind === 'gang';
      ped.brave = !look.kid && !look.elder && (ped.gang || Math.random() < ((kind === 'worker' || kind === 'hunter' || kind === 'overalls' || kind === 'sailor') ? 0.55 : 0.25));
      ped.takeHit = function (dmg, source) { pedHit(ped, dmg, source); };
    }
    initPed(ped, x, z, zone, kind);
    if (opts.persist) ped.persist = true;
    addToScene(ped.mesh);
    S.peds.push(ped);
    return ped;
  }

  function pedHit(p, dmg, source) {
    if (!p.alive) return;
    p.hp -= dmg;
    if (p.hp <= 0) { killEntity(p, source, false); return; }
    p.hitT = 0.35;
    if (p.inInterior) { intHit(p, source); return; }
    if (p.role) return; // story-driven peds react via story.js
    var pp = ppos();
    if (p.gang) { provokeGang(p, false); return; }
    if (source === 'player' && playerFists() && p.brave && !plr().vehicle) { startFight(p); return; }
    scare(p, pp.x, pp.z, rand(5, 9), true);
  }

  function freeSeat(p) {
    if (p.seat && p.seat.idx >= 0) benchOcc[p.seat.idx] = null;
    p.seat = null;
  }
  function standUp(p) {
    freeSeat(p); p.seatY = 0;
    p.mode = p.baseMode === 'phone' ? 'phone' : 'normal'; p.idle = 0; pickWanderTarget(p);
  }

  function scare(p, x, z, t, panic) {
    if (!p.alive || p.role || p.comp) return;
    if (p.state === 'hostile') return;
    if (p.gang && panic && dist2(p.pos.x, p.pos.z, ppos().x, ppos().z) < 30 * 30) { provokeGang(p, false); return; }
    if (p.state !== 'flee') p.ph = Math.random() * 6;
    if (p.mode === 'sit') { if (p.seat) standUp(p); else p.mode = 'normal'; }
    p.state = 'flee'; p.filmT = 0;
    if (p.fleeT < t) p.fleeT = t;
    p.thx = x; p.thz = z;
    if (panic) p.panic = true;
    if (p.mode === 'chat' || p.mode === 'phone' || p.mode === 'vendor') { p.mode = 'normal'; p.idle = 0; }
    var q = p.partner;
    if (q && q.alive && q.state !== 'flee' && q.partner === p) scare(q, x, z, t, panic);
  }

  function updateDead(o, dt) {
    o.deadT += dt;
    if (o.fall < 1) o.fall = Math.min(1, o.fall + dt * (o.faceDown ? 2.2 : 2.5));
    o.pos.x += o.vx * dt; o.pos.z += o.vz * dt;
    o.vx *= Math.max(0, 1 - dt * 5); o.vz *= Math.max(0, 1 - dt * 5);
    if (!o.amphib) collide(o.pos, o.radius);
    if (o.isAnimal) return;
    var wet = !o.inInterior && isWater(o.pos.x, o.pos.z), fl = o.fall, sg = o.faceDown ? 1 : -1;
    o.mesh.rotation.x = sg * fl * Math.PI / 2;
    o.mesh.rotation.z = o.rollZ * fl;
    var by = (o.pos.y || 0) + fl * 0.16;
    if (wet) by = waterY() - 0.12 + Math.sin(o.deadT * 1.3) * 0.025;
    o.mesh.position.set(o.pos.x, by, o.pos.z);
    var B = o.rig;
    if (B && (fl < 1.01 && o.deadT < 1.5 || wet)) {
      var sp = o.sprawl || 0, fd = o.faceDown;
      B.root.position.y = 0; B.root.rotation.x = 0;
      B.thL.rotation.x = (fd ? -0.25 + sp : 0.3 + sp) * fl; B.thR.rotation.x = (fd ? -0.1 - sp : -0.2 - sp) * fl; B.shL.rotation.x = (fd ? 0.9 : 0.2) * fl; B.shR.rotation.x = (fd ? 0.2 : 0.5) * fl;
      B.uaL.rotation.x = (fd ? -2.5 : -2.4) * fl; B.uaR.rotation.x = (fd ? -1.9 : -1.2) * fl; B.uaL.rotation.z = (fd ? -0.8 : 0) * fl; B.uaR.rotation.z = (fd ? 0.7 : 0) * fl;
      B.faL.rotation.x = fd ? -0.3 : 0; B.faR.rotation.x = fd ? -0.5 : -0.4; B.spine.rotation.x = fd ? -0.1 * fl : 0; B.head.rotation.set(fd ? -0.5 * fl : 0, 0.4 * fl * (sp > 0 ? 1 : -1), 0);
      B.hips.rotation.set(0, 0, 0); B.spine.rotation.y = 0; B.spine.rotation.z = 0;
      B.prop.scale.set(0.001, 0.001, 0.001); B.cig.scale.set(0.001, 0.001, 0.001);
    }
  }

  function canStep(p, x, z) {
    if (p.swimmer) {
      // Only the beach and the adjacent ocean. Keep clear of the airfield.
      return x >= 310 + FOOT && z >= -360 + FOOT && inWorld(x, z) &&
        !(x >= 347 - FOOT && x <= 376 + FOOT && z >= -122 - FOOT && z <= 66 + FOOT) &&
        !Game.world.collide(x, z, FOOT);
    }
    return ((p.walkStrip && insideWalk(p.walkStrip, x, z)) || walkAt(x, z)) && clearFoot(x, z);
  }
  // Sweep even batched distant updates. The extra 6 cm of clearance covers
  // the chord between consecutive 32 cm probes against collider corners.
  function walkStep(p, dt, dx, dz, speed, turnRate) {
    let left = Math.min(12, speed * dt), moved = 0;
    const startX = p.pos.x, startZ = p.pos.z;
    while (left > 0) {
      const step = Math.min(left, 0.32), x = p.pos.x, z = p.pos.z;
      let vx = dx, vz = dz;
      if (p.detour > 0) { vx = p.detourX; vz = p.detourZ; p.detour -= step; }
      if (!canStep(p, x + vx * step, z + vz * step)) {
        p.detour = 0;
        // Keep the chosen side for a short distance to clear poles and bins.
        const side = p.walkDir;
        let ok = false;
        for (let j = 0; j < 6; j++) {
          const sign = (j & 1) ? -side : side;
          const f = j < 2 ? 0.6 : j < 4 ? 0 : -0.6;
          const g = (f ? 0.8 : 1) * sign;
          vx = dx * f - dz * g; vz = dz * f + dx * g;
          if (canStep(p, x + vx * step, z + vz * step) &&
              canStep(p, x + vx * 0.65, z + vz * 0.65)) {
            p.detourX = vx; p.detourZ = vz; p.detour = 0.65 - step;
            ok = true;
            break;
          }
        }
        // In a narrow recess the available exit may point directly back
        // or be too short for the usual lookahead. Probe a small fan.
        if (!ok) {
          for (let k = 0; k < 16; k++) {
            const a = Math.atan2(-dz, -dx) + (k & 1 ? 1 : -1) * Math.ceil(k / 2) * Math.PI / 8;
            vx = Math.cos(a); vz = Math.sin(a);
            if (!canStep(p, x + vx * step, z + vz * step)) continue;
            p.detourX = vx; p.detourZ = vz; p.detour = 0.9 - step;
            ok = true;
            break;
          }
          p.walkDir *= -1;
          if (!ok) break;
        }
      }
      p.pos.x += vx * step; p.pos.z += vz * step;
      left -= step; moved += step;
    }
    if (moved) p.yaw += wrap(Math.atan2(p.pos.x - startX, p.pos.z - startZ) - p.yaw) *
      Math.min(1, dt * (turnRate || 10));
    p.curSpeed = moved / Math.max(dt, 0.001);
    return left > 0;
  }

  function moveHuman(o, dt, dx, dz, speed, turnRate) {
    var l = Math.sqrt(dx * dx + dz * dz);
    if (l > 0.001) {
      dx /= l; dz /= l;
      if (o._aiPed && !o.inInterior && !o.role && Game.world && Game.world.blocks)
        return walkStep(o, dt, dx, dz, speed, turnRate);
      o.yaw += wrap(Math.atan2(dx, dz) - o.yaw) * Math.min(1, dt * (turnRate || 10));
      var ox = o.pos.x, oz = o.pos.z;
      o.pos.x += dx * speed * dt; o.pos.z += dz * speed * dt;
      var hit = collide(o.pos, o.radius);
      if (!o.amphib && !o.inInterior && isWater(o.pos.x, o.pos.z)) { o.pos.x = ox; o.pos.z = oz; hit = true; }
      o.curSpeed = speed;
      return hit;
    }
    o.curSpeed = 0;
    return false;
  }

  function vehicleScare(p) {
    var vs = S.vehicles;
    for (var i = 0; i < vs.length; i++) {
      var v = vs[i];
      if (!v || v.dead || !v.pos || Math.abs(v.speed || 0) < 4) continue;
      var d2 = dist2(p.pos.x, p.pos.z, v.pos.x, v.pos.z);
      if (d2 < 14 * 14) {
        if (p.state === 'fight' && v.driver !== 'player') continue;
        if (p.state !== 'flee' || p.fleeT < 2) scare(p, v.pos.x, v.pos.z, rand(3, 5), false);
        return;
      }
    }
  }

  function restMode(p) {
    if (p.isFollower && p.partner && p.partner.alive) return 'couple';
    return p.baseMode === 'jog' || p.baseMode === 'phone' ? p.baseMode : 'normal';
  }

  function updateFlee(p, dt) {
    p.fleeT -= dt;
    var ax = p.pos.x - p.thx, az = p.pos.z - p.thz;
    var jit = Math.sin(p.ph * 0.3) * 0.5, cs = Math.cos(jit), sn = Math.sin(jit);
    var rx = ax * cs - az * sn, rz = ax * sn + az * cs;
    if (moveHuman(p, dt, rx, rz, p.swimming ? 2.4 : (p.panic ? 6.0 : 5.4), 14)) { p.thx = p.pos.x - rz; p.thz = p.pos.z + rx; }
    if (p.fleeT <= 0) {
      p.state = 'walk'; p.panic = false; p.mode = restMode(p); pickWanderTarget(p); p.idle = rand(0.3, 1.5);
      filmCheck(p, 0.4);
    }
  }

  function startFight(p) {
    if (p.seat) standUp(p);
    p.state = 'fight'; p.fightT = rand(10, 16); p.mode = 'normal'; p.atkCool = 0.5; p.filmT = 0;
    if (Math.random() < 0.5) feed(pick(['「想怎樣啊？！」', '「來真的啊！」', '「你死定了，老兄！」', '「過來！」']));
    chaos('fight', p.pos.x, p.pos.z);
  }
  function updateFight(p, dt) {
    var pl = plr(), pp = ppos();
    var dx = pp.x - p.pos.x, dz = pp.z - p.pos.z, d = Math.sqrt(dx * dx + dz * dz) || 0.01;
    p.fightT -= dt;
    if (pl.alive === false || pl.vehicle || d > 25 || p.fightT <= 0 || p.hp < 12) {
      p.state = 'walk'; p.mode = restMode(p); pickWanderTarget(p);
      if (p.hp < 12) scare(p, pp.x, pp.z, rand(4, 7), false);
      return;
    }
    if (d > 1.25) moveHuman(p, dt, dx, dz, 4.3, 12);
    else { p.curSpeed = 0; p.yaw += wrap(Math.atan2(dx, dz) - p.yaw) * Math.min(1, dt * 10); }
    p.atkCool -= dt;
    if (p.atkCool <= 0 && d < 1.6) {
      p.atkCool = rand(0.8, 1.25); p.punchT = 0.25;
      emit('shoot', { pos: p.pos, dir: null, weapon: 'fists', source: 'ped', fromAI: true });
      if (Math.random() < 0.6 && Game.damagePlayer) Game.damagePlayer(Math.round(rand(4, 8)), 'ped');
    }
  }

  // gangs
  function provokeGang(p, spread) {
    if (p.alive && !p.role) {
      if (p.state !== 'hostile') { p.state = 'hostile'; p.mode = 'normal'; p.cool = rand(0.4, 1.0); if (p.seat) freeSeat(p); }
      p.hostileT = 40; p.filmT = 0;
    }
    var n = 0;
    for (var i = 0; i < S.peds.length; i++) {
      var q = S.peds[i];
      if (q === p || !q.gang || !q.alive || q.role || q.state === 'hostile') continue;
      if (dist2(q.pos.x, q.pos.z, p.pos.x, p.pos.z) < 35 * 35) { q.state = 'hostile'; q.mode = 'normal'; q.hostileT = 40; q.cool = rand(0.6, 1.5); n++; }
    }
    if ((n || p.alive) && !p._shouted) { p._shouted = true; feed(pick(['幫派：「走錯地盤了，兄弟！」', '幫派：「給我開火！」', '幫派：「你惹錯幫派了！」'])); }
  }
  function gangWatch(p) {
    var pl = plr(), pp = ppos();
    if (pl.vehicle || pl.alive === false) return;
    var d2 = dist2(pp.x, pp.z, p.pos.x, p.pos.z);
    if (d2 > 15 * 15) return;
    var inp = Game.input;
    if (inp && inp.rightDown && Game.player && Game.player.weapon && Game.player.weapon.id !== 'fists') {
      var fx = Math.sin(pl.yaw || 0), fz = Math.cos(pl.yaw || 0), d = Math.sqrt(d2) || 1;
      if (((p.pos.x - pp.x) * fx + (p.pos.z - pp.z) * fz) / d > 0.85) provokeGang(p, true);
    }
  }
  function updateHostile(p, dt) {
    var pl = plr(), pp = ppos();
    var dx = pp.x - p.pos.x, dz = pp.z - p.pos.z, d = Math.sqrt(dx * dx + dz * dz) || 0.01;
    if (d < 40) p.hostileT = Math.max(p.hostileT, 15);
    p.hostileT -= dt;
    if (pl.alive === false || d > 90 || p.hostileT <= 0) { p.state = 'walk'; p.mode = 'normal'; p.aiming = false; pickWanderTarget(p); return; }
    p.aiming = true;
    if (d > 14) moveHuman(p, dt, dx, dz, 4.5, 12);
    else if (d < 6) moveHuman(p, dt, -dx, -dz, 3, 12);
    else {
      if (moveHuman(p, dt, dz * p.strafe, -dx * p.strafe, 1.8, 12)) p.strafe = -p.strafe;
    }
    p.yaw += wrap(Math.atan2(dx, dz) - p.yaw) * Math.min(1, dt * 10);
    p.cool -= dt;
    if (p.cool <= 0 && d < 35) {
      p.cool = rand(0.7, 1.4);
      if (Math.random() < 0.1) p.strafe = -p.strafe;
      if (lineClear(p.pos.x, p.pos.z, pp.x, pp.z)) {
        emit('shoot', { pos: p.pos, dir: null, weapon: 'pistol', source: 'gang', fromAI: true });
        gunfireScare(p.pos.x, p.pos.z);
        var ch = clamp(0.5 - d * 0.012, 0.12, 0.55);
        if (pl.vehicle && Math.abs(pl.vehicle.speed || 0) > 12) ch *= 0.5;
        if (Math.random() < ch && Game.damagePlayer) Game.damagePlayer(Math.round(rand(4, 8)), 'gang');
      }
    }
  }
  function gunfireScare(x, z) {
    for (var i = 0; i < S.peds.length; i++) {
      var o = S.peds[i];
      if (!o._aiPed || !o.alive || o.gang || o.role || o.state === 'flee') continue;
      if (dist2(o.pos.x, o.pos.z, x, z) < 30 * 30) scare(o, x, z, rand(5, 8), true);
    }
    if (clock - chaosEv.t > 6) chaos('gang', x, z);
  }

  function followPartner(p, dt) {
    var L = p.partner;
    if (!L || !L.alive || L.state !== 'walk' || S.peds.indexOf(L) < 0) { p.mode = 'normal'; p.partner = null; p.isFollower = false; pickWanderTarget(p); return false; }
    var rx = Math.cos(L.yaw), rz = -Math.sin(L.yaw);
    var dx = L.pos.x + rx * 0.7 - p.pos.x, dz = L.pos.z + rz * 0.7 - p.pos.z;
    var vx = dx * 3, vz = dz * 3, sp = Math.sqrt(vx * vx + vz * vz);
    if (sp > 4) sp = 4;
    if (sp > 0.2) moveHuman(p, dt, vx, vz, sp, 8);
    else { p.curSpeed = 0; p.yaw += wrap(L.yaw - p.yaw) * Math.min(1, dt * 4); }
    return true;
  }

  // Probe along the strip first. A diagonal toward its centre can alternate
  // indefinitely between furniture and the inner edge of a narrow gap.
  function escapeRecess(p) {
    const s = walkAt(p.pos.x, p.pos.z);
    if (!s) return;
    let best = 0;
    for (const [dx, dz] of [[0,1],[0,-1],[1,0],[-1,0]]) {
      let d = 0;
      while (d < 3 && canStep(p, p.pos.x + dx * (d + 0.2), p.pos.z + dz * (d + 0.2))) d += 0.2;
      if (d > best) {
        best = d; p.detourX = dx; p.detourZ = dz;
        p.walkDir = (s.vertical ? dz : dx) || p.walkDir;
      }
    }
    p.detour = best;
    pickWanderTarget(p);
  }

  function updateCalm(p, dt) {
    if (p.comp && updateCompanion(p, dt)) return;
    if (p.chatT > 0) { p.chatT -= dt; p.curSpeed = 0; if (p.mode !== 'sit') facePlayerSoft(p, dt); return; }
    if (p.filmT > 0) {
      p.filmT -= dt; p.curSpeed = 0;
      var pp = ppos(), fx = chaosEv.x, fz = chaosEv.z;
      if (dist2(pp.x, pp.z, p.pos.x, p.pos.z) < 80 * 80) { fx = pp.x; fz = pp.z; }
      if (p.mode !== 'sit') p.yaw += wrap(Math.atan2(fx - p.pos.x, fz - p.pos.z) - p.yaw) * Math.min(1, dt * 4);
      p.lookX = fx; p.lookZ = fz;
      if (p.filmPost > 0) { p.filmPost -= dt; if (p.filmPost <= 0) tryPost(p); }
      return;
    }
    var m = p.mode;
    if (m === 'sit') {
      p.curSpeed = 0; p.sitT -= dt;
      if (p.sitT <= 0) standUp(p);
      return;
    }
    if (m === 'vendor') {
      p.curSpeed = 0; p.waveT -= dt;
      var q = ppos(), d2 = dist2(q.x, q.z, p.pos.x, p.pos.z);
      if (d2 < 12 * 12) {
        p.yaw += wrap(Math.atan2(q.x - p.pos.x, q.z - p.pos.z) - p.yaw) * Math.min(1, dt * 3);
        if (p.waveT <= 0) { p.waveT = rand(4, 7); p.waving = 1.4; if (Math.random() < 0.3) feed(pick(['小販：「熱狗！快來買熱狗！」', '小販：「冰涼飲料，索拉拉最好喝！」', '小販：「新鮮貨，便宜賣啦！」'])); }
      } else p.yaw += wrap(p.homeYaw - p.yaw) * Math.min(1, dt * 2);
      p.lookX = q.x; p.lookZ = q.z;
      if (p.waving > 0) p.waving -= dt;
      return;
    }
    if (m === 'couple' && p.isFollower) { if (followPartner(p, dt)) return; }
    if (m === 'chat') {
      p.curSpeed = 0;
      p.yaw += wrap(Math.atan2(p.cx - p.pos.x, p.cz - p.pos.z) - p.yaw) * Math.min(1, dt * 3);
      return;
    }
    if (p.idle > 0) { p.idle -= dt; p.curSpeed = 0; return; }
    var tdx = p.tx - p.pos.x, tdz = p.tz - p.pos.z;
    if (tdx * tdx + tdz * tdz < 1.6 * 1.6) { p.idle = p.mode === 'jog' ? rand(0, 0.4) : rand(0.3, 3); pickWanderTarget(p); }
    else {
      if (moveHuman(p, dt, tdx, tdz, p.speed, 8)) pickWanderTarget(p);
      if (p.swimmer || (p.progressT += dt) < 2) return;
      // A row of stalls may allow side steps without any forward progress.
      if (dist2(p.pos.x, p.pos.z, p.progressX, p.progressZ) < 1) {
        escapeRecess(p);
      }
      p.progressX = p.pos.x; p.progressZ = p.pos.z; p.progressT = 0;
    }
  }

  // peds owned by story.js (p.role) only get cosmetic updates
  function updateRolePed(p, dt, near) {
    if (!p._roleInit) {
      p._roleInit = true; p.filmT = 0;
      if (p.seat) freeSeat(p);
      if (p.role === 'gang') recolor(p.mesh, p.look.topCol, 0x2a8a3a);
      else if (p.role === 'crew') recolor(p.mesh, p.look.topCol, pick([0xffbe0b, 0x00b4d8, 0xff006e, 0x06d6a0]));
      p.mode = p.mode === 'sit' ? 'chat' : p.mode;
      if (p.rig) p.rig.root.position.y = 0;
    }
    if (!p.alive) { updateDead(p, dt); return; }
    var lx = p._lx === undefined ? p.pos.x : p._lx, lz = p._lz === undefined ? p.pos.z : p._lz;
    var mv = Math.sqrt(dist2(lx, lz, p.pos.x, p.pos.z)) / Math.max(dt, 1e-3);
    p._lx = p.pos.x; p._lz = p.pos.z;
    p.curSpeed = mv > 0.3 ? Math.min(mv, 5) : 0;
    if (typeof p.cx === 'number' && typeof p.cz === 'number' && (p.cx || p.cz)) {
      p.yaw += wrap(Math.atan2(p.cx - p.pos.x, p.cz - p.pos.z) - p.yaw) * Math.min(1, dt * 6);
    }
    if (p.swimming) p.mesh.position.copy(p.pos);
    else placeHuman(p);
    p.mesh.rotation.y = p.yaw;
    if (near && !p.handsUpExternal) poseHuman(p, dt, p.curSpeed);
  }

  function updatePed(p, dt, near) {
    if (p.role) { updateRolePed(p, dt, near); return; }
    if (!p.alive) { updateDead(p, dt); return; }
    if (p.punchT > 0) p.punchT -= dt;
    p.scan -= dt;
    if (p.scan <= 0) {
      p.scan = near ? 0.15 : 0.5;
      if (p.state !== 'hostile' && p.mode !== 'vendor') vehicleScare(p);
      else if (p.mode === 'vendor') { var vs = S.vehicles; for (var i = 0; i < vs.length; i++) { var v = vs[i]; if (v && v.pos && !v.dead && Math.abs(v.speed || 0) > 6 && dist2(v.pos.x, v.pos.z, p.pos.x, p.pos.z) < 8 * 8) { scare(p, v.pos.x, v.pos.z, 4, true); break; } } }
      if (p.gang && p.state !== 'hostile') gangWatch(p);
      if (!p.gang && p.state !== 'hostile' && p.state !== 'fight' && p.mode !== 'vendor') aimWatch(p);
      if (S.player && S.player.rep < -60 && p.state === 'walk' && !p.gang && dist2(p.pos.x, p.pos.z, ppos().x, ppos().z) < 6 * 6 && Math.random() < 0.08) scare(p, ppos().x, ppos().z, rand(3, 5), false);
      if (p.state === 'walk' && p.filmT <= 0 && p.mode !== 'vendor') filmCheck(p, 0.25);
    }
    var st = p.state;
    if (p.crossing) {
      if (p.comp && ((p.comp.t -= dt) <= 0 || plr().alive === false)) endCompanion(p, false);
      crossStreet(p, dt);
    }
    else if (st === 'flee') updateFlee(p, dt);
    else if (st === 'fight') updateFight(p, dt);
    else if (st === 'hostile') updateHostile(p, dt);
    else if (st === 'cower') updateCower(p, dt);
    else updateCalm(p, dt);
    if (p.swimmer) { var sw = isWater(p.pos.x, p.pos.z); if (sw !== p.swimming) { p.swimming = sw; p.mode = sw ? 'swim' : 'normal'; } }
    if (near || p.swimming) p.pos.y = p.swimming ? waterY() - 0.2 : groundY(p.pos.x, p.pos.z);
    if (p.swimming) p.mesh.position.copy(p.pos);
    else placeHuman(p);
    p.mesh.rotation.y = p.yaw;
    if (near) poseHuman(p, dt, p.curSpeed);
  }

  function removePed(p) {
    if (p.comp) { p.comp = null; p.persist = false; }
    rmFromScene(p.mesh);
    var i = S.peds.indexOf(p); if (i >= 0) S.peds.splice(i, 1);
    if (p.seat) freeSeat(p);
    if (p.cart) { rmFromScene(p.cart); p.cart = null; }
    var vi = vendors.indexOf(p); if (vi >= 0) vendors.splice(vi, 1);
    if (p.partner && p.partner.partner === p) p.partner.partner = null;
    p.partner = null;
    if (p.alive && p._aiPed && !p.role && !p.gang && p.zone && pooled < 20 && p.mode !== 'vendor' && p.look.kind !== 'vendor') {
      (pedPool[p.zone] || (pedPool[p.zone] = [])).push(p); pooled++;
    } else disposeObj(p.mesh,true);
  }

  // groups / special spawns
  function spawnGroup(q, zone, gang) {
    var n = gang ? (Math.random() < 0.5 ? 3 : 4) : (Math.random() < 0.6 ? 2 : 3), base = Math.random() * 6.283;
    const spots = [];
    for (var i = 0; i < n; i++) {
      var a = base + i / n * 6.283;
      const x = q.x + Math.sin(a) * 0.9, z = q.z + Math.cos(a) * 0.9;
      if (walkable(x, z)) spots.push({x, z, a});
    }
    if (spots.length < 2) {
      if (walkable(q.x, q.z)) makePed(q.x, q.z, zone, gang ? { kind: 'gang' } : null);
      return;
    }
    for (const {x, z, a} of spots) {
      var p = makePed(x, z, zone, gang ? { kind: 'gang' } : null);
      p.mode = 'chat'; p.baseMode = 'normal'; p.cx = q.x; p.cz = q.z; p.idle = 1e9; p.yaw = a + Math.PI;
    }
  }
  function spawnCouple(q, zone) {
    var a = makePed(q.x, q.z, zone);
    const offset = walkable(q.x + 0.9, q.z) ? 0.9 : -0.9;
    if (!walkable(q.x + offset, q.z)) return;
    var b = makePed(q.x + offset, q.z, zone);
    if (a.mode === 'jog') { a.mode = a.baseMode = 'normal'; a.speed = rand(1.2, 1.6); }
    a.speed = Math.min(a.speed, 1.6); a.partner = b; b.partner = a; b.isFollower = true; b.mode = b.baseMode = 'couple';
    b.yaw = a.yaw;
  }
  function benches() {
    var w = Game.world, src = (w && (w.benches || w.props)) || null;
    if (!src) return [];
    if (benchCache && benchSrcLen === src.length) return benchCache;
    benchCache = []; benchSrcLen = src.length; benchOcc.length = 0;
    for (var i = 0; i < src.length; i++) {
      var b = src[i];
      if (!b || (b.k && b.k !== 'bench') || typeof b.x !== 'number') continue;
      var fy = typeof b.yaw === 'number' ? b.yaw : Math.atan2(-b.bx, -b.bz);
      benchCache.push({ x: b.x, z: b.z, yaw: fy, h: b.h || 0.47 });
    }
    return benchCache;
  }
  function spawnSitter(zone) {
    var pp = ppos(), bl, i, n = 0, pickI = -1;
    if (zone === 'beach') {
      var q = findSpawnPoint(PED_SPAWN_MIN, PED_SPAWN_MAX * 0.8);
      if (!q || q.zone !== 'beach') return false;
      var p0 = makePed(q.x, q.z, 'beach', { kind: Math.random() < 0.7 ? 'swim' : 'beachwear' });
      p0.mode = 'sit'; p0.seatY = 0; p0.sitT = rand(30, 90);
      return true;
    }
    bl = benches();
    for (i = 0; i < bl.length; i++) {
      if (benchOcc[i]) continue;
      var d2 = dist2(bl[i].x, bl[i].z, pp.x, pp.z);
      if (d2 < PED_SPAWN_MIN * PED_SPAWN_MIN || d2 > 85 * 85) continue;
      n++; if (Math.random() < 1 / n) pickI = i;
    }
    if (pickI < 0) return false;
    var b = bl[pickI], fx = Math.sin(b.yaw), fz = Math.cos(b.yaw);
    // The bench itself is a collider. Keep the feet on its clear side.
    const x = b.x + fx * 0.9, z = b.z + fz * 0.9;
    if (!walkable(x, z)) return false;
    var p = makePed(x, z, zoneType(x, z));
    p.yaw = b.yaw; p.mode = 'sit'; p.seatY = b.h; p.sitT = rand(20, 70); p.seat = { idx: pickI }; benchOcc[pickI] = p;
    p.radius = 0.35;
    return true;
  }
  var cartGeos = {};
  function cartGeo(type) {
    if (cartGeos[type]) return cartGeos[type];
    var g = new PropBuilder(false);
    if (type === 'fruit') {
      g.box(0, 0.45, 0, 1.6, 0.9, 0.8, 0x8a5a2b);
      for (var i = 0; i < 6; i++) g.box(-0.6 + i * 0.24, 0.95, 0, 0.22, 0.12, 0.7, [0xe63946, 0xffbe0b, 0x80b918, 0xfb5607, 0x9b2226, 0xf4d35e][i]);
      g.box(-0.75, 1.5, -0.35, 0.05, 1.1, 0.05, 0x5a3a1a); g.box(0.75, 1.5, -0.35, 0.05, 1.1, 0.05, 0x5a3a1a);
      g.box(0, 2.05, 0, 1.8, 0.05, 1.0, 0x2a9d8f, 0, { rx: -0.15 });
    } else {
      var ice = type === 'icecream';
      g.box(0, 0.6, 0, 1.4, 0.75, 0.7, ice ? 0xffc8dd : 0xd8d8d8);
      g.box(0, 1.0, 0, 1.45, 0.06, 0.75, ice ? 0xffffff : 0x9a9a9a);
      g.box(0, 0.6, 0.355, 0.9, 0.3, 0.01, ice ? 0x8ecae6 : 0xe63946);
      g.cyl(-0.5, 0.2, 0.36, 0.2, 0.2, 0.08, 8, 0x111111, 0, { rx: 1.5708 }); g.cyl(0.5, 0.2, 0.36, 0.2, 0.2, 0.08, 8, 0x111111, 0, { rx: 1.5708 });
      g.cyl(-0.5, 0.2, -0.36, 0.2, 0.2, 0.08, 8, 0x111111, 0, { rx: 1.5708 }); g.cyl(0.5, 0.2, -0.36, 0.2, 0.2, 0.08, 8, 0x111111, 0, { rx: 1.5708 });
      g.box(0, 1.55, 0, 0.05, 1.1, 0.05, 0xcccccc);
      g.cyl(0, 2.15, 0, 0.05, 1.0, 0.3, 8, ice ? [0xffc8dd, 0xffffff] : [0xe63946, 0xffbe0b], 0);
      if (ice) { g.cyl(0.4, 1.2, 0, 0.09, 0.0, 0.28, 6, 0xd4a373, 0, { rx: Math.PI }); g.box(0.4, 1.38, 0, 0.16, 0.12, 0.16, 0xfff1e6); }
    }
    cartGeos[type] = g.build();
    return cartGeos[type];
  }
  function spawnVendor(q, zone) {
    var type = zone === 'beach' ? 'icecream' : (zone === 'marina' || zone === 'swamp' ? 'fruit' : 'hotdog');
    var p = makePed(q.x, q.z, zone, { kind: 'vendor' });
    p.mode = p.baseMode = 'vendor'; p.homeYaw = Math.random() * 6.283; p.yaw = p.homeYaw;
    var cart = new THREE.Mesh(cartGeo(type), vcMat(false));
    var fx = Math.sin(p.homeYaw), fz = Math.cos(p.homeYaw);
    cart.position.set(q.x + fx * 1.0, groundY(q.x, q.z), q.z + fz * 1.0); cart.rotation.y = p.homeYaw;
    cart.castShadow = shadowsOn();
    addToScene(cart); p.cart = cart; vendors.push(p);
  }
  var VENDOR_ZONES = { city: 1, beach: 1, marina: 1, suburb: 1, swamp: 1 };

  var pedSpawnT = 0, frame = 0, shadowT = 0;
  function managePeds(dt) {
    var pp = ppos(), i, alive = 0, target = pedTarget(), cull = null, cullD = 0, films = 0, gangs = 0;
    shadowT -= dt; var doShadow = shadowT <= 0; if (doShadow) shadowT = 0.5;
    var sh = shadowsOn();
    buildBudget = 1;
    for (i = S.peds.length - 1; i >= 0; i--) {
      var p = S.peds[i];
      if (!p || !p.pos || p.isAnimal || !p._aiPed) continue;
      var d2 = dist2(p.pos.x, p.pos.z, pp.x, pp.z), near = d2 < 60 * 60;
      if (p.alive && !near && !p.role && p.state !== 'hostile' && p.state !== 'fight') {
        p.acc += dt;
        if (((frame + p.id) & 3) === 0) { updatePed(p, p.acc, false); p.acc = 0; }
      } else { updatePed(p, dt + p.acc, near); p.acc = 0; }
      if (doShadow) { var cs = sh && d2 < 28 * 28; if (p.mesh.castShadow !== cs) p.mesh.castShadow = cs; }
      if (((frame + p.id) & 3) === 0) { var wl = wantedLod(d2); if (wl !== p.mesh.userData.lod) setLod(p, wl); var vis = d2 < 140 * 140; if (p.mesh.visible !== vis && !p.cartHide) p.mesh.visible = vis; }
      if (p.role) { if (!p.alive && p.deadT > 30) removePed(p); continue; }
      if ((d2 > PED_DESPAWN * PED_DESPAWN && !p.persist) || (!p.alive && p.deadT > 30)) {
        removePed(p);
        continue;
      }
      if (p.alive) {
        alive++;
        if (p.filmT > 0) films++;
        if (p.gang) gangs++;
        if (d2 > 45 * 45 && d2 > cullD && !p.persist) { cullD = d2; cull = p; }
      }
    }
    activeFilmers = films;
    if (alive > target + 3 && cull) removePed(cull);
    pedSpawnT -= dt;
    if (alive < target && pedSpawnT <= 0) {
      pedSpawnT = 0.12;
      var q = findSpawnPoint(PED_SPAWN_MIN, PED_SPAWN_MAX);
      if (q) {
        var zt = q.zone, r = Math.random();
        if ((zt === 'industrial' || zt === 'swamp') && r < 0.16 && gangs < (lowQ() ? 3 : 6) && alive < target - 3) spawnGroup(q, zt, true);
        else if (r < 0.22 && alive < target - 3) spawnGroup(q, zt, false);
        else if (r < 0.32 && alive < target - 2) spawnCouple(q, zt);
        else if (r < 0.42 && spawnSitter(zt)) { /* spawned */ }
        else if (r < 0.47 && VENDOR_ZONES[zt] && vendors.length < (lowQ() ? 1 : 2)) spawnVendor(q, zt);
        else makePed(q.x, q.z, zt);
      }
    }
  }

  // ---------- wildlife: alligators (in S.peds so they can be shot / run over) ----------
  var gatorGeoC = null;
  function gatorGeo() {
    if (gatorGeoC) return gatorGeoC;
    var g = new PropBuilder(true), OL = 0x3d4a26, DK = 0x2a331a, BL = 0x9a9a6a, TH = 0xeeeedd, s, k;
    g.box(0, 0.22, 0, 0.62, 0.26, 1.6, OL, 1, { tw: 0.5, td: 1.5 });
    g.box(0, 0.11, 0, 0.56, 0.05, 1.5, BL, 1);
    for (k = -3; k <= 3; k++) { g.box(-0.12, 0.36, k * 0.2, 0.07, 0.05, 0.12, DK, 1); g.box(0.12, 0.36, k * 0.2, 0.07, 0.05, 0.12, DK, 1); }
    g.box(0, 0.2, -1.1, 0.42, 0.2, 0.72, OL, 2, { tw: 0.32 }); g.box(0, 0.31, -1.1, 0.06, 0.07, 0.6, DK, 2);
    g.box(0, 0.18, -1.85, 0.26, 0.14, 0.8, OL, 3, { tw: 0.18 }); g.box(0, 0.26, -1.85, 0.05, 0.06, 0.7, DK, 3);
    g.box(0, 0.17, -2.32, 0.1, 0.08, 0.25, OL, 3);
    g.box(0, 0.27, 0.98, 0.42, 0.18, 0.36, OL, 4);
    g.box(0, 0.24, 1.38, 0.24, 0.1, 0.5, OL, 4, { tw: 0.22 });
    for (s = -1; s <= 1; s += 2) {
      g.box(s * 0.12, 0.37, 0.98, 0.08, 0.07, 0.09, 0x3a4a1a, 4);
      g.box(s * 0.12, 0.39, 1.026, 0.05, 0.03, 0.01, 0xd8c020, 4);
      g.box(s * 0.04, 0.3, 1.6, 0.03, 0.02, 0.03, DK, 4);
    }
    g.box(0, 0.19, 1.35, 0.25, 0.03, 0.5, TH, 4);
    g.box(0, 0.13, 1.25, 0.34, 0.08, 0.75, BL, 5, { tw: 0.36 });
    g.box(0, 0.18, 1.3, 0.22, 0.025, 0.5, TH, 5);
    var legs = [[0.38, 0.5, 6], [-0.38, 0.5, 7], [0.38, -0.45, 8], [-0.38, -0.45, 9]];
    for (k = 0; k < 4; k++) {
      var L = legs[k];
      g.box(L[0], 0.12, L[1], 0.16, 0.18, 0.16, OL, L[2]);
      g.box(L[0] * 1.12, 0.03, L[1] + 0.06, 0.2, 0.05, 0.2, DK, L[2]);
    }
    gatorGeoC = g.build();
    return gatorGeoC;
  }
  function makeGatorRig() {
    var root = bone(null, 0, 0, 0), body = bone(root, 0, 0.22, 0);
    var t1 = bone(body, 0, 0, -0.75), t2 = bone(t1, 0, 0, -0.7), head = bone(body, 0, 0.02, 0.8), jaw = bone(head, 0, -0.06, 0);
    var fl = bone(body, 0.3, -0.05, 0.5), fr = bone(body, -0.3, -0.05, 0.5), bl = bone(body, 0.3, -0.05, -0.45), br = bone(body, -0.3, -0.05, -0.45);
    return [root, body, t1, t2, head, jaw, fl, fr, bl, br];
  }
  var gators = [], gatorSpawnT = 2;
  function spawnGator(x, z, inWater) {
    var arr = makeGatorRig(), mesh = makeSkinned(gatorGeo(), arr);
    var sc = rand(0.85, 1.25); mesh.scale.set(sc, sc, sc);
    var g = {
      id: ++pedIdCounter, isAnimal: true, kind: 'gator', mesh: mesh, rig: arr, pos: new THREE.Vector3(x, 0, z), yaw: Math.random() * 6.283,
      hp: 140, radius: 0.9 * sc, alive: true, state: inWater ? 'lurk' : 'bask', isCop: false, isPed: false, amphib: true,
      homeX: x, homeZ: z, tx: x, tz: z, t: 0, ph: Math.random() * 6, bite: 0, jaw: 0, deadT: 0, fall: 0, vx: 0, vz: 0, curSpeed: 0, aggroT: 0
    };
    g.takeHit = function (dmg, source) {
      if (!g.alive) return;
      g.hp -= dmg;
      if (g.hp <= 0) { killEntity(g, source, false); return; }
      if (g.hp < 50) g.state = 'retreat'; else { g.state = 'crawl'; g.aggroT = 12; }
    };
    addToScene(mesh);
    S.peds.push(g); gators.push(g);
    return g;
  }
  function removeGator(g) {
    rmFromScene(g.mesh);
    var i = S.peds.indexOf(g); if (i >= 0) S.peds.splice(i, 1);
    i = gators.indexOf(g); if (i >= 0) gators.splice(i, 1);
    if (g.mesh.skeleton && g.mesh.skeleton.dispose) g.mesh.skeleton.dispose();
  }
  function trySpawnGator() {
    var pp = ppos();
    if (!Game.world || typeof Game.world.zoneAt !== 'function') return;
    for (var i = 0; i < 10; i++) {
      var a = Math.random() * 6.283, d = rand(25, 70), x = pp.x + Math.sin(a) * d, z = pp.z + Math.cos(a) * d;
      if (!inWorld(x, z) || zoneType(x, z) !== 'swamp') continue;
      var w = isWater(x, z);
      if (w) { spawnGator(x, z, true); return; }
      if (!blocked(x, z, 1.0) && (isWater(x + 4, z) || isWater(x - 4, z) || isWater(x, z + 4) || isWater(x, z - 4) || typeof Game.world.isWater !== 'function')) { spawnGator(x, z, false); return; }
    }
  }
  function updateGator(g, dt, d2) {
    var B = g.rig, pl = plr(), pp = ppos(), inW = isWater(g.pos.x, g.pos.z);
    if (!g.alive) {
      updateDead(g, dt);
      g.fall = Math.min(1, g.fall + dt);
      g.mesh.rotation.z = g.fall * Math.PI;
      g.mesh.position.set(g.pos.x, (inW ? waterY() : groundY(g.pos.x, g.pos.z)) + g.fall * 0.45, g.pos.z);
      return;
    }
    g.t += dt; if (g.bite > 0) g.bite -= dt;
    var dx = pp.x - g.pos.x, dz = pp.z - g.pos.z, d = Math.sqrt(dx * dx + dz * dz) || 0.01;
    var onFoot = !pl.vehicle && pl.alive !== false;
    var spd = 0, tx = g.tx, tz = g.tz;
    if (g.state === 'lurk' || g.state === 'bask') {
      if (onFoot && d < (g.state === 'bask' ? 9 : 14)) { g.state = 'crawl'; g.aggroT = 10; if (Math.random() < 0.5) feed('*嘶* 有鱷魚朝你爬過來了！'); }
      else if (g.state === 'lurk') {
        if (dist2(g.pos.x, g.pos.z, g.tx, g.tz) < 4) {
          var a = Math.random() * 6.283, nx = g.homeX + Math.sin(a) * rand(3, 12), nz = g.homeZ + Math.cos(a) * rand(3, 12);
          if (isWater(nx, nz) || typeof Game.world.isWater !== 'function') { g.tx = nx; g.tz = nz; }
        }
        tx = g.tx; tz = g.tz; spd = 0.7;
      } else { g.jaw = Math.max(0, Math.sin(g.t * 0.4)) > 0.95 ? 1 : g.jaw * 0.95; }
    } else if (g.state === 'crawl') {
      g.aggroT -= dt;
      if (!onFoot || d > 24 || g.aggroT <= 0) g.state = 'retreat';
      else {
        tx = pp.x; tz = pp.z; spd = inW ? 2.6 : 3.2;
        if (d < 3.5) spd = 6.5;
        if (d < 1.9 + g.radius * 0.5 && g.bite <= 0) {
          g.bite = 1.6; g.jaw = 1.2;
          if (Game.damagePlayer) Game.damagePlayer(Math.round(rand(12, 18)), 'gator');
          emit('shoot', { pos: g.pos, dir: null, weapon: 'fists', source: 'gator', fromAI: true });
          chaos('gator', g.pos.x, g.pos.z);
        }
        if (d < 1.6) spd = 0;
      }
    } else if (g.state === 'retreat') {
      tx = g.homeX; tz = g.homeZ; spd = inW ? 2.2 : 2.6;
      if (dist2(g.pos.x, g.pos.z, g.homeX, g.homeZ) < 4) { g.state = isWater(g.homeX, g.homeZ) ? 'lurk' : 'bask'; g.tx = g.homeX; g.tz = g.homeZ; }
    }
    if (spd > 0) {
      var mx = tx - g.pos.x, mz = tz - g.pos.z, ml = Math.sqrt(mx * mx + mz * mz);
      if (ml > 0.2) {
        g.yaw += wrap(Math.atan2(mx, mz) - g.yaw) * Math.min(1, dt * 3);
        g.pos.x += Math.sin(g.yaw) * spd * dt; g.pos.z += Math.cos(g.yaw) * spd * dt;
        collide(g.pos, g.radius * 0.7);
      } else spd = 0;
    }
    g.curSpeed = spd;
    if (g.jaw > 0 && g.bite < 1.3) g.jaw = Math.max(0, g.jaw - dt * 1.5);
    var y = inW ? waterY() - 0.2 : groundY(g.pos.x, g.pos.z);
    g.pos.y = y;
    g.mesh.position.set(g.pos.x, y, g.pos.z);
    g.mesh.rotation.y = g.yaw;
    if (d2 > 70 * 70) return;
    g.ph += dt * (spd > 0 ? 2 + spd * 1.6 : 0.6);
    var s = Math.sin(g.ph), amp = spd > 0 ? 0.55 : 0.05;
    if (inW && spd > 0) { B[6].rotation.z = B[7].rotation.z = 0; B[6].rotation.x = B[8].rotation.x = 0.9; B[7].rotation.x = B[9].rotation.x = 0.9; }
    else { B[6].rotation.x = s * amp; B[9].rotation.x = s * amp; B[7].rotation.x = -s * amp; B[8].rotation.x = -s * amp; }
    B[1].rotation.y = s * (spd > 0 ? 0.12 : 0.02);
    B[2].rotation.y = -Math.sin(g.ph - 0.6) * (inW ? 0.45 : 0.3);
    B[3].rotation.y = -Math.sin(g.ph - 1.4) * (inW ? 0.6 : 0.4);
    B[5].rotation.x = clamp(g.jaw, 0, 1) * 0.6;
    B[4].rotation.x = -clamp(g.jaw, 0, 1) * 0.2;
  }
  function manageGators(dt) {
    var pp = ppos(), i;
    for (i = gators.length - 1; i >= 0; i--) {
      var g = gators[i];
      if (S.peds.indexOf(g) < 0) { gators.splice(i, 1); continue; }
      var d2 = dist2(g.pos.x, g.pos.z, pp.x, pp.z);
      updateGator(g, dt, d2);
      if (d2 > 140 * 140 || (!g.alive && g.deadT > 30)) removeGator(g);
    }
    gatorSpawnT -= dt;
    if (gatorSpawnT <= 0) {
      gatorSpawnT = 4;
      var alive = 0; for (i = 0; i < gators.length; i++) if (gators[i].alive) alive++;
      if (alive < gatorTarget()) trySpawnGator();
    }
  }

  // ---------- wildlife: birds (instanced, 4 draw calls total) ----------
  var birds = [], birdIM = null, birdSpawnT = 1, _o3 = null, MAXG = 14, MAXF = 10;
  function birdGeos() {
    var gb = new PropBuilder(false), W = 0xf4f4f4;
    gb.box(0, 0.18, 0, 0.16, 0.14, 0.38, W); gb.box(0, 0.24, -0.02, 0.165, 0.04, 0.3, 0xa9b3bd);
    gb.box(0, 0.27, 0.2, 0.1, 0.1, 0.11, W); gb.box(0, 0.26, 0.29, 0.03, 0.03, 0.08, 0xf2c12e);
    gb.box(-0.045, 0.29, 0.23, 0.012, 0.02, 0.02, 0x111111); gb.box(0.045, 0.29, 0.23, 0.012, 0.02, 0.02, 0x111111);
    gb.box(0, 0.2, -0.24, 0.12, 0.03, 0.1, 0x9aa4ae);
    gb.box(-0.04, 0.06, 0, 0.02, 0.12, 0.02, 0xe8a33a); gb.box(0.04, 0.06, 0, 0.02, 0.12, 0.02, 0xe8a33a);
    var gw = new PropBuilder(false);
    gw.box(-0.27, 0.05, 0, 0.42, 0.015, 0.16, 0xc5ced6, 0, { rz: -0.22 }); gw.box(0.27, 0.05, 0, 0.42, 0.015, 0.16, 0xc5ced6, 0, { rz: 0.22 });
    gw.box(-0.52, 0.1, -0.02, 0.12, 0.016, 0.12, 0x222222, 0, { rz: -0.22 }); gw.box(0.52, 0.1, -0.02, 0.12, 0.016, 0.12, 0x222222, 0, { rz: 0.22 });
    var P = 0xf48fb1, fb = new PropBuilder(false);
    fb.box(0, 1.0, 0, 0.26, 0.24, 0.45, P); fb.box(0, 1.02, -0.26, 0.15, 0.08, 0.12, 0xe76b95);
    fb.box(-0.04, 0.5, 0, 0.025, 1.0, 0.025, 0xe57399); fb.box(0.04, 0.5, 0, 0.025, 1.0, 0.025, 0xe57399);
    fb.box(0, 1.25, 0.2, 0.05, 0.4, 0.05, P, 0, { rx: 0.3 }); fb.box(0, 1.5, 0.17, 0.05, 0.18, 0.05, P);
    fb.box(0, 1.6, 0.22, 0.08, 0.08, 0.12, P); fb.box(0, 1.57, 0.31, 0.035, 0.05, 0.09, 0x222222, 0, { rx: 0.6 });
    fb.box(0, 1.59, 0.285, 0.036, 0.04, 0.03, 0xf0e0d0);
    var fw = new PropBuilder(false);
    fw.box(-0.33, 0.05, 0, 0.46, 0.015, 0.22, 0xf06292, 0, { rz: -0.15 }); fw.box(0.33, 0.05, 0, 0.46, 0.015, 0.22, 0xf06292, 0, { rz: 0.15 });
    fw.box(-0.6, 0.09, -0.03, 0.14, 0.016, 0.18, 0x111111, 0, { rz: -0.15 }); fw.box(0.6, 0.09, -0.03, 0.14, 0.016, 0.18, 0x111111, 0, { rz: 0.15 });
    return [gb.build(), gw.build(), fb.build(), fw.build()];
  }
  function ensureBirdIM() {
    if (birdIM || !Game.scene) return !!birdIM;
    var gs = birdGeos();
    function im(g, m, n) { var x = new THREE.InstancedMesh(g, m, n); x.count = 0; x.frustumCulled = false; if (x.instanceMatrix.setUsage) x.instanceMatrix.setUsage(THREE.DynamicDrawUsage); addToScene(x); return x; }
    birdIM = { gb: im(gs[0], vcMat(false), MAXG), gw: im(gs[1], vcMat(true), MAXG), fb: im(gs[2], vcMat(false), MAXF), fw: im(gs[3], vcMat(true), MAXF) };
    _o3 = new THREE.Object3D(); _o3.rotation.order = 'YXZ';
    return true;
  }
  function spawnBirds(kind, x, z, n) {
    for (var i = 0; i < n; i++) {
      var bx = x + rand(-3, 3), bz = z + rand(-3, 3), w = isWater(bx, bz);
      if (kind === 'flamingo' && w && Math.random() < 0.5) continue;
      birds.push({ kind: kind, x: bx, y: w ? waterY() : groundY(bx, bz), z: bz, yaw: Math.random() * 6.283, state: 'ground', t: rand(0, 3),
        vx: 0, vy: 0, vz: 0, cx: bx, cz: bz, cr: rand(10, 20), ang: Math.random() * 6.283, ph: Math.random() * 6, peck: 0, alt: rand(10, 22), walkT: rand(1, 4), onWater: w });
    }
  }
  var birdScare = { x: 0, z: 0, t: -99 };
  function updateBirds(dt) {
    var pp = ppos(), pl = plr(), i, gN = 0, fN = 0;
    birdSpawnT -= dt;
    if (birdSpawnT <= 0) {
      birdSpawnT = 1.5;
      var cg = 0, cf = 0;
      for (i = 0; i < birds.length; i++) if (birds[i].kind === 'gull') cg++; else cf++;
      var a = Math.random() * 6.283, d = rand(25, 70), x = pp.x + Math.sin(a) * d, z = pp.z + Math.cos(a) * d, zt = zoneType(x, z);
      var gMax = lowQ() ? 6 : MAXG, fMax = lowQ() ? 4 : MAXF;
      if (inWorld(x, z) && !blocked(x, z, 0.5)) {
        if ((zt === 'beach' || zt === 'marina') && cg < gMax - 3 && Math.random() < 0.6) spawnBirds('gull', x, z, Math.floor(rand(2, 5)));
        else if ((zt === 'beach' || zt === 'swamp') && cf < fMax - 4 && Math.random() < 0.4 && !isWater(x, z)) spawnBirds('flamingo', x, z, Math.floor(rand(2, 6)));
      }
    }
    var running = pl.vehicle ? Math.abs(pl.vehicle.speed || 0) > 3 : !!(Game.input && Game.input.keys && (Game.input.keys.ShiftLeft || Game.input.keys.ShiftRight));
    var threatR = running ? 13 : 6;
    for (i = birds.length - 1; i >= 0; i--) {
      var b = birds[i], d2 = dist2(b.x, b.z, pp.x, pp.z);
      if (d2 > 140 * 140) { birds.splice(i, 1); continue; }
      b.t += dt;
      if (b.state === 'ground') {
        var shot = clock - birdScare.t < 1 && dist2(b.x, b.z, birdScare.x, birdScare.z) < 45 * 45;
        if (d2 < threatR * threatR || shot) {
          b.state = 'fly'; b.t = 0;
          var ax = b.x - pp.x, az = b.z - pp.z, al = Math.sqrt(ax * ax + az * az) || 1;
          var sp = b.kind === 'gull' ? 9 : 7;
          b.vx = ax / al * sp; b.vz = az / al * sp; b.vy = b.kind === 'gull' ? 4 : 3;
          b.yaw = Math.atan2(b.vx, b.vz);
        } else {
          b.walkT -= dt;
          if (b.walkT <= 0) { b.walkT = rand(1.5, 5); b.yaw += rand(-1.5, 1.5); b.peck = Math.random() < 0.4 ? 0.8 : 0; }
          if (b.peck > 0) b.peck -= dt;
          else if (b.walkT > 1) {
            var ws = b.kind === 'gull' ? 0.4 : 0.3, nx = b.x + Math.sin(b.yaw) * ws * dt, nz = b.z + Math.cos(b.yaw) * ws * dt;
            if (isWater(nx, nz) === b.onWater && !blocked(nx, nz, 0.3)) { b.x = nx; b.z = nz; } else b.yaw += 2;
          }
        }
      } else if (b.state === 'fly') {
        b.x += b.vx * dt; b.z += b.vz * dt;
        b.y += b.vy * dt; if (b.y > b.alt) b.vy = Math.max(0, b.vy - dt * 6);
        if (b.t > rand(5, 7)) {
          if (b.kind === 'gull') { b.state = 'circle'; b.cx = b.x - Math.sin(b.ang) * b.cr; b.cz = b.z - Math.cos(b.ang) * b.cr; b.t = 0; }
          else { b.state = 'land'; b.t = 0; }
        }
      } else if (b.state === 'circle') {
        b.ang += dt * 8 / b.cr;
        b.x = b.cx + Math.sin(b.ang) * b.cr; b.z = b.cz + Math.cos(b.ang) * b.cr;
        b.yaw = b.ang + Math.PI / 2; b.y += (b.alt - b.y) * Math.min(1, dt);
        if (b.t > rand(12, 20)) b.state = 'land';
      } else if (b.state === 'land') {
        if (b.kind === 'flamingo') { b.x += Math.sin(b.yaw) * 5 * dt; b.z += Math.cos(b.yaw) * 5 * dt; }
        else { b.ang += dt * 6 / b.cr; b.x = b.cx + Math.sin(b.ang) * b.cr; b.z = b.cz + Math.cos(b.ang) * b.cr; b.yaw = b.ang + Math.PI / 2; }
        b.onWater = isWater(b.x, b.z);
        var gyy = b.onWater ? waterY() : groundY(b.x, b.z);
        b.y -= dt * 3;
        if (b.y <= gyy) {
          if (b.kind === 'flamingo' && b.onWater) b.y = gyy + 0.5;
          else { b.y = gyy; b.state = 'ground'; b.t = 0; }
        }
      }
    }
    if (!ensureBirdIM()) return;
    var o = _o3;
    for (i = 0; i < birds.length; i++) {
      var q = birds[i], fl = q.state !== 'ground', isG = q.kind === 'gull';
      if (isG ? gN >= MAXG : fN >= MAXF) continue;
      var pitch = (!fl && q.peck > 0) ? 0.5 + Math.sin(q.t * 18) * 0.25 : (fl ? -0.1 : 0);
      o.position.set(q.x, q.y, q.z); o.rotation.set(pitch, q.yaw, q.state === 'circle' ? -0.35 : 0); o.scale.set(1, 1, 1);
      o.updateMatrix();
      if (isG) birdIM.gb.setMatrixAt(gN, o.matrix); else birdIM.fb.setMatrixAt(fN, o.matrix);
      if (fl) { q.ph += dt * (isG ? 14 : 9); o.scale.set(1, Math.sin(q.ph) * 2.2, 1); }
      else o.scale.set(0.3, 0.4, 0.8);
      o.position.y += isG ? 0.2 : 1.02;
      o.updateMatrix();
      if (isG) { birdIM.gw.setMatrixAt(gN, o.matrix); gN++; } else { birdIM.fw.setMatrixAt(fN, o.matrix); fN++; }
    }
    birdIM.gb.count = gN; birdIM.gw.count = gN; birdIM.fb.count = fN; birdIM.fw.count = fN;
    birdIM.gb.instanceMatrix.needsUpdate = true; birdIM.gw.instanceMatrix.needsUpdate = true;
    birdIM.fb.instanceMatrix.needsUpdate = true; birdIM.fw.instanceMatrix.needsUpdate = true;
  }

  // ---------- cops on foot ----------
  function lineClear(ax, az, bx, bz) {
    var w = Game.world;
    if (!w || !w.collide) return true;
    var dx = bx - ax, dz = bz - az, d = Math.sqrt(dx * dx + dz * dz), n = Math.min(14, Math.ceil(d / 2.5));
    for (var i = 1; i < n; i++) {
      var t = i / n;
      if (w.collide(ax + dx * t, az + dz * t, 0.15)) return false;
    }
    return true;
  }

  function makeCop(x, z, swat, minDistance = 0) {
    const spot = encounterCenter({x,z});
    if (!spot || (minDistance && dist2(spot.x, spot.z, ppos().x, ppos().z) < minDistance ** 2)) return null;
    x = spot.x; z = spot.z;
    var look = genLook('city', swat ? 'swat' : 'cop');
    var hm = makeHuman(look, 1);
    var bs = swat ? 1.06 : 1;
    hm.mesh.scale.set(bs * (look.height || 1), bs * (look.height || 1), bs * (look.height || 1));
    var cop = {
      id: ++pedIdCounter, look: look, mesh: hm.mesh, rig: hm.rig, pos: new THREE.Vector3(x, groundY(x, z), z), yaw: 0, hp: swat ? 150 : 70, radius: 0.4, swat: !!swat, baseS: bs,
      alive: true, state: 'chase', isCop: true, cool: rand(0.5, 1.5), aiming: false, crouch: false,
      ph: 0, vx: 0, vz: 0, deadT: 0, fall: 0, curSpeed: 0, strafe: Math.random() * 6, tx: x, tz: z, idle: 0, speed: 1.6,
      mode: 0, modeT: 0, cx: x, cz: z, sdir: 1, mode2: 0, sx: x, sz: z, sT: 0
    };
    cop.takeHit = function (dmg, source) {
      if (!cop.alive) return;
      cop.hp -= dmg; cop.hitT = 0.3;
      if (source === 'player' && copHitCool <= 0) { copHitCool = 3; crime(2); }
      if (cop.hp <= 0) killEntity(cop, source, true);
    };
    initSocial(cop);
    placeHuman(cop);
    hm.mesh.castShadow = shadowsOn();
    addToScene(hm.mesh);
    S.cops.push(cop);
    return cop;
  }

  function findCover(c, pp) {
    var cols = Game.world && Game.world.colliders;
    if (!cols) return false;
    var best = 1e9, found = false, i, b;
    for (i = 0; i < cols.length; i++) {
      b = cols[i];
      var hx = (b.maxX - b.minX) * 0.5, hz = (b.maxZ - b.minZ) * 0.5;
      if (hx > 14 || hz > 14) continue;
      if (typeof b.h === 'number' && b.h < 1.4) continue;
      var mx = (b.minX + b.maxX) * 0.5, mz = (b.minZ + b.maxZ) * 0.5;
      var d2 = dist2(mx, mz, c.pos.x, c.pos.z);
      if (d2 > 16 * 16 || d2 >= best) continue;
      var dx = mx - pp.x, dz = mz - pp.z, l = Math.sqrt(dx * dx + dz * dz) || 1;
      dx /= l; dz /= l;
      var ext = Math.abs(dx) * hx + Math.abs(dz) * hz + 1.0;
      var px = mx + dx * ext, pz = mz + dz * ext;
      if (dist2(px, pz, pp.x, pp.z) < 36) continue;
      best = d2; found = true; c.cx = px; c.cz = pz;
    }
    return found;
  }
  function searchPoint(o) {
    var s = S.search;
    if (!s) { o.sx = lastKX + rand(-6, 6); o.sz = lastKZ + rand(-6, 6); return; }
    for (var i = 0; i < 6; i++) {
      var a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * s.r, x = s.x + Math.sin(a) * r, z = s.z + Math.cos(a) * r;
      if (!isWater(x, z) && !blocked(x, z, 1)) { o.sx = x; o.sz = z; return; }
    }
    o.sx = s.x; o.sz = s.z;
  }

  function updateCop(c, dt, near) {
    if (!c.alive) { updateDead(c, dt); return; }
    var p = plr(), pp = ppos(), w = p.wanted || 0;
    if (w <= 0 || p.alive === false) {
      c.state = 'walk'; c.aiming = false; c.crouch = false;
      if (c.idle > 0) { c.idle -= dt; c.curSpeed = 0; }
      else {
        var dx0 = c.tx - c.pos.x, dz0 = c.tz - c.pos.z;
        if (dx0 * dx0 + dz0 * dz0 < 2.5 * 2.5) { pickWanderTarget(c); c.idle = rand(0.5, 3); }
        else if (moveHuman(c, dt, dx0, dz0, 1.6, 8)) pickWanderTarget(c);
      }
    } else if (!seen) {
      // search behaviour: sweep points in the search circle / last known position
      c.state = 'search'; c.aiming = false; c.crouch = false;
      c.sT -= dt;
      var sdx = c.sx - c.pos.x, sdz = c.sz - c.pos.z;
      if (c.sT <= 0 || sdx * sdx + sdz * sdz < 3 * 3) { searchPoint(c); c.sT = rand(5, 9); sdx = c.sx - c.pos.x; sdz = c.sz - c.pos.z; }
      if (moveHuman(c, dt, sdx, sdz, 3.0 + w * 0.2, 8)) c.sT = 0;
    } else {
      c.state = 'chase';
      var dx = pp.x - c.pos.x, dz = pp.z - c.pos.z, d = Math.sqrt(dx * dx + dz * dz) || 0.001;
      var arrest = (w <= 2 && !p.vehicle);
      var stop = p.vehicle ? 8 : 11;
      var spd = 3.6 + w * 0.45 + (c.swat ? 0.5 : 0);
      c.aiming = d < 26 && !(arrest && d < 4);
      if (arrest) {
        c.crouch = false;
        if (d > 1.6) moveHuman(c, dt, dx, dz, spd, 12); else c.curSpeed = 0;
      } else if (d > stop + 1) {
        c.mode = 0; c.modeT = 0; c.crouch = false;
        moveHuman(c, dt, dx, dz, spd, 12);
      } else {
        c.modeT -= dt;
        if (c.modeT <= 0) {
          if (c.mode !== 1 && Math.random() < 0.6 && findCover(c, pp)) { c.mode = 1; c.modeT = rand(2, 3.5); }
          else { c.mode = 2; c.modeT = rand(2, 4); c.sdir = Math.random() < 0.5 ? -1 : 1; }
        }
        if (c.mode === 1) {
          var cdx = c.cx - c.pos.x, cdz = c.cz - c.pos.z;
          if (cdx * cdx + cdz * cdz > 0.6) { moveHuman(c, dt, cdx, cdz, spd, 12); c.crouch = false; }
          else { c.curSpeed = 0; c.crouch = true; }
        } else {
          c.crouch = false;
          c.curSpeed = 0.6;
          c.pos.x += (dz / d) * c.sdir * 1.8 * dt;
          c.pos.z -= (dx / d) * c.sdir * 1.8 * dt;
          collide(c.pos, c.radius);
        }
      }
      if (d < 26) c.yaw += wrap(Math.atan2(dx, dz) - c.yaw) * Math.min(1, dt * 10);
      c.cool -= dt;
      if (c.cool <= 0 && d < 26) {
        c.cool = rand(0.8, 1.5) * (c.swat ? 0.75 : 1);
        if (lineClear(c.pos.x, c.pos.z, pp.x, pp.z)) {
          var chance = clamp(0.55 - d * 0.012 + w * 0.04 + (c.swat ? 0.1 : 0), 0.12, 0.75);
          if (p.vehicle && Math.abs(p.vehicle.speed || 0) > 12) chance *= 0.5;
          if (arrest) chance *= d < 4 ? 0 : 0.5;
          if (chance > 0) emit('shoot', { pos: c.pos, dir: null, weapon: c.swat ? 'smg' : 'pistol', source: 'cop', fromAI: true });
          if (Math.random() < chance && Game.damagePlayer)
            Game.damagePlayer(Math.round((rand(3, 6) + w * 1.2) * (c.swat ? 1.4 : 1)), 'cop');
        }
      }
    }
    if (near) c.pos.y = groundY(c.pos.x, c.pos.z);
    placeHuman(c);
    c.mesh.rotation.y = c.yaw;
    if (near) poseHuman(c, dt, c.curSpeed);
    if (((frame + c.id) & 7) === 0) { var cl = dist2(c.pos.x, c.pos.z, pp.x, pp.z) < 30 * 30 ? 0 : 1; if (cl !== c.mesh.userData.lod) setLod(c, cl); }
  }

  function removeCop(c) {
    rmFromScene(c.mesh);
    var i = S.cops.indexOf(c); if (i >= 0) S.cops.splice(i, 1);
    disposeObj(c.mesh,true);
  }

  // ---------- vehicle driving ----------
  var fwdSign = 1, steerSign = 1, calSteer = 0, calFwd = 0;
  function headingOf(v) { return fwdSign === 1 ? v.yaw : v.yaw + Math.PI; }
  function yawForHeading(h) { return fwdSign === 1 ? h : h - Math.PI; }
  function calibrate(v) {
    var a = v._ai;
    if (!a) return;
    var sp = v.speed || 0;
    if (a.lastYaw !== undefined && Math.abs(sp) > 3) {
      var sg = sp > 0 ? 1 : -1;
      calSteer += (a.sraw || 0) * wrap(v.yaw - a.lastYaw) * sg;
      var mx = v.pos.x - a.lastX, mz = v.pos.z - a.lastZ;
      calFwd += (mx * Math.sin(v.yaw) + mz * Math.cos(v.yaw)) * sg;
      if (Math.abs(calSteer) > 0.25) { if (calSteer < 0) steerSign = -steerSign; calSteer = 0; }
      if (Math.abs(calFwd) > 6) { if (calFwd < 0) fwdSign = -fwdSign; calFwd = 0; }
    }
    a.lastYaw = v.yaw; a.lastX = v.pos.x; a.lastZ = v.pos.z;
  }
  function steerTo(v, tx, tz) {
    var e = wrap(Math.atan2(tx - v.pos.x, tz - v.pos.z) - headingOf(v));
    var sraw = clamp(e * 1.8, -1, 1);
    v._ai = v._ai || {};
    v._ai.sraw = sraw;
    v.control.steer = sraw * steerSign;
    return e;
  }

  var sObs = 1e9, sSwerve = 0, sYield = false, sFoot = false;
  function awayFrom(L, mag) { return L > 0 ? -mag : mag; }
  function scanAhead(v) {
    var h = headingOf(v), fx = Math.sin(h), fz = Math.cos(h), sp = Math.max(0, v.speed);
    var look = 7 + sp * 0.9;
    sObs = 1e9; sSwerve = 0; sYield = false; sFoot = false;
    var px = v.pos.x, pz = v.pos.z, i, o, rx, rz, al, L, aL;
    var p = plr(), pp = ppos();
    if (!p.vehicle && p.alive !== false) {
      rx = pp.x - px; rz = pp.z - pz; al = rx * fx + rz * fz; L = rx * fz - rz * fx; aL = L < 0 ? -L : L;
      if (al > 1 && al < look + 8 && aL < 2.8) {
        sFoot = true; sSwerve = awayFrom(L, 2.3);
        if (aL < 1.8 && al < look && al < sObs) sObs = al;
      }
    }
    for (i = 0; i < S.peds.length; i++) {
      o = S.peds[i]; if (!o.alive || !o.pos) continue;
      rx = o.pos.x - px; rz = o.pos.z - pz;
      if (rx > 30 || rx < -30 || rz > 30 || rz < -30) continue;
      al = rx * fx + rz * fz; if (al < 1 || al > look) continue;
      L = rx * fz - rz * fx; aL = L < 0 ? -L : L;
      if (aL < 1.5 && al < sObs) { sObs = al; if (sSwerve === 0) sSwerve = awayFrom(L, 1.4); }
    }
    for (i = 0; i < S.cops.length; i++) {
      o = S.cops[i]; if (!o.alive) continue;
      rx = o.pos.x - px; rz = o.pos.z - pz;
      if (rx > 30 || rx < -30 || rz > 30 || rz < -30) continue;
      al = rx * fx + rz * fz; if (al < 1 || al > look) continue;
      L = rx * fz - rz * fx; aL = L < 0 ? -L : L;
      if (aL < 1.5 && al < sObs) sObs = al;
    }
    for (i = 0; i < S.vehicles.length; i++) {
      o = S.vehicles[i];
      if (o === v || !o.pos) continue;
      rx = o.pos.x - px; rz = o.pos.z - pz;
      if (rx > 40 || rx < -40 || rz > 40 || rz < -40) continue;
      al = rx * fx + rz * fz;
      if (al < 1) continue;
      L = rx * fz - rz * fx; aL = L < 0 ? -L : L;
      var rad = 2.0 + (o.radius || 1.2) * 0.5;
      if (o.driver === 'player') {
        if (al < 30 && aL < 3.4 && Math.abs(o.speed || 0) > 5) { sSwerve = awayFrom(L, 2.4); }
        if (al < look && aL < rad && al < sObs) sObs = al;
        continue;
      }
      var ohx = Math.sin(o.yaw), ohz = Math.cos(o.yaw);
      if (fwdSign === -1) { ohx = -ohx; ohz = -ohz; }
      if ((o.speed || 0) < 0) { ohx = -ohx; ohz = -ohz; }
      var dot = ohx * fx + ohz * fz;
      if (dot > 0.5) { if (al < look && aL < rad && al < sObs) sObs = al; }
      else if (dot < -0.5) { if (al < look && aL < 1.4 && al < sObs) sObs = al; }
      else {
        if (al < look && aL < 2.2 && al < sObs) sObs = al;
        else if (al < 15 && aL < 8 && Math.abs(o.speed || 0) > 1.5 && o.driver !== 'cop') sYield = true;
      }
    }
  }

  function removeVehicle(v) {
    if (v.driver === 'player') return;
    var V = Game.vehicle;
    if (V && typeof V.remove === 'function') { try { V.remove(v); } catch (e) {} }
    rmFromScene(v.mesh);
    var i = S.vehicles.indexOf(v); if (i >= 0) S.vehicles.splice(i, 1);
    v._aiRemoved = true;
  }

  // ---------- AI traffic ----------
  var traffic = [];
  var CAR_TYPES = ['sedan', 'sedan', 'sports', 'suv', 'truck', 'pickup', 'pickup'];
  function pickCarType() {
    var r = Math.random(), t;
    if (r < 0.1 && hasType('motorbike')) t = 'motorbike';
    else if (r < 0.2 && hasType('convertible')) t = 'convertible';
    else if (r < 0.3 && hasType('muscle')) t = 'muscle';
    else if (r < 0.38 && hasType('van')) t = 'van';
    else if (r < 0.43 && hasType('taxi')) t = 'taxi';
    else if (r < 0.46 && hasType('bus')) t = 'bus';
    else if (r < 0.48 && hasType('limo')) t = 'limo';
    else if (r < 0.495 && hasType('ambulance')) t = 'ambulance';
    else if (r < 0.51 && hasType('supercar')) t = 'supercar';
    else if (r < 0.52 && hasType('icecream')) t = 'icecream';
    else if (r < 0.525 && hasType('monster')) t = 'monster';
    else t = pick(CAR_TYPES);
    if (isBoatType(t) || t === 'police') t = 'sedan';
    return t;
  }
  function nearestWP(loop, x, z) {
    var bi = 0, bd = 1e12;
    for (var i = 0; i < loop.length; i++) {
      var d = dist2(loop[i].x, loop[i].z, x, z);
      if (d < bd) { bd = d; bi = i; }
    }
    return bi;
  }
  function makeTrafficEntry(v, loop, idx, cruise) {
    return { v: v, loop: loop, idx: idx, blockT: 0, pushT: 0, cruise: cruise, stuckT: 0, lane: rand(-0.7, 0.7), swerve: 0,
      yieldT: 0, noYield: 0, honkT: 0, honkCool: rand(0, 3) };
  }
  var trafficSpawnT = 0;
  function spawnTrafficCar() {
    if (!vehOK() || !worldOK()) return null;
    var roads = Game.world.roads;
    if (!roads || !roads.length) return null;
    var pp = ppos(), mn = TRAFFIC_SPAWN_MIN * TRAFFIC_SPAWN_MIN, mx = TRAFFIC_SPAWN_MAX * TRAFFIC_SPAWN_MAX;
    // reservoir-sample a waypoint from ALL loops within the spawn ring
    var bl = null, bi = 0, cnt = 0, i, j;
    for (i = 0; i < roads.length; i++) {
      var lp = roads[i];
      if (!lp || lp.length < 3) continue;
      for (j = 0; j < lp.length; j++) {
        var d2 = dist2(lp[j].x, lp[j].z, pp.x, pp.z);
        if (d2 < mn || d2 > mx) continue;
        cnt++;
        if (Math.random() < 1 / cnt) { bl = lp; bi = j; }
      }
    }
    if (!bl) return null;
    var wp = bl[bi];
    if (isWater(wp.x, wp.z) && groundY(wp.x, wp.z) <= 0) return null;
    for (i = 0; i < S.vehicles.length; i++) {
      var o = S.vehicles[i];
      if (o.pos && dist2(o.pos.x, o.pos.z, wp.x, wp.z) < 49) return null;
    }
    var nx = bl[(bi + 1) % bl.length];
    var yaw = yawForHeading(Math.atan2(nx.x - wp.x, nx.z - wp.z));
    var v = Game.vehicle.spawn(pickCarType(), wp.x, wp.z, yaw, { ai: true });
    if (!v) return null;
    v.driver = 'ai';
    v.speed = 0;
    v.control = v.control || { throttle: 0, steer: 0, brake: 0 };
    var t = makeTrafficEntry(v, bl, (bi + 1) % bl.length, (v.type === 'motorbike' ? rand(10, 15) : rand(8, 13)));
    traffic.push(t);
    return t;
  }

  function updateTrafficCar(t, dt) {
    var v = t.v, L = t.loop, n = L.length;
    calibrate(v);
    var wp = L[t.idx];
    var dd = dist2(wp.x, wp.z, v.pos.x, v.pos.z);
    if (dd > 35 * 35) { t.idx = (nearestWP(L, v.pos.x, v.pos.z) + 1) % n; wp = L[t.idx]; dd = dist2(wp.x, wp.z, v.pos.x, v.pos.z); }
    if (dd < 8 * 8) { t.idx = (t.idx + 1) % n; wp = L[t.idx]; dd = dist2(wp.x, wp.z, v.pos.x, v.pos.z); }
    var pv = L[(t.idx + n - 1) % n], nx = L[(t.idx + 1) % n];
    scanAhead(v);
    if (t.pushT > 0) { t.pushT -= dt; sObs = 1e9; sYield = false; }
    var sp = Math.max(0, v.speed), look = 7 + sp * 0.9;
    var sdx = wp.x - pv.x, sdz = wp.z - pv.z, sl = Math.sqrt(sdx * sdx + sdz * sdz) || 1;
    t.swerve += (sSwerve - t.swerve) * Math.min(1, dt * 2.5);
    var off = clamp(t.lane + t.swerve, -3.2, 3.2);
    var tx = wp.x + sdz / sl * off, tz = wp.z - sdx / sl * off;
    var d = Math.sqrt(dd);
    if (d < 16) { var b = (1 - d / 16) * 0.5; tx += (nx.x - wp.x) * b; tz += (nx.z - wp.z) * b; }
    var e = steerTo(v, tx, tz);
    var target = t.cruise, ae = Math.abs(e);
    if (ae > 0.35) target *= 0.55;
    if (ae > 0.9) target *= 0.6;
    if (d < 25) {
      var turn = Math.abs(wrap(Math.atan2(nx.x - wp.x, nx.z - wp.z) - Math.atan2(sdx, sdz)));
      target *= 1 - Math.min(0.5, turn * 0.6);
    }
    if (t.noYield > 0) t.noYield -= dt;
    var yielding = false;
    if (sYield && t.noYield <= 0) {
      t.yieldT += dt;
      if (t.yieldT > 3.5) { t.noYield = 5; t.yieldT = 0; } else yielding = true;
    } else t.yieldT = Math.max(0, t.yieldT - dt);
    var c = v.control, wantThr = 0, wantBrk = 0;
    if (sObs < 1e8) {
      t.blockT += dt;
      var stopD = 4 + sp * 0.6;
      wantBrk = sObs < stopD ? 1 : clamp((look - sObs) / look, 0.15, 0.8);
      if (t.blockT > 6) { t.blockT = 0; t.pushT = 3; }
    } else {
      t.blockT = Math.max(0, t.blockT - dt);
      if (yielding) { wantBrk = sp > 2 ? 0.6 : 1; }
      else if (v.speed < target) wantThr = 0.8;
      else wantBrk = v.speed > target + 3 ? 0.4 : 0;
    }
    c.throttle += (wantThr - (c.throttle || 0)) * Math.min(1, dt * 5);
    c.brake += (wantBrk - (c.brake || 0)) * Math.min(1, dt * 8);
    t.honkCool -= dt;
    if (sObs < 1e8 && Math.abs(v.speed) < 1.2) t.honkT += dt; else t.honkT = Math.max(0, t.honkT - dt);
    if (t.honkCool <= 0 && ((t.honkT > 1.8) || (sFoot && sObs < 12 && sp > 3))) {
      t.honkCool = rand(3, 6); t.honkT = 0;
      if (dist2(v.pos.x, v.pos.z, ppos().x, ppos().z) < 90 * 90) emit('honk', { pos: v.pos });
    }
    if (Math.abs(v.speed) < 0.4 && sObs > 1e8 && !yielding) t.stuckT += dt; else t.stuckT = 0;
    if (t.stuckT > 5) {
      c.throttle = -0.8; c.brake = 0; c.steer = -c.steer;
      if (t.stuckT > 7.5) { t.stuckT = 0; t.idx = (nearestWP(L, v.pos.x, v.pos.z) + 1) % n; }
    }
  }

  function activeVehicle(list, i, dt, pp, radius) {
    const entry = list[i], v = entry.v, police = list === copCars;
    const missing = v._aiRemoved || S.vehicles.indexOf(v) < 0;
    if (missing || (police ? entry.mode === 'done' : v.driver !== 'ai')) {
      list.splice(i, 1);
      return false;
    }
    const d2 = dist2(v.pos.x, v.pos.z, pp.x, pp.z);
    if (v.dead) {
      if (list === traffic) {
        v.control.throttle = 0;
        v.control.brake = 1;
      }
      v._wreckT = (v._wreckT || 0) + dt;
      if ((v._wreckT > 20 && d2 > 45 * 45) || (list === traffic && v._wreckT > 60)) removeVehicle(v);
      if (v._aiRemoved || (list !== boats && v._wreckT > 3)) list.splice(i, 1);
      return false;
    }
    if (v.driver !== 'player' && d2 <= radius * radius) return true;
    if (v.driver !== 'player') removeVehicle(v);
    list.splice(i, 1);
    return false;
  }

  function manageTraffic(dt) {
    if (!vehOK()) return;
    const pp = ppos(), target = trafficTarget();
    let count = 0;
    for (let i = traffic.length - 1; i >= 0; i--) {
      if (!activeVehicle(traffic, i, dt, pp, TRAFFIC_DESPAWN)) continue;
      updateTrafficCar(traffic[i], dt);
      count++;
    }
    trafficSpawnT -= dt;
    if (count < target && trafficSpawnT <= 0) { trafficSpawnT = 0.25; spawnTrafficCar(); }
  }

  // ---------- AI boats (water waypoint loops sampled from world.isWater) ----------
  var boatLoops = null, boatLoopKey = -1, boats = [], boatSpawnT = 2;
  function boatsEnabled() { return vehOK() && hasType('boat') && Game.world && typeof Game.world.isWater === 'function'; }
  function buildBoatLoops() {
    var half = worldHalf(), key = half;
    if (boatLoops && boatLoopKey === key) return boatLoops;
    boatLoops = []; boatLoopKey = key;
    var cells = [], step = 14, x, z, i, k;
    for (x = -half + 10; x < half - 10; x += step) for (z = -half + 10; z < half - 10; z += step) if (isWater(x, z)) cells.push(x, z);
    var nCells = cells.length / 2;
    for (var tries = 0; tries < 220 && boatLoops.length < 14 && nCells; tries++) {
      var ci = Math.floor(Math.random() * nCells), cx = cells[ci * 2], cz = cells[ci * 2 + 1];
      var far = true;
      for (k = 0; k < boatLoops.length; k++) if (dist2(cx, cz, boatLoops[k].cx, boatLoops[k].cz) < 55 * 55) { far = false; break; }
      if (!far) continue;
      var R = rand(16, 40), ry = rand(0.6, 1.0), rot0 = Math.random() * 6.283, pts = [], ok = true, N = 10;
      for (i = 0; i < N && ok; i++) {
        var a = i / N * 6.283, lx = Math.sin(a) * R, lz = Math.cos(a) * R * ry;
        var px = cx + lx * Math.cos(rot0) - lz * Math.sin(rot0), pz = cz + lx * Math.sin(rot0) + lz * Math.cos(rot0);
        if (!isWater(px, pz) || !isWater(px + 4, pz) || !isWater(px - 4, pz) || !isWater(px, pz + 4) || !isWater(px, pz - 4)) ok = false;
        pts.push({ x: px, z: pz });
      }
      if (!ok) continue;
      for (i = 0; i < N && ok; i++) { var A = pts[i], Bq = pts[(i + 1) % N]; if (!isWater((A.x + Bq.x) / 2, (A.z + Bq.z) / 2)) ok = false; }
      if (ok) boatLoops.push({ pts: pts, cx: cx, cz: cz });
    }
    return boatLoops;
  }
  function spawnBoat() {
    if (!boatsEnabled()) return null;
    var loops = buildBoatLoops(), pp = ppos(), bl = null, bi = 0, cnt = 0, i, j;
    for (i = 0; i < loops.length; i++) for (j = 0; j < loops[i].pts.length; j++) {
      var q = loops[i].pts[j], d2 = dist2(q.x, q.z, pp.x, pp.z);
      if (d2 < 40 * 40 || d2 > 180 * 180) continue;
      cnt++; if (Math.random() < 1 / cnt) { bl = loops[i]; bi = j; }
    }
    if (!bl) return null;
    var wp = bl.pts[bi], nx = bl.pts[(bi + 1) % bl.pts.length];
    for (i = 0; i < S.vehicles.length; i++) { var o = S.vehicles[i]; if (o.pos && dist2(o.pos.x, o.pos.z, wp.x, wp.z) < 100) return null; }
    var v = Game.vehicle.spawn('boat', wp.x, wp.z, yawForHeading(Math.atan2(nx.x - wp.x, nx.z - wp.z)), { ai: true });
    if (!v) return null;
    v.driver = 'ai'; v.control = v.control || { throttle: 0, steer: 0, brake: 0 };
    var b = { v: v, loop: bl.pts, idx: (bi + 1) % bl.pts.length, cruise: rand(7, 12), stuckT: 0 };
    boats.push(b);
    return b;
  }
  function manageBoats(dt) {
    if (!boatsEnabled()) return;
    var pp = ppos(), i, n = 0;
    for (i = boats.length - 1; i >= 0; i--) {
      var b = boats[i], v = b.v;
      if (!activeVehicle(boats, i, dt, pp, 230)) continue;
      calibrate(v);
      var L = b.loop, wp = L[b.idx];
      if (dist2(wp.x, wp.z, v.pos.x, v.pos.z) < 9 * 9) { b.idx = (b.idx + 1) % L.length; wp = L[b.idx]; }
      var e = steerTo(v, wp.x, wp.z);
      scanAhead(v);
      var c = v.control;
      if (sObs < 14) { c.throttle = 0; c.brake = 0.8; }
      else if (v.speed < b.cruise * (Math.abs(e) > 0.6 ? 0.6 : 1)) { c.throttle = 0.7; c.brake = 0; }
      else { c.throttle = 0; c.brake = 0.1; }
      if (Math.abs(v.speed) < 0.5 && sObs > 14) b.stuckT += dt; else b.stuckT = 0;
      if (b.stuckT > 6) { b.stuckT = 0; b.idx = (b.idx + 1) % L.length; }
      n++;
    }
    boatSpawnT -= dt;
    if (n < boatTarget() && boatSpawnT <= 0) { boatSpawnT = 2; spawnBoat(); }
  }

  // ---------- police cars & boats ----------
  var copCars = [];
  function copEnt(v) { return { v: v, mode: 'chase', rev: 0, stuckT: 0, cool: rand(1, 2), loop: null, idx: 0, sx: v.pos.x, sz: v.pos.z, sT: 0, boat: isBoatVeh(v) }; }

  function spawnCopCar() {
    if (!vehOK()) return null;
    var pp = ppos(), x, z, yaw = 0, found = false, i;
    var w = Game.world, s = S.search, cx = s ? s.x : (seen ? pp.x : lastKX), cz = s ? s.z : (seen ? pp.z : lastKZ);
    for (i = 0; i < 16 && w && w.randomRoadPoint; i++) {
      var r = w.randomRoadPoint();
      if (!r) continue;
      var d2 = dist2(r.x, r.z, pp.x, pp.z), dc = dist2(r.x, r.z, cx, cz);
      if (d2 > 110 * 110 && dc < 220 * 220 && !isWater(r.x, r.z) && (i > 10 || !lineClear(r.x, r.z, pp.x, pp.z))) { x = r.x; z = r.z; yaw = r.yaw || 0; found = true; break; }
    }
    if (!found && !seen) return null;
    if (!found) {
      for (i = 0; i < 8 && !found; i++) {
        var a = Math.random() * 6.283;
        x = pp.x + Math.sin(a) * 130; z = pp.z + Math.cos(a) * 130;
        if (!isWater(x, z) && !blocked(x, z, 2)) found = true;
      }
      yaw = yawForHeading(Math.atan2(pp.x - x, pp.z - z));
    }
    var v = Game.vehicle.spawn('police', x, z, yaw, { ai: true });
    if (!v) return null;
    v.driver = 'cop'; v.isCop = true;
    v.control = v.control || { throttle: 0, steer: 0, brake: 0 };
    // v7: this car only (clone of the shared spec): ~85% top speed and lighter, so rams hurt the player less
    if (v.spec) { v.spec = Object.assign({}, v.spec); v.spec.maxSpeed = Math.round(v.spec.maxSpeed * COP_SPEED_FRAC); v.spec.mass = (v.spec.mass || 1) * 0.7; }
    var ent = copEnt(v);
    copCars.push(ent);
    return ent;
  }
  function spawnPoliceBoat() {
    if (!boatsEnabled()) return null;
    var pp = ppos();
    for (var i = 0; i < 14; i++) {
      var a = Math.random() * 6.283, d = rand(60, 120), x = pp.x + Math.sin(a) * d, z = pp.z + Math.cos(a) * d;
      if (!isWater(x, z) || !isWater(x + 4, z) || !isWater(x, z + 4)) continue;
      var v = Game.vehicle.spawn('boat', x, z, yawForHeading(Math.atan2(pp.x - x, pp.z - z)), { ai: true, police: true, driver: 'cop' });
      if (!v) return null;
      v.driver = 'cop'; v.isCop = true; v.control = v.control || { throttle: 0, steer: 0, brake: 0 };
      var ent = copEnt(v); ent.boat = true;
      copCars.push(ent);
      return ent;
    }
    return null;
  }

  function updateCopCar(ent, dt) {
    var v = ent.v, p = plr(), pp = ppos(), w = p.wanted || 0, c = v.control;
    calibrate(v);
    if (w <= 0 || p.alive === false) {
      if (ent.boat && w <= 0 && dist2(v.pos.x, v.pos.z, pp.x, pp.z) > 35 * 35) { removeVehicle(v); ent.mode = 'done'; return; }
      v.driver = 'ai';
      if (ent.boat) {
        var lps = boatsEnabled() ? buildBoatLoops() : [], best = null, bd = 1e12;
        for (var k = 0; k < lps.length; k++) { var dd = dist2(lps[k].cx, lps[k].cz, v.pos.x, v.pos.z); if (dd < bd) { bd = dd; best = lps[k]; } }
        if (best) boats.push({ v: v, loop: best.pts, idx: nearestWP(best.pts, v.pos.x, v.pos.z), cruise: 9, stuckT: 0 });
        else { c.throttle = 0; c.brake = 1; }
      } else {
        var roads = worldOK() && Game.world.roads, loop = roads && roads.length ? pick(roads) : null;
        if (loop && loop.length > 2) traffic.push(makeTrafficEntry(v, loop, (nearestWP(loop, v.pos.x, v.pos.z) + 1) % loop.length, 10));
        else { c.throttle = 0; c.brake = 1; }
      }
      ent.mode = 'done';
      return;
    }
    var tx, tz, pv = p.vehicle, dx, dz, d;
    if (seen) {
      tx = pp.x; tz = pp.z;
      if (pv && pv.pos) {
        var sg = fwdSign === 1 ? 1 : -1;
        tx += Math.sin(pv.yaw) * (pv.speed || 0) * 0.5 * sg;
        tz += Math.cos(pv.yaw) * (pv.speed || 0) * 0.5 * sg;
      }
    } else {
      ent.sT -= dt;
      if (ent.sT <= 0 || dist2(ent.sx, ent.sz, v.pos.x, v.pos.z) < 10 * 10) { searchPoint(ent); ent.sT = rand(8, 14); }
      tx = ent.sx; tz = ent.sz;
    }
    dx = pp.x - v.pos.x; dz = pp.z - v.pos.z; d = Math.sqrt(dx * dx + dz * dz);
    if (ent.rev > 0) {
      ent.rev -= dt;
      c.throttle = -1; c.brake = 0; c.steer = -(c.steer || 0);
    } else {
      if (ent.coolOff > 0 && pv && !ent.boat) {   // v7: after contact trail behind the player instead of ramming again
        ent.coolOff -= dt;
        var hb = headingOf(pv);
        tx = pp.x - Math.sin(hb) * 16; tz = pp.z - Math.cos(hb) * 16;
      }
      var e = steerTo(v, tx, tz);
      var maxSp = seen ? 16 + w * 3 : 10 + w * 2;
      if (pv && pv.spec && pv.spec.maxSpeed) maxSp = Math.min(maxSp, pv.spec.maxSpeed * COP_SPEED_FRAC);
      if (ent.boat) maxSp = Math.min(maxSp + 4, 22);
      if (pv && !ent.boat && d < 12) maxSp = Math.min(maxSp, Math.max(7, Math.abs(pv.speed || 0) * 0.9));
      if (pv && !ent.boat && d < 4.5 && !(ent.coolOff > 0)) { ent.coolOff = 3; ent.rev = 0.8; }
      if (seen && !pv && d < 14) maxSp = 5;
      // v7: never drive into water (land cars stop at the edge / pier end); boats turn away from shore
      var fh = headingOf(v), look = 9 + Math.abs(v.speed || 0) * 0.7, ax = v.pos.x + Math.sin(fh) * look, az = v.pos.z + Math.cos(fh) * look, wetAhead = isWater(ax, az);
      if (!ent.boat && wetAhead) { c.throttle = 0; c.brake = 1; c.steer = 0; ent.stuckT = 0; ent.rev = 0; return; }
      if (ent.boat && !wetAhead === false) { /* open water ahead */ }
      if (ent.boat && !wetAhead) {
        var lx = v.pos.x + Math.sin(fh + 0.8) * look, lz = v.pos.z + Math.cos(fh + 0.8) * look, rx = v.pos.x + Math.sin(fh - 0.8) * look, rz = v.pos.z + Math.cos(fh - 0.8) * look;
        var lw = isWater(lx, lz), rw = isWater(rx, rz);
        c.steer = (lw ? 1 : rw ? -1 : 1) * steerSign; c.throttle = 0.3; c.brake = 0.2; ent.stuckT = 0;
        return;
      }
      if (seen && !pv && d < 7) { c.throttle = 0; c.brake = 1; }
      else if (v.speed < maxSp) { c.throttle = Math.abs(e) > 1.8 ? 0.4 : 1; c.brake = 0; }
      else { c.throttle = 0; c.brake = 0.3; }
      if (Math.abs(e) > 0.7 && v.speed > 14) { c.throttle = 0.2; c.brake = 0.3; }
      if (ent.boat && !isWater(pp.x, pp.z) && d < 28) { c.throttle = 0; c.brake = 0.6; }
      if (Math.abs(v.speed) < 1 && d > 9) ent.stuckT += dt; else ent.stuckT = 0;
      if (ent.stuckT > 1.5) { ent.rev = 1.4; ent.stuckT = 0; if (!seen) ent.sT = 0; }
    }
    ent.cool -= dt;
    if (ent.cool <= 0 && d < 24 && seen) {
      ent.cool = rand(1.2, 2.2);
      if (lineClear(v.pos.x, v.pos.z, pp.x, pp.z) && w >= 2) {
        emit('shoot', { pos: v.pos, dir: null, weapon: 'pistol', source: 'cop', fromAI: true });
        if (Math.random() < 0.35 && Game.damagePlayer) Game.damagePlayer(Math.round(rand(3, 5)), 'cop');
      }
    }
  }

  var copCarSpawnT = 0, copSpawnT = 0, polBoatT = 3;
  function manageCopCars(dt) {
    var p = plr(), pp = ppos(), w = p.wanted || 0, i, active = 0, boatsN = 0;
    for (i = copCars.length - 1; i >= 0; i--) {
      var ent = copCars[i], v = ent.v;
      if (!activeVehicle(copCars, i, dt, pp, 220)) continue;
      updateCopCar(ent, dt);
      if (ent.boat) boatsN++; else active++;
    }
    if (w > 0 && p.alive !== false && vehOK()) {
      copCarSpawnT -= dt;
      if (active < Math.min(COP_CARS[w], COP_CAR_MAX) && copCarSpawnT <= 0) { copCarSpawnT = COP_SPAWN_GAP; spawnCopCar(); }
      var inWater = (p.vehicle && isBoatVeh(p.vehicle)) || (!p.vehicle && isWater(pp.x, pp.z));
      if (inWater && w >= 2) {
        polBoatT -= dt;
        if (boatsN < (w >= 4 ? 2 : 1) && polBoatT <= 0) { polBoatT = 8; spawnPoliceBoat(); }
      }
    }
  }

  function manageCops(dt) {
    var p = plr(), pp = ppos(), w = p.wanted || 0, i, alive = 0;
    for (i = S.cops.length - 1; i >= 0; i--) {
      var c = S.cops[i];
      var d2 = dist2(c.pos.x, c.pos.z, pp.x, pp.z);
      if (c.takeHit && c.rig) updateCop(c, dt, d2 < 70 * 70);
      if (c.alive) alive++;
      var gone = !c.alive && c.deadT > 30;
      if (w <= 0 && c.alive && d2 > 35 * 35) gone = true;
      if (d2 > 160 * 160) gone = true;
      if (gone) removeCop(c);
    }
    if (w > 0 && p.alive !== false) {
      copSpawnT -= dt;
      if (alive < FOOT_COPS[w] && copSpawnT <= 0) {
        copSpawnT = 0.9;
        var q = null, s = S.search;
        if (!seen) { // unseen: units arrive around the search area / last known position, never on top of the player
          var scx = s ? s.x : lastKX, scz = s ? s.z : lastKZ, sr = s ? s.r : 30;
          for (var k = 0; k < 8; k++) {
            var a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * sr, x = scx + Math.sin(a) * r, z = scz + Math.cos(a) * r;
            if (dist2(x, z, pp.x, pp.z) > 50 * 50 && !isWater(x, z) && !blocked(x, z, 0.6)) { q = { x: x, z: z }; break; }
          }
          if (!q) { copSpawnT = 2; return; }
        }
        if (!q) q = pointNearPlayer(45, 75);
        var swat = w >= 4 && Math.random() < (w >= 5 ? 0.7 : 0.4);
        var nc = makeCop(q.x, q.z, swat, seen ? 35 : 50); if (nc) searchPoint(nc);
      }
    }
  }

  // ---------- roadblocks (5 stars) ----------
  var roadblocks = [], rbT = 3;
  function spawnRoadblock() {
    if (!vehOK() || !worldOK()) return false;
    var roads = Game.world.roads;
    if (!roads || !roads.length) return false;
    var p = plr(), pp = ppos(), pv = p.vehicle, fx, fz, i, j;
    if (pv && Math.abs(pv.speed || 0) > 3) {
      var hh = headingOf(pv), sg = pv.speed >= 0 ? 1 : -1;
      fx = Math.sin(hh) * sg; fz = Math.cos(hh) * sg;
    } else { fx = Math.sin(p.yaw || 0); fz = Math.cos(p.yaw || 0); }
    var bl = null, bi = 0, cnt = 0;
    for (i = 0; i < roads.length; i++) {
      var loop = roads[i];
      for (j = 0; j < loop.length; j++) {
        var wp = loop[j], d2 = dist2(wp.x, wp.z, pp.x, pp.z);
        if (d2 < 70 * 70 || d2 > 130 * 130) continue;
        var dist = Math.sqrt(d2);
        if (((wp.x - pp.x) * fx + (wp.z - pp.z) * fz) / dist < 0.6) continue;
        cnt++;
        if (Math.random() < 1 / cnt) { bl = loop; bi = j; }
      }
    }
    if (!bl) return false;
    var a = bl[bi], b = bl[(bi + 1) % bl.length];
    var sx = b.x - a.x, sz = b.z - a.z, sl = Math.sqrt(sx * sx + sz * sz) || 1;
    sx /= sl; sz /= sl;
    var qx = sz, qz = -sx;
    var yaw = Math.atan2(qx, qz);
    var rb = { cars: [], x: a.x, z: a.z };
    for (i = -1; i <= 1; i += 2) {
      var v = Game.vehicle.spawn('police', a.x + qx * 2.5 * i, a.z + qz * 2.5 * i, yaw, { ai: true });
      if (!v) continue;
      v.driver = 'cop'; v.isCop = true; v.speed = 0;
      v.control = v.control || { throttle: 0, steer: 0, brake: 1 };
      rb.cars.push(v);
    }
    if (!rb.cars.length) return false;
    var side = ((pp.x - a.x) * sx + (pp.z - a.z) * sz) > 0 ? -1 : 1;
    for (i = -1; i <= 1; i += 2) makeCop(a.x + qx * 1.6 * i + sx * side * 3.2, a.z + qz * 1.6 * i + sz * side * 3.2, true);
    roadblocks.push(rb);
    feed('無線電：前方設置路障！');
    return true;
  }
  function releaseRoadblock(rb) {
    for (var i = 0; i < rb.cars.length; i++) {
      var v = rb.cars[i];
      if (v.dead || v._aiRemoved || S.vehicles.indexOf(v) < 0 || v.driver === 'player') continue;
      v.control.brake = 0;
      copCars.push(copEnt(v));
    }
  }
  function updateRoadblocks(dt) {
    var p = plr(), w = p.wanted || 0, pp = ppos(), i, j;
    for (i = roadblocks.length - 1; i >= 0; i--) {
      var rb = roadblocks[i], keep = w >= 5 && p.alive !== false && dist2(rb.x, rb.z, pp.x, pp.z) < 150 * 150;
      if (keep) {
        for (j = 0; j < rb.cars.length; j++) {
          var v = rb.cars[j];
          if (!v.dead && v.control && v.driver !== 'player') { v.control.throttle = 0; v.control.brake = 1; v.control.steer = 0; }
        }
      } else { releaseRoadblock(rb); roadblocks.splice(i, 1); }
    }
    if (w >= 5 && p.alive !== false) {
      rbT -= dt;
      if (roadblocks.length < 2 && rbT <= 0) { rbT = 18; spawnRoadblock(); }
    } else rbT = 3;
  }

  // ---------- police helicopter (4+ stars), merged meshes ----------
  var heliT = 5;
  var coneGeo = null, coneMat = null, heliGeos = null;
  function makeHeliGeos() {
    var g = new PropBuilder(false), N = 0x1d2a44, K = 0x222222;
    g.box(0, 0, 0, 2.2, 1.8, 4.6, N); g.box(0, 0.35, 2.1, 1.9, 1.0, 1.7, 0x7fd0ff);
    g.box(0, -0.2, 0, 2.22, 0.3, 4.0, 0xf0f0f0);
    g.box(0, 0.4, -4.4, 0.55, 0.55, 5.2, N); g.box(0, 1.0, -6.7, 0.15, 1.3, 0.9, N);
    g.box(-1.0, -1.3, 0, 0.12, 0.12, 4.2, K); g.box(1.0, -1.3, 0, 0.12, 0.12, 4.2, K);
    g.box(-1.0, -1.05, 1.3, 0.1, 0.5, 0.1, K); g.box(1.0, -1.05, 1.3, 0.1, 0.5, 0.1, K);
    g.box(-1.0, -1.05, -1.3, 0.1, 0.5, 0.1, K); g.box(1.0, -1.05, -1.3, 0.1, 0.5, 0.1, K);
    g.box(0.5, 0.95, 0.4, 0.3, 0.25, 0.4, 0xff2020); g.box(-0.5, 0.95, 0.4, 0.3, 0.25, 0.4, 0x2040ff);
    g.box(0, 1.2, 0, 0.25, 0.7, 0.25, 0x333333);
    var r = new PropBuilder(false); r.box(0, 0, 0, 10, 0.06, 0.45, 0x151515); r.box(0, 0, 0, 0.45, 0.06, 10, 0x151515);
    var t = new PropBuilder(false); t.box(0, 0, 0, 0.05, 2.0, 0.22, 0x151515);
    heliGeos = [g.build(), r.build(), t.build()];
  }
  function makeHeliMesh() {
    if (!heliGeos) makeHeliGeos();
    var grp = new THREE.Group();
    grp.rotation.order = 'YXZ';
    var body = new THREE.Mesh(heliGeos[0], vcMat(false)); grp.add(body);
    var rotor = new THREE.Mesh(heliGeos[1], vcMat(false)); rotor.position.y = 1.6; grp.add(rotor);
    var tail = new THREE.Mesh(heliGeos[2], vcMat(false)); tail.position.set(0.3, 1.0, -6.8); grp.add(tail);
    if (!coneGeo) {
      coneGeo = new THREE.ConeGeometry(1, 1, 18, 1, true);
      coneGeo.translate(0, -0.5, 0); coneGeo.rotateX(-Math.PI / 2);
      coneMat = new THREE.MeshBasicMaterial({ color: 0xfff5c0, transparent: true, opacity: 0.17, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    }
    var pivot = new THREE.Object3D(); pivot.position.set(0, -1.1, 1.0);
    var cone = new THREE.Mesh(coneGeo, coneMat); cone.frustumCulled = false;
    pivot.add(cone); grp.add(pivot);
    grp.userData.rotor = rotor; grp.userData.tail = tail; grp.userData.pivot = pivot; grp.userData.cone = cone;
    body.castShadow = shadowsOn();
    return grp;
  }
  function aliveHelis() {
    var n = 0;
    for (var i = 0; i < S.helis.length; i++) if (S.helis[i].alive && !S.helis[i].leave && !S.helis[i].isJet) n++;
    return n;
  }
  function spawnHeli() {
    var pp = ppos(), a = Math.random() * 6.283;
    var mesh = makeHeliMesh();
    var h = {
      mesh: mesh, pos: new THREE.Vector3(pp.x + Math.sin(a) * 170, 32, pp.z + Math.cos(a) * 170), yaw: a + Math.PI,
      hp: 300, maxHp: 300, radius: 3.2, alive: true, dead: false, isHeli: true, leave: false, leaveT: 0,
      vx: 0, vz: 0, ang: a, cool: 2, fallV: 0, deadT: 0, crashed: false,
      aimX: pp.x + 100, aimZ: pp.z + 100, burst: 0, burstT: 0, rotSpd: 35, sweep: Math.random() * 6
    };
    h.takeHit = function (dmg, source) {
      if (!h.alive) return;
      h.hp -= dmg;
      if (h.hp <= 0) {
        h.alive = false; h.dead = true;
        emit('explosion', { pos: h.pos });
        feed('警用直升機被擊落了！');
        heliT = 25;
        if (source === 'player') { if (Game.addMoney) Game.addMoney(250); crime(3); }
      }
    };
    mesh.position.copy(h.pos);
    addToScene(mesh);
    S.helis.push(h);
    emit('helicopterSpawned', { heli: h });
    feed('無線電：空中單位已抵達');
    chaos('heli', pp.x, pp.z);
    return h;
  }
  function removeHeli(h) {
    rmFromScene(h.mesh);
    if (h.vis && h.vis.dispose) { try { h.vis.dispose(); } catch (e) {} }
    var i = S.helis.indexOf(h); if (i >= 0) S.helis.splice(i, 1);
  }
  function updateHeli(h, dt) {
    if (h.isJet) { updateJet(h, dt); return; }
    var p = plr(), pp = ppos(), w = p.wanted || 0, u = h.mesh.userData;
    u.rotor.rotation.y += dt * h.rotSpd;
    u.tail.rotation.x += dt * h.rotSpd * 1.3;
    if (!h.alive) {
      h.rotSpd = Math.max(5, h.rotSpd - dt * 10);
      h.fallV += 22 * dt;
      h.pos.y -= h.fallV * dt;
      h.pos.x += h.vx * dt; h.pos.z += h.vz * dt;
      h.yaw += dt * 5;
      h.mesh.rotation.z = Math.min(0.6, h.mesh.rotation.z + dt * 0.5);
      u.cone.visible = false;
      if (h.pos.y <= 1.4) {
        h.pos.y = 1.4; h.vx = h.vz = 0;
        if (!h.crashed) { h.crashed = true; emit('explosion', { pos: h.pos }); }
        h.deadT += dt;
        if (h.deadT > 10) { removeHeli(h); return; }
      }
      h.mesh.position.copy(h.pos); h.mesh.rotation.y = h.yaw;
      return;
    }
    if (w < 4 || p.alive === false) h.leave = true;
    var tx, tz, ty = 28, atx = pp.x, atz = pp.z;
    if (h.leave) {
      h.leaveT += dt;
      var ox = h.pos.x - pp.x, oz = h.pos.z - pp.z, ol = Math.sqrt(ox * ox + oz * oz) || 1;
      tx = h.pos.x + ox / ol * 100; tz = h.pos.z + oz / ol * 100; ty = 45;
      u.cone.visible = false;
      if (h.leaveT > 14 || ol > 230) { removeHeli(h); return; }
    } else {
      var R, cx, cz, pv = p.vehicle;
      if (seen) {
        R = w >= 5 ? 24 : 32; cx = pp.x; cz = pp.z;
        if (pv) { var sgn = fwdSign === 1 ? 1 : -1; cx += Math.sin(pv.yaw) * (pv.speed || 0) * 1.2 * sgn; cz += Math.cos(pv.yaw) * (pv.speed || 0) * 1.2 * sgn; }
      } else {
        var s = S.search, sr = s ? s.r : 18;
        cx = s ? s.x : lastKX; cz = s ? s.z : lastKZ; R = Math.max(14, sr * 0.5);
        h.sweep += dt;
        atx = cx + Math.sin(h.sweep * 0.8) * sr * 0.75; atz = cz + Math.cos(h.sweep * 0.55) * sr * 0.75;
      }
      h.ang += dt * 0.35;
      tx = cx + Math.sin(h.ang) * R; tz = cz + Math.cos(h.ang) * R;
      u.cone.visible = true;
    }
    var dvx = clamp((tx - h.pos.x) * 0.8, -26, 26), dvz = clamp((tz - h.pos.z) * 0.8, -26, 26);
    var k = Math.min(1, dt * 1.6);
    h.vx += (dvx - h.vx) * k; h.vz += (dvz - h.vz) * k;
    h.pos.x += h.vx * dt; h.pos.z += h.vz * dt;
    h.pos.y += (ty - h.pos.y) * Math.min(1, dt * 0.8);
    var face = h.leave ? Math.atan2(h.vx, h.vz) : Math.atan2(atx - h.pos.x, atz - h.pos.z);
    h.yaw += wrap(face - h.yaw) * Math.min(1, dt * 1.5);
    var sp = Math.sqrt(h.vx * h.vx + h.vz * h.vz);
    h.mesh.position.copy(h.pos);
    h.mesh.rotation.y = h.yaw;
    h.mesh.rotation.x = Math.min(0.22, sp * 0.01);
    h.mesh.rotation.z = Math.sin(h.ang * 3) * 0.04;
    if (h.leave) return;
    var ak = Math.min(1, dt * 2.5);
    h.aimX += (atx - h.aimX) * ak; h.aimZ += (atz - h.aimZ) * ak;
    u.pivot.lookAt(h.aimX, 0.2, h.aimZ);
    var ldx = h.aimX - h.pos.x, ldy = -(h.pos.y - 1.1), ldz = h.aimZ - h.pos.z;
    u.cone.scale.set(4, 4, Math.sqrt(ldx * ldx + ldy * ldy + ldz * ldz));
    var hd2 = dist2(h.pos.x, h.pos.z, pp.x, pp.z);
    if (h.burst > 0) {
      if (!seen || hd2 >= 75 * 75 || heliOccluded(h, pp)) { h.burst = 0; return; }
      h.burstT -= dt;
      if (h.burstT <= 0) {
        h.burstT = 0.12; h.burst--;
        var ch = (p.vehicle && Math.abs(p.vehicle.speed || 0) > 12) ? 0.18 : 0.35;
        if (Math.random() < ch && Game.damagePlayer) Game.damagePlayer(Math.round(rand(2, 5) + w * 0.5), 'cop');
      }
    } else {
      h.cool -= dt;
      if (h.cool <= 0 && hd2 < 75 * 75 && seen && !heliOccluded(h, pp)) {
        h.cool = rand(1.6, 2.8); h.burst = 4; h.burstT = 0;
        emit('shoot', { pos: h.pos, dir: u.pivot.position, source: 'cop', fromAI: true, weapon: 'heli' });
      }
    }
  }
  // ---------- v8.6 police jet: occasional strafing runs at 5 stars (or 4 stars while the player flies); lives in S.helis (isJet) so shootHelis / explosions / minimap / clearCops already apply ----------
  var jetT = 30;
  function aliveJets() {
    var n = 0;
    for (var i = 0; i < S.helis.length; i++) if (S.helis[i].isJet && S.helis[i].alive && !S.helis[i].leave) n++;
    return n;
  }
  function spawnJet() {
    if (!(Game.vehicle && Game.vehicle.createVisual) || !Game.vehicle.specs || !Game.vehicle.specs.jet) return null;
    var vis; try { vis = Game.vehicle.createVisual('jet', 0x1d2a44); } catch (e) { return null; }
    var pp = ppos(), a = Math.random() * 6.283, mesh = vis.mesh;
    mesh.rotation.order = 'YXZ';
    var h = {
      mesh: mesh, vis: vis, isJet: true, pos: new THREE.Vector3(pp.x + Math.sin(a) * 380, 90, pp.z + Math.cos(a) * 380), yaw: a + Math.PI,
      hp: 420, maxHp: 420, radius: 4.2, alive: true, dead: false, leave: false, leaveT: 0, spd: 78, pitch: 0, roll: 0, vyJ: 0,
      aimX: pp.x, aimZ: pp.z, burst: 0, burstT: 0, cool: 1.5, pullT: 0, deadT: 0, crashed: false, fallV: 0, spin: Math.random() < 0.5 ? 1 : -1
    };
    h.takeHit = function (dmg, source) {
      if (!h.alive) return;
      h.hp -= dmg;
      if (h.hp <= 0) {
        h.alive = false; h.dead = true;
        emit('explosion', { pos: h.pos });
        feed('警用噴射機被擊落了！');
        jetT = 70;
        if (source === 'player') { if (Game.addMoney) Game.addMoney(600); crime(4); }
      }
    };
    mesh.position.copy(h.pos); mesh.rotation.y = h.yaw;
    addToScene(mesh);
    S.helis.push(h);
    emit('jetSpawned', { jet: h });
    feed('無線電：請求空中支援——噴射機接近中');
    chaos('heli', pp.x, pp.z);
    return h;
  }
  function updateJet(h, dt) {
    var p = plr(), pp = ppos(), w = p.wanted || 0, pv = p.vehicle, fx, fz;
    if (!h.alive) { // shot down: spirals into the ground, explodes on impact, wreck removed after a few seconds
      h.fallV += 22 * dt; h.pos.y -= h.fallV * dt;
      fx = Math.sin(h.yaw); fz = Math.cos(h.yaw);
      h.pos.x += fx * h.spd * 0.45 * dt; h.pos.z += fz * h.spd * 0.45 * dt;
      h.yaw += dt * 1.4 * h.spin; h.roll += dt * 3.2 * h.spin; h.pitch = Math.min(0.9, h.pitch + dt * 0.7);
      if (h.pos.y <= 1.6) {
        h.pos.y = 1.6; h.spd = 0;
        if (!h.crashed) { h.crashed = true; emit('explosion', { pos: h.pos }); }
        h.deadT += dt;
        if (h.deadT > 6) { removeHeli(h); return; }
      }
      h.mesh.position.copy(h.pos); h.mesh.rotation.set(h.pitch, h.yaw, -h.roll);
      return;
    }
    if (w < 4 || p.alive === false) h.leave = true;
    var dx = pp.x - h.pos.x, dz = pp.z - h.pos.z, dist = Math.sqrt(dx * dx + dz * dz) || 1, face = Math.atan2(dx, dz), ty = 90;
    if (pv && pv.vel) { dx += pv.vel.x * Math.min(1.2, dist / h.spd); dz += pv.vel.z * Math.min(1.2, dist / h.spd); face = Math.atan2(dx, dz); }
    if (h.leave) {
      h.leaveT += dt; face = Math.atan2(-dx, -dz); ty = 130;
      if (h.leaveT > 14 || dist > 650) { removeHeli(h); return; }
    } else if (h.pullT > 0) { h.pullT -= dt; face = h.yaw; ty = 95; }          // after a pass: straight and climbing so the next run starts from far away
    else { ty = clamp(18 + dist * 0.35, 20, 95); if (dist < 30) h.pullT = 4.5; }
    var err = wrap(face - h.yaw), tr = 1.15 * dt;
    h.yaw += clamp(err, -tr, tr);
    h.roll += (clamp(err * 1.4, -0.9, 0.9) - h.roll) * Math.min(1, dt * 3);
    var vyT = clamp((ty - h.pos.y) * 0.9, -40, 30);
    h.vyJ += (vyT - h.vyJ) * Math.min(1, dt * 2.5);
    h.pos.y = Math.max(16, h.pos.y + h.vyJ * dt);
    fx = Math.sin(h.yaw); fz = Math.cos(h.yaw);
    h.pos.x += fx * h.spd * dt; h.pos.z += fz * h.spd * dt;
    h.pitch += (-Math.atan2(h.vyJ, h.spd) - h.pitch) * Math.min(1, dt * 4);
    h.mesh.position.copy(h.pos); h.mesh.rotation.set(h.pitch, h.yaw, -h.roll);
    h.aimX = pp.x; h.aimZ = pp.z;
    if (h.leave) return;
    // mid-air collision with a player-flown aircraft
    if (pv && pv.spec && pv.spec.air && pv.pos) {
      var cdx = pv.pos.x - h.pos.x, cdy = pv.pos.y - h.pos.y, cdz = pv.pos.z - h.pos.z;
      if (cdx * cdx + cdy * cdy + cdz * cdz < 7 * 7) { h.takeHit(9999, 'player'); if (Game.vehicle && Game.vehicle.explode) Game.vehicle.explode(pv); return; }
    }
    // strafing burst: only on a clean approach, never on the pull-out
    if (h.burst > 0) {
      if (!seen || h.pullT > 0 || dist >= 170 || heliOccluded(h, pp)) { h.burst = 0; return; }
      h.burstT -= dt;
      if (h.burstT <= 0) {
        h.burstT = 0.07; h.burst--;
        var air = pv && pv.spec && pv.spec.air, ch = air ? 0.35 : ((pv && Math.abs(pv.speed || 0) > 12) ? 0.15 : 0.3);
        if (Math.random() < ch) {
          if (pv && Game.vehicle && Game.vehicle.damage) { Game.vehicle.damage(pv, 30, fx, fz, 'bullet'); if (Game.damagePlayer && Math.random() < 0.3) Game.damagePlayer(Math.round(rand(1, 3)), 'cop'); }
          else if (Game.damagePlayer) Game.damagePlayer(Math.round(rand(3, 6) + w * 0.5), 'cop');
        }
      }
    } else {
      h.cool -= dt;
      if (h.cool <= 0 && h.pullT <= 0 && dist < 170 && dist > 30 && Math.abs(err) < 0.1 && seen && !heliOccluded(h, pp)) {
        h.cool = rand(2.5, 4); h.burst = 10; h.burstT = 0;
        emit('shoot', { pos: h.pos, dir: { x: fx, y: -0.3, z: fz }, source: 'cop', fromAI: true, weapon: 'heli' });
      }
    }
  }
  function manageHelis(dt) {
    var p = plr(), w = p.wanted || 0, i;
    for (i = S.helis.length - 1; i >= 0; i--) updateHeli(S.helis[i], dt);
    if (w >= 4 && p.alive !== false) {
      heliT -= dt;
      if (heliT <= 0 && aliveHelis() < (w >= 5 ? 2 : 1)) { heliT = w >= 5 ? 12 : 20; spawnHeli(); }
    } else if (w < 4) heliT = Math.max(heliT, 5);
    var pv = p.vehicle, flying = !!(pv && pv.spec && (pv.spec.air || pv.spec.heli) && pv.pos && pv.pos.y - (pv.gY || 0) > 3);
    if (p.alive !== false && (w >= 5 || (w >= 4 && flying))) {
      jetT -= dt;
      if (jetT <= 0 && aliveJets() < 1 && S.helis.length < 4) { jetT = rand(60, 100); spawnJet(); }
    } else jetT = Math.max(jetT, flying ? 12 : 25);
  }
  var HELI_DMG = { pistol: 25, smg: 16, uzi: 11, shotgun: 45, rifle: 30, sniper: 90, glauncher: 60, rocket: 160, flamer: 4, fists: 0, fist: 0, bat: 0, machete: 0, crowbar: 0, grenade: 0, molotov: 0, smoke: 0, flash: 0, flashbang: 0, syringe: 0, medic: 0 };
  var SILENT_W = { fists: 1, fist: 1, bat: 1, machete: 1, crowbar: 1, smoke: 1, flash: 1, flashbang: 1, syringe: 1, medic: 1, medkit: 1 };
  var LOUD_W = { sniper: 1.5, rocket: 1.6, glauncher: 1.4, rifle: 1.3, shotgun: 1.2 };
  function shootHelis(d) {
    if (!d || !d.pos || !d.dir || !S.helis.length) return;
    var o = d.pos, dir = d.dir, dmg = HELI_DMG[d.weapon];
    if (dmg === undefined) dmg = 20;
    if (dmg <= 0) return;
    for (var i = 0; i < S.helis.length; i++) {
      var h = S.helis[i];
      if (!h.alive) continue;
      var rx = h.pos.x - o.x, ry = h.pos.y - o.y, rz = h.pos.z - o.z;
      var t = rx * dir.x + ry * dir.y + rz * dir.z;
      if (t < 0 || t > 160) continue;
      var p2 = rx * rx + ry * ry + rz * rz - t * t;
      if (p2 < h.radius * h.radius) { h.takeHit(dmg, 'player'); break; }
    }
  }

  // ---------- events ----------
  function onShoot(d) {
    if (IN.id) { intShoot(d); return; }
    if (d && (d.source === 'cop' || d.fromAI)) return;
    if (d && d.weapon && SILENT_W[d.weapon]) return;
    shootHelis(d);
    var pp = ppos();
    var sp = (d && d.pos) || pp;
    var witness = false, i, o, lw = (d && LOUD_W[d.weapon]) || 1;
    var quiet = !!(d && d.silenced);   // v8.5 消音器：只有很近的人才會察覺
    if (quiet) lw *= 0.3;
    birdScare.x = sp.x; birdScare.z = sp.z; birdScare.t = clock;
    for (i = 0; i < S.peds.length; i++) {
      o = S.peds[i];
      if (!o.alive || o.isAnimal || o.role) continue;
      var d2 = dist2(o.pos.x, o.pos.z, sp.x, sp.z);
      if (o.gang && d2 < 30 * 30) { provokeGang(o, true); continue; }
      if (d2 < 35 * 35 * lw * lw) {
        scare(o, sp.x, sp.z, rand(5, 9), true);
        if (dist2(o.pos.x, o.pos.z, pp.x, pp.z) < (quiet ? 144 : 900)) witness = true;
      }
    }
    for (i = 0; i < S.cops.length; i++) {
      o = S.cops[i];
      if (o.alive && dist2(o.pos.x, o.pos.z, pp.x, pp.z) < (quiet ? 400 : 3600)) witness = true;
    }
    if (witness && crimeCool <= 0) { crimeCool = 2.5; crime(1); }
    chaos('shooting', sp.x, sp.z);
  }
  function onExplosion(d) {
    var pos = d && d.pos;
    if (!pos || IN.id) return;
    var i, o;
    birdScare.x = pos.x; birdScare.z = pos.z; birdScare.t = clock;
    for (i = 0; i < S.peds.length; i++) {
      o = S.peds[i];
      if (o.alive && !o.isAnimal && !o.role && dist2(o.pos.x, o.pos.z, pos.x, pos.z) < 45 * 45) scare(o, pos.x, pos.z, rand(6, 10), true);
    }
    for (i = 0; i < S.helis.length; i++) {
      o = S.helis[i];
      if (o.alive && dist2(o.pos.x, o.pos.z, pos.x, pos.z) < 26 * 26) o.takeHit(90, 'explosion');
    }
    chaos('explosion', pos.x, pos.z);
  }
  function onHonk(d) {
    var pos = d && d.pos;
    if (!pos || IN.id) return;
    for (var i = 0; i < S.peds.length; i++) {
      var o = S.peds[i];
      if (o.alive && !o.isAnimal && !o.role && o.state === 'walk' && o.mode !== 'sit' && dist2(o.pos.x, o.pos.z, pos.x, pos.z) < 8 * 8 && Math.random() < 0.35)
        scare(o, pos.x, pos.z, 1.5, false);
    }
  }
  var lastCrashChaos = -99;
  function onCrash(d) {
    var v = d && d.vehicle;
    if (IN.id || !v || !v.pos || v.driver !== 'player' || (d.speed || 0) < 12) return;
    if (clock - lastCrashChaos < 6) return;
    lastCrashChaos = clock;
    chaos(isBoatVeh(v) ? 'boatcrash' : 'crash', v.pos.x, v.pos.z);
  }
  var boatLandT = 0;
  function checkBoatOnLand(dt) {
    boatLandT -= dt;
    if (boatLandT > 0) return;
    boatLandT = 0.5;
    var v = plr().vehicle;
    if (v && isBoatVeh(v) && v.pos && Math.abs(v.speed || 0) > 3 && Game.world && typeof Game.world.isWater === 'function' && !isWater(v.pos.x, v.pos.z)) {
      if (clock - lastCrashChaos > 20) { lastCrashChaos = clock; chaos('boatcrash', v.pos.x, v.pos.z); }
    }
  }
  function onSettings() {
    var on = shadowsOn(), i;
    for (i = 0; i < S.cops.length; i++) if (S.cops[i].mesh) S.cops[i].mesh.castShadow = on;
    for (i = 0; i < S.helis.length; i++) { var b = S.helis[i].mesh.children[0]; if (b) b.castShadow = on; }
    for (i = 0; i < vendors.length; i++) if (vendors[i].cart) vendors[i].cart.castShadow = on;
    shadowT = 0;
  }
  function clearCops() {
    var i;
    for (i = S.cops.length - 1; i >= 0; i--) removeCop(S.cops[i]);
    for (i = copCars.length - 1; i >= 0; i--) {
      var v = copCars[i].v;
      if (v && v.driver !== 'player') removeVehicle(v);
    }
    copCars.length = 0;
    for (i = roadblocks.length - 1; i >= 0; i--) {
      for (var j = 0; j < roadblocks[i].cars.length; j++) { var rv = roadblocks[i].cars[j]; if (rv.driver !== 'player') removeVehicle(rv); }
    }
    roadblocks.length = 0;
    for (i = 0; i < S.helis.length; i++) if (S.helis[i].alive) S.helis[i].leave = true;
    bustT = 0;
    resetWantedUi();
    hideT = lostT = 0;
  }
  function onRespawn() {
    heat = lostT = hideT = lastLevel = lastLevelAnnounced = 0;
    resetWantedUi();
    clearCops();
    for (var i = 0; i < S.peds.length; i++) {
      var o = S.peds[i];
      if (o.alive && o._aiPed && !o.role && o.mode !== 'chat') { o.state = 'walk'; o.panic = false; o.fleeT = 0; }
      if (o.alive && o.state === 'hostile') { o.state = 'walk'; o.hostileT = 0; }
    }
  }

  // ---------- module ----------
  var inited = false;
  // ===================== v8 NPC social layer: names, moods, interaction menu, companions, reactions =====================
  var SURN = ['陳', '林', '黃', '張', '李', '王', '吳', '劉', '蔡', '楊', '許', '鄭', '謝', '郭', '洪', '邱', '曾', '廖', '賴', '徐'];
  var GIVEN_F = ['雅婷', '怡君', '欣怡', '佩珊', '淑芬', '詩涵', '宜庭', '筱涵', '雅雯', '惠如', '心怡', '佳穎', '宛庭', '語彤', '靜怡', '家瑜', '思妤', '乃文', '美玲', '小薰'];
  var GIVEN_M = ['建宏', '志豪', '俊傑', '家豪', '冠宇', '承恩', '柏翰', '宗翰', '彥廷', '哲宇', '明哲', '大偉', '文彬', '國強', '信宏', '子軒', '浩然', '宗憲', '育霖', '仲豪'];
  var NICK_GANG = ['阿虎', '黑狗', '大目', '刀疤', '小蛇', '阿鬼', '鐵牛', '瘋狗', '老蔡', '阿狼'];
  var JOBS = { casual: '路人', tourist: '遊客', jogger: '慢跑者', business: '上班族', swim: '泳客', beachwear: '遊客', sailor: '水手', yacht: '遊艇客', hunter: '獵人', overalls: '農夫', worker: '工人', elder: '長者', gang: '幫派分子', vendor: '小販', cop: '警察', swat: '特警' };
  var PERS = [['親切', 22], ['害羞', 14], ['暴躁', 12], ['愛聊天', 16], ['冷漠', 14], ['開朗', 14], ['愛搞笑', 8]];
  var PERS_MOOD = { '親切': 68, '害羞': 52, '暴躁': 28, '愛聊天': 62, '冷漠': 42, '開朗': 74, '愛搞笑': 66 };
  var CHAT_ANY = [
    '今天天氣真好，適合出來走走。', '最近物價漲得好兇，連滷肉飯都變貴了。', '聽說市區昨晚有人在飆車，吵到睡不著。', '這附近有間早餐店的蛋餅很好吃，你可以去試試。',
    '我剛下班，整個人累癱了。', '你是外地來的嗎？歡迎來到霓虹灣！', '我家的狗昨天跑出去，找了一整晚才找到。', '聽說海灘晚上有人辦派對，你要去嗎？',
    '最近好像常常聽到槍聲，你出門要小心喔。', '現在的年輕人都在滑手機，我們那時候都在打彈珠。', '我在想週末要不要去海邊走走。', '你有沒有覺得這城市晚上特別漂亮？',
    '昨天我在便利商店買到限量的零食，超開心。', '這條街的夜景是整個城最美的。', '唉，月底又要繳房租了。', '聽說警察最近在抓一個很囂張的傢伙，該不會是你吧？哈哈開玩笑的。',
    '我跟你說，這附近的咖啡真的不錯。', '塞車塞到快瘋掉，還是走路比較快。'
  ];
  var CHAT_BY = {
    '親切': ['需要幫忙的話儘管開口，我在這邊住很久了。', '你看起來人很好欸，交個朋友吧！', '天氣冷了要多穿一點喔。'],
    '害羞': ['呃……你、你好，我不太會跟陌生人說話……', '我只是出來散散步而已……', '抱歉，我有點內向，你不要介意。'],
    '暴躁': ['幹嘛？我很忙欸。', '這個城市真的是越來越亂了，煩死了！', '別擋路，我趕時間。'],
    '愛聊天': ['你知道嗎？我跟你說喔，上次我在這邊遇到一件超扯的事，講都講不完！', '欸欸你聽過那個傳聞嗎？據說港口那邊半夜會有奇怪的聲音。', '我跟你聊一下好不好，我一個人好無聊。'],
    '冷漠': ['嗯。', '喔，是喔。', '沒什麼好說的。'],
    '開朗': ['哈哈，你好啊！今天心情超好的！', '人生就是要開開心心的嘛！', '哇，你這身打扮不錯欸！'],
    '愛搞笑': ['你知道為什麼海鷗不會飛進酒吧嗎？因為牠怕被「灌」！哈哈哈！', '我昨天減肥成功，減掉了一整天的時間。', '我不是胖，只是比較「立體」而已。']
  };
  var CHAT_ZONE = {
    beach: ['海風吹起來真舒服，我每天都來這邊曬太陽。', '小心別被曬傷了，防曬乳要記得擦。'],
    city: ['市中心的人潮每天都這麼多，我都習慣了。', '下班時間千萬別開車進市區，會塞到天荒地老。'],
    marina: ['遊艇碼頭的人都很有錢，我只是來看船的。', '今天海面很平靜，很適合出海。'],
    swamp: ['這邊的鱷魚可不是開玩笑的，別靠水太近。', '濕地晚上蚊子超多，我都帶著防蚊液。'],
    industrial: ['港口這邊貨櫃堆得跟山一樣高。', '這一帶晚上不太安全，最好別久留。'],
    suburb: ['社區的鄰居都很好相處，就是狗有點吵。', '週末大家都會在後院烤肉。']
  };
  var GREET_LINES = { '親切': ['嗨！今天過得好嗎？', '你好你好！'], '害羞': ['啊……你好……', '嗨……'], '暴躁': ['哼，有事嗎？', '幹嘛？'], '愛聊天': ['嗨嗨！你也在這邊啊！', '哎呀你好！好久不見——才怪，我們第一次見面！'], '冷漠': ['……嗯。', '哦。'], '開朗': ['嗨！好天氣呢！', '哈囉～！'], '愛搞笑': ['嗨！我是今天的限定路人！', '喔喔，是名人嗎？我要簽名！'] };
  var PRAISE_LINES = ['哇，謝謝你！你人真好！', '真的嗎？我會害羞耶……', '哈哈，你眼光不錯嘛！', '被你這樣說，我整天心情都變好了。', '嘿嘿，謝啦！'];
  var DRINK_LINES = ['哇，謝謝請客！這杯我記住了！', '你人真好，下次換我請你。', '乾杯！這天氣就是要喝點冰的。'];
  var REFUSE_LINES = ['不要，別煩我。', '我沒興趣。', '你誰啊？走開啦。', '現在不方便，抱歉。'];
  var DIRS = ['東', '東南', '南', '西南', '西', '西北', '北', '東北'];

  function repChange(d, reason) {
    var pl = plr(); if (typeof pl.rep !== 'number') pl.rep = 0;
    var old = pl.rep; pl.rep = clamp(Math.round((pl.rep + d) * 10) / 10, -100, 100);
    if (pl.rep !== old) emit('repChanged', { rep: pl.rep, delta: pl.rep - old, reason: reason || '' });
  }
  function initSocial(p) {
    var L = p.look || {}, kind = L.kind || 'casual', fem = L.sex === 'f';
    if (kind === 'gang') p.name = pick(NICK_GANG);
    else p.name = pick(SURN) + pick(fem ? GIVEN_F : GIVEN_M);
    if (kind === 'cop') p.name = '警員' + pick(SURN); else if (kind === 'swat') p.name = '特警' + pick(SURN);
    p.job = JOBS[kind] || '路人';
    p.pers = kind === 'gang' ? pick(['暴躁', '冷漠', '愛搞笑']) : (kind === 'tourist' ? pick(['開朗', '愛聊天', '親切']) : (kind === 'vendor' ? pick(['親切', '愛聊天', '開朗']) : wpick(PERS)));
    if (L.elder && Math.random() < 0.5) p.pers = pick(['親切', '愛聊天', '暴躁']);
    p.mood = clamp(PERS_MOOD[p.pers] + rand(-16, 16), 5, 95);
    p.like = 0; p.chatT = 0; p.intCool = 0; p.comp = null; p.reactT = 0; p.react = null; p.cowerT = 0; p.hitT = 0; p.pickd = 0; p.fid = null;
  }
  function moodText(p) { return p.mood >= 75 ? '心情很好' : (p.mood >= 55 ? '心情不錯' : (p.mood >= 35 ? '普通' : (p.mood >= 18 ? '不太爽' : '很火大'))); }
  function lineFrom(p, text) { return p.name + '：「' + text + '」'; }
  function facePlayer(p) { var pp = ppos(); p.yaw = Math.atan2(pp.x - p.pos.x, pp.z - p.pos.z); }
  function playerArmed() { var P = Game.player; var w = P && P.weapon; return !!(w && w.id && w.id !== 'fists' && w.id !== 'fist'); }
  function playerMoney() { return plr().money || 0; }
  function spend(n) { if (playerMoney() < n) return false; if (Game.addMoney) Game.addMoney(-n); else plr().money -= n; return true; }
  function gain(n) { if (Game.addMoney) Game.addMoney(n); else plr().money = (plr().money || 0) + n; }
  function findPedById(id) {
    var i, o;
    for (i = 0; i < S.peds.length; i++) { o = S.peds[i]; if (o && o.id === id && !o.isAnimal) return o; }
    for (i = 0; i < S.cops.length; i++) { o = S.cops[i]; if (o && o.id === id) return o; }
    return null;
  }
  function shopTypeFor(p) { return p.role === 'clerk' ? (p.shop || 'convenience') : 'convenience'; }

  function actionsFor(p) {
    var A = [];
    if (p.inInterior && p.role === 'clerk') {
      var AC = [{ id: 'greet', label: '打招呼' }, { id: 'chat', label: '聊天' }, { id: 'shop', label: '購物' }, { id: 'tip', label: '給小費', cost: 10 }];
      if (IN.kind === 'bank') AC.splice(2, 1);   // 銀行沒有商店面板
      if (!p.robbed) AC.push({ id: 'rob', label: '搶劫' });
      return AC;
    }
    if (p.isCop) return [{ id: 'greet', label: '打招呼' }, { id: 'chat', label: '聊天' }, { id: 'askway', label: '問路' }, { id: 'photo', label: '拍照合影' }, { id: 'taunt', label: '挑釁' }];
    if (p.mode === 'vendor' || p.role === 'clerk') {
      return [{ id: 'greet', label: '打招呼' }, { id: 'shop', label: '買東西' }, { id: 'chat', label: '聊天' }, { id: 'askway', label: '問路' }, { id: 'tip', label: '給小費', cost: 10 }, { id: 'rob', label: '搶劫' }];
    }
    if (p.gang) return [{ id: 'greet', label: '打招呼' }, { id: 'chat', label: '聊天' }, { id: 'drink', label: '請喝飲料', cost: 20 }, { id: 'taunt', label: '挑釁' }, { id: 'threaten', label: '恐嚇' }, { id: 'steal', label: '偷竊' }];
    A.push({ id: 'greet', label: '打招呼' }, { id: 'chat', label: '聊天' }, { id: 'praise', label: '稱讚' }, { id: 'highfive', label: '擊掌' }, { id: 'drink', label: '請喝飲料', cost: 20 }, { id: 'askway', label: '問路' }, { id: 'photo', label: '拍照合影' });
    A.push({ id: 'tip', label: '給小費', cost: 10 }, { id: 'beg', label: '乞討' });
    if (p.inInterior) { /* 室內顧客不能同行 */ } else if (p.comp) A.push({ id: 'dismiss', label: '結束同行' }); else A.push({ id: 'follow', label: '邀請同行' });
    A.push({ id: 'taunt', label: '挑釁' }, { id: 'steal', label: '偷竊' }, { id: 'threaten', label: '恐嚇' });
    return A;
  }
  function interactable(p, maxD) {
    if (!p || p.isAnimal || !p.alive || !p.pos) return false;
    if (p.role && p.role !== 'clerk') return false;
    if (p.inInterior && p.interiorId !== IN.id) return false;
    if (p.state === 'flee' || p.state === 'fight' || p.state === 'hostile' || p.state === 'dead' || p.state === 'cower') return false;
    if (p.swimming) return false;
    return true;
  }
  function nearestInteractable(maxDist) {
    var md = maxDist || 3.4, pp = ppos(), pl = plr(), best = null, bs = 1e9, i, o, d2;
    if (IN.id && md < 4.4) md = 4.4;
    if (pl.alive === false) return null;
    var fx = Math.sin(pl.yaw || 0), fz = Math.cos(pl.yaw || 0);
    var lists = [S.peds, (pl.wanted || 0) <= 0 ? S.cops : []];
    for (var li = 0; li < lists.length; li++) for (i = 0; i < lists[li].length; i++) {
      o = lists[li][i];
      if (!!o.inInterior !== !!IN.id) continue;
      if (!interactable(o)) continue;
      if (o.isCop && o.state !== 'walk') continue;
      d2 = dist2(o.pos.x, o.pos.z, pp.x, pp.z);
      if (d2 > md * md) continue;
      var d = Math.sqrt(d2) || 0.01, face = ((o.pos.x - pp.x) * fx + (o.pos.z - pp.z) * fz) / d;
      var sc = d - face * 0.9;
      if (sc < bs) { bs = sc; best = o; }
    }
    if (!best) return null;
    return {
      id: best.id, kind: best.isCop ? 'cop' : ((best.mode === 'vendor' || best.role === 'clerk') ? 'shopkeeper' : 'ped'),
      name: best.name || '路人', job: best.job || '路人', mood: Math.round(best.mood || 50), moodText: moodText(best), personality: best.pers || '', like: best.like || 0,
      companion: !!best.comp, actions: actionsFor(best), pos: best.pos, interior: best.interiorId || null
    };
  }

  function endCompanion(p, thanks) {
    if (!p.comp) return;
    p.comp = null; p.persist = false; p.comFight = false; p.mode = 'normal'; p.baseMode = 'normal'; p.state = 'walk'; pickWanderTarget(p);
    if (thanks && p.alive) { startReact(p, 'wave', 2); feed(p.name + '：「今天謝謝你，下次再見！」'); }
  }
  // Only an accepted invitation can start a crossing. Validate a short
  // curb-to-curb route once, including its approach, before leaving paving.
  function planCrossing(p, pp) {
    const x = p.pos.x, z = p.pos.z;
    for (const acrossX of [true, false]) {
      const u = acrossX ? x : z, v = acrossX ? z : x;
      const target = acrossX ? pp.x : pp.z;
      const road = acrossX && u > 275 ? 300 : Math.floor(u / 100) * 100 + 50;
      const dir = Math.sign(road - u), gap = Math.abs(road - u);
      if (gap < 10 + FOOT || gap > 16 || (target - road) * dir < 10 ||
          road < -350 || road > (acrossX ? 300 : 350)) continue;
      const junction = !acrossX && v > 275 ? 300 : Math.floor(v / 100) * 100 + 50;
      const stripe = junction + Math.sign(v - junction) * 13;
      const end = road + dir * 12;
      const lanes = Math.abs(stripe - v) <= 10 ? [stripe, v, v + 1, v - 1] : [v, v + 1, v - 1];
      for (const lane of lanes) {
        const ax = acrossX ? u : lane, az = acrossX ? lane : u;
        const bx = acrossX ? end : lane, bz = acrossX ? lane : end;
        if (!walkable(ax, az) || !walkable(bx, bz)) continue;
        let safe = true;
        for (let i = 1, n = Math.ceil(Math.abs(v - lane) / 0.3); i < n; i++) {
          if (!walkable(x + (ax - x) * i / n, z + (az - z) * i / n)) { safe = false; break; }
        }
        if (!safe) continue;
        for (let d = 0; d < gap + 12; d += 0.3) {
          if (!clearFoot(ax + (acrossX ? dir * d : 0), az + (acrossX ? 0 : dir * d))) { safe = false; break; }
        }
        if (safe) return {ax, az, bx, bz, approach: true};
      }
    }
    return null;
  }
  function crossingTraffic(c) {
    const dx = c.bx - c.ax, dz = c.bz - c.az, duration = Math.hypot(dx, dz) / 5.6;
    for (const v of S.vehicles) {
      if (!v || v.dead || !v.pos) continue;
      const x = v.pos.x - c.ax, z = v.pos.z - c.az;
      const speed = v.speed || 0;
      const moving = v.vel && (v.vel.x || v.vel.z);
      const vx = (moving ? v.vel.x : Math.sin(v.yaw || 0) * speed) - dx / duration;
      const vz = (moving ? v.vel.z : Math.cos(v.yaw || 0) * speed) - dz / duration;
      // Closest approach under constant relative velocity until the far curb.
      const t = clamp(-(x * vx + z * vz) / (vx * vx + vz * vz || 1), 0, duration);
      const margin = 3.5 + Math.min(4, Math.abs(speed) * 0.24);
      if ((x + vx * t) ** 2 + (z + vz * t) ** 2 < margin * margin) return true;
    }
    return false;
  }
  function crossStreet(p, dt) {
    const c = p.crossing;
    if (c.approach && !p.comp) { p.crossing = null; pickWanderTarget(p); return; }
    const tx = c.approach ? c.ax : c.bx, tz = c.approach ? c.az : c.bz;
    const dx = tx - p.pos.x, dz = tz - p.pos.z, d = Math.hypot(dx, dz);
    const step = Math.min(d, dt * 5.6);
    if (d > 0) {
      p.pos.x += dx * step / d; p.pos.z += dz * step / d;
      p.yaw += wrap(Math.atan2(dx, dz) - p.yaw) * Math.min(1, dt * 9);
    }
    p.curSpeed = step / Math.max(dt, 0.001);
    if (step < d) return;
    if (c.approach) {
      // A passing car may have arrived during the approach. Wait on the curb.
      if (c.wait > 0) { c.wait -= dt; return; }
      if (dist2(ppos().x, ppos().z, c.ax, c.az) < dist2(ppos().x, ppos().z, c.bx, c.bz)) {
        p.crossing = null;
      } else if (crossingTraffic(c)) c.wait = 0.16;
      else c.approach = false;
    } else {
      p.crossing = null; p.detour = 0;
      pickWanderTarget(p);
    }
  }
  function updateCompanion(p, dt) {
    var c = p.comp, pp = ppos(), pl = plr(), i, q;
    c.t -= dt;
    if (c.t <= 0 || pl.alive === false) { endCompanion(p, pl.alive !== false); return false; }
    var dxp = pp.x - p.pos.x, dzp = pp.z - p.pos.z, dp = Math.sqrt(dxp * dxp + dzp * dzp);
    if (dp > 60) { endCompanion(p, false); return false; }
    if (c.invited && !p.swimmer && (c.probe -= dt) <= 0) {
      c.probe = 0.35;
      if (dp >= 20 && (p.crossing = planCrossing(p, pp))) {
        crossStreet(p, dt);
        return true;
      }
    }
    var en = null, bd = 16 * 16;
    for (i = 0; i < S.peds.length; i++) {
      q = S.peds[i];
      if (!q || q === p || !q.alive || q.comp || q.role || q.isAnimal) continue;
      if (q.state !== 'hostile' && q.state !== 'fight') continue;
      var d2 = dist2(q.pos.x, q.pos.z, p.pos.x, p.pos.z);
      if (d2 < bd) { bd = d2; en = q; }
    }
    p.comFight = false;
    if (en && dist2(en.pos.x, en.pos.z, pp.x, pp.z) < 22 * 22) {
      var ex = en.pos.x - p.pos.x, ez = en.pos.z - p.pos.z, ed = Math.sqrt(ex * ex + ez * ez) || 0.01;
      p.comFight = true;
      if (ed > 1.3) moveHuman(p, dt, ex, ez, 4.6, 12);
      else {
        p.curSpeed = 0; p.yaw += wrap(Math.atan2(ex, ez) - p.yaw) * Math.min(1, dt * 10);
        p.atkCool -= dt;
        if (p.atkCool <= 0) { p.atkCool = rand(0.7, 1.1); p.punchT = 0.25; pedHit(en, rand(5, 9), 'ally'); emit('shoot', { pos: p.pos, dir: null, weapon: 'fists', source: 'ped', fromAI: true }); }
      }
      return true;
    }
    var fx = Math.sin(pl.yaw || 0), fz = Math.cos(pl.yaw || 0), tx = pp.x - fx * 1.7 + fz * 1.0, tz = pp.z - fz * 1.7 - fx * 1.0;
    // Wait at the curb if the player is between pavements. Pulling toward
    // an unreachable point otherwise triggers alternating detours.
    if (c.invited && !p.swimmer && !walkAt(tx, tz)) {
      const s = walkAt(p.pos.x, p.pos.z);
      if (s) { tx = clamp(tx, s.x0, s.x1); tz = clamp(tz, s.z0, s.z1); }
    }
    var dx = tx - p.pos.x, dz = tz - p.pos.z, dd = Math.sqrt(dx * dx + dz * dz);
    if (dd > 0.5) moveHuman(p, dt, dx, dz, clamp(dd * 2.2, 1.0, pl.vehicle ? 6 : 5.6), 9);
    else { p.curSpeed = 0; p.yaw += wrap((pl.yaw || 0) - p.yaw) * Math.min(1, dt * 3); }
    return true;
  }
  function facePlayerSoft(p, dt) { var pp = ppos(); p.yaw += wrap(Math.atan2(pp.x - p.pos.x, pp.z - p.pos.z) - p.yaw) * Math.min(1, dt * 6); }
  function updateCower(p, dt) {
    p.curSpeed = 0; p.cowerT -= dt;
    var pp = ppos(), aimed = Game.player && Game.player.aiming && playerArmed() && dist2(p.pos.x, p.pos.z, pp.x, pp.z) < 24 * 24;
    p.yaw += wrap(Math.atan2(pp.x - p.pos.x, pp.z - p.pos.z) - p.yaw) * Math.min(1, dt * 5);
    if (aimed) p.cowerT = Math.max(p.cowerT, 1.2);
    if (p.cowerT <= 0) { p.state = 'walk'; p.mode = restMode(p); pickWanderTarget(p); p.idle = rand(0.5, 1.5); if (Math.random() < 0.6) scare(p, pp.x, pp.z, rand(3, 5), false); }
  }
  function aimWatch(p) {
    var pl = plr(); if (pl.vehicle || pl.alive === false || !Game.player || !Game.player.aiming || !playerArmed()) return;
    var pp = ppos(), d2 = dist2(p.pos.x, p.pos.z, pp.x, pp.z);
    if (d2 > 20 * 20) return;
    var fx = Math.sin(pl.yaw || 0), fz = Math.cos(pl.yaw || 0), d = Math.sqrt(d2) || 1;
    if (((p.pos.x - pp.x) * fx + (p.pos.z - pp.z) * fz) / d < 0.86) return;
    if (p.state === 'flee' || p.state === 'cower' || p.comp) return;
    if (p.brave && Math.random() < 0.4) { scare(p, pp.x, pp.z, rand(4, 6), true); return; }
    if (p.seat) standUp(p);
    p.state = 'cower'; p.cowerT = rand(3, 5); p.mode = 'normal'; p.filmT = 0; p.panic = false;
    if (Math.random() < 0.5) feed(pick(['路人：「別開槍！」', '路人：「求求你，不要傷害我！」', '路人：「我什麼都沒做！」']));
  }

  // swimmers
  function swimTarget(p) {
    for (var i = 0; i < 14; i++) {
      var x = Game.world.shoreX + rand(2, 12), z = p.homeZ + rand(-22, 22);
      if (isWater(x, z) && inWorld(x, z) && z > -359) { p.tx = x; p.tz = z; return true; }
    }
    return false;
  }

  function interact(targetId, actionId) {
    var p = findPedById(targetId), pl = plr(), pp = ppos();
    var res = { ok: false, message: '對方不在附近了' };
    if (!p || !p.alive || pl.alive === false) { emit('npcInteract', { id: targetId, action: actionId, ok: false }); return res; }
    var d2 = dist2(p.pos.x, p.pos.z, pp.x, pp.z);
    if (d2 > 7 * 7) { res.message = '距離太遠了'; emit('npcInteract', { id: targetId, action: actionId, ok: false }); return res; }
    if (!p.pers) initSocial(p);
    var pers = p.pers, cold = pers === '冷漠', rude = pers === '暴躁', shy = pers === '害羞';
    var ok = true, msg = '', money = 0, friendly = p.mood >= 40 && !(rude && p.mood < 45);
    if (actionId !== 'steal' && p.state !== 'cower') facePlayer(p);
    p.chatT = Math.max(p.chatT, 0.1);
    function mood(d) { p.mood = clamp(p.mood + d, 0, 100); }
    switch (actionId) {
      case 'greet': {
        mood(2); p.like += 0.5; startReact(p, rude && p.mood < 40 ? 'shrug' : 'wave', 2.2); p.chatT = 2.2;
        msg = lineFrom(p, p.greetPool ? pick(p.greetPool) : pick(GREET_LINES[pers] || GREET_LINES['親切'])); if (Math.random() < 0.35) repChange(0.5, 'greet'); break;
      }
      case 'chat': {
        if (p.mood < 18 || (rude && p.mood < 30 && Math.random() < 0.6)) { ok = false; startReact(p, 'angry', 2); msg = lineFrom(p, pick(REFUSE_LINES)); mood(-2); break; }
        var pool = p.chatPool ? p.chatPool.concat(p.chatPool, CHAT_BY[pers] || []) : CHAT_ANY.concat(CHAT_BY[pers] || [], CHAT_BY[pers] || [], CHAT_ZONE[p.zone] || []);
        if (p.pers === '愛聊天') p.chatT = 7; else p.chatT = 4.5;
        startReact(p, 'talk', p.chatT); mood(3); p.like += 0.5;
        msg = lineFrom(p, pick(pool)); if (Math.random() < 0.3) repChange(0.5, 'chat'); break;
      }
      case 'praise': {
        if (rude && p.mood < 35) { ok = false; startReact(p, 'shrug', 2); msg = lineFrom(p, '少來這套。'); mood(-1); break; }
        mood(shy ? 12 : 8); p.like += 1; startReact(p, shy ? 'thanks' : 'laugh', 2.4); p.chatT = 2.4; msg = lineFrom(p, pick(PRAISE_LINES)); repChange(1, 'praise'); break;
      }
      case 'highfive': {
        if (cold || p.mood < 28 || (shy && Math.random() < 0.4)) { ok = false; startReact(p, 'shrug', 1.8); msg = lineFrom(p, cold ? '……幼稚。' : '呃，不用了吧。'); break; }
        mood(6); p.like += 1; startReact(p, 'highfive', 1.6); p.chatT = 1.8; msg = lineFrom(p, pick(['啪！太棒了！', '來！擊個掌！', 'Yeah！'])); repChange(1, 'highfive'); emit('playerEmote', { type: 'highfive' }); break;
      }
      case 'drink': {
        if (!spend(20)) { ok = false; msg = '你的錢不夠（需要 $20）'; break; }
        if (rude && p.mood < 25 && Math.random() < 0.5) { startReact(p, 'shrug', 1.8); msg = lineFrom(p, '不用你請，錢拿回去。'); gain(20); ok = false; break; }
        mood(14); p.like += 2; startReact(p, 'drink', 3); p.chatT = 3; msg = lineFrom(p, pick(DRINK_LINES)) + '（-$20）'; money = -20; repChange(2, 'drink'); break;
      }
      case 'askway': {
        var targets = [], bl = S.blips || [], i;
        for (i = 0; i < bl.length; i++) if (bl[i] && (bl[i].type === 'shop' || bl[i].type === 'safehouse') && typeof bl[i].x === 'number') targets.push(bl[i]);
        var tg = null, bestD = 1e9;
        for (i = 0; i < targets.length; i++) { var dd = dist2(targets[i].x, targets[i].z, pp.x, pp.z); if (dd > 25 * 25 && dd < bestD && Math.random() < 0.75) { bestD = dd; tg = targets[i]; } }
        if (!tg && targets.length) tg = pick(targets);
        if (!tg) { var q = pointNearPlayer(60, 140); tg = { x: q.x, z: q.z, name: '附近的商店', type: 'shop' }; }
        if (rude && p.mood < 30) { ok = false; startReact(p, 'shrug', 2); msg = lineFrom(p, '我不知道啦，自己看地圖。'); break; }
        var ddx = tg.x - pp.x, ddz = tg.z - pp.z, dist = Math.sqrt(ddx * ddx + ddz * ddz), ang = Math.atan2(ddx, ddz), di = ((Math.round(ang / (Math.PI / 4)) % 8) + 8) % 8;
        var nm = tg.name || '那邊的店';
        msg = lineFrom(p, '往' + DIRS[di] + '邊走大約 ' + Math.round(dist / 10) * 10 + ' 公尺，就是「' + nm + '」了。');
        p.pointRel = clamp(wrap(ang - p.yaw), -1.2, 1.2); startReact(p, 'point', 3); p.chatT = 3; mood(2);
        S.npcWaypoint = { x: tg.x, z: tg.z, name: nm, by: p.name };
        emit('waypointRequest', { x: tg.x, z: tg.z, name: nm, id: p.id, source: 'npc' });
        repChange(0.5, 'askway'); break;
      }
      case 'photo': {
        if (cold || p.mood < 25) { ok = false; startReact(p, 'shrug', 1.8); msg = lineFrom(p, '不要，我不喜歡拍照。'); break; }
        mood(5); p.like += 1; startReact(p, 'photo', 3.5); p.chatT = 3.5; msg = lineFrom(p, pick(['好啊，比個 YA！', '來，笑一個！', '把我拍帥一點喔！'])); repChange(1, 'photo');
        emit('photoRequest', { id: p.id, name: p.name, pos: { x: p.pos.x, y: p.pos.y || 0, z: p.pos.z } }); break;
      }
      case 'tip': {
        if (!spend(10)) { ok = false; msg = '你的錢不夠（需要 $10）'; break; }
        mood(10); p.like += 1.5; startReact(p, 'thanks', 2.2); p.chatT = 2.2; msg = lineFrom(p, pick(['哇，謝謝你！', '太客氣了，謝謝！', '你真大方！'])) + '（-$10）'; money = -10; repChange(1.5, 'tip'); break;
      }
      case 'beg': {
        var gv = p.mood >= 52 && !cold && Math.random() < 0.6;
        if (gv) { var amt = Math.floor(rand(5, 26)); gain(amt); money = amt; mood(-3); startReact(p, 'give', 1.8); msg = lineFrom(p, pick(['唉，這點給你吧。', '拿去買點吃的。', '好啦好啦，別說我沒幫你。'])) + '（+$' + amt + '）'; repChange(-0.5, 'beg'); }
        else { ok = false; mood(-4); startReact(p, 'shrug', 1.8); msg = lineFrom(p, pick(['我也沒什麼錢啦。', '不好意思，沒有。', '自己去找份工作啦。'])); repChange(-1, 'beg'); }
        break;
      }
      case 'follow': {
        var willing = !rude && !cold && (p.mood >= 55 || p.like >= 2) && !p.gang && !p.role;
        if (!willing) { ok = false; startReact(p, 'shrug', 1.8); msg = lineFrom(p, pick(['我還有事要忙，下次吧。', '不了，謝謝。'])); mood(-1); break; }
        for (var ci = 0; ci < S.peds.length; ci++) if (S.peds[ci] && S.peds[ci].comp) endCompanion(S.peds[ci], false);
        if (p.seat) standUp(p);
        p.comp = { t: 90, invited: true, probe: 0 }; p.persist = true; p.mode = 'normal'; p.state = 'walk'; p.filmT = 0; p.partner = null; p.isFollower = false; p.atkCool = 0.4;
        mood(6); p.like += 2; startReact(p, 'cheer', 1.8); msg = lineFrom(p, pick(['好啊，我陪你走一段！', '有伴也不錯，走吧！'])) + '（同行 90 秒）'; repChange(2, 'follow'); break;
      }
      case 'dismiss': { endCompanion(p, true); msg = lineFrom(p, '好，那我先走囉。'); break; }
      case 'taunt': {
        mood(-22); p.like -= 2; repChange(p.isCop ? -3 : -2, 'taunt');
        if (p.isCop) { startReact(p, 'angry', 2); msg = lineFrom(p, '別惹事，小心我開罰單。'); break; }
        if (p.gang) { startReact(p, 'angry', 1.2); msg = lineFrom(p, '你說什麼？！'); provokeGang(p, true); break; }
        if (p.brave || rude) { startReact(p, 'angry', 1.2); msg = lineFrom(p, pick(['你找死啊？！', '來啊！誰怕誰！'])); startFight(p); }
        else { startReact(p, 'scared', 1.5); msg = lineFrom(p, pick(['你、你想幹嘛……', '神經病！'])); scare(p, pp.x, pp.z, rand(3, 5), false); }
        break;
      }
      case 'steal': {
        var fwx = Math.sin(p.yaw), fwz = Math.cos(p.yaw), tdx = pp.x - p.pos.x, tdz = pp.z - p.pos.z, tdl = Math.sqrt(tdx * tdx + tdz * tdz) || 1;
        var see = (fwx * tdx + fwz * tdz) / tdl, ch = see < -0.3 ? 0.6 : (see < 0.35 ? 0.38 : 0.14);
        if (p.brave) ch -= 0.06; if (p.mode === 'phone' || p.mode === 'chat') ch += 0.12; if (p.gang) ch -= 0.08; if ((pl.wanted || 0) > 0) ch -= 0.1;
        if (Math.random() < ch) {
          var loot = Math.floor(rand(15, 90)); gain(loot); money = loot; msg = '你神不知鬼不覺地摸走了 $' + loot + '！'; repChange(-3, 'steal');
          if (Math.random() < 0.18) crime(1);
        } else {
          ok = false; msg = lineFrom(p, '你剛剛是不是摸我的口袋？！抓小偷啊！'); repChange(-6, 'steal');
          startReact(p, 'angry', 1.5); mood(-30); facePlayer(p);
          if (p.gang) provokeGang(p, true);
          else if (p.brave) startFight(p);
          else scare(p, pp.x, pp.z, rand(5, 8), true);
          crime(1); feed('路人大喊：「有人偷東西！」');
          gunfireScareLite(p);
        }
        break;
      }
      case 'threaten': {
        mood(-30); p.like -= 3; repChange(-4, 'threaten');
        var armed = playerArmed();
        if (p.gang) { startReact(p, 'angry', 1.2); msg = lineFrom(p, armed ? '你有種就開槍！' : '你嚇唬誰啊？！'); provokeGang(p, true); break; }
        if (!armed && p.brave && Math.random() < 0.6) { startReact(p, 'angry', 1.2); msg = lineFrom(p, '你想怎樣？來啊！'); startFight(p); break; }
        var drop = Math.floor(rand(10, 60)); dropCash(p.pos.x, p.pos.z, drop);
        msg = lineFrom(p, pick(['別、別傷害我！錢給你！', '拜託不要！我把錢都給你！'])); startReact(p, 'scared', 1.4);
        scare(p, pp.x, pp.z, rand(6, 9), true);
        if (copNear(p.pos.x, p.pos.z, 60) || Math.random() < 0.3) crime(1);
        break;
      }
      case 'shop': {
        var st = p.role === 'clerk' ? shopTypeFor(p) : 'snack';
        startReact(p, 'wave', 1.6); msg = lineFrom(p, pick(['歡迎光臨！想買點什麼？', '來看看吧，今天有特價！']));
        var pay = { type: st, id: p.id, shopId: p.shop || null, name: p.name, cart: p.cart ? 'cart' : null };
        if (p.inInterior) { pay.interior = p.interiorId; pay.kind = IN.kind; pay.shopId = p.interiorId; pay.shop = interiorShopObj(st); }
        emit('shopOpen', pay);
        break;
      }
      case 'rob': {
        if (p.role === 'clerk') {
          if (p.inInterior) { var rr = robClerk(p); ok = rr.ok; msg = rr.msg; if (rr.money) money = rr.money; break; }
          ok = false; msg = '舉槍瞄準店員就能搶劫（按住瞄準）。'; break;
        }
        if (!playerArmed()) { ok = false; msg = lineFrom(p, '你……你不是來搶劫的吧？（需要拿武器）'); startReact(p, 'scared', 1.5); break; }
        var cash = Math.floor(rand(40, 130)); gain(cash); money = cash; repChange(-8, 'rob'); crime(2);
        p.handsUp = true; startReact(p, 'scared', 2.5); setTimeout(function () { p.handsUp = false; if (p.alive) scare(p, pp.x, pp.z, 6, true); }, 1800);
        msg = lineFrom(p, '別開槍！錢都給你！') + '（+$' + cash + '）'; break;
      }
      default: ok = false; msg = '不明的動作';
    }
    p.intCool = 1.5;
    res = { ok: ok, message: msg };
    if (money) res.money = money;
    emit('npcInteract', { id: p.id, action: actionId, ok: ok });
    if (msg) feed(msg);
    return res;
  }
  function gunfireScareLite(src) {
    for (var i = 0; i < S.peds.length; i++) {
      var o = S.peds[i];
      if (!o._aiPed || !o.alive || o === src || o.gang || o.role || o.comp || o.state === 'flee') continue;
      if (dist2(o.pos.x, o.pos.z, src.pos.x, src.pos.z) < 14 * 14 && Math.random() < 0.6) scare(o, src.pos.x, src.pos.z, rand(3, 5), false);
    }
  }

  // ===================== v8.1 室內場景：暫停室外、店員與顧客 =====================
  var IN = { id: null, kind: null, rec: null, npcs: [], hidden: [], holdT: 0, robbed: false, sawState: false };
  var SHOP_TYPE = { convenience: 'convenience', gun: 'gun', clothes: 'clothes', cafe: 'snack', gas: 'gas', safehouse: 'convenience', bank: 'convenience' };
  var CLERK_JOB = { convenience: '超商店員', gun: '槍械行老闆', clothes: '服飾店店員', cafe: '咖啡師', gas: '加油站店員', safehouse: '管理員', bank: '銀行行員' };
  var CLERK_GREET = {
    convenience: ['歡迎光臨！', '需要什麼請說一聲，今天關東煮特價。', '歡迎光臨，要不要來杯熱咖啡？'],
    gun: ['歡迎，先說好，這裡只准看不准亂摸。', '想找什麼家伙？儘管問。', '證件帶了嗎？開玩笑的，歡迎光臨。'],
    clothes: ['歡迎光臨！新款剛到貨喔。', '想找什麼風格？我可以幫你搭。', '試穿請到試衣間，鏡子在那邊。'],
    cafe: ['歡迎光臨，要喝點什麼？', '今天的特調很不錯喔。', '早安，還是要來杯拿鐵嗎？'],
    gas: ['歡迎光臨，加油請先付款。', '需要什麼嗎？零食飲料都在架上。', '路上小心，油價又漲了。'],
    safehouse: ['你好。'],
    bank: ['歡迎光臨索拉拉銀行，請問要辦理什麼業務？', '存款、提款或貸款，請到櫃檯。', '您好，請先抽號碼牌。']
  };
  var CLERK_CHAT = {
    convenience: ['半夜最怕遇到醉鬼，還好你看起來正常。', '我們這間的御飯糰賣得最好。', '聽說隔壁街的店前陣子被搶了，我都不敢睡。'],
    gun: ['這行最重要的是安全，別在店裡玩槍。', '最近霰彈槍賣得特別好，不知道大家在怕什麼。', '想打靶的話，後面有靶紙。'],
    clothes: ['今年流行的是寬鬆剪裁，配上這件外套超搭。', '你的身形穿什麼都好看啦。', '試穿不用錢，滿意再買就好。'],
    cafe: ['手沖咖啡要慢慢等，好東西值得等。', '我們的豆子是自己烘的。', '下午客人最多，現在剛好比較閒。'],
    gas: ['這站半夜常有人飆車經過。', '加油站的熱狗放太久了，我不建議你買。', '最近油價漲得誇張，客人都在抱怨。'],
    safehouse: ['有什麼需要儘管說。'],
    bank: ['金庫的門有七噸重，沒有密碼誰也打不開。', '保全老王每天都在睡覺……我是說，每天都很警覺。', '最近利率又調了，客人都在抱怨。']
  };

  function findInterior(id) {
    var w = Game.world, L = w && w.interiors, i;
    if (!L || !L.length) return null;
    for (i = 0; i < L.length; i++) if (L[i] && L[i].id === id) return L[i];
    return null;
  }
  function okPt(o) { return !!o && typeof o.x === 'number' && typeof o.z === 'number' && o.x === o.x && o.z === o.z; }
  function interiorShopObj(st) {
    var w = Game.world, L = w && w.shops, i, rec = IN.rec;
    if (L) for (i = 0; i < L.length; i++) if (L[i] && L[i].id === IN.id) return L[i];
    return { id: IN.id, type: st, name: (rec && (rec.nameZh || rec.name)) || '商店', nameZh: (rec && (rec.nameZh || rec.name)) || '商店' };
  }

  // --- pause / resume the outdoors ---
  function hideObj(o) { if (o && o.visible === true) { IN.hidden.push(o); o.visible = false; } }
  function holdVehicles() {
    var i, v, lists = [traffic, copCars, boats];
    for (var li = 0; li < lists.length; li++) for (i = 0; i < lists[li].length; i++) {
      v = lists[li][i] && lists[li][i].v;
      if (v && v.driver !== 'player' && v.control) { v.control.throttle = 0; v.control.brake = 1; if (typeof v.control.steer === 'number') v.control.steer = 0; }
    }
  }
  function pauseOutside() {
    var i, o, k;
    IN.hidden.length = 0;
    for (i = 0; i < S.peds.length; i++) { o = S.peds[i]; if (o && !o.inInterior) { hideObj(o.mesh); hideObj(o.cart); } }
    for (i = 0; i < S.cops.length; i++) { o = S.cops[i]; if (o) hideObj(o.mesh); }
    for (i = 0; i < S.helis.length; i++) { o = S.helis[i]; if (o) hideObj(o.mesh); }
    for (i = 0; i < pickups.length; i++) if (!pickups[i].ii) hideObj(pickups[i].mesh);
    for (i = 0; i < S.vehicles.length; i++) { o = S.vehicles[i]; if (o) hideObj(o.mesh); }
    if (birdIM) { for (k in birdIM) hideObj(birdIM[k]); }
    holdVehicles();
  }
  function restoreOutside() {
    var i, o, pp = ppos(), pl = plr();
    for (i = 0; i < IN.hidden.length; i++) IN.hidden[i].visible = true;
    IN.hidden.length = 0;
    for (i = S.peds.length - 1; i >= 0; i--) {
      o = S.peds[i];
      if (!o || o.inInterior || !o.pos) continue;
      if (!isFinite(o.pos.x) || !isFinite(o.pos.z)) { if (o._aiPed) removePed(o); continue; }
      if (o.isAnimal || !o._aiPed) continue;
      var dd = dist2(o.pos.x, o.pos.z, pp.x, pp.z);
      if (o.role || o.seat) continue;
      if (Game.world && Game.world.blocks) {
        if (dd < 1.4 * 1.4) { o.idle = 0; pickWanderTarget(o); }
        continue;
      }
      if (dd < 1.4 * 1.4) { var a = Math.atan2(o.pos.x - pp.x, o.pos.z - pp.z) || Math.random() * 6.28; o.pos.x = pp.x + Math.sin(a) * 2.2; o.pos.z = pp.z + Math.cos(a) * 2.2; }
      collide(o.pos, o.radius || 0.4);
      if (o.mesh) o.mesh.position.set(o.pos.x, o.mesh.position.y, o.pos.z);
    }
    for (i = S.cops.length - 1; i >= 0; i--) {
      o = S.cops[i];
      if (!o || !o.pos || !isFinite(o.pos.x) || !isFinite(o.pos.z)) { if (o) removeCop(o); continue; }
      if (dist2(o.pos.x, o.pos.z, pp.x, pp.z) < 1.4 * 1.4) { o.pos.x = pp.x + 2.2; o.pos.z = pp.z; }
      collide(o.pos, o.radius || 0.4);
    }
    for (i = pickups.length - 1; i >= 0; i--) {
      if (pickups[i].ii) { var pk = pickups[i]; rmFromScene(pk.mesh); pk.mesh.visible = true; if (pickupPool.length < 20) pickupPool.push(pk.mesh); pickups.splice(i, 1); }
    }
    if ((pl.wanted || 0) > 0) { spotted(); lostT = 0; hideT = 0; seenT = 0; }
    bustT = 0;
  }

  // --- interior NPCs ---
  function blockedI(x, z, r) { return blocked(x, z, r); }
  function mkLookFor(kind, id) {
    var wantF = (kind === 'clothes' || kind === 'cafe') ? 0.62 : (kind === 'gun' ? 0.12 : 0.42), L, tries = 0, fem;
    fem = Math.random() < wantF;
    do { L = genLook('city', 'casual'); tries++; } while ((L.sex === 'f') !== fem && tries < 10);
    fem = L.sex === 'f';
    L.kid = false; L.elder = kind === 'gun' ? Math.random() < 0.3 : false;
    if (L.elder) L.hairCol = pick([0xbbbbbb, 0xdddddd, 0x999999]);
    L.hairStyle = fem ? pick(['long', 'wavy', 'pony', 'bun', 'bob', 'short', 'curly']) : pick(['short', 'sidepart', 'buzz', 'curly', 'spiky', 'short']);
    L.prop = null; L.sleeves = 'short'; L.bottom = 'pants'; L.botTex = null; L.watch = Math.random() < 0.3 ? 0xc0c0c0 : null; L.hat = null; L.glasses = null; L.camera = false; L.backpack = null; L.sidebag = null;
    switch (kind) {
      case 'gun':
        L.build = pick(['muscle', 'heavy', 'avg']); L.bw = L.build === 'heavy' ? 1.12 : (L.build === 'muscle' ? 1.08 : 1);
        L.top = 'shirt'; L.topCol = pick([0x2b2f2a, 0x4a5240, 0x3a3a3a, 0x5a4a32]); L.topCol2 = L.topCol; L.sleeves = Math.random() < 0.5 ? 'long' : 'short';
        L.botCol = pick([0x2a2a2a, 0x3b3f35]); L.shoeCol = 0x3a2a18; L.boots = true; L.belt = 0x111111;
        if (Math.random() < 0.6) { L.hat = 'trucker'; L.hatCol = pick([0x2e7d32, 0x222222, 0xb01818]); }
        if (!fem && Math.random() < 0.6) L.beard = pick(['full', 'goatee', 'stubble']);
        if (Math.random() < 0.3) L.glasses = 'sun';
        break;
      case 'clothes':
        L.top = pick(['stripe', 'shirt', 'tee']); L.topCol = pick([0xf4f4f4, 0x1d3557, 0xe07a9a, 0x2a9d8f, 0xffb703]); L.topCol2 = 0x1d3557;
        L.botCol = pick([0x111111, 0x23395d, 0xf0f0f0, 0x8a5a2b]); L.shoeCol = pick([0xf0f0f0, 0x111111, 0xc0392b]);
        if (fem && Math.random() < 0.4) { L.bottom = 'skirt'; L.shoeType = 'heel'; }
        if (Math.random() < 0.35) L.glasses = 'reg'; if (fem) L.earring = pick([0xd9b84a, 0xe0e0e0, 0xff6f91]);
        if (Math.random() < 0.15) L.hairCol = pick([0xff6fa5, 0x6fa8ff, 0xb06fff]);
        break;
      case 'cafe':
        L.top = pick(['shirt', 'tee', 'polo']); L.topCol = pick([0xf4f1de, 0x8a5a2b, 0x2a2a2a, 0xd9c7a0]); L.topCol2 = 0x4a2f1a;
        L.botCol = pick([0x2a2a2a, 0x3b2f24]); L.belt = 0x4a2f1a;
        if (Math.random() < 0.3) { L.hat = pick(['beanie', 'band']); L.hatCol = pick([0x4a2f1a, 0x2a2a2a, 0xd9c7a0]); }
        if (fem) L.hairStyle = pick(['bun', 'pony', 'bob']);
        break;
      case 'gas':
        L.top = 'hivis'; L.topCol = pick([0x2c3e50, 0x5a6b7a, 0x3b5b8a]); L.vestCol = pick([0xff7b00, 0xffd000, 0xd4ff00]);
        L.botCol = 0x2c3e50; L.boots = true; L.hat = Math.random() < 0.6 ? 'cap' : null; L.hatCol = pick([0xb01818, 0x1d3557, 0xffd000]);
        break;
      case 'bank':
        L.top = 'shirt'; L.topCol = 0xf4f4f4; L.topCol2 = 0xf4f4f4; L.botCol = pick([0x1f2430, 0x2a2e3a]); L.shoeCol = 0x111111; L.sleeves = 'long';
        if (Math.random() < 0.4) L.glasses = 'reg';
        break;
      case 'guard':
        L.build = pick(['muscle', 'avg']); L.bw = L.build === 'muscle' ? 1.08 : 1; L.top = 'shirt'; L.topCol = 0x1b2a49; L.topCol2 = 0x1b2a49; L.sleeves = 'short';
        L.botCol = 0x1b2a49; L.shoeCol = 0x111111; L.boots = true; L.belt = 0x111111; L.hat = 'cap'; L.hatCol = 0x1b2a49; L.glasses = 'sun';
        break;
      default: // convenience
        L.top = 'polo'; L.topCol = pick([0x2a9d8f, 0xd62828, 0x1d6fa5, 0x6a994e, 0xe07a1f]); L.topCol2 = 0xffffff;
        L.botCol = pick([0x1f2430, 0x2c3e50]); L.shoeCol = pick([0x111111, 0xf0f0f0]);
        if (Math.random() < 0.4) { L.hat = 'cap'; L.hatCol = L.topCol; }
        if (Math.random() < 0.2) L.glasses = 'reg';
    }
    L.seed = (Math.random() * 4294967295) >>> 0;
    return L;
  }
  function newIntNpc(look, x, z, yaw, id) {
    var hm = makeHuman(look, 0), p;
    p = {
      id: ++pedIdCounter, look: look, mesh: hm.mesh, rig: hm.rig, pos: new THREE.Vector3(x, 0, z), yaw: yaw, hp: 40, radius: 0.38,
      alive: true, state: 'walk', mode: 'normal', baseMode: 'normal', isCop: false, isPed: true, _aiPed: true,
      inInterior: true, interiorId: id, persist: true, brave: false, gang: false, zone: 'city', beach: false, kind: 'customer'
    };
    p.takeHit = function (dmg, source) { pedHit(p, dmg, source); };
    p.speed = 1.2; p.tx = x; p.tz = z; p.idle = 0; p.fleeT = 0; p.thx = 0; p.thz = 0; p.panic = false; p.ph = Math.random() * 6; p.scan = 0; p.vx = 0; p.vz = 0;
    p.deadT = 0; p.fall = 0; p.curSpeed = 0; p.talkT = Math.random() * 6; p.cx = 0; p.cz = 0; p.acc = 0; p.filmT = 0; p.filmPost = 0; p.filmEv = -1; p.filmEvSeen = -1;
    p.partner = null; p.isFollower = false; p.seat = null; p.seatY = 0; p.sitT = 0; p.fightT = 0; p.punchT = 0; p.atkCool = 0; p.hostileT = 0; p.cool = 1; p.waving = 0; p.waveT = 2;
    p.lookX = x; p.lookZ = z; p.cart = null; p.handsUp = false; p.aiming = false; p.strafe = 1; p.homeX = x; p.homeZ = z; p.swimmer = false; p.amphib = false; p.swimming = false;
    p.comFight = false; p.pt = 0; p.fidT = undefined; p.cs = null;
    initSocial(p);
    var m = p.mesh; m.rotation.y = yaw; m.position.set(x, 0, z); m.visible = true; m.castShadow = false;
    p.rig.root.position.y = 0; p.rig.root.rotation.x = 0;
    addToScene(m);
    S.peds.push(p); IN.npcs.push(p);
    return p;
  }
  function intPoint(rec, avoid) {
    var base = okPt(rec.spawn) ? rec.spawn : (okPt(rec.exit) ? rec.exit : null), c = okPt(rec.counter) ? rec.counter : (okPt(rec.wardrobe) ? rec.wardrobe : null), i;
    if (!base) return null;
    if (!c) c = { x: base.x, z: base.z + 4 };
    var ux = c.x - base.x, uz = c.z - base.z, ul = Math.sqrt(ux * ux + uz * uz) || 1; ux /= ul; uz /= ul;
    for (i = 0; i < 30; i++) {
      var t = Math.random() * 1.1, x = base.x + (c.x - base.x) * t + rand(-3.2, 3.2), z = base.z + (c.z - base.z) * t + rand(-3.2, 3.2);
      if (blockedI(x, z, 0.5)) continue;
      if (okPt(rec.counter) && ((x - rec.counter.x) * ux + (z - rec.counter.z) * uz) > 0.2) continue; // 不進櫃檯後方
      if (!lineClear(base.x, base.z, x, z)) continue;
      if (avoid && dist2(x, z, avoid.x, avoid.z) < 1.3 * 1.3) continue;
      return { x: x, z: z };
    }
    return null;
  }
  function clearInteriorNpcs() {
    for (var i = IN.npcs.length - 1; i >= 0; i--) {
      var p = IN.npcs[i];
      rmFromScene(p.mesh);
      var si = S.peds.indexOf(p); if (si >= 0) S.peds.splice(si, 1);
      disposeObj(p.mesh,true);
      p.mesh = null; p.rig = null;
    }
    IN.npcs.length = 0;
  }
  function spawnInteriorNpcs(id, interior) {
    try {
      interior = interior || findInterior(id);
      clearInteriorNpcs();
      if (!interior || !id) return [];
      var kind = interior.kind || IN.kind || 'convenience', c = interior.counter, i, p, sp, clerk = null;
      sp = okPt(interior.spawn) ? interior.spawn : (okPt(interior.exit) ? interior.exit : null);
      if (kind !== 'safehouse' && okPt(c) && sp) {
        var ux = c.x - sp.x, uz = c.z - sp.z, ul = Math.sqrt(ux * ux + uz * uz) || 1, offs = [0.9, 1.2, 1.5, 1.9, 2.4], cx = c.x + ux / ul * 1.2, cz = c.z + uz / ul * 1.2;
        ux /= ul; uz /= ul;
        for (i = 0; i < offs.length; i++) { var qx = c.x + ux * offs[i], qz = c.z + uz * offs[i]; if (!blockedI(qx, qz, 0.32)) { cx = qx; cz = qz; break; } }
        clerk = newIntNpc(mkLookFor(kind, id), cx, cz, Math.atan2(-ux, -uz), id);
        clerk.role = 'clerk'; clerk.kind = 'shopkeeper'; clerk.shop = SHOP_TYPE[kind] || 'convenience'; clerk.job = CLERK_JOB[kind] || '店員';
        clerk.homeYaw = clerk.yaw; clerk.homeX = cx; clerk.homeZ = cz; clerk.robbed = false;
        clerk.greetPool = CLERK_GREET[kind] || CLERK_GREET.convenience; clerk.chatPool = CLERK_CHAT[kind] || CLERK_CHAT.convenience;
        clerk.pers = pick(['親切', '開朗', '愛聊天', '冷漠', '愛搞笑']); clerk.mood = rand(50, 80);
      }
      var nc = (kind === 'cafe' || kind === 'clothes') ? Math.floor(Math.random() * 3) : (kind === 'bank' ? 2 + Math.floor(Math.random() * 2) : 0);
      for (i = 0; i < nc; i++) {
        var q = intPoint(interior, null);
        if (!q) break;
        p = newIntNpc(genLook('city', pick(['casual', 'casual', 'tourist', 'business'])), q.x, q.z, Math.random() * 6.283, id);
        p.cs = { mode: 'browse', t: rand(1, 4), face: p.yaw, stuck: 0, lx: q.x, lz: q.z };
      }
      if (kind === 'bank' && okPt(interior.guard)) {   // v8.6 銀行保全（由 story.js 的搶銀行流程控制開火）
        var gd = newIntNpc(mkLookFor('guard', id), interior.guard.x, interior.guard.z, interior.guard.yaw || 0, id);
        gd.role = 'guard'; gd.kind = 'guard'; gd.job = '銀行保全'; gd.name = '保全' + pick(SURN); gd.hp = 90; gd.maxHp = 90; gd.gAlert = 0; gd.cs = null;
      }
      return IN.npcs.slice();
    } catch (e) {
      clearInteriorNpcs();
      Game.reportError?.('ai:spawnInteriorNpcs',e);
      return [];
    }
  }

  function intHit(p, source) {
    if (!p.alive) return;
    if (p.role === 'guard') { p.gAlert = 12; if (source === 'player') { repChange(-4, 'hit'); if (crimeCool <= 0) { crimeCool = 2.5; crime(1); } } return; }
    p.state = 'cower'; p.cowerT = rand(4, 6); p.handsUp = p.role === 'clerk'; p.panic = false;
    if (source === 'player') { repChange(-4, 'hit'); if (crimeCool <= 0) { crimeCool = 2.5; crime(1); } }
  }
  function intShoot(d) {
    if (d && (d.source === 'cop' || d.fromAI)) return;
    if (d && d.weapon && SILENT_W[d.weapon]) return;
    for (var i = 0; i < IN.npcs.length; i++) {
      var p = IN.npcs[i];
      if (p.alive && p.state === 'walk' && p.role !== 'guard') { p.state = 'cower'; p.cowerT = rand(4, 7); p.handsUp = p.role === 'clerk'; }
    }
    if (crimeCool <= 0) { crimeCool = 2.5; crime(1); }
  }
  function ensureWanted(l) {
    if ((plr().wanted || 0) >= l) return;
    heat = Math.max(heat, heatFromLevel(l)); applyWanted(l);
  }
  var ROB_CASH = { convenience: [120, 320], gas: [100, 260], cafe: [80, 200], clothes: [150, 420], gun: [250, 600] };
  function robClerk(p) {
    var r = { ok: false, msg: '', money: 0 }, kind = IN.kind || 'convenience', i, q;
    if (p.robbed) { r.msg = lineFrom(p, '收銀機已經空了，你還要怎樣……'); return r; }
    if (!playerArmed()) { startReact(p, 'angry', 1.8); r.msg = lineFrom(p, '你空手來搶劫？別鬧了，我要報警了！'); repChange(-1, 'rob'); return r; }
    if (kind === 'bank' && Game.story && Game.story.bankHeist) { var bh = Game.story.bankHeist.start(IN.id, 'rob'); r.ok = !!bh.ok; r.msg = lineFrom(p, bh.line || '……'); return r; }   // v8.6 銀行搶案由 story.js 處理
    p.state = 'cower'; p.cowerT = 9; p.handsUp = true;
    for (i = 0; i < IN.npcs.length; i++) { q = IN.npcs[i]; if (q !== p && q.alive) { q.state = 'cower'; q.cowerT = rand(6, 9); q.handsUp = false; } }
    repChange(-8, 'rob'); crime(2); ensureWanted(2);
    if (Math.random() < (kind === 'gun' ? 0.55 : 0.9)) {
      var rg = ROB_CASH[kind] || ROB_CASH.convenience, cash = Math.floor(rand(rg[0], rg[1]));
      gain(cash); p.robbed = true; IN.robbed = true; r.ok = true; r.money = cash;
      r.msg = lineFrom(p, '別開槍！錢都給你！') + '（+$' + cash + '，兩星通緝，離開店面後警察會出現）';
      emit('shopRobbed', { interior: IN.id, kind: kind, amount: cash, ok: true });
    } else {
      r.msg = lineFrom(p, '你完蛋了！我已經按下警鈴了！') + '（搶劫失敗，兩星通緝）';
      emit('shopRobbed', { interior: IN.id, kind: kind, amount: 0, ok: false });
    }
    feed('商店搶案！警方會在你離開後趕到');
    return r;
  }

  function updateIntNpc(p, dt) {
    if (!p.mesh) return;
    if (!p.alive) { updateDead(p, dt); return; }
    var pp = ppos(), clerk = p.role === 'clerk';
    if (p.state !== 'walk' && p.state !== 'cower' && p.role !== 'guard') { p.state = 'cower'; p.cowerT = Math.max(p.fleeT || 0, 3.5); p.handsUp = clerk; p.panic = false; }
    if (p.punchT > 0) p.punchT -= dt;
    if (p.role !== 'guard' && Game.player && Game.player.aiming && playerArmed() && !plr().vehicle && dist2(p.pos.x, p.pos.z, pp.x, pp.z) < 8 * 8) {
      var fx = Math.sin(plr().yaw || 0), fz = Math.cos(plr().yaw || 0), dd = Math.sqrt(dist2(p.pos.x, p.pos.z, pp.x, pp.z)) || 1;
      if (((p.pos.x - pp.x) * fx + (p.pos.z - pp.z) * fz) / dd > 0.82) { if (p.state !== 'cower') { p.state = 'cower'; p.handsUp = clerk; } p.cowerT = Math.max(p.cowerT || 0, 1.2); }
    }
    if (p.state === 'cower') {
      p.curSpeed = 0; p.cowerT -= dt; facePlayerSoft(p, dt);
      if (p.cowerT <= 0) { p.state = 'walk'; p.handsUp = false; p.fleeT = 0; p.panic = false; }
    } else if (clerk) {
      p.curSpeed = 0;
      var dp = dist2(p.pos.x, p.pos.z, pp.x, pp.z);
      if (dp < 7 * 7) facePlayerSoft(p, dt); else p.yaw += wrap(p.homeYaw - p.yaw) * Math.min(1, dt * 3);
      p.pos.x += (p.homeX - p.pos.x) * Math.min(1, dt * 2); p.pos.z += (p.homeZ - p.pos.z) * Math.min(1, dt * 2);
    } else if (p.cs) {
      var cs = p.cs;
      if (p.chatT > 0) { p.curSpeed = 0; p.chatT -= dt; facePlayerSoft(p, dt); }
      else if (cs.mode === 'browse') {
        p.curSpeed = 0; cs.t -= dt; p.yaw += wrap(cs.face - p.yaw) * Math.min(1, dt * 4);
        if (cs.t <= 0) {
          var q = intPoint(IN.rec || {}, { x: pp.x, z: pp.z });
          if (q) { cs.mode = 'walk'; p.tx = q.x; p.tz = q.z; cs.stuck = 0; cs.lx = p.pos.x; cs.lz = p.pos.z; cs.chk = 0; } else cs.t = rand(2, 4);
        }
      } else {
        var dx = p.tx - p.pos.x, dz = p.tz - p.pos.z, d = Math.sqrt(dx * dx + dz * dz);
        cs.chk = (cs.chk || 0) + dt;
        if (cs.chk > 1.5) { cs.chk = 0; if (dist2(p.pos.x, p.pos.z, cs.lx, cs.lz) < 0.2 * 0.2) cs.stuck++; else cs.stuck = 0; cs.lx = p.pos.x; cs.lz = p.pos.z; }
        if (d < 0.4 || cs.stuck >= 2) {
          p.curSpeed = 0; cs.mode = 'browse'; cs.t = rand(3, 8); cs.face = p.yaw;
          var a0 = Math.random() * 6.283;
          for (var k = 0; k < 8; k++) { var aa = a0 + k * 0.785; if (blockedI(p.pos.x + Math.sin(aa) * 0.9, p.pos.z + Math.cos(aa) * 0.9, 0.3)) { cs.face = aa; break; } }
        } else moveHuman(p, dt, dx, dz, p.speed, 8);
      }
    }
    p.pos.y = 0;
    p.mesh.position.set(p.pos.x, 0, p.pos.z);
    p.mesh.rotation.y = p.yaw;
    poseHuman(p, dt, p.curSpeed);
  }
  function updateInterior(dt) {
    IN.holdT -= dt; if (IN.holdT <= 0) { IN.holdT = 0.5; holdVehicles(); }
    if (crimeCool > 0) crimeCool -= dt;
    for (var i = IN.npcs.length - 1; i >= 0; i--) updateIntNpc(IN.npcs[i], dt);
    updatePickups(dt);
  }

  function onIntEnter(d) {
    try {
      var id = d && d.id; if (!id) return;
      if (IN.id) onIntExit();
      var rec = findInterior(id);
      IN.id = id; IN.rec = rec; IN.kind = (d && d.kind) || (rec && rec.kind) || 'convenience'; IN.robbed = false; IN.holdT = 0; IN.sawState = S.interior === id;
      pauseOutside();
      spawnInteriorNpcs(id, rec);
    } catch (e) { if (typeof console !== 'undefined' && console.warn) console.warn('[ai] interiorEnter', e); }
  }
  function onIntExit() {
    if (!IN.id) return;
    try { clearInteriorNpcs(); } catch (e) {}
    try { restoreOutside(); } catch (e) { if (typeof console !== 'undefined' && console.warn) console.warn('[ai] interiorExit', e); }
    IN.id = null; IN.kind = null; IN.rec = null; IN.robbed = false; IN.sawState = false;
  }
  function pollInterior() {
    var cur = S.interior || null;
    if (cur && IN.id !== cur) onIntEnter({ id: cur });
    else if (IN.id && cur === IN.id) IN.sawState = true;
    else if (IN.id && !cur && IN.sawState) onIntExit();
  }

  function init(game) {
    if (inited) return;
    inited = true;
    if (typeof plr().rep !== 'number' && S.player) S.player.rep = 0;
    bindEvents([], [
      ['crime', onCrime], ['shoot', onShoot], ['explosion', onExplosion], ['honk', onHonk],
      ['vehicleCrash', onCrash], ['settingsChanged', onSettings], ['wantedChanged', onWantedChanged],
      ['interiorEnter',onIntEnter], ['interiorExit',onIntExit],
      ['playerRespawn', onRespawn], ['playerDied', () => {
        heat = lostT = hideT = bustT = 0;
        resetWantedUi();
      }]
    ]);
  }

  function update(dt, game) {
    if (!inited) init(game);
    if (S.running === false) return;
    if (!plr().pos) return;
    frame++; clock += dt;
    pollInterior();
    if (IN.id) { updateInterior(dt); return; }
    if (postCool > 0) postCool -= dt;
    managePeds(dt);
    manageGators(dt);
    updateBirds(dt);
    updateWanted(dt);
    manageCops(dt);
    updateBusted(dt);
    manageCopCars(dt);
    updateRoadblocks(dt);
    manageHelis(dt);
    manageTraffic(dt);
    manageBoats(dt);
    checkBoatOnLand(dt);
    updatePickups(dt);
  }

  Game.ai = {
    get peds() { return S.peds; },
    get cops() { return S.cops; },
    get helis() { return S.helis; },
    get search() { return S.search; },
    get heat() { return heat; },
    get seen() { return seen; },
    traffic: traffic,
    copCars: copCars,
    roadblocks: roadblocks,
    pickups: pickups,
    boats: boats,
    gators: gators,
    birds: birds,
    vendors: vendors,
    reportCrime: crime,
    dropCash: dropCash,
    spawnPed,                 // (x, z, beach|zoneType, {kind, look, persist})
    encounterCenter, encounterSpot, pickupPair, safeFoot, walkable,
    spawnCop: makeCop,
    spawnHeli: spawnHeli,
    spawnJet: spawnJet,
    spawnRoadblock: spawnRoadblock,
    spawnTrafficCar: spawnTrafficCar,
    spawnCopCar: spawnCopCar,
    spawnBoat: spawnBoat,
    spawnGator: spawnGator,
    spawnBirds: spawnBirds,
    spawnGroup: function (x, z, zone, gang) { spawnGroup({ x: x, z: z }, zone || zoneType(x, z), !!gang); },
    clearCops: clearCops,
    levelFromHeat: levelFromHeat,
    chaos: chaos,                      // (kind, x, z) -> nearby NPCs film it + maybe a Swarmgram post
    makeHuman: makeHuman,              // (look) -> {mesh: SkinnedMesh, rig}
    genLook: genLook,
    recolor: recolor,
    poseHuman: poseHuman,
    nearestInteractable: nearestInteractable,
    interact: interact,
    spawnInteriorNpcs: function (id, interior) { return spawnInteriorNpcs(id, interior); },
    clearInteriorNpcs: clearInteriorNpcs,
    get interiorId() { return IN.id; },
    get interiorNpcs() { return IN.npcs; },
    react: function (id, type, dur) { var p = findPedById(id); if (p) startReact(p, type, dur || 2); return !!p; },
    changeRep: repChange,
    setLod: setLod
  };

  Game.modules.ai = { init: init, update: update };
})();
