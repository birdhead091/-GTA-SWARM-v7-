/* js/world.js */
/* world.js - procedural Solara map, day/night cycle, shadows, weather, water. Registers Game.modules.world and Game.world.
 * Conventions: yaw -> forward vector = (sin(yaw), cos(yaw)) in (x,z), i.e. yaw 0 faces +z.
 * Data (colliders, roads, zones, water, shops, safehouses, spawn) is generated at script load (no THREE needed); meshes are built in init().
 * v2: real-time sun shadows, golden-hour palette, cloudy sky shader, glow sprites, traffic lights, rain weather.
 * v4 "Solara": 900 m map. Downtown grid + belt blocks, Solara Beltway ring road, Neon Beach (art-deco hotels, promenade,
 *     boardwalk, beach, pier), Neon Marina (basin, piers, moored boats), Port Halden (warehouses, containers, cranes, quay),
 *     Palm Grove suburb (houses, yards, pools), Sawgrass Wetlands swamp (channels, ponds, cypress/mangroves, stilt shacks, dirt road),
 *     Solara Causeway bridge over the port canal. Shader water + shore foam. Shops, gas stations, safehouses.
 */
(function () {
  'use strict';
  var root = (typeof window !== 'undefined') ? window : globalThis;
  var Game = root.Game = root.Game || { modules: {}, state: {} };

  // ---------- constants ----------
  var SIZE = 900, HW = 445;                                  // map spans [-450,450]; boundary walls at +-445
  var XL = [-350, -250, -150, -50, 50, 150, 250, 300];       // north-south road center x (300 = Ocean Drive)
  var ZL = [-350, -250, -150, -50, 50, 150, 250, 350];       // east-west road center z
  var LINES = ZL;
  var RH = 10;            // road half width
  var HALF = 40;          // block half extent (between road edges)
  var NS_Z0 = -360, NS_Z1 = 360, EW_X0 = -360, EW_X1 = 310;  // grid road extents
  var VSEG = [[-340, -260], [-240, -160], [-140, -60], [-40, 40], [60, 140], [160, 240], [260, 340]];
  var BEACH_X = 326;      // sand starts (east of promenade + boardwalk)
  var SHORE_X = 380;      // ocean starts
  var WALL_X = HW;
  var WATER_Y = -0.3;
  var DAY_LEN = 240;
  var PARK = { cx: -100, cz: 100 };
  var PIER_Z = -60;
  var CANAL = { x0: -112, x1: -88, z0: -425, z1: -292 };

  // ---------- seeded rng ----------
  function mkRng(s) {
    return function () {
      s |= 0; s = s + 0x6D2B79F5 | 0;
      var t = Math.imul(s ^ s >>> 15, 1 | s);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  var rnd = mkRng(1337);      // data rng (colliders, lots, trees)
  var prnd = mkRng(90210);    // prop data rng
  var drnd = mkRng(4242);     // decor/visual rng (build time only)
  var srnd = mkRng(777);      // runtime sampling rng (random points)
  function rr(a, b) { return a + rnd() * (b - a); }
  function dr(a, b) { return a + drnd() * (b - a); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function smooth(a, b, v) { var t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function hex(h) { return [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255]; }
  function mulc(c, f) { return [c[0] * f, c[1] * f, c[2] * f]; }

  // ---------- zones ----------
  var zones = [
    { id: 'causeway', name: 'Solara Causeway', nameZh: '索拉拉堤道', type: 'highway', minX: -126, maxX: -74, minZ: -362, maxZ: -332 },
    { id: 'marina', name: 'Neon Marina', nameZh: '霓虹灣遊艇碼頭', type: 'marina', minX: 260, maxX: 450, minZ: -450, maxZ: -360 },
    { id: 'vice_beach', name: 'Neon Beach', nameZh: '霓虹灣海灘', type: 'beach', minX: 260, maxX: 450, minZ: -360, maxZ: 450 },
    { id: 'port', name: 'Port Halden', nameZh: '哈爾登港', type: 'industrial', minX: -340, maxX: 260, minZ: -450, maxZ: -260 },
    { id: 'suburb', name: 'Palm Grove', nameZh: '棕櫚林住宅區', type: 'suburb', minX: -340, maxX: 260, minZ: 260, maxZ: 450 },
    { id: 'swamp', name: 'Sawgrass Wetlands', nameZh: '鋸草濕地', type: 'swamp', minX: -450, maxX: -340, minZ: -450, maxZ: 450 },
    { id: 'downtown', name: 'Downtown Neon Bay', nameZh: '霓虹灣市中心', type: 'city', minX: -340, maxX: 260, minZ: -260, maxZ: 260 }
  ];
  function zoneAt(x, z) {
    var i, Z, best = null, bd = 1e18;
    for (i = 0; i < zones.length; i++) {
      Z = zones[i];
      if (x >= Z.minX && x <= Z.maxX && z >= Z.minZ && z <= Z.maxZ) return Z;
    }
    for (i = 1; i < zones.length; i++) {   // outside the map: nearest zone
      Z = zones[i];
      var dx = x < Z.minX ? Z.minX - x : (x > Z.maxX ? x - Z.maxX : 0), dz = z < Z.minZ ? Z.minZ - z : (z > Z.maxZ ? z - Z.maxZ : 0);
      if (dx * dx + dz * dz < bd) { bd = dx * dx + dz * dz; best = Z; }
    }
    return best;
  }

  // ---------- water ----------
  var waterRects = [
    { x0: SHORE_X, x1: 1e5, z0: -1e5, z1: 1e5, k: 'ocean', w: 9 },
    { x0: 300, x1: SHORE_X, z0: -1e5, z1: -368, k: 'marina', w: 4 },
    { x0: -345, x1: 300, z0: -1e5, z1: -425, k: 'port', w: 4 },
    { x0: CANAL.x0, x1: CANAL.x1, z0: -425, z1: CANAL.z1, k: 'canal', w: 3 },
    { x0: -1e5, x1: -425, z0: -1e5, z1: 1e5, k: 'swamp', w: 4 },
    { x0: -428, x1: -410, z0: -306, z1: -294, k: 'swamp', w: 3 },
    { x0: -428, x1: -410, z0: 294, z1: 306, k: 'swamp', w: 3 },
    { x0: -428, x1: -400, z0: -416, z1: -404, k: 'swamp', w: 3 },
    { x0: -428, x1: -405, z0: 404, z1: 416, k: 'swamp', w: 3 }
  ];
  var waterCircles = [
    { x: -377, z: -120, r: 11 }, { x: -376, z: -40, r: 9 }, { x: -378, z: 60, r: 11.5 }, { x: -376, z: 140, r: 10 },
    { x: -398, z: -300, r: 24 }, { x: -400, z: 300, r: 24 }, { x: -392, z: -410, r: 18 }, { x: -395, z: 410, r: 18 }
  ];
  // walkable/driveable decks over water (bridges, piers)
  var decks = [
    { x0: CANAL.x0 - 2, x1: CANAL.x1 + 2, z0: -361, z1: -333, h: 0, k: 'bridge' },
    { x0: CANAL.x0 - 2, x1: CANAL.x1 + 2, z0: -411, z1: -399, h: 0, k: 'bridge' },
    { x0: 368, x1: 442, z0: PIER_Z - 3, z1: PIER_Z + 3, h: 0.3, k: 'pier' },
    { x0: 428, x1: 442, z0: PIER_Z - 7, z1: PIER_Z + 7, h: 0.3, k: 'pier' }
  ];
  var MPIERS = [318, 340, 362];
  for (var mp = 0; mp < MPIERS.length; mp++) decks.push({ x0: MPIERS[mp] - 1.5, x1: MPIERS[mp] + 1.5, z0: -432, z1: -366, h: 0.25, k: 'pier' });
  function inR(r, x, z) { return x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1; }
  function deckAt(x, z) { for (var i = 0; i < decks.length; i++) if (inR(decks[i], x, z)) return decks[i]; return null; }
  function rawWater(x, z) {
    var i;
    for (i = 0; i < waterRects.length; i++) if (inR(waterRects[i], x, z)) return true;
    for (i = 0; i < waterCircles.length; i++) { var c = waterCircles[i], dx = x - c.x, dz = z - c.z; if (dx * dx + dz * dz < c.r * c.r) return true; }
    return false;
  }
  function isWater(x, z) { return !deckAt(x, z) && rawWater(x, z); }

  // ---------- generated data ----------
  var colliders = [], roads = [], blocks = [], lots = [], trees = [], palms = [], lamps = [], ramps = [], props = [];
  var hotels = [], houses = [], warehouses = [], stacks = [], cranes = [], shacks = [], shopLots = [], stations = [], mboats = [];
  var reserved = [], sidewalkSegs = [], shops = [], safehouses = [];

  function addCollider(minX, maxX, minZ, maxZ, h, kind) {
    var c = { minX: minX, maxX: maxX, minZ: minZ, maxZ: maxZ, h: h, kind: kind || 'building' };
    colliders.push(c); return c;
  }
  function isReserved(x, z, r) {
    for (var i = 0; i < reserved.length; i++) { var p = reserved[i], dx = p.x - x, dz = p.z - z; if (dx * dx + dz * dz < r * r) return true; }
    return false;
  }

  // ---------- road loops ----------
  function densify(pts, step) {
    var out = [], n = pts.length;
    for (var i = 0; i < n; i++) {
      var a = pts[i], b = pts[(i + 1) % n], dx = b.x - a.x, dz = b.z - a.z, L = Math.sqrt(dx * dx + dz * dz), m = Math.max(1, Math.ceil(L / step));
      for (var k = 0; k < m; k++) out.push({ x: a.x + dx * k / m, z: a.z + dz * k / m });
    }
    return out;
  }
  // right-hand lane offset of a polyline (closed or open). right of heading (tx,tz) is (-tz,tx).
  function offsetLine(pl, d, closed) {
    var out = [], n = pl.length;
    function nrm(a, b) { var dx = b.x - a.x, dz = b.z - a.z, l = Math.sqrt(dx * dx + dz * dz) || 1; return [-dz / l, dx / l]; }
    for (var i = 0; i < n; i++) {
      var hasP = closed || i > 0, hasN = closed || i < n - 1, n1 = null, n2 = null;
      if (hasP) n1 = nrm(pl[(i - 1 + n) % n], pl[i]);
      if (hasN) n2 = nrm(pl[i], pl[(i + 1) % n]);
      var nx, nz, sc = 1;
      if (n1 && n2) { nx = n1[0] + n2[0]; nz = n1[1] + n2[1]; var l = Math.sqrt(nx * nx + nz * nz) || 1; nx /= l; nz /= l; sc = 1 / Math.max(0.3, nx * n1[0] + nz * n1[1]); }
      else { var q = n1 || n2; nx = q[0]; nz = q[1]; }
      out.push({ x: pl[i].x + nx * d * sc, z: pl[i].z + nz * d * sc });
    }
    return out;
  }
  function P(x, z) { return { x: x, z: z }; }
  // two-lane out-and-back loop along an open polyline (ends should sit on a wide road for the hairpin)
  function uLoop(pl, lane) {
    var back = pl.slice().reverse();
    return densify(offsetLine(pl, lane, false).concat(offsetLine(back, lane, false)), 22);
  }
  var RING = [P(-350, -350), P(300, -350), P(300, 350), P(-350, 350)];
  var localRoads = [   // {pl, hw (half width), lane, kind}
    { pl: [P(-350, -200), P(-398, -200), P(-398, 200), P(-350, 200)], hw: 4, lane: 2.2, kind: 'dirt' },
    { pl: [P(-300, 350), P(-300, 405), P(250, 405), P(250, 350)], hw: 5, lane: 2.5, kind: 'street' },
    { pl: [P(-250, -350), P(-250, -405), P(250, -405), P(250, -350)], hw: 6, lane: 3, kind: 'port' }
  ];

  // ---------- shops (quadrant storefronts / gas stations in city-grid blocks) ----------
  var SHOPDEF = [
    { id: 'mart_downtown', type: 'convenience', name: '24/7 Mart', nameZh: '24/7 超商', cx: -100, cz: 0, sx: 1, sz: 1, sign: 17 },
    { id: 'ammu_downtown', type: 'gun', name: 'Ammu-Swarm', nameZh: 'Ammu-Swarm 槍械行', cx: 100, cz: -100, sx: -1, sz: 1, sign: 16 },
    { id: 'threads_downtown', type: 'clothes', name: 'Threads & Co', nameZh: '潮流服飾', cx: 0, cz: 100, sx: 1, sz: -1, sign: 19 },
    { id: 'mart_west', type: 'convenience', name: '24/7 Mart', nameZh: '24/7 超商', cx: -300, cz: 0, sx: 1, sz: -1, sign: 17 },
    { id: 'ammu_port', type: 'gun', name: 'Ammu-Swarm', nameZh: 'Ammu-Swarm 槍械行', cx: 0, cz: -300, sx: -1, sz: 1, sign: 16 },
    { id: 'gas_palmgrove', type: 'gas', name: 'Gas-N-Go Palm Grove', nameZh: 'Gas-N-Go 加油站', cx: 100, cz: 300, sx: -1, sz: -1, sign: 18, gas: true },
    { id: 'gas_port', type: 'gas', name: 'Gas-N-Go Port', nameZh: 'Gas-N-Go 加油站', cx: -300, cz: -300, sx: 1, sz: 1, sign: 18, gas: true },
    { id: 'gas_sawgrass', type: 'gas', name: 'Gas-N-Go Sawgrass Wetlands', nameZh: 'Gas-N-Go 加油站', cx: -300, cz: 200, sx: -1, sz: -1, sign: 18, gas: true }
  ];
  function quadRect(cx, cz, sx, sz) {
    return { x0: sx > 0 ? cx + 1 : cx - 34, x1: sx > 0 ? cx + 34 : cx - 1, z0: sz > 0 ? cz + 1 : cz - 34, z1: sz > 0 ? cz + 34 : cz - 1 };
  }
  function overlap(a, x0, x1, z0, z1) { return a && x0 < a.x1 && x1 > a.x0 && z0 < a.z1 && z1 > a.z0; }

  var BPAL = [0x8d8f94, 0xa39b8f, 0x7b6f66, 0xb5aea3, 0x6f7885, 0x9c7f6b, 0x8a9298, 0xc2b9a8, 0x5f6670, 0xa8624a, 0x7f8f9f, 0x4f6d8c];

  function genBlocks() {
    for (var i = 0; i < 6; i++) for (var j = 0; j < 7; j++) {
      var cx = -300 + 100 * i, cz = -300 + 100 * j;
      var B = { i: i, j: j, cx: cx, cz: cz, park: (cx === PARK.cx && cz === PARK.cz), type: cz === 300 ? 'suburb' : (cz === -300 ? 'industrial' : 'city'), reserve: null, shop: null };
      blocks.push(B);
      // road ring (lane centers, 5m inside the block side of each road)
      var o = 45, pts = [], s, k;
      var corners = [[cx - o, cz - o], [cx + o, cz - o], [cx + o, cz + o], [cx - o, cz + o]];
      for (k = 0; k < 4; k++) {
        var a = corners[k], b = corners[(k + 1) % 4];
        for (s = 0; s < 3; s++) pts.push({ x: a[0] + (b[0] - a[0]) * s / 3, z: a[1] + (b[1] - a[1]) * s / 3 });
      }
      roads.push(pts);
    }
    // Solara Beltway (both directions) + local roads
    roads.push(densify(offsetLine(RING, 5, true), 22));
    roads.push(densify(offsetLine(RING.slice().reverse(), 5, true), 22));
    for (var r = 0; r < localRoads.length; r++) roads.push(uLoop(localRoads[r].pl, localRoads[r].lane));
  }
  function blockAt(cx, cz) { for (var i = 0; i < blocks.length; i++) if (blocks[i].cx === cx && blocks[i].cz === cz) return blocks[i]; return null; }

  function genShops() {
    for (var n = 0; n < SHOPDEF.length; n++) {
      var D = SHOPDEF[n], B = blockAt(D.cx, D.cz); if (!B) continue;
      var Q = quadRect(D.cx, D.cz, D.sx, D.sz), sx = D.sx, zc = D.cz + D.sz * 17.5, yaw = sx > 0 ? Math.PI / 2 : -Math.PI / 2, door, counter;
      B.reserve = Q; B.shop = D;
      if (D.gas) {
        var kx0 = D.cx + sx * 3, kx1 = D.cx + sx * 11, kz0 = D.cz + D.sz * 6, kz1 = D.cz + D.sz * 20;
        var K = { x0: Math.min(kx0, kx1), x1: Math.max(kx0, kx1), z0: Math.min(kz0, kz1), z1: Math.max(kz0, kz1) };
        var kzc = D.cz + D.sz * 13;
        addCollider(K.x0, K.x1, K.z0, K.z1, 4.5, 'building');
        var ccx = D.cx + sx * 22, ccz = D.cz + D.sz * 17.5, st = { def: D, Q: Q, K: K, sx: sx, sz: D.sz, ccx: ccx, ccz: ccz, kzc: kzc };
        for (var px = -1; px <= 1; px += 2) for (var pz = -1; pz <= 1; pz += 2) addCollider(ccx + px * 6 - 0.25, ccx + px * 6 + 0.25, ccz + pz * 8 - 0.25, ccz + pz * 8 + 0.25, 5, 'prop');
        for (var pi = -1; pi <= 1; pi += 2) addCollider(ccx - 0.6, ccx + 0.6, ccz + pi * 4.5 - 1.6, ccz + pi * 4.5 + 1.6, 1.4, 'prop');
        st.pylon = { x: D.cx + sx * 31, z: D.cz + D.sz * 31 };
        addCollider(st.pylon.x - 0.3, st.pylon.x + 0.3, st.pylon.z - 0.3, st.pylon.z + 0.3, 7, 'prop');
        stations.push(st);
        door = { x: D.cx + sx * 13, z: kzc }; counter = { x: D.cx + sx * 11.9, z: kzc, yaw: yaw };
      } else {
        var h = 7 + Math.round(rnd() * 4);
        var SL = { x0: Q.x0, x1: Q.x1, z0: Q.z0, z1: Q.z1, h: h, def: D, sx: sx, zc: zc };
        shopLots.push(SL);
        addCollider(Q.x0, Q.x1, Q.z0, Q.z1, h, 'building');
        door = { x: D.cx + sx * 37, z: zc }; counter = { x: D.cx + sx * 35, z: zc, yaw: yaw };
      }
      shops.push({ id: D.id, type: D.type, name: D.name, nameZh: D.nameZh, door: door, counter: counter, zone: zoneAt(door.x, door.z).id });
      reserved.push(door); reserved.push({ x: counter.x, z: counter.z });
    }
  }

  function genLots(B) {
    var cx = B.cx, cz = B.cz;
    var dist = Math.max(Math.abs(cx), Math.abs(cz));
    var down = clamp(1 - dist / 220, 0, 1);
    var U = 34, p = rnd(), list = [];
    function lot(x0, x1, z0, z1, big) {
      var sh = rr(0, 3);
      x0 += sh * (rnd() < 0.5 ? 1 : 0); x1 -= sh * (rnd() < 0.5 ? 1 : 0);
      z0 += sh * (rnd() < 0.5 ? 1 : 0); z1 -= sh * (rnd() < 0.5 ? 1 : 0);
      var h = 8 + rnd() * 16 + down * down * rnd() * 75;
      if (big) h *= 1.15;
      if (cx === 200 || cx === -300) h = Math.min(h, 10 + rnd() * 14);
      h = Math.round(h * 2) / 2;
      var col = BPAL[Math.floor(rnd() * BPAL.length)];
      if (h > 50) col = [0x5f7a96, 0x6d8aa6, 0x4f6d8c, 0x8a9fb3][Math.floor(rnd() * 4)];
      if (overlap(B.reserve, x0, x1, z0, z1)) return;
      list.push({ x0: x0, x1: x1, z0: z0, z1: z1, h: h, col: col, cx: cx, cz: cz });
    }
    if (B.reserve) p = 0.9;   // force 4 quadrants so the shop quadrant is free
    if (p < 0.25) lot(cx - U, cx + U, cz - U, cz + U, true);
    else if (p < 0.5) { lot(cx - U, cx - 1, cz - U, cz + U); lot(cx + 1, cx + U, cz - U, cz + U); }
    else if (p < 0.75) { lot(cx - U, cx + U, cz - U, cz - 1); lot(cx - U, cx + U, cz + 1, cz + U); }
    else {
      var q = [[cx - U, cx - 1, cz - U, cz - 1], [cx + 1, cx + U, cz - U, cz - 1], [cx - U, cx - 1, cz + 1, cz + U], [cx + 1, cx + U, cz + 1, cz + U]];
      for (var k = 0; k < 4; k++) if (rnd() > 0.12 || B.reserve) lot(q[k][0], q[k][1], q[k][2], q[k][3]);
    }
    for (var m = 0; m < list.length; m++) {
      var L = list[m];
      lots.push(L);
      addCollider(L.x0, L.x1, L.z0, L.z1, L.h, 'building');
    }
  }

  var HOUSECOL = [0xf3e6cf, 0xe9c9a8, 0xcfe3e6, 0xf2d0d8, 0xe2e8c8, 0xffffff, 0xd8c8b0, 0xbfd8f0];
  var ROOFCOL = [0x9a4a32, 0x6a6e78, 0xb5653e, 0x4f5a66, 0x8a5a40];
  // house: body rect, front direction fz (+1/-1 along z), backyard rect
  function addHouse(xc, front, fz, yard) {
    var d = 9, hw = 6.5, z0 = fz > 0 ? front - d : front, z1 = fz > 0 ? front : front + d;
    var H = { x0: xc - hw, x1: xc + hw, z0: z0, z1: z1, h: 4 + Math.round(rnd() * 2) * 1.5, fz: fz, front: front, xc: xc,
      col: HOUSECOL[Math.floor(rnd() * HOUSECOL.length)], roof: ROOFCOL[Math.floor(rnd() * ROOFCOL.length)], yard: yard, pool: rnd() < 0.45, garage: rnd() < 0.6 ? (rnd() < 0.5 ? -1 : 1) : 0 };
    houses.push(H);
    addCollider(H.x0, H.x1, H.z0, H.z1, H.h + 2.5, 'building');
    if (yard && rnd() < 0.5) {
      var tx = xc + (rnd() < 0.5 ? -4.5 : 4.5), tz = (yard.z0 + yard.z1) / 2 + (rnd() - 0.5) * 4;
      if (!H.pool || Math.abs(tx - xc) > 4) { trees.push({ x: tx, z: tz, s: rr(0.7, 1.0), g: rr(0.8, 1.1), t: 0 }); addCollider(tx - 0.45, tx + 0.45, tz - 0.45, tz + 0.45, 4, 'tree'); }
    }
    if (rnd() < 0.5) { var px = xc + (rnd() < 0.5 ? -5 : 5), pz = front + fz * 2.2; palms.push({ x: px, z: pz, s: rr(0.55, 0.75), r: rnd() * 6.28 }); addCollider(px - 0.3, px + 0.3, pz - 0.3, pz + 0.3, 5, 'tree'); }
    return H;
  }
  function genSuburbBlock(B) {
    var cx = B.cx, cz = B.cz;
    for (var s = -1; s <= 1; s += 2) for (var k = -1; k <= 1; k++) {
      var xc = cx + k * 22, front = cz + s * 28;
      var z0 = s < 0 ? front : front - 9, z1 = s < 0 ? front + 9 : front;
      if (overlap(B.reserve, xc - 7, xc + 7, Math.min(z0, cz), Math.max(z1, cz))) continue;
      var yard = s < 0 ? { x0: xc - 9, x1: xc + 9, z0: front + 9, z1: cz - 3 } : { x0: xc - 9, x1: xc + 9, z0: cz + 3, z1: front - 9 };
      addHouse(xc, front, s, yard);
    }
  }
  function genSuburbStrip() {
    for (var k = 0; k <= 20; k++) {
      var xc = -285 + 26 * k;
      if (Math.abs(xc + 300) < 14 || Math.abs(xc - 250) < 14) continue;
      addHouse(xc, 393, 1, { x0: xc - 10, x1: xc + 10, z0: 364, z1: 384 });
      addHouse(xc, 417, -1, { x0: xc - 10, x1: xc + 10, z0: 426, z1: 442 });
    }
  }
  function canalCut(x0, x1) {   // split [x0,x1] around the canal band
    var a = CANAL.x0 - 6, b = CANAL.x1 + 6;
    if (x1 <= a || x0 >= b) return [[x0, x1]];
    var out = [];
    if (x0 < a - 8) out.push([x0, a]);
    if (x1 > b + 8) out.push([b, x1]);
    return out;
  }
  var WHCOL = [0x8c8f93, 0x6f7f8f, 0xa0603c, 0x7d8a70, 0xb0a890, 0x5a6878, 0x9a8c7a];
  var CONTCOL = [0xc0392b, 0x2e86c1, 0x27ae60, 0xe67e22, 0x8e44ad, 0x7f8c8d, 0xd4ac0d, 0x1abc9c, 0xa04000];
  function addWarehouse(x0, x1, z0, z1) {
    if (x1 - x0 < 8) return;
    var W = { x0: x0, x1: x1, z0: z0, z1: z1, h: 8 + Math.round(rnd() * 5), col: WHCOL[Math.floor(rnd() * WHCOL.length)] };
    warehouses.push(W);
    addCollider(x0, x1, z0, z1, W.h + 2, 'building');
  }
  function addStack(x0, z0, alongX) {
    var n = 1 + Math.floor(rnd() * 3), S0 = { x0: x0, z0: z0, x1: x0 + (alongX ? 12.2 : 2.5), z1: z0 + (alongX ? 2.5 : 12.2), n: n, cols: [] };
    for (var i = 0; i < n; i++) S0.cols.push(CONTCOL[Math.floor(rnd() * CONTCOL.length)]);
    stacks.push(S0);
    addCollider(S0.x0, S0.x1, S0.z0, S0.z1, n * 2.6, 'prop');
  }
  function genIndustrialBlock(B) {
    var cx = B.cx, cz = B.cz, halves = [[cz - 34, cz - 3], [cz + 3, cz + 34]];
    for (var h = 0; h < 2; h++) {
      var z0 = halves[h][0], z1 = halves[h][1], segs = canalCut(cx - 34, cx + 34);
      for (var s = 0; s < segs.length; s++) {
        var x0 = segs[s][0], x1 = segs[s][1];
        if (B.reserve && overlap(B.reserve, x0, x1, z0, z1)) {
          if (B.reserve.x0 > x0 + 10) x1 = Math.min(x1, B.reserve.x0 - 2); else x0 = Math.max(x0, B.reserve.x1 + 2);
        }
        if (x1 - x0 < 8) continue;
        if (rnd() < 0.3 && x1 - x0 > 30) {   // container yard
          for (var zz = z0 + 1; zz + 2.5 < z1 - 1; zz += 4.5) for (var xx = x0 + 1; xx + 12.2 < x1 - 1; xx += 14) if (rnd() < 0.75) addStack(xx, zz, true);
        } else addWarehouse(x0, x1, z0, z1);
      }
    }
  }
  function genPort() {
    var spans = [[-336, -259], [-241, 241]], i, k, s;
    for (i = 0; i < spans.length; i++) {
      var parts = canalCut(spans[i][0], spans[i][1]);
      for (k = 0; k < parts.length; k++) {
        var a = parts[k][0], b = parts[k][1], n = Math.max(1, Math.round((b - a) / 50)), w = (b - a) / n;
        for (s = 0; s < n; s++) addWarehouse(a + s * w + 2.5, a + (s + 1) * w - 2.5, -396, -366);
      }
    }
    var CR = [-290, -180, -30, 60, 170];
    for (i = 0; i < CR.length; i++) {
      var xc = CR[i];
      cranes.push({ x: xc });
      for (k = -1; k <= 1; k += 2) {
        addCollider(xc + k * 6 - 0.5, xc + k * 6 + 0.5, -424, -423, 30, 'prop');
        addCollider(xc + k * 6 - 0.5, xc + k * 6 + 0.5, -412, -411, 30, 'prop');
      }
    }
    // quay container stacks
    for (var x = -335; x < 250; x += 14) {
      if (x + 12.2 > CANAL.x0 - 4 && x < CANAL.x1 + 4) continue;
      var nearCrane = false;
      for (i = 0; i < CR.length; i++) if (Math.abs(x + 6 - CR[i]) < 9) nearCrane = true;
      if (!nearCrane && rnd() < 0.7) addStack(x, -420.5, true);
    }
  }
  function genHotels() {
    var segs = [[-340, -260], [-240, -160], [-140, -60], [-40, 40], [60, 140], [160, 240], [260, 340]];
    var NAMES = [20, 21, 22, 3, 12];
    var PAST = [0xa8e6cf, 0xffb3c6, 0xffd3a5, 0xd5b8ff, 0x9ee6f0, 0xfff1a8, 0xf4efe6, 0xffc9de];
    var NEONC = [0xff3fa4, 0x00e5ff, 0xb48aff, 0x5dff9a, 0xffe14a, 0xff7a3c];
    for (var i = 0; i < segs.length; i++) {
      var mid = (segs[i][0] + segs[i][1]) / 2;
      var parts = [[segs[i][0] + 4, mid - 1.5], [mid + 1.5, segs[i][1] - 4]];
      for (var k = 0; k < 2; k++) {
        var z0 = parts[k][0], z1 = parts[k][1];
        var H = { x0: 263, x1: 286, z0: z0, z1: z1, h: 12 + Math.round(rnd() * 5) * 3, col: PAST[Math.floor(rnd() * PAST.length)],
          neon: NEONC[Math.floor(rnd() * NEONC.length)], sign: NAMES[Math.floor(rnd() * NAMES.length)], zc: (z0 + z1) / 2, face: 1 };
        hotels.push(H);
        addCollider(H.x0, H.x1, H.z0, H.z1, H.h, 'building');
      }
    }
    // north beach resorts
    var R = [[264, 300, 372, 398], [264, 300, 410, 438]];
    for (var r = 0; r < R.length; r++) {
      var Hr = { x0: R[r][0], x1: R[r][1], z0: R[r][2], z1: R[r][3], h: 24 + r * 9, col: PAST[(r * 3) % PAST.length], neon: NEONC[r + 1], sign: 22 - r, zc: (R[r][2] + R[r][3]) / 2, face: -1 };
      hotels.push(Hr);
      addCollider(Hr.x0, Hr.x1, Hr.z0, Hr.z1, Hr.h, 'building');
    }
  }
  function hotelShop(hi, def) {
    var H = hotels[hi]; H.shop = def; H.h = Math.max(H.h, 15);
    var door = { x: 288.6, z: H.zc }, counter = { x: 286.9, z: H.zc, yaw: Math.PI / 2 };
    shops.push({ id: def.id, type: def.type, name: def.name, nameZh: def.nameZh, door: door, counter: counter, zone: 'vice_beach' });
    reserved.push(door);
  }
  function genMarina() {
    // clubhouse
    addCollider(266, 292, -418, -392, 8, 'building');
    var spots = [[318, -386, 1], [318, -410, -1], [340, -392, 1], [340, -418, 1], [362, -386, -1], [362, -404, 1], [362, -424, -1], [340, -404, -1], [318, -424, 1]];
    for (var i = 0; i < spots.length; i++) {
      var bx = spots[i][0] + spots[i][2] * 5.2, bz = spots[i][1], s = 0.9 + rnd() * 0.5;
      mboats.push({ x: bx, z: bz, yaw: rnd() < 0.5 ? 0 : Math.PI, s: s, ph: rnd() * 6.28 });
      addCollider(bx - 1.4 * s, bx + 1.4 * s, bz - 4.2 * s, bz + 4.2 * s, 2.5, 'boat');
    }
  }
  function genSwamp() {
    var SZ = [-160, -80, 0, 80, 160], i;
    for (i = 0; i < SZ.length; i++) {
      var zc = SZ[i];
      shacks.push({ x0: -418, x1: -411, z0: zc - 3, z1: zc + 3, zc: zc, col: [0x7a5a3a, 0x8a7050, 0x5f6a58, 0x9a6a48, 0x6a7a80][i] });
      addCollider(-418.5, -410.5, zc - 3.5, zc + 3.5, 5, 'building');
    }
    var tries = 0, n = 0;
    while (n < 150 && tries++ < 3000) {
      var x = rr(-446, -362), z = rr(-440, 440);
      if (x < -424) continue;                                             // keep the river open for boats
      if (Math.abs(x + 398) < 8 && Math.abs(z) < 208) continue;           // dirt road
      if (Math.abs(Math.abs(z) - 200) < 8 && x > -406) continue;         // dirt road connectors
      if (x > -421 && x < -404 && Math.abs(z) < 172 && Math.abs(((z + 200) % 80 + 80) % 80 - 40) < 9) continue; // shacks
      var ok = true;
      for (var k = 0; k < trees.length; k++) { var dx = trees[k].x - x, dz = trees[k].z - z; if (dx * dx + dz * dz < 30) { ok = false; break; } }
      if (!ok) continue;
      var t = rnd() < 0.6 ? 1 : 2;   // 1 cypress, 2 mangrove
      trees.push({ x: x, z: z, s: rr(0.8, 1.3), g: rr(0.75, 1.1), t: t });
      addCollider(x - 0.5, x + 0.5, z - 0.5, z + 0.5, 6, 'tree');
      n++;
    }
  }
  function genSafehouses() {
    // Luna: Neon Beach apartment (hotel segment [-40,40], north half)
    var H = hotels[7]; H.apartment = true;
    safehouses.push({ id: 'lucia_apartment', name: "Luna's Ocean Drive Apartment", nameZh: '露娜的海灘公寓', door: { x: 288.6, z: H.zc }, owner: 'lucia', zone: 'vice_beach' });
    // Jace: Palm Grove house (strip south row, x = -25)
    var J = null;
    for (var i = 0; i < houses.length; i++) if (houses[i].xc === -25 && houses[i].front === 393) J = houses[i];
    if (J) { J.safe = true; safehouses.push({ id: 'jason_house', name: "Jace's Palm Grove House", nameZh: '傑斯的棕櫚林住宅', door: { x: -25, z: 395.6 }, owner: 'jason', zone: 'suburb' }); }
    // Both: Sawgrass Wetlands stilt house
    shacks[2].safe = true;
    safehouses.push({ id: 'sawgrass_stilt', name: 'Sawgrass Wetlands Stilt House', nameZh: '草河高脚屋', door: { x: -407.5, z: 0 }, owner: 'both', zone: 'swamp' });
    for (var s = 0; s < safehouses.length; s++) reserved.push(safehouses[s].door);
  }

  function genPark() {
    var cx = PARK.cx, cz = PARK.cz, tries = 0, n0 = trees.length;
    while (trees.length - n0 < 46 && tries++ < 600) {
      var x = cx + rr(-36, 36), z = cz + rr(-36, 36);
      if (Math.abs(x - cx) < 4 || Math.abs(z - cz) < 4) continue;
      var ok = true;
      for (var k = n0; k < trees.length; k++) {
        var dx = trees[k].x - x, dz = trees[k].z - z;
        if (dx * dx + dz * dz < 36) { ok = false; break; }
      }
      if (!ok) continue;
      trees.push({ x: x, z: z, s: rr(0.8, 1.35), g: rr(0.75, 1.15), t: 0 });
      addCollider(x - 0.5, x + 0.5, z - 0.5, z + 0.5, 4, 'tree');
    }
  }

  function genPalms() {
    // Ocean Drive promenade palms (x=314) + beach clusters
    for (var z = -334; z < 442; z += 11) {
      palms.push({ x: 314, z: z, s: rr(0.95, 1.3), r: rnd() * 6.28 });
      addCollider(313.6, 314.4, z - 0.4, z + 0.4, 7, 'tree');
    }
    for (var k = 0; k < 34; k++) {
      var px = rr(330, 368), pz = rr(-335, 440);
      if (Math.abs(pz - PIER_Z) < 9) continue;
      palms.push({ x: px, z: pz, s: rr(0.85, 1.35), r: rnd() * 6.28 });
      addCollider(px - 0.4, px + 0.4, pz - 0.4, pz + 0.4, 7, 'tree');
    }
    // beach park north of Ocean Drive + marina
    for (k = 0; k < 10; k++) { var bx = rr(268, 306), bz = rr(362, 368) + (k % 2) * 36; palms.push({ x: bx, z: bz, s: rr(0.8, 1.1), r: rnd() * 6.28 }); addCollider(bx - 0.4, bx + 0.4, bz - 0.4, bz + 0.4, 7, 'tree'); }
    for (k = 0; k < 6; k++) { var mx = 302 + k * 13; palms.push({ x: mx, z: -362.5, s: rr(0.8, 1.0), r: rnd() * 6.28 }); addCollider(mx - 0.4, mx + 0.4, -362.9, -362.1, 7, 'tree'); }
    // street palms on city sidewalks (curb side, clear of lamps / signal poles)
    for (var b = 0; b < blocks.length; b++) {
      var B = blocks[b]; if (B.park || B.type === 'industrial') continue;
      for (var q = 0; q < 2; q++) {
        var sd = Math.floor(rnd() * 4), u = (rnd() < 0.5 ? -1 : 1) * (8 + rnd() * 8), qx, qz;
        if (sd === 0) { qx = B.cx + u; qz = B.cz - 39.2; } else if (sd === 1) { qx = B.cx + u; qz = B.cz + 39.2; }
        else if (sd === 2) { qx = B.cx - 39.2; qz = B.cz + u; } else { qx = B.cx + 39.2; qz = B.cz + u; }
        if (isReserved(qx, qz, 4) || isWater(qx, qz)) continue;
        palms.push({ x: qx, z: qz, s: 0.6 + rnd() * 0.2, r: rnd() * 6.28 });
        addCollider(qx - 0.3, qx + 0.3, qz - 0.3, qz + 0.3, 5, 'tree');
      }
    }
  }

  function genLamps() {
    for (var b = 0; b < blocks.length; b++) {
      var B = blocks[b], e = HALF - 2, o = 25;
      var pts = [[B.cx - o, B.cz - e], [B.cx + o, B.cz - e], [B.cx - o, B.cz + e], [B.cx + o, B.cz + e],
        [B.cx - e, B.cz - o], [B.cx - e, B.cz + o], [B.cx + e, B.cz - o], [B.cx + e, B.cz + o]];
      for (var k = 0; k < pts.length; k++) if (!isWater(pts[k][0], pts[k][1])) lamps.push({ x: pts[k][0], z: pts[k][1] });
    }
    for (var z = -328; z < 440; z += 22) lamps.push({ x: 317.5, z: z });          // promenade
    for (var x = -290; x < 250; x += 30) { lamps.push({ x: x, z: 399.4 }); }     // suburb street
    for (x = -240; x < 245; x += 32) if (x < CANAL.x0 - 4 || x > CANAL.x1 + 4) lamps.push({ x: x, z: -398 });   // port road
    for (var zz = -190; zz <= 190; zz += 38) lamps.push({ x: -403.2, z: zz });   // swamp dirt road
  }

  function genRamps() {
    var d = [[-45, -100, 0], [55, 100, Math.PI], [-100, 155, Math.PI / 2], [100, -145, -Math.PI / 2]];
    for (var k = 0; k < d.length; k++) ramps.push({ x: d[k][0], z: d[k][1], yaw: d[k][2], w: 8, l: 12, h: 1.6 });
  }

  function genWalls() {
    addCollider(WALL_X, WALL_X + 60, -HW - 60, HW + 60, 10, 'wall');
    addCollider(-HW - 60, -HW, -HW - 60, HW + 60, 10, 'wall');
    addCollider(-HW - 60, HW + 60, -HW - 60, -HW, 10, 'wall');
    addCollider(-HW - 60, HW + 60, HW, HW + 60, 10, 'wall');
    // causeway + port-road bridge railings, pier railings, lifeguard towers, pier hut
    var cx0 = CANAL.x0 - 2, cx1 = CANAL.x1 + 2;
    addCollider(cx0, cx1, -361.2, -360.6, 1.2, 'rail'); addCollider(cx0, cx1, -333.6, -333, 1.2, 'rail');
    addCollider(cx0, cx1, -411.4, -410.8, 1.2, 'rail'); addCollider(cx0, cx1, -399.2, -398.6, 1.2, 'rail');
    addCollider(380, 428, PIER_Z - 3.1, PIER_Z - 2.8, 1.2, 'rail'); addCollider(380, 428, PIER_Z + 2.8, PIER_Z + 3.1, 1.2, 'rail');
    addCollider(428, 442, PIER_Z - 7.1, PIER_Z - 6.8, 1.2, 'rail'); addCollider(428, 442, PIER_Z + 6.8, PIER_Z + 7.1, 1.2, 'rail');
    addCollider(441.8, 442.1, PIER_Z - 7, PIER_Z + 7, 1.2, 'rail');
    addCollider(431, 437, PIER_Z - 3, PIER_Z + 3, 4, 'building');
    var LG = [-290, -190, -110, 20, 120, 220, 320, 420];
    for (var i = 0; i < LG.length; i++) addCollider(351, 354.4, LG[i] - 1.2, LG[i] + 1.2, 3.5, 'prop');
    world_lifeguards = LG;
  }
  var world_lifeguards = [];

  // sidewalk furniture (hydrants, bins, benches, dumpsters, mailboxes) with small colliders
  function genProps() {
    function add(kind, x, z, bx, bz, hx, hz) {
      if (isReserved(x, z, 5) || isWater(x, z)) return;
      props.push({ k: kind, x: x, z: z, bx: bx, bz: bz });
      addCollider(x - hx, x + hx, z - hz, z + hz, 1, 'prop');
    }
    function put(kind, x, z, bx, bz) {
      // bx,bz = unit direction of the "back" (toward the building)
      var along = Math.abs(bx) > 0 ? 'z' : 'x';
      if (kind === 'hydrant') add(kind, x, z, bx, bz, 0.3, 0.3);
      else if (kind === 'bin') add(kind, x, z, bx, bz, 0.35, 0.35);
      else if (kind === 'mailbox') add(kind, x, z, bx, bz, 0.3, 0.3);
      else if (kind === 'bench') add(kind, x, z, bx, bz, along === 'x' ? 0.9 : 0.4, along === 'x' ? 0.4 : 0.9);
      else add(kind, x, z, bx, bz, along === 'x' ? 1.1 : 0.7, along === 'x' ? 0.7 : 1.1);   // dumpster
    }
    for (var b = 0; b < blocks.length; b++) {
      var B = blocks[b], n, tries = 0, cnt = 0;
      if (B.park) {
        for (n = 0; n < 12 && tries < 80; tries++) {
          var side = Math.floor(prnd() * 4), u = (prnd() < 0.5 ? -1 : 1) * (6 + prnd() * 26), px, pz, bx, bz, ok = true;
          if (side === 0) { px = B.cx + 3.8; pz = B.cz + u; bx = 1; bz = 0; }
          else if (side === 1) { px = B.cx - 3.8; pz = B.cz + u; bx = -1; bz = 0; }
          else if (side === 2) { px = B.cx + u; pz = B.cz + 3.8; bx = 0; bz = 1; }
          else { px = B.cx + u; pz = B.cz - 3.8; bx = 0; bz = -1; }
          for (var t = 0; t < trees.length; t++) { var ddx = trees[t].x - px, ddz = trees[t].z - pz; if (ddx * ddx + ddz * ddz < 9) { ok = false; break; } }
          if (!ok) continue;
          put('bench', px, pz, bx, bz); n++;
        }
        continue;
      }
      while (cnt < (B.type === 'city' ? 7 : 4) && tries++ < 60) {
        var sd = Math.floor(prnd() * 4), uu = (prnd() - 0.5) * 60;
        if (Math.abs(Math.abs(uu) - 25) < 2.6 || Math.abs(uu) > 31) continue;
        var rk = prnd(), kind = rk < 0.2 ? 'hydrant' : rk < 0.5 ? 'bin' : rk < 0.72 ? 'bench' : rk < 0.86 ? 'dumpster' : 'mailbox';
        var off = 36;
        if (sd === 0) put(kind, B.cx + uu, B.cz - off, 0, 1);
        else if (sd === 1) put(kind, B.cx + uu, B.cz + off, 0, -1);
        else if (sd === 2) put(kind, B.cx - off, B.cz + uu, 1, 0);
        else put(kind, B.cx + off, B.cz + uu, -1, 0);
        cnt++;
      }
    }
    // promenade benches (beach side of the palms)
    for (var z = -320; z < 430; z += 33) put('bench', 316.6, z + 5.5, -1, 0);
  }

  function genSidewalkSegs() {
    sidewalkSegs.push({ x0: 311.5, z0: -335, x1: 311.5, z1: 440 });   // Ocean Drive promenade
    sidewalkSegs.push({ x0: 288.4, z0: -336, x1: 288.4, z1: 336 });   // hotel side of Ocean Drive
    sidewalkSegs.push({ x0: 322, z0: -330, x1: 322, z1: 440 });       // boardwalk
    sidewalkSegs.push({ x0: -298, z0: 398.6, x1: 248, z1: 398.6 });   // Palm Grove street
    sidewalkSegs.push({ x0: -298, z0: 411.4, x1: 248, z1: 411.4 });
    sidewalkSegs.push({ x0: -246, z0: -397.6, x1: 246, z1: -397.6 }); // port road
    sidewalkSegs.push({ x0: 303, z0: -365, x1: 378, z1: -365 });      // marina quay
    sidewalkSegs.push({ x0: -405.2, z0: -195, x1: -405.2, z1: 195 }); // swamp road shoulder
    var tot = 0;
    for (var i = 0; i < sidewalkSegs.length; i++) { var s = sidewalkSegs[i]; s.len = Math.abs(s.x1 - s.x0) + Math.abs(s.z1 - s.z0); tot += s.len; s.acc = tot; }
    sidewalkSegs.total = tot;
  }

  genBlocks();
  genShops();
  genHotels();
  hotelShop(9, { id: 'mart_beach', type: 'convenience', name: '24/7 Mart Ocean Dr', nameZh: '24/7 超商 海濱大道', sign: 17 });
  hotelShop(5, { id: 'threads_beach', type: 'clothes', name: 'Threads Neon Beach', nameZh: '霓虹灣海灘服飾', sign: 19 });
  for (var bq = 0; bq < blocks.length; bq++) {
    var BB = blocks[bq];
    if (BB.park) continue;
    if (BB.type === 'suburb') genSuburbBlock(BB);
    else if (BB.type === 'industrial') genIndustrialBlock(BB);
    else genLots(BB);
  }
  genSuburbStrip(); genPort(); genMarina(); genSwamp(); genSafehouses();
  var SPAWN = { x: 311.6, z: 13, yaw: -Math.PI / 2 };   // Ocean Drive promenade, facing the neon hotels
  reserved.push(SPAWN);
  genPark(); genPalms(); genLamps(); genRamps(); genWalls(); genProps(); genSidewalkSegs();

  // ---------- spatial grid ----------
  var CELL = 20, GORG = -520, GN = 52, grid = {};
  function gi(v) { return clamp(Math.floor((v - GORG) / CELL), 0, GN - 1); }
  (function buildGrid() {
    for (var n = 0; n < colliders.length; n++) {
      var c = colliders[n];
      for (var gx = gi(c.minX); gx <= gi(c.maxX); gx++) for (var gz = gi(c.minZ); gz <= gi(c.maxZ); gz++) {
        var key = gx * 100 + gz;
        (grid[key] || (grid[key] = [])).push(c);
      }
    }
  })();

  function collide(x, z, r) {
    var best = null, bp = 0;
    r = r || 0.5;
    for (var gx = gi(x - r); gx <= gi(x + r); gx++) for (var gz = gi(z - r); gz <= gi(z + r); gz++) {
      var cell = grid[gx * 100 + gz];
      if (!cell) continue;
      for (var n = 0; n < cell.length; n++) {
        var c = cell[n];
        var px = x < c.minX ? c.minX : (x > c.maxX ? c.maxX : x);
        var pz = z < c.minZ ? c.minZ : (z > c.maxZ ? c.maxZ : z);
        var dx = x - px, dz = z - pz, d2 = dx * dx + dz * dz, nx, nz, pen;
        if (d2 >= r * r) continue;
        if (d2 > 1e-8) { var d = Math.sqrt(d2); nx = dx / d; nz = dz / d; pen = r - d; }
        else { // center inside box: exit through nearest face
          var l = x - c.minX, rt = c.maxX - x, t = z - c.minZ, bt = c.maxZ - z, m = Math.min(l, rt, t, bt);
          nx = 0; nz = 0;
          if (m === l) { nx = -1; pen = l + r; } else if (m === rt) { nx = 1; pen = rt + r; }
          else if (m === t) { nz = -1; pen = t + r; } else { nz = 1; pen = bt + r; }
        }
        if (pen > bp) { bp = pen; best = { x: x + nx * pen, z: z + nz * pen, nx: nx, nz: nz, pen: pen }; }
      }
    }
    return best;
  }

  function randomRoadPoint() {
    var loop = roads[Math.floor(srnd() * roads.length)];
    var i = Math.floor(srnd() * loop.length), a = loop[i], b = loop[(i + 1) % loop.length], t = srnd();
    return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, yaw: Math.atan2(b.x - a.x, b.z - a.z) };
  }
  function blockSidewalkPoint() {
    var B = blocks[Math.floor(srnd() * blocks.length)], side = Math.floor(srnd() * 4), e = HALF - 2, u = -36 + srnd() * 72;
    if (side === 0) return { x: B.cx + u, z: B.cz - e };
    if (side === 1) return { x: B.cx + u, z: B.cz + e };
    if (side === 2) return { x: B.cx - e, z: B.cz + u };
    return { x: B.cx + e, z: B.cz + u };
  }
  function segSidewalkPoint() {
    var t = srnd() * sidewalkSegs.total, s = sidewalkSegs[0];
    for (var i = 0; i < sidewalkSegs.length; i++) if (t <= sidewalkSegs[i].acc) { s = sidewalkSegs[i]; break; }
    var f = srnd();
    return { x: s.x0 + (s.x1 - s.x0) * f, z: s.z0 + (s.z1 - s.z0) * f };
  }
  function randomSidewalkPoint() {
    var p;
    for (var k = 0; k < 12; k++) {
      p = srnd() < 0.3 ? segSidewalkPoint() : blockSidewalkPoint();
      if (!isWater(p.x, p.z) && !collide(p.x, p.z, 0.45)) return p;
    }
    return { x: SPAWN.x, z: SPAWN.z };
  }
  function groundHeight(x, z) {
    for (var k = 0; k < ramps.length; k++) {
      var R = ramps[k], dx = x - R.x, dz = z - R.z, s = Math.sin(R.yaw), c = Math.cos(R.yaw);
      var lx = dx * c - dz * s, lz = dx * s + dz * c; // local: forward = +lz
      if (Math.abs(lx) <= R.w / 2 && lz >= -R.l / 2 && lz <= R.l / 2) return (lz + R.l / 2) / R.l * R.h;
    }
    if (x > 300) { var D = deckAt(x, z); if (D) return D.h; }
    return 0;
  }
  function surfaceHeight(x, z) {
    var h = groundHeight(x, z);
    if (h > 0.12 || isWater(x, z)) return h;
    var sy = h, i, k;
    if (x >= 318 && x <= 326 && z >= -360 && z <= 445) sy = Math.max(sy, 0.105);
    if (z >= NS_Z0 && z <= NS_Z1) {
      for (i = 0; i < XL.length; i++) if (Math.abs(x - XL[i]) <= RH) { sy = Math.max(sy, 0.112); break; }
    }
    if (sy < 0.112 && x >= EW_X0 && x <= EW_X1) {
      for (i = 0; i < ZL.length; i++) if (Math.abs(z - ZL[i]) <= RH) { sy = Math.max(sy, 0.112); break; }
    }
    for (i = 0; i < blocks.length; i++) {
      var B = blocks[i];
      if (x >= B.cx - HALF && x <= B.cx + HALF && z >= B.cz - HALF && z <= B.cz + HALF) {
        sy = Math.max(sy, B.park ? 0.092 : 0.078);
        break;
      }
    }
    if (x >= 260 && x <= 290) {
      for (i = 0; i < VSEG.length; i++) if (z >= VSEG[i][0] && z <= VSEG[i][1]) { sy = Math.max(sy, 0.064); break; }
    }
    if (x >= 310 && x <= 318 && z >= -360 && z <= 445) sy = Math.max(sy, 0.078);
    if ((x >= 260 && x <= 310 && z >= 360 && z <= 368) ||
        (x >= 300 && x <= SHORE_X && z >= -368 && z <= -360) ||
        (x >= -345 && x <= 300 && z >= -425 && z <= -411) ||
        (x >= 255 && x <= 300 && z >= -425 && z <= -360)) sy = Math.max(sy, 0.064);
    for (i = 0; i < stations.length; i++) {
      var Q = stations[i].Q;
      if (x >= Q.x0 && x <= Q.x1 && z >= Q.z0 && z <= Q.z1) { sy = Math.max(sy, 0.072); break; }
    }
    for (i = 0; i < localRoads.length; i++) {
      var LR = localRoads[i], hw = LR.hw, ly = LR.kind === 'dirt' ? 0.05 : 0.102;
      for (k = 0; k < LR.pl.length - 1; k++) {
        var pa = LR.pl[k], pb = LR.pl[k + 1];
        if (x >= Math.min(pa.x, pb.x) - hw && x <= Math.max(pa.x, pb.x) + hw &&
            z >= Math.min(pa.z, pb.z) - hw && z <= Math.max(pa.z, pb.z) + hw) {
          sy = Math.max(sy, ly);
          break;
        }
      }
    }
    return sy;
  }

  // Walkable mesh tops, excluding paint, grout and blob-shadow clearance.
  function visualSurfaceHeight(x, z) {
    var h = groundHeight(x, z), i, k;
    if (h >= 0.1 || isWater(x, z)) return h;
    if (x >= 318 && x <= 326 && z >= -360 && z <= 445) return Math.max(h, 0.09);
    for (i = 0; i < stations.length; i++) if (inR(stations[i].Q, x, z)) return Math.max(h, 0.068);
    if (z >= 260) for (i = 0; i < houses.length; i++) {
      var yard = houses[i].yard;
      if (!yard || !inR(yard, x, z)) continue;
      if (houses[i].pool) {
        var dx = Math.abs(x - (yard.x0 + yard.x1) / 2), dz = Math.abs(z - (yard.z0 + yard.z1) / 2);
        if (dx < 3.5 && dz < 2) { h = Math.max(h, 0.05); break; }
        if (dx <= 4 && dz <= 2.5) return Math.max(h, 0.1);
      }
      return Math.max(h, 0.065);
    }
    for (i = 0; i < blocks.length; i++) {
      var B = blocks[i], bx = Math.abs(x - B.cx), bz = Math.abs(z - B.cz);
      if (bx <= HALF && bz <= HALF) return Math.max(h, B.park && (bx <= 2.5 || bz <= 2.5) ? 0.09 : 0.06);
    }
    if (x >= 260 && x <= 290) {
      for (i = 0; i < VSEG.length; i++) if (z >= VSEG[i][0] && z <= VSEG[i][1]) return Math.max(h, 0.06);
    }
    if ((x >= 310 && x <= 318 && z >= -360 && z <= 445) ||
        (x >= 260 && x <= 310 && z >= 360 && z <= 368) ||
        (x >= 300 && x <= SHORE_X && z >= -368 && z <= -360) ||
        (x >= -345 && x <= 300 && z >= -425 && z <= -411)) return Math.max(h, 0.06);
    if (x >= 255 && x <= 300 && z >= -425 && z <= -360) return Math.max(h, 0.055);
    if (z >= NS_Z0 && z <= NS_Z1) {
      for (i = 0; i < XL.length; i++) if (Math.abs(x - XL[i]) <= RH) return Math.max(h, 0.05);
    }
    if (x >= EW_X0 && x <= EW_X1) {
      for (i = 0; i < ZL.length; i++) if (Math.abs(z - ZL[i]) <= RH) return Math.max(h, 0.05);
    }
    for (i = 0; i < localRoads.length; i++) {
      var LR = localRoads[i], hw = LR.hw;
      for (k = 1; k < LR.pl.length; k++) {
        var a = LR.pl[k - 1], b = LR.pl[k];
        if (x >= Math.min(a.x, b.x) - hw && x <= Math.max(a.x, b.x) + hw &&
            z >= Math.min(a.z, b.z) - hw && z <= Math.max(a.z, b.z) + hw) return Math.max(h, 0.045);
      }
    }
    return h;
  }

  // ---------- traffic light logic (visual only) ----------
  var TL_CYC = 17;
  var tlOut = { ns: 2, ew: 2 };
  // states: 0 green, 1 yellow, 2 red
  function tlStates(t, off) {
    var c = (t + off) % TL_CYC;
    if (c < 6) { tlOut.ns = 0; tlOut.ew = 2; }
    else if (c < 7.5) { tlOut.ns = 1; tlOut.ew = 2; }
    else if (c < 8.5) { tlOut.ns = 2; tlOut.ew = 2; }
    else if (c < 14.5) { tlOut.ns = 2; tlOut.ew = 0; }
    else if (c < 16) { tlOut.ns = 2; tlOut.ew = 1; }
    else { tlOut.ns = 2; tlOut.ew = 2; }
    return tlOut;
  }
  function tlOffset(i, k) { return (i * 2.3 + k * 3.7) % TL_CYC; }
  function nearestIdx(arr, v) { var b = 0, bd = 1e9; for (var i = 0; i < arr.length; i++) { var d = Math.abs(arr[i] - v); if (d < bd) { bd = d; b = i; } } return b; }
  var worldTime = 0;
  function trafficState(x, z) {
    // ns = state for traffic moving along z (north/south), ew = along x
    return tlStates(worldTime, tlOffset(nearestIdx(XL, x), nearestIdx(ZL, z)));
  }

  var world = {
    size: SIZE,
    bounds: { minX: -HW, maxX: HW, minZ: -HW, maxZ: HW },
    colliders: colliders,
    roads: roads,
    blocks: blocks,
    ramps: ramps,
    props: props,
    zones: zones,
    zoneAt: zoneAt,
    isWater: isWater,
    waterLevel: WATER_Y,
    waterRects: waterRects,
    waterCircles: waterCircles,
    decks: decks,
    shops: shops,
    safehouses: safehouses,
    sidewalkSegs: sidewalkSegs,
    spawnPoints: {
      player: { x: SPAWN.x, z: SPAWN.z, yaw: SPAWN.yaw },
      marinaBoats: [{ x: 330, z: -440 + 10, yaw: Math.PI }, { x: 352, z: -438, yaw: Math.PI }, { x: 400, z: -380, yaw: Math.PI / 2 }],
      swampBoats: [{ x: -435, z: -60, yaw: 0 }, { x: -435, z: 120, yaw: Math.PI }]
    },
    collide: collide,
    randomRoadPoint: randomRoadPoint,
    randomSidewalkPoint: randomSidewalkPoint,
    groundHeight: groundHeight,
    surfaceHeight: surfaceHeight,
    visualSurfaceHeight: visualSurfaceHeight,
    trafficState: trafficState,
    nightFactor: 0,
    sunDir: { x: 0, y: 1, z: 0 },
    beachX: BEACH_X,
    shoreX: SHORE_X
  };
  Game.world = world;
  if (Game.state && !Game.state.weather) Game.state.weather = { rain: 0 };

  // ---------- weather ----------
  var rainTarget = 0, rainTimer = 45 + Math.random() * 60, rainHold = 0, lastRainEmit = 0;
  function emitRain() {
    var w = Game.state.weather;
    lastRainEmit = w.rain;
    if (Game.emit) Game.emit('rainChanged', { rain: w.rain });
  }
  function setRain(x) {
    if (!Game.state) return;
    var w = Game.state.weather || (Game.state.weather = { rain: 0 });
    x = clamp(+x || 0, 0, 1);
    w.rain = x; rainTarget = x; rainHold = 90;
    emitRain();
  }
  world.setRain = setRain;
  function updateWeather(dt) {
    var w = Game.state.weather;
    if (!w) w = Game.state.weather = { rain: 0 };
    if (rainHold > 0) rainHold -= dt;
    else {
      rainTimer -= dt;
      if (rainTimer <= 0) {
        rainTimer = 50 + Math.random() * 90;
        rainTarget = Math.random() < 0.4 ? 0.25 + Math.random() * 0.75 : 0;
      }
    }
    var diff = rainTarget - w.rain, step = dt * 0.02;
    if (Math.abs(diff) <= step) w.rain = rainTarget; else w.rain += diff > 0 ? step : -step;
    if (Math.abs(w.rain - lastRainEmit) >= 0.04 || (w.rain === 0 && lastRainEmit !== 0) || (w.rain === 1 && lastRainEmit !== 1)) emitRain();
  }

  // ---------- geometry builder ----------
  function Builder(scale) { this.p = []; this.n = []; this.u = []; this.c = []; this.du = 0; this.dv = 0; this.uvScale = scale || 12; this.projectUV = !!scale; }
  Builder.prototype.quad = function (a, b, c, d, nrm, uv, col) {
    var idx = [a, b, c, a, c, d], ui = [0, 1, 2, 0, 2, 3];
    for (var k = 0; k < 6; k++) {
      var v = idx[k];
      this.p.push(v[0], v[1], v[2]); this.n.push(nrm[0], nrm[1], nrm[2]);
      this.c.push(col[0], col[1], col[2]);
      if (uv) { var t = uv[ui[k]]; this.u.push(t[0], t[1]); } else if (this.projectUV) {
        this.u.push((nrm[0] ? v[2] : v[0]) / this.uvScale, (nrm[1] ? v[2] : v[1]) / this.uvScale);
      } else this.u.push(this.du, this.dv);
    }
  };
  Builder.prototype.tri = function (a, b, c, nrm, col) {
    var v = [a, b, c];
    for (var k = 0; k < 3; k++) {
      this.p.push(v[k][0], v[k][1], v[k][2]); this.n.push(nrm[0], nrm[1], nrm[2]);
      this.c.push(col[0], col[1], col[2]); this.u.push(this.du, this.dv);
    }
  };
  Builder.prototype.flat = function (x0, z0, x1, z1, y, col) {
    var s = this.uvScale || 12;
    this.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], [0, 1, 0],
      [[x0 / s, z1 / s], [x1 / s, z1 / s], [x1 / s, z0 / s], [x0 / s, z0 / s]], col);
  };
  Builder.prototype.flatRot = function (cx, cz, hw, hl, yaw, y, col) {
    var s = Math.sin(yaw), c = Math.cos(yaw), sc = this.uvScale || 12;
    function pt(lx, lz) { return [cx + lx * c + lz * s, y, cz - lx * s + lz * c]; }
    var a = pt(-hw, hl), b = pt(hw, hl), d = pt(hw, -hl), e = pt(-hw, -hl);
    this.quad(a, b, d, e, [0, 1, 0],
      [[a[0] / sc, a[2] / sc], [b[0] / sc, b[2] / sc], [d[0] / sc, d[2] / sc], [e[0] / sc, e[2] / sc]], col);
  };
  Builder.prototype.box = function (x0, y0, z0, x1, y1, z1, col, win) {
    var ou = 0, ov = 0, SC = (typeof win === 'number') ? win : 28;
    if (win) { ou = drnd(); ov = drnd(); }
    function uvs(len, h) {
      if (!win) return null;
      var a = len / SC + ou, b = h / SC + ov;
      return [[ou, ov], [a, ov], [a, b], [ou, b]];
    }
    var h = y1 - y0, lx = x1 - x0, lz = z1 - z0;
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], uvs(lx, h), col);
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], uvs(lx, h), col);
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], uvs(lz, h), col);
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], uvs(lz, h), col);
    if (y0 <= 0.15 && (win || this.facade)) {
      if (!this.wallBases) this.wallBases = [];
      for (var i = this.c.length - 72; i < this.c.length; i += 3) {
        if (this.p[i + 1] === y0) this.wallBases.push(i);
      }
    }
    var rc = [col[0] * 0.8, col[1] * 0.8, col[2] * 0.8], rt = win ? [[0.004, 0.004], [0.004, 0.004], [0.004, 0.004], [0.004, 0.004]] : null;
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], rt, this.projectUV ? col : rc);
  };
  // vertical prism / cone (r2 = top radius, 0 -> cone)
  Builder.prototype.cyl = function (cx, y0, cz, r, h, seg, col, r2) {
    if (r2 === undefined) r2 = r;
    var k, a0, a1, m, nx, nz, ny = (r - r2) / h;
    for (k = 0; k < seg; k++) {
      a0 = k / seg * 6.28319; a1 = (k + 1) / seg * 6.28319; m = (a0 + a1) / 2;
      var nl = Math.sqrt(1 + ny * ny); nx = Math.cos(m) / nl; nz = Math.sin(m) / nl;
      this.quad([cx + r * Math.cos(a1), y0, cz + r * Math.sin(a1)], [cx + r * Math.cos(a0), y0, cz + r * Math.sin(a0)],
        [cx + r2 * Math.cos(a0), y0 + h, cz + r2 * Math.sin(a0)], [cx + r2 * Math.cos(a1), y0 + h, cz + r2 * Math.sin(a1)],
        [nx, ny / nl, nz], null, col);
      if (r2 > 0.001) this.tri([cx, y0 + h, cz], [cx + r2 * Math.cos(a1), y0 + h, cz + r2 * Math.sin(a1)], [cx + r2 * Math.cos(a0), y0 + h, cz + r2 * Math.sin(a0)], [0, 1, 0], mulc(col, 1.1));
    }
  };
  Builder.prototype.build = function (linearize) {
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.p), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.n), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.u), 2));
    g.setAttribute('uv2', g.getAttribute('uv'));
    if (linearize) for (var i = 0; i < this.c.length; i++) this.c[i] = s2l(this.c[i]);
    // Apply contact shading after conversion so the multiplier is linear on both facades.
    if (this.wallBases) for (var k = 0; k < this.wallBases.length; k++) {
      for (var j = 0; j < 3; j++) this.c[this.wallBases[k] + j] *= 0.72;
    }
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.c), 3));
    g.computeBoundingSphere();
    return g;
  };

  // ---------- textures ----------
  function texAniso() {
    return Math.min(8, (Game.renderer && Game.renderer.capabilities && Game.renderer.capabilities.getMaxAnisotropy) ? Game.renderer.capabilities.getMaxAnisotropy() : 4);
  }
  function mkTex(canvas, repeat) {
    var t = new THREE.CanvasTexture(canvas);
    if (repeat !== false) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = Math.min(4, texAniso());
    return t;
  }
  function mkNoiseGrid(n) {
    var g = new Float32Array(n * n);
    for (var i = 0; i < g.length; i++) g[i] = drnd();
    return g;
  }
  function sampleNoise(g, n, x, y) {
    var mask = n - 1, xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    var x0 = xi & mask, x1 = (xi + 1) & mask, y0 = (yi & mask) * n, y1 = ((yi + 1) & mask) * n;
    var a = g[y0 + x0] + (g[y0 + x1] - g[y0 + x0]) * fx;
    var b = g[y1 + x0] + (g[y1 + x1] - g[y1 + x0]) * fx;
    return a + (b - a) * fy;
  }
  function assetUrl(rel) {
    var e = typeof window !== 'undefined' && window.__GTA_EMBEDDED_ASSETS__;
    return (e && e[rel]) ? e[rel] : rel;
  }
  function s2l(v) { return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
  function standard(options, normal, scale) {
    var mat = new THREE.MeshStandardMaterial(options);
    if (typeof options.color === 'number') mat.color.convertSRGBToLinear();
    normal = normal || 1;
    mat.normalScale.set(normal, normal);
    S.envMats.push([mat, scale || 1, normal, mat.bumpScale]);
    return mat;
  }
  function sampling(t, color, asphalt) {
    if (color && THREE.sRGBEncoding !== undefined) t.encoding = THREE.sRGBEncoding;
    else t.encoding = THREE.LinearEncoding;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.generateMipmaps = true;
    t.anisotropy = Math.min(asphalt ? 8 : 4, texAniso());
    t.needsUpdate = true;
    return t;
  }
  function loadSurface(name, materials, facade) {
    if (typeof document === 'undefined' || !THREE.TextureLoader) return;
    var maps = {}, loader;
    try { loader = new THREE.TextureLoader(); } catch (err) { return; }
    var files = { map: 'diff', normalMap: 'nor_gl', roughnessMap: 'rough' };
    if (!facade && name !== 'bark') files.aoMap = 'ao';
    var pending = Object.keys(files).length;
    function failed() { pending = -1; } // keep the complete procedural set
    Object.keys(files).forEach(function (key) {
      try {
        loader.load(assetUrl('assets/textures/' + name + '/' + files[key] + '.jpg'), function (t) {
          if (pending < 0) return;
          maps[key] = sampling(t, key === 'map', name === 'asphalt');
          if (--pending) return;
          if (facade) {
            try { maps = brickWalls(facade, maps); } catch (err) { return; }
          }
          materials.forEach(function (mat) {
            Object.assign(mat, maps);
            mat.bumpMap = null;
            mat.color.setHex(0xffffff);
            mat.needsUpdate = true;
          });
        }, undefined, failed);
      } catch (err) { failed(); }
    });
  }
  function makeMacro() {
    if (typeof document === 'undefined') return null;
    var canvas = document.createElement('canvas'), random = mkRng(739);
    canvas.width = canvas.height = 256;
    var ctx = canvas.getContext('2d'), pixels = ctx.createImageData(256, 256), grid = new Float32Array(64);
    for (var i = 0; i < 32; i++) { grid[i] = random(); grid[i + 32] = 1 - grid[i]; }
    for (var y = 0; y < 256; y++) for (var x = 0; x < 256; x++) {
      var p = (y * 256 + x) * 4;
      pixels.data[p] = pixels.data[p + 1] = pixels.data[p + 2] = 255 * sampleNoise(grid, 8, x / 32, y / 32);
      pixels.data[p + 3] = 255;
    }
    ctx.putImageData(pixels, 0, 0);
    return sampling(mkTex(canvas), false);
  }
  function varyGround(mat, macro) {
    mat.onBeforeCompile = function (s) {
      s.uniforms.uMacro = { value: macro };
      s.vertexShader = 'varying vec2 vCityXZ;\n' + s.vertexShader.replace(
        '#include <project_vertex>', '#include <project_vertex>\nvCityXZ=(modelMatrix*vec4(transformed,1.0)).xz;');
      s.fragmentShader = 'varying vec2 vCityXZ;\nuniform sampler2D uMacro;\n' +
        s.fragmentShader.replace('#include <map_fragment>', [
          '#include <map_fragment>',
          'float a=texture2D(uMacro,vCityXZ/37.0).r;',
          'float b=texture2D(uMacro,vCityXZ/91.0+vec2(0.31,0.73)).r;',
          'diffuseColor.rgb*=1.0+0.16*(a-0.5)+0.08*(b-0.5);'
        ].join('\n'));
    };
    mat.customProgramCacheKey = function () { return 'city-ground-macro-r128-v1'; };
    mat.needsUpdate = true;
  }
  function loadEnvironment(scene, renderer) {
    if (!renderer || !THREE.RGBELoader || !THREE.PMREMGenerator) return;
    function onHdrErr(err) { console.warn('World HDR unavailable', err); }
    function onHdrLoaded(hdrTex) {
      var pm, next;
      try {
        pm = new THREE.PMREMGenerator(renderer);
        pm.compileEquirectangularShader();
        next = pm.fromEquirectangular(hdrTex);
      } catch (err) { onHdrErr(err); return; }
      finally { hdrTex.dispose(); if (pm) pm.dispose(); }
      var old = S.envRT;
      scene.environment = next.texture;
      S.envRT = next;
      if (old) old.dispose();
      applyTime(Game.state.timeOfDay);
      if (Game.emit) Game.emit('environmentReady', { texture: next.texture });
    }
    try {
      var loader = new THREE.RGBELoader(), hdrUrl = assetUrl('assets/hdri/urban_street_01_1k.hdr');
      if (hdrUrl.indexOf('data:') !== 0) {
        loader.load(hdrUrl, onHdrLoaded, undefined, onHdrErr);
        return;
      }
      var raw = atob(hdrUrl.slice(hdrUrl.indexOf(',') + 1)), bytes = new Uint8Array(raw.length);
      for (var i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      var d = loader.parse(bytes.buffer);
      var tex = new THREE.DataTexture(d.data, d.width, d.height, d.format, d.type);
      tex.encoding = THREE.RGBEEncoding;
      tex.minFilter = tex.magFilter = THREE.NearestFilter;
      tex.generateMipmaps = false; tex.flipY = true; tex.needsUpdate = true;
      onHdrLoaded(tex);
    } catch (err) { onHdrErr(err); }
  }

  function facadeNormal(height, size) {
    var ctx = height.getContext('2d'), src = ctx.getImageData(0, 0, size, size).data;
    var image = ctx.createImageData(size, size), out = image.data, mask = size - 1;
    function h(x, y) { return src[((y & mask) * size + (x & mask)) * 4]; }
    for (var y = 0; y < size; y++) for (var x = 0; x < size; x++) {
      var tl = h(x-1,y-1), tr = h(x+1,y-1), bl = h(x-1,y+1), br = h(x+1,y+1);
      // Canvas rows descend, OpenGL V ascends.
      var dx = tl + bl - tr - br + 2 * (h(x-1,y) - h(x+1,y));
      var dy = bl + br - tl - tr + 2 * (h(x,y+1) - h(x,y-1));
      var f = 127.5 / Math.sqrt(dx*dx + dy*dy + 256*256), p = (y*size+x)*4;
      out[p] = 127.5 + dx*f; out[p+1] = 127.5 + dy*f; out[p+2] = 127.5 + 256*f; out[p+3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    return sampling(mkTex(height), false);
  }
  function brickWalls(facade, photos) {
    var result = {};
    Object.keys(photos).forEach(function (key) {
      var canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1024;
      var ctx = canvas.getContext('2d');
      ctx.drawImage(facade[key].image, 0, 0);
      ctx.beginPath(); ctx.rect(0, 0, 1024, 1024);
      for (var y = 0; y < 1024; y += 128) for (var x = 0; x < 1024; x += 128)
        ctx.rect(x + 14, y + 14, 100, 108);
      ctx.clip('evenodd');
      for (y = 0; y < 1024; y += 256) for (x = 0; x < 1024; x += 256)
        ctx.drawImage(photos[key].image, x, y, 256, 256);
      result[key] = sampling(mkTex(canvas), key === 'map');
    });
    return result;
  }
  function makeWindowTextures() {
    if (typeof document === 'undefined') return {};
    var S = 1024, N = 8, cs = S / N, i, j, k;
    var cd = document.createElement('canvas'), ce = document.createElement('canvas'), cb = document.createElement('canvas');
    cd.width = cd.height = ce.width = ce.height = cb.width = cb.height = S;
    var d = cd.getContext('2d'), e = ce.getContext('2d'), b = cb.getContext('2d');
    d.fillStyle = '#f0f1f3'; d.fillRect(0, 0, S, S);
    var cr = document.createElement('canvas');
    cr.width = cr.height = S;
    var rough = cr.getContext('2d');
    rough.fillStyle = '#dbdbdb'; rough.fillRect(0, 0, S, S);
    e.fillStyle = '#000000'; e.fillRect(0, 0, S, S);
    b.fillStyle = '#b8b8b8'; b.fillRect(0, 0, S, S);

    // tileable 128x128 concrete/stucco mineral grain stamped across diffuse + bump
    var gn = 128, gc = document.createElement('canvas'), gcb = document.createElement('canvas');
    gc.width = gc.height = gcb.width = gcb.height = gn;
    var gx = gc.getContext('2d'), gxb = gcb.getContext('2d');
    var idD = gx.createImageData(gn, gn), idB = gxb.createImageData(gn, gn);
    var n16 = mkNoiseGrid(16), n64 = mkNoiseGrid(64), dd = idD.data, db = idB.data;
    for (j = 0; j < gn; j++) for (i = 0; i < gn; i++) {
      var nv = sampleNoise(n16, 16, i / 8, j / 8) * 0.5 + sampleNoise(n64, 64, i / 2, j / 2) * 0.32 + drnd() * 0.18;
      var dv = clamp(Math.round(240 + (nv - 0.5) * 24), 224, 254);
      var bv = clamp(Math.round(184 + (nv - 0.5) * 44), 148, 220);
      var idx = (j * gn + i) * 4;
      dd[idx] = dv; dd[idx + 1] = dv; dd[idx + 2] = Math.min(255, dv + 1); dd[idx + 3] = 255;
      db[idx] = bv; db[idx + 1] = bv; db[idx + 2] = bv; db[idx + 3] = 255;
    }
    gx.putImageData(idD, 0, 0); gxb.putImageData(idB, 0, 0);
    d.fillStyle = d.createPattern(gc, 'repeat'); d.fillRect(0, 0, S, S);
    b.fillStyle = b.createPattern(gcb, 'repeat'); b.fillRect(0, 0, S, S);

    // precast concrete panel seams & horizontal floor ledges (inset from y=0/S so UV 0,0 roofs stay neutral)
    for (j = 0; j < N; j++) {
      var fy = j * cs + 5;
      d.fillStyle = 'rgba(255,255,252,0.55)'; d.fillRect(0, fy, S, 4);
      d.fillStyle = 'rgba(52,58,68,0.16)'; d.fillRect(0, fy + 4, S, 3);
      d.fillStyle = 'rgba(42,48,58,0.08)'; d.fillRect(0, fy + 7, S, 5);
      b.fillStyle = '#e8e8e8'; b.fillRect(0, fy, S, 4);
      b.fillStyle = '#6c6c6c'; b.fillRect(0, fy + 4, S, 3);
      for (i = 0; i < N; i++) {
        var px = i * cs + 4;
        var shift = (drnd() - 0.5) * 0.055;
        d.fillStyle = shift > 0 ? 'rgba(255,255,255,' + shift.toFixed(3) + ')' : 'rgba(20,26,34,' + (-shift).toFixed(3) + ')';
        d.fillRect(px + 2, fy + 8, cs - 4, cs - 12);
        d.fillStyle = 'rgba(48,54,64,0.14)'; d.fillRect(px, fy + 7, 2, cs - 7);
        b.fillStyle = '#808080'; b.fillRect(px, fy + 7, 2, cs - 7);
      }
    }

    var warm = ['#ffd98a', '#ffe9b0', '#ffc86a', '#ffb454', '#fff3d0', '#ffcf9a'];
    var cool = ['#bfe3ff', '#d8f0ff', '#a8d8ff', '#e6f6ff'];
    var odd = ['#ff9fd0', '#9fffd0', '#c0a0ff', '#8fb8ff'];
    for (j = 0; j < N; j++) {
      var office = drnd() < 0.3, rowBias = drnd();
      for (i = 0; i < N; i++) {
        var on = office ? drnd() < 0.62 : drnd() < (0.3 + rowBias * 0.4);
        var x = i * cs + 22, y = j * cs + 22, w = cs - 44, h = cs - 42;
        // under-sill weathering streaks
        for (k = 0; k < 5; k++) {
          var sx = x - 2 + (k === 0 ? 1 : (k === 4 ? w + 1 : drnd() * w));
          var sh = 10 + drnd() * 18;
          var wg = d.createLinearGradient(0, y + h + 8, 0, y + h + 8 + sh);
          wg.addColorStop(0, 'rgba(38,44,52,' + (0.06 + drnd() * 0.08).toFixed(3) + ')');
          wg.addColorStop(1, 'rgba(38,44,52,0)');
          d.fillStyle = wg; d.fillRect(sx - 1.5, y + h + 8, 3 + drnd() * 3, sh);
        }
        // beveled window frame
        d.fillStyle = '#5a606a'; d.fillRect(x - 6, y - 6, w + 12, h + 12);
        d.fillStyle = '#9aa2ae'; d.fillRect(x - 6, y - 6, w + 12, 2); d.fillRect(x - 6, y - 6, 2, h + 12);
        d.fillStyle = '#383d46'; d.fillRect(x - 4, y - 4, w + 8, h + 8);
        b.fillStyle = '#888888'; b.fillRect(x - 6, y - 6, w + 12, h + 12);
        b.fillStyle = '#323232'; b.fillRect(x, y, w, h);
        rough.fillStyle = '#616161'; rough.fillRect(x - 6, y - 6, w + 12, h + 12);
        rough.fillStyle = '#242424'; rough.fillRect(x, y, w, h);
        rough.fillStyle = '#616161'; rough.fillRect(x + w / 2 - 2.5, y, 5, h); rough.fillRect(x, y + h * 0.34, w, 3.5);

        // glass base + sky reflection
        var gg = d.createLinearGradient(x, y, x, y + h);
        if (on) {
          gg.addColorStop(0, office ? '#7b8fa2' : '#9a9072');
          gg.addColorStop(1, office ? '#56687a' : '#746a52');
        } else {
          var dark = drnd() < 0.5;
          gg.addColorStop(0, dark ? '#1a283d' : '#263c54');
          gg.addColorStop(0.55, dark ? '#243a54' : '#34526e');
          gg.addColorStop(1, dark ? '#142030' : '#1e3044');
        }
        d.fillStyle = gg; d.fillRect(x, y, w, h);

        if (!on) {
          // warm horizon bounce + diagonal sky reflection sheen
          d.fillStyle = 'rgba(255,186,136,0.18)'; d.fillRect(x, y, w, 9);
          d.save(); d.beginPath(); d.rect(x, y, w, h); d.clip();
          d.fillStyle = 'rgba(185,220,255,0.15)';
          d.beginPath(); d.moveTo(x - 6, y + h * 0.65); d.lineTo(x + w * 0.58, y); d.lineTo(x + w * 0.88, y); d.lineTo(x + w * 0.24, y + h); d.closePath(); d.fill();
          d.fillStyle = 'rgba(210,235,255,0.08)';
          d.beginPath(); d.moveTo(x + w * 0.4, y + h); d.lineTo(x + w, y + h * 0.25); d.lineTo(x + w, y + h * 0.52); d.lineTo(x + w * 0.62, y + h); d.closePath(); d.fill();
          d.restore();
          // faint interior blinds/curtains behind unlit glass
          if (drnd() < 0.45) {
            d.fillStyle = 'rgba(10,14,22,0.28)';
            for (k = 0; k < h * 0.5; k += 8) d.fillRect(x, y + k, w, 3);
          }
        } else {
          var r = drnd(), c = office ? cool[Math.floor(drnd() * cool.length)] : (r < 0.08 ? odd[Math.floor(drnd() * odd.length)] : (r < 0.2 ? cool[Math.floor(drnd() * cool.length)] : warm[Math.floor(drnd() * warm.length)]));
          var eg = e.createLinearGradient(x, y, x, y + h);
          eg.addColorStop(0, c); eg.addColorStop(0.75, c); eg.addColorStop(1, '#4a3d2a');
          e.fillStyle = eg; e.fillRect(x, y, w, h);
          e.fillStyle = 'rgba(0,0,0,0.18)'; e.fillRect(x, y + h * 0.68, w, h * 0.32);
          var m = drnd();
          if (m < 0.32) {
            var cw = w * (0.24 + drnd() * 0.36);
            e.fillStyle = 'rgba(0,0,0,0.58)'; e.fillRect(x, y, cw, h);
            d.fillStyle = 'rgba(30,26,22,0.35)'; d.fillRect(x, y, cw, h);
          } else if (m < 0.48) {
            e.fillStyle = 'rgba(0,0,0,0.42)'; d.fillStyle = 'rgba(20,24,30,0.25)';
            for (k = 0; k < h; k += 10) { e.fillRect(x, y + k, w, 3.5); d.fillRect(x, y + k, w, 3); }
          } else if (m < 0.62) {
            e.fillStyle = 'rgba(0,0,0,0.62)'; e.fillRect(x + w * 0.26, y + h * 0.38, w * 0.26, h * 0.62);
            e.fillRect(x + w * 0.62, y + h * 0.52, w * 0.2, h * 0.48);
          }
        }
        // central mullion + upper transom + projecting sill
        d.fillStyle = 'rgba(42,46,54,0.94)'; d.fillRect(x + w / 2 - 2.5, y, 5, h); d.fillRect(x, y + h * 0.34, w, 3.5);
        e.fillStyle = '#000'; e.fillRect(x + w / 2 - 2.5, y, 5, h); e.fillRect(x, y + h * 0.34, w, 3.5);
        b.fillStyle = '#c4c4c4'; b.fillRect(x + w / 2 - 2.5, y, 5, h); b.fillRect(x, y + h * 0.34, w, 3.5);
        // sill ledge + drop shadow
        d.fillStyle = '#d8dade'; d.fillRect(x - 7, y + h + 3, w + 14, 5);
        d.fillStyle = 'rgba(18,22,28,0.34)'; d.fillRect(x - 7, y + h + 8, w + 14, 5);
        b.fillStyle = '#f4f4f4'; b.fillRect(x - 7, y + h + 3, w + 14, 5);
        b.fillStyle = '#4c4c4c'; b.fillRect(x - 7, y + h + 8, w + 14, 4);
      }
    }
    // keep UV (0,0) corner clean neutral for un-windowed boxes/roofs
    d.fillStyle = '#f0f1f3'; d.fillRect(0, 0, 6, 6); d.fillRect(0, S - 6, 6, 6);
    b.fillStyle = '#b8b8b8'; b.fillRect(0, 0, 6, 6); b.fillRect(0, S - 6, 6, 6);
    return { map: sampling(mkTex(cd), true), emissiveMap: sampling(mkTex(ce), true),
      normalMap: facadeNormal(cb, S), roughnessMap: sampling(mkTex(cr), false) };
  }
  // seamless organic ground detail (diffuse mean ~0.95 + bumpMap)
  function makeGroundTexture() {
    if (typeof document === 'undefined') return {};
    var S = 512, cd = document.createElement('canvas'), cb = document.createElement('canvas');
    cd.width = cd.height = cb.width = cb.height = S;
    var d = cd.getContext('2d'), b = cb.getContext('2d');
    var idD = d.createImageData(S, S), idB = b.createImageData(S, S), dd = idD.data, db = idB.data;
    var n16 = mkNoiseGrid(16), n64 = mkNoiseGrid(64), n128 = mkNoiseGrid(128), i, j, k;
    for (j = 0; j < S; j++) for (i = 0; i < S; i++) {
      var n = sampleNoise(n16, 16, i / 32, j / 32) * 0.45 + sampleNoise(n64, 64, i / 8, j / 8) * 0.3 +
        sampleNoise(n128, 128, i / 4, j / 4) * 0.15 + drnd() * 0.1;
      var v = clamp(Math.round(244 + (n - 0.5) * 32), 218, 255);
      var bv = clamp(Math.round(128 + (n - 0.5) * 190), 14, 244);
      var idx = (j * S + i) * 4;
      dd[idx] = v; dd[idx + 1] = v; dd[idx + 2] = Math.max(0, v - 1); dd[idx + 3] = 255;
      db[idx] = bv; db[idx + 1] = bv; db[idx + 2] = bv; db[idx + 3] = 255;
    }
    d.putImageData(idD, 0, 0); b.putImageData(idB, 0, 0);
    // wrapped micro-pebbles & organic specks
    for (k = 0; k < 520; k++) {
      var px = drnd() * S, py = drnd() * S, pr = 0.8 + drnd() * 2.2, lt = drnd() < 0.45;
      d.fillStyle = lt ? 'rgba(255,255,252,0.16)' : 'rgba(90,88,80,0.11)';
      b.fillStyle = lt ? 'rgba(235,235,235,0.45)' : 'rgba(55,55,55,0.38)';
      for (var ox = -S; ox <= S; ox += S) for (var oy = -S; oy <= S; oy += S) {
        if (px + ox < -4 || px + ox > S + 4 || py + oy < -4 || py + oy > S + 4) continue;
        d.beginPath(); d.arc(px + ox, py + oy, pr, 0, 6.283); d.fill();
        b.beginPath(); b.arc(px + ox, py + oy, pr, 0, 6.283); b.fill();
      }
    }
    return { map: mkTex(cd, true), bump: mkTex(cb, true) };
  }
  // seamless pavement/asphalt aggregate detail (diffuse mean ~0.94 + bumpMap)
  function makePavementTexture() {
    if (typeof document === 'undefined') return {};
    var S = 512, cd = document.createElement('canvas'), cb = document.createElement('canvas');
    cd.width = cd.height = cb.width = cb.height = S;
    var d = cd.getContext('2d'), b = cb.getContext('2d');
    var idD = d.createImageData(S, S), idB = b.createImageData(S, S), dd = idD.data, db = idB.data;
    var n32 = mkNoiseGrid(32), n128 = mkNoiseGrid(128), i, j, k;
    for (j = 0; j < S; j++) for (i = 0; i < S; i++) {
      var coarse = sampleNoise(n32, 32, i / 16, j / 16), fine = sampleNoise(n128, 128, i / 4, j / 4), grit = drnd();
      var n = coarse * 0.3 + fine * 0.35 + grit * 0.35;
      var v = clamp(Math.round(240 + (n - 0.5) * 34), 212, 255);
      var bv = clamp(Math.round(128 + (fine - 0.5) * 110 + (grit - 0.5) * 115), 12, 246);
      var idx = (j * S + i) * 4;
      dd[idx] = v; dd[idx + 1] = v; dd[idx + 2] = v; dd[idx + 3] = 255;
      db[idx] = bv; db[idx + 1] = bv; db[idx + 2] = bv; db[idx + 3] = 255;
    }
    d.putImageData(idD, 0, 0); b.putImageData(idB, 0, 0);
    // subtle wrapped micro-aggregate hairline cracks
    d.strokeStyle = 'rgba(40,42,48,0.14)'; d.lineWidth = 1.1;
    b.strokeStyle = 'rgba(30,30,30,0.55)'; b.lineWidth = 1.4;
    for (k = 0; k < 14; k++) {
      var pts = [[drnd() * S, drnd() * S]], a = drnd() * 6.283;
      for (var s = 0; s < 6; s++) {
        a += (drnd() - 0.5) * 0.9;
        var prev = pts[pts.length - 1];
        pts.push([prev[0] + Math.cos(a) * (10 + drnd() * 18), prev[1] + Math.sin(a) * (10 + drnd() * 18)]);
      }
      for (var ox = -S; ox <= S; ox += S) for (var oy = -S; oy <= S; oy += S) {
        d.beginPath(); b.beginPath();
        d.moveTo(pts[0][0] + ox, pts[0][1] + oy); b.moveTo(pts[0][0] + ox, pts[0][1] + oy);
        for (i = 1; i < pts.length; i++) { d.lineTo(pts[i][0] + ox, pts[i][1] + oy); b.lineTo(pts[i][0] + ox, pts[i][1] + oy); }
        d.stroke(); b.stroke();
      }
    }
    return { map: mkTex(cd, true), bump: mkTex(cb, true) };
  }
  // road wear: 512x512 tire-polish tracks, tar-sealed cracks, oil stains, aggregate wear patches
  function makeWearTexture() {
    if (typeof document === 'undefined') return null;
    var W = 512, H = 512, c = document.createElement('canvas'); c.width = W; c.height = H;
    var g = c.getContext('2d'), k, x, y, s;
    g.clearRect(0, 0, W, H);
    // tire-polish tracks (twin wheel paths per lane, wrapped vertically)
    for (var lane = 0; lane < 2; lane++) {
      var lx = W * (lane ? 0.75 : 0.25);
      for (var tr = -1; tr <= 1; tr += 2) {
        var tx = lx + tr * 34;
        var tg = g.createLinearGradient(tx - 18, 0, tx + 18, 0);
        tg.addColorStop(0, 'rgba(0,0,0,0)'); tg.addColorStop(0.28, 'rgba(0,0,0,0.14)');
        tg.addColorStop(0.5, 'rgba(0,0,0,0.2)'); tg.addColorStop(0.72, 'rgba(0,0,0,0.14)'); tg.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = tg; g.fillRect(tx - 18, 0, 36, H);
        for (k = 0; k < 56; k++) {
          var sx = tx - 11 + (drnd() - 0.5) * 14, sy = drnd() * H, sw = 4 + drnd() * 9, sh = 40 + drnd() * 90;
          g.fillStyle = 'rgba(0,0,0,' + (0.035 + drnd() * 0.065).toFixed(3) + ')';
          g.fillRect(sx, sy, sw, sh);
          if (sy + sh > H) g.fillRect(sx, sy - H, sw, sh);
        }
      }
    }
    // aggregate wear / faded repair patches
    for (k = 0; k < 12; k++) {
      var pw = 36 + drnd() * 68, ph = 42 + drnd() * 84, px = drnd() * (W - pw), py = drnd() * H;
      var darkP = drnd() < 0.45;
      g.fillStyle = darkP ? 'rgba(12,14,18,0.12)' : 'rgba(255,255,255,0.06)';
      g.strokeStyle = 'rgba(0,0,0,0.18)'; g.lineWidth = 1.5;
      var pad = 2;
      var patchOys = [0], patchOxs = [0];
      if (py + ph + pad > H) patchOys.push(-H);
      if (py - pad < 0) patchOys.push(H);
      if (px + pw + pad > W) patchOxs.push(-W);
      if (px - pad < 0) patchOxs.push(W);
      for (var po = 0; po < patchOys.length; po++) {
        for (var pq = 0; pq < patchOxs.length; pq++) {
          var pox = px + patchOxs[pq], poy = py + patchOys[po];
          g.fillRect(pox, poy, pw, ph);
          g.strokeRect(pox, poy, pw, ph);
        }
      }
    }
    // oil stains
    for (k = 0; k < 14; k++) {
      x = drnd() * W; y = drnd() * H;
      var rad = 14 + drnd() * 26;
      var oys = [0], oxs = [0];
      if (y - rad < 0) oys.push(H);
      if (y + rad > H) oys.push(-H);
      if (x - rad < 0) oxs.push(W);
      if (x + rad > W) oxs.push(-W);
      for (var oi = 0; oi < oys.length; oi++) {
        for (var oj = 0; oj < oxs.length; oj++) {
          var gr = g.createRadialGradient(x + oxs[oj], y + oys[oi], 1, x + oxs[oj], y + oys[oi], rad);
          gr.addColorStop(0, 'rgba(8,7,12,0.52)'); gr.addColorStop(0.55, 'rgba(16,14,22,0.22)'); gr.addColorStop(1, 'rgba(10,8,14,0)');
          g.fillStyle = gr; g.fillRect(x + oxs[oj] - rad, y + oys[oi] - rad, rad * 2, rad * 2);
        }
      }
    }
    // tar-sealed branching cracks
    for (k = 0; k < 18; k++) {
      x = drnd() * W; y = drnd() * H;
      var pts = [[x, y]];
      for (s = 0; s < 8; s++) { x += (drnd() - 0.5) * 32; y += 10 + drnd() * 26; pts.push([x, y]); }
      for (var oy = -H; oy <= H; oy += H) {
        for (var ox = -W; ox <= W; ox += W) {
          g.strokeStyle = 'rgba(255,255,255,0.05)'; g.lineWidth = 4.2; g.beginPath();
          g.moveTo(pts[0][0] + ox, pts[0][1] + oy);
          for (s = 1; s < pts.length; s++) g.lineTo(pts[s][0] + ox, pts[s][1] + oy);
          g.stroke();
          g.strokeStyle = 'rgba(8,8,10,0.48)'; g.lineWidth = 2.0; g.beginPath();
          g.moveTo(pts[0][0] + ox, pts[0][1] + oy);
          for (s = 1; s < pts.length; s++) g.lineTo(pts[s][0] + ox, pts[s][1] + oy);
          g.stroke();
        }
      }
    }
    return mkTex(c, true);
  }
  // seeded 256x256 vertical fibrous bark (diffuse + bumpMap)
  function makeBarkTexture() {
    if (typeof document === 'undefined') return {};
    var S = 256, cd = document.createElement('canvas'), cb = document.createElement('canvas');
    cd.width = cd.height = cb.width = cb.height = S;
    var d = cd.getContext('2d'), b = cb.getContext('2d');
    var idD = d.createImageData(S, S), idB = b.createImageData(S, S), dd = idD.data, db = idB.data;
    var n32 = mkNoiseGrid(32), n64 = mkNoiseGrid(64), i, j, k;
    for (j = 0; j < S; j++) for (i = 0; i < S; i++) {
      // anisotropic stretching along y for vertical bark fibers
      var ridge = sampleNoise(n64, 64, i / 4, j / 24) * 0.65 + sampleNoise(n32, 32, i / 8, j / 32) * 0.25 + drnd() * 0.1;
      var v = clamp(Math.round(230 + (ridge - 0.5) * 62), 182, 255);
      var bv = clamp(Math.round(128 + (ridge - 0.5) * 210), 10, 248);
      var idx = (j * S + i) * 4;
      dd[idx] = v; dd[idx + 1] = Math.max(0, v - 3); dd[idx + 2] = Math.max(0, v - 6); dd[idx + 3] = 255;
      db[idx] = bv; db[idx + 1] = bv; db[idx + 2] = bv; db[idx + 3] = 255;
    }
    d.putImageData(idD, 0, 0); b.putImageData(idB, 0, 0);
    // deep vertical bark grooves + subtle palm-ring notches
    for (k = 0; k < 42; k++) {
      var gx = drnd() * S, gy = drnd() * S, gl = 30 + drnd() * 90;
      d.strokeStyle = 'rgba(40,28,18,0.22)'; d.lineWidth = 1.2 + drnd() * 1.6;
      b.strokeStyle = 'rgba(20,20,20,0.65)'; b.lineWidth = 1.8 + drnd() * 1.6;
      d.beginPath(); d.moveTo(gx, gy); d.lineTo(gx + (drnd() - 0.5) * 5, gy + gl); d.stroke();
      b.beginPath(); b.moveTo(gx, gy); b.lineTo(gx + (drnd() - 0.5) * 5, gy + gl); b.stroke();
    }
    for (k = 0; k < 14; k++) {
      var ry = k * (S / 14) + drnd() * 4;
      d.fillStyle = 'rgba(35,24,14,0.1)'; d.fillRect(0, ry, S, 2);
      b.fillStyle = 'rgba(45,45,45,0.35)'; b.fillRect(0, ry, S, 2);
    }
    return { map: mkTex(cd, true), bump: mkTex(cb, true) };
  }
  // seeded 256x256 neutral bright foliage micro-texture so instanceColor stays vivid
  function makeFoliageTexture() {
    if (typeof document === 'undefined') return {};
    var S = 256, cd = document.createElement('canvas'), cb = document.createElement('canvas');
    cd.width = cd.height = cb.width = cb.height = S;
    var d = cd.getContext('2d'), b = cb.getContext('2d'), k;
    d.fillStyle = '#dde2da'; d.fillRect(0, 0, S, S);
    b.fillStyle = '#686868'; b.fillRect(0, 0, S, S);
    for (k = 0; k < 420; k++) {
      var x = drnd() * S, y = drnd() * S, rx = 5 + drnd() * 9, ry = 3 + drnd() * 5, a = drnd() * 6.283;
      var lv = Math.round(212 + drnd() * 43), bv = Math.round(115 + drnd() * 130);
      d.fillStyle = 'rgb(' + lv + ',' + Math.min(255, lv + 3) + ',' + Math.max(0, lv - 4) + ')';
      b.fillStyle = 'rgb(' + bv + ',' + bv + ',' + bv + ')';
      for (var ox = -S; ox <= S; ox += S) for (var oy = -S; oy <= S; oy += S) {
        if (x + ox < -16 || x + ox > S + 16 || y + oy < -16 || y + oy > S + 16) continue;
        d.beginPath(); d.ellipse(x + ox, y + oy, rx, ry, a, 0, 6.283); d.fill();
        b.beginPath(); b.ellipse(x + ox, y + oy, rx, ry, a, 0, 6.283); b.fill();
      }
    }
    return { map: mkTex(cd, true), bump: mkTex(cb, true) };
  }
  function makeGlowTexture() {
    if (typeof document === 'undefined') return null;
    var c = document.createElement('canvas'); c.width = c.height = 64;
    var g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.55)');
    gr.addColorStop(0.6, 'rgba(255,255,255,0.12)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  }
  // sign atlas: 2 cols x 4 rows of 512x128 + white strip at the bottom
  var SIGNS = [
    ['SWARM BANK', '#00e5ff', '#041a22', 0x00e5ff], ['CLUB PALM', '#ff3fa4', '#24041a', 0xff3fa4],
    ['24H', '#ffe14a', '#2b2205', 0xffe14a], ['PALM HOTEL', '#ff9a3d', '#2a1204', 0xff9a3d],
    ['DINER', '#5dff9a', '#06240f', 0x5dff9a], ['TACO LOCO', '#ff5a5a', '#2a0808', 0xff5a5a],
    ['SWARM COLA', '#ffffff', '#c4122f', 0xff4060], ['ARCADE', '#b48aff', '#150a2a', 0xb48aff],
    ['\u6708\u5149\u9152\u5427', '#ff4fd8', '#220620', 0xff4fd8], ['24H \u8d85\u5546', '#4dff8a', '#04220f', 0x4dff8a],
    ['\u62c9\u9eb5 RAMEN', '#ff7a3c', '#2a1006', 0xff7a3c], ['KTV \u6b61\u5531', '#00e5ff', '#031a22', 0x00e5ff],
    ['\u65c5\u9928 HOTEL', '#ffd24a', '#2a2004', 0xffd24a], ['\u591c\u5e02 NIGHT MARKET', '#ff5a5a', '#2a0808', 0xff5a5a],
    ['\u85e5\u5c40 PHARMACY', '#7dffb0', '#06241a', 0x7dffb0], ['\u9713\u8679\u6e2f\u5340', '#9aa8ff', '#0a0e2a', 0x9aa8ff],
    // v4: shop / Neon Beach signs (16+) - not used for random facade signs
    ['AMMU-SWARM', '#ffffff', '#b0121f', 0xff3040], ['24/7 MART', '#ffe14a', '#0b3d1f', 0x5dff9a],
    ['GAS-N-GO', '#ffb347', '#14204a', 0xffb347], ['THREADS & CO', '#ff8ad8', '#1c0a24', 0xff8ad8],
    ['FLAMINGO', '#ff5fa0', '#0a2026', 0xff5fa0], ['SUNSET DECO', '#7df9ff', '#2a0c26', 0x7df9ff],
    ['OCEAN NEON', '#b48aff', '#06122a', 0xb48aff], ['MARINA CLUB', '#ffffff', '#0d3d6b', 0x6fd0ff]
  ];
  var RAND_SIGNS = 16;
  var SIGN_ROWS = SIGNS.length / 2, ATLAS_H = SIGN_ROWS * 128 + 32;
  var SIGN_FONT = ', "Microsoft JhengHei", "PingFang TC", "Noto Sans TC", "Microsoft YaHei", "Arial Black", Impact, Arial, sans-serif';
  function makeSignAtlas() {
    if (typeof document === 'undefined') return null;
    var c = document.createElement('canvas'); c.width = 1024; c.height = ATLAS_H;
    var g = c.getContext('2d'), n, s, cx, cy, sy;
    g.fillStyle = '#ffffff'; g.fillRect(0, SIGN_ROWS * 128, 1024, 32);
    for (n = 0; n < SIGNS.length; n++) {
      s = SIGNS[n]; cx = (n % 2) * 512; cy = Math.floor(n / 2) * 128;
      g.fillStyle = s[2]; g.fillRect(cx, cy, 512, 128);
      // metallic bezel rim + subtle horizontal brushed sheen
      var sheen = g.createLinearGradient(cx, cy, cx, cy + 128);
      sheen.addColorStop(0, 'rgba(255,255,255,0.12)'); sheen.addColorStop(0.45, 'rgba(255,255,255,0.02)');
      sheen.addColorStop(0.55, 'rgba(0,0,0,0.05)'); sheen.addColorStop(1, 'rgba(255,255,255,0.08)');
      g.fillStyle = sheen; g.fillRect(cx + 4, cy + 4, 504, 120);
      g.fillStyle = 'rgba(255,255,255,0.03)';
      for (sy = cy + 6; sy < cy + 122; sy += 4) g.fillRect(cx + 6, sy, 500, 1);
      g.strokeStyle = 'rgba(180,192,208,0.45)'; g.lineWidth = 3; g.strokeRect(cx + 2, cy + 2, 508, 124);
      g.strokeStyle = s[1]; g.lineWidth = 5; g.shadowColor = s[1]; g.shadowBlur = 10;
      g.strokeRect(cx + 8, cy + 8, 496, 112);
      g.fillStyle = s[1]; g.font = 'bold 74px' + SIGN_FONT; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.shadowBlur = 16;
      var fs = 74; while (g.measureText(s[0]).width > 440 && fs > 24) { fs -= 4; g.font = 'bold ' + fs + 'px' + SIGN_FONT; }
      g.fillText(s[0], cx + 256, cy + 68);
      g.shadowBlur = 0;
    }
    var t = mkTex(c, false);
    if (t && typeof THREE !== 'undefined' && THREE.sRGBEncoding !== undefined) t.encoding = THREE.sRGBEncoding;
    return t;
  }
  function cellUV(n) {
    var cc = n % 2, r = Math.floor(n / 2), u0 = cc * 0.5 + 0.004, u1 = cc * 0.5 + 0.496;
    var v1 = 1 - (r * 128 + 4) / ATLAS_H, v0 = 1 - ((r + 1) * 128 - 4) / ATLAS_H;
    return [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
  }
  function signQuad(b, cx, cy, cz, w, h, nx, nz, uv, col) {
    var hw = w / 2, hh = h / 2, a, p, c, d;
    if (nz > 0) { a = [cx - hw, cy - hh, cz]; p = [cx + hw, cy - hh, cz]; c = [cx + hw, cy + hh, cz]; d = [cx - hw, cy + hh, cz]; }
    else if (nz < 0) { a = [cx + hw, cy - hh, cz]; p = [cx - hw, cy - hh, cz]; c = [cx - hw, cy + hh, cz]; d = [cx + hw, cy + hh, cz]; }
    else if (nx > 0) { a = [cx, cy - hh, cz + hw]; p = [cx, cy - hh, cz - hw]; c = [cx, cy + hh, cz - hw]; d = [cx, cy + hh, cz + hw]; }
    else { a = [cx, cy - hh, cz - hw]; p = [cx, cy - hh, cz + hw]; c = [cx, cy + hh, cz + hw]; d = [cx, cy + hh, cz - hw]; }
    b.quad(a, p, c, d, [nx, 0, nz], uv, col);
  }

  // ---------- scene objects / state ----------
  var S = { time: 0, tlN: [], tlE: [] };
  var cDayTop, cDayHor, cNightTop, cNightHor, cDuskTop, cDuskHor, cTop, cHor, cTmp, cAway, cPink, cSunCol, cCloud, cGrey, cWater, cTmp2;
  var TL_COL = [0x30ff70, 0xffc428, 0xff2a1a], TL_RGB = [hex(0x30ff70), hex(0xffc428), hex(0xff2a1a)];

  function glowPoints(scene, pos, col, size, order) {
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3));
    var m = new THREE.ShaderMaterial({
      uniforms: { map: { value: S.glowTex || null }, size: { value: size }, scale: { value: 400 }, opacity: { value: 0 } },
      vertexShader: 'attribute vec3 color; varying vec3 vC; uniform float size; uniform float scale;' +
        'void main(){ vC = color; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * mv;' +
        'gl_PointSize = clamp(size * scale / max(-mv.z, 0.1), 1.0, 72.0); }',
      fragmentShader: 'uniform sampler2D map; uniform float opacity; varying vec3 vC;' +
        'void main(){ float a = texture2D(map, gl_PointCoord).a; gl_FragColor = vec4(vC, a * opacity); }',
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false
    });
    var p = new THREE.Points(g, m); p.frustumCulled = false; p.renderOrder = order || 3;
    scene.add(p);
    S.glowMats.push(m);
    return p;
  }

  function build(scene, camera) {
    var tex = makeWindowTextures(), i, k, B, n;
    S.glowMats = []; S.optional = []; S.envMats = []; S.scene = scene;
    cDayTop = new THREE.Color(0x2c74cf); cDayHor = new THREE.Color(0xc4def0);   // v4: humid, hazy Solara horizon
    cNightTop = new THREE.Color(0x03040c); cNightHor = new THREE.Color(0x0b1226);
    cDuskTop = new THREE.Color(0x4a3a8c); cDuskHor = new THREE.Color(0xff7838);
    cPink = new THREE.Color(0xff5aa0); cGrey = new THREE.Color(0x6f7782);
    cTop = new THREE.Color(); cHor = new THREE.Color(); cTmp = new THREE.Color(); cTmp2 = new THREE.Color();
    cAway = new THREE.Color(); cSunCol = new THREE.Color(); cCloud = new THREE.Color(); cWater = new THREE.Color();

    if (camera && camera.far < 1400) { camera.far = 1400; camera.updateProjectionMatrix(); }
    S.far = camera ? camera.far : 1200;
    S.camera = camera;
    S.glowTex = makeGlowTexture();
    S.v2 = new THREE.Vector2();
    S.camPos = new THREE.Vector3();
    S.shadowForward = new THREE.Vector3();

    scene.fog = new THREE.FogExp2(0xb4dcf4, 0.00075);
    scene.background = new THREE.Color(0xb4dcf4);

    // lights
    S.hemi = new THREE.HemisphereLight(0xbcd8ff, 0x5a5a48, 0.9); scene.add(S.hemi);
    S.sun = new THREE.DirectionalLight(0xfff4e0, 0.9); S.sun.position.set(100, 100, 30);
    S.sun.castShadow = true;
    S.sun.shadow.mapSize.set(2048, 2048);
    var sc0 = S.sun.shadow.camera;
    sc0.left = -48; sc0.right = 48; sc0.top = 48; sc0.bottom = -48; sc0.near = 0.5; sc0.far = 240;
    S.sun.shadow.bias = -0.0001;
    S.sun.shadow.normalBias = 0.025;
    sc0.updateProjectionMatrix();
    scene.add(S.sun); scene.add(S.sun.target);
    S.ldx = 0.3; S.ldy = 0.9; S.ldz = 0.3;

    // sky dome with gradient, sun disc/glow and drifting cloud layer
    S.skyMat = new THREE.ShaderMaterial({
      uniforms: {
        top: { value: new THREE.Color() }, hor: { value: new THREE.Color() }, away: { value: new THREE.Color() },
        sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color() }, glow: { value: 1 },
        cloudCol: { value: new THREE.Color() }, cover: { value: 0.3 }, time: { value: 0 }
      },
      vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'varying vec3 vDir; uniform vec3 top; uniform vec3 hor; uniform vec3 away; uniform vec3 sunDir; uniform vec3 sunCol;' +
        'uniform float glow; uniform vec3 cloudCol; uniform float cover; uniform float time;' +
        'float hash(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }' +
        'float noise(vec2 p){ vec2 i = floor(p); vec2 f = fract(p); f = f*f*(3.0-2.0*f);' +
        ' return mix(mix(hash(i),hash(i+vec2(1.0,0.0)),f.x), mix(hash(i+vec2(0.0,1.0)),hash(i+vec2(1.0,1.0)),f.x), f.y); }' +
        'float fbm(vec2 p){ float v = 0.0; float a = 0.5; for(int i=0;i<4;i++){ v += a*noise(p); p = p*2.03+17.1; a *= 0.5; } return v; }' +
        'void main(){ vec3 d = normalize(vDir); float h = clamp(d.y,0.0,1.0);' +
        ' vec3 sd = normalize(sunDir); float s = max(dot(d, sd),0.0);' +
        ' float az = pow(max(dot(normalize(d.xz+1e-4), normalize(sd.xz+1e-4)),0.0), 1.5);' +
        ' vec3 hh = mix(away, hor, az);' +
        ' vec3 col = mix(hh, top, pow(h,0.5));' +
        ' col += sunCol*(pow(s,6.0)*0.28 + pow(s,40.0)*0.35 + smoothstep(0.9990,0.9996,s)*2.0)*glow;' +
        ' if (d.y > 0.0) {' +
        '  vec2 uv = d.xz/(d.y+0.2)*0.8 + vec2(time*0.006, time*0.002);' +
        '  float n = fbm(uv);' +
        '  float dens = smoothstep(0.5 - cover*0.28, 0.9 - cover*0.2, n) * smoothstep(0.0,0.16,d.y);' +
        '  float n2 = fbm(uv + normalize(sd.xz+1e-4)*0.12);' +
        '  float lit = clamp(0.5 + (n - n2)*3.5, 0.0, 1.0);' +
        '  vec3 cc = mix(cloudCol*0.6, cloudCol*1.08 + sunCol*0.3*pow(s,2.0), lit);' +
        '  col = mix(col, cc, dens*0.93);' +
        ' }' +
        ' gl_FragColor = vec4(col,1.0);\n#include <tonemapping_fragment>\n#include <encodings_fragment>\n}',
      side: THREE.BackSide, depthWrite: false, fog: false
    });
    var R = Math.min(S.far * 0.9, 1000);
    S.skyR = R;
    S.sky = new THREE.Mesh(new THREE.SphereGeometry(R, 24, 16), S.skyMat);
    S.sky.renderOrder = -1000; S.sky.frustumCulled = false; scene.add(S.sky);

    // moon
    S.moon = new THREE.Mesh(new THREE.SphereGeometry(R * 0.03, 12, 8), new THREE.MeshBasicMaterial({ color: 0xe8eeff, fog: false, depthWrite: false }));
    S.moon.renderOrder = -999; S.moon.frustumCulled = false; scene.add(S.moon);

    // stars
    var sp = new Float32Array(700 * 3);
    for (i = 0; i < 700; i++) {
      var th = drnd() * 6.2832, ph = Math.acos(drnd() * 0.95 + 0.05), rs = R * 0.95;
      sp[i * 3] = rs * Math.sin(ph) * Math.cos(th); sp[i * 3 + 1] = rs * Math.cos(ph); sp[i * 3 + 2] = rs * Math.sin(ph) * Math.sin(th);
    }
    var sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    S.starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 1.8, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false });
    S.stars = new THREE.Points(sg, S.starMat); S.stars.renderOrder = -998; S.stars.frustumCulled = false; scene.add(S.stars);

    // ---------- ground: run-length rows with holes for water + quay/mud banks, far land ----------
    var grass = new Builder(4), sand = new Builder(4), concrete = new Builder(2.5);
    var asphalt = new Builder(3), sidewalk = new Builder(2.5), wood = new Builder(1.5);
    var park = new Builder(4), dirt = new Builder(4);
    var GC = { grass: [0.92,0.96,0.86], lawn: [0.98,1,0.88], marsh: [0.65,0.72,0.54],
      mud: [0.42,0.34,0.24], conc: [0.85,0.84,0.80], sand: [1,0.98,0.92], wet: [0.58,0.53,0.45] };
    function terrain(col) {
      if (col === GC.conc) return concrete;
      return col === GC.sand || col === GC.wet || col === GC.mud ? sand : grass;
    }
    function nearWater(x, z) { return rawWater(x + 4, z) || rawWater(x - 4, z) || rawWater(x, z + 4) || rawWater(x, z - 4); }
    function gcol(x, z) {
      if (x < -340) return nearWater(x, z) ? GC.mud : GC.marsh;
      if (z < -360) return GC.conc;
      if (x >= BEACH_X) return x > SHORE_X - 7 ? GC.wet : GC.sand;
      if (x > 310) return GC.sand;
      if (z > 360) return GC.lawn;
      return GC.grass;
    }
    var GS = 2.5, GW = 450, NCx = Math.round(2 * GW / GS), prevRow = new Uint8Array(NCx), curRow = new Uint8Array(NCx), gi2, gr;
    function bankCol(x, z) { return (x < -340) ? GC.mud : GC.conc; }
    for (gr = 0; gr < NCx; gr++) {
      var z0g = -GW + gr * GS, z1g = z0g + GS, zm = z0g + GS / 2, runX = null, runC = null;
      for (gi2 = 0; gi2 < NCx; gi2++) {
        var x0g = -GW + gi2 * GS, xm = x0g + GS / 2, wtr = rawWater(xm, zm), cg = wtr ? null : gcol(xm, zm);
        curRow[gi2] = wtr ? 1 : 0;
        if (runX !== null && (wtr || cg !== runC)) { terrain(runC).flat(runX, z0g, x0g, z1g, 0, runC); runX = null; }
        if (!wtr && runX === null) { runX = x0g; runC = cg; }
        // banks (vertical faces where land meets water)
        if (gr > 0 && curRow[gi2] !== prevRow[gi2]) {
          var nzb = curRow[gi2] ? 1 : -1, bc = bankCol(xm, zm);   // water on +z side -> face +z
          if (nzb > 0) terrain(bc).quad([x0g + GS, 0, z0g], [x0g, 0, z0g], [x0g, -1.2, z0g], [x0g + GS, -1.2, z0g], [0, 0, 1], null, bc);
          else terrain(bc).quad([x0g, 0, z0g], [x0g + GS, 0, z0g], [x0g + GS, -1.2, z0g], [x0g, -1.2, z0g], [0, 0, -1], null, bc);
        }
        if (gi2 > 0 && curRow[gi2] !== curRow[gi2 - 1]) {
          var bc2 = bankCol(xm, zm);
          if (curRow[gi2]) terrain(bc2).quad([x0g, 0, z1g], [x0g, 0, z0g], [x0g, -1.2, z0g], [x0g, -1.2, z1g], [1, 0, 0], null, bc2);
          else terrain(bc2).quad([x0g, 0, z0g], [x0g, 0, z1g], [x0g, -1.2, z1g], [x0g, -1.2, z0g], [-1, 0, 0], null, bc2);
        }
      }
      if (runX !== null) terrain(runC).flat(runX, z0g, GW, z1g, 0, runC);
      var tmpRow = prevRow; prevRow = curRow; curRow = tmpRow;
    }
    // far land beyond the map (the ocean, port sea and the swamp river stay open)
    grass.flat(-3000, -3000, -GW, 3000, -0.08, GC.marsh);
    grass.flat(-GW, GW, SHORE_X, 3000, -0.08, GC.grass);
    grass.flat(-GW, -3000, -345, -GW, -0.08, GC.grass);
    var gTex = makeGroundTexture();

    // ---------- water: one shader plane (waves, fresnel sky reflection, sun glint) + shore foam ribbons ----------
    var fogU = (THREE.UniformsLib && THREE.UniformsLib.fog) ? THREE.UniformsLib.fog : {};
    S.waterMat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([fogU, {
        time: { value: 0 }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color(0xffffff) },
        skyTop: { value: new THREE.Color(0x2c74cf) }, skyHor: { value: new THREE.Color(0xb4dcf4) }, deep: { value: new THREE.Color(0x0e5d86) },
        night: { value: 0 }, rain: { value: 0 }, neon: { value: new THREE.Color(0x000000) }
      }]),
      vertexShader: 'varying vec3 vW;\n#include <fog_pars_vertex>\nvoid main(){ vec4 wp = modelMatrix * vec4(position,1.0); vW = wp.xyz;' +
        ' vec4 mvPosition = viewMatrix * wp; gl_Position = projectionMatrix * mvPosition;\n#include <fog_vertex>\n}',
      fragmentShader: 'uniform float time; uniform vec3 sunDir; uniform vec3 sunCol; uniform vec3 skyTop; uniform vec3 skyHor; uniform vec3 deep;' +
        'uniform float night; uniform float rain; uniform vec3 neon; varying vec3 vW;\n#include <fog_pars_fragment>\n' +
        'vec2 wv(vec2 p, vec2 d, float f, float s, float a){ float ph = dot(p,d)*f + time*s; return d*(cos(ph)*a*f); }' +
        'void main(){ vec2 p = vW.xz; float dist = length(cameraPosition.xz - p); float fade = 1.0/(1.0 + dist*0.012);' +
        ' vec2 g = wv(p, vec2(0.8,0.6), 0.21, 1.3, 0.38) + wv(p, vec2(-0.5,0.866), 0.37, 1.9, 0.2) + wv(p, vec2(0.95,-0.31), 0.73, 2.6, 0.09)' +
        '  + wv(p, vec2(-0.2,-0.98), 1.31, 3.4, 0.045) + wv(p, vec2(0.6,-0.8), 2.3, 4.6, 0.02);' +
        ' g *= fade * (1.0 + rain*0.9);' +
        ' vec3 n = normalize(vec3(-g.x, 1.0, -g.y)); vec3 v = normalize(cameraPosition - vW);' +
        ' float fr = 0.04 + 0.96*pow(1.0 - max(dot(n,v),0.0), 5.0);' +
        ' vec3 r = reflect(-v, n); vec3 sky = mix(skyHor, skyTop, clamp(r.y*1.6,0.0,1.0));' +
        ' vec3 sd = normalize(sunDir); float rs = max(dot(r, sd), 0.0);' +
        ' float sp = pow(rs, 260.0)*7.0 + pow(rs, 24.0)*0.35;' +
        ' vec3 base = deep * (0.5 + 0.5*max(dot(n, sd),0.0));' +
        ' vec3 col = mix(base, sky, fr*0.9) + sunCol*sp*(1.0 - rain*0.85);' +
        ' float sh = sin(p.x*0.11 + time*0.6)*sin(p.y*0.13 - time*0.5); col += neon * night * fr * (0.6 + 0.4*sh);' +
        ' gl_FragColor = vec4(col, 1.0);\n#include <tonemapping_fragment>\n#include <encodings_fragment>\n#include <fog_fragment>\n}',
      fog: true
    });
    var wpl = new THREE.PlaneGeometry(7000, 7000); wpl.rotateX(-Math.PI / 2);
    var water = new THREE.Mesh(wpl, S.waterMat); water.position.y = WATER_Y; water.frustumCulled = false; water.renderOrder = -10; scene.add(water);

    var fp = [], fe = [], FY = WATER_Y + 0.03;
    function foamQ(ax, az, bx, bz, cx, cz, dx, dz) {   // a,b on the shore line (e=0); c,d inside the water (e=1)
      fp.push(ax, FY, az, bx, FY, bz, cx, FY, cz, ax, FY, az, cx, FY, cz, dx, FY, dz); fe.push(0, 0, 1, 0, 1, 1);
    }
    var wr, Rw, xa, xb, za, zb, st2;
    for (wr = 0; wr < waterRects.length; wr++) {
      Rw = waterRects[wr]; xa = Math.max(Rw.x0, -GW); xb = Math.min(Rw.x1, GW); za = Math.max(Rw.z0, -GW); zb = Math.min(Rw.z1, GW);
      var Wd = Rw.w || 4;
      for (st2 = za; st2 < zb - 0.01; st2 += GS) {
        var zq = Math.min(st2 + GS, zb), zmq = (st2 + zq) / 2;
        if (Rw.x0 > -GW && !rawWater(xa - 1, zmq)) foamQ(xa, st2, xa, zq, xa + Wd, zq, xa + Wd, st2);
        if (Rw.x1 < GW && !rawWater(xb + 1, zmq)) foamQ(xb, zq, xb, st2, xb - Wd, st2, xb - Wd, zq);
      }
      for (st2 = xa; st2 < xb - 0.01; st2 += GS) {
        var xq = Math.min(st2 + GS, xb), xmq = (st2 + xq) / 2;
        if (Rw.z0 > -GW && !rawWater(xmq, za - 1)) foamQ(xq, za, st2, za, st2, za + Wd, xq, za + Wd);
        if (Rw.z1 < GW && !rawWater(xmq, zb + 1)) foamQ(st2, zb, xq, zb, xq, zb - Wd, st2, zb - Wd);
      }
    }
    for (wr = 0; wr < waterCircles.length; wr++) {
      var Cw = waterCircles[wr], NSg = 28;
      for (st2 = 0; st2 < NSg; st2++) {
        var a0 = st2 / NSg * 6.28319, a1 = (st2 + 1) / NSg * 6.28319, am = (a0 + a1) / 2;
        if (rawWater(Cw.x + Math.cos(am) * (Cw.r + 1.5), Cw.z + Math.sin(am) * (Cw.r + 1.5))) continue;
        var ri = Math.max(1, Cw.r - 3);
        foamQ(Cw.x + Math.cos(a0) * Cw.r, Cw.z + Math.sin(a0) * Cw.r, Cw.x + Math.cos(a1) * Cw.r, Cw.z + Math.sin(a1) * Cw.r,
          Cw.x + Math.cos(a1) * ri, Cw.z + Math.sin(a1) * ri, Cw.x + Math.cos(a0) * ri, Cw.z + Math.sin(a0) * ri);
      }
    }
    var fgm = new THREE.BufferGeometry();
    fgm.setAttribute('position', new THREE.BufferAttribute(new Float32Array(fp), 3));
    fgm.setAttribute('edge', new THREE.BufferAttribute(new Float32Array(fe), 1));
    S.foamMat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([fogU, { time: { value: 0 }, lum: { value: 1 }, shallow: { value: new THREE.Color(0x40d0c8) } }]),
      vertexShader: 'attribute float edge; varying float vE; varying vec2 vP;\n#include <fog_pars_vertex>\nvoid main(){ vE = edge; vec4 wp = modelMatrix*vec4(position,1.0); vP = wp.xz;' +
        ' vec4 mvPosition = viewMatrix * wp; gl_Position = projectionMatrix * mvPosition;\n#include <fog_vertex>\n}',
      fragmentShader: 'uniform float time; uniform float lum; uniform vec3 shallow; varying float vE; varying vec2 vP;\n#include <fog_pars_fragment>\n' +
        'void main(){ float n = sin(vP.x*0.35 + vP.y*0.27 + time*0.7)*0.5 + 0.5; float n2 = sin(vP.x*1.7 - vP.y*1.3 + time*1.1)*0.5+0.5;' +
        ' float band = smoothstep(0.72, 1.0, sin(vE*9.0 - time*1.6 + n*2.5)*0.5 + 0.5) * (1.0 - vE) * (0.6 + 0.4*n2);' +
        ' float edge = 1.0 - smoothstep(0.0, 0.2, vE + (n - 0.5)*0.12);' +
        ' float foam = clamp(band*0.85 + edge, 0.0, 1.0);' +
        ' vec3 col = mix(shallow, vec3(1.0), foam) * lum; float a = (1.0 - vE)*0.42 + foam*0.55;' +
        ' gl_FragColor = vec4(col, clamp(a, 0.0, 0.92));\n#include <tonemapping_fragment>\n#include <encodings_fragment>\n#include <fog_fragment>\n}',
      transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide
    });
    S.foam = new THREE.Mesh(fgm, S.foamMat); S.foam.renderOrder = 1; S.foam.frustumCulled = false; scene.add(S.foam);

    // ---------- base (roads, sidewalk slabs, park, promenade, boardwalk) and markings ----------
    var mark = new Builder();
    var cRoad = [1,1,1], cSw = [0.95,0.95,0.93], cPark = GC.lawn;
    var cY = hex(0xe6c229), cW = hex(0xe8e8e8), cPath = hex(0xc9b98a);
    var cDirt = GC.mud, cProm = [1,0.84,0.76], cBoard = [0.95,0.92,0.88], cQuay = GC.conc;
    function wBox(x0, z0, x1, z1) {
      var i2, R2;
      for (i2 = 0; i2 < waterRects.length; i2++) { R2 = waterRects[i2]; if (x0 < R2.x1 && x1 > R2.x0 && z0 < R2.z1 && z1 > R2.z0) return true; }
      for (i2 = 0; i2 < waterCircles.length; i2++) { R2 = waterCircles[i2]; if (x0 < R2.x + R2.r && x1 > R2.x - R2.r && z0 < R2.z + R2.r && z1 > R2.z - R2.r) return true; }
      return false;
    }
    function flatW(b, x0, z0, x1, z1, y, col) {   // flat with water cut out (bridges/decks stay)
      if (!wBox(x0, z0, x1, z1)) { b.flat(x0, z0, x1, z1, y, col); return; }
      for (var zz0 = z0; zz0 < z1 - 1e-6; zz0 += 2) {
        var zz1 = Math.min(zz0 + 2, z1), zmm = (zz0 + zz1) / 2, run = null, xx0;
        for (xx0 = x0; xx0 < x1 - 1e-6; xx0 += 2) {
          var xx1 = Math.min(xx0 + 2, x1);
          if (!isWater((xx0 + xx1) / 2, zmm)) { if (run === null) run = xx0; }
          else if (run !== null) { b.flat(run, zz0, xx0, zz1, y, col); run = null; }
        }
        if (run !== null) b.flat(run, zz0, x1, zz1, y, col);
      }
    }
    for (i = 0; i < XL.length; i++) flatW(asphalt, XL[i] - RH, NS_Z0, XL[i] + RH, NS_Z1, 0.05, cRoad);   // north-south roads
    for (i = 0; i < ZL.length; i++) flatW(asphalt, EW_X0, ZL[i] - RH, EW_X1, ZL[i] + RH, 0.05, cRoad);   // east-west roads
    // local roads (swamp dirt road, Palm Grove street, port road)
    for (i = 0; i < localRoads.length; i++) {
      var LR = localRoads[i], hw2 = LR.hw, lcol = LR.kind === 'dirt' ? cDirt : cRoad;
      for (k = 0; k < LR.pl.length - 1; k++) {
        var pa = LR.pl[k], pb = LR.pl[k + 1];
        flatW(LR.kind === 'dirt' ? dirt : asphalt, Math.min(pa.x, pb.x) - hw2, Math.min(pa.z, pb.z) - hw2, Math.max(pa.x, pb.x) + hw2, Math.max(pa.z, pb.z) + hw2, 0.045, lcol);
        if (LR.kind !== 'dirt') {   // center dashes
          var sl2 = Math.abs(pb.x - pa.x) + Math.abs(pb.z - pa.z), dxs = (pb.x - pa.x) / sl2, dzs = (pb.z - pa.z) / sl2;
          for (var dd = 14; dd < sl2 - 14; dd += 9) {
            var mx2 = pa.x + dxs * dd, mz2 = pa.z + dzs * dd;
            if (isWater(mx2, mz2) && !deckAt(mx2, mz2)) continue;
            mark.flat(mx2 - (dzs ? 0.12 : 2), mz2 - (dzs ? 2 : 0.12), mx2 + (dzs ? 0.12 : 2), mz2 + (dzs ? 2 : 0.12), 0.1, LR.kind === 'port' ? cY : cW);
          }
        }
      }
    }
    for (i = 0; i < blocks.length; i++) {
      B = blocks[i];
      flatW(B.park ? park : sidewalk, B.cx - HALF, B.cz - HALF, B.cx + HALF, B.cz + HALF, 0.06, B.park ? cPark : cSw);
      if (B.park) {
        mark.flat(B.cx - 2.5, B.cz - HALF, B.cx + 2.5, B.cz + HALF, 0.09, cPath);
        mark.flat(B.cx - HALF, B.cz - 2.5, B.cx + HALF, B.cz + 2.5, 0.09, cPath);
      }
    }
    var cGrout = hex(0x7e7e7b), tt;
    for (i = 0; i < blocks.length; i++) {
      B = blocks[i]; if (B.park || wBox(B.cx - HALF, B.cz - HALF, B.cx + HALF, B.cz + HALF)) continue;
      for (tt = -HALF + 1; tt < HALF; tt += 3) {
        mark.flat(B.cx + tt - 0.03, B.cz - HALF, B.cx + tt + 0.03, B.cz - HALF + 6, 0.075, cGrout);
        mark.flat(B.cx + tt - 0.03, B.cz + HALF - 6, B.cx + tt + 0.03, B.cz + HALF, 0.075, cGrout);
        mark.flat(B.cx - HALF, B.cz + tt - 0.03, B.cx - HALF + 6, B.cz + tt + 0.03, 0.075, cGrout);
        mark.flat(B.cx + HALF - 6, B.cz + tt - 0.03, B.cx + HALF, B.cz + tt + 0.03, 0.075, cGrout);
      }
    }
    // Neon Beach: hotel-side sidewalk segments, pink promenade, wooden boardwalk, quays
    for (i = 0; i < VSEG.length; i++) sidewalk.flat(260, VSEG[i][0], 290, VSEG[i][1], 0.06, cSw);
    sidewalk.flat(310, -360, 318, 445, 0.06, cProm);
    for (tt = -360; tt < 445; tt += 2.4) mark.flat(310, tt, 318, tt + 0.08, 0.075, hex(0xc99a8a));
    wood.flat(318, -360, 326, 445, 0.09, cBoard);
    for (tt = -360; tt < 445; tt += 0.9) mark.flat(318, tt, 326, tt + 0.06, 0.1, hex(0x6a4a30));
    sidewalk.flat(260, 360, 310, 368, 0.06, cSw);
    sidewalk.flat(300, -368, SHORE_X, -360, 0.06, cQuay);
    flatW(sidewalk, -345, -425, 300, -411, 0.06, cQuay);
    flatW(sidewalk, 255, -425, 300, -360, 0.055, cQuay);
    // gas station forecourts
    for (i = 0; i < stations.length; i++) { var Qs = stations[i].Q; sidewalk.flat(Qs.x0, Qs.z0, Qs.x1, Qs.z1, 0.068, [0.92,0.92,0.88]); }

    // lane markings
    var a, b, c;
    function nearAny(arr, v, d) { for (var q = 0; q < arr.length; q++) if (Math.abs(v - arr[q]) < d) return true; return false; }
    for (i = 0; i < XL.length; i++) {
      for (a = NS_Z0 + 2; a < NS_Z1 - 6; a += 10) if (!nearAny(ZL, a, 13) && !nearAny(ZL, a + 4, 13)) mark.flat(XL[i] - 0.15, a, XL[i] + 0.15, a + 4, 0.1, cY);
      for (b = -1; b <= 1; b += 2) mark.flat(XL[i] + b * (RH - 0.6) - 0.08, NS_Z0, XL[i] + b * (RH - 0.6) + 0.08, NS_Z1, 0.095, cW);
    }
    for (i = 0; i < ZL.length; i++) {
      for (a = EW_X0 + 2; a < EW_X1 - 6; a += 10) if (!nearAny(XL, a, 13) && !nearAny(XL, a + 4, 13)) mark.flat(a, ZL[i] - 0.15, a + 4, ZL[i] + 0.15, 0.1, cY);
      for (b = -1; b <= 1; b += 2) mark.flat(EW_X0, ZL[i] + b * (RH - 0.6) - 0.08, EW_X1, ZL[i] + b * (RH - 0.6) + 0.08, 0.095, cW);
    }
    // crosswalks + stop lines at intersections
    for (i = 0; i < XL.length; i++) for (k = 0; k < ZL.length; k++) {
      var ix = XL[i], iz = ZL[k];
      for (c = -RH + 1.2; c <= RH - 1; c += 1.8) {
        if (k > 0) mark.flat(ix + c - 0.45, iz - RH - 4.5, ix + c + 0.45, iz - RH - 1.5, 0.11, cW);
        if (k < ZL.length - 1) mark.flat(ix + c - 0.45, iz + RH + 1.5, ix + c + 0.45, iz + RH + 4.5, 0.11, cW);
        if (i < XL.length - 1) mark.flat(ix + RH + 1.5, iz + c - 0.45, ix + RH + 4.5, iz + c + 0.45, 0.11, cW);
        if (i > 0) mark.flat(ix - RH - 4.5, iz + c - 0.45, ix - RH - 1.5, iz + c + 0.45, 0.11, cW);
      }
      if (k > 0) mark.flat(ix + 0.5, iz - RH - 6.2, ix + RH - 0.6, iz - RH - 5.6, 0.11, cW);
      if (k < ZL.length - 1) mark.flat(ix - RH + 0.6, iz + RH + 5.6, ix - 0.5, iz + RH + 6.2, 0.11, cW);
    }
    var pTex = makePavementTexture();
    var markMat = standard({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    var markMesh = new THREE.Mesh(mark.build(true), markMat); markMesh.receiveShadow = true; scene.add(markMesh);

    // road wear overlay (tire tracks, stains, cracks)
    var wearTex = makeWearTexture();
    var nsL = NS_Z1 - NS_Z0, ewL = EW_X1 - EW_X0;
    if (wearTex) {
      var wb = new Builder(), wy = 0.072;
      for (i = 0; i < XL.length; i++) wb.quad([XL[i] - RH, wy, NS_Z1], [XL[i] + RH, wy, NS_Z1], [XL[i] + RH, wy, NS_Z0], [XL[i] - RH, wy, NS_Z0], [0, 1, 0],
        [[0, nsL / 40], [1, nsL / 40], [1, 0], [0, 0]], [1, 1, 1]);
      for (i = 0; i < ZL.length; i++) wb.quad([EW_X0, wy, ZL[i] + RH], [EW_X1, wy, ZL[i] + RH], [EW_X1, wy, ZL[i] - RH], [EW_X0, wy, ZL[i] - RH], [0, 1, 0],
        [[0, 0], [0, ewL / 40], [1, ewL / 40], [1, 0]], [1, 1, 1]);
      var wearMesh = new THREE.Mesh(wb.build(), standard({ map: wearTex, vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
      wearMesh.receiveShadow = true; wearMesh.renderOrder = 1; scene.add(wearMesh); S.optional.push(wearMesh);
    }

    // ---------- buildings: facades, shops, awnings, rooftops (modern and brick batches) ----------
    var bbModern = new Builder(), bbBrick = new Builder(), bb = bbModern;
    bbModern.facade = bbBrick.facade = true;
    var brickTint = [0.98, 0.96, 0.94], sb = new Builder(), shb = new Builder(), signCount = 0;
    var GLASS = [[1, 0.78, 0.45], [1, 0.62, 0.8], [0.6, 0.9, 1], [0.8, 1, 0.65], [1, 0.9, 0.7]];
    sb.du = 0.5; sb.dv = 0.02;
    var glowP = [], glowC = [], airP = [], airC = [];
    function glowAt(x, y, z, hexc, f) { var cc = hex(hexc); glowP.push(x, y, z); glowC.push(cc[0] * f, cc[1] * f, cc[2] * f); }
    var PASTEL = [0xe9b8a6, 0xf2d6b0, 0xa8d0d4, 0xe6a1b0, 0xcfe0c0, 0xd9c2e6];
    var AWN = [0xd9304f, 0x1f8a70, 0xe8a33d, 0x2a6fba, 0xf0e8d8, 0xe0559a];
    var SHOP = [0x3a3530, 0x4a4038, 0x2c3846, 0x5a2f35, 0x30403a];
    var NEON = [0xff3fa4, 0x00e5ff, 0xffe14a, 0x5dff9a, 0xff7a3c];
    var cStripeN = [];
    for (i = 0; i < NEON.length; i++) cStripeN.push(hex(NEON[i]));
    for (i = 0; i < lots.length; i++) {
      var Lt = lots[i], col = hex(Lt.col), cc;
      var pastel = Lt.h < 30 && drnd() < 0.35;
      if (pastel) col = hex(PASTEL[Math.floor(drnd() * PASTEL.length)]);
      var f1 = dr(0.9, 1.1);
      cc = [col[0] * f1, col[1] * dr(0.92, 1.08), col[2] * dr(0.92, 1.08)];
      var wx = Lt.x1 - Lt.x0, wz = Lt.z1 - Lt.z0, mx = (Lt.x0 + Lt.x1) / 2, mz = (Lt.z0 + Lt.z1) / 2;
      var brick = !pastel && Lt.h < 40;
      (brick ? bbBrick : bbModern).box(Lt.x0, 0, Lt.z0, Lt.x1, Lt.h, Lt.z1, brick ? brickTint : cc, dr(22, 34));
      // shopfront band + cornice + parapet
      var shop = hex(SHOP[Math.floor(drnd() * SHOP.length)]);
      bb.box(Lt.x0 - 0.1, 0, Lt.z0 - 0.1, Lt.x1 + 0.1, 3.4, Lt.z1 + 0.1, shop, false);
      var dark = mulc(cc, 0.62);
      bb.box(Lt.x0 - 0.25, Lt.h - 0.6, Lt.z0 - 0.25, Lt.x1 + 0.25, Lt.h, Lt.z1 + 0.25, dark, false);
      var pw = 0.35, ph = 0.9;
      bb.box(Lt.x0, Lt.h, Lt.z0, Lt.x1, Lt.h + ph, Lt.z0 + pw, dark, false);
      bb.box(Lt.x0, Lt.h, Lt.z1 - pw, Lt.x1, Lt.h + ph, Lt.z1, dark, false);
      bb.box(Lt.x0, Lt.h, Lt.z0 + pw, Lt.x0 + pw, Lt.h + ph, Lt.z1 - pw, dark, false);
      bb.box(Lt.x1 - pw, Lt.h, Lt.z0 + pw, Lt.x1, Lt.h + ph, Lt.z1 - pw, dark, false);
      // outward faces
      var faces = [];
      if (Lt.z1 >= Lt.cz + 30) faces.push(0);     // +z
      if (Lt.z0 <= Lt.cz - 30) faces.push(1);     // -z
      if (Lt.x1 >= Lt.cx + 30) faces.push(2);     // +x
      if (Lt.x0 <= Lt.cx - 30) faces.push(3);     // -x
      var fi, fc, nAw, aw, ac, ax0, ax1, ay0 = 2.85, ay1 = 3.45, ao = 1.3, alen, au;
      for (fi = 0; fi < faces.length; fi++) {
        fc = faces[fi];
        alen = (fc < 2) ? wx : wz;
        nAw = Math.max(1, Math.floor(alen / 7));
        for (aw = 0; aw < nAw; aw++) {
          ac = hex(AWN[Math.floor(drnd() * AWN.length)]);
          var seg = alen / nAw; au = -alen / 2 + aw * seg + 0.6; var ae = au + seg - 1.2;
          // lit shop window (emissive at dusk/night) + spill glow
          var gc = GLASS[Math.floor(drnd() * GLASS.length)], gm0 = (au + ae) / 2, gw = (ae - au) * 0.8;
          if (fc === 0) signQuad(shb, mx + gm0, 1.5, Lt.z1 + 0.16, gw, 1.9, 0, 1, null, gc);
          else if (fc === 1) signQuad(shb, mx + gm0, 1.5, Lt.z0 - 0.16, gw, 1.9, 0, -1, null, gc);
          else if (fc === 2) signQuad(shb, Lt.x1 + 0.16, 1.5, mz + gm0, gw, 1.9, 1, 0, null, gc);
          else signQuad(shb, Lt.x0 - 0.16, 1.5, mz + gm0, gw, 1.9, -1, 0, null, gc);
          if (drnd() < 0.5) glowP.push(fc === 2 ? Lt.x1 + 0.9 : fc === 3 ? Lt.x0 - 0.9 : mx + gm0, 1.6, fc === 0 ? Lt.z1 + 0.9 : fc === 1 ? Lt.z0 - 0.9 : mz + gm0), glowC.push(gc[0] * 0.3, gc[1] * 0.3, gc[2] * 0.3);
          if (fc === 0) { ax0 = mx + au; ax1 = mx + ae; var zz = Lt.z1 + 0.1;
            bb.quad([ax0, ay0, zz + ao], [ax1, ay0, zz + ao], [ax1, ay1, zz], [ax0, ay1, zz], [0, 0.5, 0.87], null, ac);
            bb.quad([ax0, ay1, zz], [ax1, ay1, zz], [ax1, ay0, zz + ao], [ax0, ay0, zz + ao], [0, -0.5, -0.87], null, mulc(ac, 0.55)); }
          else if (fc === 1) { ax0 = mx + au; ax1 = mx + ae; var zy = Lt.z0 - 0.1;
            bb.quad([ax1, ay0, zy - ao], [ax0, ay0, zy - ao], [ax0, ay1, zy], [ax1, ay1, zy], [0, 0.5, -0.87], null, ac);
            bb.quad([ax1, ay1, zy], [ax0, ay1, zy], [ax0, ay0, zy - ao], [ax1, ay0, zy - ao], [0, -0.5, 0.87], null, mulc(ac, 0.55)); }
          else if (fc === 2) { ax0 = mz + au; ax1 = mz + ae; var xx = Lt.x1 + 0.1;
            bb.quad([xx + ao, ay0, ax1], [xx + ao, ay0, ax0], [xx, ay1, ax0], [xx, ay1, ax1], [0.87, 0.5, 0], null, ac);
            bb.quad([xx, ay1, ax1], [xx, ay1, ax0], [xx + ao, ay0, ax0], [xx + ao, ay0, ax1], [-0.87, -0.5, 0], null, mulc(ac, 0.55)); }
          else { ax0 = mz + au; ax1 = mz + ae; var xw = Lt.x0 - 0.1;
            bb.quad([xw - ao, ay0, ax0], [xw - ao, ay0, ax1], [xw, ay1, ax1], [xw, ay1, ax0], [-0.87, 0.5, 0], null, ac);
            bb.quad([xw, ay1, ax0], [xw, ay1, ax1], [xw - ao, ay0, ax1], [xw - ao, ay0, ax0], [0.87, -0.5, 0], null, mulc(ac, 0.55)); }
        }
      }
      // facade sign panel
      for (var sn = 0; sn < 2; sn++) if (faces.length && drnd() < (sn ? 0.4 : 0.8) && signCount < 120) {
        fc = faces[Math.floor(drnd() * faces.length)];
        var cell = Math.floor(drnd() * RAND_SIGNS), sw = Math.min(7, ((fc < 2) ? wx : wz) * 0.7), sy = Math.min(Lt.h - 1.4, sn ? 4.1 : 5.3);
        if (sn) sw *= 0.6;
        var sxn = 0, szn = 0, spx = mx, spz = mz;
        if (fc === 0) { szn = 1; spz = Lt.z1 + 0.22; } else if (fc === 1) { szn = -1; spz = Lt.z0 - 0.22; }
        else if (fc === 2) { sxn = 1; spx = Lt.x1 + 0.22; } else { sxn = -1; spx = Lt.x0 - 0.22; }
        signQuad(sb, spx, sy, spz, sw, 1.9, sxn, szn, cellUV(cell), [1, 1, 1]);
        glowAt(spx + sxn * 0.7, sy, spz + szn * 0.7, SIGNS[cell][3], 0.8);
        signCount++;
      }
      // roof billboard
      if (faces.length && Lt.h < 42 && Lt.h > 10 && drnd() < 0.3) {
        fc = faces[Math.floor(drnd() * faces.length)];
        var bc = Math.floor(drnd() * RAND_SIGNS), bw = Math.min(11, ((fc < 2) ? wx : wz) * 0.7), by = Lt.h + ph + 3.6;
        var bnx = 0, bnz = 0, bpx = mx, bpz = mz, off = 0.9;
        if (fc === 0) { bnz = 1; bpz = Lt.z1 - off; } else if (fc === 1) { bnz = -1; bpz = Lt.z0 + off; }
        else if (fc === 2) { bnx = 1; bpx = Lt.x1 - off; } else { bnx = -1; bpx = Lt.x0 + off; }
        signQuad(sb, bpx, by, bpz, bw, 4.2, bnx, bnz, cellUV(bc), [1, 1, 1]);
        signQuad(sb, bpx - bnx * 0.12, by, bpz - bnz * 0.12, bw, 4.2, -bnx, -bnz, cellUV(bc), [0.18, 0.18, 0.2]);
        var pdx = bnz !== 0 ? bw * 0.35 : 0, pdz = bnx !== 0 ? bw * 0.35 : 0;
        bb.box(bpx - pdx - 0.15, Lt.h + ph, bpz - pdz - 0.15, bpx - pdx + 0.15, by - 1.6, bpz - pdz + 0.15, hex(0x40444a), false);
        bb.box(bpx + pdx - 0.15, Lt.h + ph, bpz + pdz - 0.15, bpx + pdx + 0.15, by - 1.6, bpz + pdz + 0.15, hex(0x40444a), false);
        glowAt(bpx + bnx * 1.2, by, bpz + bnz * 1.2, SIGNS[bc][3], 1.0);
      }
      // art-deco neon stripe near the top
      if (drnd() < 0.4) {
        var nc = cStripeN[Math.floor(drnd() * cStripeN.length)], sy2 = Lt.h - 1.4;
        sb.box(Lt.x0 - 0.18, sy2, Lt.z0 - 0.18, Lt.x1 + 0.18, sy2 + 0.22, Lt.z1 + 0.18, nc, false);
        glowAt(mx, sy2, Lt.z1 + 1.2, NEON[cStripeN.indexOf(nc)], 0.5);
      }
      // setbacks + rooftop gear
      if (Lt.h > 45) {
        var hx = wx * 0.3, hz = wz * 0.3, th = Lt.h * 0.22;
        bb.box(mx - hx, Lt.h, mz - hz, mx + hx, Lt.h + th, mz + hz, cc, dr(22, 34));
        bb.box(mx - 0.3, Lt.h + th, mz - 0.3, mx + 0.3, Lt.h + th + 8, mz + 0.3, hex(0x888888), false);
        airP.push(mx, Lt.h + th + 8.4, mz); airC.push(1, 0.1, 0.08);
      } else {
        if (Lt.h > 26 && drnd() < 0.55) {
          var tw = 5 + drnd() * 3;
          bb.box(Lt.x0 + 5, Lt.h, Lt.z0 + 5, Lt.x1 - 5, Lt.h + tw, Lt.z1 - 5, mulc(cc, 0.95), dr(22, 34));
        }
        if (Lt.h > 14) {
          bb.box(Lt.x0 + 2, Lt.h, Lt.z0 + 2, Lt.x0 + 4.2, Lt.h + 1.6, Lt.z0 + 4.8, hex(0x6c7076), false);                   // AC unit
          bb.box(Lt.x0 + 3, Lt.h, Lt.z1 - 6.5, Lt.x0 + 5.8, Lt.h + 2.3, Lt.z1 - 4, hex(0x8a8c90), false);      // stair hatch
          bb.box(Lt.x0 + 2.9, Lt.h + 2.3, Lt.z1 - 6.6, Lt.x0 + 5.9, Lt.h + 2.45, Lt.z1 - 3.9, hex(0x55585e), false);
          bb.cyl(Lt.x0 + 9, Lt.h, Lt.z1 - 3, 0.4, 1.1, 8, hex(0x9a9ca0)); bb.cyl(Lt.x0 + 11, Lt.h, Lt.z1 - 3, 0.3, 0.8, 8, hex(0x8a8c90));
          if (drnd() < 0.6) bb.box(Lt.x0 + 5, Lt.h, Lt.z0 + 2, Lt.x0 + 7, Lt.h + 1.3, Lt.z0 + 4, hex(0x7b7f86), false);
          if (drnd() < 0.5) {   // water tank on legs
            var tx = Lt.x1 - 3.5, tz = Lt.z1 - 3.5;
            bb.box(tx - 1.2, Lt.h, tz - 1.2, tx - 0.9, Lt.h + 1.4, tz - 0.9, hex(0x4a3a2a), false);
            bb.box(tx + 0.9, Lt.h, tz - 1.2, tx + 1.2, Lt.h + 1.4, tz - 0.9, hex(0x4a3a2a), false);
            bb.box(tx - 1.2, Lt.h, tz + 0.9, tx - 0.9, Lt.h + 1.4, tz + 1.2, hex(0x4a3a2a), false);
            bb.box(tx + 0.9, Lt.h, tz + 0.9, tx + 1.2, Lt.h + 1.4, tz + 1.2, hex(0x4a3a2a), false);
            bb.cyl(tx, Lt.h + 1.4, tz, 1.4, 2.2, 10, hex(0x8a6a4a));
            bb.cyl(tx, Lt.h + 3.6, tz, 1.5, 0.8, 10, hex(0x5a4a3a), 0);
          }
          if (drnd() < 0.5) {   // antenna
            var ax = Lt.x1 - 3, az = Lt.z0 + 3;
            bb.box(ax - 0.08, Lt.h, az - 0.08, ax + 0.08, Lt.h + 7, az + 0.08, hex(0x9a9a9a), false);
            bb.box(ax - 0.9, Lt.h + 5.5, az - 0.05, ax + 0.9, Lt.h + 5.65, az + 0.05, hex(0x9a9a9a), false);
          }
        }
      }
    }
    // ---------- v4 zone architecture (merged into bb / sb / shb + neon, zone-decor, detail and pool builders) ----------
    var nb = new Builder(), zb = new Builder(), det = new Builder(), poolB = new Builder();
    var cWhite = hex(0xf4f1ea), cDarkG = hex(0x3a3d42);
    var zi, H, nc, hc;
    function awningX(fx, sx, za, zb2, col) {   // sloped awning on a facade facing +-x
      var ao = 1.4, y0 = 2.85, y1 = 3.45;
      if (sx > 0) { zb.quad([fx + ao, y0, zb2], [fx + ao, y0, za], [fx, y1, za], [fx, y1, zb2], [0.87, 0.5, 0], null, col); }
      else { zb.quad([fx - ao, y0, za], [fx - ao, y0, zb2], [fx, y1, zb2], [fx, y1, za], [-0.87, 0.5, 0], null, col); }
    }
    function gableRoof(x0, x1, z0, z1, h, rise, col) {   // ridge along x
      var rz = (z0 + z1) / 2, ry = h + rise, ox0 = x0 - 0.5, ox1 = x1 + 0.5, oz0 = z0 - 0.6, oz1 = z1 + 0.6, yl = h - 0.25;
      bb.quad([ox0, yl, oz1], [ox1, yl, oz1], [ox1, ry, rz], [ox0, ry, rz], [0, 0.8, 0.6], null, col);
      bb.quad([ox1, yl, oz0], [ox0, yl, oz0], [ox0, ry, rz], [ox1, ry, rz], [0, 0.8, -0.6], null, col);
      bb.quad([ox0, ry, rz], [ox1, ry, rz], [ox1, yl, oz1], [ox0, yl, oz1], [0, -1, 0], null, mulc(col, 0.5));
      bb.quad([ox1, ry, rz], [ox0, ry, rz], [ox0, yl, oz0], [ox1, yl, oz0], [0, -1, 0], null, mulc(col, 0.5));
      var wc = mulc(col, 0.9);
      bb.tri([x1, h, z1], [x1, h, z0], [x1, ry - 0.1, rz], [1, 0, 0], wc);
      bb.tri([x0, h, z0], [x0, h, z1], [x0, ry - 0.1, rz], [-1, 0, 0], wc);
    }

    function gableRoofZ(x0, x1, z0, z1, h, rise, col) {   // ridge along z
      var rx = (x0 + x1) / 2, ry = h + rise, ox0 = x0 - 0.5, ox1 = x1 + 0.5, oz0 = z0 - 0.5, oz1 = z1 + 0.5, yl = h - 0.2;
      bb.quad([ox1, yl, oz1], [ox1, yl, oz0], [rx, ry, oz0], [rx, ry, oz1], [0.8, 0.6, 0], null, col);
      bb.quad([ox0, yl, oz0], [ox0, yl, oz1], [rx, ry, oz1], [rx, ry, oz0], [-0.8, 0.6, 0], null, col);
      bb.tri([x0, h, z1], [x1, h, z1], [rx, ry - 0.1, z1], [0, 0, 1], mulc(col, 0.9));
      bb.tri([x1, h, z0], [x0, h, z0], [rx, ry - 0.1, z0], [0, 0, -1], mulc(col, 0.9));
    }

    // Neon Beach art-deco hotels: pastel bodies, rounded corner towers, eyebrow ledges, neon trim, name signs
    for (zi = 0; zi < hotels.length; zi++) {
      H = hotels[zi]; hc = hex(H.col); nc = hex(H.neon);
      var hx0 = H.x0, hx1 = H.x1, hz0 = H.z0, hz1 = H.z1, hh = H.h, RR = 3, zc = H.zc;
      if (H.face > 0) {
        bb.box(hx0, 0, hz0, hx1 - RR, hh, hz1, hc, 18);
        bb.box(hx1 - RR, 0, hz0 + RR, hx1, hh, hz1 - RR, hc, 18);
        bb.cyl(hx1 - RR, 0, hz0 + RR, RR, hh + 1.6, 12, mulc(hc, 1.03));
        bb.cyl(hx1 - RR, 0, hz1 - RR, RR, hh + 1.6, 12, mulc(hc, 1.03));
        bb.box(hx0 - 0.2, hh - 0.5, hz0 - 0.2, hx1 - RR, hh + 0.4, hz1 + 0.2, cWhite, false);
        for (var fy = 3.6; fy < hh - 1.5; fy += 3.3) bb.box(hx1, fy, hz0 + RR, hx1 + 0.55, fy + 0.14, hz1 - RR, cWhite, false);
        // neon trim: top band, ground-floor band, corner rings, vertical fin edge
        nb.box(hx1 + 0.02, hh - 0.9, hz0 + RR, hx1 + 0.14, hh - 0.7, hz1 - RR, nc, false);
        nb.box(hx1 + 0.02, 3.35, hz0 + RR, hx1 + 0.14, 3.5, hz1 - RR, nc, false);
        nb.cyl(hx1 - RR, hh - 0.9, hz0 + RR, RR + 0.06, 0.2, 12, nc, RR + 0.06);
        nb.cyl(hx1 - RR, hh - 0.9, hz1 - RR, RR + 0.06, 0.2, 12, nc, RR + 0.06);
        nb.cyl(hx1 - RR, hh + 1.45, hz0 + RR, RR + 0.04, 0.15, 12, nc, RR + 0.04);
        nb.cyl(hx1 - RR, hh + 1.45, hz1 - RR, RR + 0.04, 0.15, 12, nc, RR + 0.04);
        var finZ = hz0 + RR + 2;
        bb.box(hx1, 4, finZ - 0.3, hx1 + 1.6, hh + 3.5, finZ + 0.3, cWhite, false);
        nb.box(hx1 + 1.6, 4, finZ - 0.1, hx1 + 1.72, hh + 3.5, finZ + 0.1, nc, false);
        // parapet sign with the hotel name
        bb.box(hx1 - 1.1, hh, zc - 6.5, hx1 - 0.6, hh + 3, zc + 6.5, cWhite, false);
        signQuad(sb, hx1 - 0.45, hh + 1.5, zc, 12, 2.6, 1, 0, cellUV(H.sign), [1, 1, 1]);
        glowAt(hx1 + 1.4, hh + 1.5, zc, SIGNS[H.sign][3], 1.1);
        glowAt(hx1 + 1.2, hh - 0.8, zc - 6, H.neon, 0.7); glowAt(hx1 + 1.2, hh - 0.8, zc + 6, H.neon, 0.7);
        glowAt(hx1 + 2.2, hh * 0.6, finZ, H.neon, 0.8);
        // lobby glass + awning
        var gcH = GLASS[Math.floor(drnd() * GLASS.length)];
        signQuad(shb, hx1 + 0.16, 1.6, zc, Math.min(14, hz1 - hz0 - 2 * RR - 2), 2.3, 1, 0, null, gcH);
        glowP.push(hx1 + 1, 1.6, zc); glowC.push(gcH[0] * 0.35, gcH[1] * 0.35, gcH[2] * 0.35);
        awningX(hx1 + 0.1, 1, zc - 5, zc + 5, hex(AWN[Math.floor(drnd() * AWN.length)]));
        if (H.shop) {
          signQuad(sb, hx1 + 0.24, 4.4, zc, 8, 1.8, 1, 0, cellUV(H.shop.sign), [1, 1, 1]);
          glowAt(hx1 + 1.0, 4.4, zc, SIGNS[H.shop.sign][3], 0.9);
        }
        if (H.apartment) {   // Luna's apartment door: canopy + warm lamps
          zb.box(hx1, 3.0, zc - 2, hx1 + 2.6, 3.2, zc + 2, hex(0x2a6fba), false);
          zb.box(hx1 + 2.45, 0, zc - 1.9, hx1 + 2.6, 3.0, zc - 1.75, cWhite, false); zb.box(hx1 + 2.45, 0, zc + 1.75, hx1 + 2.6, 3.0, zc + 1.9, cWhite, false);
          glowAt(hx1 + 2.3, 2.8, zc - 1.8, 0xffd890, 0.9); glowAt(hx1 + 2.3, 2.8, zc + 1.8, 0xffd890, 0.9);
        }
      } else {   // north resorts, front faces -z
        bb.box(hx0, 0, hz0 + RR, hx1, hh, hz1, hc, 18);
        bb.box(hx0 + RR, 0, hz0, hx1 - RR, hh, hz0 + RR, hc, 18);
        bb.cyl(hx0 + RR, 0, hz0 + RR, RR, hh + 2, 12, mulc(hc, 1.03));
        bb.cyl(hx1 - RR, 0, hz0 + RR, RR, hh + 2, 12, mulc(hc, 1.03));
        for (var fy2 = 3.6; fy2 < hh - 1.5; fy2 += 3.3) bb.box(hx0 + RR, fy2, hz0 - 0.55, hx1 - RR, fy2 + 0.14, hz0, cWhite, false);
        nb.box(hx0 + RR, hh - 0.9, hz0 - 0.14, hx1 - RR, hh - 0.7, hz0 - 0.02, nc, false);
        nb.box(hx0 + RR, 3.35, hz0 - 0.14, hx1 - RR, 3.5, hz0 - 0.02, nc, false);
        nb.cyl(hx0 + RR, hh + 1.8, hz0 + RR, RR + 0.04, 0.2, 12, nc, RR + 0.04);
        nb.cyl(hx1 - RR, hh + 1.8, hz0 + RR, RR + 0.04, 0.2, 12, nc, RR + 0.04);
        var xcR = (hx0 + hx1) / 2;
        bb.box(xcR - 8, hh, hz0 + 0.6, xcR + 8, hh + 3.4, hz0 + 1.1, cWhite, false);
        signQuad(sb, xcR, hh + 1.7, hz0 + 0.45, 14, 3, 0, -1, cellUV(H.sign), [1, 1, 1]);
        glowAt(xcR, hh + 1.7, hz0 - 1.2, SIGNS[H.sign][3], 1.2);
        signQuad(shb, xcR, 1.6, hz0 - 0.16, 16, 2.3, 0, -1, null, GLASS[0]);
      }
    }

    // quadrant storefronts (24/7, Ammu-Swarm, Threads)
    for (zi = 0; zi < shopLots.length; zi++) {
      var SL = shopLots[zi], D = SL.def, sxs = SL.sx, fxs = sxs > 0 ? SL.x1 : SL.x0, scol = D.type === 'gun' ? hex(0x4a4f55) : (D.type === 'clothes' ? hex(0xe8d0e0) : hex(0xe6e2d6));
      bbBrick.box(SL.x0, 0, SL.z0, SL.x1, SL.h, SL.z1, brickTint, 22);
      bb.box(SL.x0 - 0.25, SL.h - 0.6, SL.z0 - 0.25, SL.x1 + 0.25, SL.h, SL.z1 + 0.25, mulc(scol, 0.6), false);
      bb.box(Math.min(fxs, fxs - sxs * 0.3), 0, SL.z0, Math.max(fxs, fxs - sxs * 0.3) + 0.02, 3.6, SL.z1, D.type === 'gun' ? hex(0x2a2a2e) : hex(0x30343a), false);
      var gcs = D.type === 'gun' ? [1, 0.55, 0.45] : GLASS[zi % GLASS.length];
      signQuad(shb, fxs + sxs * 0.16, 1.6, SL.zc, 16, 2.4, sxs, 0, null, gcs);
      signQuad(sb, fxs + sxs * 0.24, 4.5, SL.zc, 11, 2.2, sxs, 0, cellUV(D.sign), [1, 1, 1]);
      glowAt(fxs + sxs * 1.2, 4.5, SL.zc, SIGNS[D.sign][3], 1.0);
      glowP.push(fxs + sxs * 1.2, 1.6, SL.zc); glowC.push(gcs[0] * 0.4, gcs[1] * 0.4, gcs[2] * 0.4);
      awningX(fxs + sxs * 0.1, sxs, SL.zc - 9, SL.zc - 1.5, hex(AWN[zi % AWN.length]));
      awningX(fxs + sxs * 0.1, sxs, SL.zc + 1.5, SL.zc + 9, hex(AWN[zi % AWN.length]));
      zb.box(Math.min(fxs, fxs + sxs * 0.08), 0, SL.zc - 0.9, Math.max(fxs, fxs + sxs * 0.08), 2.4, SL.zc + 0.9, hex(0x1a1a1e), false);   // door
    }

    // gas stations: kiosk, canopy with lit underside, pumps, price pylon
    for (zi = 0; zi < stations.length; zi++) {
      var ST = stations[zi], K = ST.K, gsx = ST.sx, kfx = gsx > 0 ? K.x1 : K.x0;
      bb.box(K.x0, 0, K.z0, K.x1, 4.2, K.z1, hex(0xeeeeee), false);
      bb.box(K.x0 - 0.2, 3.6, K.z0 - 0.2, K.x1 + 0.2, 4.4, K.z1 + 0.2, hex(0x1f4aa0), false);
      signQuad(shb, kfx + gsx * 0.14, 1.5, ST.kzc, Math.abs(K.z1 - K.z0) - 2, 2.2, gsx, 0, null, [0.85, 1, 0.9]);
      signQuad(sb, kfx + gsx * 0.24, 3.95, ST.kzc, 6, 0.7, gsx, 0, cellUV(ST.def.sign), [1, 1, 1]);
      var cx0c = ST.ccx - 7.5, cx1c = ST.ccx + 7.5, cz0c = ST.ccz - 9.5, cz1c = ST.ccz + 9.5;
      zb.box(cx0c, 5, cz0c, cx1c, 5.7, cz1c, hex(0xf2f2f2), false);
      nb.box(cx0c - 0.05, 5.2, cz0c - 0.05, cx1c + 0.05, 5.5, cz1c + 0.05, hex(0xff4a3a), false);
      shb.quad([cx0c + 0.5, 4.97, cz0c + 0.5], [cx1c - 0.5, 4.97, cz0c + 0.5], [cx1c - 0.5, 4.97, cz1c - 0.5], [cx0c + 0.5, 4.97, cz1c - 0.5], [0, -1, 0], null, [1, 0.97, 0.9]);
      for (var ppx = -1; ppx <= 1; ppx += 2) for (var ppz = -1; ppz <= 1; ppz += 2) zb.box(ST.ccx + ppx * 6 - 0.25, 0, ST.ccz + ppz * 8 - 0.25, ST.ccx + ppx * 6 + 0.25, 5, ST.ccz + ppz * 8 + 0.25, hex(0xd8d8d8), false);
      for (var pmi = -1; pmi <= 1; pmi += 2) {
        var pzc = ST.ccz + pmi * 4.5;
        zb.box(ST.ccx - 0.9, 0, pzc - 2, ST.ccx + 0.9, 0.2, pzc + 2, hex(0xb0b0aa), false);
        zb.box(ST.ccx - 0.5, 0.2, pzc - 1.3, ST.ccx + 0.5, 1.6, pzc + 1.3, hex(0xd03a2a), false);
        nb.box(ST.ccx - 0.52, 1.0, pzc - 0.5, ST.ccx + 0.52, 1.4, pzc + 0.5, hex(0x7df9ff), false);
        glowAt(ST.ccx, 4.6, pzc, 0xfff4e0, 1.0);
      }
      glowAt(ST.ccx - 5, 4.6, ST.ccz, 0xfff4e0, 0.8); glowAt(ST.ccx + 5, 4.6, ST.ccz, 0xfff4e0, 0.8);
      var pyx = ST.pylon.x, pyz = ST.pylon.z;
      zb.box(pyx - 0.3, 0, pyz - 0.3, pyx + 0.3, 5, pyz + 0.3, hex(0x55585e), false);
      zb.box(pyx - 0.25, 5, pyz - 1.7, pyx + 0.25, 7.2, pyz + 1.7, hex(0x14204a), false);
      signQuad(sb, pyx + 0.27, 6.1, pyz, 3.3, 1.0, 1, 0, cellUV(ST.def.sign), [1, 1, 1]);
      signQuad(sb, pyx - 0.27, 6.1, pyz, 3.3, 1.0, -1, 0, cellUV(ST.def.sign), [1, 1, 1]);
      glowAt(pyx, 6.1, pyz, 0xffb347, 0.9);
    }

    // Palm Grove houses: gable roofs, garages, fenced backyards, pools
    for (zi = 0; zi < houses.length; zi++) {
      var Hs = houses[zi], hcol = hex(Hs.col), fz = Hs.fz, frt = Hs.front;
      bb.box(Hs.x0, 0, Hs.z0, Hs.x1, Hs.h, Hs.z1, hcol, 14);
      gableRoof(Hs.x0, Hs.x1, Hs.z0, Hs.z1, Hs.h, 2.4, hex(Hs.roof));
      var dz0 = Math.min(frt, frt + fz * 0.1), dz1 = Math.max(frt, frt + fz * 0.1);
      zb.box(Hs.xc - 0.6, 0, dz0, Hs.xc + 0.6, 2.3, dz1, hex(0x6a3e26), false);   // front door
      zb.box(Hs.xc - 1.4, 2.5, Math.min(frt, frt + fz * 1.4), Hs.xc + 1.4, 2.65, Math.max(frt, frt + fz * 1.4), cWhite, false);   // porch roof
      zb.flat(Hs.xc - 0.8, Math.min(frt, frt + fz * 5), Hs.xc + 0.8, Math.max(frt, frt + fz * 5), 0.03, hex(0xb8b2a4));   // path
      if (Hs.garage) {
        var gx = Hs.xc + Hs.garage * 3.6;
        zb.box(gx - 1.7, 0, dz0, gx + 1.7, 2.4, dz1, hex(0xdedad0), false);
        zb.flat(gx - 1.7, Math.min(frt, frt + fz * 6), gx + 1.7, Math.max(frt, frt + fz * 6), 0.035, hex(0x9a968c));
      }
      if (Hs.safe) glowAt(Hs.xc, 2.4, frt + fz * 0.8, 0xffd890, 1.0);
      var Y = Hs.yard;
      if (Y) {
        if (!Hs.pool) park.flat(Y.x0, Y.z0, Y.x1, Y.z1, 0.065, GC.lawn);
        var fcol = hex(drnd() < 0.5 ? 0xf2efe6 : 0x9a7a5a), yb = fz > 0 ? Y.z0 : Y.z1;
        det.box(Y.x0, 0, Math.min(yb, yb + 0.08), Y.x1, 1.1, Math.max(yb, yb + 0.08), fcol, false);
        det.box(Y.x0, 0, Y.z0, Y.x0 + 0.08, 1.1, Y.z1, fcol, false);
        det.box(Y.x1 - 0.08, 0, Y.z0, Y.x1, 1.1, Y.z1, fcol, false);
        if (Hs.pool) {
          var pcx = (Y.x0 + Y.x1) / 2, pcz = (Y.z0 + Y.z1) / 2;
          park.flat(Y.x0, Y.z0, Y.x1, pcz - 2, 0.065, GC.lawn);
          park.flat(Y.x0, pcz + 2, Y.x1, Y.z1, 0.065, GC.lawn);
          park.flat(Y.x0, pcz - 2, pcx - 3.5, pcz + 2, 0.065, GC.lawn);
          park.flat(pcx + 3.5, pcz - 2, Y.x1, pcz + 2, 0.065, GC.lawn);
          poolB.flat(pcx - 3.5, pcz - 2, pcx + 3.5, pcz + 2, 0.05, [1, 1, 1]);
          zb.box(pcx - 4, 0, pcz - 2.5, pcx + 4, 0.1, pcz - 2, cWhite, false); zb.box(pcx - 4, 0, pcz + 2, pcx + 4, 0.1, pcz + 2.5, cWhite, false);
          zb.box(pcx - 4, 0, pcz - 2, pcx - 3.5, 0.1, pcz + 2, cWhite, false); zb.box(pcx + 3.5, 0, pcz - 2, pcx + 4, 0.1, pcz + 2, cWhite, false);
          glowP.push(pcx, 0.4, pcz); glowC.push(0.05, 0.25, 0.3);
        }
      }
    }

    // warehouses (corrugated walls, roll-up doors), container stacks, gantry cranes
    for (zi = 0; zi < warehouses.length; zi++) {
      var Wh = warehouses[zi], wcol = hex(Wh.col);
      bbBrick.box(Wh.x0, 0, Wh.z0, Wh.x1, Wh.h, Wh.z1, brickTint, 28);
      gableRoof(Wh.x0 + 0.5, Wh.x1 - 0.5, Wh.z0 + 0.6, Wh.z1 - 0.6, Wh.h, 1.6, mulc(wcol, 0.75));
      var rib = mulc(wcol, 0.78);
      for (var rx2 = Wh.x0 + 1.5; rx2 < Wh.x1 - 1; rx2 += 3) {
        det.box(rx2, 0, Wh.z0 - 0.08, rx2 + 0.25, Wh.h, Wh.z0, rib, false);
        det.box(rx2, 0, Wh.z1, rx2 + 0.25, Wh.h, Wh.z1 + 0.08, rib, false);
      }
      for (var dxw = Wh.x0 + 6; dxw < Wh.x1 - 6; dxw += 14) {
        zb.box(dxw, 0, Wh.z0 - 0.12, dxw + 5, 4.5, Wh.z0, hex(0x8a8e94), false);
        zb.box(dxw, 0, Wh.z1, dxw + 5, 4.5, Wh.z1 + 0.12, hex(0x8a8e94), false);
        glowAt(dxw + 2.5, 5.2, Wh.z0 - 0.6, 0xffc070, 0.6);
      }
    }
    for (zi = 0; zi < stacks.length; zi++) {
      var Sk = stacks[zi];
      for (var lv = 0; lv < Sk.n; lv++) {
        var ccol = hex(Sk.cols[lv]);
        zb.box(Sk.x0, lv * 2.6, Sk.z0, Sk.x1, lv * 2.6 + 2.55, Sk.z1, ccol, false);
        zb.box(Sk.x0 - 0.03, lv * 2.6 + 2.2, Sk.z0 - 0.03, Sk.x1 + 0.03, lv * 2.6 + 2.55, Sk.z1 + 0.03, mulc(ccol, 0.7), false);
      }
    }
    var cCrane = hex(0xe0a020), cCrane2 = hex(0xc0392b);
    for (zi = 0; zi < cranes.length; zi++) {
      var crx = cranes[zi].x;
      for (var lg = -1; lg <= 1; lg += 2) {
        zb.box(crx + lg * 6 - 0.5, 0, -424, crx + lg * 6 + 0.5, 26, -423, cCrane, false);
        zb.box(crx + lg * 6 - 0.5, 0, -412, crx + lg * 6 + 0.5, 26, -411, cCrane, false);
        zb.box(crx + lg * 6 - 0.45, 24, -424, crx + lg * 6 + 0.45, 25.2, -411, cCrane, false);
        zb.box(crx + lg * 6 - 0.4, 7, -424, crx + lg * 6 + 0.4, 7.8, -411, cCrane, false);
      }
      zb.box(crx - 6.5, 25.2, -424.2, crx + 6.5, 26.6, -422.8, cCrane, false);
      zb.box(crx - 6.5, 25.2, -412.2, crx + 6.5, 26.6, -410.8, cCrane, false);
      zb.box(crx - 1.3, 26.6, -455, crx + 1.3, 28.2, -402, cCrane2, false);   // boom over the water
      zb.box(crx - 2, 28.2, -408, crx + 2, 33, -403, cCrane, false);
      zb.box(crx - 1.6, 23, -430, crx + 1.6, 26.6, -426, hex(0x30343a), false);   // cabin
      zb.box(crx - 2.2, 26.6, -404, crx + 2.2, 29, -400, hex(0x6a6e74), false);   // counterweight
      airP.push(crx, 33.4, -405.5, crx, 28.6, -454.5); airC.push(1, 0.1, 0.08, 1, 0.1, 0.08);
    }

    // Solara Causeway: concrete barriers, fascia, bow-string arches with hangers; port-road bridge barriers
    var bx0 = CANAL.x0 - 2, bx1 = CANAL.x1 + 2, cCon = hex(0xc8c4bb), cSteel = hex(0x2f6fa8);
    zb.box(bx0, 0, -361.2, bx1, 1.1, -360.6, cCon, false); zb.box(bx0, 0, -333.6, bx1, 1.1, -333, cCon, false);
    zb.box(bx0, -1.4, -361.3, bx1, 0.05, -360.9, hex(0x9a968e), false); zb.box(bx0, -1.4, -333.1, bx1, 0.05, -332.7, hex(0x9a968e), false);
    zb.box(bx0, 0, -411.4, bx1, 1.1, -410.8, cCon, false); zb.box(bx0, 0, -399.2, bx1, 1.1, -398.6, cCon, false);
    var arcZ = [-361.0, -333.2], AS = 16, ax0b = bx0 + 1, ax1b = bx1 - 1, apk = 10;
    for (var az2 = 0; az2 < 2; az2++) {
      var zA = arcZ[az2];
      for (var s2 = 0; s2 < AS; s2++) {
        var t0 = s2 / AS, t1 = (s2 + 1) / AS, xa0 = ax0b + (ax1b - ax0b) * t0, xa1 = ax0b + (ax1b - ax0b) * t1;
        var ya0 = 1.1 + apk * 4 * t0 * (1 - t0), ya1 = 1.1 + apk * 4 * t1 * (1 - t1);
        zb.quad([xa0, ya0, zA], [xa1, ya1, zA], [xa1, ya1 + 0.8, zA], [xa0, ya0 + 0.8, zA], [0, 0, 1], null, cSteel);
        zb.quad([xa0, ya0 + 0.8, zA], [xa1, ya1 + 0.8, zA], [xa1, ya1 + 0.8, zA + 0.01], [xa0, ya0 + 0.8, zA + 0.01], [0, 1, 0], null, cSteel);
        if (s2 > 0) zb.box(xa0 - 0.06, 1.1, zA - 0.06, xa0 + 0.06, ya0, zA + 0.06, hex(0xd8d8d8), false);
      }
      glowAt((ax0b + ax1b) / 2, 1.1 + apk + 1, zA, 0x6fd0ff, 0.8);
      nb.box(ax0b, 1.05, zA - 0.05, ax1b, 1.15, zA + 0.05, hex(0x6fd0ff), false);
    }

    // Neon Marina: clubhouse, piers with posts, quay bollards
    bb.box(266, 0, -418, 292, 7, -392, hex(0xf6f4ee), 20);
    bb.box(265.5, 6.4, -418.5, 292.5, 7.4, -391.5, hex(0x1f5fa0), false);
    nb.box(266, 3.3, -391.92, 292, 3.45, -391.8, hex(0x6fd0ff), false);
    bb.box(270, 7.4, -414, 288, 9.2, -396, hex(0xf6f4ee), 20);
    signQuad(sb, 279, 5.2, -391.7, 11, 2.2, 0, 1, cellUV(23), [1, 1, 1]);
    glowAt(279, 5.2, -390.5, 0x6fd0ff, 1.0);
    signQuad(shb, 279, 1.6, -391.84, 16, 2.4, 0, 1, null, GLASS[2]);
    for (zi = 0; zi < MPIERS.length; zi++) {
      var mpx = MPIERS[zi];
      wood.box(mpx - 1.5, -0.1, -432, mpx + 1.5, 0.25, -366, cBoard, false);
      for (var pz3 = -430; pz3 <= -370; pz3 += 8) {
        zb.cyl(mpx - 1.6, -1.5, pz3, 0.14, 2.3, 6, hex(0x4a3a2a)); zb.cyl(mpx + 1.6, -1.5, pz3, 0.14, 2.3, 6, hex(0x4a3a2a));
      }
      glowAt(mpx, 1.6, -431, 0xfff0c0, 0.7);
    }
    for (var bq2 = 304; bq2 < SHORE_X; bq2 += 6) zb.cyl(bq2, 0, -367.6, 0.22, 0.7, 6, hex(0x30343a));

    // Neon Beach: ocean pier, lifeguard towers, umbrellas, towels
    var cPile = hex(0x3a2a1c), cRail = hex(0xcfc6b4);
    wood.box(368, 0.1, PIER_Z - 3, 442, 0.3, PIER_Z + 3, cBoard, false);
    wood.box(428, 0.1, PIER_Z - 7, 442, 0.3, PIER_Z + 7, cBoard, false);
    for (var pxn = 384; pxn <= 440; pxn += 6) { zb.cyl(pxn, -3, PIER_Z - 2.6, 0.22, 3.15, 6, cPile); zb.cyl(pxn, -3, PIER_Z + 2.6, 0.22, 3.15, 6, cPile); }
    zb.box(380, 0.3, PIER_Z - 3.1, 428, 1.2, PIER_Z - 2.9, cRail, false); zb.box(380, 0.3, PIER_Z + 2.9, 428, 1.2, PIER_Z + 3.1, cRail, false);
    zb.box(428, 0.3, PIER_Z - 7.1, 442, 1.2, PIER_Z - 6.9, cRail, false); zb.box(428, 0.3, PIER_Z + 6.9, 442, 1.2, PIER_Z + 7.1, cRail, false);
    zb.box(441.9, 0.3, PIER_Z - 7, 442.1, 1.2, PIER_Z + 7, cRail, false);
    for (var plx = 386; plx <= 426; plx += 10) for (var ps = -1; ps <= 1; ps += 2) {
      zb.cyl(plx, 0.3, PIER_Z + ps * 2.9, 0.07, 3.6, 5, hex(0x2f3338));
      zb.cyl(plx, 3.9, PIER_Z + ps * 2.9, 0.22, 0.28, 6, hex(0xfff0c0));
      glowAt(plx, 4.05, PIER_Z + ps * 2.9, 0xffe0a0, 1.0);
    }
    zb.box(431, 0.3, PIER_Z - 3, 437, 3.4, PIER_Z + 3, hex(0xe6d8c0), false);
    zb.cyl(434, 3.4, PIER_Z, 4.5, 1.2, 4, hex(0x2a6fba), 0.3);
    nb.box(430.9, 2.6, PIER_Z - 3.05, 437.1, 2.75, PIER_Z + 3.05, hex(0xff3fa4), false);
    var LGC = [0xff8fb1, 0x7fdcd0, 0xffd36e, 0xb59cff];
    for (zi = 0; zi < world_lifeguards.length; zi++) {
      var lz = world_lifeguards[zi], lgc = hex(LGC[zi % LGC.length]);
      for (var lx2 = 351.2; lx2 <= 354.2; lx2 += 3) for (var lz2 = -1; lz2 <= 1; lz2 += 2) zb.box(lx2, 0, lz + lz2 * 1.05 - 0.1, lx2 + 0.2, 1.7, lz + lz2 * 1.05 + 0.1, cWhite, false);
      zb.box(351, 1.7, lz - 1.3, 354.4, 1.85, lz + 1.3, cWhite, false);
      zb.box(351.3, 1.85, lz - 1.1, 354.1, 3.3, lz + 1.1, lgc, false);
      zb.cyl(352.7, 3.3, lz, 2.2, 0.7, 4, hex(0xd0462f), 0.1);
      zb.box(354.1, 0, lz - 0.5, 356.4, 0.12, lz + 0.5, cWhite, false);   // ramp foot
      nb.box(354.12, 2.3, lz - 1.1, 354.2, 2.45, lz + 1.1, hex(LGC[(zi + 1) % LGC.length]), false);
    }
    var UMB = [0xff4d6d, 0xffd23f, 0x2ec4b6, 0xff8a3d, 0x4d9de0, 0xf2f2f2, 0xff7ad9];
    for (zi = 0; zi < 70; zi++) {
      var ux = dr(330, 372), uz = dr(-330, 440);
      if (Math.abs(uz - PIER_Z) < 10 || collide(ux, uz, 1.6)) continue;
      var uc = hex(UMB[Math.floor(drnd() * UMB.length)]);
      zb.cyl(ux, 0.0, uz, 0.05, 2.3, 5, hex(0xe8e8e8));
      zb.cyl(ux, 2.0, uz, 1.5, 0.5, 8, uc, 0.05);
      zb.cyl(ux, 2.0, uz, 1.51, 0.12, 8, mulc(uc, 0.7), 1.48);
      zb.flatRot(ux + dr(-1.5, 1.5), uz + dr(1, 2.5), 0.45, 1.0, dr(0, 6.28), 0.03, hex(UMB[Math.floor(drnd() * UMB.length)]));
      if (drnd() < 0.6) zb.flatRot(ux + dr(-2, 2), uz - dr(1, 2.5), 0.45, 1.0, dr(0, 6.28), 0.03, hex(UMB[Math.floor(drnd() * UMB.length)]));
    }

    // Sawgrass Wetlands: stilt shacks with porches/stairs, reeds
    for (zi = 0; zi < shacks.length; zi++) {
      var Sh = shacks[zi], shc = hex(Sh.col), sx0 = Sh.x0, sx1 = Sh.x1, sz0 = Sh.z0, sz1 = Sh.z1, szc = Sh.zc;
      for (var sxx = 0; sxx < 3; sxx++) for (var szz = 0; szz < 2; szz++) {
        var stx = sx0 - 0.4 + sxx * (sx1 - sx0 + 2.4) / 2, stz = szz ? sz1 + 0.3 : sz0 - 0.3;
        zb.box(stx - 0.15, -1, stz - 0.15, stx + 0.15, 1.7, stz + 0.15, hex(0x4a3a2a), false);
      }
      wood.box(sx0 - 0.6, 1.6, sz0 - 0.6, sx1 + 2.0, 1.8, sz1 + 0.6, cBoard, false);
      bb.box(sx0, 1.8, sz0, sx1, 4.4, sz1, shc, false);
      gableRoofZ(sx0, sx1, sz0, sz1, 4.4, 1.4, hex(0x8a7a6a));
      zb.box(sx1, 1.8, szc - 0.6, sx1 + 0.06, 3.9, szc + 0.6, hex(0x3a2a1a), false);
      signQuad(shb, sx1 + 0.08, 3.1, szc + 2, 1.2, 0.9, 1, 0, null, [1, 0.8, 0.5]);
      for (var stp = 0; stp < 4; stp++) wood.box(sx1 + 2 + stp * 0.45, 0, szc - 0.7, sx1 + 2.45 + stp * 0.45, 1.6 - stp * 0.4, szc + 0.7, cBoard, false);
      glowAt(sx1 + 1.2, 3.6, szc, 0xffc070, Sh.safe ? 1.1 : 0.6);
    }
    var reedCol = [hex(0x6a7a3a), hex(0x7f8a44), hex(0x5a6a30)];
    for (zi = 0; zi < 520; zi++) {
      var rx3 = dr(-446, -362), rz3 = dr(-440, 440);
      if (Math.abs(rx3 + 398) < 6 && Math.abs(rz3) < 206) continue;
      if (rawWater(rx3, rz3) && !nearWater(rx3 + 6, rz3)) continue;   // only shallow edges in water
      var rh = dr(0.8, 1.9), rcol = reedCol[zi % 3];
      for (var rb = 0; rb < 3; rb++) {
        var ra = rb * 1.047 + drnd(), rs = Math.cos(ra) * 0.5, rc = Math.sin(ra) * 0.5;
        det.tri([rx3 - rs, -0.3, rz3 - rc], [rx3 + rs, -0.3, rz3 + rc], [rx3 + dr(-0.3, 0.3), rh, rz3 + dr(-0.3, 0.3)], [rc, 0, -rs], rcol);
      }
    }
    // lily pads on the ponds
    for (zi = 0; zi < waterCircles.length; zi++) {
      var Wc = waterCircles[zi];
      for (var lp = 0; lp < 10; lp++) {
        var la = drnd() * 6.28, lrr = drnd() * Wc.r * 0.8;
        det.flatRot(Wc.x + Math.cos(la) * lrr, Wc.z + Math.sin(la) * lrr, dr(0.4, 0.9), dr(0.4, 0.9), dr(0, 6.28), WATER_Y + 0.05, hex(0x3d6b2a));
      }
    }

    var macro = makeMacro();
    function surface(name, top, land, fallback, tint) {
      var mats = [];
      function add(builder, offset) {
        var road = name === 'asphalt';
        var mat = standard({ vertexColors: true, color: tint, map: fallback.map || null,
          bumpMap: fallback.bump || null, bumpScale: offset ? 0.08 : 0.09,
          roughness: 0.92, metalness: road ? 0.04 : 0, aoMapIntensity: 0.7,
          side: offset ? THREE.DoubleSide : THREE.FrontSide,
          polygonOffset: offset, polygonOffsetFactor: offset ? 1 : 0, polygonOffsetUnits: offset ? 1 : 0
        }, road ? 0.85 : 1);
        if (name !== 'wood' && macro) varyGround(mat, macro);
        var mesh = new THREE.Mesh(builder.build(), mat);
        mesh.name = name + (offset ? 'Terrain' : 'Mesh');
        mesh.receiveShadow = true; mesh.castShadow = name === 'wood';
        scene.add(mesh);
        mats.push(mat);
      }
      add(top, false);
      if (land) add(land, true);
      loadSurface(name, mats);
      return mats[0];
    }
    S.asphaltMat = surface('asphalt', asphalt, null, pTex, 0x38383c);
    surface('sidewalk', sidewalk, concrete, pTex, 0xaaaaaa);
    surface('grass', park, grass, gTex, 0x71984e);
    surface('sand', dirt, sand, gTex, 0xe6d29c);
    surface('wood', wood, null, pTex, 0x987050);

    S.neonMat = new THREE.MeshBasicMaterial({ vertexColors: true });
    var neonMesh = new THREE.Mesh(nb.build(), S.neonMat); scene.add(neonMesh);
    var zMesh = new THREE.Mesh(zb.build(true), standard({ vertexColors: true, side: THREE.DoubleSide }));
    zMesh.castShadow = true; zMesh.receiveShadow = true; scene.add(zMesh);
    var detMesh = new THREE.Mesh(det.build(true), standard({ vertexColors: true, side: THREE.DoubleSide }));
    detMesh.receiveShadow = true; scene.add(detMesh); S.optional.push(detMesh);
    S.swimMat = standard({ color: 0x2fc4e0, emissive: 0x062a36, roughness: 0.12, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    scene.add(new THREE.Mesh(poolB.build(), S.swimMat));

    function facadeMesh(builder) {
      var mat = standard({ vertexColors: true, map: tex.map || null, normalMap: tex.normalMap || null,
        roughnessMap: tex.roughnessMap || null, roughness: 1, metalness: 0,
        emissiveMap: tex.emissiveMap || null, emissive: 0xffffff, emissiveIntensity: 0 }, 0.55);
      var mesh = new THREE.Mesh(builder.build(builder === bbModern), mat);
      mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh);
      return mat;
    }
    S.bMat = facadeMesh(bbModern);
    S.bBrickMat = facadeMesh(bbBrick);
    loadSurface('bricks', [S.bBrickMat], tex);

    // neon signs / billboards (unlit atlas)
    S.atlas = makeSignAtlas();
    S.signMat = new THREE.MeshBasicMaterial({ vertexColors: true, map: S.atlas || null });
    var signMesh = new THREE.Mesh(sb.build(), S.signMat); scene.add(signMesh);
    S.shopMat = new THREE.MeshBasicMaterial({ vertexColors: true });
    scene.add(new THREE.Mesh(shb.build(), S.shopMat));

    // ---------- static decor: curbs, props, beach, pier ----------
    var dec = new Builder();
    var cCurb = hex(0xb5b3ac);
    for (i = 0; i < blocks.length; i++) {
      B = blocks[i];
      dec.box(B.cx - HALF, 0, B.cz - HALF, B.cx + HALF, 0.2, B.cz - HALF + 0.35, cCurb, false);
      dec.box(B.cx - HALF, 0, B.cz + HALF - 0.35, B.cx + HALF, 0.2, B.cz + HALF, cCurb, false);
      dec.box(B.cx - HALF, 0, B.cz - HALF + 0.35, B.cx - HALF + 0.35, 0.2, B.cz + HALF - 0.35, cCurb, false);
      dec.box(B.cx + HALF - 0.35, 0, B.cz - HALF + 0.35, B.cx + HALF, 0.2, B.cz + HALF - 0.35, cCurb, false);
    }
    // props
    var cWood = hex(0x8a5a2b), cMetal = hex(0x30343a);
    for (i = 0; i < props.length; i++) {
      var Pr = props[i], px0 = Pr.x, pz0 = Pr.z, alongX = Math.abs(Pr.bz) > 0;
      if (Pr.k === 'hydrant') {
        dec.cyl(px0, 0.06, pz0, 0.16, 0.62, 8, hex(0xc0392b));
        dec.cyl(px0, 0.68, pz0, 0.2, 0.08, 8, hex(0xa02d22));
        dec.cyl(px0, 0.76, pz0, 0.12, 0.1, 8, hex(0xc0392b));
        dec.box(px0 - 0.26, 0.42, pz0 - 0.07, px0 + 0.26, 0.56, pz0 + 0.07, hex(0xa02d22), false);
      } else if (Pr.k === 'bin') {
        dec.cyl(px0, 0.06, pz0, 0.28, 0.82, 8, hex(0x3d5a4a));
        dec.cyl(px0, 0.88, pz0, 0.32, 0.08, 8, hex(0x2a3d33));
      } else if (Pr.k === 'mailbox') {
        dec.box(px0 - 0.22, 0.06, pz0 - 0.2, px0 + 0.22, 1.05, pz0 + 0.2, hex(0x2a5fb0), false);
        dec.box(px0 - 0.24, 1.05, pz0 - 0.22, px0 + 0.24, 1.14, pz0 + 0.22, hex(0x1d4580), false);
      } else if (Pr.k === 'bench') {
        var lx = alongX ? 0.9 : 0.35, lz = alongX ? 0.35 : 0.9;
        dec.box(px0 - lx, 0.42, pz0 - lz, px0 + lx, 0.5, pz0 + lz, cWood, false);
        var bx0 = px0 + Pr.bx * 0.3 - (alongX ? lx : 0.05), bx1 = px0 + Pr.bx * 0.3 + (alongX ? lx : 0.05);
        var bz0 = pz0 + Pr.bz * 0.3 - (alongX ? 0.05 : lz), bz1 = pz0 + Pr.bz * 0.3 + (alongX ? 0.05 : lz);
        dec.box(bx0, 0.5, bz0, bx1, 0.95, bz1, cWood, false);
        dec.box(px0 - lx, 0.06, pz0 - lz, px0 - lx + (alongX ? 0.1 : 2 * lx), 0.42, pz0 - lz + (alongX ? 2 * lz : 0.1), cMetal, false);
        dec.box(px0 + lx - (alongX ? 0.1 : 2 * lx), 0.06, pz0 + lz - (alongX ? 2 * lz : 0.1), px0 + lx, 0.42, pz0 + lz, cMetal, false);
      } else { // dumpster
        var dx = alongX ? 1.1 : 0.7, dz = alongX ? 0.7 : 1.1;
        dec.box(px0 - dx, 0.1, pz0 - dz, px0 + dx, 1.25, pz0 + dz, hex(0x2f5d44), false);
        dec.box(px0 - dx - 0.05, 1.25, pz0 - dz - 0.05, px0 + dx + 0.05, 1.35, pz0 + dz + 0.05, hex(0x1f3d2e), false);
      }
    }
    // traffic light poles + housings (every grid intersection; n = i * ZL.length + k)
    var tlPos = [];
    for (i = 0; i < XL.length; i++) for (k = 0; k < ZL.length; k++) {
      for (var cn = 0; cn < 4; cn++) {
        var sxg = (cn & 1) ? 1 : -1, szg = (cn & 2) ? 1 : -1, tpx = XL[i] + sxg * 11.5, tpz = ZL[k] + szg * 11.5;
        dec.cyl(tpx, 0.06, tpz, 0.09, 4.4, 6, hex(0x2f3338));
        dec.box(tpx - 0.26, 4.3, tpz - 0.26, tpx + 0.26, 5.2, tpz + 0.26, hex(0x1c1f23), false);
        tlPos.push({ x: tpx, z: tpz, sx: sxg, sz: szg, n: i * ZL.length + k });
      }
    }
    var decMesh = new THREE.Mesh(dec.build(true), standard({ vertexColors: true, side: THREE.DoubleSide }));
    decMesh.castShadow = true; decMesh.receiveShadow = true; scene.add(decMesh);

    // ---------- instanced helpers ----------
    var dummy = new THREE.Object3D(), colr = new THREE.Color();
    dummy.rotation.order = 'YXZ';
    S.dummy = dummy;
    function inst(geo, mat, cnt, shadow) {
      var m = new THREE.InstancedMesh(geo, mat, cnt); m.frustumCulled = false;
      if (shadow) { m.castShadow = true; m.receiveShadow = true; }
      scene.add(m); return m;
    }
    function put(m, idx, x, y, z, sx, sy, sz, ry, rx) {
      dummy.position.set(x, y, z); dummy.scale.set(sx, sy, sz); dummy.rotation.set(rx || 0, ry || 0, 0); dummy.updateMatrix(); m.setMatrixAt(idx, dummy.matrix);
    }
    S.put = put;

    // park trees
    var barkTex = makeBarkTexture(), folTex = makeFoliageTexture();
    var tg = new THREE.CylinderGeometry(0.25, 0.4, 3, 6); tg.translate(0, 1.5, 0);
    var cg = new THREE.IcosahedronGeometry(1, 1);
    var trunkMat = standard({ color: 0x886747, map: barkTex.map || null, bumpMap: barkTex.bump || null, bumpScale: 0.07, roughness: 0.92 });
    loadSurface('bark', [trunkMat]);
    var crownMat = standard({ map: folTex.map || null, bumpMap: folTex.bump || null, bumpScale: 0.06, roughness: 0.82, metalness: 0 });
    var trunks = inst(tg, trunkMat, trees.length, true);
    var crowns = inst(cg, crownMat, trees.length, true);
    for (i = 0; i < trees.length; i++) {
      var T = trees[i];
      if (T.t === 1) {          // bald cypress: tall bare trunk, flat mossy crown
        put(trunks, i, T.x, -0.3, T.z, T.s * 1.1, T.s * 2.4, T.s * 1.1, 0);
        put(crowns, i, T.x, 7.6 * T.s, T.z, 2.7 * T.s, 1.3 * T.s, 2.7 * T.s, T.s * 3);
        if (crowns.setColorAt) { colr.setRGB(0.2 * T.g, 0.3 * T.g, 0.13 * T.g); crowns.setColorAt(i, colr); }
      } else if (T.t === 2) {   // mangrove: low, wide, dark
        put(trunks, i, T.x, -0.3, T.z, T.s * 1.4, T.s * 0.9, T.s * 1.4, 0);
        put(crowns, i, T.x, 3.0 * T.s, T.z, 3.4 * T.s, 1.7 * T.s, 3.4 * T.s, T.s * 3);
        if (crowns.setColorAt) { colr.setRGB(0.1 * T.g, 0.3 * T.g, 0.12 * T.g); crowns.setColorAt(i, colr); }
      } else {
        put(trunks, i, T.x, 0, T.z, T.s, T.s, T.s, 0);
        put(crowns, i, T.x, 4.2 * T.s, T.z, 2.3 * T.s, 2.6 * T.s, 2.3 * T.s, T.s * 3);
        if (crowns.setColorAt) { colr.setRGB(0.18 * T.g, 0.46 * T.g, 0.14 * T.g); crowns.setColorAt(i, colr); }
      }
    }

    // palms (fronds sway in update)
    var NF = 8;
    var pg = new THREE.CylinderGeometry(0.2, 0.34, 7, 6); pg.translate(0, 3.5, 0);
    var fz = [0, 1, 2, 3, 4], fy = [0, 0.55, 0.65, 0.2, -0.7], fw = [0.32, 0.5, 0.45, 0.28, 0.0], fv = [];
    for (i = 0; i < 4; i++) {
      var l0 = [-fw[i], fy[i], fz[i]], r0 = [fw[i], fy[i], fz[i]], l1 = [-fw[i + 1], fy[i + 1], fz[i + 1]], r1 = [fw[i + 1], fy[i + 1], fz[i + 1]];
      fv.push.apply(fv, l0.concat(r0, r1, l0, r1, l1));
    }
    var fg = new THREE.BufferGeometry(); fg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(fv), 3)); fg.computeVertexNormals();

    var ptr = inst(pg, trunkMat, palms.length, true);
    var pfr = inst(fg, standard({ roughness: 0.82, metalness: 0, side: THREE.DoubleSide }), palms.length * NF, true);

    S.palmFronds = pfr; S.NF = NF;
    for (i = 0; i < palms.length; i++) {
      var P = palms[i];
      put(ptr, i, P.x, 0, P.z, P.s, P.s, P.s, P.r);
      for (k = 0; k < NF; k++) {
        put(pfr, i * NF + k, P.x, 7.0 * P.s, P.z, P.s, P.s, P.s, P.r + k * 0.7854);
        if (pfr.setColorAt) { var gsh = 0.8 + drnd() * 0.45; colr.setRGB(0.14 * gsh, 0.5 * gsh, 0.2 * gsh); pfr.setColorAt(i * NF + k, colr); }
      }
    }

    // street lamps
    var lpG = new THREE.CylinderGeometry(0.08, 0.12, 6, 5); lpG.translate(0, 3, 0);
    var lhG = new THREE.SphereGeometry(0.4, 6, 4);
    var plG = new THREE.CircleGeometry(7, 16); plG.rotateX(-Math.PI / 2);
    var poles = inst(lpG, standard({ color: 0x3b3f45 }), lamps.length, true);
    S.lampMat = new THREE.MeshBasicMaterial({ color: 0x555555 });
    var heads = inst(lhG, S.lampMat, lamps.length);
    S.poolMat = new THREE.MeshBasicMaterial({ color: 0xffd78a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    var pools = inst(plG, S.poolMat, lamps.length);
    for (i = 0; i < lamps.length; i++) {
      var Lp = lamps[i];
      put(poles, i, Lp.x, 0, Lp.z, 1, 1, 1, 0);
      put(heads, i, Lp.x, 6.1, Lp.z, 1, 1, 1, 0);
      put(pools, i, Lp.x, 0.13, Lp.z, 1, 1, 1, 0);
      glowAt(Lp.x, 6.1, Lp.z, 0xffd890, 1.0);
    }
    pools.renderOrder = 2;

    // traffic light lenses (instance colour = current state) + glow
    var lensG = new THREE.BoxGeometry(0.34, 0.34, 0.1);
    var lens = inst(lensG, new THREE.MeshBasicMaterial({ color: 0xffffff }), tlPos.length * 2);
    S.lens = lens;
    var tlGP = [], tlGC = [];
    for (i = 0; i < tlPos.length; i++) {
      var tp = tlPos[i];
      put(lens, i * 2, tp.x, 4.75, tp.z + tp.sz * 0.3, 1, 1, 1, 0);              // faces along z (N/S traffic)
      put(lens, i * 2 + 1, tp.x + tp.sx * 0.3, 4.75, tp.z, 1, 1, 1, Math.PI / 2);  // faces along x (E/W traffic)
      tlGP.push(tp.x, 4.75, tp.z + tp.sz * 0.45, tp.x + tp.sx * 0.45, 4.75, tp.z);
      tlGC.push(1, 0, 0, 1, 0, 0);
      S.tlN[tp.n] = -1;
    }
    S.tlPos = tlPos;
    S.tlGlow = glowPoints(scene, tlGP, tlGC, 1.4, 4);
    S.tlGlowMat = S.glowMats[S.glowMats.length - 1]; S.tlGlowMat.uniforms.opacity.value = 0.7;
    S.tlGlowCol = S.tlGlow.geometry.attributes.color;
    S.optional.push(S.tlGlow);
    S.tlLast = [];
    for (i = 0; i < XL.length * ZL.length; i++) S.tlLast.push(-1);
    updateTraffic(true);

    // manholes + puddles on the roads
    var mhG = new THREE.CircleGeometry(0.55, 10); mhG.rotateX(-Math.PI / 2);
    var mh = inst(mhG, standard({ color: 0x3a3a40, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), 46);
    var pdG = new THREE.CircleGeometry(1, 14); pdG.rotateX(-Math.PI / 2);
    S.puddleMat = standard({ color: 0x141b27, roughness: 0.04, metalness: 0.10, envMapIntensity: 1.6, transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }, 1, 1.6 / 0.58);
    var NP = 70, pd = inst(pdG, S.puddleMat, NP);
    function roadPoint(out) {
      var ns = drnd() < 0.5, LA = ns ? XL : ZL, LB = ns ? ZL : XL, ln = LA[Math.floor(drnd() * LA.length)];
      var along = ns ? dr(-340, 320) : dr(-340, 270), lane = (drnd() < 0.5 ? -1 : 1) * dr(1.5, 7), onI = false, q;
      for (q = 0; q < LB.length; q++) if (Math.abs(along - LB[q]) < 14) onI = true;
      if (onI) along += 28;
      if (ns) { out.x = ln + lane; out.z = along; } else { out.x = Math.min(along, 296); out.z = ln + lane; }
    }
    var rp = { x: 0, z: 0 };
    for (i = 0; i < 46; i++) { roadPoint(rp); put(mh, i, rp.x, 0.08, rp.z, 1, 1, 1, 0); }
    for (i = 0; i < NP; i++) { roadPoint(rp); var pr = dr(1.2, 3.2); put(pd, i, rp.x, 0.085, rp.z, pr, 1, pr * dr(0.5, 1.1), dr(0, 3.14)); }
    pd.renderOrder = 2; S.puddles = pd; S.optional.push(mh); S.optional.push(pd);

    // glow sprites (lamps, neon, pier) + blinking aircraft lights
    S.glowLamps = glowPoints(scene, glowP, glowC, 5.5, 3);
    S.glowLampMat = S.glowMats[S.glowMats.length - 1];
    S.optional.push(S.glowLamps);
    if (airP.length) {
      var airMesh = glowPoints(scene, airP, airC, 3, 3);
      S.airMat = S.glowMats[S.glowMats.length - 1];
      S.optional.push(airMesh);
    }

    // boats (instanced, bobbing)
    var bt = new Builder(), cHull = hex(0xf2f2f2), cHull2 = hex(0x2a4d8f);
    bt.box(-1.2, 0, -3.2, 1.2, 0.7, 2.6, cHull2, false);
    bt.box(-1.25, 0.7, -3.0, 1.25, 1.1, 2.6, cHull, false);
    bt.tri([-1.25, 0.7, 2.6], [1.25, 0.7, 2.6], [0, 0.8, 4.6], [0, 1, 0], cHull);
    bt.tri([-1.25, 1.1, 2.6], [1.25, 1.1, 2.6], [0, 1.1, 4.6], [0, 1, 0], cHull);
    bt.box(-0.8, 1.1, -1.8, 0.8, 2.3, 0.4, hex(0xe8e0d0), false);
    bt.box(-0.85, 2.3, -1.9, 0.85, 2.42, 0.5, hex(0xd0462f), false);
    bt.box(-0.06, 1.1, 1.0, 0.06, 5.2, 1.12, hex(0xc9c4b8), false);
    bt.quad([0, 1.6, 1.1], [0, 1.6, -1.2], [0, 5.0, 1.1], [0, 5.0, 1.1], [1, 0, 0], null, hex(0xf6f1e6));
    bt.quad([0, 1.6, -1.2], [0, 1.6, 1.1], [0, 5.0, 1.1], [0, 5.0, 1.1], [-1, 0, 0], null, hex(0xf6f1e6));
    var boatMat = standard({ vertexColors: true, side: THREE.DoubleSide });
    S.boatN = 8 + mboats.length;
    S.boats = inst(bt.build(true), boatMat, S.boatN, true);
    S.boatData = [];
    for (i = 0; i < 8; i++) S.boatData.push({ x: dr(480, 760), z: -380 + i * 100 + dr(-25, 25), yaw: dr(0, 6.28), s: dr(0.8, 1.6), ph: dr(0, 6.28), d: 3 });
    for (i = 0; i < mboats.length; i++) S.boatData.push({ x: mboats[i].x, z: mboats[i].z - 0.6, yaw: mboats[i].yaw, s: mboats[i].s, ph: mboats[i].ph, d: 0.15 });
    S.optional.push(S.boats);
    updateBoats(0);

    // ramps
    var rv = [];
    function tri(a1, b1, c1) { rv.push(a1[0], a1[1], a1[2], b1[0], b1[1], b1[2], c1[0], c1[1], c1[2]); }
    var rW = 4, rL = 6, rH = 1.6;
    var p0 = [-rW, 0.05, -rL], p1 = [rW, 0.05, -rL], p2 = [rW, 0.05, rL], p3 = [-rW, 0.05, rL];
    var q2 = [rW, rH, rL], q3 = [-rW, rH, rL];
    tri(p0, p1, q2); tri(p0, q2, q3); tri(p0, p3, q3); tri(p1, q2, p2); tri(p3, p2, q2); tri(p3, q2, q3);
    var rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(rv), 3)); rg.computeVertexNormals();
    var rmat = standard({ color: 0x8a8d94, side: THREE.DoubleSide });
    for (i = 0; i < ramps.length; i++) {
      var Rp = ramps[i], rm = new THREE.Mesh(rg, rmat);
      rm.position.set(Rp.x, 0, Rp.z); rm.rotation.y = Rp.yaw; rm.castShadow = true; rm.receiveShadow = true; scene.add(rm);
    }

    // rain streaks (GPU animated, follows camera)
    var NR = 2400, rp0 = new Float32Array(NR * 2 * 3), re = new Float32Array(NR * 2);
    for (i = 0; i < NR; i++) {
      var rx = drnd() * 50, ry = drnd() * 28, rz = drnd() * 50;
      for (k = 0; k < 2; k++) { rp0[(i * 2 + k) * 3] = rx; rp0[(i * 2 + k) * 3 + 1] = ry; rp0[(i * 2 + k) * 3 + 2] = rz; re[i * 2 + k] = k; }
    }
    var rgm = new THREE.BufferGeometry();
    rgm.setAttribute('position', new THREE.BufferAttribute(rp0, 3));
    rgm.setAttribute('endp', new THREE.BufferAttribute(re, 1));
    S.rainN = NR;
    S.rainMat = new THREE.ShaderMaterial({
      uniforms: { cam: { value: new THREE.Vector3() }, time: { value: 0 }, alpha: { value: 0 }, tint: { value: new THREE.Color(0xbfd0e8) } },
      vertexShader: 'attribute float endp; uniform vec3 cam; uniform float time; varying float vA;' +
        'void main(){ vec3 p = position; p.y = mod(p.y - time*24.0, 28.0);' +
        ' vec3 w; w.x = cam.x + mod(p.x - cam.x, 50.0) - 25.0; w.z = cam.z + mod(p.z - cam.z, 50.0) - 25.0; w.y = p.y;' +
        ' float fade = 1.0 - smoothstep(8.0, 25.0, length(vec2(w.x-cam.x, w.z-cam.z)));' +
        ' w.y += endp*0.9; w.x += endp*0.12; vA = mix(0.75, 0.1, endp) * fade;' +
        ' gl_Position = projectionMatrix * viewMatrix * vec4(w,1.0); }',
      fragmentShader: 'uniform float alpha; uniform vec3 tint; varying float vA; void main(){ gl_FragColor = vec4(tint, vA*alpha); }',
      transparent: true, depthWrite: false
    });
    S.rain = new THREE.LineSegments(rgm, S.rainMat); S.rain.frustumCulled = false; S.rain.renderOrder = 5; S.rain.visible = false;
    scene.add(S.rain);
  }

  function updateTraffic(force) {
    if (!S.lens) return;
    var n, c = S.tmpC || (S.tmpC = new THREE.Color()), arr = S.tlGlowCol.array, dirty = false, st, code, cn, i, cc;
    var NZ = ZL.length, NT = XL.length * NZ;
    for (n = 0; n < NT; n++) {
      st = tlStates(worldTime, tlOffset(Math.floor(n / NZ), n % NZ));
      code = st.ns * 3 + st.ew;
      if (!force && S.tlLast[n] === code) continue;
      S.tlLast[n] = code;
      for (cn = 0; cn < 4; cn++) {
        i = n * 4 + cn;
        c.setHex(TL_COL[st.ns]); S.lens.setColorAt(i * 2, c);
        c.setHex(TL_COL[st.ew]); S.lens.setColorAt(i * 2 + 1, c);
        cc = TL_RGB[st.ns]; arr[i * 6] = cc[0]; arr[i * 6 + 1] = cc[1]; arr[i * 6 + 2] = cc[2];
        cc = TL_RGB[st.ew]; arr[i * 6 + 3] = cc[0]; arr[i * 6 + 4] = cc[1]; arr[i * 6 + 5] = cc[2];
      }
      dirty = true;
    }
    if (dirty) { if (S.lens.instanceColor) S.lens.instanceColor.needsUpdate = true; S.tlGlowCol.needsUpdate = true; }
  }

  function updateBoats(t) {
    if (!S.boats) return;
    var i, b, d = S.dummy;
    for (i = 0; i < S.boatN; i++) {
      b = S.boatData[i];
      d.position.set(b.x + Math.sin(t * 0.07 + b.ph) * b.d, -0.35 + Math.sin(t * 0.9 + b.ph) * 0.12, b.z);
      d.scale.set(b.s, b.s, b.s);
      d.rotation.set(Math.sin(t * 0.7 + b.ph) * 0.03, b.yaw + Math.sin(t * 0.05 + b.ph) * 0.1, Math.sin(t * 0.8 + b.ph * 2) * 0.05);
      d.updateMatrix(); S.boats.setMatrixAt(i, d.matrix);
    }
    S.boats.instanceMatrix.needsUpdate = true;
  }

  function updatePalms(t, rain) {
    var pf = S.palmFronds; if (!pf) return;
    var NF = S.NF, i, k, P, d = S.dummy, gust = 1 + rain * 1.8, ph;
    var cam = S.camera || Game.camera, cx = cam ? cam.position.x : 0, cz = cam ? cam.position.z : 0, full = !S.palmInit;
    S.palmInit = true;
    for (i = 0; i < palms.length; i++) {
      P = palms[i];
      if (!full) { var ddx = P.x - cx, ddz = P.z - cz; if (ddx * ddx + ddz * ddz > 170 * 170) continue; }   // far palms keep their pose
      ph = t * 1.3 + P.x * 0.05 + P.z * 0.03;
      for (k = 0; k < NF; k++) {
        d.position.set(P.x, 7.0 * P.s, P.z); d.scale.set(P.s, P.s, P.s);
        d.rotation.set(-0.12 + Math.sin(ph + k * 0.9) * 0.07 * gust + Math.sin(t * 0.5 + P.r) * 0.03, P.r + k * 0.7854 + Math.sin(ph * 0.7) * 0.05 * gust, 0);
        d.updateMatrix(); pf.setMatrixAt(i * NF + k, d.matrix);
      }
    }
    pf.instanceMatrix.needsUpdate = true;
  }

  // ---------- day/night ----------
  function applyTime(t) {
    var a = (t - 0.25) * Math.PI * 2;
    var sx = Math.cos(a), sy = Math.sin(a), sz = 0.35, l = Math.sqrt(sx * sx + sy * sy + sz * sz);
    sx /= l; sy /= l; sz /= l;
    world.sunDir.x = sx; world.sunDir.y = sy; world.sunDir.z = sz;
    var e = sy;
    var day = smooth(-0.08, 0.3, e);
    var dusk = clamp(1 - Math.abs(e) / 0.3, 0, 1);
    var gold = e > 0 ? clamp(1 - e / 0.7, 0, 1) : 0;     // warm golden-hour weighting
    var night = clamp((0.05 - e) / 0.2, 0, 1);
    var rain = (Game.state && Game.state.weather) ? Game.state.weather.rain : 0;
    world.nightFactor = night;
    if (!S.hemi) return;
    var warm = clamp(dusk * 0.85 + gold * 0.5, 0, 1);

    cTop.copy(cNightTop).lerp(cDayTop, day).lerp(cDuskTop, clamp(dusk * 0.6 + gold * 0.3, 0, 1));
    cHor.copy(cNightHor).lerp(cDayHor, day).lerp(cDuskHor, warm);
    cAway.copy(cHor).lerp(cPink, clamp(dusk * 0.8 + gold * 0.35, 0, 1) * (1 - night)).lerp(cNightHor, night * 0.8);
    cSunCol.setHex(0xffe2b0).lerp(cTmp.setHex(0xff6a30), clamp(dusk + gold * 0.6, 0, 1));
    // rain greys the sky
    var lum = 0.25 + 0.75 * clamp(day + dusk * 0.6, 0, 1);
    if (rain > 0) {
      cTmp2.copy(cGrey).multiplyScalar(lum * 0.8);
      cTop.lerp(cTmp2, rain * 0.75); cHor.lerp(cTmp2, rain * 0.7); cAway.lerp(cTmp2, rain * 0.7);
    }
    cCloud.setHex(0xffffff).lerp(cTmp.setHex(0xffb080), clamp(dusk + gold * 0.45, 0, 1));
    cCloud.multiplyScalar(0.1 + 0.9 * lum * (1 - night * 0.8));
    if (rain > 0) { cTmp2.setHex(0x5a606a).multiplyScalar(lum); cCloud.lerp(cTmp2, rain * 0.75); }
    var U = S.skyMat.uniforms;
    U.top.value.copy(cTop).convertSRGBToLinear();
    U.hor.value.copy(cHor).convertSRGBToLinear();
    U.away.value.copy(cAway).convertSRGBToLinear();
    U.cloudCol.value.copy(cCloud).convertSRGBToLinear();
    U.sunCol.value.copy(cSunCol).convertSRGBToLinear();
    U.sunDir.value.set(sx, sy, sz);
    U.glow.value = clamp(e + 0.25, 0, 1) * (1 - rain * 0.85);
    U.cover.value = 0.32 + rain * 0.65;
    // At the 0.72 start time the normalized solar elevation is about 0.177.
    var clear = smooth(0.177, 0.65, e), dark = smooth(0.177, -0.15, e);
    var twilight = 1 - clear - dark, dry = 1 - rain;
    var env = (0.65 * clear + 0.50 * twilight + 0.22 * dark) * dry + 0.58 * rain;
    world.envIntensity = env;
    for (var i = 0; i < S.envMats.length; i++) {
      var pair = S.envMats[i];
      pair[0].envMapIntensity = env * pair[1];
    }
    S.asphaltMat.roughness = 0.92 - 0.70 * rain;
    S.asphaltMat.envMapIntensity = env + (1.15 - env) * rain;
    if (Game.renderer) Game.renderer.toneMappingExposure = 1 + 0.02 * twilight + 0.12 * dark;
    var sc = S.scene;
    sc.background.copy(cAway);
    sc.fog.color.copy(cAway);
    sc.fog.density = (0.00075 * clear + 0.0012 * twilight + 0.0013 * dark) * dry + 0.0026 * rain;
    S.hemi.color.setHex(0x4a5a9c).lerp(cTmp.setHex(0xbcd8ff), day).lerp(cTmp.setHex(0xffcfa0), gold * 0.5 * day).convertSRGBToLinear();
    S.hemi.groundColor.setHex(0x2a2a48).lerp(cTmp.setHex(0x5a5a48), day).convertSRGBToLinear();
    S.hemi.intensity = (0.30 * clear + 0.22 * twilight + 0.16 * dark) * dry + 0.34 * rain;
    S.sun.intensity = (3 * clear + 1.35 * twilight + 0.22 * dark) * dry + 0.50 * rain;
    // directional: sun by day, moon by night
    var ldx, ldy, ldz;
    if (e > 0) {
      S.sun.color.setHex(0xff9a58).lerp(cTmp.setHex(0xfff0d6), smooth(0, 0.6, e));
      ldx = sx; ldy = sy; ldz = sz;
    } else {
      S.sun.color.setHex(0x8fa8ff);
      ldx = -sx; ldy = -sy; ldz = -sz;
    }
    S.sun.color.convertSRGBToLinear();
    S.ldx = ldx; S.ldy = ldy; S.ldz = ldz;
    // night glow
    var winLit = smooth(0.4, 0.0, e);
    S.bMat.emissiveIntensity = S.bBrickMat.emissiveIntensity = winLit * 1.25;
    if (S.shopMat) { var shl = 0.2 + 0.8 * winLit; S.shopMat.color.setRGB(shl, shl, shl); }

    S.lampMat.color.setHex(0x555555).lerp(cTmp.setHex(0xffe6a0), night);
    S.poolMat.opacity = night * 0.4 * (1 + rain * 0.4);
    S.starMat.opacity = clamp((night - 0.35) / 0.65, 0, 1) * (1 - rain);
    S.moon.visible = (-sy > 0.02) && rain < 0.7;
    if (S.signMat) { var sl = 0.72 + 0.28 * clamp(night + dusk * 1.4, 0, 1); S.signMat.color.setRGB(sl, sl, sl); }
    if (S.glowLampMat) S.glowLampMat.uniforms.opacity.value = clamp(night + dusk * 0.5 + rain * 0.2 * (1 - day), 0, 1) * 0.9;
    // wetness
    S.bMat.color.setRGB(1 - rain * 0.2, 1 - rain * 0.2, 1 - rain * 0.17);
    S.bBrickMat.color.copy(S.bMat.color);
    if (S.puddleMat) S.puddleMat.opacity = clamp(rain * 1.4 - 0.15, 0, 0.8);
    if (S.puddles) S.puddles.visible = rain > 0.12 && !S.low;
    // ocean tint
    cWater.setHex(0x07142a).lerp(cTmp.setHex(0x138fa6), day).lerp(cTmp.setHex(0x2d5f9f), clamp(dusk * 0.6 + gold * 0.2, 0, 1));
    if (rain > 0) cWater.lerp(cTmp.setHex(0x3a4a5a), rain * 0.5);
    var WU = S.waterMat.uniforms;
    WU.deep.value.copy(cWater).convertSRGBToLinear();
    WU.skyTop.value.copy(U.top.value); WU.skyHor.value.copy(U.hor.value).lerp(U.away.value, 0.3);
    WU.sunDir.value.set(ldx, Math.max(ldy, 0.05), ldz);
    if (e > 0) WU.sunCol.value.copy(U.sunCol.value).multiplyScalar(clamp(e * 4, 0, 1) * (1 - rain * 0.7));
    else WU.sunCol.value.setHex(0x8fa8ff).multiplyScalar(0.35 * smooth(0.0, 0.3, -e) * (1 - rain));
    WU.night.value = clamp(night + dusk * 0.4, 0, 1); WU.rain.value = rain;
    WU.neon.value.setRGB(0.22, 0.06, 0.2);
    S.foamMat.uniforms.lum.value = 0.25 + 0.75 * clamp(day + dusk * 0.5, 0, 1);
    S.foamMat.uniforms.shallow.value.setHex(0x3fd6c6).convertSRGBToLinear().multiplyScalar(0.3 + 0.7 * day);
    if (S.neonMat) { var nl = 0.55 + 0.75 * clamp(night + dusk * 1.2, 0, 1); S.neonMat.color.setRGB(nl, nl, nl); }
    if (S.swimMat) S.swimMat.emissive.setHex(0x062a36).lerp(cTmp.setHex(0x1aa8d0), night * 0.8).convertSRGBToLinear();
  }

  // shadow camera follows the player; target snapped to shadow texels to avoid shimmering
  function updateShadow() {
    var sun = S.sun; if (!sun) return;
    var pl = Game.state && Game.state.player && Game.state.player.pos;
    var tx = pl ? pl.x : 0, ty = 0, tz = pl ? pl.z : 0;
    var yaw = Game.state.player && Game.state.player.yaw || 0;
    var forward = S.camera && S.camera.getWorldDirection && S.camera.getWorldDirection(S.shadowForward);
    var len = forward && Math.sqrt(forward.x * forward.x + forward.z * forward.z);
    tx += 10 * (len > 0.001 ? forward.x / len : Math.sin(yaw));
    tz += 10 * (len > 0.001 ? forward.z / len : Math.cos(yaw));
    var dx = S.ldx, dy = S.ldy, dz = S.ldz;
    var rl = Math.sqrt(dx * dx + dz * dz), rx, rz;
    if (rl < 1e-3) { rx = 1; rz = 0; } else { rx = dz / rl; rz = -dx / rl; }
    var ux = dy * rz, uy = dz * rx - dx * rz, uz = -dy * rx;
    var TEX = 96 / 2048;
    var tr = tx * rx + tz * rz, tu = tx * ux + ty * uy + tz * uz;
    var sr = Math.round(tr / TEX) * TEX - tr, su = Math.round(tu / TEX) * TEX - tu;
    tx += rx * sr + ux * su; ty += uy * su; tz += rz * sr + uz * su;
    sun.target.position.set(tx, ty, tz);
    sun.position.set(tx + dx * 120, ty + dy * 120, tz + dz * 120);
  }

  function applySettings() {
    var st = Game.settings || {}, low = st.quality === 'low';
    var sh = st.shadows !== false && !low;
    if (S.shOn !== sh) { S.shOn = sh; S.sun.castShadow = sh; }
    if (S.low !== low) {
      S.low = low;
      for (var i = 0; i < S.optional.length; i++) if (S.optional[i]) S.optional[i].visible = !low;
      for (var bi = 0; bi < S.envMats.length; bi++) {
        var entry = S.envMats[bi], scale = low ? 0 : entry[2];
        entry[0].normalScale.set(scale, scale);
        entry[0].bumpScale = low ? 0 : entry[3];
      }
      if (S.puddles) S.puddles.visible = !low && Game.state.weather && Game.state.weather.rain > 0.12;
    }
  }

  function updateRain() {
    var w = Game.state.weather, r = w ? w.rain : 0;
    if (!S.rain) return;
    var vis = r > 0.03;
    S.rain.visible = vis;
    if (!vis) return;
    var n = Math.floor(S.rainN * r * (S.low ? 0.35 : 1));
    S.rain.geometry.setDrawRange(0, n * 2);
    var cam = S.camera || Game.camera;
    if (cam) S.rainMat.uniforms.cam.value.copy(cam.position);
    S.rainMat.uniforms.time.value = S.time % 1000;
    S.rainMat.uniforms.alpha.value = 0.55 + 0.3 * r;
  }

  function followCamera() {
    var cam = S.camera || Game.camera;
    if (!cam || !S.sky) return;
    var p = cam.position, R = S.skyR;
    S.sky.position.copy(p); S.stars.position.copy(p);
    S.moon.position.set(p.x - world.sunDir.x * R * 0.85, p.y - world.sunDir.y * R * 0.85, p.z - world.sunDir.z * R * 0.85);
  }

  var worldUnsubs = [];
  var mod = {
    init: function (game) {
      var g = game || Game;
      var scene = g.scene || Game.scene;
      if (Game.state && typeof Game.state.timeOfDay !== 'number') Game.state.timeOfDay = 0.35;
      if (Game.state) {
        var stt = Game.settings && Game.settings.startTime;
        if (typeof stt === 'number') Game.state.timeOfDay = stt;
        else if (Game.state.timeOfDay === 0.35) Game.state.timeOfDay = 0.72;   // dusk start
      }
      var rdr = g.renderer || Game.renderer;
      if (rdr) { if (THREE.ACESFilmicToneMapping !== undefined) rdr.toneMapping = THREE.ACESFilmicToneMapping; rdr.toneMappingExposure = 1.15; }
      if (Game.state && !Game.state.weather) Game.state.weather = { rain: 0 };
      if (!scene || typeof THREE === 'undefined') return;
      if (!S.sky) {
        build(scene, g.camera || Game.camera);
        loadEnvironment(scene, rdr);
      }
      applyTime(Game.state.timeOfDay);
      applySettings();
      updateShadow();
      followCamera();
      updatePalms(0, 0);
      while (worldUnsubs.length) { try { worldUnsubs.pop()(); } catch (e) {} }
      if (Game.on) {
        var onSet = function () { if (S.sun) applySettings(); };
        var onSkip = function (d) {
          if (d && typeof d.timeOfDay === 'number') Game.state.timeOfDay = d.timeOfDay;
          if (S.sun) { applyTime(Game.state.timeOfDay); updateShadow(); followCamera(); }
        };
        var u1 = Game.on('settingsChanged', onSet);
        var u2 = Game.on('timeSkipped', onSkip);
        worldUnsubs.push(typeof u1 === 'function' ? u1 : function () { if (Game.off) Game.off('settingsChanged', onSet); });
        worldUnsubs.push(typeof u2 === 'function' ? u2 : function () { if (Game.off) Game.off('timeSkipped', onSkip); });
      }
    },
    update: function (dt, game) {
      var st = Game.state;
      if (!st) return;
      worldTime += dt; S.time += dt;
      st.timeOfDay = (st.timeOfDay + dt / DAY_LEN) % 1;
      updateWeather(dt);
      applyTime(st.timeOfDay);
      if (!S.sky) return;
      applySettings();
      updateShadow();
      followCamera();
      var t = S.time, rain = st.weather ? st.weather.rain : 0;
      S.skyMat.uniforms.time.value = t % 5000;
      S.waterMat.uniforms.time.value = t % 3600;
      S.foamMat.uniforms.time.value = t % 3600;
      updateTraffic(false);
      updatePalms(t, rain);
      updateBoats(t);
      updateRain();
      // glow sprite pixel scale
      var rd = Game.renderer;
      if (rd && rd.getDrawingBufferSize) {
        rd.getDrawingBufferSize(S.v2);
        var sc = S.v2.y * 0.5, i;
        for (i = 0; i < S.glowMats.length; i++) S.glowMats[i].uniforms.scale.value = sc;
      }
      if (S.airMat) S.airMat.uniforms.opacity.value = (Math.sin(t * 3.2) > 0.2 ? 1 : 0.1) * (0.3 + 0.7 * clamp(world.nightFactor + 0.3, 0, 1));
    }
  };
  world.init = mod.init; world.update = mod.update;
  Game.modules = Game.modules || {};
  Game.modules.world = mod;
})();

