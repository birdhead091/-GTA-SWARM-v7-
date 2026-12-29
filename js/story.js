/* js/story.js */
/* story.js v4 "Solara" - story campaign (Luna & Jace), shops & robberies, safehouses & saving,
   stats, Swarmgram social posts, interaction prompts. Owner: Story agent. See ARCHITECTURE.md (v4). */
(function () {
  'use strict';
  var G = window.Game;
  var SAVE_KEY = 'gtaswarm.save';
  var ROB_AIM_TIME = 3, ROB_BAG_TIME = 4, ROB_COOLDOWN = 180; // seconds (3 min real time ~ the shop restocks)
  var CONTACT_R = 2.6, DOOR_R = 3.2;

  function S() { return G.state; }
  function P() { return G.state.player; }
  function emit(n, d) { if (G.emit) G.emit(n, d); }
  function feed(t) { emit('killFeed', { text: t }); }
  function rand(a, b) { return a + Math.random() * (b - a); }
  function pick(a) { return a[(Math.random() * a.length) | 0]; }
  function d2(ax, az, bx, bz) { var x = ax - bx, z = az - bz; return x * x + z * z; }
  function now() { return S().time || 0; }
  function onFoot() { var p = P(); return p && !p.vehicle && p.alive !== false; }
  function wanted() { return (P() && P().wanted) || 0; }
  function setWanted(l) { if (G.setWanted) G.setWanted(l); else P().wanted = l; }
  function addMoney(n) { if (G.addMoney) G.addMoney(n); else P().money = Math.max(0, (P().money || 0) + n); }
  function curChar() {
    var pl = G.player;
    return (pl && pl.current) || (P() && P().character) || story.lastChar || 'lucia';
  }
  function charName(id) { return id === 'jason' || id === 'jace' ? '傑斯' : id === 'lucia' || id === 'luna' ? '露娜' : (id || '露娜'); }
  var SPEAKER_ZH = { Luna: '露娜', Jace: '傑斯', Marisol: '瑪莉索', 'Big Teo': '大提歐', 'Gator Boy': '鱷魚幫小弟', Nadia: '娜迪雅', Clerk: '店員' };
  function speakerZh(sp) { return SPEAKER_ZH[sp] || sp || ''; }
  function shopName(s) { return (s && (s.nameZh || s.name)) || ''; }
  function houseName(h) { return (h && (h.nameZh || h.name)) || '安全屋'; }
  function worldSize() { return (G.world && G.world.size) || 600; }

  /* ------------------------------------------------------------------ state */
  var story = {
    completed: [], activeMission: null, lockSwitch: false, failed: null, lastChar: 'lucia',
    outfits: { lucia: 1, jason: 1 }, storyComplete: false
  };
  var stats = { missionsDone: 0, robberies: 0, kills: 0, distanceDriven: 0, timePlayed: 0, wantedMax: 0 };

  /* ------------------------------------------------------------------ world helpers */
  function roadPointNear(x, z, minD) {
    var w = G.world, best = null, bd = Infinity, md = (minD || 0) * (minD || 0);
    if (w && w.roads) {
      for (var i = 0; i < w.roads.length; i++) {
        var loop = w.roads[i];
        for (var j = 0; j < loop.length; j++) {
          var q = loop[j], dd = d2(q.x, q.z, x, z);
          if (dd < bd && dd >= md && !(w.isWater && safe(w.isWater, w, q.x, q.z))) { bd = dd; best = q; }
        }
      }
    }
    return best ? { x: best.x, z: best.z } : { x: x, z: z };
  }
  function safe(fn, ctx, a, b) { try { return fn.call(ctx, a, b); } catch (e) { return false; } }
  function zone(type) {
    var zs = G.world && G.world.zones; if (!zs) return null;
    for (var i = 0; i < zs.length; i++) if (zs[i].type === type) return zs[i];
    return null;
  }
  function zoneCenter(z) { return { x: (z.minX + z.maxX) / 2, z: (z.minZ + z.maxZ) / 2 }; }
  function spawnPt() {
    var sp = G.world && G.world.spawnPoints && G.world.spawnPoints.player;
    return sp ? { x: sp.x, z: sp.z } : { x: 0, z: 0 };
  }
  function landIn(type, fbx, fbz) {
    var z = zone(type);
    if (z) { var c = zoneCenter(z); return roadPointNear(c.x, c.z); }
    return roadPointNear(fbx, fbz);
  }
  function isWater(x, z) { var w = G.world; return !!(w && w.isWater && safe(w.isWater, w, x, z)); }
  // water cell close to shore inside a zone (boat spawn / delivery); null if world has no water
  function waterIn(type, nearX, nearZ) {
    var w = G.world; if (!w || !w.isWater) return null;
    var z = zone(type), half = worldSize() / 2;
    var minX = z ? z.minX : -half, maxX = z ? z.maxX : half, minZ = z ? z.minZ : -half, maxZ = z ? z.maxZ : half;
    var step = Math.max(3, Math.min(10, (maxX - minX) / 40));
    var c = z ? zoneCenter(z) : { x: nearX || 0, z: nearZ || 0 };
    if (nearX != null) c = { x: nearX, z: nearZ };
    var best = null, bd = Infinity;
    for (var x = minX; x <= maxX; x += step) {
      for (var zz = minZ; zz <= maxZ; zz += step) {
        if (!isWater(x, zz)) continue;
        if (!isWater(x + 4, zz) || !isWater(x - 4, zz) || !isWater(x, zz + 4) || !isWater(x, zz - 4)) continue; // open enough
        var shore = !isWater(x + 10, zz) || !isWater(x - 10, zz) || !isWater(x, zz + 10) || !isWater(x, zz - 10);
        if (!shore) continue;
        var dd = d2(x, zz, c.x, c.z);
        if (dd < bd) { bd = dd; best = { x: x, z: zz }; }
      }
    }
    return best;
  }
  function openWaterFar(fromX, fromZ, minDist) {
    var w = G.world; if (!w || !w.isWater) return null;
    var half = worldSize() / 2, best = null, bd = -Infinity, step = worldSize() / 45;
    for (var x = -half; x <= half; x += step) for (var z = -half; z <= half; z += step) {
      if (!isWater(x, z) || !isWater(x + 6, z) || !isWater(x - 6, z) || !isWater(x, z + 6) || !isWater(x, z - 6)) continue;
      var dd = d2(x, z, fromX, fromZ);
      if (dd < minDist * minDist) continue;
      var score = -Math.abs(Math.sqrt(dd) - minDist * 1.4);
      if (score > bd) { bd = score; best = { x: x, z: z }; }
    }
    return best;
  }

  /* ------------------------------------------------------------------ shops & safehouses */
  var shops = [], houses = [], fallbackMade = false, worldShopsRef = null, worldHousesRef = null;
  var SHOP_INFO = {
    convenience: { label: 'S', color: '#4be3a0', buy: '買零食 $10', rob: true },
    gas: { label: 'S', color: '#ffb347', buy: '買零食 $10', rob: true },
    gun: { label: 'A', color: '#ff5a5a', buy: '補滿彈藥 $200', rob: false },
    clothes: { label: 'C', color: '#c77dff', buy: '換新衣服 $100', rob: true },
    bank: { label: '$', color: '#5ad1ff', buy: '', rob: false }
  };
  function buildShops() {
    var ws = G.world && G.world.shops;
    if (ws && ws.length) {
      if (ws === worldShopsRef && shops.length === ws.length) return;
      clearClerks(); worldShopsRef = ws; shops = [];
      for (var i = 0; i < ws.length; i++) shops.push(mkShop(ws[i]));
    } else if (!fallbackMade) {
      fallbackMade = true; clearClerks(); shops = [];
      var sp = spawnPt(), types = ['convenience', 'gun', 'clothes', 'gas'];
      for (var k = 0; k < types.length; k++) {
        var a = k * 1.7 + 0.6, r = 45 + k * 25, q = roadPointNear(sp.x + Math.sin(a) * r, sp.z + Math.cos(a) * r);
        var door = { x: q.x + 6, z: q.z };
        shops.push(mkShop({ id: 'fb_' + types[k], type: types[k], name: ['24/7 Mart', 'Ammu-Swarm', 'Threads & Co', 'Gas-N-Go'][k],
          nameZh: ['24H 超商', '槍械行', '服飾店', '加油站'][k], door: door, counter: { x: door.x + 1.5, z: door.z, yaw: -Math.PI / 2 } }));
      }
    }
  }
  function mkShop(s) {
    var c = s.counter || { x: s.door.x, z: s.door.z, yaw: 0 };
    return { def: s, type: s.type, name: s.name || s.type, nameZh: s.nameZh || '', door: s.door, counter: c,
      clerk: null, clerkDeadAt: 0, cooldownUntil: 0, handsT: 0 };
  }
  function buildHouses() {
    var wh = G.world && G.world.safehouses;
    if (wh && wh.length) {
      if (wh === worldHousesRef && houses.length === wh.length) return;
      worldHousesRef = wh; houses = wh.map(function (h) { return { def: h, id: h.id, name: h.name || 'Safehouse', nameZh: h.nameZh || '', door: h.door, owner: h.owner || 'both' }; });
    } else if (!houses.length) {
      var sp = spawnPt(), q = roadPointNear(sp.x + 25, sp.z + 20), q2 = roadPointNear(sp.x - 60, sp.z - 40);
      houses = [{ id: 'fb_lucia', name: "Luna's Apartment", nameZh: '露娜的公寓', door: { x: q.x + 5, z: q.z }, owner: 'lucia' },
        { id: 'fb_jason', name: "Jace's Trailer", nameZh: '傑斯的拖車屋', door: { x: q2.x + 5, z: q2.z }, owner: 'jason' }];
    }
  }
  function houseFor(who) {
    for (var i = 0; i < houses.length; i++) if (houses[i].owner === who) return houses[i];
    for (i = 0; i < houses.length; i++) if (houses[i].owner === 'both') return houses[i];
    return houses[0] || { door: spawnPt(), name: 'Safehouse', nameZh: '安全屋', owner: 'both' };
  }
  function shopOfType(t) {
    for (var i = 0; i < shops.length; i++) if (shops[i].type === t) return shops[i];
    return shops[0] || null;
  }

  /* ------------------------------------------------------------------ peds (clerks, gang, crew) */
  function removePed(p) {
    if (!p) return;
    if (G.scene && p.mesh) G.scene.remove(p.mesh);
    var arr = S().peds || [], i = arr.indexOf(p); if (i >= 0) arr.splice(i, 1);
  }
  function pedPresent(p) { return p && (S().peds || []).indexOf(p) >= 0; }
  function spawnPed(x, z) {
    if (!G.ai || !G.ai.spawnPed) return null;
    try { return G.ai.spawnPed(x, z, false); } catch (e) { return null; }
  }
  function clearClerks() { for (var i = 0; i < shops.length; i++) { if (shops[i].clerk && shops[i].clerk.alive) removePed(shops[i].clerk); shops[i].clerk = null; } }
  function pinPed(p, x, z, faceX, faceZ) {
    p.pos.x = x; p.pos.z = z; p.state = 'walk'; p.fleeT = 0; p.panic = false; p.mode = 'chat'; p.idle = 1e9;
    p.cx = faceX; p.cz = faceZ; if (p.look) p.look.phone = false;
    if (p.mesh) p.mesh.position.set(x, 0, z);
  }
  function handsUp(p) {
    var u = p && p.mesh && p.mesh.userData; if (!u || !u.armL) return;
    u.armL.rotation.x = -2.9; u.armR.rotation.x = -2.9; u.armL.rotation.z = 0.25; u.armR.rotation.z = -0.25;
  }
  function updateClerks(dt) {
    var pp = P().pos;
    for (var i = 0; i < shops.length; i++) {
      var s = shops[i], c = s.counter, near = d2(pp.x, pp.z, c.x, c.z) < 80 * 80;
      var fx = c.x + Math.sin(c.yaw || 0) * 3, fz = c.z + Math.cos(c.yaw || 0) * 3;
      if (s.clerk && !pedPresent(s.clerk)) s.clerk = null;
      if (s.clerk && !s.clerk.alive) {
        if (!s.clerkDeadAt) s.clerkDeadAt = now();
        if (now() - s.clerkDeadAt > 20 && now() > s.cooldownUntil - ROB_COOLDOWN + 25) { s.clerk = null; }
      }
      if (!s.clerk && near && d2(pp.x, pp.z, c.x, c.z) > 9) { // don't pop in right in front of the player
        var p = spawnPed(c.x, c.z);
        if (p) { p.role = 'clerk'; p.shop = s.def && s.def.id; s.clerk = p; s.clerkDeadAt = 0; pinPed(p, c.x, c.z, fx, fz); }
      }
      if (s.clerk && s.clerk.alive) {
        pinPed(s.clerk, c.x, c.z, fx, fz);
        if (s.handsT > 0) { s.handsT -= dt; s.clerk.cx = pp.x; s.clerk.cz = pp.z; handsUp(s.clerk); }
      }
    }
  }

  var gang = [], crew = [];
  function spawnGang(n, cx, cz, r) {
    for (var i = 0; i < n; i++) {
      var a = i / n * 6.283 + rand(-0.3, 0.3), rr = r * rand(0.7, 1.2);
      var x = cx + Math.sin(a) * rr, z = cz + Math.cos(a) * rr;
      if (isWater(x, z)) { x = cx + Math.sin(a) * 3; z = cz + Math.cos(a) * 3; }
      var p = spawnPed(x, z); if (!p) continue;
      p.role = 'gang'; p.hp = 60; p.shootT = rand(1.5, 3); p.isGang = true;
      tintPed(p, 0x2a8a3a);
      (function (ped) {
        var orig = ped.takeHit;
        ped.takeHit = function (dmg, src) {
          var w0 = wanted();
          orig.call(ped, dmg, src);
          if (!ped.alive) { setWanted(w0); feed('幫派分子倒下了'); }
          else { ped.state = 'walk'; ped.fleeT = 0; }
        };
      })(p);
      gang.push(p);
    }
  }
  function tintPed(p, hex) {
    // swap shirt-ish material on this ped only (clone so shared materials are untouched)
    if (!p.mesh || !p.mesh.traverse || !p.look || p.look.shirt == null) return;
    p.mesh.traverse(function (o) {
      if (!o.isMesh || !o.material || Array.isArray(o.material) || !o.material.color) return;
      if (o.material.color.getHex() === p.look.shirt) { o.material = o.material.clone(); o.material.color.setHex(hex); }
    });
  }
  var tracer = null, tracerT = 0;
  function showTracer(a, b) {
    if (!window.THREE || !G.scene) return;
    if (!tracer) {
      var g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0], 3));
      tracer = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.9, fog: false }));
      tracer.frustumCulled = false; G.scene.add(tracer);
    }
    var at = tracer.geometry.attributes.position;
    at.setXYZ(0, a.x, 1.4, a.z); at.setXYZ(1, b.x + rand(-0.6, 0.6), 1.2, b.z + rand(-0.6, 0.6)); at.needsUpdate = true;
    tracer.visible = true; tracerT = 0.06;
  }
  function updateGang(dt) {
    if (tracer) { tracerT -= dt; if (tracerT <= 0) tracer.visible = false; }
    var pp = P().pos, alive = P().alive !== false;
    for (var i = gang.length - 1; i >= 0; i--) {
      var g = gang[i];
      if (!pedPresent(g)) { gang.splice(i, 1); continue; }
      if (!g.alive) continue;
      var dx = pp.x - g.pos.x, dz = pp.z - g.pos.z, d = Math.sqrt(dx * dx + dz * dz) || 1;
      g.state = 'walk'; g.fleeT = 0; g.panic = false; g.mode = 'chat'; g.idle = 1e9; g.cx = pp.x; g.cz = pp.z;
      if (d > 10 && d < 90) {
        var sp = 3.2 * dt;
        g.pos.x += dx / d * sp; g.pos.z += dz / d * sp;
        if (G.world && G.world.collide) {
          var h = null; try { h = G.world.collide(g.pos.x, g.pos.z, 0.4); } catch (e) {}
          if (h && typeof h.pen === 'number') { g.pos.x += h.nx * h.pen; g.pos.z += h.nz * h.pen; }
        }
        g.mesh.position.set(g.pos.x, 0, g.pos.z);
      }
      g.shootT -= dt;
      if (g.shootT <= 0 && alive && d < 38) {
        g.shootT = rand(1.1, 2.3);
        showTracer(g.pos, pp);
        emit('npcShot', { pos: g.pos, target: 'player' });
        var chance = 0.18 + 0.4 * (1 - d / 40) * (P().vehicle ? 0.6 : 1);
        if (Math.random() < chance && G.damagePlayer) G.damagePlayer(Math.round(rand(5, 9)), 'gang');
      }
    }
  }
  function gangAlive() { var n = 0; for (var i = 0; i < gang.length; i++) if (gang[i].alive && pedPresent(gang[i])) n++; return n; }
  function clearGang() { for (var i = 0; i < gang.length; i++) if (gang[i].alive) removePed(gang[i]); gang.length = 0; }
  function spawnCrew(x, z) {
    var cols = [0xd94f70, 0x3a6fd9];
    for (var i = 0; i < 2; i++) {
      var p = spawnPed(x + (i ? 1.2 : -1.2), z + 1); if (!p) continue;
      p.role = 'crew'; tintPed(p, cols[i]); pinPed(p, p.pos.x, p.pos.z, x, z); crew.push(p);
    }
  }
  function updateCrew() {
    for (var i = crew.length - 1; i >= 0; i--) {
      var c = crew[i]; if (!pedPresent(c) || !c.alive) { crew.splice(i, 1); continue; }
      pinPed(c, c.pos.x, c.pos.z, P().pos.x, P().pos.z);
    }
  }
  function clearCrew() { for (var i = 0; i < crew.length; i++) if (crew[i].alive) removePed(crew[i]); crew.length = 0; }

  /* ------------------------------------------------------------------ vehicles */
  function hasType(t) {
    if (t === 'boat') return !!(G.vehicle && G.vehicle.isBoat);
    return true;
  }
  function spawnVeh(type, x, z, yaw, fallback) {
    if (!G.vehicle || !G.vehicle.spawn) return null;
    if (!hasType(type)) type = fallback || 'sports';
    try { var v = G.vehicle.spawn(type, x, z, yaw || 0, {}); if (v) v.storyOwned = true; return v; } catch (e) { return null; }
  }
  function removeVeh(v) {
    if (!v || v.driver === 'player') return;
    if (G.scene && v.mesh) G.scene.remove(v.mesh);
    var arr = S().vehicles || [], i = arr.indexOf(v); if (i >= 0) arr.splice(i, 1);
    v._aiRemoved = true; v.dead = true;
  }
  function inVeh(v) { return v && P().vehicle === v; }
  function isBoatVeh(v) {
    if (!v) return false;
    if (G.vehicle && G.vehicle.isBoat) { try { return !!G.vehicle.isBoat(v.type); } catch (e) {} }
    return v.type === 'boat';
  }

  /* ------------------------------------------------------------------ markers (beams) */
  var beams = {};
  function makeBeam(color) {
    if (!window.THREE || !G.scene) return null;
    var T = THREE, g = new T.Group();
    var mat = new T.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.32, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, fog: false });
    var beam = new T.Mesh(new T.CylinderGeometry(1.6, 1.6, 80, 18, 1, true), mat); beam.position.y = 40;
    var core = new T.Mesh(new T.CylinderGeometry(0.35, 0.35, 80, 8, 1, true),
      new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, blending: T.AdditiveBlending, depthWrite: false, fog: false }));
    core.position.y = 40;
    var rmat = new T.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.65, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, fog: false });
    var ring = new T.Mesh(new T.RingGeometry(2.2, 3, 36), rmat); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.15;
    g.add(beam); g.add(core); g.add(ring);
    g.userData = { beam: beam, ring: ring, mats: [mat, rmat] };
    g.visible = false; G.scene.add(g);
    return g;
  }
  function setBeam(name, pos, color, scale) {
    var b = beams[name];
    if (!pos) { if (b) b.visible = false; return; }
    if (!b) b = beams[name] = makeBeam(color);
    if (!b) return;
    b.visible = true; b.position.set(pos.x, (G.world && G.world.groundHeight ? (safe(G.world.groundHeight, G.world, pos.x, pos.z) || 0) : 0), pos.z);
    var m = b.userData.mats; if (m[0].color.getHex() !== color) { m[0].color.setHex(color); m[1].color.setHex(color); }
    var sc = (scale || 1) * (1 + Math.sin(now() * 4) * 0.08); b.userData.ring.scale.set(sc, sc, sc);
    b.rotation.y += 0.02;
  }

  /* ------------------------------------------------------------------ social */
  var HANDLES = {
    lucia: ['露娜', '@lucia.unbothered'], jason: ['傑斯', '@jaybird_solara'], news: ['索拉拉即時新聞', '@solaralive'],
    cops: ['警局快訊', '@solara_pd'], local: ['沼澤史蒂夫', '@gatorsteve99'], influ: ['凱拉Vibes', '@kaylavibezzz'],
    marina: ['瑪莉索', '@dockqueen_mari'], teo: ['大提歐', '@teo_bayou'], nadia: ['娜迪雅', '@nadia.numbers']
  };
  function post(who, text, tag) {
    var h = HANDLES[who] || [who, '@' + String(who).toLowerCase()];
    var p = { author: h[0], handle: h[1], text: text, likes: Math.floor(rand(40, 9000)), tag: tag || 'story', time: now() };
    emit('socialPost', p);
    return p;
  }
  var ROB_CAPTIONS = [
    ['local', '剛看到有人面不改色搶了{s}。店員還問他要不要收據'],
    ['influ', '我去{s}買燕麥拿鐵結果變成犯罪紀錄片。記得按讚訂閱看第二集'],
    ['news', '快訊：{s}發生持槍搶案，嫌犯攜走約 ${a} 逃逸。警方呼籲民眾別拍了，趕快報案'],
    ['local', '{s}又被搶了哈哈。現在那台冰沙機的刺激程度都比我的人生高']
  ];
  var DRAMA = [
    ['lucia', '有人吃掉我剩下的餡餅。有鑰匙的只有兩個人。#信任危機'],
    ['jason', '提醒一下：沼澤不是什麼「氛圍」，是會咬人的地方'],
    ['lucia', '新指甲，一樣的計畫。敬請期待'],
    ['jason', '有人說我的卡車「聞起來像釣具店」。沒錯，它本來就是釣具店'],
    ['influ', '凌晨三點在加油站看到一對情侶為了地圖吵架。索拉拉真是不夜城'],
    ['local', '我家泳池又有鱷魚了。我叫牠凱文。凱文都不付房租'],
    ['cops', '提醒：高速快艇追逐不但違法，還會傷害海牛。'],
    ['lucia', '傑斯說他什麼都有「門路」。那個門路永遠叫瑞克'],
    ['jason', '露娜側邊停贓車停得比我停自己的車還好。真替我們感到驕傲']
  ];

  /* ------------------------------------------------------------------ dialogue */
  var dlgQueue = [], dlgT = 0;
  function say(lines) {
    for (var i = 0; i < lines.length; i++) dlgQueue.push({ speaker: lines[i][0], speakerName: speakerZh(lines[i][0]), text: lines[i][1], dur: Math.max(2.6, Math.min(6, lines[i][1].length / 15)) });
  }
  function updateDialogue(dt) {
    var st = S();
    if (st.storyDialogue && dlgT > 0) { dlgT -= dt; if (dlgT > 0) return; }
    if (dlgQueue.length) {
      var l = dlgQueue.shift(); dlgT = l.dur;
      st.storyDialogue = { speaker: l.speaker, speakerName: l.speakerName, text: l.text, until: now() + l.dur };
      emit('storyDialogue', { speaker: l.speaker, speakerName: l.speakerName, text: l.text, duration: l.dur });
    } else if (st.storyDialogue) { st.storyDialogue = null; emit('storyDialogue', { speaker: '', speakerName: '', text: '', clear: true }); }
  }
  function banner(title, text, color) {
    S().storyBanner = { title: title, text: text || '', color: color || '#ffd23c', until: now() + 3.5 };
    emit('storyBanner', { title: title, text: text || '', color: color || '#ffd23c' });
    feed(title + (text ? ' - ' + text : ''));
  }

  /* ------------------------------------------------------------------ missions */
  // Each step: {label, type, pos(ctx)->{x,z}|null, r, enter(ctx), check(ctx,dt)->bool, info(ctx)->string, fail(ctx)->reason|null}
  function reach(r, needFoot) { return function (c) { var t = c.target; if (!t) return true; return (!needFoot || onFoot()) && d2(P().pos.x, P().pos.z, t.x, t.z) < r * r; }; }
  function distInfo(c) { var t = c.target; return t ? Math.round(Math.sqrt(d2(P().pos.x, P().pos.z, t.x, t.z))) + ' m' : ''; }
  function vehDead(c) { var v = c.data.mv; return v && (v.dead || v.hp <= 0) ? (c.data.mvName || '載具') + '被毀了' : null; }
  function holdStep(label, secs, r, posFn, extra) {
    return {
      label: label, type: 'hold', r: r, pos: posFn,
      enter: function (c) { c.data.hold = 0; },
      check: function (c, dt) {
        var t = c.target, inside = t && onFoot() && d2(P().pos.x, P().pos.z, t.x, t.z) < r * r;
        c.data.hold = inside ? c.data.hold + dt : Math.max(0, c.data.hold - dt * 2);
        if (extra) extra(c, inside);
        return c.data.hold >= secs;
      },
      info: function (c) { return c.data.hold > 0 ? Math.round(c.data.hold / secs * 100) + '%' : distInfo(c); }
    };
  }
  function bankPos() {
    var w = G.world;
    if (w && w.bank && w.bank.x != null) return { x: w.bank.x, z: w.bank.z };
    if (w && w.bank && w.bank.door) return { x: w.bank.door.x, z: w.bank.door.z };
    var b = shopOfType('bank'); if (b && b.type === 'bank') return { x: b.door.x, z: b.door.z };
    var z = zone('city'); if (z) { var c = zoneCenter(z); var q = roadPointNear(c.x + 20, c.z + 20); return { x: q.x + 4, z: q.z }; }
    var sp = spawnPt(), r = roadPointNear(sp.x + 110, sp.z - 60); return { x: r.x + 4, z: r.z };
  }

  var MISSIONS = [
    { id: 'fresh_start', title: '全新開始', contact: 'lucia', reward: 300,
      intro: [['Luna', '關了六個月，我出來第一件想要的事，是冷氣。'], ['Jace', '我幫妳找了台車跟一張沙發。沙發可以討價還價。'], ['Luna', '送我回家就好，傑斯。']],
      outro: [['Jace', '歡迎來到蜂群之家。小心那隻鸚鵡，牠會咬人。'], ['Luna', '當然會。']],
      steps: [
        { label: '上傑斯留給妳的車', type: 'vehicle',
          enter: function (c) {
            var pp = P().pos, q = roadPointNear(pp.x + 6, pp.z + 6);
            c.data.mv = spawnVeh('convertible', q.x, q.z, 0, 'sedan'); c.data.mvName = '車';
          },
          pos: function (c) { return c.data.mv ? c.data.mv.pos : null; },
          check: function (c) { return !c.data.mv || inVeh(c.data.mv) || !!P().vehicle; }, fail: vehDead },
        { label: '開去安全屋', type: 'goto', r: 7, pos: function () { return houseFor('lucia').door; }, check: reach(7), info: distInfo,
          enter: function () { say([['Jace', '那地方在水邊。別撞到會呼吸的東西。']]); } },
        { label: '走到前門', type: 'goto', r: 2.6, pos: function () { return houseFor('lucia').door; }, check: reach(2.6, true), info: distInfo }
      ] },
    { id: 'corner_store', title: '街角商店', contact: 'jason', reward: 400,
      intro: [['Jace', '房租到期了，房東不收好心情。'], ['Luna', '所以我們得動點腦筋。'], ['Jace', '街角那間店。瞄準、保持冷靜，沒人會受傷。']],
      outro: [['Luna', '那店員還說「祝你有美好的一天」。我覺得我會的。'], ['Jace', '房租：搞定。尊嚴：待處理。']],
      steps: [
        { label: '前往便利商店', type: 'goto', r: 6, pos: function () { var s = shopOfType('convenience'); return s ? s.door : null; }, check: reach(6), info: distInfo },
        { label: '搶劫店員：瞄準他們（按住右鍵）', type: 'rob',
          pos: function () { var s = shopOfType('convenience'); return s ? s.counter : null; },
          enter: function (c) { c.data.robbed = false; c.data.shop = shopOfType('convenience'); if (c.data.shop) c.data.shop.cooldownUntil = 0; },
          check: function (c) { return c.data.robbed; },
          info: function () { var r = S().robbery; return r ? (r.phase === 'bag' ? '裝錢中 ' + Math.round(r.progress * 100) + '%' : '威嚇中 ' + Math.round(r.aim * 100) + '%') : '瞄準店員'; } },
        { label: '甩掉警察', type: 'escape', pos: function () { return null; }, check: function () { return wanted() === 0; },
          enter: function () { say([['Luna', '警笛聲。開車別手軟。']]); } }
      ] },
    { id: 'marina_run', title: '碼頭飛車', contact: 'lucia', reward: 800,
      intro: [['Marisol', '有個富家少爺又把快艇沒鎖就丟在我的碼頭了。'], ['Luna', '所以妳想讓它消失。'], ['Marisol', '我要它出現在買家的碼頭。消失只是附贈。']],
      outro: [['Marisol', '交貨乾淨俐落。我喜歡妳，露娜。'], ['Luna', '大家最後都會喜歡我。']],
      steps: [
        { label: '前往遊艇碼頭', type: 'goto', r: 22,
          enter: function (c) {
            var mz = zone('marina'), w = mz ? waterIn('marina') : null, sp;
            if (!w) { var lc = landIn('marina', spawnPt().x + 150, spawnPt().z + 80); w = { x: lc.x, z: lc.z }; c.data.boatType = 'sports'; }
            else c.data.boatType = 'boat';
            c.data.boatAt = w;
            sp = spawnVeh(c.data.boatType, w.x, w.z, rand(0, 6.28), 'sports'); c.data.mv = sp; c.data.mvName = c.data.boatType === 'boat' ? '船' : '車';
          },
          pos: function (c) { return c.data.mv ? c.data.mv.pos : c.data.boatAt; }, check: reach(22), info: distInfo, fail: vehDead },
        { label: '偷走那艘快艇', type: 'vehicle', pos: function (c) { return c.data.mv ? c.data.mv.pos : null; },
          check: function (c) { return inVeh(c.data.mv); }, fail: vehDead,
          enter: function () { say([['Marisol', '鑰匙還插著。有錢人啊，真是的。']]); } },
        { label: '把它送到買家的碼頭', type: 'deliver', r: 12,
          enter: function (c) {
            var from = c.data.mv ? c.data.mv.pos : P().pos, dst = null;
            if (isBoatVeh(c.data.mv)) dst = waterIn('swamp') || waterIn('beach') || openWaterFar(from.x, from.z, 140);
            if (!dst) { var q = roadPointNear(from.x - 160, from.z + 60, 0); dst = { x: q.x, z: q.z }; }
            c.data.dst = dst;
          },
          pos: function (c) { return c.data.dst; },
          check: function (c) { var t = c.data.dst; return inVeh(c.data.mv) && d2(P().pos.x, P().pos.z, t.x, t.z) < 144; },
          info: function (c) { return inVeh(c.data.mv) ? distInfo(c) : '回到船上！'; }, fail: vehDead }
      ] },
    { id: 'swamp_deal', title: '沼澤交易', contact: 'jason', reward: 1000,
      intro: [['Big Teo', '把錢帶到我的小屋來。一個人來。順便帶點零食。'], ['Jace', '提歐，為什麼我覺得這是個圈套？'], ['Big Teo', '因為你疑心病太重啦，老兄。']],
      outro: [['Jace', '提歐把我們賣給鱷魚幫了。真可愛。'], ['Luna', '那他就欠我們。還要加利息。']],
      steps: [
        { label: '開車前往沼澤小屋', type: 'goto', r: 10,
          enter: function (c) { var sp = spawnPt(); c.data.shack = landIn('swamp', sp.x - 170, sp.z + 150); },
          pos: function (c) { return c.data.shack; }, check: reach(10), info: distInfo },
        { label: '撐過埋伏：幹掉鱷魚幫', type: 'kill',
          enter: function (c) {
            say([['Gator Boy', '提歐說嗨！'], ['Jace', '他當然會。趴下！']]);
            spawnGang(5, c.data.shack.x, c.data.shack.z, 24);
            c.data.started = now();
          },
          pos: function () { for (var i = 0; i < gang.length; i++) if (gang[i].alive) return gang[i].pos; return null; },
          check: function (c) { return now() - c.data.started > 1 && gangAlive() === 0; },
          info: function () { return '剩 ' + gangAlive() + ' 人'; } },
        { label: '離開沼澤', type: 'escape', r: 1,
          pos: function () { return null; },
          check: function (c) { return d2(P().pos.x, P().pos.z, c.data.shack.x, c.data.shack.z) > 110 * 110; },
          info: function (c) { return '還要 ' + Math.max(0, Math.round(110 - Math.sqrt(d2(P().pos.x, P().pos.z, c.data.shack.x, c.data.shack.z)))) + ' 公尺'; } }
      ] },
    { id: 'get_the_bike', title: '搞台重機', contact: 'lucia', reward: 900,
      intro: [['Luna', '我們需要又快又小的東西。能在車縫間鑽的那種。'], ['Jace', '汽車旅館外面有台重機。車主欠大家錢。'], ['Luna', '那他不會想念它的。']],
      outro: [['Jace', '妳騎得像這條路欠妳錢一樣。'], ['Luna', '它本來就欠。']],
      steps: [
        { label: '偷走那台重機', type: 'vehicle',
          enter: function (c) {
            var pp = P().pos, a = rand(0, 6.28), q = roadPointNear(pp.x + Math.sin(a) * 140, pp.z + Math.cos(a) * 140, 60);
            c.data.mv = spawnVeh('motorbike', q.x, q.z, rand(0, 6.28), 'sports'); c.data.mvName = '重機';
          },
          pos: function (c) { return c.data.mv ? c.data.mv.pos : null; }, check: function (c) { return !c.data.mv || inVeh(c.data.mv); }, info: distInfo, fail: vehDead },
        { label: '甩掉警察', type: 'escape',
          enter: function () { setWanted(Math.max(wanted(), 2)); say([['Luna', '警報響了！誰會在重機上裝警報啊？！']]); },
          pos: function () { return null; }, check: function () { return wanted() === 0; }, fail: vehDead },
        { label: '把重機騎回安全屋', type: 'deliver', r: 8, pos: function () { return houseFor('lucia').door; },
          check: function (c) { var t = c.target; return (!c.data.mv || inVeh(c.data.mv)) && d2(P().pos.x, P().pos.z, t.x, t.z) < 64; },
          info: function (c) { return c.data.mv && !inVeh(c.data.mv) ? '回到重機上！' : distInfo(c); }, fail: vehDead }
      ] },
    { id: 'inside_job', title: '內應', contact: 'jason', reward: 700,
      intro: [['Nadia', '索拉拉聯邦銀行。金庫三週後升級。機會就是現在。'], ['Jace', '妳需要什麼？'], ['Nadia', '大廳的照片。裝得像觀光客，別裝得像你自己。']],
      outro: [['Nadia', '監視器、警衛、比我還老的金庫門。這案子能做。'], ['Luna', '那就幹票大的。']],
      steps: [
        { label: '前往銀行', type: 'goto', r: 12, pos: function (c) { return c.data.bank || (c.data.bank = bankPos()); }, check: reach(12), info: distInfo },
        holdStep('拍照：站在標記內用手機拍攝（5 秒）', 5, 2.6,
          function (c) { var b = c.data.bank || (c.data.bank = bankPos()); return { x: b.x + 3, z: b.z + 2 }; },
          function (c, inside) { if (inside && !c.data.snap && c.data.hold > 4.5) { c.data.snap = true; emit('photoTaken', { pos: P().pos }); } }),
        { label: '把照片帶給露娜', type: 'goto', r: 3, pos: function () { return houseFor('lucia').door; }, check: reach(3, true), info: distInfo,
          enter: function () { say([['Jace', '拍到了。沒人多看我一眼。']]); } }
      ],
      fail: function (c) { return c.step <= 1 && wanted() > 0 ? '你引起了銀行的注意' : null; } },
    { id: 'big_score', title: '大案子', contact: 'lucia', reward: 5000, switchMission: true,
      intro: [['Luna', '人馬在倉庫集合。傑斯開車，我負責講話。'], ['Jace', '妳總是在講話。'], ['Luna', '而且每次都有用。']],
      outro: [['Jace', '我們辦到了。我們真的辦到了。'], ['Luna', '別大聲說出來。永遠別。']],
      steps: [
        { label: '到倉庫與夥伴會合', type: 'goto', r: 8,
          enter: function (c) { var sp = spawnPt(); c.data.ware = landIn('industrial', sp.x + 90, sp.z - 140); spawnCrew(c.data.ware.x + 3, c.data.ware.z + 3); },
          pos: function (c) { return c.data.ware; }, check: reach(8), info: distInfo },
        { label: '切換到另一位角色（按 C）', type: 'switch',
          enter: function (c) {
            c.data.from = curChar(); story.lockSwitch = false; story.allowSwitch = true;
            say([['Luna', '換你了，傑斯。把廂型車開過來，去搞定金庫。'], ['Jace', '換我上場。']]);
          },
          pos: function () { return null; }, check: function (c) { return c.data.switched; },
          info: function (c) { return '按 C 切換成' + charName(c.data.from === 'jason' ? 'lucia' : 'jason'); },
          leave: function () { story.lockSwitch = true; story.allowSwitch = false; } },
        holdStep('搬空金庫的現金（停留 3 秒）', 3, 3, function (c) { return c.data.bank || (c.data.bank = bankPos()); }),
        { label: '逃亡：甩掉四星通緝', type: 'escape',
          enter: function (c) { clearCrew(); setWanted(4); c.data.bagged = true; post('news', '現場直擊：索拉拉聯邦銀行光天化日遭搶。直升機盤旋市中心上空，請民眾待在室內。', 'heist'); say([['Jace', '袋子好重。條子更重。抓穩了！']]); },
          pos: function () { return null; }, check: function () { return wanted() === 0; } },
        { label: '把現金藏進安全屋', type: 'goto', r: 4, pos: function () { return houseFor(curChar()).door; }, check: reach(4), info: distInfo }
      ] },
    { id: 'finale', title: '索拉拉日出', contact: 'jason', reward: 10000,
      intro: [['Big Teo', '聽說你們兩個發財了。鱷魚幫要分一杯羹。'], ['Jace', '又是提歐。海灘見，我們了結這件事。'], ['Luna', '然後我們就走。這次是真的。']],
      outro: [['Luna', '太陽要升起來了。沒人在追我們。'], ['Jace', '感覺好怪。'], ['Luna', '習慣吧。歡迎來到我們的下半輩子。']],
      steps: [
        { label: '開車前往海灘決戰', type: 'goto', r: 12,
          enter: function (c) { var sp = spawnPt(); c.data.beach = landIn('beach', sp.x + worldSize() * 0.4, sp.z); }, pos: function (c) { return c.data.beach; }, check: reach(12), info: distInfo },
        { label: '解決提歐的人馬', type: 'kill',
          enter: function (c) { say([['Big Teo', '沒什麼個人恩怨啦，老兄！'], ['Luna', '全都是個人恩怨。']]); spawnGang(7, c.data.beach.x, c.data.beach.z, 26); c.data.started = now(); },
          pos: function () { for (var i = 0; i < gang.length; i++) if (gang[i].alive) return gang[i].pos; return null; },
          check: function (c) { return now() - c.data.started > 1 && gangAlive() === 0; }, info: function () { return '剩 ' + gangAlive() + ' 人'; } },
        { label: '上逃亡用的船', type: 'vehicle',
          enter: function (c) {
            if (wanted() < 2) setWanted(2);
            var b = c.data.beach, w = waterIn('beach', b.x, b.z) || waterIn('marina', b.x, b.z);
            if (w) c.data.mv = spawnVeh('boat', w.x, w.z, 0, 'sports');
            if (!w || !c.data.mv) { var q = roadPointNear(b.x + 10, b.z + 10); c.data.mv = spawnVeh('sports', q.x, q.z, 0); }
            c.data.mvName = '逃脫載具';
          },
          pos: function (c) { return c.data.mv ? c.data.mv.pos : null; }, check: function (c) { return !c.data.mv || inVeh(c.data.mv); }, info: distInfo, fail: vehDead },
        { label: '駛向日出', type: 'deliver', r: 15,
          enter: function (c) {
            var f = c.data.mv ? c.data.mv.pos : P().pos, dst = isBoatVeh(c.data.mv) ? openWaterFar(f.x, f.z, 120) : null;
            if (!dst) { var q = roadPointNear(f.x + 150, f.z - 120, 100); dst = q; }
            c.data.dst = dst;
          },
          pos: function (c) { return c.data.dst; }, check: function (c) { var t = c.data.dst; return wanted() <= 2 && d2(P().pos.x, P().pos.z, t.x, t.z) < 225; },
          info: function (c) { return wanted() > 2 ? '先降低通緝等級' : distInfo(c); }, fail: vehDead }
      ] }
  ];
  var BY_ID = {}; MISSIONS.forEach(function (m, i) { m.index = i; BY_ID[m.id] = m; });

  var run = null; // {def, step, data, target, t}
  var objV = null, pendingFail = null, retryUntil = 0, markerCooldown = 0;
  function getObjVec() { if (!objV) objV = window.THREE ? new THREE.Vector3() : { x: 0, y: 0, z: 0, set: function (a, b, c) { this.x = a; this.y = b; this.z = c; return this; } }; return objV; }

  function resolveMission(id) {
    if (typeof id === 'number') return MISSIONS[id - 1] || MISSIONS[id] || null;
    return BY_ID[id] || null;
  }
  function nextMission() { for (var i = 0; i < MISSIONS.length; i++) if (story.completed.indexOf(MISSIONS[i].id) < 0) return MISSIONS[i]; return null; }
  function isAvailable(m) { return m && (story.completed.indexOf(m.id) >= 0 || nextMission() === m); }

  function switchTo(id) {
    var pl = G.player; if (!pl) return false;
    var fns = ['switchCharacter', 'switchTo', 'setCharacter'];
    for (var i = 0; i < fns.length; i++) if (typeof pl[fns[i]] === 'function') { try { pl[fns[i]](id, { force: true }); return true; } catch (e) {} }
    return false;
  }

  function recoverMission(err) {
    if (G.reportError) G.reportError('story:mission', err, '已安全中止異常任務避免卡死');
    else console.error('[story:mission]', err);
    var id = run && run.def ? run.def.id : null;
    var title = run && run.def ? run.def.title : '';
    pendingFail = null; rob = null;
    if (S()) S().robbery = null;
    try { cleanupRun(false); } catch (ce) {
      run = null; story.activeMission = null; story.lockSwitch = false; story.allowSwitch = false;
      if (S()) { S().mission = null; S().objective = null; }
      try { setBeam('obj', null); } catch (be) {}
    }
    markerCooldown = now() + 4;
    if (id) {
      story.failed = { id: id, reason: '已安全中止異常任務避免卡死' };
      retryUntil = now() + 15;
      try { banner('任務異常已中止', title ? (title + ' - 已安全恢復自由行動') : '已安全恢復自由行動', '#ff4455'); } catch (e1) {}
      try { emit('missionFailed', { reason: '已安全中止異常任務避免卡死', id: id, title: title }); } catch (e2) {}
    } else {
      try { feed('已安全中止異常任務避免卡死'); } catch (e3) {}
    }
  }

  function startMission(id) {
    var m = resolveMission(id);
    if (!m) { feed('未知任務'); return false; }
    if (run) { feed('請先完成「' + run.def.title + '」'); return false; }
    if (!isAvailable(m)) { feed('「' + m.title + '」尚未解鎖'); return false; }
    if (wanted() > 0) { feed('先甩掉警察才能接任務'); return false; }
    if (P().alive === false) return false;
    try {
      if (m.contact && curChar() !== m.contact && G.player && G.player.characters) switchTo(m.contact);
      pendingFail = null; story.failed = null; retryUntil = 0;
      run = { def: m, step: -1, data: {}, target: null, t: 0, started: now() };
      story.activeMission = m.id; story.lockSwitch = true; story.allowSwitch = false;
      S().mission = { id: m.id, title: m.title, steps: m.steps.map(function (s) { return { label: s.label, done: false }; }), current: 0, info: '' };
      banner(m.title, '任務開始', '#ff4fa3');
      dlgQueue.length = 0; dlgT = 0;
      say(m.intro || []);
      emit('missionStarted', { id: m.id, title: m.title });
      advance();
      return !!run;
    } catch (err) {
      recoverMission(err);
      return false;
    }
  }
  function advance() {
    if (!run) return;
    try {
      var prev = run.def.steps[run.step];
      if (prev) { if (prev.leave) prev.leave(run); S().mission.steps[run.step].done = true; }
      run.step++; run.t = 0;
      if (run.step >= run.def.steps.length) { passMission(); return; }
      var st = run.def.steps[run.step];
      S().mission.current = run.step;
      if (st.enter) st.enter(run);
      run.target = st.pos ? st.pos(run) : null;
      if (run.step > 0) emit('missionStep', { id: run.def.id, step: run.step, label: st.label });
    } catch (err) {
      recoverMission(err);
    }
  }
  function cleanupRun(passed) {
    try { clearGang(); } catch (e) {}
    try { clearCrew(); } catch (e) {}
    if (run && run.data && run.data.mv && !passed) { try { removeVeh(run.data.mv); } catch (e) {} }
    if (run && run.def && run.def.steps) {
      var st = run.def.steps[run.step];
      if (st && st.leave) { try { st.leave(run); } catch (e) {} }
    }
    run = null; story.activeMission = null; story.lockSwitch = false; story.allowSwitch = false;
    S().mission = null; S().objective = null;
    try { setBeam('obj', null); } catch (e) {}
  }
  function passMission() {
    if (!run) return;
    try {
      var m = run.def, reward = m.reward;
      cleanupRun(true);
      if (story.completed.indexOf(m.id) < 0) story.completed.push(m.id);
      stats.missionsDone++;
      addMoney(reward);
      say(m.outro || []);
      banner('任務完成', m.title + '  +$' + reward, '#ffd23c');
      emit('missionComplete', { reward: reward, id: m.id, title: m.title, story: true });
      var who = m.contact === 'jason' ? 'jason' : 'lucia';
      post(who, pick(['又是平凡的一天，又搞定一件「' + m.title + '」。#索拉拉生活', '今天的事不能說。但我可以確認進行得非常順利。#' + m.id.replace(/_/g, ''),
        '顯化。執行。「' + m.title + '」完成。#蜂群']), 'mission');
      if (m.id === 'finale' && !story.storyComplete) {
        story.storyComplete = true;
        emit('storyComplete', {});
        post('news', '有人目擊兩名神秘人物在日出時乘船離去。警方本週第九次表示「無可奉告」。', 'finale');
        banner('索拉拉蜂群', '故事完結 - 感謝遊玩', '#ff4fa3');
      }
      save(true);
    } catch (err) {
      recoverMission(err);
    }
  }
  function failMission(reason) {
    if (!run) return;
    var id = run.def.id, title = run.def.title;
    cleanupRun(false);
    story.failed = { id: id, reason: reason }; retryUntil = now() + 15; markerCooldown = now() + 4;
    banner('任務失敗', reason, '#ff4455');
    emit('missionFailed', { reason: reason, id: id, title: title });
  }
  function retry() {
    var f = story.failed; if (!f) return false;
    if (P().alive === false) return false;
    return startMission(f.id);
  }
  function abortMission() { if (run) failMission('任務已放棄'); }

  function updateMission(dt) {
    if (!run) return;
    try {
      if (pendingFail) { var r = pendingFail; pendingFail = null; failMission(r); return; }
      var st = run.def.steps[run.step]; if (!st) return;
      run.t += dt;
      var f = (st.fail && st.fail(run)) || (run.def.fail && run.def.fail(run));
      if (f) { failMission(f); return; }
      run.target = st.pos ? st.pos(run) : null;
      if (st.check(run, dt)) { advance(); if (!run) return; st = run.def.steps[run.step]; run.target = st.pos ? st.pos(run) : null; }
      var ms = S().mission; if (ms) ms.info = st.info ? st.info(run) : '';
      var t = run.target;
      if (t) {
        var v = getObjVec(); v.set(t.x, 0, t.z);
        S().objective = { pos: v, label: st.label, type: st.type || 'goto', mission: run.def.id };
        var col = st.type === 'kill' ? 0xff4455 : st.type === 'vehicle' ? 0x4fc3ff : st.type === 'rob' ? 0x4be3a0 : 0xffd23c;
        if (st.type === 'kill' || st.type === 'vehicle') setBeam('obj', null); else setBeam('obj', t, col, st.r && st.r > 6 ? 2 : 1);
      } else { S().objective = null; setBeam('obj', null); }
    } catch (err) {
      recoverMission(err);
    }
  }

  /* ------------------------------------------------------------------ robbery */
  var rob = null; // {shop, aim, bag, phase}
  function aimingNow() {
    var pl = G.player;
    return !!((pl && pl.aiming) || (G.input && G.input.rightDown));
  }
  function armed() { var w = G.player && G.player.weapon; return !w || (w.id !== 'fists' && !w.melee); }
  function updateRobbery(dt) {
    var pp = P().pos, st = S();
    if (rob) {
      var s = rob.shop, c = s.clerk, dd = d2(pp.x, pp.z, s.counter.x, s.counter.z);
      if (!c || !c.alive || !onFoot() || dd > 12 * 12) {
        if (rob.phase === 'bag') { if (G.ai && G.ai.reportCrime) G.ai.reportCrime(1); feed('放棄搶劫'); }
        rob = null; st.robbery = null; return;
      }
      if (rob.phase === 'intimidate') {
        if (aimingNow() && armed() && dd < 36) rob.aim += dt / ROB_AIM_TIME; else rob.aim -= dt / ROB_AIM_TIME;
        if (rob.aim <= 0) { rob = null; st.robbery = null; return; }
        if (rob.aim >= 1) {
          rob.aim = 1; rob.phase = 'bag'; s.handsT = 8;
          emit('robberyStarted', { shop: s.def });
          var pr = ['好好好！通通給你！', '拜託，收銀機都是你的！', '我一小時才賺這點錢，不值得啊！'];
          st.storyDialogue = { speaker: 'Clerk', speakerName: '店員', text: pick(pr), until: now() + 2.5 }; emit('storyDialogue', { speaker: 'Clerk', speakerName: '店員', text: st.storyDialogue.text, duration: 2.5 });
          dlgT = 2.5;
        }
      } else {
        s.handsT = Math.max(s.handsT, 1);
        if (dd < 8 * 8) rob.bag += dt / ROB_BAG_TIME;
        if (rob.bag >= 1) {
          var amt = Math.round(rand(300, 900) / 10) * 10;
          addMoney(amt); stats.robberies++;
          s.cooldownUntil = now() + ROB_COOLDOWN; s.handsT = 4;
          emit('cash', { amount: amt, shop: s.def, source: 'robbery' });
          emit('robberyComplete', { shop: s.def, amount: amt });
          feed('搶劫了' + shopName(s) + ' +$' + amt);
          if (G.ai && G.ai.reportCrime) G.ai.reportCrime(2);
          if (wanted() < 2) setWanted(2);
          var cap = pick(ROB_CAPTIONS); post(cap[0], cap[1].replace('{s}', shopName(s)).replace('{a}', amt), 'robbery');
          if (run && run.data.shop === s) run.data.robbed = true;
          rob = null; st.robbery = null; return;
        }
      }
      st.robbery = { progress: rob.phase === 'bag' ? rob.bag : 0, aim: rob.aim, phase: rob.phase, shop: shopName(s), shopId: s.def && s.def.id };
      return;
    }
    if (!onFoot() || !aimingNow() || !armed()) return;
    var yaw = P().yaw || 0, fx = Math.sin(yaw), fz = Math.cos(yaw);
    for (var i = 0; i < shops.length; i++) {
      var sh = shops[i]; if (!SHOP_INFO[sh.type] || !SHOP_INFO[sh.type].rob) continue;
      var cl = sh.clerk; if (!cl || !cl.alive) continue;
      var dx = cl.pos.x - pp.x, dz = cl.pos.z - pp.z, dist = Math.sqrt(dx * dx + dz * dz);
      if (dist > 6) continue;
      if (dist > 1 && (dx * fx + dz * fz) / dist < 0.75) continue;
      if (now() < sh.cooldownUntil) { if (!sh._cdMsg || now() - sh._cdMsg > 4) { sh._cdMsg = now(); feed('收銀機是空的，晚點再來'); } continue; }
      rob = { shop: sh, aim: 0, bag: 0, phase: 'intimidate' };
      break;
    }
  }

  /* ------------------------------------------------------------------ interaction (G) */
  function nearestDoor() {
    var pp = P().pos, best = null, bd = DOOR_R * DOOR_R;
    for (var i = 0; i < shops.length; i++) { var s = shops[i], dd = d2(pp.x, pp.z, s.door.x, s.door.z); if (dd < bd) { bd = dd; best = { kind: 'shop', o: s }; } }
    for (i = 0; i < houses.length; i++) { var h = houses[i]; dd = d2(pp.x, pp.z, h.door.x, h.door.z); if (dd < bd) { bd = dd; best = { kind: 'house', o: h }; } }
    return best;
  }
  function shopLabel(s) { return shopName(s); }
  function computePrompt() {
    var st = S();
    if (!st.running && st.running !== undefined) return null;
    if (P().alive === false) return null;
    if (rob) return rob.phase === 'bag' ? '待在附近，正在裝錢' : '持續瞄準店員';
    if (story.failed && !run && now() < retryUntil) return 'G  重試任務：' + (BY_ID[story.failed.id] || {}).title;
    if (!onFoot()) return null;
    var n = nearestDoor(); if (!n) return null;
    if (n.kind === 'house') return wanted() > 0 ? '先甩掉警察才能使用安全屋' : 'G  存檔 / 睡覺 - ' + houseName(n.o);
    var s = n.o, info = SHOP_INFO[s.type] || {};
    if (s.type === 'bank') return null;
    return 'G  ' + (info.buy || '購物') + (info.rob ? '  |  右鍵瞄準店員可搶劫' : '') + ' - ' + shopLabel(s);
  }
  function interact() {
    if (P().alive === false) return false;
    if (story.failed && !run && now() < retryUntil && !(onFoot() && nearestDoor())) return retry();
    if (!onFoot()) return false;
    var n = nearestDoor();
    if (!n) { if (story.failed && !run && now() < retryUntil) return retry(); return false; }
    if (n.kind === 'house') return useSafehouse(n.o);
    return buyAt(n.o);
  }
  function pay(n) { if ((P().money || 0) < n) { feed('錢不夠（需要 $' + n + '）'); return false; } addMoney(-n); return true; }
  function buyAt(s) {
    var p = P();
    if (s.type === 'convenience' || s.type === 'gas') {
      if (p.hp >= p.maxHp) { feed('你不餓'); return false; }
      if (!pay(10)) return false;
      p.hp = Math.min(p.maxHp || 100, p.hp + 30); feed('零食 +30 生命  -$10'); emit('shopPurchase', { shop: s.def, item: 'snacks', cost: 10 }); return true;
    }
    if (s.type === 'gun') {
      if (!pay(200)) return false;
      var pl = G.player;
      if (pl) {
        if (typeof pl.refillAmmo === 'function') { try { pl.refillAmmo(); } catch (e) {} }
        if (typeof pl.unlockWeapon === 'function') { try { pl.unlockWeapon('smg'); pl.unlockWeapon('shotgun'); } catch (e) {} }
        var ws = pl.weapons;
        if (ws && ws.length) for (var i = 0; i < ws.length; i++) if (ws[i] && ws[i].max != null) ws[i].clip = ws[i].max;
        if (pl.weapon && pl.weapon.max != null) pl.weapon.clip = pl.weapon.max;
        if (pl.ammo && pl.ammo.max != null) pl.ammo.clip = pl.ammo.max;
      }
      feed('彈藥已補滿  -$200'); emit('shopPurchase', { shop: s.def, item: 'ammo', cost: 200 }); emit('ammoRefill', {}); return true;
    }
    if (s.type === 'clothes') {
      if (!pay(100)) return false;
      var ch = curChar(), seed = (story.outfits[ch] || 1) + 1 + ((Math.random() * 1000) | 0);
      story.outfits[ch] = seed;
      applyOutfit(ch, seed);
      emit('outfitChanged', { character: ch, seed: seed });
      emit('shopPurchase', { shop: s.def, item: 'outfit', cost: 100 });
      feed(charName(ch) + '換了新衣服  -$100');
      if (Math.random() < 0.6) post(ch, pick(['新造型，請問哪位？', '購物療法 > 真正的心理治療', '如果你看到我這麼好看，不，你什麼都沒看到']), 'drama');
      return true;
    }
    feed(shopName(s) + '已打烊'); return false;
  }
  function applyOutfit(ch, seed) {
    var pl = G.player; if (!pl) return;
    if (typeof pl.setOutfit === 'function') { try { pl.setOutfit(seed, ch); } catch (e) {} }
  }
  function useSafehouse(h) {
    if (wanted() > 0) { feed('先甩掉警察'); return false; }
    var st = S(), night = st.timeOfDay > 0.78 || st.timeOfDay < 0.22;
    if (night && !run) {
      st.timeOfDay = 0.3; emit('timeSkipped', { timeOfDay: 0.3, sleep: true });
      P().hp = P().maxHp || 100;
      banner('早安', '你一覺睡到天亮', '#ffd23c');
    }
    var ok = save();
    banner('已存檔', houseName(h), '#4be3a0');
    return ok;
  }

  /* ------------------------------------------------------------------ save / load */
  function storage() { try { return window.localStorage || null; } catch (e) { return null; } }
  function outfitsSnapshot() {
    var pl = G.player, o = {};
    for (var k in story.outfits) o[k] = story.outfits[k];
    if (pl && typeof pl.getOutfits === 'function') { try { var po = pl.getOutfits(); for (var j in po) o[j] = po[j]; } catch (e) {} }
    return o;
  }
  function save(silent) {
    var ls = storage(); if (!ls) return false;
    var data = {
      v: 1, savedAt: Date.now(), money: P().money || 0, completed: story.completed.slice(), storyComplete: story.storyComplete,
      current: curChar(), outfits: outfitsSnapshot(), stats: JSON.parse(JSON.stringify(stats)), timeOfDay: S().timeOfDay
    };
    try { ls.setItem(SAVE_KEY, JSON.stringify(data)); } catch (e) { return false; }
    emit('gameSaved', { data: data, silent: !!silent });
    return true;
  }
  var loaded = null;
  function load() {
    var ls = storage(); if (!ls) return false;
    var raw; try { raw = ls.getItem(SAVE_KEY); } catch (e) { return false; }
    if (!raw) return false;
    var d; try { d = JSON.parse(raw); } catch (e) { return false; }
    if (!d || typeof d !== 'object') return false;
    P().money = Math.max(0, d.money | 0); emit('moneyChanged', { money: P().money });
    story.completed = (d.completed || []).filter(function (id) { return !!BY_ID[id]; });
    story.storyComplete = !!d.storyComplete;
    if (d.outfits) for (var k in d.outfits) story.outfits[k] = d.outfits[k];
    if (d.stats) for (var s in stats) if (typeof d.stats[s] === 'number') stats[s] = d.stats[s];
    if (d.current) story.lastChar = d.current;
    loaded = d;
    emit('gameLoaded', { data: d });
    return true;
  }
  function applyLoadedToPlayer() {
    if (!loaded) return;
    if (loaded.current && G.player && G.player.characters && curChar() !== loaded.current) switchTo(loaded.current);
    for (var k in story.outfits) applyOutfit(k, story.outfits[k]);
    feed('已讀取存檔 - 主線任務 ' + story.completed.length + '/' + MISSIONS.length);
  }
  function reset() {
    var ls = storage(); if (ls) try { ls.removeItem(SAVE_KEY); } catch (e) {}
    if (run) cleanupRun(false);
    story.completed = []; story.storyComplete = false; story.failed = null; loaded = null;
    story.outfits = { lucia: 1, jason: 1 };
    for (var s in stats) stats[s] = 0;
    emit('gameReset', {});
    return true;
  }

  /* ------------------------------------------------------------------ contacts / story markers / blips */
  function contactMarker() {
    if (run) return null;
    var m = nextMission(); if (!m) return null;
    var h = houseFor(m.contact), d = h.door;
    return { m: m, x: d.x + 4, z: d.z + 4 };
  }
  function getContacts() {
    var nm = nextMission();
    var list = [
      { id: 'lucia', name: '露娜', desc: '搭檔・嘴砲擔當', handle: HANDLES.lucia[1] }, { id: 'jason', name: '傑斯', desc: '搭檔・隨性司機', handle: HANDLES.jason[1] },
      { id: 'marisol', name: '瑪莉索', desc: '碼頭女王', handle: HANDLES.marina[1] }, { id: 'teo', name: '大提歐', desc: '沼澤掮客', handle: HANDLES.teo[1] }, { id: 'nadia', name: '娜迪雅', desc: '數字女王', handle: HANDLES.nadia[1] }
    ];
    list.forEach(function (c) {
      c.missionId = null; c.missionTitle = null; c.available = false;
      if (nm && nm.contact === c.id) { c.missionId = nm.id; c.missionTitle = nm.title; c.available = !run && wanted() === 0; }
    });
    return list;
  }
  function missionList() {
    var nm = nextMission();
    return MISSIONS.map(function (m, i) {
      return { id: m.id, n: i + 1, title: m.title, contact: m.contact, reward: m.reward, done: story.completed.indexOf(m.id) >= 0, available: isAvailable(m), next: m === nm, active: !!(run && run.def === m) };
    });
  }
  var blipT = 0;
  function rebuildBlips() {
    var b = [];
    for (var i = 0; i < shops.length; i++) {
      var s = shops[i], inf = SHOP_INFO[s.type] || { label: '?', color: '#ffffff' };
      b.push({ x: s.door.x, z: s.door.z, type: 'shop', sub: s.type, color: now() < s.cooldownUntil ? '#777777' : inf.color, label: inf.label, name: shopLabel(s) });
    }
    for (i = 0; i < houses.length; i++) b.push({ x: houses[i].door.x, z: houses[i].door.z, type: 'safehouse', color: '#ffffff', label: 'H', name: houseName(houses[i]) });
    var cm = contactMarker();
    if (cm) b.push({ x: cm.x, z: cm.z, type: 'story', color: cm.m.contact === 'jason' ? '#4fa3ff' : '#ff4fa3', label: cm.m.contact === 'jason' ? 'J' : 'L', name: cm.m.title, missionId: cm.m.id });
    if (run && run.target) b.push({ x: run.target.x, z: run.target.z, type: 'objective', color: '#ffd23c', label: '', name: S().mission ? S().mission.steps[S().mission.current].label : '' });
    for (i = 0; i < gang.length; i++) if (gang[i].alive) b.push({ x: gang[i].pos.x, z: gang[i].pos.z, type: 'enemy', color: '#ff3344', label: '' });
    S().blips = b;
  }

  /* ------------------------------------------------------------------ stats & events */
  var lastVehPos = null, dramaT = 120, prevG = false, wasRunning = false;
  var eventUnsubs = [];
  function unhookEvents() {
    while (eventUnsubs.length) {
      try { eventUnsubs.pop()(); } catch (e) {}
    }
  }
  function bindEvent(ev, fn) {
    if (!G.on) return;
    var unsub = G.on(ev, fn);
    eventUnsubs.push(typeof unsub === 'function' ? unsub : function () { if (G.off) G.off(ev, fn); });
  }
  function hookEvents() {
    unhookEvents();
    if (!G.on) return;
    bindEvent('pedKilled', function (d) { var p = d && d.ped; if (p && p.role === 'clerk') feed('店員死了。幹得真好。'); stats.kills++; });
    bindEvent('copKilled', function () { stats.kills++; });
    bindEvent('wantedChanged', function (d) { var l = (d && d.level) || 0; if (l > stats.wantedMax) stats.wantedMax = l; if (l >= 4 && !run && Math.random() < 0.5) post('cops', '各單位前往處理 ' + l + ' 星通緝事件。請別再問我們是不是「蜂群」幹的。', 'chaos'); });
    bindEvent('playerDied', function () { if (run) pendingFail = '你死了'; rob = null; S().robbery = null; });
    bindEvent('busted', function () { if (run) pendingFail = '你被逮捕了'; rob = null; S().robbery = null; });
    bindEvent('characterSwitched', function (d) {
      if (d && d.id) story.lastChar = d.id;
      if (run && run.def.steps[run.step] && run.def.steps[run.step].type === 'switch') run.data.switched = true;
      if (!run && Math.random() < 0.35) { var dr = pick(DRAMA); post(dr[0], dr[1], 'drama'); }
    });
    bindEvent('start', function () { applyLoadedToPlayer(); });
  }
  function updateStats(dt) {
    var st = S(); if (st.running === false) return;
    stats.timePlayed += dt;
    var v = P().vehicle;
    if (v && v.pos) {
      if (lastVehPos && lastVehPos.v === v) { var dd = Math.sqrt(d2(v.pos.x, v.pos.z, lastVehPos.x, lastVehPos.z)); if (dd < 20) stats.distanceDriven += dd; }
      lastVehPos = { v: v, x: v.pos.x, z: v.pos.z };
    } else lastVehPos = null;
    if (wanted() > stats.wantedMax) stats.wantedMax = wanted();
  }

  /* ------------------------------------------------------------------ module */
  var keyCPrev = false, worldCheckT = 0, inited = false;
  function init() {
    var st = S();
    if (!inited) {
      st.story = st.story || {};
      // share the same object so others can read Game.state.story.activeMission/lockSwitch
      for (var k in st.story) if (!(k in story)) story[k] = st.story[k];
      st.story = story; story.activeMission = null;
      st.stats = stats; st.blips = st.blips || []; st.interactPrompt = null; st.robbery = null; st.storyDialogue = null;
      buildShops(); buildHouses();
      hookEvents();
      load();
      inited = true;
      return;
    }
    st.story = story; st.stats = stats;
    hookEvents();
  }
  function update(dt) {
    var st = S();
    if (st.story !== story) st.story = story;
    if (st.stats !== stats) st.stats = stats;
    worldCheckT -= dt;
    if (worldCheckT <= 0) { worldCheckT = 2; buildShops(); buildHouses(); }
    if (st.running === false) { st.interactPrompt = null; return; }
    if (!P() || !P().pos) return;
    updateStats(dt);
    updateClerks(dt);
    updateGang(dt);
    updateCrew();
    updateRobbery(dt);
    updateMission(dt);
    updateDialogue(dt);

    // story contact marker
    var cm = contactMarker();
    if (cm) {
      setBeam('contact', cm, cm.m.contact === 'jason' ? 0x4fa3ff : 0xff4fa3, 0.7);
      if (onFoot() && now() > markerCooldown && d2(P().pos.x, P().pos.z, cm.x, cm.z) < CONTACT_R * CONTACT_R) {
        markerCooldown = now() + 3;
        if (!startMission(cm.m.id) && wanted() > 0) feed('先甩掉警察');
      }
    } else setBeam('contact', null);

    // fallback character switch detection for missions when Player has no characters yet
    var kc = !!(G.input && G.input.keys && G.input.keys.KeyC);
    if (kc && !keyCPrev && run && run.def.steps[run.step] && run.def.steps[run.step].type === 'switch' && !(G.player && G.player.characters)) run.data.switched = true;
    keyCPrev = kc;

    // interact key
    var g = !!(G.input && G.input.keys && G.input.keys.KeyG);
    if (g && !prevG && !st.phoneOpen && !st.paused) interact();
    prevG = g;
    st.interactPrompt = computePrompt();

    // ambient drama
    dramaT -= dt;
    if (dramaT <= 0) { dramaT = rand(90, 160); if (!run) { var dr = pick(DRAMA); post(dr[0], dr[1], 'drama'); } }
    if (st.storyBanner && now() > st.storyBanner.until) st.storyBanner = null;

    blipT -= dt; if (blipT <= 0) { blipT = 0.25; rebuildBlips(); }
  }

  G.story = {
    missions: MISSIONS, startMission: startMission, abortMission: abortMission, retry: retry,
    save: save, load: load, reset: reset, interact: interact, post: post,
    getContacts: getContacts, missionList: missionList,
    isActive: function () { return !!run; },
    get shops() { return shops; }, get safehouses() { return houses; }, get stats() { return stats; }, get progress() { return story; },
    get gang() { return gang; }
  };
  G.modules.story = { init: init, update: update };
})();

