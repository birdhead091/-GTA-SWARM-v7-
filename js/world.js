/* js/world.js */
/* world.js - procedural Solara map, day/night cycle, shadows, weather, water.
 * Conventions: yaw -> forward = (sin(yaw), cos(yaw)) in (x,z). Registers Game.modules.world and Game.world.
 * Data (colliders, roads, zones, water, shops, safehouses, spawn) builds at load; meshes build in init().
 */
(function () {
  'use strict';
  const root = (typeof window !== 'undefined') ? window : globalThis;
  const Game = root.Game = root.Game || { modules: {}, state: {} };
  const { clamp, smooth, mkRng, assetUrl, linCol, s2l, bindEvents } = Game.u;
  const { GeomBuilder, makeCanvas, makeRadialTex } = Game.gfx;

  // ---------- constants ----------
  const SIZE = 900, HW = 445, RH = 10, HALF = 40;
  const XL = [-350, -250, -150, -50, 50, 150, 250, 300];
  const ZL = [-350, -250, -150, -50, 50, 150, 250, 350];
  const NS_Z0 = -360, NS_Z1 = 360, EW_X0 = -360, EW_X1 = 310;
  const VSEG = [[-340, -260], [-240, -160], [-140, -60], [-40, 40], [60, 140], [160, 240], [260, 340]];
  const BEACH_X = 326, SHORE_X = 380, WATER_Y = -0.3, DAY_LEN = 240;
  const PARK = { cx: -100, cz: 100 };
  const PIER_Z = -60;
  const CANAL = { x0: -112, x1: -88, z0: -425, z1: -292 };
  const MPIERS = [318, 340, 362];
  const LG_Z = [-290, -190, -110, 20, 120, 220, 320, 420];
  const TAU = Math.PI * 2;

  const rnd = mkRng(1337);    // data rng (colliders, lots, trees)
  const prnd = mkRng(90210);  // prop data rng
  const drnd = mkRng(4242);   // visual decor rng (build time only)
  const srnd = mkRng(777);    // runtime sampling rng
  const rr = (a, b) => a + rnd() * (b - a);
  const dr = (a, b) => a + drnd() * (b - a);
  const rPick = (arr, fn) => arr[Math.floor((fn || rnd)() * arr.length)];
  const hex = (h) => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
  const mulc = (c, f) => [c[0] * f, c[1] * f, c[2] * f];
  const P = (x, z) => ({ x, z });
  const inR = (r, x, z) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1;
  const overlap = (a, x0, x1, z0, z1) => a && x0 < a.x1 && x1 > a.x0 && z0 < a.z1 && z1 > a.z0;

  // ---------- zones & water ----------
  const zones = [
    ['causeway', 'Solara Causeway', '索拉拉堤道', 'highway', -126, -74, -362, -332],
    ['marina', 'Neon Marina', '霓虹灣遊艇碼頭', 'marina', 260, 450, -450, -360],
    ['vice_beach', 'Neon Beach', '霓虹灣海灘', 'beach', 260, 450, -360, 450],
    ['port', 'Port Halden', '哈爾登港', 'industrial', -340, 260, -450, -260],
    ['suburb', 'Palm Grove', '棕櫚林住宅區', 'suburb', -340, 260, 260, 450],
    ['swamp', 'Sawgrass Wetlands', '鋸草濕地', 'swamp', -450, -340, -450, 450],
    ['downtown', 'Downtown Neon Bay', '霓虹灣市中心', 'city', -340, 260, -260, 260]
  ].map(([id, name, nameZh, type, minX, maxX, minZ, maxZ]) => ({ id, name, nameZh, type, minX, maxX, minZ, maxZ }));

  function zoneAt(x, z) {
    for (let i = 0; i < zones.length; i++) {
      const Z = zones[i];
      if (x >= Z.minX && x <= Z.maxX && z >= Z.minZ && z <= Z.maxZ) return Z;
    }
    let best = null, bd = 1e18;
    for (let i = 1; i < zones.length; i++) {
      const Z = zones[i];
      const dx = x < Z.minX ? Z.minX - x : (x > Z.maxX ? x - Z.maxX : 0);
      const dz = z < Z.minZ ? Z.minZ - z : (z > Z.maxZ ? z - Z.maxZ : 0);
      const d2 = dx * dx + dz * dz;
      if (d2 < bd) {
        bd = d2;
        best = Z;
      }
    }
    return best;
  }

  const waterRects = [
    [SHORE_X, 1e5, -1e5, 1e5, 'ocean', 9],
    [300, SHORE_X, -1e5, -368, 'marina', 4],
    [-345, 300, -1e5, -425, 'port', 4],
    [CANAL.x0, CANAL.x1, -425, CANAL.z1, 'canal', 3],
    [-1e5, -425, -1e5, 1e5, 'swamp', 4],
    [-428, -410, -306, -294, 'swamp', 3],
    [-428, -410, 294, 306, 'swamp', 3],
    [-428, -400, -416, -404, 'swamp', 3],
    [-428, -405, 404, 416, 'swamp', 3]
  ].map(([x0, x1, z0, z1, k, w]) => ({ x0, x1, z0, z1, k, w }));

  const waterCircles = [
    [-377, -120, 11], [-376, -40, 9], [-378, 60, 11.5], [-376, 140, 10],
    [-398, -300, 24], [-400, 300, 24], [-392, -410, 18], [-395, 410, 18]
  ].map(([x, z, r]) => ({ x, z, r }));

  const decks = [
    { x0: CANAL.x0 - 2, x1: CANAL.x1 + 2, z0: -361, z1: -333, h: 0, k: 'bridge' },
    { x0: CANAL.x0 - 2, x1: CANAL.x1 + 2, z0: -411, z1: -399, h: 0, k: 'bridge' },
    { x0: 368, x1: 442, z0: PIER_Z - 3, z1: PIER_Z + 3, h: 0.3, k: 'pier' },
    { x0: 428, x1: 442, z0: PIER_Z - 7, z1: PIER_Z + 7, h: 0.3, k: 'pier' },
    ...MPIERS.map((mx) => ({ x0: mx - 1.5, x1: mx + 1.5, z0: -432, z1: -366, h: 0.25, k: 'pier' }))
  ];

  function deckAt(x, z) {
    for (let i = 0; i < decks.length; i++) if (inR(decks[i], x, z)) return decks[i];
    return null;
  }
  function rawWater(x, z) {
    for (let i = 0; i < waterRects.length; i++) if (inR(waterRects[i], x, z)) return true;
    for (let i = 0; i < waterCircles.length; i++) {
      const c = waterCircles[i], dx = x - c.x, dz = z - c.z;
      if (dx * dx + dz * dz < c.r * c.r) return true;
    }
    return false;
  }
  const isWater = (x, z) => !deckAt(x, z) && rawWater(x, z);

  // ---------- generated map data ----------
  const colliders = [], roads = [], blocks = [], lots = [], trees = [], palms = [], lamps = [], ramps = [], props = [];
  const hotels = [], houses = [], warehouses = [], stacks = [], cranes = [], shacks = [], shopLots = [], stations = [], mboats = [];
  const reserved = [], sidewalkSegs = [], shops = [], safehouses = [];

  function addCollider(minX, maxX, minZ, maxZ, h, kind = 'building') {
    colliders.push({ minX, maxX, minZ, maxZ, h, kind });
  }
  const addFootprint = (x, z, hx, hz, h, kind = 'prop') => addCollider(x - hx, x + hx, z - hz, z + hz, h, kind);
  const isReserved = (x, z, r) => reserved.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < r * r);

  // ---------- road loops ----------
  function densify(pts, step) {
    const out = [], n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n], dx = b.x - a.x, dz = b.z - a.z;
      const m = Math.max(1, Math.ceil(Math.hypot(dx, dz) / step));
      for (let k = 0; k < m; k++) out.push({ x: a.x + dx * k / m, z: a.z + dz * k / m });
    }
    return out;
  }
  function offsetLine(pl, d, closed) {
    const out = [], n = pl.length;
    const nrm = (a, b) => {
      const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
      return [-dz / l, dx / l];
    };
    for (let i = 0; i < n; i++) {
      const n1 = (closed || i > 0) ? nrm(pl[(i - 1 + n) % n], pl[i]) : null;
      const n2 = (closed || i < n - 1) ? nrm(pl[i], pl[(i + 1) % n]) : null;
      let nx, nz, sc = 1;
      if (n1 && n2) {
        nx = n1[0] + n2[0];
        nz = n1[1] + n2[1];
        const l = Math.hypot(nx, nz) || 1;
        nx /= l;
        nz /= l;
        sc = 1 / Math.max(0.3, nx * n1[0] + nz * n1[1]);
      } else {
        [nx, nz] = n1 || n2;
      }
      out.push({ x: pl[i].x + nx * d * sc, z: pl[i].z + nz * d * sc });
    }
    return out;
  }
  const uLoop = (pl, lane) => densify(offsetLine(pl, lane, false).concat(offsetLine(pl.slice().reverse(), lane, false)), 22);
  const RING = [P(-350, -350), P(300, -350), P(300, 350), P(-350, 350)];
  const localRoads = [
    { pl: [P(-350, -200), P(-398, -200), P(-398, 200), P(-350, 200)], hw: 4, lane: 2.2, kind: 'dirt' },
    { pl: [P(-300, 350), P(-300, 405), P(250, 405), P(250, 350)], hw: 5, lane: 2.5, kind: 'street' },
    { pl: [P(-250, -350), P(-250, -405), P(250, -405), P(250, -350)], hw: 6, lane: 3, kind: 'port' }
  ];

  // ---------- shops & lots ----------
  const SHOPDEF = [
    ['mart_downtown', 'convenience', '24/7 Mart', '24/7 超商', -100, 0, 1, 1, 17],
    ['ammu_downtown', 'gun', 'Ammu-Swarm', 'Ammu-Swarm 槍械行', 100, -100, -1, 1, 16],
    ['threads_downtown', 'clothes', 'Threads & Co', '潮流服飾', 0, 100, 1, -1, 19],
    ['mart_west', 'convenience', '24/7 Mart', '24/7 超商', -300, 0, 1, -1, 17],
    ['ammu_port', 'gun', 'Ammu-Swarm', 'Ammu-Swarm 槍械行', 0, -300, -1, 1, 16],
    ['gas_palmgrove', 'gas', 'Gas-N-Go Palm Grove', 'Gas-N-Go 加油站', 100, 300, -1, -1, 18],
    ['gas_port', 'gas', 'Gas-N-Go Port', 'Gas-N-Go 加油站', -300, -300, 1, 1, 18],
    ['gas_sawgrass', 'gas', 'Gas-N-Go Sawgrass Wetlands', 'Gas-N-Go 加油站', -300, 200, -1, -1, 18]
  ].map(([id, type, name, nameZh, cx, cz, sx, sz, sign]) => ({ id, type, name, nameZh, cx, cz, sx, sz, sign, ...(type === 'gas' && { gas: true }) }));

  const quadRect = (cx, cz, sx, sz) => ({
    x0: sx > 0 ? cx + 1 : cx - 34, x1: sx > 0 ? cx + 34 : cx - 1,
    z0: sz > 0 ? cz + 1 : cz - 34, z1: sz > 0 ? cz + 34 : cz - 1
  });
  const BPAL = [0x8d8f94, 0xa39b8f, 0x7b6f66, 0xb5aea3, 0x6f7885, 0x9c7f6b, 0x8a9298, 0xc2b9a8, 0x5f6670, 0xa8624a, 0x7f8f9f, 0x4f6d8c];
  const TALL_PAL = [0x5f7a96, 0x6d8aa6, 0x4f6d8c, 0x8a9fb3];
  const HOUSECOL = [0xf3e6cf, 0xe9c9a8, 0xcfe3e6, 0xf2d0d8, 0xe2e8c8, 0xffffff, 0xd8c8b0, 0xbfd8f0];
  const ROOFCOL = [0x9a4a32, 0x6a6e78, 0xb5653e, 0x4f5a66, 0x8a5a40];
  const WHCOL = [0x8c8f93, 0x6f7f8f, 0xa0603c, 0x7d8a70, 0xb0a890, 0x5a6878, 0x9a8c7a];
  const CONTCOL = [0xc0392b, 0x2e86c1, 0x27ae60, 0xe67e22, 0x8e44ad, 0x7f8c8d, 0xd4ac0d, 0x1abc9c, 0xa04000];

  function genBlocks() {
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 7; j++) {
        const cx = -300 + 100 * i, cz = -300 + 100 * j;
        const type = cz === 300 ? 'suburb' : (cz === -300 ? 'industrial' : 'city');
        blocks.push({ i, j, cx, cz, park: cx === PARK.cx && cz === PARK.cz, type, reserve: null, shop: null });
        const corners = [P(cx - 45, cz - 45), P(cx + 45, cz - 45), P(cx + 45, cz + 45), P(cx - 45, cz + 45)];
        roads.push(densify(corners, 30));
      }
    }
    roads.push(densify(offsetLine(RING, 5, true), 22));
    roads.push(densify(offsetLine(RING.slice().reverse(), 5, true), 22));
    for (let r = 0; r < localRoads.length; r++) roads.push(uLoop(localRoads[r].pl, localRoads[r].lane));
  }
  const blockAt = (cx, cz) => blocks.find((b) => b.cx === cx && b.cz === cz) || null;

  function genShops() {
    for (const D of SHOPDEF) {
      const B = blockAt(D.cx, D.cz);
      if (!B) continue;
      const Q = quadRect(D.cx, D.cz, D.sx, D.sz), sx = D.sx, zc = D.cz + D.sz * 17.5;
      const yaw = sx * Math.PI / 2;
      let door, counter;
      B.reserve = Q;
      B.shop = D;
      if (D.gas) {
        const kx0 = D.cx + sx * 3, kx1 = D.cx + sx * 11, kz0 = D.cz + D.sz * 6, kz1 = D.cz + D.sz * 20;
        const K = { x0: Math.min(kx0, kx1), x1: Math.max(kx0, kx1), z0: Math.min(kz0, kz1), z1: Math.max(kz0, kz1) };
        const kzc = D.cz + D.sz * 13, ccx = D.cx + sx * 22, ccz = D.cz + D.sz * 17.5;
        const pylon = { x: D.cx + sx * 31, z: D.cz + D.sz * 31 };
        addCollider(K.x0, K.x1, K.z0, K.z1, 4.5);
        for (const dx of [-6, 6]) {
          for (const dz of [-8, 8]) addFootprint(ccx + dx, ccz + dz, 0.25, 0.25, 5);
        }
        for (const dz of [-4.5, 4.5]) addFootprint(ccx, ccz + dz, 0.6, 1.6, 1.4);
        addFootprint(pylon.x, pylon.z, 0.3, 0.3, 7);
        stations.push({ def: D, Q, K, sx, sz: D.sz, ccx, ccz, kzc, pylon });
        door = { x: D.cx + sx * 13, z: kzc };
        counter = { x: D.cx + sx * 11.9, z: kzc, yaw };
      } else {
        const h = 7 + Math.round(rnd() * 4);
        shopLots.push({ ...Q, h, def: D, sx, zc });
        addCollider(Q.x0, Q.x1, Q.z0, Q.z1, h);
        door = { x: D.cx + sx * 37, z: zc };
        counter = { x: D.cx + sx * 35, z: zc, yaw };
      }
      shops.push({ id: D.id, type: D.type, name: D.name, nameZh: D.nameZh, door, counter, zone: zoneAt(door.x, door.z).id });
      reserved.push(door, { x: counter.x, z: counter.z });
    }
  }

  function genLots(B) {
    const cx = B.cx, cz = B.cz, down = clamp(1 - Math.max(Math.abs(cx), Math.abs(cz)) / 220, 0, 1);
    const roll = rnd();
    // The two bits split the block along X and Z. Always consume the roll for reserved blocks.
    const layout = B.reserve ? 3 : Math.floor(roll * 4);
    const lot = (x0, x1, z0, z1, big) => {
      const sh = rr(0, 3);
      x0 += sh * (rnd() < 0.5 ? 1 : 0);
      x1 -= sh * (rnd() < 0.5 ? 1 : 0);
      z0 += sh * (rnd() < 0.5 ? 1 : 0);
      z1 -= sh * (rnd() < 0.5 ? 1 : 0);
      let h = 8 + rnd() * 16 + down * down * rnd() * 75;
      if (big) h *= 1.15;
      if (cx === 200 || cx === -300) h = Math.min(h, 10 + rnd() * 14);
      h = Math.round(h * 2) / 2;
      let col = rPick(BPAL);
      if (h > 50) col = rPick(TALL_PAL);
      if (overlap(B.reserve, x0, x1, z0, z1)) return;
      lots.push({ x0, x1, z0, z1, h, col, cx, cz });
      addCollider(x0, x1, z0, z1, h);
    };
    const whole = [[-34, 34]], split = [[-34, -1], [1, 34]];
    for (const [z0, z1] of layout & 2 ? split : whole) {
      for (const [x0, x1] of layout & 1 ? split : whole) {
        if (layout !== 3 || rnd() > 0.12 || B.reserve) lot(cx + x0, cx + x1, cz + z0, cz + z1, layout === 0);
      }
    }
  }

  function addHouse(xc, front, fz, yard) {
    const d = 9, hw = 6.5, z0 = fz > 0 ? front - d : front, z1 = fz > 0 ? front : front + d;
    const H = {
      x0: xc - hw, x1: xc + hw, z0, z1, h: 4 + Math.round(rnd() * 2) * 1.5, fz, front, xc,
      col: rPick(HOUSECOL), roof: rPick(ROOFCOL), yard, pool: rnd() < 0.45,
      garage: rnd() < 0.6 ? (rnd() < 0.5 ? -1 : 1) : 0
    };
    houses.push(H);
    addCollider(H.x0, H.x1, H.z0, H.z1, H.h + 2.5);
    if (yard && rnd() < 0.5) {
      const tx = xc + (rnd() < 0.5 ? -4.5 : 4.5);
      const tz = (yard.z0 + yard.z1) / 2 + (rnd() - 0.5) * 4;
      if (!H.pool || Math.abs(tx - xc) > 4) {
        trees.push({ x: tx, z: tz, s: rr(0.7, 1.0), g: rr(0.8, 1.1), t: 0 });
        addFootprint(tx, tz, 0.45, 0.45, 4, 'tree');
      }
    }
    if (rnd() < 0.5) {
      const px = xc + (rnd() < 0.5 ? -5 : 5), pz = front + fz * 2.2;
      addPalm(px, pz, rr(0.55, 0.75), 0.3, 5);
    }
  }
  function genSuburbBlock(B) {
    const cx = B.cx, cz = B.cz;
    for (let s = -1; s <= 1; s += 2) {
      for (let k = -1; k <= 1; k++) {
        const xc = cx + k * 22, front = cz + s * 28;
        const z0 = s < 0 ? front : front - 9, z1 = s < 0 ? front + 9 : front;
        if (overlap(B.reserve, xc - 7, xc + 7, Math.min(z0, cz), Math.max(z1, cz))) continue;
        const yard = s < 0
          ? { x0: xc - 9, x1: xc + 9, z0: front + 9, z1: cz - 3 }
          : { x0: xc - 9, x1: xc + 9, z0: cz + 3, z1: front - 9 };
        addHouse(xc, front, s, yard);
      }
    }
  }
  function genSuburbStrip() {
    for (let k = 0; k <= 20; k++) {
      const xc = -285 + 26 * k;
      if (Math.abs(xc + 300) < 14 || Math.abs(xc - 250) < 14) continue;
      addHouse(xc, 393, 1, { x0: xc - 10, x1: xc + 10, z0: 364, z1: 384 });
      addHouse(xc, 417, -1, { x0: xc - 10, x1: xc + 10, z0: 426, z1: 442 });
    }
  }
  function canalCut(x0, x1) {
    const a = CANAL.x0 - 6, b = CANAL.x1 + 6;
    if (x1 <= a || x0 >= b) return [[x0, x1]];
    const out = [];
    if (x0 < a - 8) out.push([x0, a]);
    if (x1 > b + 8) out.push([b, x1]);
    return out;
  }
  function addWarehouse(x0, x1, z0, z1) {
    if (x1 - x0 < 8) return;
    const W = { x0, x1, z0, z1, h: 8 + Math.round(rnd() * 5), col: rPick(WHCOL) };
    warehouses.push(W);
    addCollider(x0, x1, z0, z1, W.h + 2);
  }
  function addStack(x0, z0) {
    const n = 1 + Math.floor(rnd() * 3);
    const x1 = x0 + 12.2, z1 = z0 + 2.5;
    const cols = Array.from({ length: n }, () => rPick(CONTCOL));
    stacks.push({ x0, z0, x1, z1, n, cols });
    addCollider(x0, x1, z0, z1, n * 2.6, 'prop');
  }
  function genIndustrialBlock(B) {
    const cx = B.cx, cz = B.cz, halves = [[cz - 34, cz - 3], [cz + 3, cz + 34]];
    for (const [z0, z1] of halves) {
      for (const seg of canalCut(cx - 34, cx + 34)) {
        let [x0, x1] = seg;
        if (B.reserve && overlap(B.reserve, x0, x1, z0, z1)) {
          if (B.reserve.x0 > x0 + 10) x1 = Math.min(x1, B.reserve.x0 - 2);
          else x0 = Math.max(x0, B.reserve.x1 + 2);
        }
        if (x1 - x0 < 8) continue;
        if (rnd() < 0.3 && x1 - x0 > 30) {
          for (let zz = z0 + 1; zz + 2.5 < z1 - 1; zz += 4.5) {
            for (let xx = x0 + 1; xx + 12.2 < x1 - 1; xx += 14) if (rnd() < 0.75) addStack(xx, zz);
          }
        } else {
          addWarehouse(x0, x1, z0, z1);
        }
      }
    }
  }
  function genPort() {
    for (const [sx0, sx1] of [[-336, -259], [-241, 241]]) {
      for (const [a, b] of canalCut(sx0, sx1)) {
        const n = Math.max(1, Math.round((b - a) / 50)), w = (b - a) / n;
        for (let s = 0; s < n; s++) addWarehouse(a + s * w + 2.5, a + (s + 1) * w - 2.5, -396, -366);
      }
    }
    const CR = [-290, -180, -30, 60, 170];
    for (const xc of CR) {
      cranes.push({ x: xc });
      for (let k = -1; k <= 1; k += 2) {
        addCollider(xc + k * 6 - 0.5, xc + k * 6 + 0.5, -424, -423, 30, 'prop');
        addCollider(xc + k * 6 - 0.5, xc + k * 6 + 0.5, -412, -411, 30, 'prop');
      }
    }
    for (let x = -335; x < 250; x += 14) {
      if (x + 12.2 > CANAL.x0 - 4 && x < CANAL.x1 + 4) continue;
      if (!CR.some((cx) => Math.abs(x + 6 - cx) < 9) && rnd() < 0.7) addStack(x, -420.5);
    }
  }
  function genHotels() {
    const NAMES = [20, 21, 22, 3, 12];
    const PAST = [0xa8e6cf, 0xffb3c6, 0xffd3a5, 0xd5b8ff, 0x9ee6f0, 0xfff1a8, 0xf4efe6, 0xffc9de];
    const NEONC = [0xff3fa4, 0x00e5ff, 0xb48aff, 0x5dff9a, 0xffe14a, 0xff7a3c];
    for (const [s0, s1] of VSEG) {
      const mid = (s0 + s1) / 2;
      for (const [z0, z1] of [[s0 + 4, mid - 1.5], [mid + 1.5, s1 - 4]]) {
        const H = {
          x0: 263, x1: 286, z0, z1, h: 12 + Math.round(rnd() * 5) * 3,
          col: rPick(PAST), neon: rPick(NEONC), sign: rPick(NAMES), zc: (z0 + z1) / 2, face: 1
        };
        hotels.push(H);
        addCollider(H.x0, H.x1, H.z0, H.z1, H.h);
      }
    }
    [[264, 300, 372, 398], [264, 300, 410, 438]].forEach(([x0, x1, z0, z1], r) => {
      const Hr = { x0, x1, z0, z1, h: 24 + r * 9, col: PAST[(r * 3) % PAST.length], neon: NEONC[r + 1], sign: 22 - r, zc: (z0 + z1) / 2, face: -1 };
      hotels.push(Hr);
      addCollider(x0, x1, z0, z1, Hr.h);
    });
  }
  function hotelShop(hi, def) {
    const H = hotels[hi];
    H.shop = def;
    H.h = Math.max(H.h, 15);
    const door = { x: 288.6, z: H.zc }, counter = { x: 286.9, z: H.zc, yaw: Math.PI / 2 };
    shops.push({ id: def.id, type: def.type, name: def.name, nameZh: def.nameZh, door, counter, zone: 'vice_beach' });
    reserved.push(door);
  }
  function genMarina() {
    addCollider(266, 292, -418, -392, 8);
    const spots = [[318, -386, 1], [318, -410, -1], [340, -392, 1], [340, -418, 1],
      [362, -386, -1], [362, -404, 1], [362, -424, -1], [340, -404, -1], [318, -424, 1]];
    for (const [px, bz, dir] of spots) {
      const bx = px + dir * 5.2, s = 0.9 + rnd() * 0.5;
      mboats.push({ x: bx, z: bz, yaw: rnd() < 0.5 ? 0 : Math.PI, s, ph: rnd() * 6.28 });
      addFootprint(bx, bz, 1.4 * s, 4.2 * s, 2.5, 'boat');
    }
  }
  function genSwamp() {
    const cols = [0x7a5a3a, 0x8a7050, 0x5f6a58, 0x9a6a48, 0x6a7a80];
    [-160, -80, 0, 80, 160].forEach((zc, i) => {
      shacks.push({ x0: -418, x1: -411, z0: zc - 3, z1: zc + 3, zc, col: cols[i] });
      addCollider(-418.5, -410.5, zc - 3.5, zc + 3.5, 5);
    });
    let tries = 0, n = 0;
    while (n < 150 && tries++ < 3000) {
      const x = rr(-446, -362), z = rr(-440, 440);
      if (x < -424) continue;
      if (Math.abs(x + 398) < 8 && Math.abs(z) < 208) continue;
      if (Math.abs(Math.abs(z) - 200) < 8 && x > -406) continue;
      if (x > -421 && x < -404 && Math.abs(z) < 172 && Math.abs(((z + 200) % 80 + 80) % 80 - 40) < 9) continue;
      if (trees.some((t) => (t.x - x) * (t.x - x) + (t.z - z) * (t.z - z) < 30)) continue;
      const t = rnd() < 0.6 ? 1 : 2;
      trees.push({ x, z, s: rr(0.8, 1.3), g: rr(0.75, 1.1), t });
      addFootprint(x, z, 0.5, 0.5, 6, 'tree');
      n++;
    }
  }
  function genSafehouses() {
    const H = hotels[7];
    H.apartment = true;
    safehouses.push({ id: 'lucia_apartment', name: "Luna's Ocean Drive Apartment", nameZh: '露娜的海灘公寓', door: { x: 288.6, z: H.zc }, owner: 'lucia', zone: 'vice_beach' });
    const J = houses.find((h) => h.xc === -25 && h.front === 393);
    if (J) {
      J.safe = true;
      safehouses.push({ id: 'jason_house', name: "Jace's Palm Grove House", nameZh: '傑斯的棕櫚林住宅', door: { x: -25, z: 395.6 }, owner: 'jason', zone: 'suburb' });
    }
    shacks[2].safe = true;
    safehouses.push({ id: 'sawgrass_stilt', name: 'Sawgrass Wetlands Stilt House', nameZh: '草河高脚屋', door: { x: -407.5, z: 0 }, owner: 'both', zone: 'swamp' });
    for (const s of safehouses) reserved.push(s.door);
  }
  function genPark() {
    const cx = PARK.cx, cz = PARK.cz, n0 = trees.length;
    let tries = 0;
    while (trees.length - n0 < 46 && tries++ < 600) {
      const x = cx + rr(-36, 36), z = cz + rr(-36, 36);
      if (Math.abs(x - cx) < 4 || Math.abs(z - cz) < 4) continue;
      if (trees.some((tree, i) => i >= n0 && (tree.x - x) ** 2 + (tree.z - z) ** 2 < 36)) continue;
      trees.push({ x, z, s: rr(0.8, 1.35), g: rr(0.75, 1.15), t: 0 });
      addFootprint(x, z, 0.5, 0.5, 4, 'tree');
    }
  }
  function addPalm(x, z, s, rad, h) {
    palms.push({ x, z, s, r: rnd() * 6.28 });
    addFootprint(x, z, rad, rad, h, 'tree');
  }
  function genPalms() {
    for (let z = -334; z < 442; z += 11) addPalm(314, z, rr(0.95, 1.3), 0.4, 7);
    for (let k = 0; k < 34; k++) {
      const px = rr(330, 368), pz = rr(-335, 440);
      if (Math.abs(pz - PIER_Z) >= 9) addPalm(px, pz, rr(0.85, 1.35), 0.4, 7);
    }
    for (let k = 0; k < 10; k++) addPalm(rr(268, 306), rr(362, 368) + (k % 2) * 36, rr(0.8, 1.1), 0.4, 7);
    for (let k = 0; k < 6; k++) addPalm(302 + k * 13, -362.5, rr(0.8, 1.0), 0.4, 7);
    for (const B of blocks) {
      if (B.park || B.type === 'industrial') continue;
      for (let q = 0; q < 2; q++) {
        const sd = Math.floor(rnd() * 4), u = (rnd() < 0.5 ? -1 : 1) * (8 + rnd() * 8);
        const qx = sd < 2 ? B.cx + u : B.cx + (sd === 2 ? -39.2 : 39.2);
        const qz = sd < 2 ? B.cz + (sd === 0 ? -39.2 : 39.2) : B.cz + u;
        if (!isReserved(qx, qz, 4) && !isWater(qx, qz)) addPalm(qx, qz, 0.6 + rnd() * 0.2, 0.3, 5);
      }
    }
  }
  function genLamps() {
    const e = HALF - 2, o = 25;
    const offsets = [[-o, -e], [o, -e], [-o, e], [o, e], [-e, -o], [-e, o], [e, -o], [e, o]];
    for (const B of blocks) {
      for (const [dx, dz] of offsets) if (!isWater(B.cx + dx, B.cz + dz)) lamps.push({ x: B.cx + dx, z: B.cz + dz });
    }
    for (let z = -328; z < 440; z += 22) lamps.push({ x: 317.5, z });
    for (let x = -290; x < 250; x += 30) lamps.push({ x, z: 399.4 });
    for (let x = -240; x < 245; x += 32) if (x < CANAL.x0 - 4 || x > CANAL.x1 + 4) lamps.push({ x, z: -398 });
    for (let z = -190; z <= 190; z += 38) lamps.push({ x: -403.2, z });
  }
  function genRamps() {
    [[-45, -100, 0], [55, 100, Math.PI], [-100, 155, Math.PI / 2], [100, -145, -Math.PI / 2]].forEach(([x, z, yaw]) => {
      ramps.push({ x, z, yaw, w: 8, l: 12, h: 1.6 });
    });
  }
  function genWalls() {
    const cx0 = CANAL.x0 - 2, cx1 = CANAL.x1 + 2;
    const staticCols = [
      [HW, HW + 60, -HW - 60, HW + 60, 10, 'wall'],
      [-HW - 60, -HW, -HW - 60, HW + 60, 10, 'wall'],
      [-HW - 60, HW + 60, -HW - 60, -HW, 10, 'wall'],
      [-HW - 60, HW + 60, HW, HW + 60, 10, 'wall'],
      [cx0, cx1, -361.2, -360.6, 1.2, 'rail'], [cx0, cx1, -333.6, -333, 1.2, 'rail'],
      [cx0, cx1, -411.4, -410.8, 1.2, 'rail'], [cx0, cx1, -399.2, -398.6, 1.2, 'rail'],
      [380, 428, PIER_Z - 3.1, PIER_Z - 2.8, 1.2, 'rail'], [380, 428, PIER_Z + 2.8, PIER_Z + 3.1, 1.2, 'rail'],
      [428, 442, PIER_Z - 7.1, PIER_Z - 6.8, 1.2, 'rail'], [428, 442, PIER_Z + 6.8, PIER_Z + 7.1, 1.2, 'rail'],
      [441.8, 442.1, PIER_Z - 7, PIER_Z + 7, 1.2, 'rail'],
      [431, 437, PIER_Z - 3, PIER_Z + 3, 4, 'building']
    ];
    for (const c of staticCols) addCollider(...c);
    for (const lz of LG_Z) addCollider(351, 354.4, lz - 1.2, lz + 1.2, 3.5, 'prop');
  }

  const PROP_HALF = { hydrant: [0.3, 0.3], bin: [0.35, 0.35], mailbox: [0.3, 0.3], bench: [0.9, 0.4], dumpster: [1.1, 0.7] };
  function genProps() {
    const put = (kind, x, z, bx, bz) => {
      if (isReserved(x, z, 5) || isWater(x, z)) return;
      const [a, b] = PROP_HALF[kind];
      const alongZ = Math.abs(bx) > 0;
      props.push({ k: kind, x, z, bx, bz });
      addFootprint(x, z, alongZ ? b : a, alongZ ? a : b, 1);
    };
    for (const B of blocks) {
      let tries = 0, cnt = 0;
      if (B.park) {
        for (let n = 0; n < 12 && tries < 80; tries++) {
          const side = Math.floor(prnd() * 4), u = (prnd() < 0.5 ? -1 : 1) * (6 + prnd() * 26);
          const sgn = (side & 1) ? -1 : 1;
          const px = side < 2 ? B.cx + sgn * 3.8 : B.cx + u, pz = side < 2 ? B.cz + u : B.cz + sgn * 3.8;
          if (trees.some((t) => (t.x - px) * (t.x - px) + (t.z - pz) * (t.z - pz) < 9)) continue;
          put('bench', px, pz, side < 2 ? sgn : 0, side < 2 ? 0 : sgn);
          n++;
        }
        continue;
      }
      const lim = B.type === 'city' ? 7 : 4;
      while (cnt < lim && tries++ < 60) {
        const sd = Math.floor(prnd() * 4), uu = (prnd() - 0.5) * 60;
        if (Math.abs(Math.abs(uu) - 25) < 2.6 || Math.abs(uu) > 31) continue;
        const rk = prnd();
        const kind = rk < 0.2 ? 'hydrant' : rk < 0.5 ? 'bin' : rk < 0.72 ? 'bench' : rk < 0.86 ? 'dumpster' : 'mailbox';
        const sgn = (sd & 1) ? 1 : -1;
        if (sd < 2) put(kind, B.cx + uu, B.cz + sgn * 36, 0, -sgn);
        else put(kind, B.cx + sgn * 36, B.cz + uu, -sgn, 0);
        cnt++;
      }
    }
    for (let z = -320; z < 430; z += 33) put('bench', 316.6, z + 5.5, -1, 0);
  }
  function genSidewalkSegs() {
    const raw = [
      [311.5, -335, 311.5, 440], [288.4, -336, 288.4, 336], [322, -330, 322, 440],
      [-298, 398.6, 248, 398.6], [-298, 411.4, 248, 411.4], [-246, -397.6, 246, -397.6],
      [303, -365, 378, -365], [-405.2, -195, -405.2, 195]
    ];
    let tot = 0;
    for (const [x0, z0, x1, z1] of raw) {
      const len = Math.abs(x1 - x0) + Math.abs(z1 - z0);
      tot += len;
      sidewalkSegs.push({ x0, z0, x1, z1, len, acc: tot });
    }
    sidewalkSegs.total = tot;
  }

  genBlocks();
  genShops();
  genHotels();
  hotelShop(9, { id: 'mart_beach', type: 'convenience', name: '24/7 Mart Ocean Dr', nameZh: '24/7 超商 海濱大道', sign: 17 });
  hotelShop(5, { id: 'threads_beach', type: 'clothes', name: 'Threads Neon Beach', nameZh: '霓虹灣海灘服飾', sign: 19 });
  for (const BB of blocks) {
    if (BB.park) continue;
    if (BB.type === 'suburb') genSuburbBlock(BB);
    else if (BB.type === 'industrial') genIndustrialBlock(BB);
    else genLots(BB);
  }
  genSuburbStrip();
  genPort();
  genMarina();
  genSwamp();
  genSafehouses();
  const SPAWN = { x: 311.6, z: 13, yaw: -Math.PI / 2 };
  reserved.push(SPAWN);
  genPark();
  genPalms();
  genLamps();
  genRamps();
  genWalls();
  genProps();
  genSidewalkSegs();

  // ---------- spatial hash grid, collide, 2D DDA raycast ----------
  const CELL = 20, GORG = -520, GN = 52;
  const grid = new Array(GN * GN);
  const gi = (v) => clamp(Math.floor((v - GORG) / CELL), 0, GN - 1);
  for (let n = 0; n < colliders.length; n++) {
    const c = colliders[n];
    for (let gx = gi(c.minX); gx <= gi(c.maxX); gx++) {
      for (let gz = gi(c.minZ); gz <= gi(c.maxZ); gz++) {
        const key = gx * GN + gz;
        (grid[key] || (grid[key] = [])).push(n);
      }
    }
  }

  function collide(x, z, r) {
    let best = null, bp = 0;
    r = r || 0.5;
    for (let gx = gi(x - r); gx <= gi(x + r); gx++) {
      for (let gz = gi(z - r); gz <= gi(z + r); gz++) {
        const cell = grid[gx * GN + gz];
        if (!cell) continue;
        for (let n = 0; n < cell.length; n++) {
          const c = colliders[cell[n]];
          const px = x < c.minX ? c.minX : (x > c.maxX ? c.maxX : x);
          const pz = z < c.minZ ? c.minZ : (z > c.maxZ ? c.maxZ : z);
          const dx = x - px, dz = z - pz, d2 = dx * dx + dz * dz;
          if (d2 >= r * r) continue;
          let nx = 0, nz = 0, pen;
          if (d2 > 1e-8) {
            const d = Math.sqrt(d2);
            nx = dx / d;
            nz = dz / d;
            pen = r - d;
          } else {
            const l = x - c.minX, rt = c.maxX - x, t = z - c.minZ, bt = c.maxZ - z;
            const m = Math.min(l, rt, t, bt);
            pen = m + r;
            if (m === l) nx = -1;
            else if (m === rt) nx = 1;
            else if (m === t) nz = -1;
            else nz = 1;
          }
          if (pen > bp) {
            bp = pen;
            best = { x: x + nx * pen, z: z + nz * pen, nx, nz, pen };
          }
        }
      }
    }
    return best;
  }

  const visited = new Uint32Array(colliders.length);
  let rayStamp = 0;

  // Clamped outer cells extend to infinity. Ignore near-parallel axes just as rayBox does.
  function raycast(ox, oy, oz, dx, dy, dz, maxT = Infinity) {
    if (!(maxT > 0) || !Number.isFinite(ox + oy + oz + dx + dy + dz)) return null;
    if (++rayStamp > 0xffffffff) {
      visited.fill(0);
      rayStamp = 1;
    }
    const { rayBox } = Game.wq;
    const stepX = Math.abs(dx) < 1e-8 ? 0 : Math.sign(dx);
    const stepZ = Math.abs(dz) < 1e-8 ? 0 : Math.sign(dz);
    let gx = gi(ox), gz = gi(oz);
    let edgeX = GORG + (gx + (stepX > 0 ? 1 : 0)) * CELL;
    let edgeZ = GORG + (gz + (stepZ > 0 ? 1 : 0)) * CELL;
    let nextX = stepX ? (edgeX - ox) / dx : Infinity;
    let nextZ = stepZ ? (edgeZ - oz) / dz : Infinity;
    let best = maxT, hit = -1;

    while (gx >= 0 && gx < GN && gz >= 0 && gz < GN) {
      const cell = grid[gx * GN + gz];
      if (cell) {
        for (let i = 0; i < cell.length; i++) {
          const id = cell[i];
          if (visited[id] === rayStamp) continue;
          visited[id] = rayStamp;
          const t = rayBox(ox, oy, oz, dx, dy, dz, colliders[id], best);
          // Match the first collider in a linear scan, including ties across cells.
          if (t > 0 && (t < best || (t === best && id < hit))) {
            best = t;
            hit = id;
          }
        }
      }
      const next = Math.min(nextX, nextZ);
      if (next === Infinity || next > best) break;
      // At a corner, the positive side owns the boundary. Recompute from the
      // origin to avoid accumulated rounding error when a ray grazes a box.
      if (nextX < nextZ || (nextX === nextZ && stepX > 0)) {
        gx += stepX;
        edgeX += stepX * CELL;
        nextX = (edgeX - ox) / dx;
      } else {
        gz += stepZ;
        edgeZ += stepZ * CELL;
        nextZ = (edgeZ - oz) / dz;
      }
    }
    return hit < 0 ? null : { t: best, box: colliders[hit], x: ox + dx * best, y: oy + dy * best, z: oz + dz * best };
  }

  // ---------- sampling & heights ----------
  function randomRoadPoint() {
    const loop = roads[Math.floor(srnd() * roads.length)];
    const i = Math.floor(srnd() * loop.length), a = loop[i], b = loop[(i + 1) % loop.length], t = srnd();
    return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, yaw: Math.atan2(b.x - a.x, b.z - a.z) };
  }
  function randomSidewalkPoint() {
    for (let k = 0; k < 12; k++) {
      let p;
      if (srnd() < 0.3) {
        const t = srnd() * sidewalkSegs.total;
        const s = sidewalkSegs.find((seg) => t <= seg.acc) || sidewalkSegs[0];
        const f = srnd();
        p = { x: s.x0 + (s.x1 - s.x0) * f, z: s.z0 + (s.z1 - s.z0) * f };
      } else {
        const B = blocks[Math.floor(srnd() * blocks.length)], side = Math.floor(srnd() * 4), e = HALF - 2, u = -36 + srnd() * 72;
        p = side < 2 ? { x: B.cx + u, z: B.cz + (side ? e : -e) } : { x: B.cx + (side === 3 ? e : -e), z: B.cz + u };
      }
      if (!isWater(p.x, p.z) && !collide(p.x, p.z, 0.45)) return p;
    }
    return { x: SPAWN.x, z: SPAWN.z };
  }

  function groundHeight(x, z) {
    for (let k = 0; k < ramps.length; k++) {
      const R = ramps[k], dx = x - R.x, dz = z - R.z, s = Math.sin(R.yaw), c = Math.cos(R.yaw);
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      if (Math.abs(lx) <= R.w / 2 && lz >= -R.l / 2 && lz <= R.l / 2) return (lz + R.l / 2) / R.l * R.h;
    }
    const deck = x > 300 && deckAt(x, z);
    return deck ? deck.h : 0;
  }
  const onGridRoad = (x, z) => (
    (z >= NS_Z0 && z <= NS_Z1 && XL.some((vx) => Math.abs(x - vx) <= RH)) ||
    (x >= EW_X0 && x <= EW_X1 && ZL.some((vz) => Math.abs(z - vz) <= RH))
  );
  const onQuayRect = (x, z) => (
    (x >= 260 && x <= 310 && z >= 360 && z <= 368) ||
    (x >= 300 && x <= SHORE_X && z >= -368 && z <= -360) ||
    (x >= -345 && x <= 300 && z >= -425 && z <= -411)
  );
  function onLocalRoad(x, z) {
    for (let i = 0; i < localRoads.length; i++) {
      const LR = localRoads[i], hw = LR.hw;
      for (let k = 0; k < LR.pl.length - 1; k++) {
        const a = LR.pl[k], b = LR.pl[k + 1];
        if (x >= Math.min(a.x, b.x) - hw && x <= Math.max(a.x, b.x) + hw &&
            z >= Math.min(a.z, b.z) - hw && z <= Math.max(a.z, b.z) + hw) return LR;
      }
    }
    return null;
  }

  function surfaceHeight(x, z) {
    const h = groundHeight(x, z);
    if (h > 0.12 || isWater(x, z)) return h;
    let sy = h;
    if (x >= 318 && x <= 326 && z >= -360 && z <= 445) sy = Math.max(sy, 0.105);
    if (onGridRoad(x, z)) sy = Math.max(sy, 0.112);
    for (let i = 0; i < blocks.length; i++) {
      const B = blocks[i];
      if (Math.abs(x - B.cx) <= HALF && Math.abs(z - B.cz) <= HALF) {
        sy = Math.max(sy, B.park ? 0.092 : 0.078);
        break;
      }
    }
    if (x >= 260 && x <= 290 && VSEG.some(([z0, z1]) => z >= z0 && z <= z1)) sy = Math.max(sy, 0.064);
    if (x >= 310 && x <= 318 && z >= -360 && z <= 445) sy = Math.max(sy, 0.078);
    if (onQuayRect(x, z) || (x >= 255 && x <= 300 && z >= -425 && z <= -360)) sy = Math.max(sy, 0.064);
    for (const station of stations) if (inR(station.Q, x, z)) sy = Math.max(sy, 0.072);
    const lr = onLocalRoad(x, z);
    if (lr) sy = Math.max(sy, lr.kind === 'dirt' ? 0.05 : 0.102);
    return sy;
  }

  // Walkable mesh tops, excluding paint, grout and blob-shadow clearance.
  function visualSurfaceHeight(x, z) {
    let h = groundHeight(x, z);
    if (h >= 0.1 || isWater(x, z)) return h;
    if (x >= 318 && x <= 326 && z >= -360 && z <= 445) return Math.max(h, 0.09);
    for (let i = 0; i < stations.length; i++) if (inR(stations[i].Q, x, z)) return Math.max(h, 0.068);
    if (z >= 260) {
      for (let i = 0; i < houses.length; i++) {
        const yard = houses[i].yard;
        if (!yard || !inR(yard, x, z)) continue;
        if (houses[i].pool) {
          const dx = Math.abs(x - (yard.x0 + yard.x1) / 2), dz = Math.abs(z - (yard.z0 + yard.z1) / 2);
          if (dx < 3.5 && dz < 2) {
            h = Math.max(h, 0.05);
            break;
          }
          if (dx <= 4 && dz <= 2.5) return Math.max(h, 0.1);
        }
        return Math.max(h, 0.065);
      }
    }
    for (let i = 0; i < blocks.length; i++) {
      const B = blocks[i], bx = Math.abs(x - B.cx), bz = Math.abs(z - B.cz);
      if (bx <= HALF && bz <= HALF) return Math.max(h, B.park && (bx <= 2.5 || bz <= 2.5) ? 0.09 : 0.06);
    }
    if (x >= 260 && x <= 290 && VSEG.some(([z0, z1]) => z >= z0 && z <= z1)) return Math.max(h, 0.06);
    if ((x >= 310 && x <= 318 && z >= -360 && z <= 445) || onQuayRect(x, z)) return Math.max(h, 0.06);
    if (x >= 255 && x <= 300 && z >= -425 && z <= -360) return Math.max(h, 0.055);
    if (onGridRoad(x, z)) return Math.max(h, 0.05);
    if (onLocalRoad(x, z)) return Math.max(h, 0.045);
    return h;
  }

  // ---------- traffic lights ----------
  const TL_CYC = 17, tlOut = { ns: 2, ew: 2 };
  function tlStates(t, off) {
    const c = (t + off) % TL_CYC;
    tlOut.ns = c < 6 ? 0 : c < 7.5 ? 1 : 2;
    tlOut.ew = c < 8.5 ? 2 : c < 14.5 ? 0 : c < 16 ? 1 : 2;
    return tlOut;
  }
  const tlOffset = (i, k) => (i * 2.3 + k * 3.7) % TL_CYC;
  function nearestIdx(arr, v) {
    let b = 0, bd = 1e9;
    for (let i = 0; i < arr.length; i++) {
      const d = Math.abs(arr[i] - v);
      if (d < bd) {
        bd = d;
        b = i;
      }
    }
    return b;
  }
  const trafficState = (x, z) => tlStates(S.time, tlOffset(nearestIdx(XL, x), nearestIdx(ZL, z)));

  // ---------- weather ----------
  let rainTarget = 0, rainTimer = 45 + Math.random() * 60, rainHold = 0, lastRainEmit = 0;
  function emitRain() {
    const w = Game.state.weather;
    lastRainEmit = w.rain;
    if (Game.emit) Game.emit('rainChanged', { rain: w.rain });
  }
  function setRain(x) {
    if (!Game.state) return;
    const w = Game.state.weather || (Game.state.weather = { rain: 0 });
    w.rain = rainTarget = clamp(+x || 0, 0, 1);
    rainHold = 90;
    emitRain();
  }
  function updateWeather(dt) {
    const w = Game.state.weather || (Game.state.weather = { rain: 0 });
    if (rainHold > 0) rainHold -= dt;
    else if ((rainTimer -= dt) <= 0) {
      rainTimer = 50 + Math.random() * 90;
      rainTarget = Math.random() < 0.4 ? 0.25 + Math.random() * 0.75 : 0;
    }
    const diff = rainTarget - w.rain, step = dt * 0.02;
    w.rain = Math.abs(diff) <= step ? rainTarget : w.rain + (diff > 0 ? step : -step);
    if (Math.abs(w.rain - lastRainEmit) >= 0.04 || (w.rain === 0 && lastRainEmit !== 0) || (w.rain === 1 && lastRainEmit !== 1)) emitRain();
  }

  const world = {
    size: SIZE,
    bounds: { minX: -HW, maxX: HW, minZ: -HW, maxZ: HW },
    colliders, roads, blocks, ramps, props, zones,
    zoneAt, isWater, waterLevel: WATER_Y, waterRects, waterCircles, decks,
    shops, safehouses, sidewalkSegs,
    spawnPoints: {
      player: { x: SPAWN.x, z: SPAWN.z, yaw: SPAWN.yaw },
      marinaBoats: [{ x: 330, z: -430, yaw: Math.PI }, { x: 352, z: -438, yaw: Math.PI }, { x: 400, z: -380, yaw: Math.PI / 2 }],
      swampBoats: [{ x: -435, z: -60, yaw: 0 }, { x: -435, z: 120, yaw: Math.PI }]
    },
    collide, raycast, randomRoadPoint, randomSidewalkPoint,
    groundHeight, surfaceHeight, visualSurfaceHeight, trafficState, setRain,
    nightFactor: 0, sunDir: { x: 0, y: 1, z: 0 }, beachX: BEACH_X, shoreX: SHORE_X
  };
  Game.world = world;
  if (Game.state && !Game.state.weather) Game.state.weather = { rain: 0 };

  // ---------- UV-capable geometry builder ----------
  const QUAD_ORDER = [0, 1, 2, 0, 2, 3];
  class Builder extends GeomBuilder {
    constructor(scale) {
      super();
      this.u = [];
      this.du = this.dv = 0;
      this.uvScale = scale || 12;
      this.projectUV = !!scale;
    }
    quad(a, b, c, d, nrm, uv, col) {
      const vertices = [a, b, c, d];
      for (const i of QUAD_ORDER) {
        const v = vertices[i];
        this.p.push(v[0], v[1], v[2]);
        this.n.push(nrm[0], nrm[1], nrm[2]);
        this.c.push(col[0], col[1], col[2]);
        if (uv) this.u.push(uv[i][0], uv[i][1]);
        else if (this.projectUV) this.u.push((nrm[0] ? v[2] : v[0]) / this.uvScale, (nrm[1] ? v[2] : v[1]) / this.uvScale);
        else this.u.push(this.du, this.dv);
      }
    }
    tri(a, b, c, nrm, col) {
      this.addTri(a, b, c, col, nrm);
      this.u.push(this.du, this.dv, this.du, this.dv, this.du, this.dv);
    }
    flat(x0, z0, x1, z1, y, col) {
      const s = this.uvScale;
      this.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], [0, 1, 0],
        [[x0 / s, z1 / s], [x1 / s, z1 / s], [x1 / s, z0 / s], [x0 / s, z0 / s]], col);
    }
    flatRot(cx, cz, hw, hl, yaw, y, col) {
      const s = Math.sin(yaw), c = Math.cos(yaw), sc = this.uvScale;
      const pt = (lx, lz) => [cx + lx * c + lz * s, y, cz - lx * s + lz * c];
      const a = pt(-hw, hl), b = pt(hw, hl), d = pt(hw, -hl), e = pt(-hw, -hl);
      this.quad(a, b, d, e, [0, 1, 0],
        [[a[0] / sc, a[2] / sc], [b[0] / sc, b[2] / sc], [d[0] / sc, d[2] / sc], [e[0] / sc, e[2] / sc]], col);
    }
    box(x0, y0, z0, x1, y1, z1, col, win) {
      const ou = win ? drnd() : 0, ov = win ? drnd() : 0, SC = typeof win === 'number' ? win : 28;
      const uvs = (len, h) => win ? [[ou, ov], [len / SC + ou, ov], [len / SC + ou, h / SC + ov], [ou, h / SC + ov]] : null;
      const h = y1 - y0, lx = x1 - x0, lz = z1 - z0;
      this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], uvs(lx, h), col);
      this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], uvs(lx, h), col);
      this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], uvs(lz, h), col);
      this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], uvs(lz, h), col);
      if (y0 <= 0.15 && (win || this.facade)) {
        if (!this.wallBases) this.wallBases = [];
        for (let i = this.c.length - 72; i < this.c.length; i += 3) if (this.p[i + 1] === y0) this.wallBases.push(i);
      }
      const rt = win ? [[0.004, 0.004], [0.004, 0.004], [0.004, 0.004], [0.004, 0.004]] : null;
      this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], rt, this.projectUV ? col : mulc(col, 0.8));
    }
    frame(x0, z0, x1, z1, y0, y1, width, color) {
      this.box(x0, y0, z0, x1, y1, z0 + width, color);
      this.box(x0, y0, z1 - width, x1, y1, z1, color);
      this.box(x0, y0, z0 + width, x0 + width, y1, z1 - width, color);
      this.box(x1 - width, y0, z0 + width, x1, y1, z1 - width, color);
    }
    cyl(cx, y0, cz, r, h, seg, col, r2 = r) {
      const ny = (r - r2) / h, nl = Math.sqrt(1 + ny * ny);
      for (let k = 0; k < seg; k++) {
        const a0 = (k / seg) * 6.28319, a1 = ((k + 1) / seg) * 6.28319, m = (a0 + a1) / 2;
        const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
        this.quad([cx + r * c1, y0, cz + r * s1], [cx + r * c0, y0, cz + r * s0],
          [cx + r2 * c0, y0 + h, cz + r2 * s0], [cx + r2 * c1, y0 + h, cz + r2 * s1],
          [Math.cos(m) / nl, ny / nl, Math.sin(m) / nl], null, col);
        if (r2 > 0.001) {
          this.tri([cx, y0 + h, cz], [cx + r2 * c1, y0 + h, cz + r2 * s1], [cx + r2 * c0, y0 + h, cz + r2 * s0], [0, 1, 0], mulc(col, 1.1));
        }
      }
    }
    build(linearize) {
      // Each triangle has one tint. Convert it once, before darkening wall bases.
      if (linearize) {
        const colors = this.c;
        for (let i = 0; i < colors.length; i += 9) {
          for (let channel = i; channel < i + 3; channel++) {
            colors[channel + 6] = colors[channel + 3] = colors[channel] = s2l(colors[channel]);
          }
        }
      }
      if (this.wallBases) {
        for (const base of this.wallBases) {
          for (let i = base; i < base + 3; i++) this.c[i] *= 0.72;
        }
      }
      const g = this.toGeometry();
      const uv = new THREE.BufferAttribute(new Float32Array(this.u), 2);
      return g.setAttribute('uv', uv).setAttribute('uv2', uv);
    }
  }

  // ---------- textures & PBR loaders ----------
  const S = { time: 0 };
  const texAniso = () => Game.renderer?.capabilities?.getMaxAnisotropy?.() ?? 4;
  function mkTex(canvas, repeat) {
    const t = new THREE.CanvasTexture(canvas);
    if (repeat !== false) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (S.pendingMaps) S.pendingMaps.push(t);
    else t.anisotropy = Math.min(4, texAniso());
    return t;
  }
  function mkNoiseGrid(n, rng = drnd) {
    const g = new Float32Array(n * n);
    for (let i = 0; i < g.length; i++) g[i] = rng();
    return g;
  }
  function sampleNoise(g, n, x, y) {
    const mask = n - 1, xi = x | 0, yi = y | 0;
    let fx = x - xi, fy = y - yi;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    const x0 = xi & mask, x1 = (xi + 1) & mask, y0 = (yi & mask) * n, y1 = ((yi + 1) & mask) * n;
    const a = g[y0 + x0] + (g[y0 + x1] - g[y0 + x0]) * fx;
    const b = g[y1 + x0] + (g[y1 + x1] - g[y1 + x0]) * fx;
    return a + (b - a) * fy;
  }
  function standard(options, normal = 1, scale = 1) {
    const mat = new THREE.MeshStandardMaterial(options);
    if (typeof options.color === 'number') linCol(options.color, mat.color);
    mat.normalScale.set(normal, normal);
    S.envMats.push([mat, scale, normal, mat.bumpScale]);
    return mat;
  }
  function sampling(t, color, asphalt) {
    t.encoding = (color && THREE.sRGBEncoding !== undefined) ? THREE.sRGBEncoding : THREE.LinearEncoding;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.generateMipmaps = true;
    if (!t.isCanvasTexture) t.anisotropy = Math.min(asphalt ? 8 : 4, texAniso());
    t.needsUpdate = true;
    return t;
  }
  function loadSurface(name, materials, facade) {
    if (typeof document === 'undefined' || !THREE.TextureLoader) return;
    let loader;
    try {
      loader = new THREE.TextureLoader();
    } catch {
      return;
    }
    const files = { map: 'diff', normalMap: 'nor_gl', roughnessMap: 'rough' };
    if (!facade && name !== 'bark') files.aoMap = 'ao';
    const keys = Object.keys(files), maps = {};
    let pending = keys.length;
    const failed = () => (pending = -1);
    keys.forEach((key) => {
      try {
        loader.load(assetUrl('assets/textures/' + name + '/' + files[key] + '.jpg'), (t) => {
          if (pending < 0) return;
          maps[key] = sampling(t, key === 'map', name === 'asphalt');
          if (--pending) return;
          let out = maps;
          if (facade) {
            try {
              out = brickWalls(facade, maps);
            } catch {
              return;
            }
          }
          materials.forEach((mat) => {
            Object.assign(mat, out);
            mat.bumpMap = null;
            mat.color.setHex(0xffffff);
            mat.needsUpdate = true;
          });
        }, undefined, failed);
      } catch { failed(); }
    });
  }

  // Keep the original texture sizes and RNG call order. The same seed also places scenery.
  function genNoiseTex(size, kind, draw) {
    const diffuse = makeCanvas(size, size);
    if (!diffuse) return {};
    const height = makeCanvas(size, size);
    const d = diffuse.ctx, b = height.ctx;
    if (kind !== 'foliage') {
      const color = d.createImageData(size, size), bump = b.createImageData(size, size);
      const rgb = color.data, grey = bump.data;
      const ground = kind === 'ground', bark = kind === 'bark', pavement = kind === 'pavement';
      const n16 = ground || kind === 'facade' ? mkNoiseGrid(16) : null;
      const n32 = bark || pavement ? mkNoiseGrid(32) : null;
      const n64 = pavement ? null : mkNoiseGrid(64);
      const n128 = ground || pavement ? mkNoiseGrid(128) : null;
      let p = 0;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          let value, relief;
          if (ground) {
            const n = sampleNoise(n16, 16, x / 32, y / 32) * 0.45 + sampleNoise(n64, 64, x / 8, y / 8) * 0.3 +
              sampleNoise(n128, 128, x / 4, y / 4) * 0.15 + drnd() * 0.1;
            value = Math.round(244 + (n - 0.5) * 32);
            relief = Math.round(128 + (n - 0.5) * 190);
          } else if (pavement) {
            const coarse = sampleNoise(n32, 32, x / 16, y / 16), fine = sampleNoise(n128, 128, x / 4, y / 4), grit = drnd();
            value = Math.round(240 + (coarse * 0.3 + fine * 0.35 + grit * 0.35 - 0.5) * 34);
            relief = Math.round(128 + (fine - 0.5) * 110 + (grit - 0.5) * 115);
          } else if (bark) {
            const n = sampleNoise(n64, 64, x / 4, y / 24) * 0.65 + sampleNoise(n32, 32, x / 8, y / 32) * 0.25 + drnd() * 0.1;
            value = clamp(Math.round(230 + (n - 0.5) * 62), 182, 255);
            relief = Math.round(128 + (n - 0.5) * 210);
          } else {
            const n = sampleNoise(n16, 16, x / 8, y / 8) * 0.5 + sampleNoise(n64, 64, x / 2, y / 2) * 0.32 + drnd() * 0.18;
            value = Math.round(240 + (n - 0.5) * 24);
            relief = Math.round(184 + (n - 0.5) * 44);
          }
          rgb[p] = value;
          rgb[p + 1] = bark ? value - 3 : value;
          rgb[p + 2] = bark ? value - 6 : ground ? Math.min(255, value) - 1 : pavement ? value : value + 1;
          grey[p] = grey[p + 1] = grey[p + 2] = relief;
          rgb[p + 3] = grey[p + 3] = 255;
          p += 4;
        }
      }
      d.putImageData(color, 0, 0);
      b.putImageData(bump, 0, 0);
    }
    if (!draw) return { cd: diffuse.canvas, cb: height.canvas };
    draw(d, b, size);
    return { map: mkTex(diffuse.canvas), bump: mkTex(height.canvas) };
  }

  function makeMacro() {
    const result = makeCanvas(256, 256);
    if (!result) return null;
    const rng = mkRng(739), grid = new Float32Array(64);
    for (let i = 0; i < 32; i++) {
      grid[i] = rng();
      grid[i + 32] = 1 - grid[i];
    }
    const image = result.ctx.createImageData(256, 256), pixels = image.data;
    for (let y = 0; y < 256; y++) {
      for (let x = 0; x < 256; x++) {
        const p = (y * 256 + x) * 4;
        pixels[p] = pixels[p + 1] = pixels[p + 2] = 255 * sampleNoise(grid, 8, x / 32, y / 32);
        pixels[p + 3] = 255;
      }
    }
    result.ctx.putImageData(image, 0, 0);
    return sampling(mkTex(result.canvas), false);
  }

  function wrapped(size, x, y, width, height, paint) {
    for (const dy of [-size, 0, size]) {
      for (const dx of [-size, 0, size]) {
        const u = x + dx, v = y + dy;
        if (u + width >= 0 && u - width <= size && v + height >= 0 && v - height <= size) paint(u, v);
      }
    }
  }

  function stroke(ctx, points, x, y, color, width) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(points[0][0] + x, points[0][1] + y);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0] + x, points[i][1] + y);
    ctx.stroke();
  }

  function fill(ctx, style, x, y, w, h) {
    ctx.fillStyle = style;
    ctx.fillRect(x, y, w, h);
  }

  function makeGroundTexture() {
    return genNoiseTex(512, 'ground', (d, b, size) => {
      for (let k = 0; k < 520; k++) {
        const x = drnd() * size, y = drnd() * size, r = dr(0.8, 3), light = drnd() < 0.45;
        d.fillStyle = light ? 'rgba(255,255,252,0.16)' : 'rgba(90,88,80,0.11)';
        b.fillStyle = light ? 'rgba(235,235,235,0.45)' : 'rgba(55,55,55,0.38)';
        wrapped(size, x, y, 4, 4, (u, v) => {
          for (const ctx of [d, b]) {
            ctx.beginPath();
            ctx.arc(u, v, r, 0, 6.283);
            ctx.fill();
          }
        });
      }
    });
  }

  function makePavementTexture() {
    return genNoiseTex(512, 'pavement', (d, b, size) => {
      for (let k = 0; k < 14; k++) {
        const points = [[drnd() * size, drnd() * size]];
        let a = drnd() * 6.283;
        for (let i = 0; i < 6; i++) {
          a += (drnd() - 0.5) * 0.9;
          const [x, y] = points[i];
          points.push([x + Math.cos(a) * dr(10, 28), y + Math.sin(a) * dr(10, 28)]);
        }
        wrapped(size, 0, 0, size, size, (x, y) => {
          stroke(d, points, x, y, 'rgba(40,42,48,0.14)', 1.1);
          stroke(b, points, x, y, 'rgba(30,30,30,0.55)', 1.4);
        });
      }
    });
  }

  function makeBarkTexture() {
    return genNoiseTex(256, 'bark', (d, b, size) => {
      for (let k = 0; k < 42; k++) {
        const x = drnd() * size, y = drnd() * size, h = dr(30, 120);
        const line = dr(1.2, 2.8), groove = dr(1.8, 3.4);
        const points = () => [[x, y], [x + (drnd() - 0.5) * 5, y + h]];
        stroke(d, points(), 0, 0, 'rgba(40,28,18,0.22)', line);
        stroke(b, points(), 0, 0, 'rgba(20,20,20,0.65)', groove);
      }
      for (let k = 0; k < 14; k++) {
        const y = k * (size / 14) + drnd() * 4;
        fill(d, 'rgba(35,24,14,0.1)', 0, y, size, 2);
        fill(b, 'rgba(45,45,45,0.35)', 0, y, size, 2);
      }
    });
  }

  function makeFoliageTexture() {
    return genNoiseTex(256, 'foliage', (d, b, size) => {
      fill(d, '#dde2da', 0, 0, size, size);
      fill(b, '#686868', 0, 0, size, size);
      for (let k = 0; k < 420; k++) {
        const x = drnd() * size, y = drnd() * size, rx = dr(5, 14), ry = dr(3, 8), a = drnd() * 6.283;
        const lv = Math.round(dr(212, 255)), bv = Math.round(dr(115, 245));
        d.fillStyle = `rgb(${lv},${lv + 3},${lv - 4})`;
        b.fillStyle = `rgb(${bv},${bv},${bv})`;
        wrapped(size, x, y, 16, 16, (u, v) => {
          for (const ctx of [d, b]) {
            ctx.beginPath();
            ctx.ellipse(u, v, rx, ry, a, 0, 6.283);
            ctx.fill();
          }
        });
      }
    });
  }

  function makeWearTexture() {
    const W = 512, result = makeCanvas(W, W);
    if (!result) return null;
    const g = result.ctx;
    g.clearRect(0, 0, W, W);
    for (const lx of [W * 0.25, W * 0.75]) {
      for (let tr = -1; tr <= 1; tr += 2) {
        const tx = lx + tr * 34;
        const tg = g.createLinearGradient(tx - 18, 0, tx + 18, 0);
        tg.addColorStop(0, 'rgba(0,0,0,0)');
        tg.addColorStop(0.28, 'rgba(0,0,0,0.14)');
        tg.addColorStop(0.5, 'rgba(0,0,0,0.2)');
        tg.addColorStop(0.72, 'rgba(0,0,0,0.14)');
        tg.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = tg;
        g.fillRect(tx - 18, 0, 36, W);
        for (let k = 0; k < 56; k++) {
          const sx = tx - 11 + (drnd() - 0.5) * 14, sy = drnd() * W, sw = 4 + drnd() * 9, sh = 40 + drnd() * 90;
          g.fillStyle = `rgba(0,0,0,${(0.035 + drnd() * 0.065).toFixed(3)})`;
          g.fillRect(sx, sy, sw, sh);
          if (sy + sh > W) g.fillRect(sx, sy - W, sw, sh);
        }
      }
    }
    for (let k = 0; k < 12; k++) {
      const pw = 36 + drnd() * 68, ph = 42 + drnd() * 84, px = drnd() * (W - pw), py = drnd() * W;
      g.fillStyle = drnd() < 0.45 ? 'rgba(12,14,18,0.12)' : 'rgba(255,255,255,0.06)';
      g.strokeStyle = 'rgba(0,0,0,0.18)';
      g.lineWidth = 1.5;
      const xs = [px], ys = [py];
      if (px + pw + 2 > W) xs.push(px - W);
      if (px < 2) xs.push(px + W);
      if (py + ph + 2 > W) ys.push(py - W);
      if (py < 2) ys.push(py + W);
      for (const y of ys) {
        for (const x of xs) {
          g.fillRect(x, y, pw, ph);
          g.strokeRect(x, y, pw, ph);
        }
      }
    }
    for (let k = 0; k < 14; k++) {
      const x = drnd() * W, y = drnd() * W, r = dr(14, 40);
      wrapped(W, x, y, r, r, (u, v) => {
        const gr = g.createRadialGradient(u, v, 1, u, v, r);
        gr.addColorStop(0, 'rgba(8,7,12,0.52)');
        gr.addColorStop(0.55, 'rgba(16,14,22,0.22)');
        gr.addColorStop(1, 'rgba(10,8,14,0)');
        fill(g, gr, u - r, v - r, r * 2, r * 2);
      });
    }
    for (let k = 0; k < 18; k++) {
      const points = [[drnd() * W, drnd() * W]];
      for (let i = 0; i < 8; i++) {
        const [x, y] = points[i];
        points.push([x + (drnd() - 0.5) * 32, y + dr(10, 36)]);
      }
      wrapped(W, 0, 0, W, W, (x, y) => {
        stroke(g, points, x, y, 'rgba(255,255,255,0.05)', 4.2);
        stroke(g, points, x, y, 'rgba(8,8,10,0.48)', 2);
      });
    }
    return mkTex(result.canvas);
  }

  function varyGround(mat, macro) {
    mat.onBeforeCompile = (s) => {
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
    mat.customProgramCacheKey = () => 'city-ground-macro-r128-v1';
    mat.needsUpdate = true;
  }

  function loadEnvironment(scene, renderer) {
    if (!renderer || !THREE.RGBELoader || !THREE.PMREMGenerator) return;
    const onHdrErr = (err) => console.warn('World HDR unavailable', err);
    const onHdrLoaded = (hdrTex) => {
      let pm, next;
      try {
        pm = new THREE.PMREMGenerator(renderer);
        pm.compileEquirectangularShader();
        next = pm.fromEquirectangular(hdrTex);
      } catch (err) {
        return onHdrErr(err);
      } finally {
        hdrTex.dispose();
        if (pm) pm.dispose();
      }
      const old = S.envRT;
      scene.environment = next.texture;
      S.envRT = next;
      if (old) old.dispose();
      applyTime(Game.state.timeOfDay, true);
      if (Game.emit) Game.emit('environmentReady', { texture: next.texture });
    };
    try {
      const loader = new THREE.RGBELoader(), hdrUrl = assetUrl('assets/hdri/urban_street_01_1k.hdr');
      if (hdrUrl.indexOf('data:') !== 0) {
        loader.load(hdrUrl, onHdrLoaded, undefined, onHdrErr);
        return;
      }
      const raw = atob(hdrUrl.slice(hdrUrl.indexOf(',') + 1)), bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      const d = loader.parse(bytes.buffer);
      const tex = new THREE.DataTexture(d.data, d.width, d.height, d.format, d.type);
      tex.encoding = THREE.RGBEEncoding;
      tex.minFilter = tex.magFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      tex.flipY = true;
      tex.needsUpdate = true;
      onHdrLoaded(tex);
    } catch (err) { onHdrErr(err); }
  }

  // Sobel on a single channel. Canvas rows descend while OpenGL V ascends.
  function facadeNormal(canvas, size, tile) {
    const ctx = canvas.getContext('2d'), image = ctx.getImageData(0, 0, size, size);
    const out = image.data, mask = size - 1;
    const hBuf = new Uint8Array(size * size);
    for (let i = 0; i < hBuf.length; i++) hBuf[i] = out[i * 4];
    for (let y = 0; y < size; y++) {
      const rowM = ((y - 1) & mask) * size, row0 = y * size, rowP = ((y + 1) & mask) * size;
      // Only the two neutral 6px roof patches (plus the Sobel border) break horizontal tiling.
      const width = y < 7 || y >= size - 7 ? size : tile;
      for (let x = 0; x < width; x++) {
        const xm = (x - 1) & mask, xp = (x + 1) & mask;
        const tl = hBuf[rowM + xm], tc = hBuf[rowM + x], tr = hBuf[rowM + xp];
        const ml = hBuf[row0 + xm], mr = hBuf[row0 + xp];
        const bl = hBuf[rowP + xm], bc = hBuf[rowP + x], br = hBuf[rowP + xp];
        const dx = tl + bl - tr - br + 2 * (ml - mr);
        const dy = bl + br - tl - tr + 2 * (bc - tc);
        const f = 127.5 / Math.sqrt(dx * dx + dy * dy + 65536), p = (row0 + x) * 4;
        out[p] = 127.5 + dx * f;
        out[p + 1] = 127.5 + dy * f;
        out[p + 2] = 127.5 + 256 * f;
        out[p + 3] = 255;
      }
      for (let n = width; n < size; n *= 2) out.copyWithin((row0 + n) * 4, row0 * 4, (row0 + n) * 4);
    }
    ctx.putImageData(image, 0, 0);
  }

  function brickWalls(facade, photos) {
    const result = {};
    Object.keys(photos).forEach((key) => {
      const res = makeCanvas(1024, 1024);
      if (!res) return;
      const { canvas, ctx } = res;
      ctx.drawImage(facade[key].image, 0, 0, 1024, 1024);
      ctx.beginPath();
      ctx.rect(0, 0, 1024, 1024);
      for (let y = 0; y < 1024; y += 128) {
        for (let x = 0; x < 1024; x += 128) ctx.rect(x + 14, y + 14, 100, 108);
      }
      ctx.clip('evenodd');
      for (let y = 0; y < 1024; y += 256) {
        for (let x = 0; x < 1024; x += 256) ctx.drawImage(photos[key].image, x, y, 256, 256);
      }
      result[key] = sampling(mkTex(canvas), key === 'map');
    });
    return result;
  }

  function windowBars(ctx, style, x, y, w, h) {
    fill(ctx, style, x + w / 2 - 2.5, y, 5, h);
    ctx.fillRect(x, y + h * 0.34, w, 3.5);
  }

  const FACADE_SIZE = 1024, FACADE_TILE = FACADE_SIZE / 8;
  function makeWindowTextures() {
    const S0 = FACADE_SIZE, N = 8, cs = FACADE_TILE;
    const cD = makeCanvas(S0, S0);
    if (!cD) return {};
    const cE = makeCanvas(S0, S0), cB = makeCanvas(S0, S0), cR = makeCanvas(S0, S0);
    const d = cD.ctx, e = cE.ctx, b = cB.ctx, rough = cR.ctx;
    fill(rough, '#dbdbdb', 0, 0, S0, S0);
    fill(e, '#000000', 0, 0, S0, S0);
    const grain = genNoiseTex(FACADE_TILE, 'facade');
    fill(d, d.createPattern(grain.cd, 'repeat'), 0, 0, S0, S0);
    fill(b, b.createPattern(grain.cb, 'repeat'), 0, 0, S0, S0);

    for (let j = 0; j < N; j++) {
      const fy = j * cs + 5;
      fill(d, 'rgba(255,255,252,0.55)', 0, fy, S0, 4);
      fill(d, 'rgba(52,58,68,0.16)', 0, fy + 4, S0, 3);
      fill(d, 'rgba(42,48,58,0.08)', 0, fy + 7, S0, 5);
      fill(b, '#e8e8e8', 0, fy, S0, 4);
      fill(b, '#6c6c6c', 0, fy + 4, S0, 3);
      for (let i = 0; i < N; i++) {
        const px = i * cs + 4, shift = (drnd() - 0.5) * 0.055;
        d.fillStyle = shift > 0 ? `rgba(255,255,255,${shift.toFixed(3)})` : `rgba(20,26,34,${(-shift).toFixed(3)})`;
        d.fillRect(px + 2, fy + 8, cs - 4, cs - 12);
        fill(d, 'rgba(48,54,64,0.14)', px, fy + 7, 2, cs - 7);
        fill(b, '#808080', px, fy + 7, 2, cs - 7);
      }
    }

    const warm = ['#ffd98a', '#ffe9b0', '#ffc86a', '#ffb454', '#fff3d0', '#ffcf9a'];
    const cool = ['#bfe3ff', '#d8f0ff', '#a8d8ff', '#e6f6ff'];
    const odd = ['#ff9fd0', '#9fffd0', '#c0a0ff', '#8fb8ff'];
    for (let j = 0; j < N; j++) {
      const office = drnd() < 0.3, rowBias = drnd();
      for (let i = 0; i < N; i++) {
        const on = office ? drnd() < 0.62 : drnd() < (0.3 + rowBias * 0.4);
        const x = i * cs + 22, y = j * cs + 22, w = cs - 44, h = cs - 42;
        for (let k = 0; k < 5; k++) {
          const sx = x - 2 + (k === 0 ? 1 : (k === 4 ? w + 1 : drnd() * w)), sh = 10 + drnd() * 18;
          const wg = d.createLinearGradient(0, y + h + 8, 0, y + h + 8 + sh);
          wg.addColorStop(0, `rgba(38,44,52,${(0.06 + drnd() * 0.08).toFixed(3)})`);
          wg.addColorStop(1, 'rgba(38,44,52,0)');
          fill(d, wg, sx - 1.5, y + h + 8, 3 + drnd() * 3, sh);
        }
        fill(d, '#5a606a', x - 6, y - 6, w + 12, h + 12);
        fill(d, '#9aa2ae', x - 6, y - 6, w + 12, 2);
        d.fillRect(x - 6, y - 6, 2, h + 12);
        fill(d, '#383d46', x - 4, y - 4, w + 8, h + 8);
        fill(b, '#888888', x - 6, y - 6, w + 12, h + 12);
        fill(b, '#323232', x, y, w, h);
        fill(rough, '#616161', x - 6, y - 6, w + 12, h + 12);
        fill(rough, '#242424', x, y, w, h);
        windowBars(rough, '#616161', x, y, w, h);

        const gg = d.createLinearGradient(x, y, x, y + h);
        if (on) {
          gg.addColorStop(0, office ? '#7b8fa2' : '#9a9072');
          gg.addColorStop(1, office ? '#56687a' : '#746a52');
        } else {
          const dk = drnd() < 0.5;
          gg.addColorStop(0, dk ? '#1a283d' : '#263c54');
          gg.addColorStop(0.55, dk ? '#243a54' : '#34526e');
          gg.addColorStop(1, dk ? '#142030' : '#1e3044');
        }
        fill(d, gg, x, y, w, h);

        if (!on) {
          fill(d, 'rgba(255,186,136,0.18)', x, y, w, 9);
          d.save();
          d.beginPath();
          d.rect(x, y, w, h);
          d.clip();
          d.fillStyle = 'rgba(185,220,255,0.15)';
          d.beginPath();
          d.moveTo(x - 6, y + h * 0.65);
          d.lineTo(x + w * 0.58, y);
          d.lineTo(x + w * 0.88, y);
          d.lineTo(x + w * 0.24, y + h);
          d.closePath();
          d.fill();
          d.fillStyle = 'rgba(210,235,255,0.08)';
          d.beginPath();
          d.moveTo(x + w * 0.4, y + h);
          d.lineTo(x + w, y + h * 0.25);
          d.lineTo(x + w, y + h * 0.52);
          d.lineTo(x + w * 0.62, y + h);
          d.closePath();
          d.fill();
          d.restore();
          if (drnd() < 0.45) {
            d.fillStyle = 'rgba(10,14,22,0.28)';
            for (let k = 0; k < h * 0.5; k += 8) d.fillRect(x, y + k, w, 3);
          }
        } else {
          const r = drnd();
          const palette = office ? cool : r < 0.08 ? odd : r < 0.2 ? cool : warm;
          const c = rPick(palette, drnd);
          const eg = e.createLinearGradient(x, y, x, y + h);
          eg.addColorStop(0, c);
          eg.addColorStop(0.75, c);
          eg.addColorStop(1, '#4a3d2a');
          fill(e, eg, x, y, w, h);
          fill(e, 'rgba(0,0,0,0.18)', x, y + h * 0.68, w, h * 0.32);
          const m = drnd();
          if (m < 0.32) {
            const cw = w * (0.24 + drnd() * 0.36);
            fill(e, 'rgba(0,0,0,0.58)', x, y, cw, h);
            fill(d, 'rgba(30,26,22,0.35)', x, y, cw, h);
          } else if (m < 0.48) {
            e.fillStyle = 'rgba(0,0,0,0.42)';
            d.fillStyle = 'rgba(20,24,30,0.25)';
            for (let k = 0; k < h; k += 10) {
              e.fillRect(x, y + k, w, 3.5);
              d.fillRect(x, y + k, w, 3);
            }
          } else if (m < 0.62) {
            e.fillStyle = 'rgba(0,0,0,0.62)';
            e.fillRect(x + w * 0.26, y + h * 0.38, w * 0.26, h * 0.62);
            e.fillRect(x + w * 0.62, y + h * 0.52, w * 0.2, h * 0.48);
          }
        }
        windowBars(d, 'rgba(42,46,54,0.94)', x, y, w, h);
        windowBars(e, '#000', x, y, w, h);
        windowBars(b, '#c4c4c4', x, y, w, h);
        fill(d, '#d8dade', x - 7, y + h + 3, w + 14, 5);
        fill(d, 'rgba(18,22,28,0.34)', x - 7, y + h + 8, w + 14, 5);
        fill(b, '#f4f4f4', x - 7, y + h + 3, w + 14, 5);
        fill(b, '#4c4c4c', x - 7, y + h + 8, w + 14, 4);
      }
    }
    fill(d, '#f0f1f3', 0, 0, 6, 6);
    d.fillRect(0, S0 - 6, 6, 6);
    fill(b, '#b8b8b8', 0, 0, 6, 6);
    b.fillRect(0, S0 - 6, 6, 6);
    return {
      map: sampling(mkTex(cD.canvas), true),
      emissiveMap: sampling(mkTex(cE.canvas), true),
      normalMap: sampling(mkTex(cB.canvas), false),
      roughnessMap: sampling(mkTex(cR.canvas), false)
    };
  }

  // ---------- sign atlas ----------
  const SIGNS = [
    ['SWARM BANK', '#00e5ff', '#041a22', 0x00e5ff], ['CLUB PALM', '#ff3fa4', '#24041a', 0xff3fa4],
    ['24H', '#ffe14a', '#2b2205', 0xffe14a], ['PALM HOTEL', '#ff9a3d', '#2a1204', 0xff9a3d],
    ['DINER', '#5dff9a', '#06240f', 0x5dff9a], ['TACO LOCO', '#ff5a5a', '#2a0808', 0xff5a5a],
    ['SWARM COLA', '#ffffff', '#c4122f', 0xff4060], ['ARCADE', '#b48aff', '#150a2a', 0xb48aff],
    ['\u6708\u5149\u9152\u5427', '#ff4fd8', '#220620', 0xff4fd8], ['24H \u8d85\u5546', '#4dff8a', '#04220f', 0x4dff8a],
    ['\u62c9\u9eb5 RAMEN', '#ff7a3c', '#2a1006', 0xff7a3c], ['KTV \u6b61\u5531', '#00e5ff', '#031a22', 0x00e5ff],
    ['\u65c5\u9928 HOTEL', '#ffd24a', '#2a2004', 0xffd24a], ['\u591c\u5e02 NIGHT MARKET', '#ff5a5a', '#2a0808', 0xff5a5a],
    ['\u85e5\u5c40 PHARMACY', '#7dffb0', '#06241a', 0x7dffb0], ['\u9713\u8679\u6e2f\u5340', '#9aa8ff', '#0a0e2a', 0x9aa8ff],
    ['AMMU-SWARM', '#ffffff', '#b0121f', 0xff3040], ['24/7 MART', '#ffe14a', '#0b3d1f', 0x5dff9a],
    ['GAS-N-GO', '#ffb347', '#14204a', 0xffb347], ['THREADS & CO', '#ff8ad8', '#1c0a24', 0xff8ad8],
    ['FLAMINGO', '#ff5fa0', '#0a2026', 0xff5fa0], ['SUNSET DECO', '#7df9ff', '#2a0c26', 0x7df9ff],
    ['OCEAN NEON', '#b48aff', '#06122a', 0xb48aff], ['MARINA CLUB', '#ffffff', '#0d3d6b', 0x6fd0ff]
  ];
  const RAND_SIGNS = 16, SIGN_ROWS = SIGNS.length / 2, ATLAS_H = SIGN_ROWS * 128 + 32;
  const SIGN_FONT = ', "Microsoft JhengHei", "PingFang TC", "Noto Sans TC", "Microsoft YaHei", "Arial Black", Impact, Arial, sans-serif';
  function makeSignAtlas() {
    const res = makeCanvas(1024, ATLAS_H);
    if (!res) return null;
    const { canvas, ctx: g } = res;
    g.fillStyle = '#ffffff';
    g.fillRect(0, SIGN_ROWS * 128, 1024, 32);
    SIGNS.forEach((s, n) => {
      const cx = (n % 2) * 512, cy = Math.floor(n / 2) * 128;
      g.fillStyle = s[2];
      g.fillRect(cx, cy, 512, 128);
      const sheen = g.createLinearGradient(cx, cy, cx, cy + 128);
      sheen.addColorStop(0, 'rgba(255,255,255,0.12)');
      sheen.addColorStop(0.45, 'rgba(255,255,255,0.02)');
      sheen.addColorStop(0.55, 'rgba(0,0,0,0.05)');
      sheen.addColorStop(1, 'rgba(255,255,255,0.08)');
      g.fillStyle = sheen;
      g.fillRect(cx + 4, cy + 4, 504, 120);
      g.fillStyle = 'rgba(255,255,255,0.03)';
      for (let sy = cy + 6; sy < cy + 122; sy += 4) g.fillRect(cx + 6, sy, 500, 1);
      g.strokeStyle = 'rgba(180,192,208,0.45)';
      g.lineWidth = 3;
      g.strokeRect(cx + 2, cy + 2, 508, 124);
      Object.assign(g, { strokeStyle: s[1], lineWidth: 5, shadowColor: s[1], shadowBlur: 10 });
      g.strokeRect(cx + 8, cy + 8, 496, 112);
      Object.assign(g, { fillStyle: s[1], textAlign: 'center', textBaseline: 'middle', shadowBlur: 16 });
      for (let size = 74; size > 18; size -= 4) {
        g.font = `bold ${size}px${SIGN_FONT}`;
        if (g.measureText(s[0]).width <= 440) break;
      }
      g.fillText(s[0], cx + 256, cy + 68);
      g.shadowBlur = 0;
    });
    const t = mkTex(canvas, false);
    if (t && typeof THREE !== 'undefined' && THREE.sRGBEncoding !== undefined) t.encoding = THREE.sRGBEncoding;
    return t;
  }
  function cellUV(n) {
    const cc = n % 2, r = Math.floor(n / 2), u0 = cc * 0.5 + 0.004, u1 = cc * 0.5 + 0.496;
    const v1 = 1 - (r * 128 + 4) / ATLAS_H, v0 = 1 - ((r + 1) * 128 - 4) / ATLAS_H;
    return [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
  }
  function signQuad(b, cx, cy, cz, w, h, nx, nz, uv, col) {
    const hw = w / 2, hh = h / 2;
    const dx = nz ? nz * hw : 0, dz = nx ? -nx * hw : 0;
    b.quad([cx - dx, cy - hh, cz - dz], [cx + dx, cy - hh, cz + dz],
      [cx + dx, cy + hh, cz + dz], [cx - dx, cy + hh, cz - dz], [nx, 0, nz], uv, col);
  }

  // ---------- scene state & color palettes ----------
  const TL_COL = [0x30ff70, 0xffc428, 0xff2a1a];
  const TL_RGB = TL_COL.map(hex);
  const TIME_PAL = {
    dayTop: 0x2c74cf, dayHor: 0xc4def0, nightTop: 0x03040c, nightHor: 0x0b1226,
    duskTop: 0x4a3a8c, duskHor: 0xff7838, pink: 0xff5aa0, grey: 0x6f7782
  };
  let C = null;

  function glowPoints(scene, pos, col, size, order) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3));
    const m = new THREE.ShaderMaterial({
      uniforms: { map: { value: S.glowTex || null }, size: { value: size }, scale: { value: 400 }, opacity: { value: 0 } },
      vertexShader: 'attribute vec3 color; varying vec3 vC; uniform float size; uniform float scale;' +
        'void main(){ vC = color; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * mv;' +
        'gl_PointSize = clamp(size * scale / max(-mv.z, 0.1), 1.0, 72.0); }',
      fragmentShader: 'uniform sampler2D map; uniform float opacity; varying vec3 vC;' +
        'void main(){ float a = texture2D(map, gl_PointCoord).a; gl_FragColor = vec4(vC, a * opacity); }',
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false
    });
    const p = new THREE.Points(g, m);
    p.frustumCulled = false;
    p.renderOrder = order || 3;
    scene.add(p);
    S.glowMats.push(m);
    return p;
  }

  // ---------- scene build ----------
  function build(scene, camera) {
    const addLayer = (mesh, order) => {
      mesh.renderOrder = order;
      mesh.frustumCulled = false;
      scene.add(mesh);
      return mesh;
    };
    S.pendingMaps = [];
    const tex = makeWindowTextures();
    S.glowMats = [];
    S.optional = [];
    S.envMats = [];
    S.scene = scene;
    C = {};
    for (const [key, color] of Object.entries(TIME_PAL)) C[key] = new THREE.Color(color);
    for (const key of ['top', 'hor', 'away', 'sunCol', 'cloud', 'water', 'tmp', 'tmp2']) C[key] = new THREE.Color();

    if (camera && camera.far < 1400) {
      camera.far = 1400;
      camera.updateProjectionMatrix();
    }
    S.far = camera ? camera.far : 1200;
    S.camera = camera;
    S.glowTex = makeRadialTex(64, [
      [0, 'rgba(255,255,255,1)'], [0.25, 'rgba(255,255,255,0.55)'],
      [0.6, 'rgba(255,255,255,0.12)'], [1, 'rgba(255,255,255,0)']
    ]);
    S.v2 = new THREE.Vector2();
    S.shadowForward = new THREE.Vector3();

    scene.fog = new THREE.FogExp2(0xb4dcf4, 0.00075);
    scene.background = new THREE.Color(0xb4dcf4);

    S.hemi = new THREE.HemisphereLight(0xbcd8ff, 0x5a5a48, 0.9);
    scene.add(S.hemi);
    S.sun = new THREE.DirectionalLight(0xfff4e0, 0.9);
    S.sun.position.set(100, 100, 30);
    S.sun.castShadow = true;
    S.sun.shadow.mapSize.set(2048, 2048);
    const sc0 = S.sun.shadow.camera;
    Object.assign(sc0, { left: -48, right: 48, top: 48, bottom: -48, near: 0.5, far: 240 });
    S.sun.shadow.bias = -0.0001;
    S.sun.shadow.normalBias = 0.025;
    sc0.updateProjectionMatrix();
    scene.add(S.sun);
    scene.add(S.sun.target);

    // sky dome, moon, stars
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
        ' vec3 col = mix(mix(away, hor, az), top, pow(h,0.5));' +
        ' col += sunCol*(pow(s,6.0)*0.28 + pow(s,40.0)*0.35 + smoothstep(0.9990,0.9996,s)*2.0)*glow;' +
        ' if (d.y > 0.0) {' +
        '  vec2 uv = d.xz/(d.y+0.2)*0.8 + vec2(time*0.006, time*0.002);' +
        '  float n = fbm(uv), dens = smoothstep(0.5 - cover*0.28, 0.9 - cover*0.2, n) * smoothstep(0.0,0.16,d.y);' +
        '  float lit = clamp(0.5 + (n - fbm(uv + normalize(sd.xz+1e-4)*0.12))*3.5, 0.0, 1.0);' +
        '  col = mix(col, mix(cloudCol*0.6, cloudCol*1.08 + sunCol*0.3*pow(s,2.0), lit), dens*0.93);' +
        ' }' +
        ' gl_FragColor = vec4(col,1.0);\n#include <tonemapping_fragment>\n#include <encodings_fragment>\n}',
      side: THREE.BackSide, depthWrite: false, fog: false
    });
    const R = S.skyR = Math.min(S.far * 0.9, 1000);
    S.sky = new THREE.Mesh(new THREE.SphereGeometry(R, 24, 16), S.skyMat);
    addLayer(S.sky, -1000);
    S.moon = new THREE.Mesh(new THREE.SphereGeometry(R * 0.03, 12, 8), new THREE.MeshBasicMaterial({ color: 0xe8eeff, fog: false, depthWrite: false }));
    addLayer(S.moon, -999);
    const sp = new Float32Array(700 * 3);
    for (let i = 0; i < 700; i++) {
      const th = drnd() * 6.2832, ph = Math.acos(drnd() * 0.95 + 0.05), rs = R * 0.95;
      sp[i * 3] = rs * Math.sin(ph) * Math.cos(th);
      sp[i * 3 + 1] = rs * Math.cos(ph);
      sp[i * 3 + 2] = rs * Math.sin(ph) * Math.sin(th);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    S.starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 1.8, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false });
    S.stars = new THREE.Points(sg, S.starMat);
    addLayer(S.stars, -998);

    // ---------- terrain ----------
    const grass = new Builder(4), sand = new Builder(4), concrete = new Builder(2.5);
    const asphalt = new Builder(3), sidewalk = new Builder(2.5), wood = new Builder(1.5);
    const park = new Builder(4), dirt = new Builder(4);
    const GC = {
      grass: [0.92, 0.96, 0.86], lawn: [0.98, 1, 0.88], marsh: [0.65, 0.72, 0.54],
      mud: [0.42, 0.34, 0.24], conc: [0.85, 0.84, 0.80], sand: [1, 0.98, 0.92], wet: [0.58, 0.53, 0.45]
    };
    const terrain = (col) => (col === GC.conc ? concrete : (col === GC.sand || col === GC.wet || col === GC.mud ? sand : grass));
    const nearWater = (x, z) => rawWater(x + 4, z) || rawWater(x - 4, z) || rawWater(x, z + 4) || rawWater(x, z - 4);
    const gcol = (x, z) => {
      if (x < -340) return nearWater(x, z) ? GC.mud : GC.marsh;
      if (z < -360) return GC.conc;
      if (x >= BEACH_X) return x > SHORE_X - 7 ? GC.wet : GC.sand;
      if (x > 310) return GC.sand;
      return z > 360 ? GC.lawn : GC.grass;
    };
    const GS = 2.5, GW = 450, NCx = Math.round(2 * GW / GS);
    let prevRow = new Uint8Array(NCx), curRow = new Uint8Array(NCx);
    // Mark water spans by cell center, avoiding a scan of every water body at every terrain sample.
    const span = (left, right) => {
      const start = Math.max(0, Math.ceil((left + GW) / GS - 0.5));
      const end = Math.floor((right + GW) / GS - 0.5) + 1;
      if (end > start) curRow.fill(1, start, end);
    };
    for (let gr = 0; gr < NCx; gr++) {
      const z0g = -GW + gr * GS, z1g = z0g + GS, zm = z0g + GS / 2;
      curRow.fill(0);
      for (const r of waterRects) if (zm >= r.z0 && zm <= r.z1) span(r.x0, r.x1);
      for (const c of waterCircles) {
        const dz = zm - c.z, radius2 = c.r * c.r - dz * dz;
        if (radius2 <= 0) continue;
        const dx = Math.sqrt(radius2);
        span(c.x - dx, c.x + dx);
      }
      let runX = null, runC = null;
      for (let gi2 = 0; gi2 < NCx; gi2++) {
        const x0g = -GW + gi2 * GS, xm = x0g + GS / 2, wtr = curRow[gi2], cg = wtr ? null : gcol(xm, zm);
        if (runX !== null && (wtr || cg !== runC)) {
          terrain(runC).flat(runX, z0g, x0g, z1g, 0, runC);
          runX = null;
        }
        if (!wtr && runX === null) {
          runX = x0g;
          runC = cg;
        }
        const bc = xm < -340 ? GC.mud : GC.conc;
        if (gr > 0 && curRow[gi2] !== prevRow[gi2]) {
          if (curRow[gi2]) terrain(bc).quad([x0g + GS, 0, z0g], [x0g, 0, z0g], [x0g, -1.2, z0g], [x0g + GS, -1.2, z0g], [0, 0, 1], null, bc);
          else terrain(bc).quad([x0g, 0, z0g], [x0g + GS, 0, z0g], [x0g + GS, -1.2, z0g], [x0g, -1.2, z0g], [0, 0, -1], null, bc);
        }
        if (gi2 > 0 && curRow[gi2] !== curRow[gi2 - 1]) {
          if (curRow[gi2]) terrain(bc).quad([x0g, 0, z1g], [x0g, 0, z0g], [x0g, -1.2, z0g], [x0g, -1.2, z1g], [1, 0, 0], null, bc);
          else terrain(bc).quad([x0g, 0, z0g], [x0g, 0, z1g], [x0g, -1.2, z1g], [x0g, -1.2, z0g], [-1, 0, 0], null, bc);
        }
      }
      if (runX !== null) terrain(runC).flat(runX, z0g, GW, z1g, 0, runC);
      [prevRow, curRow] = [curRow, prevRow];
    }
    grass.flat(-3000, -3000, -GW, 3000, -0.08, GC.marsh);
    grass.flat(-GW, GW, SHORE_X, 3000, -0.08, GC.grass);
    grass.flat(-GW, -3000, -345, -GW, -0.08, GC.grass);

    const groundTex = makeGroundTexture();

    // ---------- water & shore foam ----------
    const fogU = (THREE.UniformsLib && THREE.UniformsLib.fog) ? THREE.UniformsLib.fog : {};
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
        'void main(){ vec2 p = vW.xz; float fade = 1.0/(1.0 + length(cameraPosition.xz - p)*0.012);' +
        ' vec2 g = wv(p, vec2(0.8,0.6), 0.21, 1.3, 0.38) + wv(p, vec2(-0.5,0.866), 0.37, 1.9, 0.2) + wv(p, vec2(0.95,-0.31), 0.73, 2.6, 0.09)' +
        '  + wv(p, vec2(-0.2,-0.98), 1.31, 3.4, 0.045) + wv(p, vec2(0.6,-0.8), 2.3, 4.6, 0.02);' +
        ' g *= fade * (1.0 + rain*0.9);' +
        ' vec3 n = normalize(vec3(-g.x, 1.0, -g.y)), v = normalize(cameraPosition - vW), r = reflect(-v, n), sd = normalize(sunDir);' +
        ' float fr = 0.04 + 0.96*pow(1.0 - max(dot(n,v),0.0), 5.0), rs = max(dot(r, sd), 0.0);' +
        ' vec3 col = mix(deep * (0.5 + 0.5*max(dot(n, sd),0.0)), mix(skyHor, skyTop, clamp(r.y*1.6,0.0,1.0)), fr*0.9)' +
        '  + sunCol*(pow(rs, 260.0)*7.0 + pow(rs, 24.0)*0.35)*(1.0 - rain*0.85);' +
        ' col += neon * night * fr * (0.6 + 0.4*sin(p.x*0.11 + time*0.6)*sin(p.y*0.13 - time*0.5));' +
        ' gl_FragColor = vec4(col, 1.0);\n#include <tonemapping_fragment>\n#include <encodings_fragment>\n#include <fog_fragment>\n}',
      fog: true
    });
    const wpl = new THREE.PlaneGeometry(7000, 7000);
    wpl.rotateX(-Math.PI / 2);
    const water = new THREE.Mesh(wpl, S.waterMat);
    water.position.y = WATER_Y;
    addLayer(water, -10);

    const fp = [], fe = [], FY = WATER_Y + 0.03;
    const foamQ = (ax, az, bx, bz, cx, cz, dx, dz) => {
      fp.push(ax, FY, az, bx, FY, bz, cx, FY, cz, ax, FY, az, cx, FY, cz, dx, FY, dz);
      fe.push(0, 0, 1, 0, 1, 1);
    };
    for (const Rw of waterRects) {
      const xa = Math.max(Rw.x0, -GW), xb = Math.min(Rw.x1, GW), za = Math.max(Rw.z0, -GW), zb = Math.min(Rw.z1, GW), Wd = Rw.w || 4;
      for (let st2 = za; st2 < zb - 0.01; st2 += GS) {
        const zq = Math.min(st2 + GS, zb), zmq = (st2 + zq) / 2;
        if (Rw.x0 > -GW && !rawWater(xa - 1, zmq)) foamQ(xa, st2, xa, zq, xa + Wd, zq, xa + Wd, st2);
        if (Rw.x1 < GW && !rawWater(xb + 1, zmq)) foamQ(xb, zq, xb, st2, xb - Wd, st2, xb - Wd, zq);
      }
      for (let st2 = xa; st2 < xb - 0.01; st2 += GS) {
        const xq = Math.min(st2 + GS, xb), xmq = (st2 + xq) / 2;
        if (Rw.z0 > -GW && !rawWater(xmq, za - 1)) foamQ(xq, za, st2, za, st2, za + Wd, xq, za + Wd);
        if (Rw.z1 < GW && !rawWater(xmq, zb + 1)) foamQ(st2, zb, xq, zb, xq, zb - Wd, st2, zb - Wd);
      }
    }
    for (const Cw of waterCircles) {
      const ri = Math.max(1, Cw.r - 3);
      for (let st2 = 0; st2 < 28; st2++) {
        const a0 = st2 / 28 * 6.28319, a1 = (st2 + 1) / 28 * 6.28319, am = (a0 + a1) / 2;
        if (rawWater(Cw.x + Math.cos(am) * (Cw.r + 1.5), Cw.z + Math.sin(am) * (Cw.r + 1.5))) continue;
        foamQ(Cw.x + Math.cos(a0) * Cw.r, Cw.z + Math.sin(a0) * Cw.r, Cw.x + Math.cos(a1) * Cw.r, Cw.z + Math.sin(a1) * Cw.r,
          Cw.x + Math.cos(a1) * ri, Cw.z + Math.sin(a1) * ri, Cw.x + Math.cos(a0) * ri, Cw.z + Math.sin(a0) * ri);
      }
    }
    const fgm = new THREE.BufferGeometry();
    fgm.setAttribute('position', new THREE.BufferAttribute(new Float32Array(fp), 3));
    fgm.setAttribute('edge', new THREE.BufferAttribute(new Float32Array(fe), 1));
    S.foamMat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([fogU, { time: { value: 0 }, lum: { value: 1 }, shallow: { value: new THREE.Color(0x40d0c8) } }]),
      vertexShader: 'attribute float edge; varying float vE; varying vec2 vP;\n#include <fog_pars_vertex>\nvoid main(){ vE = edge; vec4 wp = modelMatrix*vec4(position,1.0); vP = wp.xz;' +
        ' vec4 mvPosition = viewMatrix * wp; gl_Position = projectionMatrix * mvPosition;\n#include <fog_vertex>\n}',
      fragmentShader: 'uniform float time; uniform float lum; uniform vec3 shallow; varying float vE; varying vec2 vP;\n#include <fog_pars_fragment>\n' +
        'void main(){ float n = sin(vP.x*0.35 + vP.y*0.27 + time*0.7)*0.5 + 0.5, n2 = sin(vP.x*1.7 - vP.y*1.3 + time*1.1)*0.5+0.5;' +
        ' float band = smoothstep(0.72, 1.0, sin(vE*9.0 - time*1.6 + n*2.5)*0.5 + 0.5) * (1.0 - vE) * (0.6 + 0.4*n2);' +
        ' float foam = clamp(band*0.85 + (1.0 - smoothstep(0.0, 0.2, vE + (n - 0.5)*0.12)), 0.0, 1.0);' +
        ' gl_FragColor = vec4(mix(shallow, vec3(1.0), foam) * lum, clamp((1.0 - vE)*0.42 + foam*0.55, 0.0, 0.92));\n#include <tonemapping_fragment>\n#include <encodings_fragment>\n#include <fog_fragment>\n}',
      transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide
    });
    S.foam = new THREE.Mesh(fgm, S.foamMat);
    addLayer(S.foam, 1);

    // ---------- roads, sidewalks, markings, wear ----------
    const mark = new Builder();
    const cRoad = [1, 1, 1], cSw = [0.95, 0.95, 0.93], cBoard = [0.95, 0.92, 0.88];
    const cY = hex(0xe6c229), cW = hex(0xe8e8e8), cPath = hex(0xc9b98a), cGrout = hex(0x7e7e7b);
    const wBox = (x0, z0, x1, z1) => (
      waterRects.some((R2) => x0 < R2.x1 && x1 > R2.x0 && z0 < R2.z1 && z1 > R2.z0) ||
      waterCircles.some((R2) => x0 < R2.x + R2.r && x1 > R2.x - R2.r && z0 < R2.z + R2.r && z1 > R2.z - R2.r)
    );
    function flatW(b, x0, z0, x1, z1, y, col) {
      if (!wBox(x0, z0, x1, z1)) return b.flat(x0, z0, x1, z1, y, col);
      for (let zz0 = z0; zz0 < z1 - 1e-6; zz0 += 2) {
        const zz1 = Math.min(zz0 + 2, z1), zmm = (zz0 + zz1) / 2;
        let run = null;
        for (let xx0 = x0; xx0 < x1 - 1e-6; xx0 += 2) {
          const xx1 = Math.min(xx0 + 2, x1);
          if (!isWater((xx0 + xx1) / 2, zmm)) { if (run === null) run = xx0; }
          else if (run !== null) {
            b.flat(run, zz0, xx0, zz1, y, col);
            run = null;
          }
        }
        if (run !== null) b.flat(run, zz0, x1, zz1, y, col);
      }
    }
    for (const vx of XL) flatW(asphalt, vx - RH, NS_Z0, vx + RH, NS_Z1, 0.05, cRoad);
    for (const vz of ZL) flatW(asphalt, EW_X0, vz - RH, EW_X1, vz + RH, 0.05, cRoad);
    for (const LR of localRoads) {
      const hw2 = LR.hw, isDirt = LR.kind === 'dirt';
      for (let k = 0; k < LR.pl.length - 1; k++) {
        const pa = LR.pl[k], pb = LR.pl[k + 1];
        flatW(isDirt ? dirt : asphalt, Math.min(pa.x, pb.x) - hw2, Math.min(pa.z, pb.z) - hw2,
          Math.max(pa.x, pb.x) + hw2, Math.max(pa.z, pb.z) + hw2, 0.045, isDirt ? GC.mud : cRoad);
        if (!isDirt) {
          const sl2 = Math.abs(pb.x - pa.x) + Math.abs(pb.z - pa.z), dxs = (pb.x - pa.x) / sl2, dzs = (pb.z - pa.z) / sl2;
          for (let dd = 14; dd < sl2 - 14; dd += 9) {
            const mx2 = pa.x + dxs * dd, mz2 = pa.z + dzs * dd;
            if (isWater(mx2, mz2) && !deckAt(mx2, mz2)) continue;
            mark.flat(mx2 - (dzs ? 0.12 : 2), mz2 - (dzs ? 2 : 0.12), mx2 + (dzs ? 0.12 : 2), mz2 + (dzs ? 2 : 0.12), 0.1, LR.kind === 'port' ? cY : cW);
          }
        }
      }
    }
    for (const B of blocks) {
      flatW(B.park ? park : sidewalk, B.cx - HALF, B.cz - HALF, B.cx + HALF, B.cz + HALF, 0.06, B.park ? GC.lawn : cSw);
      if (B.park) {
        mark.flat(B.cx - 2.5, B.cz - HALF, B.cx + 2.5, B.cz + HALF, 0.09, cPath);
        mark.flat(B.cx - HALF, B.cz - 2.5, B.cx + HALF, B.cz + 2.5, 0.09, cPath);
      }
    }
    for (const B of blocks) {
      if (!B.park && !wBox(B.cx - HALF, B.cz - HALF, B.cx + HALF, B.cz + HALF)) {
        for (let tt = -HALF + 1; tt < HALF; tt += 3) {
          mark.flat(B.cx + tt - 0.03, B.cz - HALF, B.cx + tt + 0.03, B.cz - HALF + 6, 0.075, cGrout);
          mark.flat(B.cx + tt - 0.03, B.cz + HALF - 6, B.cx + tt + 0.03, B.cz + HALF, 0.075, cGrout);
          mark.flat(B.cx - HALF, B.cz + tt - 0.03, B.cx - HALF + 6, B.cz + tt + 0.03, 0.075, cGrout);
          mark.flat(B.cx + HALF - 6, B.cz + tt - 0.03, B.cx + HALF, B.cz + tt + 0.03, 0.075, cGrout);
        }
      }
    }
    for (const [z0, z1] of VSEG) sidewalk.flat(260, z0, 290, z1, 0.06, cSw);
    sidewalk.flat(310, -360, 318, 445, 0.06, [1, 0.84, 0.76]);
    for (let tt = -360; tt < 445; tt += 2.4) mark.flat(310, tt, 318, tt + 0.08, 0.075, hex(0xc99a8a));
    wood.flat(318, -360, 326, 445, 0.09, cBoard);
    for (let tt = -360; tt < 445; tt += 0.9) mark.flat(318, tt, 326, tt + 0.06, 0.1, hex(0x6a4a30));
    sidewalk.flat(260, 360, 310, 368, 0.06, cSw);
    sidewalk.flat(300, -368, SHORE_X, -360, 0.06, GC.conc);
    flatW(sidewalk, -345, -425, 300, -411, 0.06, GC.conc);
    flatW(sidewalk, 255, -425, 300, -360, 0.055, GC.conc);
    for (const ST of stations) sidewalk.flat(ST.Q.x0, ST.Q.z0, ST.Q.x1, ST.Q.z1, 0.068, [0.92, 0.92, 0.88]);

    const nearAny = (arr, v, d) => arr.some((q) => Math.abs(v - q) < d);
    for (const vx of XL) {
      for (let a = NS_Z0 + 2; a < NS_Z1 - 6; a += 10) if (!nearAny(ZL, a, 13) && !nearAny(ZL, a + 4, 13)) mark.flat(vx - 0.15, a, vx + 0.15, a + 4, 0.1, cY);
      for (let b = -1; b <= 1; b += 2) mark.flat(vx + b * (RH - 0.6) - 0.08, NS_Z0, vx + b * (RH - 0.6) + 0.08, NS_Z1, 0.095, cW);
    }
    for (const vz of ZL) {
      for (let a = EW_X0 + 2; a < EW_X1 - 6; a += 10) if (!nearAny(XL, a, 13) && !nearAny(XL, a + 4, 13)) mark.flat(a, vz - 0.15, a + 4, vz + 0.15, 0.1, cY);
      for (let b = -1; b <= 1; b += 2) mark.flat(EW_X0, vz + b * (RH - 0.6) - 0.08, EW_X1, vz + b * (RH - 0.6) + 0.08, 0.095, cW);
    }
    for (let i = 0; i < XL.length; i++) {
      for (let k = 0; k < ZL.length; k++) {
        const ix = XL[i], iz = ZL[k];
        for (let c = -RH + 1.2; c <= RH - 1; c += 1.8) {
          if (k > 0) mark.flat(ix + c - 0.45, iz - RH - 4.5, ix + c + 0.45, iz - RH - 1.5, 0.11, cW);
          if (k < ZL.length - 1) mark.flat(ix + c - 0.45, iz + RH + 1.5, ix + c + 0.45, iz + RH + 4.5, 0.11, cW);
          if (i < XL.length - 1) mark.flat(ix + RH + 1.5, iz + c - 0.45, ix + RH + 4.5, iz + c + 0.45, 0.11, cW);
          if (i > 0) mark.flat(ix - RH - 4.5, iz + c - 0.45, ix - RH - 1.5, iz + c + 0.45, 0.11, cW);
        }
        if (k > 0) mark.flat(ix + 0.5, iz - RH - 6.2, ix + RH - 0.6, iz - RH - 5.6, 0.11, cW);
        if (k < ZL.length - 1) mark.flat(ix - RH + 0.6, iz + RH + 5.6, ix - 0.5, iz + RH + 6.2, 0.11, cW);
      }
    }
    const pavementTex = makePavementTexture();
    const markMesh = new THREE.Mesh(mark.build(true), standard({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    markMesh.receiveShadow = true;
    scene.add(markMesh);

    const wearTex = makeWearTexture();
    if (wearTex) {
      const wb = new Builder(), wy = 0.072, nsL = NS_Z1 - NS_Z0, ewL = EW_X1 - EW_X0;
      for (const vx of XL) wb.quad([vx - RH, wy, NS_Z1], [vx + RH, wy, NS_Z1], [vx + RH, wy, NS_Z0], [vx - RH, wy, NS_Z0], [0, 1, 0], [[0, nsL / 40], [1, nsL / 40], [1, 0], [0, 0]], [1, 1, 1]);
      for (const vz of ZL) wb.quad([EW_X0, wy, vz + RH], [EW_X1, wy, vz + RH], [EW_X1, wy, vz - RH], [EW_X0, wy, vz - RH], [0, 1, 0], [[0, 0], [0, ewL / 40], [1, ewL / 40], [1, 0]], [1, 1, 1]);
      const wearMesh = new THREE.Mesh(wb.build(), standard({ map: wearTex, vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
      wearMesh.receiveShadow = true;
      wearMesh.renderOrder = 1;
      scene.add(wearMesh);
      S.optional.push(wearMesh);
    }

    // ---------- buildings, zone architecture, static props & ramps (merged into zb) ----------
    const bb = new Builder(), bbBrick = new Builder();
    bb.facade = bbBrick.facade = true;
    const brickTint = [0.98, 0.96, 0.94], sb = new Builder(), shb = new Builder();
    const nb = new Builder(), zb = new Builder(), det = new Builder(), poolB = new Builder();
    sb.du = 0.5;
    sb.dv = 0.02;
    const GLASS = [[1, 0.78, 0.45], [1, 0.62, 0.8], [0.6, 0.9, 1], [0.8, 1, 0.65], [1, 0.9, 0.7]];
    const PASTEL = [0xe9b8a6, 0xf2d6b0, 0xa8d0d4, 0xe6a1b0, 0xcfe0c0, 0xd9c2e6];
    const AWN = [0xd9304f, 0x1f8a70, 0xe8a33d, 0x2a6fba, 0xf0e8d8, 0xe0559a];
    const SHOP = [0x3a3530, 0x4a4038, 0x2c3846, 0x5a2f35, 0x30403a];
    const NEON = [0xff3fa4, 0x00e5ff, 0xffe14a, 0x5dff9a, 0xff7a3c];
    const cStripeN = NEON.map(hex), cWhite = hex(0xf4f1ea);
    const glowP = [], glowC = [], airP = [], airC = [];
    const glowAt = (x, y, z, hexc, f) => {
      const cc = hex(hexc);
      glowP.push(x, y, z);
      glowC.push(cc[0] * f, cc[1] * f, cc[2] * f);
    };

    // Unified roof helper (alongZ = false -> ridge along X; alongZ = true -> ridge along Z)
    function gableRoof(x0, x1, z0, z1, h, rise, col, alongZ) {
      const ry = h + rise, yl = h - (alongZ ? 0.2 : 0.25), wc = mulc(col, 0.9);
      if (!alongZ) {
        const rz = (z0 + z1) / 2, ox0 = x0 - 0.5, ox1 = x1 + 0.5, oz0 = z0 - 0.6, oz1 = z1 + 0.6;
        bb.quad([ox0, yl, oz1], [ox1, yl, oz1], [ox1, ry, rz], [ox0, ry, rz], [0, 0.8, 0.6], null, col);
        bb.quad([ox1, yl, oz0], [ox0, yl, oz0], [ox0, ry, rz], [ox1, ry, rz], [0, 0.8, -0.6], null, col);
        bb.quad([ox0, ry, rz], [ox1, ry, rz], [ox1, yl, oz1], [ox0, yl, oz1], [0, -1, 0], null, mulc(col, 0.5));
        bb.quad([ox1, ry, rz], [ox0, ry, rz], [ox0, yl, oz0], [ox1, yl, oz0], [0, -1, 0], null, mulc(col, 0.5));
        bb.tri([x1, h, z1], [x1, h, z0], [x1, ry - 0.1, rz], [1, 0, 0], wc);
        bb.tri([x0, h, z0], [x0, h, z1], [x0, ry - 0.1, rz], [-1, 0, 0], wc);
      } else {
        const rx = (x0 + x1) / 2, ox0 = x0 - 0.5, ox1 = x1 + 0.5, oz0 = z0 - 0.5, oz1 = z1 + 0.5;
        bb.quad([ox1, yl, oz1], [ox1, yl, oz0], [rx, ry, oz0], [rx, ry, oz1], [0.8, 0.6, 0], null, col);
        bb.quad([ox0, yl, oz0], [ox0, yl, oz1], [rx, ry, oz1], [rx, ry, oz0], [-0.8, 0.6, 0], null, col);
        bb.tri([x0, h, z1], [x1, h, z1], [rx, ry - 0.1, z1], [0, 0, 1], wc);
        bb.tri([x1, h, z0], [x0, h, z0], [rx, ry - 0.1, z0], [0, 0, -1], wc);
      }
    }
    function awning(builder, fx, fz, nx, nz, u0, u1, ao, col, dbl) {
      // Offsets increase along the street. Reverse the vertex order on opposite faces.
      const p = (u, y, depth) => [fx + (nx ? nx * depth : u), y, fz + (nz ? nz * depth : u)];
      const left = nx > 0 || nz < 0 ? u1 : u0;
      const right = nx > 0 || nz < 0 ? u0 : u1;
      const a = p(left, 2.85, ao), b = p(right, 2.85, ao);
      const c = p(right, 3.45, 0), d = p(left, 3.45, 0);
      builder.quad(a, b, c, d, [nx * 0.87, 0.5, nz * 0.87], null, col);
      if (dbl) builder.quad(d, c, b, a, [-nx * 0.87, -0.5, -nz * 0.87], null, mulc(col, 0.55));
    }

    const FACES = [[0, 1], [0, -1], [1, 0], [-1, 0]];
    let signCount = 0;
    for (const Lt of lots) {
      let col = hex(Lt.col);
      const pastel = Lt.h < 30 && drnd() < 0.35;
      if (pastel) col = hex(rPick(PASTEL, drnd));
      const f1 = dr(0.9, 1.1);
      const cc = [col[0] * f1, col[1] * dr(0.92, 1.08), col[2] * dr(0.92, 1.08)];
      const wx = Lt.x1 - Lt.x0, wz = Lt.z1 - Lt.z0, mx = (Lt.x0 + Lt.x1) / 2, mz = (Lt.z0 + Lt.z1) / 2;
      const brick = !pastel && Lt.h < 40;
      (brick ? bbBrick : bb).box(Lt.x0, 0, Lt.z0, Lt.x1, Lt.h, Lt.z1, brick ? brickTint : cc, dr(22, 34));
      bb.box(Lt.x0 - 0.1, 0, Lt.z0 - 0.1, Lt.x1 + 0.1, 3.4, Lt.z1 + 0.1, hex(rPick(SHOP, drnd)));
      const dark = mulc(cc, 0.62), pw = 0.35, ph = 0.9;
      bb.box(Lt.x0 - 0.25, Lt.h - 0.6, Lt.z0 - 0.25, Lt.x1 + 0.25, Lt.h, Lt.z1 + 0.25, dark);
      bb.frame(Lt.x0, Lt.z0, Lt.x1, Lt.z1, Lt.h, Lt.h + ph, pw, dark);

      const faces = [];
      if (Lt.z1 >= Lt.cz + 30) faces.push(0);
      if (Lt.z0 <= Lt.cz - 30) faces.push(1);
      if (Lt.x1 >= Lt.cx + 30) faces.push(2);
      if (Lt.x0 <= Lt.cx - 30) faces.push(3);
      const facePos = (fc, off) => {
        const [nx, nz] = FACES[fc];
        const fx = nx > 0 ? Lt.x1 + off : (nx < 0 ? Lt.x0 - off : mx);
        const fz = nz > 0 ? Lt.z1 + off : (nz < 0 ? Lt.z0 - off : mz);
        return [fx, fz, nx, nz, fc < 2 ? wx : wz];
      };
      for (const fc of faces) {
        const [fx, fz, nx, nz, alen] = facePos(fc, 0.1);
        const nAw = Math.max(1, Math.floor(alen / 7)), seg = alen / nAw;
        for (let aw = 0; aw < nAw; aw++) {
          const ac = hex(rPick(AWN, drnd)), au = -alen / 2 + aw * seg + 0.6, ae = au + seg - 1.2;
          const gc = rPick(GLASS, drnd), gm0 = (au + ae) / 2, gw = (ae - au) * 0.8;
          const [wx0, wz0] = facePos(fc, 0.16);
          const gx = fc < 2 ? mx + gm0 : wx0, gz = fc < 2 ? wz0 : mz + gm0;
          signQuad(shb, gx, 1.5, gz, gw, 1.9, nx, nz, null, gc);
          if (drnd() < 0.5) {
            glowP.push(gx + nx * 0.74, 1.6, gz + nz * 0.74);
            glowC.push(gc[0] * 0.3, gc[1] * 0.3, gc[2] * 0.3);
          }
          awning(bb, fx, fz, nx, nz, au, ae, 1.3, ac, true);
        }
      }
      for (let sn = 0; sn < 2; sn++) {
        if (!faces.length || drnd() >= (sn ? 0.4 : 0.8) || signCount >= 120) continue;
        const fc = rPick(faces, drnd), [spx, spz, sxn, szn, alen] = facePos(fc, 0.22);
        const cell = Math.floor(drnd() * RAND_SIGNS);
        const sw = Math.min(7, alen * 0.7) * (sn ? 0.6 : 1), sy = Math.min(Lt.h - 1.4, sn ? 4.1 : 5.3);
        signQuad(sb, spx, sy, spz, sw, 1.9, sxn, szn, cellUV(cell), [1, 1, 1]);
        glowAt(spx + sxn * 0.7, sy, spz + szn * 0.7, SIGNS[cell][3], 0.8);
        signCount++;
      }
      if (faces.length && Lt.h < 42 && Lt.h > 10 && drnd() < 0.3) {
        const fc = rPick(faces, drnd), [bpx, bpz, bnx, bnz, alen] = facePos(fc, -0.9);
        const bc = Math.floor(drnd() * RAND_SIGNS), bw = Math.min(11, alen * 0.7), by = Lt.h + ph + 3.6;
        signQuad(sb, bpx, by, bpz, bw, 4.2, bnx, bnz, cellUV(bc), [1, 1, 1]);
        signQuad(sb, bpx - bnx * 0.12, by, bpz - bnz * 0.12, bw, 4.2, -bnx, -bnz, cellUV(bc), [0.18, 0.18, 0.2]);
        const pdx = bnz ? bw * 0.35 : 0, pdz = bnx ? bw * 0.35 : 0;
        for (const sgn of [-1, 1]) {
          bb.box(bpx + sgn * pdx - 0.15, Lt.h + ph, bpz + sgn * pdz - 0.15,
            bpx + sgn * pdx + 0.15, by - 1.6, bpz + sgn * pdz + 0.15, hex(0x40444a), false);
        }
        glowAt(bpx + bnx * 1.2, by, bpz + bnz * 1.2, SIGNS[bc][3], 1.0);
      }
      if (drnd() < 0.4) {
        const ni = Math.floor(drnd() * cStripeN.length), sy2 = Lt.h - 1.4;
        sb.box(Lt.x0 - 0.18, sy2, Lt.z0 - 0.18, Lt.x1 + 0.18, sy2 + 0.22, Lt.z1 + 0.18, cStripeN[ni]);
        glowAt(mx, sy2, Lt.z1 + 1.2, NEON[ni], 0.5);
      }
      if (Lt.h > 45) {
        const hx = wx * 0.3, hz = wz * 0.3, th = Lt.h * 0.22;
        bb.box(mx - hx, Lt.h, mz - hz, mx + hx, Lt.h + th, mz + hz, cc, dr(22, 34));
        bb.box(mx - 0.3, Lt.h + th, mz - 0.3, mx + 0.3, Lt.h + th + 8, mz + 0.3, hex(0x888888));
        airP.push(mx, Lt.h + th + 8.4, mz);
        airC.push(1, 0.1, 0.08);
      } else {
        if (Lt.h > 26 && drnd() < 0.55) {
          bb.box(Lt.x0 + 5, Lt.h, Lt.z0 + 5, Lt.x1 - 5, Lt.h + 5 + drnd() * 3, Lt.z1 - 5, mulc(cc, 0.95), dr(22, 34));
        }
        if (Lt.h > 14) {
          const roofBoxes = [
            [Lt.x0 + 2, 0, Lt.z0 + 2, Lt.x0 + 4.2, 1.6, Lt.z0 + 4.8, 0x6c7076],
            [Lt.x0 + 3, 0, Lt.z1 - 6.5, Lt.x0 + 5.8, 2.3, Lt.z1 - 4, 0x8a8c90],
            [Lt.x0 + 2.9, 2.3, Lt.z1 - 6.6, Lt.x0 + 5.9, 2.45, Lt.z1 - 3.9, 0x55585e]
          ];
          for (const [x0, y0, z0, x1, y1, z1, c0] of roofBoxes) bb.box(x0, Lt.h + y0, z0, x1, Lt.h + y1, z1, hex(c0));
          bb.cyl(Lt.x0 + 9, Lt.h, Lt.z1 - 3, 0.4, 1.1, 8, hex(0x9a9ca0));
          bb.cyl(Lt.x0 + 11, Lt.h, Lt.z1 - 3, 0.3, 0.8, 8, hex(0x8a8c90));
          if (drnd() < 0.6) bb.box(Lt.x0 + 5, Lt.h, Lt.z0 + 2, Lt.x0 + 7, Lt.h + 1.3, Lt.z0 + 4, hex(0x7b7f86));
          if (drnd() < 0.5) {
            const tx = Lt.x1 - 3.5, tz = Lt.z1 - 3.5;
            for (const lz of [-1.2, 0.9]) {
              for (const lx of [-1.2, 0.9]) bb.box(tx + lx, Lt.h, tz + lz, tx + lx + 0.3, Lt.h + 1.4, tz + lz + 0.3, hex(0x4a3a2a));
            }
            bb.cyl(tx, Lt.h + 1.4, tz, 1.4, 2.2, 10, hex(0x8a6a4a));
            bb.cyl(tx, Lt.h + 3.6, tz, 1.5, 0.8, 10, hex(0x5a4a3a), 0);
          }
          if (drnd() < 0.5) {
            const ax = Lt.x1 - 3, az = Lt.z0 + 3;
            bb.box(ax - 0.08, Lt.h, az - 0.08, ax + 0.08, Lt.h + 7, az + 0.08, hex(0x9a9a9a));
            bb.box(ax - 0.9, Lt.h + 5.5, az - 0.05, ax + 0.9, Lt.h + 5.65, az + 0.05, hex(0x9a9a9a));
          }
        }
      }
    }

    // Unified Neon Beach art-deco hotels (face > 0 east-facing / face < 0 north resorts)
    for (const H of hotels) {
      const east = H.face > 0, hc = hex(H.col), nc = hex(H.neon), hh = H.h, RR = 3;
      const u0 = east ? H.z0 : H.x0, u1 = east ? H.z1 : H.x1, uc = (u0 + u1) / 2;
      const depth = east ? H.x1 - H.x0 : H.z1 - H.z0;
      const fBox = (b, a0, a1, d0, d1, y0, y1, col, win) => {
        if (east) b.box(H.x1 + d0, y0, a0, H.x1 + d1, y1, a1, col, win);
        else b.box(a0, y0, H.z0 - d1, a1, y1, H.z0 - d0, col, win);
      };
      const fCyl = (b, u, d, y0, rad, h, col) => {
        if (east) b.cyl(H.x1 + d, y0, u, rad, h, 12, col, rad);
        else b.cyl(u, y0, H.z0 - d, rad, h, 12, col, rad);
      };
      const fPt = (u, d) => (east ? [H.x1 + d, u] : [u, H.z0 - d]);
      const nx = east ? 1 : 0, nz = east ? 0 : -1, towerAdd = east ? 1.6 : 2;

      fBox(bb, u0, u1, -depth, -RR, 0, hh, hc, 18);
      fBox(bb, u0 + RR, u1 - RR, -RR, 0, 0, hh, hc, 18);
      const corners = [u0 + RR, u1 - RR];
      for (const cu of corners) fCyl(bb, cu, -RR, 0, RR, hh + towerAdd, mulc(hc, 1.03));
      if (east) fBox(bb, u0 - 0.2, u1 + 0.2, -depth - 0.2, -RR, hh - 0.5, hh + 0.4, cWhite);
      for (let fy = 3.6; fy < hh - 1.5; fy += 3.3) fBox(bb, u0 + RR, u1 - RR, 0, 0.55, fy, fy + 0.14, cWhite);
      fBox(nb, u0 + RR, u1 - RR, 0.02, 0.14, hh - 0.9, hh - 0.7, nc);
      fBox(nb, u0 + RR, u1 - RR, 0.02, 0.14, 3.35, 3.5, nc);

      if (east) {
        for (const cu of corners) fCyl(nb, cu, -RR, hh - 0.9, RR + 0.06, 0.2, nc);
      }
      for (const cu of corners) fCyl(nb, cu, -RR, hh + (east ? 1.45 : 1.8), RR + 0.04, east ? 0.15 : 0.2, nc);
      const finZ = u0 + RR + 2;
      if (east) {
        fBox(bb, finZ - 0.3, finZ + 0.3, 0, 1.6, 4, hh + 3.5, cWhite);
        fBox(nb, finZ - 0.1, finZ + 0.1, 1.6, 1.72, 4, hh + 3.5, nc);
      }
      const sHw = east ? 6.5 : 8, sH = east ? 3 : 3.4;
      fBox(bb, uc - sHw, uc + sHw, -1.1, -0.6, hh, hh + sH, cWhite);
      const [sx, sz] = fPt(uc, -0.45), [gx, gz] = fPt(uc, east ? 1.4 : 1.2);
      signQuad(sb, sx, hh + sH / 2, sz, east ? 12 : 14, east ? 2.6 : 3, nx, nz, cellUV(H.sign), [1, 1, 1]);
      glowAt(gx, hh + sH / 2, gz, SIGNS[H.sign][3], east ? 1.1 : 1.2);
      const gcH = east ? rPick(GLASS, drnd) : GLASS[0];
      const [lx, lz] = fPt(uc, 0.16);
      signQuad(shb, lx, 1.6, lz, east ? Math.min(14, u1 - u0 - 2 * RR - 2) : 16, 2.3, nx, nz, null, gcH);

      if (east) {
        glowAt(H.x1 + 1.2, hh - 0.8, uc - 6, H.neon, 0.7);
        glowAt(H.x1 + 1.2, hh - 0.8, uc + 6, H.neon, 0.7);
        glowAt(H.x1 + 2.2, hh * 0.6, finZ, H.neon, 0.8);
        glowP.push(H.x1 + 1, 1.6, uc);
        glowC.push(gcH[0] * 0.35, gcH[1] * 0.35, gcH[2] * 0.35);
        awning(zb, H.x1 + 0.1, uc, 1, 0, -5, 5, 1.4, hex(rPick(AWN, drnd)), false);
        if (H.shop) {
          signQuad(sb, H.x1 + 0.24, 4.4, uc, 8, 1.8, 1, 0, cellUV(H.shop.sign), [1, 1, 1]);
          glowAt(H.x1 + 1.0, 4.4, uc, SIGNS[H.shop.sign][3], 0.9);
        }
        if (H.apartment) {
          zb.box(H.x1, 3.0, uc - 2, H.x1 + 2.6, 3.2, uc + 2, hex(0x2a6fba));
          for (const sgn of [-1, 1]) {
            zb.box(H.x1 + 2.45, 0, uc + sgn * 1.825 - 0.075, H.x1 + 2.6, 3.0, uc + sgn * 1.825 + 0.075, cWhite);
            glowAt(H.x1 + 2.3, 2.8, uc + sgn * 1.8, 0xffd890, 0.9);
          }
        }
      }
    }

    // quadrant storefronts
    shopLots.forEach((SL, zi) => {
      const D = SL.def, sxs = SL.sx, fxs = sxs > 0 ? SL.x1 : SL.x0;
      const scol = hex(D.type === 'gun' ? 0x4a4f55 : (D.type === 'clothes' ? 0xe8d0e0 : 0xe6e2d6));
      bbBrick.box(SL.x0, 0, SL.z0, SL.x1, SL.h, SL.z1, brickTint, 22);
      bb.box(SL.x0 - 0.25, SL.h - 0.6, SL.z0 - 0.25, SL.x1 + 0.25, SL.h, SL.z1 + 0.25, mulc(scol, 0.6));
      bb.box(Math.min(fxs, fxs - sxs * 0.3), 0, SL.z0, Math.max(fxs, fxs - sxs * 0.3) + 0.02, 3.6, SL.z1, hex(D.type === 'gun' ? 0x2a2a2e : 0x30343a));
      const gcs = D.type === 'gun' ? [1, 0.55, 0.45] : GLASS[zi % GLASS.length];
      signQuad(shb, fxs + sxs * 0.16, 1.6, SL.zc, 16, 2.4, sxs, 0, null, gcs);
      signQuad(sb, fxs + sxs * 0.24, 4.5, SL.zc, 11, 2.2, sxs, 0, cellUV(D.sign), [1, 1, 1]);
      glowAt(fxs + sxs * 1.2, 4.5, SL.zc, SIGNS[D.sign][3], 1.0);
      glowP.push(fxs + sxs * 1.2, 1.6, SL.zc);
      glowC.push(gcs[0] * 0.4, gcs[1] * 0.4, gcs[2] * 0.4);
      const awnCol = hex(AWN[zi % AWN.length]);
      awning(zb, fxs + sxs * 0.1, SL.zc, sxs, 0, -9, -1.5, 1.4, awnCol, false);
      awning(zb, fxs + sxs * 0.1, SL.zc, sxs, 0, 1.5, 9, 1.4, awnCol, false);
      zb.box(Math.min(fxs, fxs + sxs * 0.08), 0, SL.zc - 0.9, Math.max(fxs, fxs + sxs * 0.08), 2.4, SL.zc + 0.9, hex(0x1a1a1e));
    });

    // gas stations
    for (const ST of stations) {
      const K = ST.K, gsx = ST.sx, kfx = gsx > 0 ? K.x1 : K.x0;
      bb.box(K.x0, 0, K.z0, K.x1, 4.2, K.z1, hex(0xeeeeee));
      bb.box(K.x0 - 0.2, 3.6, K.z0 - 0.2, K.x1 + 0.2, 4.4, K.z1 + 0.2, hex(0x1f4aa0));
      signQuad(shb, kfx + gsx * 0.14, 1.5, ST.kzc, Math.abs(K.z1 - K.z0) - 2, 2.2, gsx, 0, null, [0.85, 1, 0.9]);
      signQuad(sb, kfx + gsx * 0.24, 3.95, ST.kzc, 6, 0.7, gsx, 0, cellUV(ST.def.sign), [1, 1, 1]);
      const cx0c = ST.ccx - 7.5, cx1c = ST.ccx + 7.5, cz0c = ST.ccz - 9.5, cz1c = ST.ccz + 9.5;
      zb.box(cx0c, 5, cz0c, cx1c, 5.7, cz1c, hex(0xf2f2f2));
      nb.box(cx0c - 0.05, 5.2, cz0c - 0.05, cx1c + 0.05, 5.5, cz1c + 0.05, hex(0xff4a3a));
      shb.quad([cx0c + 0.5, 4.97, cz0c + 0.5], [cx1c - 0.5, 4.97, cz0c + 0.5], [cx1c - 0.5, 4.97, cz1c - 0.5], [cx0c + 0.5, 4.97, cz1c - 0.5], [0, -1, 0], null, [1, 0.97, 0.9]);
      for (const px of [-6, 6]) {
        for (const pz of [-8, 8]) zb.box(ST.ccx + px - 0.25, 0, ST.ccz + pz - 0.25, ST.ccx + px + 0.25, 5, ST.ccz + pz + 0.25, hex(0xd8d8d8));
      }
      for (const pmi of [-4.5, 4.5]) {
        const pzc = ST.ccz + pmi;
        zb.box(ST.ccx - 0.9, 0, pzc - 2, ST.ccx + 0.9, 0.2, pzc + 2, hex(0xb0b0aa));
        zb.box(ST.ccx - 0.5, 0.2, pzc - 1.3, ST.ccx + 0.5, 1.6, pzc + 1.3, hex(0xd03a2a));
        nb.box(ST.ccx - 0.52, 1.0, pzc - 0.5, ST.ccx + 0.52, 1.4, pzc + 0.5, hex(0x7df9ff));
        glowAt(ST.ccx, 4.6, pzc, 0xfff4e0, 1.0);
      }
      glowAt(ST.ccx - 5, 4.6, ST.ccz, 0xfff4e0, 0.8);
      glowAt(ST.ccx + 5, 4.6, ST.ccz, 0xfff4e0, 0.8);
      const { x: pyx, z: pyz } = ST.pylon;
      zb.box(pyx - 0.3, 0, pyz - 0.3, pyx + 0.3, 5, pyz + 0.3, hex(0x55585e));
      zb.box(pyx - 0.25, 5, pyz - 1.7, pyx + 0.25, 7.2, pyz + 1.7, hex(0x14204a));
      for (const sgn of [1, -1]) signQuad(sb, pyx + sgn * 0.27, 6.1, pyz, 3.3, 1.0, sgn, 0, cellUV(ST.def.sign), [1, 1, 1]);
      glowAt(pyx, 6.1, pyz, 0xffb347, 0.9);
    }

    // Palm Grove houses
    for (const Hs of houses) {
      const fz = Hs.fz, frt = Hs.front;
      bb.box(Hs.x0, 0, Hs.z0, Hs.x1, Hs.h, Hs.z1, hex(Hs.col), 14);
      gableRoof(Hs.x0, Hs.x1, Hs.z0, Hs.z1, Hs.h, 2.4, hex(Hs.roof), false);
      const dz0 = Math.min(frt, frt + fz * 0.1), dz1 = Math.max(frt, frt + fz * 0.1);
      zb.box(Hs.xc - 0.6, 0, dz0, Hs.xc + 0.6, 2.3, dz1, hex(0x6a3e26));
      zb.box(Hs.xc - 1.4, 2.5, Math.min(frt, frt + fz * 1.4), Hs.xc + 1.4, 2.65, Math.max(frt, frt + fz * 1.4), cWhite);
      zb.flat(Hs.xc - 0.8, Math.min(frt, frt + fz * 5), Hs.xc + 0.8, Math.max(frt, frt + fz * 5), 0.03, hex(0xb8b2a4));
      if (Hs.garage) {
        const gx = Hs.xc + Hs.garage * 3.6;
        zb.box(gx - 1.7, 0, dz0, gx + 1.7, 2.4, dz1, hex(0xdedad0));
        zb.flat(gx - 1.7, Math.min(frt, frt + fz * 6), gx + 1.7, Math.max(frt, frt + fz * 6), 0.035, hex(0x9a968c));
      }
      if (Hs.safe) glowAt(Hs.xc, 2.4, frt + fz * 0.8, 0xffd890, 1.0);
      const Y = Hs.yard;
      if (Y) {
        const fcol = hex(drnd() < 0.5 ? 0xf2efe6 : 0x9a7a5a), yb = fz > 0 ? Y.z0 : Y.z1;
        det.box(Y.x0, 0, Math.min(yb, yb + 0.08), Y.x1, 1.1, Math.max(yb, yb + 0.08), fcol);
        det.box(Y.x0, 0, Y.z0, Y.x0 + 0.08, 1.1, Y.z1, fcol);
        det.box(Y.x1 - 0.08, 0, Y.z0, Y.x1, 1.1, Y.z1, fcol);
        if (!Hs.pool) {
          park.flat(Y.x0, Y.z0, Y.x1, Y.z1, 0.065, GC.lawn);
        } else {
          const pcx = (Y.x0 + Y.x1) / 2, pcz = (Y.z0 + Y.z1) / 2;
          park.flat(Y.x0, Y.z0, Y.x1, pcz - 2, 0.065, GC.lawn);
          park.flat(Y.x0, pcz + 2, Y.x1, Y.z1, 0.065, GC.lawn);
          park.flat(Y.x0, pcz - 2, pcx - 3.5, pcz + 2, 0.065, GC.lawn);
          park.flat(pcx + 3.5, pcz - 2, Y.x1, pcz + 2, 0.065, GC.lawn);
          poolB.flat(pcx - 3.5, pcz - 2, pcx + 3.5, pcz + 2, 0.05, [1, 1, 1]);
          zb.frame(pcx - 4, pcz - 2.5, pcx + 4, pcz + 2.5, 0, 0.1, 0.5, cWhite);
          glowP.push(pcx, 0.4, pcz);
          glowC.push(0.05, 0.25, 0.3);
        }
      }
    }

    // warehouses, containers, cranes
    for (const Wh of warehouses) {
      const wcol = hex(Wh.col), rib = mulc(wcol, 0.78);
      bbBrick.box(Wh.x0, 0, Wh.z0, Wh.x1, Wh.h, Wh.z1, brickTint, 28);
      gableRoof(Wh.x0 + 0.5, Wh.x1 - 0.5, Wh.z0 + 0.6, Wh.z1 - 0.6, Wh.h, 1.6, mulc(wcol, 0.75), false);
      for (let rx2 = Wh.x0 + 1.5; rx2 < Wh.x1 - 1; rx2 += 3) {
        det.box(rx2, 0, Wh.z0 - 0.08, rx2 + 0.25, Wh.h, Wh.z0, rib);
        det.box(rx2, 0, Wh.z1, rx2 + 0.25, Wh.h, Wh.z1 + 0.08, rib);
      }
      for (let dxw = Wh.x0 + 6; dxw < Wh.x1 - 6; dxw += 14) {
        zb.box(dxw, 0, Wh.z0 - 0.12, dxw + 5, 4.5, Wh.z0, hex(0x8a8e94));
        zb.box(dxw, 0, Wh.z1, dxw + 5, 4.5, Wh.z1 + 0.12, hex(0x8a8e94));
        glowAt(dxw + 2.5, 5.2, Wh.z0 - 0.6, 0xffc070, 0.6);
      }
    }
    for (const Sk of stacks) {
      for (let lv = 0; lv < Sk.n; lv++) {
        const ccol = hex(Sk.cols[lv]);
        zb.box(Sk.x0, lv * 2.6, Sk.z0, Sk.x1, lv * 2.6 + 2.55, Sk.z1, ccol);
        zb.box(Sk.x0 - 0.03, lv * 2.6 + 2.2, Sk.z0 - 0.03, Sk.x1 + 0.03, lv * 2.6 + 2.55, Sk.z1 + 0.03, mulc(ccol, 0.7));
      }
    }
    const cCrane = hex(0xe0a020), cCrane2 = hex(0xc0392b);
    for (const cr of cranes) {
      const crx = cr.x;
      for (const lg of [-6, 6]) {
        zb.box(crx + lg - 0.5, 0, -424, crx + lg + 0.5, 26, -423, cCrane);
        zb.box(crx + lg - 0.5, 0, -412, crx + lg + 0.5, 26, -411, cCrane);
        zb.box(crx + lg - 0.45, 24, -424, crx + lg + 0.45, 25.2, -411, cCrane);
        zb.box(crx + lg - 0.4, 7, -424, crx + lg + 0.4, 7.8, -411, cCrane);
      }
      for (const [dx0, y0, z0, dx1, y1, z1, col] of [
        [-6.5, 25.2, -424.2, 6.5, 26.6, -422.8, cCrane], [-6.5, 25.2, -412.2, 6.5, 26.6, -410.8, cCrane],
        [-1.3, 26.6, -455, 1.3, 28.2, -402, cCrane2], [-2, 28.2, -408, 2, 33, -403, cCrane],
        [-1.6, 23, -430, 1.6, 26.6, -426, hex(0x30343a)], [-2.2, 26.6, -404, 2.2, 29, -400, hex(0x6a6e74)]
      ]) zb.box(crx + dx0, y0, z0, crx + dx1, y1, z1, col);
      airP.push(crx, 33.4, -405.5, crx, 28.6, -454.5);
      airC.push(1, 0.1, 0.08, 1, 0.1, 0.08);
    }

    // Solara Causeway & port bridge
    const bx0 = CANAL.x0 - 2, bx1 = CANAL.x1 + 2, cCon = hex(0xc8c4bb), cSteel = hex(0x2f6fa8);
    for (const [y0, z0, y1, z1, col] of [
      [0, -361.2, 1.1, -360.6, cCon], [0, -333.6, 1.1, -333, cCon],
      [-1.4, -361.3, 0.05, -360.9, hex(0x9a968e)], [-1.4, -333.1, 0.05, -332.7, hex(0x9a968e)],
      [0, -411.4, 1.1, -410.8, cCon], [0, -399.2, 1.1, -398.6, cCon]
    ]) zb.box(bx0, y0, z0, bx1, y1, z1, col);
    const ax0b = bx0 + 1, ax1b = bx1 - 1, apk = 10;
    for (const zA of [-361.0, -333.2]) {
      for (let s2 = 0; s2 < 16; s2++) {
        const t0 = s2 / 16, t1 = (s2 + 1) / 16;
        const xa0 = ax0b + (ax1b - ax0b) * t0, xa1 = ax0b + (ax1b - ax0b) * t1;
        const ya0 = 1.1 + apk * 4 * t0 * (1 - t0), ya1 = 1.1 + apk * 4 * t1 * (1 - t1);
        zb.quad([xa0, ya0, zA], [xa1, ya1, zA], [xa1, ya1 + 0.8, zA], [xa0, ya0 + 0.8, zA], [0, 0, 1], null, cSteel);
        zb.quad([xa0, ya0 + 0.8, zA], [xa1, ya1 + 0.8, zA], [xa1, ya1 + 0.8, zA + 0.01], [xa0, ya0 + 0.8, zA + 0.01], [0, 1, 0], null, cSteel);
        if (s2 > 0) zb.box(xa0 - 0.06, 1.1, zA - 0.06, xa0 + 0.06, ya0, zA + 0.06, hex(0xd8d8d8));
      }
      glowAt((ax0b + ax1b) / 2, 1.1 + apk + 1, zA, 0x6fd0ff, 0.8);
      nb.box(ax0b, 1.05, zA - 0.05, ax1b, 1.15, zA + 0.05, hex(0x6fd0ff));
    }

    // Neon Marina & ocean pier
    bb.box(266, 0, -418, 292, 7, -392, hex(0xf6f4ee), 20);
    bb.box(265.5, 6.4, -418.5, 292.5, 7.4, -391.5, hex(0x1f5fa0));
    nb.box(266, 3.3, -391.92, 292, 3.45, -391.8, hex(0x6fd0ff));
    bb.box(270, 7.4, -414, 288, 9.2, -396, hex(0xf6f4ee), 20);
    signQuad(sb, 279, 5.2, -391.7, 11, 2.2, 0, 1, cellUV(23), [1, 1, 1]);
    glowAt(279, 5.2, -390.5, 0x6fd0ff, 1.0);
    signQuad(shb, 279, 1.6, -391.84, 16, 2.4, 0, 1, null, GLASS[2]);
    for (const mpx of MPIERS) {
      wood.box(mpx - 1.5, -0.1, -432, mpx + 1.5, 0.25, -366, cBoard);
      for (let pz3 = -430; pz3 <= -370; pz3 += 8) {
        zb.cyl(mpx - 1.6, -1.5, pz3, 0.14, 2.3, 6, hex(0x4a3a2a));
        zb.cyl(mpx + 1.6, -1.5, pz3, 0.14, 2.3, 6, hex(0x4a3a2a));
      }
      glowAt(mpx, 1.6, -431, 0xfff0c0, 0.7);
    }
    for (let bq2 = 304; bq2 < SHORE_X; bq2 += 6) zb.cyl(bq2, 0, -367.6, 0.22, 0.7, 6, hex(0x30343a));

    const cPile = hex(0x3a2a1c), cRail = hex(0xcfc6b4);
    wood.box(368, 0.1, PIER_Z - 3, 442, 0.3, PIER_Z + 3, cBoard);
    wood.box(428, 0.1, PIER_Z - 7, 442, 0.3, PIER_Z + 7, cBoard);
    for (let pxn = 384; pxn <= 440; pxn += 6) {
      zb.cyl(pxn, -3, PIER_Z - 2.6, 0.22, 3.15, 6, cPile);
      zb.cyl(pxn, -3, PIER_Z + 2.6, 0.22, 3.15, 6, cPile);
    }
    for (const [x0, z0, x1, z1] of [
      [380, PIER_Z - 3.1, 428, PIER_Z - 2.9], [380, PIER_Z + 2.9, 428, PIER_Z + 3.1],
      [428, PIER_Z - 7.1, 442, PIER_Z - 6.9], [428, PIER_Z + 6.9, 442, PIER_Z + 7.1],
      [441.9, PIER_Z - 7, 442.1, PIER_Z + 7]
    ]) zb.box(x0, 0.3, z0, x1, 1.2, z1, cRail);
    for (let plx = 386; plx <= 426; plx += 10) {
      for (const ps of [-2.9, 2.9]) {
        zb.cyl(plx, 0.3, PIER_Z + ps, 0.07, 3.6, 5, hex(0x2f3338));
        zb.cyl(plx, 3.9, PIER_Z + ps, 0.22, 0.28, 6, hex(0xfff0c0));
        glowAt(plx, 4.05, PIER_Z + ps, 0xffe0a0, 1.0);
      }
    }
    zb.box(431, 0.3, PIER_Z - 3, 437, 3.4, PIER_Z + 3, hex(0xe6d8c0));
    zb.cyl(434, 3.4, PIER_Z, 4.5, 1.2, 4, hex(0x2a6fba), 0.3);
    nb.box(430.9, 2.6, PIER_Z - 3.05, 437.1, 2.75, PIER_Z + 3.05, hex(0xff3fa4));

    // Lifeguard towers & beach umbrellas
    const LGC = [0xff8fb1, 0x7fdcd0, 0xffd36e, 0xb59cff];
    LG_Z.forEach((lz, zi) => {
      for (const lx2 of [351.2, 354.2]) {
        for (const lz2 of [-1.05, 1.05]) zb.box(lx2, 0, lz + lz2 - 0.1, lx2 + 0.2, 1.7, lz + lz2 + 0.1, cWhite);
      }
      zb.box(351, 1.7, lz - 1.3, 354.4, 1.85, lz + 1.3, cWhite);
      zb.box(351.3, 1.85, lz - 1.1, 354.1, 3.3, lz + 1.1, hex(LGC[zi % LGC.length]));
      zb.cyl(352.7, 3.3, lz, 2.2, 0.7, 4, hex(0xd0462f), 0.1);
      zb.box(354.1, 0, lz - 0.5, 356.4, 0.12, lz + 0.5, cWhite);
      nb.box(354.12, 2.3, lz - 1.1, 354.2, 2.45, lz + 1.1, hex(LGC[(zi + 1) % LGC.length]));
    });
    const UMB = [0xff4d6d, 0xffd23f, 0x2ec4b6, 0xff8a3d, 0x4d9de0, 0xf2f2f2, 0xff7ad9];
    for (let zi = 0; zi < 70; zi++) {
      const ux = dr(330, 372), uz = dr(-330, 440);
      if (Math.abs(uz - PIER_Z) < 10 || collide(ux, uz, 1.6)) continue;
      const uc = hex(rPick(UMB, drnd));
      zb.cyl(ux, 0, uz, 0.05, 2.3, 5, hex(0xe8e8e8));
      zb.cyl(ux, 2.0, uz, 1.5, 0.5, 8, uc, 0.05);
      zb.cyl(ux, 2.0, uz, 1.51, 0.12, 8, mulc(uc, 0.7), 1.48);
      zb.flatRot(ux + dr(-1.5, 1.5), uz + dr(1, 2.5), 0.45, 1.0, dr(0, 6.28), 0.03, hex(rPick(UMB, drnd)));
      if (drnd() < 0.6) zb.flatRot(ux + dr(-2, 2), uz - dr(1, 2.5), 0.45, 1.0, dr(0, 6.28), 0.03, hex(rPick(UMB, drnd)));
    }

    // Sawgrass Wetlands shacks, reeds, lily pads
    for (const Sh of shacks) {
      const { x0: sx0, x1: sx1, z0: sz0, z1: sz1, zc: szc } = Sh;
      for (let sxx = 0; sxx < 3; sxx++) {
        for (let szz = 0; szz < 2; szz++) {
          const stx = sx0 - 0.4 + sxx * (sx1 - sx0 + 2.4) / 2, stz = szz ? sz1 + 0.3 : sz0 - 0.3;
          zb.box(stx - 0.15, -1, stz - 0.15, stx + 0.15, 1.7, stz + 0.15, hex(0x4a3a2a));
        }
      }
      wood.box(sx0 - 0.6, 1.6, sz0 - 0.6, sx1 + 2.0, 1.8, sz1 + 0.6, cBoard);
      bb.box(sx0, 1.8, sz0, sx1, 4.4, sz1, hex(Sh.col));
      gableRoof(sx0, sx1, sz0, sz1, 4.4, 1.4, hex(0x8a7a6a), true);
      zb.box(sx1, 1.8, szc - 0.6, sx1 + 0.06, 3.9, szc + 0.6, hex(0x3a2a1a));
      signQuad(shb, sx1 + 0.08, 3.1, szc + 2, 1.2, 0.9, 1, 0, null, [1, 0.8, 0.5]);
      for (let stp = 0; stp < 4; stp++) wood.box(sx1 + 2 + stp * 0.45, 0, szc - 0.7, sx1 + 2.45 + stp * 0.45, 1.6 - stp * 0.4, szc + 0.7, cBoard);
      glowAt(sx1 + 1.2, 3.6, szc, 0xffc070, Sh.safe ? 1.1 : 0.6);
    }
    const reedCol = [hex(0x6a7a3a), hex(0x7f8a44), hex(0x5a6a30)];
    for (let zi = 0; zi < 520; zi++) {
      const rx3 = dr(-446, -362), rz3 = dr(-440, 440);
      if ((Math.abs(rx3 + 398) < 6 && Math.abs(rz3) < 206) || (rawWater(rx3, rz3) && !nearWater(rx3 + 6, rz3))) continue;
      const rh = dr(0.8, 1.9), rcol = reedCol[zi % 3];
      for (let rb = 0; rb < 3; rb++) {
        const ra = rb * 1.047 + drnd(), rs = Math.cos(ra) * 0.5, rc = Math.sin(ra) * 0.5;
        det.tri([rx3 - rs, -0.3, rz3 - rc], [rx3 + rs, -0.3, rz3 + rc], [rx3 + dr(-0.3, 0.3), rh, rz3 + dr(-0.3, 0.3)], [rc, 0, -rs], rcol);
      }
    }
    for (const Wc of waterCircles) {
      for (let lp = 0; lp < 10; lp++) {
        const la = drnd() * 6.28, lrr = drnd() * Wc.r * 0.8;
        det.flatRot(Wc.x + Math.cos(la) * lrr, Wc.z + Math.sin(la) * lrr, dr(0.4, 0.9), dr(0.4, 0.9), dr(0, 6.28), WATER_Y + 0.05, hex(0x3d6b2a));
      }
    }

    // Batch the static props and ramps with the double-sided, shadow-casting scenery.
    const cCurb = hex(0xb5b3ac), cWood = hex(0x8a5a2b), cMetal = hex(0x30343a);
    for (const B of blocks) {
      zb.frame(B.cx - HALF, B.cz - HALF, B.cx + HALF, B.cz + HALF, 0, 0.2, 0.35, cCurb);
    }
    const SIMPLE_PROPS = {
      hydrant: [
        ['c', 0.06, 0.16, 0.62, 0xc0392b], ['c', 0.68, 0.2, 0.08, 0xa02d22],
        ['c', 0.76, 0.12, 0.1, 0xc0392b], ['b', 0.42, 0.56, 0.26, 0.07, 0xa02d22]
      ],
      bin: [['c', 0.06, 0.28, 0.82, 0x3d5a4a], ['c', 0.88, 0.32, 0.08, 0x2a3d33]],
      mailbox: [['b', 0.06, 1.05, 0.22, 0.2, 0x2a5fb0], ['b', 1.05, 1.14, 0.24, 0.22, 0x1d4580]]
    };
    for (const Pr of props) {
      const { x: px0, z: pz0, k } = Pr, spec = SIMPLE_PROPS[k];
      if (spec) {
        for (const p of spec) {
          if (p[0] === 'c') zb.cyl(px0, p[1], pz0, p[2], p[3], 8, hex(p[4]));
          else zb.box(px0 - p[3], p[1], pz0 - p[4], px0 + p[3], p[2], pz0 + p[4], hex(p[5]));
        }
        continue;
      }
      const alongX = Math.abs(Pr.bz) > 0;
      if (k === 'bench') {
        const lx = alongX ? 0.9 : 0.35, lz = alongX ? 0.35 : 0.9;
        zb.box(px0 - lx, 0.42, pz0 - lz, px0 + lx, 0.5, pz0 + lz, cWood);
        zb.box(px0 + Pr.bx * 0.3 - (alongX ? lx : 0.05), 0.5, pz0 + Pr.bz * 0.3 - (alongX ? 0.05 : lz),
          px0 + Pr.bx * 0.3 + (alongX ? lx : 0.05), 0.95, pz0 + Pr.bz * 0.3 + (alongX ? 0.05 : lz), cWood, false);
        zb.box(px0 - lx, 0.06, pz0 - lz, px0 - lx + (alongX ? 0.1 : 2 * lx), 0.42, pz0 - lz + (alongX ? 2 * lz : 0.1), cMetal);
        zb.box(px0 + lx - (alongX ? 0.1 : 2 * lx), 0.06, pz0 + lz - (alongX ? 2 * lz : 0.1), px0 + lx, 0.42, pz0 + lz, cMetal);
      } else {
        const dx = alongX ? 1.1 : 0.7, dz = alongX ? 0.7 : 1.1;
        zb.box(px0 - dx, 0.1, pz0 - dz, px0 + dx, 1.25, pz0 + dz, hex(0x2f5d44));
        zb.box(px0 - dx - 0.05, 1.25, pz0 - dz - 0.05, px0 + dx + 0.05, 1.35, pz0 + dz + 0.05, hex(0x1f3d2e));
      }
    }
    const tlPos = [];
    for (let i = 0; i < XL.length; i++) {
      for (let k = 0; k < ZL.length; k++) {
        for (let cn = 0; cn < 4; cn++) {
          const sxg = (cn & 1) ? 1 : -1, szg = (cn & 2) ? 1 : -1;
          const tpx = XL[i] + sxg * 11.5, tpz = ZL[k] + szg * 11.5;
          zb.cyl(tpx, 0.06, tpz, 0.09, 4.4, 6, hex(0x2f3338));
          zb.box(tpx - 0.26, 4.3, tpz - 0.26, tpx + 0.26, 5.2, tpz + 0.26, hex(0x1c1f23));
          tlPos.push({ x: tpx, z: tpz, sx: sxg, sz: szg, n: i * ZL.length + k });
        }
      }
    }
    const cRamp = hex(0x8a8d94);
    for (const Rp of ramps) {
      const s = Math.sin(Rp.yaw), c = Math.cos(Rp.yaw), rW = 4, rL = 6, rH = 1.6;
      const wpt = (lx, ly, lz) => [Rp.x + lx * c + lz * s, ly, Rp.z - lx * s + lz * c];
      const wnrm = (nx, ny, nz) => [nx * c + nz * s, ny, -nx * s + nz * c];
      const p0 = wpt(-rW, 0.05, -rL), p1 = wpt(rW, 0.05, -rL), p2 = wpt(rW, 0.05, rL), p3 = wpt(-rW, 0.05, rL);
      const q2 = wpt(rW, rH, rL), q3 = wpt(-rW, rH, rL);
      const slLen = Math.hypot(2 * rL, rH - 0.05);
      const slN = wnrm(0, -(2 * rL) / slLen, (rH - 0.05) / slLen);
      zb.quad(p0, p1, q2, q3, slN, null, cRamp);
      zb.tri(p0, p3, q3, wnrm(-1, 0, 0), cRamp);
      zb.tri(p1, q2, p2, wnrm(1, 0, 0), cRamp);
      zb.quad(p3, p2, q2, q3, wnrm(0, 0, 1), null, cRamp);
    }

    // ---------- surface & static meshes ----------
    const macro = makeMacro();
    function surface(name, top, land, fallback, tint) {
      const mats = [];
      const add = (builder, offset) => {
        const road = name === 'asphalt';
        const mat = standard({
          vertexColors: true, color: tint, map: fallback.map || null,
          bumpMap: fallback.bump || null, bumpScale: offset ? 0.08 : 0.09,
          roughness: 0.92, metalness: road ? 0.04 : 0, aoMapIntensity: 0.7,
          side: offset ? THREE.DoubleSide : THREE.FrontSide,
          polygonOffset: offset, polygonOffsetFactor: offset ? 1 : 0, polygonOffsetUnits: offset ? 1 : 0
        }, road ? 0.85 : 1);
        if (name !== 'wood' && macro) varyGround(mat, macro);
        const mesh = new THREE.Mesh(builder.build(), mat);
        mesh.name = name + (offset ? 'Terrain' : 'Mesh');
        mesh.receiveShadow = true;
        mesh.castShadow = name === 'wood';
        scene.add(mesh);
        mats.push(mat);
      };
      add(top, false);
      if (land) add(land, true);
      loadSurface(name, mats);
      return mats[0];
    }
    S.asphaltMat = surface('asphalt', asphalt, null, pavementTex, 0x38383c);
    surface('sidewalk', sidewalk, concrete, pavementTex, 0xaaaaaa);
    surface('grass', park, grass, groundTex, 0x71984e);
    surface('sand', dirt, sand, groundTex, 0xe6d29c);
    surface('wood', wood, null, pavementTex, 0x987050);

    S.neonMat = new THREE.MeshBasicMaterial({ vertexColors: true });
    scene.add(new THREE.Mesh(nb.build(), S.neonMat));
    const zMesh = new THREE.Mesh(zb.build(true), standard({ vertexColors: true, side: THREE.DoubleSide }));
    zMesh.castShadow = zMesh.receiveShadow = true;
    scene.add(zMesh);
    const detMesh = new THREE.Mesh(det.build(true), standard({ vertexColors: true, side: THREE.DoubleSide }));
    detMesh.receiveShadow = true;
    scene.add(detMesh);
    S.optional.push(detMesh);
    S.swimMat = standard({ color: 0x2fc4e0, emissive: 0x062a36, roughness: 0.12, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    scene.add(new THREE.Mesh(poolB.build(), S.swimMat));

    const facadeMesh = (builder, lin) => {
      const mat = standard({
        vertexColors: true, map: tex.map || null, normalMap: tex.normalMap || null,
        roughnessMap: tex.roughnessMap || null, roughness: 1, metalness: 0,
        emissiveMap: tex.emissiveMap || null, emissive: 0xffffff, emissiveIntensity: 0
      }, 0.55);
      const mesh = new THREE.Mesh(builder.build(lin), mat);
      mesh.castShadow = mesh.receiveShadow = true;
      scene.add(mesh);
      return mat;
    };
    S.bMat = facadeMesh(bb, true);
    S.bBrickMat = facadeMesh(bbBrick, false);

    S.atlas = makeSignAtlas();
    S.signMat = new THREE.MeshBasicMaterial({ vertexColors: true, map: S.atlas || null });
    scene.add(new THREE.Mesh(sb.build(), S.signMat));
    S.shopMat = new THREE.MeshBasicMaterial({ vertexColors: true });
    scene.add(new THREE.Mesh(shb.build(), S.shopMat));

    // ---------- instanced meshes ----------
    const dummy = new THREE.Object3D(), colr = new THREE.Color();
    dummy.rotation.order = 'YXZ';
    S.dummy = dummy;
    const inst = (geo, mat, cnt, shadow) => {
      const m = new THREE.InstancedMesh(geo, mat, cnt);
      m.frustumCulled = false;
      if (shadow) m.castShadow = m.receiveShadow = true;
      scene.add(m);
      return m;
    };
    const put = (m, idx, x, y, z, sx, sy, sz, ry, rx) => {
      dummy.position.set(x, y, z);
      dummy.scale.set(sx, sy, sz);
      dummy.rotation.set(rx || 0, ry || 0, 0);
      dummy.updateMatrix();
      m.setMatrixAt(idx, dummy.matrix);
    };

    const barkTex = makeBarkTexture();
    const foliageTex = makeFoliageTexture();
    const tg = new THREE.CylinderGeometry(0.25, 0.4, 3, 6).translate(0, 1.5, 0);
    const cg = new THREE.IcosahedronGeometry(1, 1);
    const trunkMat = standard({ color: 0x886747, map: barkTex.map || null, bumpMap: barkTex.bump || null, bumpScale: 0.07, roughness: 0.92 });
    loadSurface('bark', [trunkMat]);
    const crownMat = standard({ map: foliageTex.map || null, bumpMap: foliageTex.bump || null, bumpScale: 0.06, roughness: 0.82, metalness: 0 });
    const trunks = inst(tg, trunkMat, trees.length, true);
    const crowns = inst(cg, crownMat, trees.length, true);
    const TREE_SPEC = [
      [0, 1, 1, 4.2, 2.3, 2.6, 0.18, 0.46, 0.14],
      [-0.3, 1.1, 2.4, 7.6, 2.7, 1.3, 0.2, 0.3, 0.13],
      [-0.3, 1.4, 0.9, 3.0, 3.4, 1.7, 0.1, 0.3, 0.12]
    ];
    for (let i = 0; i < trees.length; i++) {
      const T = trees[i], sp0 = TREE_SPEC[T.t || 0];
      put(trunks, i, T.x, sp0[0], T.z, T.s * sp0[1], T.s * sp0[2], T.s * sp0[1], 0);
      put(crowns, i, T.x, sp0[3] * T.s, T.z, sp0[4] * T.s, sp0[5] * T.s, sp0[4] * T.s, T.s * 3);
      if (crowns.setColorAt) crowns.setColorAt(i, colr.setRGB(sp0[6] * T.g, sp0[7] * T.g, sp0[8] * T.g));
    }

    // Palm fronds: GPU vertex wind sway (0 CPU matrix updates per frame)
    const NF = 8, fz = [0, 1, 2, 3, 4], fy = [0, 0.55, 0.65, 0.2, -0.7], fw = [0.32, 0.5, 0.45, 0.28, 0.0], fv = [];
    for (let i = 0; i < 4; i++) {
      const l0 = [-fw[i], fy[i], fz[i]], r0 = [fw[i], fy[i], fz[i]];
      const l1 = [-fw[i + 1], fy[i + 1], fz[i + 1]], r1 = [fw[i + 1], fy[i + 1], fz[i + 1]];
      fv.push(...l0, ...r0, ...r1, ...l0, ...r1, ...l1);
    }
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(fv), 3));
    fg.computeVertexNormals();
    // One frozen time/gust pair per tree, shared by its eight fronds.
    S.palmPose = new THREE.InstancedBufferAttribute(new Float32Array(palms.length * 2), 2, false, NF);
    const wind = new THREE.InstancedBufferAttribute(new Float32Array(palms.length * NF * 3), 3);
    fg.setAttribute('palmPose', S.palmPose);
    fg.setAttribute('palmWind', wind);
    S.palmU = { uTime: { value: 0 }, uGust: { value: 1 } };
    const palmMat = standard({ roughness: 0.82, metalness: 0, side: THREE.DoubleSide });
    const palmTrunks = inst(new THREE.CylinderGeometry(0.2, 0.34, 7, 6).translate(0, 3.5, 0), trunkMat, palms.length, true);
    const pfr = inst(fg, palmMat, palms.length * NF, true);
    S.palmFronds = pfr;
    pfr.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    pfr.customDistanceMaterial = new THREE.MeshDistanceMaterial();
    for (const mat of [palmMat, pfr.customDepthMaterial, pfr.customDistanceMaterial]) {
      mat.userData.shader = { uniforms: S.palmU };
      mat.onBeforeCompile = addPalmWind;
      mat.customProgramCacheKey = () => 'palm-wind-r128';
    }
    for (let i = 0; i < palms.length; i++) {
      const Pm = palms[i];
      S.palmPose.setXY(i, 0, 1);
      put(palmTrunks, i, Pm.x, 0, Pm.z, Pm.s, Pm.s, Pm.s, Pm.r);
      for (let k = 0; k < NF; k++) {
        wind.setXYZ(i * NF + k, Pm.x * 0.05 + Pm.z * 0.03, k * 0.9, Pm.r);
        put(pfr, i * NF + k, Pm.x, 7 * Pm.s, Pm.z, Pm.s, Pm.s, Pm.s, Pm.r + k * 0.7854);
        if (pfr.setColorAt) {
          const gsh = 0.8 + drnd() * 0.45;
          colr.setRGB(0.14 * gsh, 0.5 * gsh, 0.2 * gsh);
          pfr.setColorAt(i * NF + k, colr);
        }
      }
    }

    // Street lamps have smooth normals and capped ends.
    const poles = inst(new THREE.CylinderGeometry(0.08, 0.12, 6, 5).translate(0, 3, 0),
      standard({ color: 0x3b3f45 }), lamps.length, true);
    const lhG = new THREE.SphereGeometry(0.4, 6, 4);
    const plG = new THREE.CircleGeometry(7, 16).rotateX(-Math.PI / 2);
    S.lampMat = new THREE.MeshBasicMaterial({ color: 0x555555 });
    const heads = inst(lhG, S.lampMat, lamps.length);
    S.poolMat = new THREE.MeshBasicMaterial({ color: 0xffd78a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    const pools = inst(plG, S.poolMat, lamps.length);
    for (let i = 0; i < lamps.length; i++) {
      const Lp = lamps[i];
      put(poles, i, Lp.x, 0, Lp.z, 1, 1, 1, 0);
      put(heads, i, Lp.x, 6.1, Lp.z, 1, 1, 1, 0);
      put(pools, i, Lp.x, 0.13, Lp.z, 1, 1, 1, 0);
      glowAt(Lp.x, 6.1, Lp.z, 0xffd890, 1.0);
    }
    pools.renderOrder = 2;

    // Traffic light lenses & glows
    const lens = inst(new THREE.BoxGeometry(0.34, 0.34, 0.1), new THREE.MeshBasicMaterial({ color: 0xffffff }), tlPos.length * 2);
    S.lens = lens;
    const tlGP = [], tlGC = [];
    for (let i = 0; i < tlPos.length; i++) {
      const tp = tlPos[i];
      put(lens, i * 2, tp.x, 4.75, tp.z + tp.sz * 0.3, 1, 1, 1, 0);
      put(lens, i * 2 + 1, tp.x + tp.sx * 0.3, 4.75, tp.z, 1, 1, 1, Math.PI / 2);
      tlGP.push(tp.x, 4.75, tp.z + tp.sz * 0.45, tp.x + tp.sx * 0.45, 4.75, tp.z);
      tlGC.push(1, 0, 0, 1, 0, 0);
    }
    S.tlGlow = glowPoints(scene, tlGP, tlGC, 1.4, 4);
    S.tlGlowMat = S.glowMats[S.glowMats.length - 1];
    S.tlGlowMat.uniforms.opacity.value = 0.7;
    S.tlGlowCol = S.tlGlow.geometry.attributes.color;
    S.optional.push(S.tlGlow);
    S.tlLast = new Int8Array(XL.length * ZL.length);
    S.tlOffsets = XL.flatMap((_, i) => ZL.map((_, k) => tlOffset(i, k)));
    updateTraffic(true);

    // Manholes & rain puddles
    const mhG = new THREE.CircleGeometry(0.55, 10).rotateX(-Math.PI / 2);
    const mh = inst(mhG, standard({ color: 0x3a3a40, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), 46);
    const pdG = new THREE.CircleGeometry(1, 14).rotateX(-Math.PI / 2);
    S.puddleMat = standard({
      color: 0x141b27, roughness: 0.04, metalness: 0.10, envMapIntensity: 1.6,
      transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3
    }, 1, 1.6 / 0.58);
    const NP = 70, pd = inst(pdG, S.puddleMat, NP);
    const roadPoint = (out) => {
      const ns = drnd() < 0.5, LA = ns ? XL : ZL, LB = ns ? ZL : XL, ln = rPick(LA, drnd);
      let along = ns ? dr(-340, 320) : dr(-340, 270);
      const lane = (drnd() < 0.5 ? -1 : 1) * dr(1.5, 7);
      if (LB.some((q) => Math.abs(along - q) < 14)) along += 28;
      out.x = ns ? ln + lane : Math.min(along, 296);
      out.z = ns ? along : ln + lane;
    };
    const rp = { x: 0, z: 0 };
    for (let i = 0; i < 46; i++) {
      roadPoint(rp);
      put(mh, i, rp.x, 0.08, rp.z, 1, 1, 1, 0);
    }
    for (let i = 0; i < NP; i++) {
      roadPoint(rp);
      const pr = dr(1.2, 3.2);
      put(pd, i, rp.x, 0.085, rp.z, pr, 1, pr * dr(0.5, 1.1), dr(0, 3.14));
    }
    pd.renderOrder = 2;
    S.puddles = pd;
    S.optional.push(mh, pd);

    // Glow points & aircraft warning lights
    S.glowLamps = glowPoints(scene, glowP, glowC, 5.5, 3);
    S.glowLampMat = S.glowMats[S.glowMats.length - 1];
    S.optional.push(S.glowLamps);
    if (airP.length) {
      const airMesh = glowPoints(scene, airP, airC, 3, 3);
      S.airMat = S.glowMats[S.glowMats.length - 1];
      S.optional.push(airMesh);
    }

    // Preserve the open hull and shaded top faces used by the city builder.
    const bt = new Builder(), cHull = hex(0xf2f2f2), cHull2 = hex(0x2a4d8f);
    bt.box(-1.2, 0, -3.2, 1.2, 0.7, 2.6, cHull2);
    bt.box(-1.25, 0.7, -3.0, 1.25, 1.1, 2.6, cHull);
    bt.tri([-1.25, 0.7, 2.6], [1.25, 0.7, 2.6], [0, 0.8, 4.6], [0, 1, 0], cHull);
    bt.tri([-1.25, 1.1, 2.6], [1.25, 1.1, 2.6], [0, 1.1, 4.6], [0, 1, 0], cHull);
    bt.box(-0.8, 1.1, -1.8, 0.8, 2.3, 0.4, hex(0xe8e0d0));
    bt.box(-0.85, 2.3, -1.9, 0.85, 2.42, 0.5, hex(0xd0462f));
    bt.box(-0.06, 1.1, 1.0, 0.06, 5.2, 1.12, hex(0xc9c4b8));
    bt.quad([0, 1.6, 1.1], [0, 1.6, -1.2], [0, 5.0, 1.1], [0, 5.0, 1.1], [1, 0, 0], null, hex(0xf6f1e6));
    bt.quad([0, 1.6, -1.2], [0, 1.6, 1.1], [0, 5.0, 1.1], [0, 5.0, 1.1], [-1, 0, 0], null, hex(0xf6f1e6));
    const boatMat = standard({ vertexColors: true, side: THREE.DoubleSide });
    S.boatN = 8 + mboats.length;
    S.boats = inst(bt.build(true), boatMat, S.boatN, true);
    S.boatData = [];
    for (let i = 0; i < 8; i++) S.boatData.push({ x: dr(480, 760), z: -380 + i * 100 + dr(-25, 25), yaw: dr(0, 6.28), s: dr(0.8, 1.6), ph: dr(0, 6.28), d: 3 });
    for (const mb of mboats) S.boatData.push({ x: mb.x, z: mb.z - 0.6, yaw: mb.yaw, s: mb.s, ph: mb.ph, d: 0.15 });
    S.optional.push(S.boats);
    updateBoats(0);

    // Rain streaks (GPU animated)
    const NR = 2400, rp0 = new Float32Array(NR * 6), re = new Float32Array(NR * 2);
    for (let i = 0; i < NR; i++) {
      const rx = drnd() * 50, ry = drnd() * 28, rz = drnd() * 50;
      for (let k = 0; k < 2; k++) {
        const offset = (i * 2 + k) * 3;
        rp0[offset] = rx;
        rp0[offset + 1] = ry;
        rp0[offset + 2] = rz;
        re[i * 2 + k] = k;
      }
    }
    const rgm = new THREE.BufferGeometry();
    rgm.setAttribute('position', new THREE.BufferAttribute(rp0, 3));
    rgm.setAttribute('endp', new THREE.BufferAttribute(re, 1));
    S.rainN = NR;
    S.rainMat = new THREE.ShaderMaterial({
      uniforms: { cam: { value: new THREE.Vector3() }, time: { value: 0 }, alpha: { value: 0 }, tint: { value: new THREE.Color(0xbfd0e8) } },
      vertexShader: 'attribute float endp; uniform vec3 cam; uniform float time; varying float vA;' +
        'void main(){ vec3 p = position; p.y = mod(p.y - time*24.0, 28.0);' +
        ' vec3 w = vec3(cam.x + mod(p.x - cam.x, 50.0) - 25.0, p.y, cam.z + mod(p.z - cam.z, 50.0) - 25.0);' +
        ' float fade = 1.0 - smoothstep(8.0, 25.0, length(vec2(w.x-cam.x, w.z-cam.z)));' +
        ' w.y += endp*0.9; w.x += endp*0.12; vA = mix(0.75, 0.1, endp) * fade;' +
        ' gl_Position = projectionMatrix * viewMatrix * vec4(w,1.0); }',
      fragmentShader: 'uniform float alpha; uniform vec3 tint; varying float vA; void main(){ gl_FragColor = vec4(tint, vA*alpha); }',
      transparent: true, depthWrite: false
    });
    S.rain = addLayer(new THREE.LineSegments(rgm, S.rainMat), 5);
    S.rain.visible = false;

    // Let WebGL start up while we build the city. Both readbacks finish before the first frame.
    if (tex.normalMap) facadeNormal(tex.normalMap.image, FACADE_SIZE, FACADE_TILE);
    const anisotropy = Math.min(4, texAniso());
    for (const map of S.pendingMaps) map.anisotropy = anisotropy;
    S.pendingMaps = null;
    loadSurface('bricks', [S.bBrickMat], tex);
  }

  // ---------- runtime updates ----------
  function updateTraffic(force) {
    if (!S.lens) return;
    const c = S.tmpC || (S.tmpC = new THREE.Color()), arr = S.tlGlowCol.array;
    let dirty = false;
    for (let n = 0; n < S.tlOffsets.length; n++) {
      const st = tlStates(S.time, S.tlOffsets[n]);
      const code = st.ns * 3 + st.ew;
      if (!force && S.tlLast[n] === code) continue;
      S.tlLast[n] = code;
      for (let cn = 0; cn < 4; cn++) {
        const i = n * 4 + cn;
        S.lens.setColorAt(i * 2, c.setHex(TL_COL[st.ns]));
        S.lens.setColorAt(i * 2 + 1, c.setHex(TL_COL[st.ew]));
        arr.set(TL_RGB[st.ns], i * 6);
        arr.set(TL_RGB[st.ew], i * 6 + 3);
      }
      dirty = true;
    }
    if (dirty) {
      if (S.lens.instanceColor) S.lens.instanceColor.needsUpdate = true;
      S.tlGlowCol.needsUpdate = true;
    }
  }

  function updateBoats(t) {
    if (!S.boats) return;
    const d = S.dummy;
    for (let i = 0; i < S.boatN; i++) {
      const b = S.boatData[i];
      d.position.set(b.x + Math.sin(t * 0.07 + b.ph) * b.d, -0.35 + Math.sin(t * 0.9 + b.ph) * 0.12, b.z);
      d.scale.set(b.s, b.s, b.s);
      d.rotation.set(Math.sin(t * 0.7 + b.ph) * 0.03, b.yaw + Math.sin(t * 0.05 + b.ph) * 0.1, Math.sin(t * 0.8 + b.ph * 2) * 0.05);
      d.updateMatrix();
      S.boats.setMatrixAt(i, d.matrix);
    }
    S.boats.instanceMatrix.needsUpdate = true;
  }

  // Compose the original YXZ rotation after the static yaw in instanceMatrix.
  // Rotate normals in the same frame and use the same transform for shadows.
  function addPalmWind(shader) {
    Object.assign(shader.uniforms, S.palmU);
    shader.vertexShader = `
      uniform float uTime;
      uniform float uGust;
      attribute vec3 palmWind;
      attribute vec2 palmPose;

      mat3 frondRotation() {
        bool live = palmPose.x < 0.0 || uTime == 0.0;
        float t = live ? uTime : palmPose.x;
        float gust = live ? uGust : palmPose.y;
        float phase = t * 1.3 + palmWind.x;
        float pitch = -0.12 + sin(phase + palmWind.y) * 0.07 * gust + sin(t * 0.5 + palmWind.z) * 0.03;
        float yaw = sin(phase * 0.7) * 0.05 * gust;
        float cp = cos(pitch), sp = sin(pitch), cy = cos(yaw), sy = sin(yaw);
        return mat3(cy, 0.0, -sy, sy * sp, cp, cy * sp, sy * cp, -sp, cy * cp);
      }
    ` + shader.vertexShader
      .replace('void main() {', 'void main() {\n  mat3 wind = frondRotation();')
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n  objectNormal = wind * objectNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  transformed = wind * transformed;');
    this.userData.shader = shader;
  }

  function updatePalms(t, rain) {
    const { uTime, uGust } = S.palmU;
    const cam = S.camera || Game.camera;
    const x = cam ? cam.position.x : 0, z = cam ? cam.position.z : 0;
    // Freeze only on crossing the original 170 m boundary, without rewriting instance matrices.
    if (x !== S.windX || z !== S.windZ) {
      const pose = S.palmPose;
      let changed = false;
      for (let i = 0; i < palms.length; i++) {
        const dx = palms[i].x - x, dz = palms[i].z - z;
        const near = dx * dx + dz * dz <= 170 * 170;
        if (near === (pose.getX(i) < 0)) continue;
        pose.setXY(i, near ? -1 : uTime.value, uGust.value);
        changed = true;
      }
      if (changed) pose.needsUpdate = true;
      S.windX = x;
      S.windZ = z;
    }
    uTime.value = t;
    uGust.value = 1 + rain * 1.8;
  }

  // Lighting weights in clear daylight, twilight, darkness and rain.
  const TIME_CURVES = {
    env: [0.65, 0.50, 0.22, 0.58],
    fog: [0.00075, 0.0012, 0.0013, 0.0026],
    hemi: [0.30, 0.22, 0.16, 0.34],
    sun: [3.0, 1.35, 0.22, 0.50]
  };
  const evalCurve = (arr, clear, twi, dark, dry, rain) => (arr[0] * clear + arr[1] * twi + arr[2] * dark) * dry + arr[3] * rain;

  function applyTime(t, force) {
    const rain = (Game.state && Game.state.weather) ? Game.state.weather.rain : 0;
    // Keep the sun and wetness continuous at every frame rate, including time skips.
    if (!force && t === S.lastTod && rain === S.lastRain) return;
    S.lastTod = t;
    S.lastRain = rain;

    const a = (t - 0.25) * TAU;
    let sx = Math.cos(a), sy = Math.sin(a), sz = 0.35;
    const l = Math.sqrt(sx * sx + sy * sy + sz * sz);
    sx /= l;
    sy /= l;
    sz /= l;
    world.sunDir.x = sx;
    world.sunDir.y = sy;
    world.sunDir.z = sz;
    const e = sy, day = smooth(-0.08, 0.3, e), dusk = clamp(1 - Math.abs(e) / 0.3, 0, 1);
    const gold = e > 0 ? clamp(1 - e / 0.7, 0, 1) : 0, night = clamp((0.05 - e) / 0.2, 0, 1);
    world.nightFactor = night;
    if (!S.hemi) return;

    const warm = clamp(dusk * 0.85 + gold * 0.5, 0, 1);
    const lum = 0.25 + 0.75 * clamp(day + dusk * 0.6, 0, 1);
    C.top.copy(C.nightTop).lerp(C.dayTop, day).lerp(C.duskTop, clamp(dusk * 0.6 + gold * 0.3, 0, 1));
    C.hor.copy(C.nightHor).lerp(C.dayHor, day).lerp(C.duskHor, warm);
    C.away.copy(C.hor).lerp(C.pink, clamp(dusk * 0.8 + gold * 0.35, 0, 1) * (1 - night)).lerp(C.nightHor, night * 0.8);
    C.sunCol.setHex(0xffe2b0).lerp(C.tmp.setHex(0xff6a30), clamp(dusk + gold * 0.6, 0, 1));
    if (rain > 0) {
      C.tmp2.copy(C.grey).multiplyScalar(lum * 0.8);
      C.top.lerp(C.tmp2, rain * 0.75);
      C.hor.lerp(C.tmp2, rain * 0.7);
      C.away.lerp(C.tmp2, rain * 0.7);
    }
    C.cloud.setHex(0xffffff).lerp(C.tmp.setHex(0xffb080), clamp(dusk + gold * 0.45, 0, 1)).multiplyScalar(0.1 + 0.9 * lum * (1 - night * 0.8));
    if (rain > 0) C.cloud.lerp(C.tmp2.setHex(0x5a606a).multiplyScalar(lum), rain * 0.75);

    const U0 = S.skyMat.uniforms;
    U0.top.value.copy(C.top).convertSRGBToLinear();
    U0.hor.value.copy(C.hor).convertSRGBToLinear();
    U0.away.value.copy(C.away).convertSRGBToLinear();
    U0.cloudCol.value.copy(C.cloud).convertSRGBToLinear();
    U0.sunCol.value.copy(C.sunCol).convertSRGBToLinear();
    U0.sunDir.value.set(sx, sy, sz);
    U0.glow.value = clamp(e + 0.25, 0, 1) * (1 - rain * 0.85);
    U0.cover.value = 0.32 + rain * 0.65;

    const clear = smooth(0.177, 0.65, e), dark = smooth(0.177, -0.15, e), twilight = 1 - clear - dark, dry = 1 - rain;
    const env = world.envIntensity = evalCurve(TIME_CURVES.env, clear, twilight, dark, dry, rain);
    for (let i = 0; i < S.envMats.length; i++) S.envMats[i][0].envMapIntensity = env * S.envMats[i][1];
    S.asphaltMat.roughness = 0.92 - 0.70 * rain;
    S.asphaltMat.envMapIntensity = env + (1.15 - env) * rain;
    if (Game.renderer) Game.renderer.toneMappingExposure = 1 + 0.02 * twilight + 0.12 * dark;

    S.scene.background.copy(C.away);
    S.scene.fog.color.copy(C.away);
    S.scene.fog.density = evalCurve(TIME_CURVES.fog, clear, twilight, dark, dry, rain);
    S.hemi.color.setHex(0x4a5a9c).lerp(C.tmp.setHex(0xbcd8ff), day).lerp(C.tmp.setHex(0xffcfa0), gold * 0.5 * day).convertSRGBToLinear();
    S.hemi.groundColor.setHex(0x2a2a48).lerp(C.tmp.setHex(0x5a5a48), day).convertSRGBToLinear();
    S.hemi.intensity = evalCurve(TIME_CURVES.hemi, clear, twilight, dark, dry, rain);
    S.sun.intensity = evalCurve(TIME_CURVES.sun, clear, twilight, dark, dry, rain);

    const ldx = e > 0 ? sx : -sx, ldy = e > 0 ? sy : -sy, ldz = e > 0 ? sz : -sz;
    if (e > 0) S.sun.color.setHex(0xff9a58).lerp(C.tmp.setHex(0xfff0d6), smooth(0, 0.6, e));
    else S.sun.color.setHex(0x8fa8ff);
    S.sun.color.convertSRGBToLinear();
    S.ldx = ldx;
    S.ldy = ldy;
    S.ldz = ldz;

    const winLit = smooth(0.4, 0.0, e);
    S.bMat.emissiveIntensity = S.bBrickMat.emissiveIntensity = winLit * 1.25;
    S.shopMat.color.setScalar(0.2 + 0.8 * winLit);
    S.lampMat.color.setHex(0x555555).lerp(C.tmp.setHex(0xffe6a0), night);
    S.poolMat.opacity = night * 0.4 * (1 + rain * 0.4);
    S.starMat.opacity = clamp((night - 0.35) / 0.65, 0, 1) * (1 - rain);
    S.moon.visible = (-sy > 0.02) && rain < 0.7;
    S.signMat.color.setScalar(0.72 + 0.28 * clamp(night + dusk * 1.4, 0, 1));
    if (S.glowLampMat) S.glowLampMat.uniforms.opacity.value = clamp(night + dusk * 0.5 + rain * 0.2 * (1 - day), 0, 1) * 0.9;
    S.bMat.color.setRGB(1 - rain * 0.2, 1 - rain * 0.2, 1 - rain * 0.17);
    S.bBrickMat.color.copy(S.bMat.color);
    if (S.puddleMat) S.puddleMat.opacity = clamp(rain * 1.4 - 0.15, 0, 0.8);
    if (S.puddles) S.puddles.visible = rain > 0.12 && !S.low;

    C.water.setHex(0x07142a).lerp(C.tmp.setHex(0x138fa6), day).lerp(C.tmp.setHex(0x2d5f9f), clamp(dusk * 0.6 + gold * 0.2, 0, 1));
    if (rain > 0) C.water.lerp(C.tmp.setHex(0x3a4a5a), rain * 0.5);
    const WU = S.waterMat.uniforms;
    WU.deep.value.copy(C.water).convertSRGBToLinear();
    WU.skyTop.value.copy(U0.top.value);
    WU.skyHor.value.copy(U0.hor.value).lerp(U0.away.value, 0.3);
    WU.sunDir.value.set(ldx, Math.max(ldy, 0.05), ldz);
    if (e > 0) WU.sunCol.value.copy(U0.sunCol.value).multiplyScalar(clamp(e * 4, 0, 1) * (1 - rain * 0.7));
    else WU.sunCol.value.setHex(0x8fa8ff).multiplyScalar(0.35 * smooth(0, 0.3, -e) * (1 - rain));
    WU.night.value = clamp(night + dusk * 0.4, 0, 1);
    WU.rain.value = rain;
    WU.neon.value.setRGB(0.22, 0.06, 0.2);
    S.foamMat.uniforms.lum.value = 0.25 + 0.75 * clamp(day + dusk * 0.5, 0, 1);
    S.foamMat.uniforms.shallow.value.setHex(0x3fd6c6).convertSRGBToLinear().multiplyScalar(0.3 + 0.7 * day);
    S.neonMat.color.setScalar(0.55 + 0.75 * clamp(night + dusk * 1.2, 0, 1));
    if (S.swimMat) S.swimMat.emissive.setHex(0x062a36).lerp(C.tmp.setHex(0x1aa8d0), night * 0.8).convertSRGBToLinear();
  }

  function updateShadow() {
    const sun = S.sun;
    if (!sun) return;
    const pl = Game.state && Game.state.player && Game.state.player.pos;
    let tx = pl ? pl.x : 0, ty = 0, tz = pl ? pl.z : 0;
    const yaw = (Game.state && Game.state.player && Game.state.player.yaw) || 0;
    const fwd = S.camera && S.camera.getWorldDirection && S.camera.getWorldDirection(S.shadowForward);
    const len = fwd && Math.sqrt(fwd.x * fwd.x + fwd.z * fwd.z);
    tx += 10 * (len > 0.001 ? fwd.x / len : Math.sin(yaw));
    tz += 10 * (len > 0.001 ? fwd.z / len : Math.cos(yaw));
    const { ldx: dx, ldy: dy, ldz: dz } = S;
    const rl = Math.sqrt(dx * dx + dz * dz), rx = rl < 1e-3 ? 1 : dz / rl, rz = rl < 1e-3 ? 0 : -dx / rl;
    const ux = dy * rz, uy = dz * rx - dx * rz, uz = -dy * rx, TEX = 96 / 2048;
    const tr = tx * rx + tz * rz, tu = tx * ux + ty * uy + tz * uz;
    const sr = Math.round(tr / TEX) * TEX - tr, su = Math.round(tu / TEX) * TEX - tu;
    tx += rx * sr + ux * su;
    ty += uy * su;
    tz += rz * sr + uz * su;
    sun.target.position.set(tx, ty, tz);
    sun.position.set(tx + dx * 120, ty + dy * 120, tz + dz * 120);
  }

  function applySettings() {
    const st = Game.settings || {}, low = st.quality === 'low', sh = st.shadows !== false && !low;
    if (S.shOn !== sh) S.sun.castShadow = S.shOn = sh;
    if (S.low !== low) {
      S.low = low;
      for (const opt of S.optional) if (opt) opt.visible = !low;
      for (const [mat, , normal, bump] of S.envMats) {
        const sc = low ? 0 : normal;
        mat.normalScale.set(sc, sc);
        mat.bumpScale = low ? 0 : bump;
      }
      if (S.puddles) S.puddles.visible = !low && Game.state.weather && Game.state.weather.rain > 0.12;
    }
  }

  function updateRain() {
    const w = Game.state.weather, r = w ? w.rain : 0;
    if (!S.rain) return;
    const vis = r > 0.03;
    S.rain.visible = vis;
    if (!vis) return;
    S.rain.geometry.setDrawRange(0, Math.floor(S.rainN * r * (S.low ? 0.35 : 1)) * 2);
    const cam = S.camera || Game.camera;
    if (cam) S.rainMat.uniforms.cam.value.copy(cam.position);
    S.rainMat.uniforms.time.value = S.time % 1000;
    S.rainMat.uniforms.alpha.value = 0.55 + 0.3 * r;
  }

  function followCamera() {
    const cam = S.camera || Game.camera;
    if (!cam || !S.sky) return;
    const p = cam.position, R = S.skyR;
    S.sky.position.copy(p);
    S.stars.position.copy(p);
    S.moon.position.set(p.x - world.sunDir.x * R * 0.85, p.y - world.sunDir.y * R * 0.85, p.z - world.sunDir.z * R * 0.85);
  }

  const worldUnsubs = [];
  const mod = {
    init(game) {
      const g = game || Game, scene = g.scene || Game.scene;
      if (Game.state) {
        const start = Game.settings?.startTime;
        const t = Game.state.timeOfDay;
        if (typeof start === 'number') Game.state.timeOfDay = start;
        else if (typeof t !== 'number' || t === 0.35) Game.state.timeOfDay = 0.72;
      }
      const rdr = g.renderer || Game.renderer;
      if (rdr) {
        if (THREE.ACESFilmicToneMapping !== undefined) rdr.toneMapping = THREE.ACESFilmicToneMapping;
        rdr.toneMappingExposure = 1.15;
      }
      if (Game.state && !Game.state.weather) Game.state.weather = { rain: 0 };
      if (!scene || typeof THREE === 'undefined') return;
      if (!S.sky) {
        build(scene, g.camera || Game.camera);
        loadEnvironment(scene, rdr);
      }
      applyTime(Game.state.timeOfDay, true);
      applySettings();
      updateShadow();
      followCamera();
      updatePalms(0, 0);

      const onSkip = (d) => {
        if (d && typeof d.timeOfDay === 'number') Game.state.timeOfDay = d.timeOfDay;
        applyTime(Game.state.timeOfDay, true);
        updateShadow();
        followCamera();
      };
      bindEvents(worldUnsubs, [['settingsChanged', applySettings], ['timeSkipped', onSkip]]);
    },
    update(dt) {
      const st = Game.state;
      if (!st) return;
      S.time += dt;
      st.timeOfDay = (st.timeOfDay + dt / DAY_LEN) % 1;
      updateWeather(dt);
      applyTime(st.timeOfDay, false);
      if (!S.sky) return;
      applySettings();
      updateShadow();
      followCamera();
      const t = S.time, rain = st.weather ? st.weather.rain : 0;
      S.skyMat.uniforms.time.value = t % 5000;
      S.waterMat.uniforms.time.value = t % 3600;
      S.foamMat.uniforms.time.value = t % 3600;
      updatePalms(t, rain);
      updateTraffic(false);
      updateBoats(t);
      updateRain();
      const rd = Game.renderer;
      if (rd && rd.getDrawingBufferSize) {
        rd.getDrawingBufferSize(S.v2);
        const sc = S.v2.y * 0.5;
        if (S.lastGlowH !== sc) {
          S.lastGlowH = sc;
          for (const gm of S.glowMats) gm.uniforms.scale.value = sc;
        }
      }
      if (S.airMat) {
        const flash = Math.sin(t * 3.2) > 0.2 ? 1 : 0.1;
        S.airMat.uniforms.opacity.value = flash * (0.3 + 0.7 * clamp(world.nightFactor + 0.3, 0, 1));
      }
    }
  };
  world.init = mod.init;
  world.update = mod.update;
  Game.modules = Game.modules || {};
  Game.modules.world = mod;
})();
