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
  var COP_CARS = [0, 1, 2, 3, 3, 4];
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
  function findSpawnPoint(minD, maxD) {
    var pp = ppos(), i, p, x, z;
    for (i = 0; i < 12; i++) {
      if (i < 5) { p = sidewalkPoint(); if (!p) { i = 4; continue; } x = p.x; z = p.z; }
      else { var a = Math.random() * 6.283, d = rand(minD, maxD); x = pp.x + Math.sin(a) * d; z = pp.z + Math.cos(a) * d; }
      var d2 = dist2(x, z, pp.x, pp.z);
      if (d2 < minD * minD || d2 > maxD * maxD) continue;
      if (!inWorld(x, z) || isWater(x, z) || blocked(x, z, 0.6)) continue;
      return { x: x, z: z, zone: zoneType(x, z) };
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
  // ---------- people: palettes & 16 declarative archetypes ----------
  var SKIN = [0xf6d2b4, 0xf1c8a0, 0xe0ac80, 0xd9a577, 0xc68642, 0xa86b3c, 0x8d5524, 0x855338, 0x7c5034];
  var HAIRC = [0x111111, 0x1e140c, 0x2b1a10, 0x5a3519, 0x8a5a2b, 0xc9a050, 0xe2cf8e, 0xa0301c];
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
  var BW_MAP = { slim: 0.9, avg: 1, heavy: 1.12, muscle: 1.08 };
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

  function chance(p) { return Math.random() < p; }
  const ARCH = {
    business(L, fem) {
      Object.assign(L, {
        top: 'suit', topCol: pick(SUITS), topCol2: pick(TIES), sleeves: 'long',
        bottom: fem && chance(0.5) ? 'skirt' : 'pants'
      });
      Object.assign(L, {
        botCol: L.topCol, shoeCol: 0x111111, belt: 0x111111
      });
      if (chance(0.25)) L.glasses = 'reg';
      if (L.hairStyle === 'afro' || L.hairStyle === 'curly') L.hairStyle = fem ? 'bun' : 'short';
      if (chance(0.3)) L.sidebag = 0x3a2a1a;
    },
    tourist(L) {
      Object.assign(L, {
        top: 'hawaii', topCol: pick(BRIGHT), topCol2: pick([0xffffff, 0xfff3b0, 0xffb703, 0x8ecae6]),
        bottom: 'shorts', botCol: pick(SHORTS), shoeCol: pick([0xf0f0f0, 0x5a3a1a, 0x2a9df4]),
        hat: pick(['sun', 'bucket', 'cap', null]), hatCol: pick([0xe9d8a6, 0xf4f1de, 0x2a9df4, 0xffffff])
      });
      if (chance(0.7)) L.camera = true;
      if (chance(0.3)) L.backpack = pick(BRIGHT);
      if (chance(0.5)) L.glasses = 'sun';
      if (chance(0.3)) L.skin = 0xf2a08a;
    },
    jogger(L) {
      L.top = chance(0.5) ? 'tank' : 'tee';
      Object.assign(L, {
        sleeves: L.top === 'tank' ? 'none' : 'short', topCol: pick(BRIGHT), bottom: 'shorts',
        botCol: pick([0x111111, 0x2c3e50, 0x555555]), shoeCol: pick(BRIGHT),
        hat: chance(0.4) ? 'cap' : (chance(0.5) ? 'band' : null), hatCol: pick(BRIGHT)
      });
      if (chance(0.4)) L.glasses = 'sun';
      L.prop = 'phone';
    },
    swim(L, fem) {
      Object.assign(L, {
        top: fem ? 'bikini' : 'none', bottom: fem ? 'bikini' : 'trunks', sleeves: 'none', swimCol: pick(SWIM)
      });
      Object.assign(L, {
        botCol: L.swimCol, topCol: L.swimCol, barefoot: chance(0.5), shoeCol: pick(BRIGHT)
      });
      if (chance(0.55)) L.glasses = 'sun';
      if (chance(0.25)) Object.assign(L, { hat: 'sun', hatCol: pick([0xe9d8a6, 0xf4f1de, 0xffffff]) });
    },
    beachwear(L, fem) {
      Object.assign(L, {
        top: 'tank', sleeves: 'none', topCol: pick(BRIGHT.concat(PASTEL)),
        bottom: fem && chance(0.4) ? 'skirt' : 'shorts', botCol: pick(SHORTS), shoeCol: pick(BRIGHT)
      });
      if (chance(0.6)) L.glasses = 'sun';
      L.hat = pick(['cap', 'sun', null, null]);
      L.hatCol = pick(BRIGHT);
      if (!fem && chance(0.3)) L.chain = true;
    },
    sailor(L, fem) {
      Object.assign(L, {
        top: chance(0.6) ? 'stripe' : 'polo', topCol: 0xf4f4f4, topCol2: 0x1d3557,
        bottom: chance(0.5) ? 'pants' : 'shorts', botCol: pick([0x1d3557, 0xf0f0f0, 0x23395d]), shoeCol: 0x6b4226,
        hat: chance(0.35) ? 'captain' : (chance(0.5) ? 'cap' : null), hatCol: 0x1d3557
      });
      if (!fem && chance(0.4)) L.beard = 'full';
    },
    yacht(L) {
      Object.assign(L, {
        top: 'polo', topCol: pick(PASTEL), topCol2: 0xffffff, bottom: 'shorts',
        botCol: pick([0xf0f0f0, 0xc8b48a, 0x1d3557]), shoeCol: 0x8a5a2b, glasses: 'sun'
      });
      if (chance(0.3)) Object.assign(L, { hat: 'cap', hatCol: 0xffffff });
    },
    hunter(L, fem) {
      const cm = pick(CAMO);
      Object.assign(L, {
        top: 'camo', topCol: cm[0], topCol2: cm[1], topCol3: 0x4a3b28, sleeves: 'long', bottom: 'pants',
        botCol: chance(0.5) ? cm[0] : 0x4a3b28, shoeCol: 0x3a2a18, boots: true,
        hat: pick(['trucker', 'cap', 'bucket']), hatCol: chance(0.5) ? cm[1] : 0xff6f00
      });
      if (!fem && chance(0.55)) L.beard = 'full';
    },
    overalls(L, fem) {
      const fl = pick(FLANNEL);
      Object.assign(L, {
        top: 'overalls', topCol: fl[0], topCol2: fl[1], sleeves: chance(0.5) ? 'long' : 'short', bottom: 'pants',
        botCol: 0x3b5b8a, shoeCol: 0x3a2a18, boots: true
      });
      if (chance(0.6)) Object.assign(L, { hat: 'trucker', hatCol: pick([0x2e7d32, 0xb01818, 0x1d3557, 0xff6f00]) });
      if (!fem && chance(0.5)) L.beard = pick(['full', 'stubble']);
    },
    worker(L) {
      Object.assign(L, {
        top: 'hivis', topCol: pick([0x5a6b7a, 0x2c3e50, 0xe0e0e0, 0x3b5b8a]),
        vestCol: pick([0xff7b00, 0xd4ff00, 0xffd000]), sleeves: chance(0.5) ? 'long' : 'short', bottom: 'pants',
        botCol: pick([0x3a3a3a, 0x2c3e50, 0x3b5b8a, 0x4a3b28]), shoeCol: 0x3a2a18, boots: true, belt: 0x222222
      });
      if (chance(0.8)) Object.assign(L, { hat: 'hard', hatCol: pick([0xffd000, 0xf4f4f4, 0xff7b00, 0x2a9df4]) });
      if (chance(0.4)) L.gloves = 0x8a6a3a;
    },
    elder(L, fem) {
      Object.assign(L, {
        elder: true, top: chance(0.5) ? 'shirt' : 'polo', topCol: pick(PASTEL.concat([0xc8b48a, 0x95a5a6])),
        topCol2: 0xffffff, bottom: fem && chance(0.5) ? 'skirt' : 'pants',
        botCol: pick([0xc8b48a, 0x7f8c8d, 0x34495e]), shoeCol: 0xf0f0f0
      });
      if (chance(0.5)) L.glasses = 'reg';
      if (chance(0.4)) Object.assign(L, { hat: fem ? 'sun' : 'bucket', hatCol: 0xe9d8a6 });
    },
    gang(L, fem, zone) {
      const gg = GANGS[zone] || GANGS.def;
      Object.assign(L, {
        gangCol: gg.col, top: chance(0.5) ? 'tank' : 'hoodie'
      });
      Object.assign(L, {
        sleeves: L.top === 'tank' ? 'none' : 'long', topCol: chance(0.5) ? gg.col : pick([0xf4f4f4, 0x111111]),
        topCol2: shade(gg.col, 0.6), bottom: 'pants', botCol: pick([0x1b1b1b, 0x3b5b8a, 0x4a4a4a]),
        shoeCol: pick([0xf0f0f0, 0x111111]), hat: chance(0.6) ? 'bandana' : 'cap', capBack: true, hatCol: gg.col
      });
      if (chance(0.6)) L.chain = true;
      if (chance(0.5)) L.glasses = 'sun';
      L.prop = 'gun';
      if (L.hairStyle === 'long' || L.hairStyle === 'bun') L.hairStyle = 'pony';
    },
    vendor(L) {
      Object.assign(L, {
        top: 'tee', topCol: pick([0xffffff, 0xe63946, 0x2a9df4, 0xffbe0b]), apron: true, hat: 'cap',
        hatCol: pick([0xe63946, 0xffffff, 0x2a9df4]), bottom: 'pants', botCol: pick(PANTS)
      });
    },
    cop(L) {
      Object.assign(L, {
        top: 'police', topCol: 0x1f3a7a, topCol2: 0xd4af37, sleeves: 'short', bottom: 'pants', botCol: 0x14213d,
        shoeCol: 0x0a0a0a, belt: 0x0a0a0a, hat: 'police', hatCol: 0x10151f, prop: 'gun', kid: false, elder: false
      });
      if (chance(0.3)) L.glasses = 'sun';
    },
    swat(L) {
      Object.assign(L, {
        top: 'swat', topCol: 0x1d232b, sleeves: 'long', bottom: 'pants', botCol: 0x141414, shoeCol: 0x0a0a0a,
        boots: true, hat: 'helmet', gloves: 0x111111, prop: 'gun', belt: 0x0a0a0a, kid: false, elder: false,
        build: 'muscle', bw: 1.1
      });
    },
    casual(L, fem, zone, r) {
      L.top = pick(['tee', 'tee', 'shirt', 'polo', 'hoodie', 'tank']);
      Object.assign(L, {
        sleeves: L.top === 'tank' ? 'none' : (L.top === 'hoodie' ? 'long' : (chance(0.6) ? 'short' : 'long')),
        bottom: fem && chance(0.35) ? 'skirt' : (chance(0.35) ? 'shorts' : 'pants')
      });
      L.botCol = L.bottom === 'shorts' ? pick(SHORTS) : pick(PANTS);
      if (r < 0.15) L.hat = 'cap';
      else if (r < 0.22) L.hat = 'beanie';
      if (chance(0.15)) L.glasses = chance(0.5) ? 'sun' : 'reg';
      const r2 = Math.random();
      if (r2 < 0.14) L.backpack = pick(CASUAL);
      else if (r2 < 0.28) L.sidebag = pick(CASUAL);
      if (!fem && chance(0.12)) L.chain = true;
      if (chance(0.25)) L.print = pick(BRIGHT);
    }
  };

  // Multiplayer avatars replay this random sequence from their outfit seed.
  const builds = [['slim', 25], ['avg', 45], ['heavy', 18], ['muscle', 12]];
  const hairStyles = {
    f: ['long', 'long', 'pony', 'bun', 'short', 'curly', 'afro', 'long'],
    m: ['short', 'short', 'buzz', 'bald', 'curly', 'afro', 'short', 'buzz']
  };
  function genLook(zone, kind) {
    let fem = chance(0.5);
    if (kind === 'gang' || kind === 'worker' || kind === 'hunter') fem = chance(0.18);
    if (kind === 'cop' || kind === 'swat') fem = chance(0.2);
    const skin = pick(SKIN);
    const L = {
      sex: fem ? 'f' : 'm', kind, zone, skin, eyeCol: pick(EYES),
      lip: fem ? pick([0xb5485a, 0xc06070, 0xa8404f, 0xd07a7a]) : shade(skin, 0.72),
      hairCol: pick(HAIRC), build: wpick(builds), height: rand(0.94, 1.07) * (fem ? 0.96 : 1),
      elder: kind === 'elder' || (chance(0.06) && !/^(gang|jogger|cop|swat)$/.test(kind))
    };
    L.bw = BW_MAP[L.build];
    L.kid = !L.elder && /^(casual|tourist|swim)$/.test(kind) && chance(0.07);
    if (L.elder) L.hairCol = pick([0xbbbbbb, 0xdddddd, 0x999999, 0xeeeeee]);
    L.hairStyle = pick(hairStyles[L.sex]);
    if (L.elder && !fem && chance(0.5)) L.hairStyle = 'bald';
    Object.assign(L, {
      beard: !fem && !L.kid && chance(0.3) ? pick(['full', 'goatee', 'stubble']) : null,
      top: 'tee', topCol: pick(CASUAL), topCol2: pick(CASUAL), sleeves: 'short',
      bottom: 'pants', botCol: pick(PANTS), shoeCol: pick([0x111111, 0xf0f0f0, 0x5a3a1a, 0x2c3e50, 0x8b0000]),
      hat: null, hatCol: pick(CASUAL), glasses: null, prop: 'phone'
    });
    (ARCH[kind] || ARCH.casual)(L, fem, zone, Math.random());
    if (L.topCol === 0xffffff) L.topCol = 0xf2f2f2;
    L.shirt = L.topCol;
    L.pants = L.botCol;
    return L;
  }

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
  function humanTemplate(L) {
    let flags = 0;
    for (let i = 0; i < optionalParts.length; i++) {
      if (L[optionalParts[i]]) flags |= 1 << i;
    }
    const key = [L.sex, L.build, L.bw || 1, L.top, L.bottom, L.sleeves,
      L.prop, L.glasses, L.beard, L.hairStyle, L.hat, flags].join('|');
    let template = templates.get(key);
    if (template) templates.delete(key);
    else {
      template = humanGeoOrganic(L);
      // Eviction drops only the cache reference. Live wrappers still own their buffers.
      if (templates.size >= 96) templates.delete(templates.keys().next().value);
    }
    templates.set(key, template);
    return template;
  }

  // r128 removes every attached VBO on geometry disposal. Install this listener
  // before the renderer's, including for network avatars disposed outside ai.js.
  function detachSharedBuffers() {
    this.index = null;
    this.attributes = { color: this.attributes.color };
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
          for (const i of part.index.array) index[cursor++] = base + i;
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

  function humanGeoOrganic(L) {
    var R = Game.charRig, parts = [], blend = R.smoothBlendWeight;
    var fem = L.sex === 'f', heavy = L.build === 'heavy', muscle = L.build === 'muscle', bw = L.bw || 1;
    var sh = (fem ? 190 : 220) * bw * (muscle ? 1.1 : 1), waist = (fem ? 150 : 170) * bw * (heavy ? 1.16 : 1);
    var hip = (fem ? 180 : 170) * bw * (heavy ? 1.1 : 1), sx = sh + 50, lx = Math.max(85, hip * 0.58);
    var top = L.top, dark = 0x17191e, gold = 0xe3b84a;
    var cloth = /^(suit|swat|police|camo|hivis)$/.test(top) ? 'fabric' : 'cotton';
    var pants = cloth === 'fabric' ? cloth : 'denim', belly = heavy ? 168 : 119, chest = muscle ? 149 : fem ? 139 : 126;
    var vest = top === 'swat' ? 0x303840 : L.vestCol, bare = top === 'none' || top === 'bikini';

    // Horizontal profiles in mm [height, x radius, z radius, forward, sideways].
    // A paint is a palette key for the instance or a fixed RGB value for every copy.
    function tube(bn, mat, paint, x, rows, n, weights, thin, uv, open) {
      // Blend weights are determined by bone and ring height, eye UVs by x/y.
      const key = JSON.stringify([bn, mat, paint, x, rows, n, !!weights, thin, !!uv, open]);
      if (profiles.has(key)) return parts.push(profiles.get(key));
      const profile = R.createBuilder(12);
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
      legs.forEach(function (r) { r[1] *= bw; });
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
      arms.forEach(function (r) { r[1] *= bw; });
      limb(arm, a, arms, 9, function (y) {
        return y < 1300 ? blend(y - 1140, 72, arm + 1, arm) : blend(y - 1416, 48, arm, 6);
      }, L.sleeves === 'long' ? 0 : L.sleeves === 'short' ? 1260 : Infinity, cloth, 'top');
      var hMat = L.gloves ? 'leather' : 'skin', hCol = L.gloves ? 'gloves' : 'skin';
      oval(arm + 1, hMat, hCol, a, 817, 23, 41, 82, 50);
      oval(arm + 1, hMat, hCol, a - s * 26, 833, 63, 20, 42, 23);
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
    [-1, 1].forEach(function (s) {
      oval(7, 'skin', 'skin', s * 105, 1638, 0, 17, 35, 19, 0.85);
      oval(7, 'eye', 0xc8beb2, s * 42, 1661, 104, 23, 11, 10);
      oval(7, 'skin', 'skin', s * 42, 1672, 106, 25, 6, 9);
      oval(7, 'hair', 'hair', s * 43, 1686, 106, 29, 6, 8);
      if (L.glasses) oval(7, 'metal', L.glasses === 'sun' ? dark : 0x829aa3, s * 46, 1661, 121, 45, 26, 8);
    });
    if (L.glasses) oval(7, 'metal', dark, 0, 1669, 125, 17, 4, 5);
    if (L.beard) oval(7, 'hair', L.beard === 'stubble' ? 'stubble' : 'hair',
      0, 1556, 81, L.beard === 'goatee' ? 36 : 77, L.beard === 'full' ? 43 : 25, 34);
    var style = L.hairStyle, hat = L.hat;
    if (style !== 'bald') {
      var puff = hat || style === 'long' ? 0 : style === 'afro' ? 46 : style === 'curly' ? 24 : style === 'buzz' ? 0 : 10;
      tube(7, 'hair', 'hair', 0, [[1699, 112, 123, -6], [1745, 110 + puff, 121 + puff, -9],
        [1788 + puff, 78 + puff, 91 + puff, -9], [1811 + puff, 29, 39, -9]], style === 'long' ? 14 : 12);
      if (style === 'pony' || style === 'bun') oval(7, 'hair', 'hair', 0, style === 'bun' ? 1760 : 1580, -148, 58, style === 'bun' ? 60 : 171, 57);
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

    return { geo: assembleHuman(parts), lx: lx / 1000, sx: sx / 1000 };
  }

  function makeHumanRig(lx, sx) {
    var root = bone(null, 0, 0, 0), hips = bone(root, 0, 0.92, 0);
    var thL = bone(hips, lx, 0, 0), shL = bone(thL, 0, -0.44, 0), thR = bone(hips, -lx, 0, 0), shR = bone(thR, 0, -0.44, 0);
    var spine = bone(hips, 0, 0.08, 0), head = bone(spine, 0, 0.52, 0);
    var uaL = bone(spine, sx, 0.44, 0), faL = bone(uaL, 0, -0.3, 0), uaR = bone(spine, -sx, 0.44, 0), faR = bone(uaR, 0, -0.3, 0);
    return [root, hips, thL, shL, thR, shR, spine, head, uaL, faL, uaR, faR, bone(faR, 0, -0.32, 0.04)];
  }

  function makeHuman(L) {
    const R = Game.charRig;
    const template = R ? humanTemplate(L) : humanGeoFallback(L);
    const geo = R ? R.ensureUniqueColors(template.geo) : template.geo;
    if (R) {
      geo.addEventListener('dispose', detachSharedBuffers);
      R.paintSlots(geo, lookPalette(L));
    }
    if (THREE.Sphere) geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.65);
    const arr = makeHumanRig(template.lx, template.sx);
    // npc-pbr-r128-v1 omits the skin wrap, eye clearcoat and clothing maps.
    // Keep the original groups so every surface retains its authored shader.
    const mesh = makeSkinned(geo, arr, R && R.getMaterials(true));
    var rig = {
      root: arr[0], hips: arr[1], thL: arr[2], shL: arr[3], thR: arr[4], shR: arr[5],
      spine: arr[6], head: arr[7], uaL: arr[8], faL: arr[9], uaR: arr[10], faR: arr[11], prop: arr[12]
    };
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
      Game.charRig.recolorRegion(mesh.geometry, fromHex, toHex);
      return;
    }
    var a = rgb(fromHex), b = rgb(toHex), arr = col.array;
    for (var i = 0; i < arr.length; i += 3) {
      if (Math.abs(arr[i] - a[0]) < 0.003 && Math.abs(arr[i + 1] - a[1]) < 0.003 && Math.abs(arr[i + 2] - a[2]) < 0.003) { arr[i] = b[0]; arr[i + 1] = b[1]; arr[i + 2] = b[2]; }
    }
    col.needsUpdate = true;
  }

  // ---------- pose / animation (bones) ----------
  function poseHuman(o, dt, speed) {
    var B = o.rig; if (!B) return;
    var k = Math.min(1, dt * 14);
    var tL = 0, tR = 0, sL = 0, sR = 0, uaL = 0.05, uaR = 0.05, faL = -0.15, faR = -0.15, zL = 0.06, zR = -0.06;
    var spine = 0, hx = 0, hy = 0, rootY = 0, prop = 0, mode = o.mode;
    if (o.look && o.look.elder) spine = 0.12;
    if (speed > 0.15) {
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
    }
    if (o.handsUp) { uaL = uaR = -2.9; faL = faR = -0.2; zL = 0.25; zR = -0.25; }
    else if (o.isCop || o.state === 'hostile' || (o.role === 'gang' && o.alive)) {
      if (o.crouch) { tL = tR = -1.25; sL = sR = 1.9; rootY = -0.36; spine = 0.25; }
      if (o.aiming || o.state === 'hostile' || o.role === 'gang') {
        // Keep the right forearm horizontal through running and crouching.
        faR = -0.05; uaR = -Math.PI / 2 - spine - faR; zR = 0;
        uaL = -1.35 - spine; faL = -0.35; zL = -0.5; prop = 1;
      }
    } else if (o.state === 'flee' && o.panic) {
      o.ph += dt * 4;
      uaL = -2.8 + Math.sin(o.ph * 1.7) * 0.35; uaR = -2.8 + Math.sin(o.ph * 1.7 + 1.5) * 0.35;
      zL = 0.35; zR = -0.35; faL = faR = -0.3;
    } else if (o.state === 'fight') {
      uaL = -0.95; faL = -1.75; uaR = -0.95; faR = -1.75; zL = 0.1; zR = -0.1; spine = 0.12;
      if (o.punchT > 0) { uaR = -1.55; faR = -0.1; spine = 0.22; }
    } else if (o.state !== 'flee') {
      if (mode === 'sit') {
        if ((o.seatY || 0) > 0.2) { tL = tR = -1.5708; sL = sR = 1.5708; rootY = o.seatY + 0.04 - 0.92; uaL = uaR = -0.35; faL = faR = -0.7; }
        else { tL = tR = -1.45; sL = sR = 0.25; rootY = -0.8; spine = -0.3; uaL = uaR = 0.55; faL = faR = 0; zL = 0.15; zR = -0.15; }
      } else if (mode === 'phone') { uaR = -0.45; faR = -1.35; hx = 0.35; prop = 1; }
      else if (mode === 'chat') {
        o.talkT = (o.talkT || 0) + dt;
        uaR = -0.5 + Math.sin(o.talkT * 3.7 + o.id) * 0.4; faR = -0.9 + Math.sin(o.talkT * 2.9 + o.id) * 0.4;
        uaL = -0.2 + Math.sin(o.talkT * 2.3 + o.id * 2) * 0.2; faL = -0.6;
        hy = Math.sin(o.talkT * 0.7 + o.id) * 0.3;
      } else if (mode === 'vendor') {
        if (o.waving > 0) { uaR = -2.75; faR = -0.4 + Math.sin(o.waving * 12) * 0.5; zR = -0.25; }
        else { uaL = uaR = -0.5; faL = faR = -1.2; }
      } else if (mode === 'couple') { zL = 0.3; uaL = Math.min(uaL, -0.15); }
      if (o.filmT > 0) { uaR = -1.2; faR = -1.05; zR = 0.15; uaL = -1.0; faL = -1.15; zL = -0.35; prop = 1; hx = -0.05; }
    }
    if (o.filmT > 0 || (mode === 'vendor' && o.waving > 0)) hy = clamp(wrap(Math.atan2(o.lookX - o.pos.x, o.lookZ - o.pos.z) - o.yaw), -1.1, 1.1);
    B.thL.rotation.x += (tL - B.thL.rotation.x) * k; B.thR.rotation.x += (tR - B.thR.rotation.x) * k;
    B.shL.rotation.x += (sL - B.shL.rotation.x) * k; B.shR.rotation.x += (sR - B.shR.rotation.x) * k;
    B.uaL.rotation.x += (uaL - B.uaL.rotation.x) * k; B.uaR.rotation.x += (uaR - B.uaR.rotation.x) * k;
    B.uaL.rotation.z += (zL - B.uaL.rotation.z) * k; B.uaR.rotation.z += (zR - B.uaR.rotation.z) * k;
    B.faL.rotation.x += (faL - B.faL.rotation.x) * k; B.faR.rotation.x += (faR - B.faR.rotation.x) * k;
    B.spine.rotation.x += (spine - B.spine.rotation.x) * k;
    B.head.rotation.x += (hx - B.head.rotation.x) * k; B.head.rotation.y += (hy - B.head.rotation.y) * k;
    B.root.position.y += (rootY - B.root.position.y) * k;
    var ps = prop ? 1 : 0.001;
    if (B.prop.scale.x !== ps) B.prop.scale.set(ps, ps, ps);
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
    var minRX = Math.min(ax, bx), maxRX = Math.max(ax, bx);
    var minRZ = Math.min(az, bz), maxRZ = Math.max(az, bz);
    for (var j = 0; j < cols.length; j++) {
      var b = cols[j];
      if (!b || b.maxX < minRX || b.minX > maxRX || b.maxZ < minRZ || b.minZ > maxRZ) continue;
      var bh = typeof b.h === 'number' ? b.h : ((b.maxX - b.minX > 4 || b.maxZ - b.minZ > 4) ? 20 : 0);
      var foot = Math.max(b.maxX - b.minX, b.maxZ - b.minZ);
      if (bh <= 0 || (foot <= 3 && bh < 3.5)) continue;
      var t0 = 0.01, t1 = 0.99;
      if (Math.abs(dx) < 1e-6) {
        if (ax < b.minX || ax > b.maxX) continue;
      } else {
        var tx1 = (b.minX - ax) / dx, tx2 = (b.maxX - ax) / dx;
        if (tx1 > tx2) { var tm = tx1; tx1 = tx2; tx2 = tm; }
        if (tx1 > t0) t0 = tx1;
        if (tx2 < t1) t1 = tx2;
      }
      if (t0 > t1) continue;
      if (Math.abs(dz) < 1e-6) {
        if (az < b.minZ || az > b.maxZ) continue;
      } else {
        var tz1 = (b.minZ - az) / dz, tz2 = (b.maxZ - az) / dz;
        if (tz1 > tz2) { var tn = tz1; tz1 = tz2; tz2 = tn; }
        if (tz1 > t0) t0 = tz1;
        if (tz2 < t1) t1 = tz2;
      }
      if (t0 <= t1 && Math.min(ay + dy * t0, ay + dy * t1) < bh) return true;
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
    g.position.set(x, 0.6 + groundY(x, z), z);
    addToScene(g);
    pickups.push({ mesh: g, x: x, z: z, amount: amount || Math.floor(rand(10, 51)), t: Math.random() * 6, life: 60 });
  }
  function updatePickups(dt) {
    var pp = ppos(), p = plr(), r = p.vehicle ? 3.0 : 1.7, i;
    for (i = pickups.length - 1; i >= 0; i--) {
      var k = pickups[i];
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
    var i, t = null, local = p.mode === 'jog' || p.zone === 'beach' || p.zone === 'swamp' || p.zone === 'marina';
    if (!local) {
      for (i = 0; i < 8; i++) {
        var s = sidewalkPoint();
        if (!s) break;
        var d2 = dist2(s.x, s.z, p.pos.x, p.pos.z);
        if (d2 > 8 * 8 && d2 < 60 * 60 && !isWater(s.x, s.z)) { t = s; break; }
      }
    }
    if (!t) {
      var mn = p.mode === 'jog' ? 20 : 8, mx = p.mode === 'jog' ? 45 : 30;
      for (i = 0; i < 6; i++) {
        var a = Math.random() * 6.283, d = rand(mn, mx);
        var x = p.pos.x + Math.sin(a) * d, z = p.pos.z + Math.cos(a) * d;
        if (inWorld(x, z) && !isWater(x, z) && !blocked(x, z, 0.4)) { p.tx = x; p.tz = z; return; }
      }
      var b = p.yaw + Math.PI + rand(-0.8, 0.8);
      p.tx = p.pos.x + Math.sin(b) * 10; p.tz = p.pos.z + Math.cos(b) * 10;
      return;
    }
    p.tx = t.x; p.tz = t.z;
  }

  function killEntity(o, source, isCop) {
    o.alive = false; o.state = 'dead'; o.hp = 0;
    o.fall = 0; o.deadT = 0; o.panic = false; o.mode = 'dead'; o.filmT = 0;
    var dx = o.pos.x - ppos().x, dz = o.pos.z - ppos().z, l = Math.sqrt(dx * dx + dz * dz) || 1;
    o.vx = dx / l * 2.5; o.vz = dz / l * 2.5;
    o.rollZ = rand(-0.4, 0.4);
    if (o.seat) freeSeat(o);
    if (o.isAnimal) {
      emit('animalKilled', { animal: o });
      if (source === 'player') feed(o.kind === 'gator' ? '鱷魚倒下了' : '動物倒下了');
      return;
    }
    if (isCop) {
      emit('copKilled', { cop: o });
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
    const L = p.look, yaw = Math.random() * 6.283;
    const mode = kind === 'jogger' ? 'jog' : chance(.18) && kind !== 'gang' && kind !== 'vendor' ? 'phone' : 'normal';
    p.pos.set(x, groundY(x, z), z);
    Object.assign(p, {
      yaw, zone, kind, beach: zone === 'beach', mode, baseMode: mode, alive: true, state: 'walk',
      hp: (L.build === 'heavy' ? 50 : 40) + (p.brave ? 10 : 0),
      speed: mode === 'jog' ? rand(3, 3.8) : L.elder ? rand(.9, 1.2) : mode === 'phone' ? rand(1, 1.4) : rand(1.3, 2),
      tx: x, tz: z, idle: rand(0, 2), fleeT: 0, thx: 0, thz: 0, panic: false,
      ph: Math.random() * 6, scan: Math.random() * .2, vx: 0, vz: 0, deadT: 0, fall: 0, curSpeed: 0,
      talkT: Math.random() * 6, cx: 0, cz: 0, acc: 0, filmT: 0, filmPost: 0, filmEv: -1, filmEvSeen: -1,
      partner: null, isFollower: false, seat: null, seatY: 0, sitT: 0, fightT: 0, punchT: 0, atkCool: 0,
      hostileT: 0, cool: rand(.8, 1.6), waving: 0, waveT: rand(1, 4), lookX: x, lookZ: z, cart: null,
      handsUp: false, persist: false, aiming: false, strafe: chance(.5) ? -1 : 1
    });
    p.mesh.rotation.set(0, p.yaw, 0);
    placeHuman(p);
    p.mesh.visible = true;
    p.rig.root.position.y = 0;
    pickWanderTarget(p);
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
      var hm = makeHuman(look);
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
    var s = p.seat;
    if (s) { p.pos.x += Math.sin(p.yaw) * 0.8; p.pos.z += Math.cos(p.yaw) * 0.8; }
    freeSeat(p); p.seatY = 0;
    p.mode = p.baseMode === 'phone' ? 'phone' : 'normal'; p.idle = 0; pickWanderTarget(p);
  }

  function scare(p, x, z, t, panic) {
    if (!p.alive || p.role) return;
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
    if (o.fall < 1) o.fall = Math.min(1, o.fall + dt * 2.5);
    o.pos.x += o.vx * dt; o.pos.z += o.vz * dt;
    o.vx *= Math.max(0, 1 - dt * 5); o.vz *= Math.max(0, 1 - dt * 5);
    collide(o.pos, o.radius);
    if (o.isAnimal) return;
    o.mesh.rotation.x = -o.fall * Math.PI / 2;
    o.mesh.rotation.z = o.rollZ * o.fall;
    placeHuman(o); o.mesh.position.y += o.fall * 0.18;
    var B = o.rig;
    if (B && o.fall < 1.01 && o.deadT < 1.5) {
      B.root.position.y = 0;
      B.thL.rotation.x = 0.3 * o.fall; B.thR.rotation.x = -0.2 * o.fall; B.shL.rotation.x = 0.2; B.shR.rotation.x = 0.5 * o.fall;
      B.uaL.rotation.x = -2.4 * o.fall; B.uaR.rotation.x = -1.2 * o.fall; B.uaL.rotation.z = 0; B.uaR.rotation.z = 0;
      B.faL.rotation.x = 0; B.faR.rotation.x = -0.4; B.spine.rotation.x = 0; B.head.rotation.set(0, 0.4 * o.fall, 0);
      B.prop.scale.set(0.001, 0.001, 0.001);
    }
  }

  function turnTowards(o, dx, dz, dt, rate) {
    o.yaw += wrap(Math.atan2(dx, dz) - o.yaw) * Math.min(1, dt * rate);
  }

  function moveHuman(o, dt, dx, dz, speed, turnRate) {
    const length = Math.sqrt(dx * dx + dz * dz);
    if (length <= 0.001) {
      o.curSpeed = 0;
      return false;
    }
    dx /= length;
    dz /= length;
    // Armed NPCs keep looking at their target when reversing or moving to cover.
    if (!(o.aiming && (o.isCop || o.state === 'hostile'))) turnTowards(o, dx, dz, dt, turnRate || 10);
    const { x, z } = o.pos;
    o.pos.x += dx * speed * dt;
    o.pos.z += dz * speed * dt;
    o.curSpeed = speed;
    const hit = collide(o.pos, o.radius);
    if (o.amphib || !isWater(o.pos.x, o.pos.z)) return hit;
    o.pos.x = x;
    o.pos.z = z;
    return true;
  }

  function vehicleScare(p) {
    const vendor = p.mode === 'vendor';
    for (let i = 0; i < S.vehicles.length; i++) {
      const v = S.vehicles[i];
      if (!v?.pos || v.dead) continue;
      const speed = Math.abs(v.speed || 0);
      if (vendor ? speed <= 6 : speed < 4) continue;
      const { x, z } = v.pos;
      if (dist2(p.pos.x, p.pos.z, x, z) >= (vendor ? 8 * 8 : 14 * 14)) continue;
      if (vendor) return scare(p, x, z, 4, true);
      if (p.state === 'fight' && v.driver !== 'player') continue;
      if (p.state !== 'flee' || p.fleeT < 2) scare(p, x, z, rand(3, 5), false);
      return;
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
    if (moveHuman(p, dt, rx, rz, p.panic ? 6.0 : 5.4, 14)) { p.thx = p.pos.x - rz; p.thz = p.pos.z + rx; }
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
    else {
      p.curSpeed = 0;
      turnTowards(p, dx, dz, dt, 10);
    }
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
      p.curSpeed = 0.6;
      p.pos.x += (dz / d) * p.strafe * 1.8 * dt; p.pos.z -= (dx / d) * p.strafe * 1.8 * dt;
      if (collide(p.pos, p.radius)) p.strafe = -p.strafe;
    }
    turnTowards(p, dx, dz, dt, 10);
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

  function updateCalm(p, dt) {
    if (p.filmT > 0) {
      p.filmT -= dt; p.curSpeed = 0;
      var pp = ppos(), fx = chaosEv.x, fz = chaosEv.z;
      if (dist2(pp.x, pp.z, p.pos.x, p.pos.z) < 80 * 80) { fx = pp.x; fz = pp.z; }
      if (p.mode !== 'sit') turnTowards(p, fx - p.pos.x, fz - p.pos.z, dt, 4);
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
        turnTowards(p, q.x - p.pos.x, q.z - p.pos.z, dt, 3);
        if (p.waveT <= 0) { p.waveT = rand(4, 7); p.waving = 1.4; if (Math.random() < 0.3) feed(pick(['小販：「熱狗！快來買熱狗！」', '小販：「冰涼飲料，索拉拉最好喝！」', '小販：「新鮮貨，便宜賣啦！」'])); }
      } else p.yaw += wrap(p.homeYaw - p.yaw) * Math.min(1, dt * 2);
      p.lookX = q.x; p.lookZ = q.z;
      if (p.waving > 0) p.waving -= dt;
      return;
    }
    if (m === 'couple' && p.isFollower) { if (followPartner(p, dt)) return; }
    if (m === 'chat') {
      p.curSpeed = 0;
      turnTowards(p, p.cx - p.pos.x, p.cz - p.pos.z, dt, 3);
      return;
    }
    if (p.idle > 0) { p.idle -= dt; p.curSpeed = 0; return; }
    var tdx = p.tx - p.pos.x, tdz = p.tz - p.pos.z;
    if (tdx * tdx + tdz * tdz < 1.6 * 1.6) { p.idle = p.mode === 'jog' ? rand(0, 0.4) : rand(0.3, 3); pickWanderTarget(p); }
    else if (moveHuman(p, dt, tdx, tdz, p.speed, 8)) pickWanderTarget(p);
  }

  function updateHumanMesh(o, dt, animate, grounded = animate) {
    const { x, z } = o.pos;
    const ground = groundY(x, z);
    if (grounded) o.pos.y = ground;
    placeHuman(o, ground);
    o.mesh.rotation.y = o.yaw;
    if (animate) poseHuman(o, dt, o.curSpeed);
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
      turnTowards(p, p.cx - p.pos.x, p.cz - p.pos.z, dt, 6);
    }
    updateHumanMesh(p, dt, near && !p.handsUpExternal, false);
  }

  function updatePed(p, dt, near) {
    if (p.role) { updateRolePed(p, dt, near); return; }
    if (!p.alive) { updateDead(p, dt); return; }
    if (p.punchT > 0) p.punchT -= dt;
    p.scan -= dt;
    if (p.scan <= 0) {
      p.scan = near ? 0.15 : 0.5;
      if (p.state !== 'hostile' || p.mode === 'vendor') vehicleScare(p);
      if (p.gang && p.state !== 'hostile') gangWatch(p);
      if (p.state === 'walk' && p.filmT <= 0 && p.mode !== 'vendor') filmCheck(p, 0.25);
    }
    var st = p.state;
    if (st === 'flee') updateFlee(p, dt);
    else if (st === 'fight') updateFight(p, dt);
    else if (st === 'hostile') updateHostile(p, dt);
    else updateCalm(p, dt);
    updateHumanMesh(p, dt, near);
  }

  function removePed(p) {
    rmFromScene(p.mesh);
    var i = S.peds.indexOf(p); if (i >= 0) S.peds.splice(i, 1);
    if (p.seat) freeSeat(p);
    if (p.cart) { rmFromScene(p.cart); p.cart = null; }
    var vi = vendors.indexOf(p); if (vi >= 0) vendors.splice(vi, 1);
    if (p.partner && p.partner.partner === p) p.partner.partner = null;
    p.partner = null;
    if (p.alive && p._aiPed && !p.role && !p.gang && p.zone && pooled < 20 && p.mode !== 'vendor' && p.look.kind !== 'vendor') {
      (pedPool[p.zone] || (pedPool[p.zone] = [])).push(p); pooled++;
    } else disposeObj(p.mesh, true);
  }

  // groups / special spawns
  function spawnGroup(q, zone, gang) {
    var n = gang ? (Math.random() < 0.5 ? 3 : 4) : (Math.random() < 0.6 ? 2 : 3), base = Math.random() * 6.283;
    for (var i = 0; i < n; i++) {
      var a = base + i / n * 6.283;
      var p = makePed(q.x + Math.sin(a) * 0.9, q.z + Math.cos(a) * 0.9, zone, gang ? { kind: 'gang' } : null);
      p.mode = 'chat'; p.baseMode = 'normal'; p.cx = q.x; p.cz = q.z; p.idle = 1e9; p.yaw = a + Math.PI;
    }
  }
  function spawnCouple(q, zone) {
    var a = makePed(q.x, q.z, zone), b = makePed(q.x + 0.7, q.z, zone);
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
      var fy = typeof b.yaw === 'number' ? b.yaw : Math.atan2(-(b.bx || 0), -(b.bz || 1));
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
    var p = makePed(b.x + fx * 0.05, b.z + fz * 0.05, zoneType(b.x, b.z));
    p.pos.set(b.x + fx * 0.05, groundY(b.x, b.z), b.z + fz * 0.05);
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
    for (i = S.peds.length - 1; i >= 0; i--) {
      var p = S.peds[i];
      if (!p || !p.pos || p.isAnimal || !p._aiPed) continue;
      var d2 = dist2(p.pos.x, p.pos.z, pp.x, pp.z), near = d2 < 60 * 60;
      if (p.alive && !near && !p.role && p.state !== 'hostile' && p.state !== 'fight') {
        p.acc += dt;
        if (((frame + p.id) & 3) === 0) { updatePed(p, p.acc, false); p.acc = 0; }
      } else { updatePed(p, dt + p.acc, near); p.acc = 0; }
      if (doShadow) { var cs = sh && d2 < 28 * 28; if (p.mesh.castShadow !== cs) p.mesh.castShadow = cs; }
      if (p.role) { if (!p.alive && p.deadT > 30) removePed(p); continue; }
      if (p.alive) {
        alive++;
        if (p.filmT > 0) films++;
        if (p.gang) gangs++;
        if (d2 > 45 * 45 && d2 > cullD && !p.persist) { cullD = d2; cull = p; }
      }
      if ((d2 > PED_DESPAWN * PED_DESPAWN && !p.persist) || (!p.alive && p.deadT > 30)) removePed(p);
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
        turnTowards(g, mx, mz, dt, 3);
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

  function makeCop(x, z, swat) {
    var look = genLook('city', swat ? 'swat' : 'cop');
    var hm = makeHuman(look);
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
      cop.hp -= dmg;
      if (source === 'player' && copHitCool <= 0) { copHitCool = 3; crime(2); }
      if (cop.hp <= 0) killEntity(cop, source, true);
    };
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
      if (d < 26) turnTowards(c, dx, dz, dt, 10);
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
    updateHumanMesh(c, dt, near);
  }

  function removeCop(c) {
    disposeObj(c.mesh, true);
    const i = S.cops.indexOf(c);
    if (i >= 0) S.cops.splice(i, 1);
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
  var CAR_TYPES = ['sedan', 'sedan', 'sports', 'suv', 'truck'];
  function pickCarType() {
    var r = Math.random(), t;
    if (r < 0.1 && hasType('motorbike')) t = 'motorbike';
    else if (r < 0.2 && hasType('convertible')) t = 'convertible';
    else if (r < 0.3 && hasType('muscle')) t = 'muscle';
    else if (r < 0.38 && hasType('van')) t = 'van';
    else if (r < 0.43 && hasType('taxi')) t = 'taxi';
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
  // Reservoir sampling gives every eligible waypoint the same chance.
  function spawnOnLoop(loops, min, max, boat) {
    const pp = ppos();
    let loop, start, count = 0;
    for (const route of loops) {
      const points = boat ? route.pts : route;
      if (!points || points.length < 3) continue;
      for (let i = 0; i < points.length; i++) {
        const { x, z } = points[i], d2 = dist2(x, z, pp.x, pp.z);
        if (d2 < min * min || d2 > max * max) continue;
        count++;
        if (chance(1 / count)) {
          loop = points;
          start = i;
        }
      }
    }
    if (!loop) return null;
    const { x, z } = loop[start], idx = (start + 1) % loop.length, next = loop[idx];
    if (!boat && isWater(x, z) && groundY(x, z) <= 0) return null;
    for (const o of S.vehicles) {
      if (o.pos && dist2(o.pos.x, o.pos.z, x, z) < (boat ? 100 : 49)) return null;
    }
    const yaw = yawForHeading(Math.atan2(next.x - x, next.z - z));
    const v = Game.vehicle.spawn(boat ? 'boat' : pickCarType(), x, z, yaw, { ai: true });
    if (!v) return null;
    v.driver = 'ai';
    if (!boat) v.speed = 0;
    v.control ||= { throttle: 0, steer: 0, brake: 0 };
    const entry = boat ? { v, loop, idx, cruise: rand(7, 12), stuckT: 0 }
      : makeTrafficEntry(v, loop, idx, v.type === 'motorbike' ? rand(10, 15) : rand(8, 13));
    (boat ? boats : traffic).push(entry);
    return entry;
  }
  function spawnTrafficCar() {
    if (!vehOK() || !Game.world?.roads?.length) return null;
    return spawnOnLoop(Game.world.roads, TRAFFIC_SPAWN_MIN, TRAFFIC_SPAWN_MAX, false);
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
    return boatsEnabled() ? spawnOnLoop(buildBoatLoops(), 40, 180, true) : null;
  }
  function manageBoats(dt) {
    if (!boatsEnabled()) return;
    var pp = ppos(), i, n = 0;
    for (i = boats.length - 1; i >= 0; i--) {
      if (!activeVehicle(boats, i, dt, pp, 230)) continue;
      const b = boats[i], v = b.v;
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
    var minD = seen ? 60 : 85;
    for (i = 0; i < 16 && w && w.randomRoadPoint; i++) {
      var r = w.randomRoadPoint();
      if (!r) continue;
      var d2 = dist2(r.x, r.z, pp.x, pp.z), dc = dist2(r.x, r.z, cx, cz);
      if (d2 > minD * minD && dc < 140 * 140 && !isWater(r.x, r.z)) { x = r.x; z = r.z; yaw = r.yaw || 0; found = true; break; }
    }
    if (!found && !seen) return null;
    if (!found) {
      for (i = 0; i < 8 && !found; i++) {
        var a = Math.random() * 6.283;
        x = pp.x + Math.sin(a) * 80; z = pp.z + Math.cos(a) * 80;
        if (!isWater(x, z) && !blocked(x, z, 2)) found = true;
      }
      yaw = yawForHeading(Math.atan2(pp.x - x, pp.z - z));
    }
    var v = Game.vehicle.spawn('police', x, z, yaw, { ai: true });
    if (!v) return null;
    v.driver = 'cop'; v.isCop = true;
    v.control = v.control || { throttle: 0, steer: 0, brake: 0 };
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
      var v = Game.vehicle.spawn('boat', x, z, yawForHeading(Math.atan2(pp.x - x, pp.z - z)), { ai: true, police: true });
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
      var e = steerTo(v, tx, tz);
      var maxSp = seen ? 16 + w * 3 : 10 + w * 2;
      if (seen && !pv && d < 14) maxSp = 5;
      if (seen && !pv && d < 7) { c.throttle = 0; c.brake = 1; }
      else if (v.speed < maxSp) { c.throttle = Math.abs(e) > 1.8 ? 0.4 : 1; c.brake = 0; }
      else { c.throttle = 0; c.brake = 0.3; }
      if (Math.abs(e) > 0.7 && v.speed > 14) { c.throttle = 0.2; c.brake = 0.3; }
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
      if (!activeVehicle(copCars, i, dt, pp, 220)) continue;
      const ent = copCars[i];
      updateCopCar(ent, dt);
      if (ent.boat) boatsN++; else active++;
    }
    if (w > 0 && p.alive !== false && vehOK()) {
      copCarSpawnT -= dt;
      if (active < COP_CARS[w] && copCarSpawnT <= 0) { copCarSpawnT = seen ? 2.5 : 5.0; spawnCopCar(); }
      if (p.vehicle && isBoatVeh(p.vehicle)) {
        polBoatT -= dt;
        if (boatsN < Math.min(2, w) && polBoatT <= 0) { polBoatT = 6; spawnPoliceBoat(); }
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
            if (dist2(x, z, pp.x, pp.z) > 65 * 65 && !isWater(x, z) && !blocked(x, z, 0.6)) { q = { x: x, z: z }; break; }
          }
          if (!q) { copSpawnT = 2; return; }
        }
        if (!q) q = pointNearPlayer(45, 75);
        var swat = w >= 4 && Math.random() < (w >= 5 ? 0.7 : 0.4);
        var nc = makeCop(q.x, q.z, swat); searchPoint(nc);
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
    const r = new PropBuilder(false);
    r.box(0, 0, 0, 10, 0.06, 0.45, 0x151515);
    r.box(0, 0, 0, 0.45, 0.06, 10, 0x151515);
    const t = new PropBuilder(false);
    t.box(0, 0, 0, 0.05, 2.0, 0.22, 0x151515);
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
    for (var i = 0; i < S.helis.length; i++) if (S.helis[i].alive && !S.helis[i].leave) n++;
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
    var i = S.helis.indexOf(h); if (i >= 0) S.helis.splice(i, 1);
  }
  function updateHeli(h, dt) {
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
        R = w >= 5 ? 24 : 32;
        if (heliCanSee(h, pp)) {
          cx = pp.x; cz = pp.z;
          if (pv) { var sgn = fwdSign === 1 ? 1 : -1; cx += Math.sin(pv.yaw) * (pv.speed || 0) * 1.2 * sgn; cz += Math.cos(pv.yaw) * (pv.speed || 0) * 1.2 * sgn; }
        } else {
          cx = lastKX; cz = lastKZ;
          h.sweep += dt;
          atx = lastKX + Math.sin(h.sweep * 0.65) * 10; atz = lastKZ + Math.cos(h.sweep * 0.45) * 10;
        }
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
    var ak = Math.min(1, dt * 1.4);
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
  function manageHelis(dt) {
    var p = plr(), w = p.wanted || 0, i;
    for (i = S.helis.length - 1; i >= 0; i--) updateHeli(S.helis[i], dt);
    if (w >= 4 && p.alive !== false) {
      heliT -= dt;
      if (heliT <= 0 && aliveHelis() < (w >= 5 ? 2 : 1)) { heliT = w >= 5 ? 12 : 20; spawnHeli(); }
    } else if (w < 4) heliT = Math.max(heliT, 5);
  }
  var HELI_DMG = { pistol: 25, smg: 16, shotgun: 45, rifle: 30, fists: 0 };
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
    if (d && (d.source === 'cop' || d.fromAI)) return;
    if (d && d.weapon === 'fists') return;
    shootHelis(d);
    var pp = ppos();
    var sp = (d && d.pos) || pp;
    var witness = false, i, o;
    birdScare.x = sp.x; birdScare.z = sp.z; birdScare.t = clock;
    for (i = 0; i < S.peds.length; i++) {
      o = S.peds[i];
      if (!o.alive || o.isAnimal || o.role) continue;
      var d2 = dist2(o.pos.x, o.pos.z, sp.x, sp.z);
      if (o.gang && d2 < 30 * 30) { provokeGang(o, true); continue; }
      if (d2 < 35 * 35) {
        scare(o, sp.x, sp.z, rand(5, 9), true);
        if (dist2(o.pos.x, o.pos.z, pp.x, pp.z) < 30 * 30) witness = true;
      }
    }
    for (i = 0; i < S.cops.length; i++) {
      o = S.cops[i];
      if (o.alive && dist2(o.pos.x, o.pos.z, pp.x, pp.z) < 60 * 60) witness = true;
    }
    if (witness && crimeCool <= 0) { crimeCool = 2.5; crime(1); }
    chaos('shooting', sp.x, sp.z);
  }
  function onExplosion(d) {
    var pos = d && d.pos;
    if (!pos) return;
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
    if (!pos) return;
    for (var i = 0; i < S.peds.length; i++) {
      var o = S.peds[i];
      if (o.alive && !o.isAnimal && !o.role && o.state === 'walk' && o.mode !== 'sit' && dist2(o.pos.x, o.pos.z, pos.x, pos.z) < 8 * 8 && Math.random() < 0.35)
        scare(o, pos.x, pos.z, 1.5, false);
    }
  }
  var lastCrashChaos = -99;
  function onCrash(d) {
    var v = d && d.vehicle;
    if (!v || !v.pos || v.driver !== 'player' || (d.speed || 0) < 12) return;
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
  function init(game) {
    if (inited) return;
    inited = true;
    bindEvents([], [
      ['crime', onCrime], ['shoot', onShoot], ['explosion', onExplosion], ['honk', onHonk],
      ['vehicleCrash', onCrash], ['settingsChanged', onSettings], ['wantedChanged', onWantedChanged],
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
    traffic: traffic, copCars: copCars, roadblocks: roadblocks, pickups: pickups,
    boats: boats, gators: gators, birds: birds, vendors: vendors,
    reportCrime: crime, dropCash: dropCash, spawnPed: makePed, spawnCop: makeCop,
    spawnHeli: spawnHeli, spawnRoadblock: spawnRoadblock, spawnTrafficCar: spawnTrafficCar,
    spawnCopCar: spawnCopCar, spawnBoat: spawnBoat, spawnGator: spawnGator, spawnBirds: spawnBirds,
    spawnGroup: function (x, z, zone, gang) { spawnGroup({ x: x, z: z }, zone || zoneType(x, z), !!gang); },
    clearCops: clearCops, levelFromHeat: levelFromHeat, chaos: chaos,
    makeHuman: makeHuman, genLook: genLook, recolor: recolor, poseHuman: poseHuman
  };
  Game.modules.ai = { init: init, update: update };
})();
