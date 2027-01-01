/* Integrated with guo11223344 GTA-SWARM 09d9afc (v8.10). */
/* story.js v4 "Solara" - story campaign (Luna & Jace), shops & robberies, safehouses & saving,
   stats, Swarmgram social posts, interaction prompts. Owner: Story agent. See ARCHITECTURE.md (v4). */
(function () {
  'use strict';
  const G = window.Game;
  const { rand, pick, clamp, bindEvents } = G.u;
  const { disposeObj } = G.gfx;
  const { world, isWater, groundAt, spawnPt } = G.wq;

  const SAVE_KEY = 'gtaswarm.save', ROB_AIM = 3, ROB_BAG = 4, ROB_CD = 180;
  const S = () => G.state;
  const P = () => G.state.player;
  const emit = (n, d) => G.emit?.(n, d);
  const feed = t => emit('killFeed', { text: t });
  const d2 = (ax, az, bx, bz) => (ax - bx) ** 2 + (az - bz) ** 2;
  const now = () => S().time || 0;
  const wanted = () => P()?.wanted || 0;
  const onFoot = (p = P()) => !!p && !p.vehicle && p.alive !== false;
  const setWanted = l => (G.setWanted ? G.setWanted(l) : (P().wanted = l));
  const addMoney = n => (G.addMoney ? G.addMoney(n) : (P().money = Math.max(0, (P().money || 0) + n)));
  const curChar = () => G.player?.current || P()?.character || story.lastChar || 'lucia';
  const charName = id => (id === 'jason' || id === 'jace' ? '傑斯' : id === 'lucia' || id === 'luna' ? '露娜' : id || '露娜');
  const sName = s => s?.nameZh || s?.name || '';
  const hName = h => sName(h) || '安全屋';
  const safe = fn => { try { return fn(); } catch { return null; } };
  const SPK_ZH = { Luna: '露娜', Jace: '傑斯', Marisol: '瑪莉索', 'Big Teo': '大提歐', 'Gator Boy': '鱷魚幫小弟', Nadia: '娜迪雅', Clerk: '店員' };

  const story = {
    completed: [], activeMission: null, lockSwitch: false, failed: null, lastChar: 'lucia',
    outfits: { lucia: 0, jason: 0 }, storyComplete: false
  };
  const stats = { missionsDone: 0, robberies: 0, kills: 0, distanceDriven: 0, timePlayed: 0, wantedMax: 0 };

  // --- world helpers ---
  function roadNear(x, z, minD = 0) {
    const md = minD * minD;
    let best = null, bd = Infinity;
    for (const loop of world()?.roads || []) {
      for (const q of loop) {
        const dd = d2(q.x, q.z, x, z);
        if (dd < bd && dd >= md && !isWater(q.x, q.z)) {
          bd = dd;
          best = q;
        }
      }
    }
    return best ? { x: best.x, z: best.z } : { x, z };
  }
  const zone = type => world()?.zones?.find(z => z.type === type) || null;
  const zMid = z => ({ x: (z.minX + z.maxX) / 2, z: (z.minZ + z.maxZ) / 2 });
  const landIn = (type, fbx, fbz) => {
    const z = zone(type), c = z ? zMid(z) : { x: fbx, z: fbz };
    return roadNear(c.x, c.z);
  };
  const openW = (x, z, d) => isWater(x, z) && isWater(x + d, z) && isWater(x - d, z) && isWater(x, z + d) && isWater(x, z - d);
  function scanWater(x0, x1, z0, z1, step, pad, score) {
    if (!world()?.isWater) return null;
    let best = null, bs = -Infinity;
    for (let x = x0; x <= x1; x += step) {
      for (let z = z0; z <= z1; z += step) {
        if (!openW(x, z, pad)) continue;
        const sc = score(x, z);
        if (sc > bs) {
          bs = sc;
          best = { x, z };
        }
      }
    }
    return best;
  }
  function waterIn(type, nx, nz) {
    const z = zone(type), h = (world()?.size || 600) / 2;
    const x0 = z ? z.minX : -h, x1 = z ? z.maxX : h, z0 = z ? z.minZ : -h, z1 = z ? z.maxZ : h;
    const c = nx != null ? { x: nx, z: nz } : (z ? zMid(z) : { x: 0, z: 0 });
    return scanWater(x0, x1, z0, z1, clamp((x1 - x0) / 40, 3, 10), 4, (x, zz) => (
      openW(x, zz, 10) ? -Infinity : -d2(x, zz, c.x, c.z)
    ));
  }
  function openWaterFar(fx, fz, minDist) {
    const sz = world()?.size || 600, h = sz / 2, m2 = minDist * minDist;
    return scanWater(-h, h, -h, h, sz / 45, 6, (x, z) => {
      const dd = d2(x, z, fx, fz);
      return dd < m2 ? -Infinity : -Math.abs(Math.sqrt(dd) - minDist * 1.4);
    });
  }
  function bankPos() {
    const bank = world()?.bank;
    const pos = bank?.x != null ? bank : bank?.door || shops.find(s => s.type === 'bank')?.door;
    if (pos) return { x: pos.x, z: pos.z };
    const z = zone('city'), c = z ? zMid(z) : spawnPt('player');
    const q = roadNear(c.x + (z ? 20 : 110), c.z + (z ? 20 : -60));
    return { x: q.x + 4, z: q.z };
  }

  // --- shops & safehouses ---
  let shops = [], houses = [], fbMade = false, wShops = null, wHouses = null;
  const snacks = { label: 'S', buy: '買零食 $10', rob: true, cost: 10, item: 'snacks' };
  const SHOP_INFO = {
    convenience: { ...snacks, color: '#4be3a0' },
    gas: { ...snacks, color: '#ffb347' },
    gun: { label: 'A', color: '#ff5a5a', buy: '補滿彈藥 $200', item: 'ammo', cost: 200 },
    clothes: { label: 'C', color: '#c77dff', buy: '換新衣服 $100', rob: true, item: 'outfit', cost: 100 },
    bank: { label: '$', color: '#5ad1ff' }
  };
  function reject(message) {
    feed(message);
    return false;
  }
  const FB_SHOPS = [['convenience', '24/7 Mart', '24H 超商'], ['gun', 'Ammu-Swarm', '槍械行'], ['clothes', 'Threads & Co', '服飾店'], ['gas', 'Gas-N-Go', '加油站']];
  const mkShop = s => ({
    def: s, type: s.type, name: s.name || s.type, nameZh: s.nameZh || '',
    door: s.door, counter: s.counter || { x: s.door.x, z: s.door.z, yaw: 0 },
    clerk: null, clerkDeadAt: 0, cooldownUntil: 0, handsT: 0
  });
  function syncWorldPlaces() {
    const { shops: ws, safehouses: wh } = world() || {};
    if (ws?.length && (ws !== wShops || shops.length !== ws.length)) {
      clearClerks();
      wShops = ws;
      shops = ws.map(mkShop);
    } else if (!ws?.length && !fbMade) {
      fbMade = true;
      clearClerks();
      const sp = spawnPt('player');
      shops = FB_SHOPS.map(([type, name, nameZh], k) => {
        const a = k * 1.7 + 0.6, r = 45 + k * 25, q = roadNear(sp.x + Math.sin(a) * r, sp.z + Math.cos(a) * r);
        const door = { x: q.x + 6, z: q.z };
        return mkShop({ id: 'fb_' + type, type, name, nameZh, door, counter: { x: door.x + 1.5, z: door.z, yaw: -Math.PI / 2 } });
      });
    }
    if (wh?.length && (wh !== wHouses || houses.length !== wh.length)) {
      wHouses = wh;
      houses = wh.map(h => ({ def: h, id: h.id, name: h.name || 'Safehouse', nameZh: h.nameZh || '', door: h.door, owner: h.owner || 'both' }));
    } else if (!wh?.length && !houses.length) {
      const sp = spawnPt('player'), q = roadNear(sp.x + 25, sp.z + 20), q2 = roadNear(sp.x - 60, sp.z - 40);
      houses = [
        { id: 'fb_lucia', name: "Luna's Apartment", nameZh: '露娜的公寓', door: { x: q.x + 5, z: q.z }, owner: 'lucia' },
        { id: 'fb_jason', name: "Jace's Trailer", nameZh: '傑斯的拖車屋', door: { x: q2.x + 5, z: q2.z }, owner: 'jason' }
      ];
    }
  }
  const houseFor = who => houses.find(h => h.owner === who) || houses.find(h => h.owner === 'both') || houses[0] || { door: spawnPt('player'), name: 'Safehouse', nameZh: '安全屋', owner: 'both' };
  const shopOf = t => shops.find(s => s.type === t) || shops[0] || null;

  // --- peds, vehicles & markers ---
  function rmEnt(key, ent) {
    if (!ent) return;
    if (G.scene && ent.mesh) G.scene.remove(ent.mesh);
    const arr = S()[key] || [], i = arr.indexOf(ent);
    if (i >= 0) arr.splice(i, 1);
  }
  const hasPed = p => !!(p && (S().peds || []).includes(p));
  const mkPed = (x, z, storyRole, anchor, range) =>
    safe(() => G.ai?.spawnPed?.(x, z, false, { storyRole, anchor, range }));
  const encounterCenter = origin => G.ai?.encounterCenter ? G.ai.encounterCenter(origin) : origin;
  const clearClerks = () => shops.forEach(s => {
    if (s.clerk?.alive) rmEnt('peds', s.clerk);
    s.clerk = null;
  });
  function facePlayer(p, cx, cz) {
    Object.assign(p, { state: 'walk', fleeT: 0, panic: false, mode: 'chat', idle: 1e9, cx, cz });
  }
  function pinPed(p, fx, fz) {
    const {x, z} = p.pos;
    facePlayer(p, fx, fz);
    if (p.look) p.look.phone = false;
    p.mesh?.position.set(x, 0, z);
  }
  function tintPed(p, hex) {
    if (!p.mesh?.traverse || p.look?.shirt == null) return;
    p.mesh.traverse(o => {
      if (o.isMesh && o.material && !Array.isArray(o.material) && o.material.color?.getHex() === p.look.shirt) {
        o.material = o.material.clone();
        o.material.color.setHex(hex);
      }
    });
  }
  function updateClerks(dt) {
    const pp = P().pos;
    for (const s of shops) {
      const c = s.counter, dd = distanceSq(c);
      if (s.clerk && !hasPed(s.clerk)) s.clerk = null;
      if (s.clerk && !s.clerk.alive) {
        if (!s.clerkDeadAt) s.clerkDeadAt = now();
        if (now() - s.clerkDeadAt > 20 && now() > s.cooldownUntil - ROB_CD + 25) s.clerk = null;
      }
      if (!s.clerk && dd < 6400 && dd > 9) {
        const p = mkPed(c.x, c.z, 'clerk');
        if (p) {
          Object.assign(p, { role: 'clerk', shop: s.def?.id });
          Object.assign(s, { clerk: p, clerkDeadAt: 0 });
        }
      }
      if (!s.clerk?.alive) continue;
      const yaw = c.yaw || 0, handsUp = s.handsT > 0;
      const fx = handsUp ? pp.x : c.x + Math.sin(yaw) * 3;
      const fz = handsUp ? pp.z : c.z + Math.cos(yaw) * 3;
      pinPed(s.clerk, fx, fz);
      if (!handsUp) continue;
      s.handsT -= dt;
      const arms = s.clerk.mesh?.userData;
      if (!arms?.armL) continue;
      arms.armL.rotation.x = arms.armR.rotation.x = -2.9;
      arms.armL.rotation.z = 0.25;
      arms.armR.rotation.z = -0.25;
    }
  }

  const gang = [], crew = [];
  let tracer = null, tracerT = 0;
  function spawnGang(n, cx, cz, r) {
    const anchor = encounterCenter({x: cx, z: cz});
    if (!anchor) return;
    const spots = [], range = r * 1.25;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.283 + rand(-0.3, 0.3), rr = r * rand(0.7, 1.2);
      let x = anchor.x + Math.sin(a) * rr, z = anchor.z + Math.cos(a) * rr;
      if (isWater(x, z)) {
        x = anchor.x + Math.sin(a) * 3;
        z = anchor.z + Math.cos(a) * 3;
      }
      const spot = G.ai?.encounterSpot?.(x, z, anchor, range, spots);
      if (!spot) return;
      spots.push(spot);
    }
    const start = gang.length;
    for (const spot of spots) {
      const p = mkPed(spot.x, spot.z, 'gang', anchor, range);
      if (!p) { clearPeds(gang.splice(start)); return; }
      Object.assign(p, { role: 'gang', hp: 60, shootT: rand(1.5, 3), isGang: true });
      tintPed(p, 0x2a8a3a);
      const orig = p.takeHit;
      p.takeHit = function (dmg, src) {
        const w0 = wanted();
        orig.call(p, dmg, src);
        if (!p.alive) {
          setWanted(w0);
          feed('幫派分子倒下了');
        } else Object.assign(p, { state: 'walk', fleeT: 0 });
      };
      gang.push(p);
    }
  }
  function showTracer(a, b) {
    if (!window.THREE || !G.scene) return;
    if (!tracer) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0], 3));
      tracer = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.9, fog: false }));
      tracer.frustumCulled = false;
      G.scene.add(tracer);
    }
    const at = tracer.geometry.attributes.position;
    at.setXYZ(0, a.x, 1.4, a.z);
    at.setXYZ(1, b.x + rand(-0.6, 0.6), 1.2, b.z + rand(-0.6, 0.6));
    at.needsUpdate = true;
    tracer.visible = true;
    tracerT = 0.06;
  }
  function updateGangAndCrew(dt) {
    if (tracer && (tracerT -= dt) <= 0) tracer.visible = false;
    const pp = P().pos, alive = P().alive !== false, w = world();
    for (let i = gang.length - 1; i >= 0; i--) {
      const g = gang[i];
      if (!hasPed(g)) {
        gang.splice(i, 1);
        continue;
      }
      if (!g.alive) continue;
      const dx = pp.x - g.pos.x, dz = pp.z - g.pos.z, d = Math.sqrt(dx * dx + dz * dz) || 1;
      facePlayer(g, pp.x, pp.z);
      if (d > 10 && d < 90) {
        const sp = 3.2 * dt;
        g.pos.x += (dx / d) * sp;
        g.pos.z += (dz / d) * sp;
        const h = w?.collide ? safe(() => w.collide(g.pos.x, g.pos.z, 0.4)) : null;
        if (typeof h?.pen === 'number') {
          g.pos.x += h.nx * h.pen;
          g.pos.z += h.nz * h.pen;
        }
        g.mesh.position.set(g.pos.x, 0, g.pos.z);
      }
      if ((g.shootT -= dt) <= 0 && alive && d < 38) {
        g.shootT = rand(1.1, 2.3);
        showTracer(g.pos, pp);
        emit('npcShot', { pos: g.pos, target: 'player' });
        if (rand(0, 1) < 0.18 + 0.4 * (1 - d / 40) * (P().vehicle ? 0.6 : 1)) G.damagePlayer?.(Math.round(rand(5, 9)), 'gang');
      }
    }
    for (let i = crew.length - 1; i >= 0; i--) {
      if (!hasPed(crew[i]) || !crew[i].alive) crew.splice(i, 1);
      else pinPed(crew[i], pp.x, pp.z);
    }
  }
  const gangAlive = () => gang.reduce((n, g) => n + (g.alive && hasPed(g) ? 1 : 0), 0);
  const clearPeds = arr => {
    for (const p of arr) if (p.alive) rmEnt('peds', p);
    arr.length = 0;
  };
  function spawnCrew(anchor) {
    const safe = encounterCenter(anchor);
    if (!safe) return false;
    anchor.x = safe.x; anchor.z = safe.z;
    const x = anchor.x + 3, z = anchor.z + 3;
    [0xd94f70, 0x3a6fd9].forEach((col, i) => {
      const p = mkPed(x + (i ? 1.2 : -1.2), z + 1, 'crew', anchor, 8);
      if (p) {
        p.role = 'crew';
        tintPed(p, col);
        pinPed(p, x, z);
        crew.push(p);
      }
    });
    if (crew.length === 2) return true;
    clearPeds(crew);
    return false;
  }
  function spawnVeh(type, { x, z }, yaw = 0) {
    if (!G.vehicle?.spawn) return null;
    if (type === 'boat' && !G.vehicle.isBoat) type = 'sports';
    const v = safe(() => G.vehicle.spawn(type, x, z, yaw, {}));
    if (v) v.storyOwned = true;
    return v;
  }
  const inVeh = v => !!(v && P().vehicle === v);
  const isBoat = v => !!v && (safe(() => G.vehicle?.isBoat?.(v.type)) ?? v.type === 'boat');

  // Keep mesh construction order stable: Three UUIDs consume gameplay RNG.
  G.gfx.missionBeacon = function (color, sideJob = false) {
    if (!window.THREE || !G.scene) return null;
    const group = new THREE.Group(), height = sideJob ? 90 : 80;
    const material = (color, opacity, side = THREE.DoubleSide) => new THREE.MeshBasicMaterial({
      color, opacity, side, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
    });
    const cylinder = (radius, segments) => new THREE.CylinderGeometry(radius, radius, height, segments, 1, true);
    const beam = new THREE.Mesh(cylinder(sideJob ? 2.2 : 1.6, sideJob ? 20 : 18), material(color, sideJob ? 0.35 : 0.32));
    const core = new THREE.Mesh(cylinder(sideJob ? 0.5 : 0.35, 8), material(0xffffff, sideJob ? 0.6 : 0.55, THREE.FrontSide));
    const ring = new THREE.Mesh(sideJob ? new THREE.RingGeometry(6, 8, 40) : new THREE.RingGeometry(2.2, 3, 36),
      material(color, sideJob ? 0.6 : 0.65));
    beam.position.y = core.position.y = height / 2;
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = sideJob ? 0.2 : 0.15;
    group.add(beam, core, ring);
    group.userData = { beam, core, ring, mats: [beam.material, ring.material] };
    G.scene.add(group);
    return group;
  };

  const beams = {};
  function setBeam(name, pos, color, scale) {
    let b = beams[name];
    if (!pos) {
      if (b) b.visible = false;
      return;
    }
    if (!b) b = beams[name] = G.gfx.missionBeacon(color);
    if (!b) return;
    b.visible = true;
    b.position.set(pos.x, groundAt(pos.x, pos.z), pos.z);
    const { mats, ring } = b.userData;
    if (mats[0].color.getHex() !== color) for (const mat of mats) mat.color.setHex(color);
    const sc = (scale || 1) * (1 + Math.sin(now() * 4) * 0.08);
    ring.scale.setScalar(sc);
    b.rotation.y += 0.02;
  }

  // --- social & dialogue ---
  const HANDLES = {
    lucia: ['露娜', '@lucia.unbothered'], jason: ['傑斯', '@jaybird_solara'], news: ['索拉拉即時新聞', '@solaralive'],
    cops: ['警局快訊', '@solara_pd'], local: ['沼澤史蒂夫', '@gatorsteve99'], influ: ['凱拉Vibes', '@kaylavibezzz'],
    marina: ['瑪莉索', '@dockqueen_mari'], teo: ['大提歐', '@teo_bayou'], nadia: ['娜迪雅', '@nadia.numbers']
  };
  function post(who, text, tag = 'story') {
    const h = HANDLES[who] || [who, '@' + String(who).toLowerCase()];
    const p = { author: h[0], handle: h[1], text, likes: Math.floor(rand(40, 9000)), tag, time: now() };
    emit('socialPost', p);
    return p;
  }
  const ROB_CAPS = [
    ['local', '剛看到有人面不改色搶了{s}。店員還問他要不要收據'],
    ['influ', '我去{s}買燕麥拿鐵結果變成犯罪紀錄片。記得按讚訂閱看第二集'],
    ['news', '快訊：{s}發生持槍搶案，嫌犯攜走約 ${a} 逃逸。警方呼籲民眾別拍了，趕快報案'],
    ['local', '{s}又被搶了哈哈。現在那台冰沙機的刺激程度都比我的人生高']
  ];
  const DRAMA = [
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
  const dlgQ = [];
  let dlgT = 0;
  const say = lines => dlgQ.push(...lines);
  function speak(speaker, text, duration) {
    const line = { speaker, speakerName: SPK_ZH[speaker] || speaker || '', text };
    dlgT = duration;
    S().storyDialogue = { ...line, until: now() + duration };
    emit('storyDialogue', { ...line, duration });
  }
  function updateDialogue(dt) {
    const st = S();
    if (st.storyDialogue && dlgT > 0 && (dlgT -= dt) > 0) return;
    if (dlgQ.length) {
      const [speaker, text] = dlgQ.shift();
      speak(speaker, text, clamp(text.length / 15, 2.6, 6));
    } else if (st.storyDialogue) {
      st.storyDialogue = null;
      emit('storyDialogue', { speaker: '', speakerName: '', text: '', clear: true });
    }
  }
  function banner(title, text = '', color = '#ffd23c') {
    S().storyBanner = { title, text, color, until: now() + 3.5 };
    emit('storyBanner', { title, text, color });
    feed(title + (text ? ' - ' + text : ''));
  }

  /* ------------------------------------------------------------------ v8.2 cutscenes */
  // 契約為準、容錯：Game.cutscene 缺少／連線中／室內／設定關閉 -> playCut 回傳 false，呼叫端沿用舊字幕流程。
  var cut = { busy: false, token: 0, startMs: 0, fin: null, openPending: false };
  function cutAvail() {
    var c = G.cutscene, st = S();
    if (!c || typeof c.play !== 'function' || typeof c.forMission !== 'function') return false;
    if (G.settings && G.settings.cutscenes === false) return false;
    if (st.net?.status === 'online' || st.paused || st.phoneOpen || st.uiModal || st.chatOpen) return false;
    if (inInterior()) return false;
    if (st.cutscene || (typeof c.isPlaying === 'function' && c.isPlaying())) return false;
    return true;
  }
  function seenKey(id, phase) { return id + ':' + phase; }
  function seenCut(key) { return !!(story.seenCutscenes && story.seenCutscenes.indexOf(key) >= 0); }
  function markSeen(key) {
    if (!story.seenCutscenes) story.seenCutscenes = [];
    if (story.seenCutscenes.indexOf(key) < 0) story.seenCutscenes.push(key);
  }
  // 回傳 true = 過場已接手（done(res) 會在結束／跳過時呼叫一次）；false = 未播，呼叫端自行走舊流程。
  function playCut(id, phase, lines, done) {
    if (!cutAvail()) return false;
    var script = null;
    try { script = G.cutscene.forMission(id, phase, lines || []); } catch (e) { script = null; }
    if (!script) return false;
    var key = seenKey(id, phase), seen = seenCut(key), my = ++cut.token, finished = false;
    function fin(res) {
      if (finished) return; finished = true;
      if (cut.token !== my) return;
      cut.busy = false; cut.fin = null;
      res = res || {};
      if (!res.refused && !res.error && !res.stale && !res.aborted) markSeen(key);
      try { done(res); } catch (e) { if (window.console) console.error('[story cutscene]', e); }
    }
    cut.busy = true; cut.fin = fin; cut.startMs = Date.now();
    // 清掉殘留字幕，避免與過場字幕重複
    dlgQ.length = 0; dlgT = 0;
    if (S().storyDialogue) { S().storyDialogue = null; emit('storyDialogue', { speaker: '', speakerName: '', text: '', clear: true }); }
    var pr;
    try { pr = G.cutscene.play(script, { id: id, phase: phase, seen: seen, instantSkip: seen }); }
    catch (e) { cut.busy = false; cut.fin = null; if (window.console) console.error('[story cutscene]', e); return false; }
    if (pr && typeof pr.then === 'function') pr.then(fin, function () { fin({ error: true }); });
    else if (pr === false) { cut.busy = false; cut.fin = null; return false; }
    else fin({});
    return true;
  }
  // play 沒有真正開始（Cinema 沒設狀態也沒在播）太久時的保險，避免任務永遠卡住
  function cutWatchdog() {
    if (!cut.busy || !cut.fin) return;
    var c = G.cutscene, playing = (c && typeof c.isPlaying === 'function' && c.isPlaying()) || S().cutscene;
    if (!playing && Date.now() - cut.startMs > 2500) cut.fin({ stale: true });
  }

  // --- mission factories & 8 campaign missions ---
  const distanceSq = ({ x, z }) => d2(P().pos.x, P().pos.z, x, z);
  const within = (target, r) => !!target && distanceSq(target) < r * r;
  const distInfo = ({ target }) => target ? Math.round(Math.sqrt(distanceSq(target))) + ' m' : '';
  const vehDead = ({ data: { mv, mvName } }) => mv && (mv.dead || mv.hp <= 0) ? (mvName || '載具') + '被毀了' : null;
  const bankTarget = ({ data }) => data.bank ||= bankPos();
  const homeDoor = () => houseFor('lucia').door;
  const gotoStep = (label, r, pos, { foot, enter, fail } = {}) => ({
    label, type: 'goto', r, pos, enter, fail, info: distInfo,
    check: ({ target, data }) => !data?.missingCrew && (!target || ((!foot || onFoot()) && within(target, r)))
  });
  const areaStep = (label, r, key, type, dx, dz, setup) => gotoStep(label, r, c => c.data[key], {
    fail: c => c.data.missingCrew && '無法生成夥伴',
    enter({ data }) {
      const sp = spawnPt('player');
      data[key] = landIn(type, sp.x + (typeof dx === 'function' ? dx() : dx), sp.z + dz);
      data.missingCrew = setup?.(data[key]) === false && !!G.ai?.spawnPed;
    }
  });
  const vehStep = (label, enter, { any, exact, info } = {}) => ({
    label, type: 'vehicle', enter, fail: vehDead, pos: c => c.data.mv?.pos || null,
    check: ({ data }) => inVeh(data.mv) || (!exact && (!data.mv || (any && !!P().vehicle))),
    info: info ? distInfo : undefined
  });
  const killStep = (label, n, r, key, lines) => ({
    label, type: 'kill',
    enter: c => {
      say(lines);
      spawnGang(n, c.data[key].x, c.data[key].z, r);
      c.data.missingEnemies = !!G.ai?.spawnPed && gangAlive() < n;
      c.data.started = now();
    },
    pos: () => gang.find(x => x.alive)?.pos || null,
    fail: c => c.data.missingEnemies && '無法生成敵人',
    check: c => !c.data.missingEnemies && now() - c.data.started > 1 && gangAlive() === 0,
    info: () => '剩 ' + gangAlive() + ' 人'
  });
  const escapeStep = (label, enter, o = {}) => ({
    label, type: 'escape', r: o.r, enter, pos: () => null, check: o.check || (() => wanted() === 0), info: o.info, fail: o.fail
  });
  function deliverStep(label, r, pos, { enter, exactVeh, check, info, backMsg }) {
    const ready = check || (c => inVeh(c.data.mv) || (!exactVeh && !c.data.mv));
    return {
      label, type: 'deliver', r, pos, enter, fail: vehDead,
      check: c => within(c.target, r) && ready(c),
      info: info || (c => ready(c) ? distInfo(c) : backMsg)
    };
  }
  const boatDelivery = (label, r, destination, options) => deliverStep(label, r, c => c.data.dst, {
    enter({ data }) {
      const { x, z } = data.mv?.pos || P().pos;
      data.dst = destination(x, z, isBoat(data.mv));
    },
    ...options
  });
  const holdStep = (label, secs, r, pos, extra) => ({
    label, type: 'hold', r, pos, enter: c => { c.data.hold = 0; },
    check: (c, dt) => {
      const inside = onFoot() && within(c.target, r);
      c.data.hold = inside ? c.data.hold + dt : Math.max(0, c.data.hold - dt * 2);
      extra?.(c, inside);
      return c.data.hold >= secs;
    },
    info: c => (c.data.hold > 0 ? Math.round((c.data.hold / secs) * 100) + '%' : distInfo(c))
  });
  const mission = (id, title, contact, reward, intro, outro, steps, extra) => ({ id, title, contact, reward, intro, outro, steps, ...extra });

  const MISSIONS = [
    mission('fresh_start', '全新開始', 'lucia', 300,
      [['Luna', '關了六個月，我出來第一件想要的事，是冷氣。'], ['Jace', '我幫妳找了台車跟一張沙發。沙發可以討價還價。'], ['Luna', '送我回家就好，傑斯。']],
      [['Jace', '歡迎來到蜂群之家。小心那隻鸚鵡，牠會咬人。'], ['Luna', '當然會。']], [
        vehStep('上傑斯留給妳的車', c => {
          const q = roadNear(P().pos.x + 6, P().pos.z + 6);
          Object.assign(c.data, { mv: spawnVeh('convertible', q), mvName: '車' });
        }, { any: true }),
        gotoStep('開去安全屋', 7, homeDoor, { enter: () => say([['Jace', '那地方在水邊。別撞到會呼吸的東西。']]) }),
        gotoStep('走到前門', 2.6, homeDoor, { foot: true })
      ]),
    mission('corner_store', '街角商店', 'jason', 400,
      [['Jace', '房租到期了，房東不收好心情。'], ['Luna', '所以我們得動點腦筋。'], ['Jace', '街角那間店。瞄準、保持冷靜，沒人會受傷。']],
      [['Luna', '那店員還說「祝你有美好的一天」。我覺得我會的。'], ['Jace', '房租：搞定。尊嚴：待處理。']], [
        gotoStep('前往便利商店', 6, () => shopOf('convenience')?.door || null),
        {
          label: '搶劫店員：瞄準他們（按住右鍵）', type: 'rob', pos: () => shopOf('convenience')?.counter || null,
          enter: c => {
            c.data.robbed = false;
            c.data.shop = shopOf('convenience');
            if (c.data.shop) c.data.shop.cooldownUntil = 0;
          },
          check: c => c.data.robbed,
          info: () => {
            const r = S().robbery;
            return r ? (r.phase === 'bag' ? '裝錢中 ' + Math.round(r.progress * 100) + '%' : '威嚇中 ' + Math.round(r.aim * 100) + '%') : '瞄準店員';
          }
        },
        escapeStep('甩掉警察', () => say([['Luna', '警笛聲。開車別手軟。']]))
      ]),
    mission('marina_run', '碼頭飛車', 'lucia', 800,
      [['Marisol', '有個富家少爺又把快艇沒鎖就丟在我的碼頭了。'], ['Luna', '所以妳想讓它消失。'], ['Marisol', '我要它出現在買家的碼頭。消失只是附贈。']],
      [['Marisol', '交貨乾淨俐落。我喜歡妳，露娜。'], ['Luna', '大家最後都會喜歡我。']], [
        gotoStep('前往遊艇碼頭', 22, c => c.data.mv?.pos || c.data.boatAt, {
          enter: c => {
            const w = (zone('marina') && waterIn('marina')) || null;
            c.data.boatAt = w || landIn('marina', spawnPt('player').x + 150, spawnPt('player').z + 80);
            c.data.mv = spawnVeh(w ? 'boat' : 'sports', c.data.boatAt, rand(0, 6.28));
            c.data.mvName = w ? '船' : '車';
          },
          fail: vehDead
        }),
        vehStep('偷走那艘快艇', () => say([['Marisol', '鑰匙還插著。有錢人啊，真是的。']]), { exact: true }),
        boatDelivery('把它送到買家的碼頭', 12, (x, z, boat) =>
          (boat && (waterIn('swamp') || waterIn('beach') || openWaterFar(x, z, 140))) || roadNear(x - 160, z + 60),
          { exactVeh: true, backMsg: '回到船上！' })
      ]),
    mission('swamp_deal', '沼澤交易', 'jason', 1000,
      [['Big Teo', '把錢帶到我的小屋來。一個人來。順便帶點零食。'], ['Jace', '提歐，為什麼我覺得這是個圈套？'], ['Big Teo', '因為你疑心病太重啦，老兄。']],
      [['Jace', '提歐把我們賣給鱷魚幫了。真可愛。'], ['Luna', '那他就欠我們。還要加利息。']], [
        areaStep('開車前往沼澤小屋', 10, 'shack', 'swamp', -170, 150),
        killStep('撐過埋伏：幹掉鱷魚幫', 5, 24, 'shack', [['Gator Boy', '提歐說嗨！'], ['Jace', '他當然會。趴下！']]),
        escapeStep('離開沼澤', null, {
          r: 1, check: c => distanceSq(c.data.shack) > 12100,
          info: c => '還要 ' + Math.max(0, Math.round(110 - Math.sqrt(distanceSq(c.data.shack)))) + ' 公尺'
        })
      ]),
    mission('get_the_bike', '搞台重機', 'lucia', 900,
      [['Luna', '我們需要又快又小的東西。能在車縫間鑽的那種。'], ['Jace', '汽車旅館外面有台重機。車主欠大家錢。'], ['Luna', '那他不會想念它的。']],
      [['Jace', '妳騎得像這條路欠妳錢一樣。'], ['Luna', '它本來就欠。']], [
        vehStep('偷走那台重機', c => {
          const a = rand(0, 6.28), q = roadNear(P().pos.x + Math.sin(a) * 140, P().pos.z + Math.cos(a) * 140, 60);
          Object.assign(c.data, { mv: spawnVeh('motorbike', q, rand(0, 6.28)), mvName: '重機' });
        }, { info: true }),
        escapeStep('甩掉警察', () => {
          setWanted(Math.max(wanted(), 2));
          say([['Luna', '警報響了！誰會在重機上裝警報啊？！']]);
        }, { fail: vehDead }),
        deliverStep('把重機騎回安全屋', 8, homeDoor, { backMsg: '回到重機上！' })
      ]),
    mission('inside_job', '內應', 'jason', 700,
      [['Nadia', '索拉拉聯邦銀行。金庫三週後升級。機會就是現在。'], ['Jace', '妳需要什麼？'], ['Nadia', '大廳的照片。裝得像觀光客，別裝得像你自己。']],
      [['Nadia', '監視器、警衛、比我還老的金庫門。這案子能做。'], ['Luna', '那就幹票大的。']], [
        gotoStep('前往銀行', 12, bankTarget),
        holdStep('拍照：站在標記內用手機拍攝（5 秒）', 5, 2.6,
          c => {
            const b = bankTarget(c);
            return { x: b.x + 3, z: b.z + 2 };
          },
          (c, ins) => {
            if (ins && !c.data.snap && c.data.hold > 4.5) {
              c.data.snap = true;
              emit('photoTaken', { pos: P().pos });
            }
          }),
        gotoStep('把照片帶給露娜', 3, homeDoor, { foot: true, enter: () => say([['Jace', '拍到了。沒人多看我一眼。']]) })
      ], { fail: c => (c.step <= 1 && wanted() > 0 ? '你引起了銀行的注意' : null) }),
    mission('big_score', '大案子', 'lucia', 5000,
      [['Luna', '人馬在倉庫集合。傑斯開車，我負責講話。'], ['Jace', '妳總是在講話。'], ['Luna', '而且每次都有用。']],
      [['Jace', '我們辦到了。我們真的辦到了。'], ['Luna', '別大聲說出來。永遠別。']], [
        areaStep('到倉庫與夥伴會合', 8, 'ware', 'industrial', 90, -140, spawnCrew),
        {
          label: '切換到另一位角色（按 C）', type: 'switch', pos: () => null, check: c => c.data.switched,
          enter: c => {
            c.data.from = curChar();
            Object.assign(story, { lockSwitch: false, allowSwitch: true });
            say([['Luna', '換你了，傑斯。把廂型車開過來，去搞定金庫。'], ['Jace', '換我上場。']]);
          },
          info: c => '按 C 切換成' + charName(c.data.from === 'jason' ? 'lucia' : 'jason'),
          leave: () => { Object.assign(story, { lockSwitch: true, allowSwitch: false }); }
        },
        holdStep('搬空金庫的現金（停留 3 秒）', 3, 3, bankTarget),
        escapeStep('逃亡：甩掉四星通緝', c => {
          clearPeds(crew);
          setWanted(4);
          c.data.bagged = true;
          post('news', '現場直擊：索拉拉聯邦銀行光天化日遭搶。直升機盤旋市中心上空，請民眾待在室內。', 'heist');
          say([['Jace', '袋子好重。條子更重。抓穩了！']]);
        }),
        gotoStep('把現金藏進安全屋', 4, () => houseFor(curChar()).door)
      ], { switchMission: true }),
    mission('finale', '索拉拉日出', 'jason', 10000,
      [['Big Teo', '聽說你們兩個發財了。鱷魚幫要分一杯羹。'], ['Jace', '又是提歐。海灘見，我們了結這件事。'], ['Luna', '然後我們就走。這次是真的。']],
      [['Luna', '太陽要升起來了。沒人在追我們。'], ['Jace', '感覺好怪。'], ['Luna', '習慣吧。歡迎來到我們的下半輩子。']], [
        areaStep('開車前往海灘決戰', 12, 'beach', 'beach', () => (world()?.size || 600) * 0.4, 0),
        killStep('解決提歐的人馬', 7, 26, 'beach', [['Big Teo', '沒什麼個人恩怨啦，老兄！'], ['Luna', '全都是個人恩怨。']]),
        vehStep('上逃亡用的船', c => {
          if (wanted() < 2) setWanted(2);
          const b = c.data.beach, w = waterIn('beach', b.x, b.z) || waterIn('marina', b.x, b.z);
          c.data.mv = (w && spawnVeh('boat', w)) || spawnVeh('sports', roadNear(b.x + 10, b.z + 10));
          c.data.mvName = '逃脫載具';
        }, { info: true }),
        boatDelivery('駛向日出', 15, (x, z, boat) =>
          (boat && openWaterFar(x, z, 120)) || roadNear(x + 150, z - 120, 100),
          { check: () => wanted() <= 2, info: c => (wanted() > 2 ? '先降低通緝等級' : distInfo(c)) })
      ])
  ];
  const BY_ID = Object.create(null);
  MISSIONS.forEach((m, i) => {
    m.index = i;
    BY_ID[m.id] = m;
  });

  // --- mission runner ---
  let run = null, objV = null, pendFail = null, retryAt = 0, markCd = 0;
  const resolveM = id => (typeof id === 'number' ? MISSIONS[id - 1] || MISSIONS[id] || null : BY_ID[id] || null);
  const nextM = () => MISSIONS.find(m => !story.completed.includes(m.id)) || null;
  const availM = m => !!(m && (story.completed.includes(m.id) || nextM() === m));
  function switchTo(id, instant = false) {
    for (const fn of ['switchCharacter', 'switchTo', 'setCharacter']) {
      if (typeof G.player?.[fn] !== 'function') continue;
      try {
        G.player[fn](id, { force: true, instant });
        return true;
      } catch {}
    }
    return false;
  }
  function resetRun() {
    run = null;
    Object.assign(story, { activeMission: null, lockSwitch: false, allowSwitch: false });
    if (S()) Object.assign(S(), { mission: null, objective: null });
    safe(() => setBeam('obj', null));
  }
  function cleanupRun(passed) {
    for (const group of [gang, crew]) safe(() => clearPeds(group));
    const mv = run?.data?.mv;
    if (mv && !passed && mv.driver !== 'player') safe(() => {
      rmEnt('vehicles', mv);
      mv._aiRemoved = mv.dead = true;
    });
    safe(() => run?.def?.steps?.[run.step]?.leave?.(run));
    resetRun();
  }
  function recoverMission(err) {
    const note = '已安全中止異常任務避免卡死';
    if (G.reportError) G.reportError('story:mission', err, note);
    else console.error('[story:mission]', err);
    endRob();
    failMission(note, true);
  }
  function startMission(id) {
    const m = resolveM(id);

    if (inInterior()) return reject('先離開室內');
    if (ACT) return reject('請先結束「' + ACT.title + '」');
    if (cut.busy || S().cutscene || S().paused) return false;
    if (!m) return reject('未知任務');
    if (run) return reject('請先完成「' + run.def.title + '」');
    if (!availM(m)) return reject('「' + m.title + '」尚未解鎖');
    if (wanted() > 0) return reject('先甩掉警察才能接任務');
    if (P().alive === false) return false;
    try {
      if (m.contact && curChar() !== m.contact && G.player?.characters) switchTo(m.contact, cutAvail());
      pendFail = null;
      story.failed = null;
      retryAt = 0;
      run = { def: m, step: -1, data: {}, target: null, t: 0, started: now() };
      Object.assign(story, { activeMission: m.id, lockSwitch: true, allowSwitch: false });

      S().mission = { id: m.id, title: m.title, steps: m.steps.map(s => ({ label: s.label, done: false })), current: 0, info: '' };
      dlgQ.length = dlgT = 0;
      const pending = run;
      function begin(played) {
        if (run !== pending) return;
        try {
          run.started = now();
          banner(m.title, '任務開始', '#ff4fa3');
          if (!played) say(m.intro || []);
          emit('missionStarted', { id: m.id, title: m.title });
          if (!pendFail) advance();
        } catch (err) { recoverMission(err); }
      }
      if (!playCut(m.id, 'intro', m.intro, result => begin(!result.refused && !result.error && !result.stale))) begin(false);
      return !!run;
    } catch (err) {
      recoverMission(err);
      return false;
    }
  }
  // Both callers guard the entire transition, including leave, enter and rewards.
  function advance() {
    if (!run) return;
    const { def, step } = run, prev = def.steps[step];
    if (prev) {
      prev.leave?.(run);
      S().mission.steps[step].done = true;
    }
    run.t = 0;
    if (++run.step >= def.steps.length) return passMission();
    const next = def.steps[run.step];
    S().mission.current = run.step;
    next.enter?.(run);
    run.target = next.pos?.(run) ?? null;
    if (run.step) emit('missionStep', { id: def.id, step: run.step, label: next.label });
  }
  function passMission() {
    const m = run.def, reward = m.reward;
    cleanupRun(true);
    if (!story.completed.includes(m.id)) story.completed.push(m.id);
    stats.missionsDone++;
    addMoney(reward);
    // 結尾過場播完才結算橫幅／獎勵訊息（finale 的結尾即「全劇終」）；沒過場則沿用舊字幕流程
    function settle(played) {
      if (!played) say(m.outro || []);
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
    }
    if (!playCut(m.id, 'outro', m.outro || [], function (res) { settle(!(res.refused || res.error || res.stale)); })) settle(false);
  }
  function failMission(reason, recovering = false) {
    if (!run && !recovering) return;
    const { id, title } = run?.def || {};
    pendFail = null;
    try { cleanupRun(false); } catch (err) {
      if (!recovering) throw err;
      resetRun();
    }
    markCd = now() + 4;
    if (!id) return safe(() => feed(reason));
    story.failed = { id, reason };
    retryAt = now() + 15;
    if (recovering) {
      safe(() => banner('任務異常已中止', (title ? title + ' - ' : '') + '已安全恢復自由行動', '#ff4455'));
      safe(() => emit('missionFailed', { reason, id, title }));
    } else {
      banner('任務失敗', reason, '#ff4455');
      emit('missionFailed', { reason, id, title });
    }
  }
  const retry = () => (story.failed && P().alive !== false ? startMission(story.failed.id) : false);
  const abortMission = () => failMission('任務已放棄');

  function updateMission(dt) {
    if (!run) return;
    try {
      let step = run.def.steps[run.step];
      if (pendFail) return failMission(pendFail);
      if (!step) return;
      run.t += dt;
      const reason = step.fail?.(run) || run.def.fail?.(run);
      if (reason) return failMission(reason);
      run.target = step.pos?.(run) ?? null;
      if (step.check(run, dt)) {
        advance();
        if (!run) return;
        step = run.def.steps[run.step];
      }
      const state = S(), target = run.target;
      if (state.mission) state.mission.info = step.info?.(run) ?? '';
      if (!target) {
        state.objective = null;
        return setBeam('obj', null);
      }
      if (!objV) objV = window.THREE ? new THREE.Vector3() : {};
      Object.assign(objV, { x: target.x, y: 0, z: target.z });
      const { label, type = 'goto', r } = step;
      state.objective = { pos: objV, label, type, mission: run.def.id };
      const marker = type === 'kill' || type === 'vehicle' ? null : target;
      setBeam('obj', marker, type === 'rob' ? 0x4be3a0 : 0xffd23c, r > 6 ? 2 : 1);
    } catch (err) { recoverMission(err); }
  }

  // --- robbery & interaction ---
  let rob = null;
  const endRob = () => {
    rob = null;
    if (S()) S().robbery = null;
  };
  const aiming = () => !!(G.player?.aiming || G.input?.rightDown);
  const armed = () => {
    const w = G.player?.weapon;
    return !w || (w.id !== 'fists' && !w.melee);
  };
  function updateRobbery(dt) {
    const pp = P().pos, st = S();
    if (rob) {
      const s = rob.shop, dd = distanceSq(s.counter);
      if (!s.clerk?.alive || !onFoot() || dd > 144) {
        if (rob.phase === 'bag') {
          G.ai?.reportCrime?.(1);
          feed('放棄搶劫');
        }
        return endRob();
      }
      if (rob.phase === 'intimidate') {
        rob.aim += (aiming() && armed() && dd < 36 ? 1 : -1) * (dt / ROB_AIM);
        if (rob.aim <= 0) return endRob();
        if (rob.aim >= 1) {
          rob.aim = 1;
          rob.phase = 'bag';
          s.handsT = 8;
          emit('robberyStarted', { shop: s.def });
          const text = pick(['好好好！通通給你！', '拜託，收銀機都是你的！', '我一小時才賺這點錢，不值得啊！']);
          speak('Clerk', text, 2.5);
        }
      } else {
        s.handsT = Math.max(s.handsT, 1);
        if (dd < 64) rob.bag += dt / ROB_BAG;
        if (rob.bag >= 1) {
          const amt = Math.round(rand(300, 900) / 10) * 10;
          addMoney(amt);
          stats.robberies++;
          s.cooldownUntil = now() + ROB_CD;
          s.handsT = 4;
          emit('cash', { amount: amt, shop: s.def, source: 'robbery' });
          emit('robberyComplete', { shop: s.def, amount: amt });
          feed('搶劫了' + sName(s) + ' +$' + amt);
          G.ai?.reportCrime?.(2);
          if (wanted() < 2) setWanted(2);
          const cap = pick(ROB_CAPS);
          post(cap[0], cap[1].replace('{s}', sName(s)).replace('{a}', amt), 'robbery');
          if (run?.data.shop === s) run.data.robbed = true;
          return endRob();
        }
      }
      st.robbery = { progress: rob.phase === 'bag' ? rob.bag : 0, aim: rob.aim, phase: rob.phase, shop: sName(s), shopId: s.def?.id };
      return;
    }
    if (!onFoot() || !aiming() || !armed()) return;
    const yaw = P().yaw || 0, fx = Math.sin(yaw), fz = Math.cos(yaw);
    for (const sh of shops) {
      if (!SHOP_INFO[sh.type]?.rob || !sh.clerk?.alive) continue;
      const dx = sh.clerk.pos.x - pp.x, dz = sh.clerk.pos.z - pp.z, dist = Math.sqrt(dx * dx + dz * dz);
      if (dist > 6 || (dist > 1 && (dx * fx + dz * fz) / dist < 0.75)) continue;
      if (now() < sh.cooldownUntil) {
        if (!sh._cdMsg || now() - sh._cdMsg > 4) {
          sh._cdMsg = now();
          feed('收銀機是空的，晚點再來');
        }
        continue;
      }
      rob = { shop: sh, aim: 0, bag: 0, phase: 'intimidate' };
      break;
    }
  }
  function nearestDoor() {
    var pp = P().pos, best = null, bd = 3.2 * 3.2;
    for (var i = 0; i < shops.length; i++) { var s = shops[i], dd = d2(pp.x, pp.z, s.door.x, s.door.z); if (dd < bd) { bd = dd; best = { kind: 'shop', o: s }; } }
    for (i = 0; i < houses.length; i++) { var h = houses[i]; dd = d2(pp.x, pp.z, h.door.x, h.door.z); if (dd < bd) { bd = dd; best = { kind: 'house', o: h }; } }
    for (i = 0; i < V7.clinics.length; i++) { var cl = V7.clinics[i]; dd = d2(pp.x, pp.z, cl.door.x, cl.door.z); if (dd < 4.2 * 4.2 && dd < bd + 8) { bd = dd; best = { kind: 'clinic', o: cl }; } }
    return best;
  }
  function computePrompt() {
    var st = S();
    if (!st.running && st.running !== undefined) return null;
    if (P().alive === false) return null;
    if (rob) return rob.phase === 'bag' ? '待在附近，正在裝錢' : '持續瞄準店員';
    if (inInterior()) return onFoot() ? interiorPrompt() : null;
    if (onFoot() && itWorld()) { var ep = itEntryPrompt(); if (ep) return ep; }
    if (ACT) return null;
    if (story.failed && !run && now() < retryAt) return 'G  重試任務：' + (BY_ID[story.failed.id] || {}).title;
    if (!onFoot()) return null;
    var n = nearestDoor(); if (!n) return null;
    if (n.kind === 'clinic') return 'G  醫療包 $' + MEDKIT_COST + '（回滿血） - ' + n.o.name + '  |  V  防彈衣 $' + ARMOR_COST;
    if (n.kind === 'house') return (wanted() > 0 ? '先甩掉警察才能使用安全屋' : 'G  存檔 / 睡覺 - ' + hName(n.o)) + '  |  ' + HEAL_LINE;
    var s = n.o, info = SHOP_INFO[s.type] || {};
    if (s.type === 'bank') return null;
    if (itHas(s.def && s.def.id)) return { key: 'F', text: '走到店門口按 F 進入：' + sName(s) };
    if (s.type === 'clothes') return 'G  進入試衣間（試穿免費）- ' + sName(s) + (info.rob ? '  |  右鍵瞄準店員可搶劫' : '') + '  |  ' + HEAL_LINE;
    if (s.type === 'gun') return 'G  槍械商店 - ' + sName(s) + '  |  ' + HEAL_LINE;
    return 'G  ' + (info.buy || '購物') + ' - ' + sName(s) + (info.rob ? '  |  右鍵瞄準店員可搶劫' : '') + '  |  ' + HEAL_LINE;
  }
  function interact() {
    if (P().alive === false || S().uiModal) return false;
    if (story.failed && !run && !ACT && !inInterior() && now() < retryAt) return retry();
    if (!onFoot() || inInterior()) return false;
    var n = nearestDoor();
    if (!n) return false;
    if (n.kind === 'clinic') return buyMedkit();
    if (n.kind === 'house') return useSafehouse(n.o);
    return buyAt(n.o);
  }
  function pay(n) { if ((P().money || 0) < n) { feed('錢不夠（需要 $' + n + '）'); return false; } addMoney(-n); return true; }
  function buyAt(s) {
    if (itHas(s.def && s.def.id) && !inInterior()) { feed('請先走進店內（按 F 進入）'); return false; }
    if (s.type === 'convenience' || s.type === 'gas' || s.type === 'gun' || s.type === 'clothes') return openShopUI(s);
    feed(sName(s) + '已打烊'); return false;
  }
  function applyOutfit(ch, seed) {
    var pl = G.player; if (!pl) return;
    if (typeof pl.setOutfit === 'function') { try { pl.setOutfit(seed, ch); } catch (e) {} }
  }
  function useSafehouse(h) {
    if (wanted() > 0) { feed('先甩掉警察'); return false; }
    var st = S(), night = st.timeOfDay > 0.78 || st.timeOfDay < 0.22;
    if (night && !run && st.net?.status !== 'online') {
      st.timeOfDay = 0.3; emit('timeSkipped', { timeOfDay: 0.3, sleep: true });
      P().hp = P().maxHp || 100;
      banner('早安', '你一覺睡到天亮', '#ffd23c');
    }
    var ok = save();
    banner(ok ? '已存檔' : '存檔失敗', hName(h), ok ? '#4be3a0' : '#ff4455');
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
  let lastCampaign;
  function commitCampaign(raw) {
    const ls = storage();
    if (!ls) return false;
    try {
      if (ls.getItem(SAVE_KEY) !== lastCampaign) return false;
      const write = () => raw === null ? ls.removeItem(SAVE_KEY) : ls.setItem(SAVE_KEY, raw);
      if (G.player?.commitArms) {
        if (!G.player.commitArms(raw === null, write)) return false;
      } else write();
      lastCampaign = raw === null ? ls.getItem(SAVE_KEY) : raw;
      return true;
    } catch (e) { return false; }
  }
  function save(silent) {
    var data = {
      v: 1, savedAt: Date.now(), money: P().money || 0, completed: story.completed.slice(), storyComplete: story.storyComplete,
      seenCutscenes: (story.seenCutscenes || []).slice(),
      current: curChar(), outfits: outfitsSnapshot(), stats: { ...stats }, timeOfDay: S().timeOfDay,
      v7: { shards: Object.keys(V7.shards).filter(function (k) { return V7.shards[k]; }), bounty: V7.bounty, armor: P().armor || 0 }, v8: v8Save(),
      bank: { cd: BK.cd }
    };
    try { if (!commitCampaign(JSON.stringify(data))) return false; } catch (e) { return false; }
    emit('gameSaved', { data: data, silent: !!silent });
    return true;
  }
  var loaded = null;
  function load() {
    var ls = storage(); if (!ls) return false;
    var raw; try { raw = lastCampaign = ls.getItem(SAVE_KEY); } catch (e) { return false; }
    if (!raw) return false;
    var d; try { d = JSON.parse(raw); } catch (e) { return false; }
    if (!d || typeof d !== 'object' || Array.isArray(d)) return false;
    itForceOutside(false); delete d.interior;
    P().money = Math.max(0, d.money | 0); emit('moneyChanged', { money: P().money });
    story.completed = (Array.isArray(d.completed) ? d.completed : []).filter(function (id) { return !!BY_ID[id]; });
    story.storyComplete = !!d.storyComplete;
    story.seenCutscenes = Array.isArray(d.seenCutscenes) ? d.seenCutscenes.filter(function (x) { return typeof x === 'string'; }) : [];
    for (const k of ['lucia', 'jason']) {
      const value = d.outfits?.[k];
      const catalog = G.player?.outfitCatalog?.(k);
      story.outfits[k] = catalog?.some(o => o.id === value || o.index === value) ? value : G.player?.currentOutfit?.(k) ?? 0;
    }
    if (d.stats) for (var s in stats) if (typeof d.stats[s] === 'number') stats[s] = d.stats[s];
    if (['lucia', 'jason'].includes(d.current)) story.lastChar = d.current;
    else delete d.current;
    if (d.v7) {
      V7.shards = {}; (Array.isArray(d.v7.shards) ? d.v7.shards : []).forEach(function (k) { if (/^(?:[0-9]|1[0-9])$/.test(k)) V7.shards[k] = true; });
      stats.shards = shardCount();
      if (Array.isArray(d.v7.bounty?.items) && d.v7.bounty.items.length === 3 && d.v7.bounty.items.every(i => i && Object.hasOwn(stats, i.k) && Number.isFinite(i.base) && Number.isFinite(i.target) && Number.isFinite(i.reward))) V7.bounty = d.v7.bounty;
      if (typeof d.v7.armor === 'number') { P().armor = Math.max(0, Math.min(MAX_ARMOR, d.v7.armor)); }
    }
    v8Load(d.v8);
    bkLoad(d.bank);
    loaded = d;
    emit('gameLoaded', { data: d });
    return true;
  }
  function reset() {
    if (!commitCampaign(null)) return false;
    if (run) cleanupRun(false);
    if (tracer) {
      disposeObj(tracer);
      tracer = null;
    }
    Object.assign(story, { completed: [], storyComplete: false, failed: null, outfits: { lucia: 0, jason: 0 } });

    ++cut.token;
    cut.busy = cut.openPending = false;
    cut.fin = null;
    G.cutscene?.skip?.();
    abortActivity();
    endRob();
    dlgQ.length = dlgT = 0;
    S().storyDialogue = null;
    emit('storyDialogue', { clear: true });
    story.seenCutscenes = [];
    P().armor = 0;
    if (V8.flashOn) setFlash(false);
    V7.shards = {};
    V7.bounty = null;
    v8Reset();
    bkReset();
    loaded = null;
    for (const s in stats) stats[s] = 0;
    genBounty();
    emit('gameReset', {});
    return true;
  }
  function contactMarker() {
    const m = !run && nextM();
    if (!m) return null;
    const d = houseFor(m.contact).door;
    return { m, x: d.x + 4, z: d.z + 4 };
  }
  const CONTACTS = [['lucia', '露娜', '搭檔・嘴砲擔當', 'lucia'], ['jason', '傑斯', '搭檔・隨性司機', 'jason'], ['marisol', '瑪莉索', '碼頭女王', 'marina'], ['teo', '大提歐', '沼澤掮客', 'teo'], ['nadia', '娜迪雅', '數字女王', 'nadia']];
  function getContacts() {
    const nm = nextM();
    return CONTACTS.map(([id, name, desc, hk]) => {
      const has = nm?.contact === id;
      return { id, name, desc, handle: HANDLES[hk][1], missionId: has ? nm.id : null, missionTitle: has ? nm.title : null, available: !!(has && !run && wanted() === 0) };
    });
  }
  const missionList = () => {
    const nm = nextM();
    return MISSIONS.map((m, i) => ({
      id: m.id, n: i + 1, title: m.title, contact: m.contact, reward: m.reward,
      done: story.completed.includes(m.id), available: availM(m), next: m === nm, active: run?.def === m
    }));
  };
  let blipT = 0;
  function rebuildBlips() {
    const b = shops.map(s => {
      const inf = SHOP_INFO[s.type] || { label: '?', color: '#ffffff' };
      return { x: s.door.x, z: s.door.z, type: 'shop', sub: s.type, color: now() < s.cooldownUntil ? '#777777' : inf.color, label: inf.label, name: sName(s) };
    });
    for (const h of houses) b.push({ x: h.door.x, z: h.door.z, type: 'safehouse', color: '#ffffff', label: 'H', name: hName(h) });
    const cm = contactMarker();
    if (cm) b.push({ x: cm.x, z: cm.z, type: 'story', color: cm.m.contact === 'jason' ? '#4fa3ff' : '#ff4fa3', label: cm.m.contact === 'jason' ? 'J' : 'L', name: cm.m.title, missionId: cm.m.id });
    if (run?.target) b.push({ x: run.target.x, z: run.target.z, type: 'objective', color: '#ffd23c', label: '', name: S().mission?.steps[S().mission.current]?.label || '' });
    for (const g of gang) if (g.alive) b.push({ x: g.pos.x, z: g.pos.z, type: 'enemy', color: '#ff3344', label: '' });
    if (V8.wp) b.push({ x: V8.wp.x, z: V8.wp.z, type: 'objective', color: '#4fa3ff', label: 'W', name: V8.wp.name });
    b.push(...v7Blips());
    S().blips = b;
  }

  // --- lifecycle & events ---
  let lastVP = null, dramaT = 120, prevG = false, keyCPrev = false, wChkT = 0, inited = false;
  const unsubs = [];
  const drama = () => post(...pick(DRAMA), 'drama');
  function interrupt(reason) {
    if (run) pendFail = reason;
    endRob();
  }
  const listeners = [
    ['shopRobbed', d => {
      if (d?.ok && run?.def.id === 'corner_store' && run.data.shop && ['convenience', 'gas'].includes(d.kind)) run.data.robbed = true;
    }],
    ['pedKilled', d => {
      if (d?.ped?.role === 'clerk') feed('店員死了。幹得真好。');
      stats.kills++;
    }],
    ['copKilled', () => { stats.kills++; }],
    ['wantedChanged', d => {
      const l = d?.level || 0;
      if (l > stats.wantedMax) stats.wantedMax = l;
      if (l >= 4 && !run && rand(0, 1) < 0.5) post('cops', '各單位前往處理 ' + l + ' 星通緝事件。請別再問我們是不是「蜂群」幹的。', 'chaos');
    }],
    ['playerDied', () => interrupt('你死了')],
    ['busted', () => interrupt('你被逮捕了')],
    ['characterSwitched', d => {
      if (d?.id) story.lastChar = d.id;
      if (run?.def.steps[run.step]?.type === 'switch') run.data.switched = true;
      if (!run && rand(0, 1) < 0.35) drama();
    }],
    ['start', () => {
      cut.openPending = !loaded;
      if (!loaded) return;
      if (loaded.current && G.player?.characters && curChar() !== loaded.current) switchTo(loaded.current);
      for (const k in story.outfits) safe(() => G.player?.setOutfit?.(story.outfits[k], k));
      feed('已讀取存檔 - 主線任務 ' + story.completed.length + '/' + MISSIONS.length);
    }]
  ];
  function init() {
    const st = S();
    if (!inited) {
      for (const k in st.story) if (!(k in story)) story[k] = st.story[k];
      Object.assign(st, { blips: st.blips || [], interactPrompt: null, robbery: null, storyDialogue: null });
    }
    // Reconnect listeners without reloading a save or resetting the active step and switch lock.
    Object.assign(st, { story, stats });
    if (!inited) syncWorldPlaces();
    bindEvents(unsubs, listeners);
    if (!inited) {
      load();
      v7Init();
      v8Hook();
      st.interior ??= null;
      itHook();
      bkHook();
    }
    inited = true;
  }
  function update(dt) {
    const st = S();
    if (st.story !== story) st.story = story;
    if (st.stats !== stats) st.stats = stats;
    if ((wChkT -= dt) <= 0) {
      wChkT = 2;
      syncWorldPlaces();
    }
    if (st.paused || st.running === false) {
      st.interactPrompt = null;
      return;
    }
    cutWatchdog();
    // 新遊戲開場過場（讀檔不播）
    if (cut.openPending && !cut.busy && !st.cutscene) {
      cut.openPending = false;
      if (!run && !ACT && !inInterior() && !seenCut(seenKey('opening', 'intro'))) playCut('opening', 'intro', [], function () {});
    }
    // 過場期間凍結：不跑計時、通緝、任務、字幕
    if (cut.busy || st.cutscene) { st.interactPrompt = null; return; }
    if (!P()?.pos) return;
    stats.timePlayed += dt;
    const v = P().vehicle;
    if (v?.pos && lastVP?.v === v) {
      const dd = Math.sqrt(d2(v.pos.x, v.pos.z, lastVP.x, lastVP.z));
      if (dd < 20) stats.distanceDriven += dd;
    }
    lastVP = v?.pos ? { v, x: v.pos.x, z: v.pos.z } : null;
    if (wanted() > stats.wantedMax) stats.wantedMax = wanted();
    updateClerks(dt);
    updateGangAndCrew(dt);
    updateRobbery(dt);
    bkUpdate(dt);
    updateMission(dt);
    if (cut.busy || st.cutscene) return;
    updateDialogue(dt);
    v8Update(dt);
    v7Update(dt);

    const cm = contactMarker();
    setBeam('contact', cm, cm?.m.contact === 'jason' ? 0x4fa3ff : 0xff4fa3, 0.7);
    if (cm && !ACT && !inInterior() && !st.uiModal && !st.phoneOpen && onFoot() && now() > markCd && within(cm, 2.6)) {
      markCd = now() + 3;
      if (!startMission(cm.m.id) && wanted() > 0) feed('先甩掉警察');
    }

    const keys = G.input?.keys, kc = !!keys?.KeyC, g = !!keys?.KeyG;
    if (kc && !keyCPrev && run?.def.steps[run.step]?.type === 'switch' && !G.player?.characters) run.data.switched = true;
    keyCPrev = kc;
    if (g && !prevG && !ACT && !st.phoneOpen && !st.paused && !st.uiModal && !st.chatOpen) interact();
    prevG = g;
    st.interactPrompt = computePrompt();
    if ((dramaT -= dt) <= 0) {
      dramaT = rand(90, 160);
      if (!run) drama();
    }
    if (st.storyBanner && now() > st.storyBanner.until) st.storyBanner = null;
    if ((blipT -= dt) <= 0) {
      blipT = 0.25;
      rebuildBlips();
    }
  }


  const removePed = ped => rmEnt('peds', ped);
  const clearGang = () => clearPeds(gang);
  function removeVeh(v) {
    if (!v || v.driver === 'player') return;
    if (G.scene && v.mesh) G.scene.remove(v.mesh);
    var arr = S().vehicles || [], i = arr.indexOf(v); if (i >= 0) arr.splice(i, 1);
    v._aiRemoved = true; v.dead = true;
  }
  /* ================================================================== v7: healing, armor, pickups, activities */
  var MAX_ARMOR = 100, MEDKIT_COST = 50, ARMOR_COST = 150;
  var V7 = { shards: {}, bounty: null, style: { pts: 0, n: 0, t: 0 }, air: null, pickups: [], clinics: [], shardList: [], hintT: 30, A: null, built: false, prevX: false, prevV: false, clinicT: 0 };
  stats.stunts = 0; stats.shards = 0; stats.jobsDone = 0; stats.racesWon = 0; stats.hijacks = 0; stats.styleEarned = 0; stats.bountiesDone = 0;
  function pPos() { var v = P().vehicle; return v && v.pos ? v.pos : P().pos; }
  function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  const gh = groundAt;
  function blocked(x, z, r) { var w = G.world; if (!w) return false; if (isWater(x, z)) return true; if (!w.collide) return false; try { return !!w.collide(x, z, r || 0.8); } catch (e) { return false; } }
  function openSpot(x, z, minR) {
    for (var r = minR || 0; r <= 9; r += 1.5) for (var a = 0; a < 8; a++) {
      var ang = a * 0.785 + r, px = x + Math.sin(ang) * r, pz = z + Math.cos(ang) * r;
      if (!blocked(px, pz, 0.9)) return { x: px, z: pz };
    }
    return { x: x, z: z };
  }

  /* ---- armor / healing ---- */
  function absorbDamage(n) {
    var p = P(); n = +n || 0; if (!p || n <= 0) return n;
    var a = p.armor || 0; if (a <= 0) return n;
    var ab = Math.min(a, n * 0.7); p.armor = a - ab; if (p.armor < 0.01) p.armor = 0;
    return n - ab;
  }
  G.absorbDamage = absorbDamage;
  function healPlayer(n) { var p = P(), b = p.hp; p.hp = Math.min(p.maxHp || 100, p.hp + n); return p.hp - b; }
  function addArmor(n) { var p = P(), b = p.armor || 0; p.armor = Math.min(MAX_ARMOR, b + n); p.maxArmor = MAX_ARMOR; return p.armor - b; }
  function buyMedkit() {
    var p = P(); if (p.alive === false) return false;
    if (p.hp >= (p.maxHp || 100)) { feed('生命值已經是滿的'); return false; }
    if (!pay(MEDKIT_COST)) return false;
    p.hp = p.maxHp || 100; feed('醫療包 生命回滿  -$' + MEDKIT_COST);
    emit('shopPurchase', { item: 'medkit', cost: MEDKIT_COST }); emit('pickup', { kind: 'health', amount: 100, bought: true }); return true;
  }
  function buyArmor() {
    var p = P(); if (p.alive === false) return false;
    if ((p.armor || 0) >= MAX_ARMOR) { feed('防彈衣已經是滿的'); return false; }
    if (!pay(ARMOR_COST)) return false;
    p.armor = MAX_ARMOR; p.maxArmor = MAX_ARMOR; feed('穿上防彈衣  -$' + ARMOR_COST);
    emit('shopPurchase', { item: 'armor', cost: ARMOR_COST }); emit('pickup', { kind: 'armor', amount: MAX_ARMOR, bought: true }); return true;
  }
  var HEAL_LINE = 'X  醫療包 $' + MEDKIT_COST + '（回滿血）  |  V  防彈衣 $' + ARMOR_COST;

  /* ---- shared 3D assets (few draw calls, never disposed per pickup) ---- */
  function mergeGeo(list) {
    var pos = [], nor = [], idx = [], off = 0;
    list.forEach(function (g) {
      var p = g.attributes.position.array, n = g.attributes.normal.array, ix = g.index.array, i;
      for (i = 0; i < p.length; i++) { pos.push(p[i]); nor.push(n[i]); }
      for (i = 0; i < ix.length; i++) idx.push(ix[i] + off);
      off += p.length / 3;
    });
    var m = new THREE.BufferGeometry();
    m.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); m.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); m.setIndex(idx);
    return m;
  }
  function assets() {
    if (V7.A) return V7.A; if (!window.THREE) return null;
    var T = THREE, A = { geo: {}, mat: {}, ringMat: {} };
    A.geo.health = mergeGeo([new T.BoxGeometry(0.95, 0.3, 0.3), new T.BoxGeometry(0.3, 0.95, 0.3), new T.BoxGeometry(0.3, 0.3, 0.45)]);
    var sh = new T.OctahedronGeometry(0.55); sh.scale(1, 1.35, 0.6); A.geo.armor = sh;
    var coin = new T.CylinderGeometry(0.42, 0.42, 0.1, 16); coin.rotateX(Math.PI / 2); A.geo.cash = coin;
    A.geo.shard = new T.OctahedronGeometry(0.5);
    A.ring = new T.RingGeometry(0.75, 1.0, 24);
    var cols = { health: 0x39ff7a, armor: 0x4aa3ff, cash: 0xffd23c, shard: 0x35f4ff };
    for (var k in cols) {
      A.mat[k] = new T.MeshBasicMaterial({ color: cols[k], fog: false });
      A.ringMat[k] = new T.MeshBasicMaterial({ color: k === 'shard' ? 0xff4fd8 : cols[k], transparent: true, opacity: 0.55, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, fog: false });
    }
    A.pole = new T.CylinderGeometry(0.12, 0.12, 4, 6); A.poleMat = new T.MeshBasicMaterial({ color: 0xffffff });
    V7.A = A; return A;
  }
  function mkOrb(kind) {
    var A = assets(); if (!A || !G.scene) return null;
    var g = new THREE.Group(), ring = new THREE.Mesh(A.ring, A.ringMat[kind]); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.1;
    var body = new THREE.Mesh(A.geo[kind], A.mat[kind]); body.position.y = 1;
    g.add(ring); g.add(body); g.userData.body = body; g.visible = false; G.scene.add(g); return g;
  }
  function addPickup(kind, x, z, o) {
    o = o || {};
    var mesh = mkOrb(kind), y = gh(x, z);
    var k = { kind: kind, x: x, z: z, y: y, amount: o.amount || 25, life: o.life != null ? o.life : null, fixed: !!o.fixed, mesh: mesh, ph: rand(0, 1) * 6, hidden: false, respawnT: 0, id: o.id };
    if (mesh) mesh.position.set(x, y, z);
    V7.pickups.push(k); return k;
  }
  function removePickup(i) {
    var k = V7.pickups[i]; if (k && k.mesh && G.scene) G.scene.remove(k.mesh);
    V7.pickups.splice(i, 1);
  }
  function dropOrb(pos) {
    if (!pos || rand(0, 1) > 0.25) return;
    var n = 0, i; for (i = 0; i < V7.pickups.length; i++) if (!V7.pickups[i].fixed) n++;
    if (n >= 14) for (i = 0; i < V7.pickups.length; i++) if (!V7.pickups[i].fixed) { removePickup(i); break; }
    var r = rand(0, 1), kind = r < 0.45 ? 'health' : r < 0.7 ? 'armor' : 'cash';
    addPickup(kind, pos.x, pos.z, { amount: kind === 'cash' ? Math.floor(rand(40, 121)) : 25, life: 60 });
  }
  function collect(k) {
    var p = P();
    if (k.kind === 'health') {
      if (p.hp >= (p.maxHp || 100)) return false;
      healPlayer(k.amount); feed('醫療包 +' + k.amount + ' 生命');
    } else if (k.kind === 'armor') {
      if ((p.armor || 0) >= MAX_ARMOR) return false;
      addArmor(k.amount); feed('防彈衣碎片 +' + k.amount + ' 護甲');
    } else if (k.kind === 'cash') { addMoney(k.amount); feed('撿到現金 +$' + k.amount); }
    else return false;
    emit('pickup', { kind: k.kind, amount: k.amount, x: k.x, z: k.z });
    return true;
  }
  function updatePickups(dt) {
    var pp = pPos(), t = now(), rr = P().vehicle ? 3.0 : 1.9, alive = P().alive !== false, vis;
    for (var i = V7.pickups.length - 1; i >= 0; i--) {
      var k = V7.pickups[i];
      if (k.hidden) { k.respawnT -= dt; if (k.respawnT <= 0) k.hidden = false; else continue; }
      if (k.life != null) { k.life -= dt; if (k.life <= 0) { removePickup(i); continue; } }
      var dd = d2(pp.x, pp.z, k.x, k.z), near = dd < 110 * 110;
      if (k.mesh) {
        vis = near && !(k.life != null && k.life < 10 && ((t * 5) | 0) % 2);
        if (k.mesh.visible !== vis) k.mesh.visible = vis;
        if (near) { var b = k.mesh.userData.body; b.position.y = 0.95 + Math.sin(t * 2.4 + k.ph) * 0.15; b.rotation.y += dt * 2.2; }
      }
      if (alive && dd < rr * rr && collect(k)) {
        if (k.fixed) { k.hidden = true; k.respawnT = 90; if (k.mesh) k.mesh.visible = false; } else removePickup(i);
      }
    }
  }
  function buildFixedPickups() {
    if (V7.built) return; V7.built = true;
    var i, s, q;
    for (i = 0; i < houses.length; i++) {
      q = openSpot(houses[i].door.x + 2.5, houses[i].door.z + 2.5, 1);
      addPickup('health', q.x, q.z, { fixed: true, amount: 50 });
      if (i % 2 === 0) { q = openSpot(houses[i].door.x - 2.5, houses[i].door.z + 3.5, 1); addPickup('armor', q.x, q.z, { fixed: true, amount: 50 }); }
    }
    for (i = 0; i < shops.length; i++) {
      s = shops[i];
      if (s.type === 'gun') { q = openSpot(s.door.x + 3, s.door.z + 1, 1.5); addPickup('armor', q.x, q.z, { fixed: true, amount: 50 }); }
      else if (s.type === 'convenience' && i % 2 === 0) { q = openSpot(s.door.x - 3, s.door.z - 1, 1.5); addPickup('health', q.x, q.z, { fixed: true, amount: 40 }); }
    }
    var bz = zone('beach'), bc = bz ? zMid(bz) : { x: 280, z: 0 };
    [-150, 0, 150].forEach(function (dz) { var b = openSpot(bc.x - 70, bc.z + dz, 0); if (!isWater(b.x, b.z)) addPickup('health', b.x, b.z, { fixed: true, amount: 50 }); });
    var w = G.world;
    for (i = 0; i < 6 && w && w.randomSidewalkPoint; i++) {
      var sp = w.randomSidewalkPoint(); if (!sp || blocked(sp.x, sp.z, 0.8)) continue;
      addPickup(i % 2 ? 'armor' : 'health', sp.x, sp.z, { fixed: true, amount: 50 });
    }
  }

  /* ---- clinics / hospitals ---- */
  var CLINIC_DEFS = [
    { type: 'city', name: '索拉拉市立醫院', fb: [0, 0] }, { type: 'beach', name: '霓虹灣海濱診所', fb: [330, 120] }, { type: 'suburb', name: '棕櫚林社區診所', fb: [60, 330] }
  ];
  function buildClinics() {
    if (V7.clinics.length || !window.THREE || !G.scene) return;
    var A = assets();
    CLINIC_DEFS.forEach(function (d, i) {
      var z = zone(d.type), c = z ? zMid(z) : { x: d.fb[0], z: d.fb[1] };
      var rp = roadNear(c.x, c.z), sp = openSpot(rp.x + 9, rp.z + 6, 1);
      var g = new THREE.Group(); g.position.set(sp.x, gh(sp.x, sp.z), sp.z);
      var pole = new THREE.Mesh(A.pole, A.poleMat); pole.position.y = 2; g.add(pole);
      var sign = new THREE.Mesh(A.geo.health, A.mat.health); sign.scale.setScalar(2.4); sign.position.y = 5.4; g.add(sign);
      g.visible = false; G.scene.add(g);
      V7.clinics.push({ id: 'clinic' + i, name: d.name, nameZh: d.name, door: { x: sp.x, z: sp.z }, mesh: g, sign: sign });
    });
  }
  function updateClinics(dt) {
    var pp = pPos();
    for (var i = 0; i < V7.clinics.length; i++) {
      var c = V7.clinics[i], near = d2(pp.x, pp.z, c.door.x, c.door.z) < 170 * 170;
      if (c.mesh.visible !== near) c.mesh.visible = near;
      if (near) { c.sign.rotation.y += dt * 1.4; setBeam(c.id, c.door, 0x39ff7a, 0.9); } else setBeam(c.id, null);
    }
  }
  function respawnPoint(x, z) {
    var best = null, bd = Infinity, i, dd;
    for (i = 0; i < V7.clinics.length; i++) { dd = d2(x, z, V7.clinics[i].door.x, V7.clinics[i].door.z); if (dd < bd) { bd = dd; best = { x: V7.clinics[i].door.x + 1.5, z: V7.clinics[i].door.z + 1.5, yaw: 0, name: V7.clinics[i].name }; } }
    for (i = 0; i < houses.length; i++) { dd = d2(x, z, houses[i].door.x, houses[i].door.z); if (dd < bd) { bd = dd; best = { x: houses[i].door.x, z: houses[i].door.z, yaw: 0, name: hName(houses[i]) }; } }
    return best;
  }

  /* ---- 霓虹碎片 collectibles (20, deterministic positions) ---- */
  function genShards() {
    if (V7.shardList.length) return;
    var seed = 20260101; function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
    var b = (G.world && G.world.bounds) || { minX: -300, maxX: 300, minZ: -300, maxZ: 300 };
    var cols = 5, rows = 4, list = [];
    for (var i = 0; i < 20; i++) {
      var cx = i % cols, cz = (i / cols) | 0, w = (b.maxX - b.minX - 40) / cols, h = (b.maxZ - b.minZ - 40) / rows, pt = null;
      for (var t = 0; t < 40 && !pt; t++) {
        var x = b.minX + 20 + (cx + rnd()) * w, z = b.minZ + 20 + (cz + rnd()) * h;
        if (!blocked(x, z, 1.3)) pt = { x: x, z: z };
      }
      if (!pt) pt = { x: b.minX + 20 + (cx + 0.5) * w, z: b.minZ + 20 + (cz + 0.5) * h };
      list.push({ id: i, x: pt.x, z: pt.z, y: 0, mesh: null, ph: rnd() * 6 });
    }
    V7.shardList = list;
  }
  function shardCount() { var n = 0; for (var k in V7.shards) if (V7.shards[k]) n++; return n; }
  function updateShards(dt) {
    if (!V7.shardList.length) genShards();
    var pp = pPos(), t = now(), rr = P().vehicle ? 3.4 : 2.4, alive = P().alive !== false;
    for (var i = 0; i < V7.shardList.length; i++) {
      var s = V7.shardList[i]; if (V7.shards[s.id]) { if (s.mesh) { G.scene.remove(s.mesh); s.mesh = null; } continue; }
      var dd = d2(pp.x, pp.z, s.x, s.z), near = dd < 120 * 120;
      if (near && !s.mesh) { s.mesh = mkOrb('shard'); if (s.mesh) { s.y = gh(s.x, s.z); s.mesh.position.set(s.x, s.y, s.z); } }
      if (s.mesh) {
        if (s.mesh.visible !== near) s.mesh.visible = near;
        if (near) { var b = s.mesh.userData.body; b.position.y = 1.1 + Math.sin(t * 2 + s.ph) * 0.25; b.rotation.y += dt * 2.6; b.rotation.x = Math.sin(t + s.ph) * 0.3; }
      }
      if (alive && dd < rr * rr) {
        V7.shards[s.id] = true; stats.shards = shardCount();
        if (s.mesh) { G.scene.remove(s.mesh); s.mesh = null; }
        addMoney(250); feed('霓虹碎片 ' + stats.shards + '/20  +$250');
        emit('pickup', { kind: 'shard', amount: 250 }); emit('stylePopup', { text: '霓虹碎片 ' + stats.shards + '/20', amount: 250, final: true });
        if (stats.shards >= 20) { addMoney(5000); banner('收集完成', '集滿 20 片霓虹碎片 +$5000', '#35f4ff'); post('news', '有位玩家集滿了全部霓虹碎片，聽說他整座城市都跑遍了。', 'neon'); }
      }
    }
  }

  /* ---- style points: near misses, drive-by kills, hijacks, airtime ---- */
  function styleAdd(label, pts) {
    var s = V7.style; s.pts += pts; s.n++; s.t = 4;
    emit('stylePopup', { text: label, amount: pts, combo: s.n, total: s.pts });
  }
  function updateStyle(dt) {
    var s = V7.style, v = P().vehicle, t = now(), i;
    if (s.t > 0) {
      s.t -= dt;
      if (s.t <= 0 && s.pts > 0) {
        var pay2 = Math.round(s.pts * (1 + 0.25 * (s.n - 1)) / 5) * 5;
        emit('activityPayout', { id: 'style', title: '特技連擊', amount: pay2 });
        addMoney(pay2); stats.styleEarned += pay2;
        emit('stylePopup', { text: s.n > 1 ? '連擊 x' + s.n : '花式駕駛', amount: pay2, final: true });
        s.pts = 0; s.n = 0;
      }
    }
    if (v && v.driver === 'player' && !isBoat(v) && Math.abs(v.speed || 0) > 18 && P().alive !== false) {
      var vs = S().vehicles || [];
      for (i = 0; i < vs.length; i++) {
        var o = vs[i]; if (o === v || o.dead || !o.pos) continue;
        var dx = o.pos.x - v.pos.x, dz = o.pos.z - v.pos.z; if (dx * dx + dz * dz > 49) continue;
        var gap = Math.sqrt(dx * dx + dz * dz) - (v.radius || 1.2) - (o.radius || 1.2);
        if (gap > 0.1 && gap < 1.3 && t - (o._nm || -99) > 5) { o._nm = t; styleAdd('險些擦撞', 40); }
      }
    }
    // airtime
    if (v && v.driver === 'player' && !isBoat(v)) {
      var h = v.pos.y - (v.gY || 0);
      if (h > 0.45) {
        if (!V7.air) V7.air = { t: 0, x: v.pos.x, z: v.pos.z, mh: 0 };
        V7.air.t += dt; if (h > V7.air.mh) V7.air.mh = h;
      } else if (V7.air) {
        var a = V7.air; V7.air = null;
        var dist = Math.sqrt(d2(a.x, a.z, v.pos.x, v.pos.z));
        if (a.t >= 2 && dist > 10) {
          var amt = Math.round((150 + a.t * 100 + dist * 8) / 10) * 10;
          emit('activityPayout', { id: 'stunt', title: '特技跳躍', amount: amt });
          addMoney(amt); stats.stunts++; stats.styleEarned += amt;
          emit('stunt', { time: a.t, dist: dist, amount: amt });
          emit('stylePopup', { text: '特技跳躍！滯空 ' + a.t.toFixed(1) + ' 秒 · ' + Math.round(dist) + ' 公尺', amount: amt, final: true });
          feed('特技跳躍 +$' + amt);
        }
      }
    } else V7.air = null;
    // remember who drove nearby cars (hijack bonus)
    var pp = P().pos, vs2 = S().vehicles || [];
    for (i = 0; i < vs2.length; i++) { var q = vs2[i]; if (q.pos && q.driver !== 'player' && Math.abs(q.pos.x - pp.x) < 12 && Math.abs(q.pos.z - pp.z) < 12) q._d7 = q.driver; }
  }
  function hookV7() {
    if (!G.on) return;
    G.on('vehicleEntered', function (d) {
      var v = d && d.vehicle; if (!v) return;
      var prev = v._d7; v._d7 = null;
      if (prev === 'ai' || prev === 'cop') {
        var amt = prev === 'cop' ? 200 : 100; stats.hijacks++;
        emit('activityPayout', { id: 'hijack', title: '劫車', amount: amt });
        addMoney(amt); emit('stylePopup', { text: prev === 'cop' ? '搶走警車' : '劫車', amount: amt, final: true });
      }
    });
    G.on('pedKilled', function (d) {
      var p = d && d.ped; if (!p) return;
      dropOrb(p.pos);
      var v = P().vehicle; if (v && Math.abs(v.speed || 0) > 6 && p.role !== 'clerk') styleAdd('飛車擊殺', 60);
    });
    G.on('copKilled', function (d) {
      var p = d && d.cop; if (!p) return;
      dropOrb(p.pos);
      var v = P().vehicle; if (v && Math.abs(v.speed || 0) > 6) styleAdd('飛車擊殺警察', 90);
    });
    G.on('playerDied', function () { if (ACT) endAct(false, '你倒下了'); V7.style.pts = 0; V7.style.n = 0; V7.style.t = 0; });
    G.on('busted', function () { if (ACT) endAct(false, '你被逮捕了'); });
    G.on('start', function () { V7.hintT = 25; });
  }

  /* ---- daily bounty board ---- */
  var BOUNTY_T = [
    { k: 'kills', text: '擊倒 {n} 名目標', n: [6, 10, 15], r: [400, 700, 1100] },
    { k: 'distanceDriven', text: '駕駛 {n} 公尺', n: [1500, 3000, 5000], r: [350, 650, 1000] },
    { k: 'stunts', text: '完成 {n} 次特技跳躍', n: [1, 2, 4], r: [500, 900, 1500] },
    { k: 'shards', text: '收集 {n} 片霓虹碎片', n: [1, 2, 3], r: [400, 700, 1000] },
    { k: 'jobsDone', text: '完成 {n} 項載客/外送/賽車活動', n: [1, 2, 3], r: [450, 800, 1200] },
    { k: 'hijacks', text: '劫走 {n} 輛行駛中的車', n: [2, 3, 5], r: [350, 600, 900] }
  ];
  function dayKey() { var d = new Date(); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
  function genBounty() {
    var key = dayKey(), h = 7; for (var i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
    var pool = BOUNTY_T.slice(), items = [];
    for (var n = 0; n < 3; n++) {
      var ix = h % pool.length, T = pool.splice(ix, 1)[0], tier = (h >>> 3) % 3; h = (h * 1103515245 + 12345) >>> 0;
      items.push({ k: T.k, text: T.text.replace('{n}', T.n[tier]), target: T.n[tier], reward: T.r[tier], base: stats[T.k] || 0, claimed: false });
    }
    V7.bounty = { day: key, items: items };
  }
  function updateBounty() {
    if (!V7.bounty || V7.bounty.day !== dayKey()) genBounty();
    V7.bounty.items.forEach(function (it) {
      if (it.claimed) return;
      if ((stats[it.k] || 0) - it.base >= it.target) {
        it.claimed = true; stats.bountiesDone++;
        emit('activityPayout', { id: 'bounty', title: '每日懸賞', amount: it.reward });
        addMoney(it.reward); banner('懸賞完成', it.text + ' +$' + it.reward, '#ffb347');
      }
    });
  }
  function bountyList() {
    if (!V7.bounty) genBounty();
    return V7.bounty.items.map(function (it) {
      return { text: it.text, progress: Math.min(it.target, Math.max(0, Math.floor((stats[it.k] || 0) - it.base))), target: it.target, reward: it.reward, done: it.claimed };
    });
  }

  /* ---- activities ---- */
  var ACT = null, actObj = null;
  var ACT_DEFS = [
    { id: 'race', title: '街頭賽車', desc: '駕車與 2 台對手競速，跑完 8 個檢查點', reward: '最高 $1500', veh: true },
    { id: 'trial', title: '計時賽', desc: '獨自挑戰檢查點，在時限內完賽賺獎金', reward: '最高 $900', veh: true },
    { id: 'taxi', title: '計程車載客', desc: '接乘客並準時送達，越快小費越多', reward: '$150 起', veh: true },
    { id: 'delivery', title: '快遞外送', desc: '取件後限時送到目的地', reward: '$200 起', veh: true },
    { id: 'ambulance', title: '救護任務', desc: '接傷患並火速送往最近的診所', reward: '$300 起', veh: true },
    { id: 'vigilante', title: '義警行動', desc: '限時擊倒 6 名街頭歹徒', reward: '$1800', veh: false },
    { id: 'arena', title: '生存競技場', desc: '撐過 3 波敵人的圍攻', reward: '最高 $4000', veh: false }
  ];
  function defOf(id) { for (var i = 0; i < ACT_DEFS.length; i++) if (ACT_DEFS[i].id === id) return ACT_DEFS[i]; return null; }
  function whyNot(def) {
    var st = S(); if (!st.running) return '遊戲尚未開始';
    if (P().alive === false) return '現在無法進行';
    if (st.paused || cut.busy || st.cutscene) return '目前無法進行';
    if (run) return '主線任務進行中';
    if (ACT && ACT.id !== def.id) return '已有進行中的活動';
    if (wanted() > 0) return '先甩掉警察';
    if (def.veh) { var v = P().vehicle; if (!v || v.dead || isBoat(v)) return '請先駕駛一輛車'; }
    return null;
  }
  function getActivities() {
    var list = ACT_DEFS.map(function (d) {
      var active = !!(ACT && ACT.id === d.id), why = active ? null : whyNot(d);
      return { id: d.id, title: d.title, desc: d.desc, reward: d.reward, active: active, available: !why, why: why || '' };
    });
    return { activities: list, bounties: bountyList(), shards: { got: shardCount(), total: 20 }, current: ACT ? { id: ACT.id, title: ACT.title } : null,
      stats: { stunts: stats.stunts, racesWon: stats.racesWon, jobsDone: stats.jobsDone, hijacks: stats.hijacks } };
  }
  function actBanner(t, txt, col) {
    var c = col || '#ffd23c'; S().storyBanner = { title: t, text: txt || '', color: c, until: now() + 2.2 };
    emit('storyBanner', { title: t, text: txt || '', color: c });
  }
  function setActObj(x, z, label) {
    if (x == null) { if (actObj && S().objective === actObj) S().objective = null; actObj = null; return; }
    if (!actObj || S().objective !== actObj) {
      actObj = { pos: window.THREE ? new THREE.Vector3(x, 0, z) : { x: x, y: 0, z: z }, label: label || '', type: 'activity' };
      S().objective = actObj;
    }
    actObj.pos.x = x; actObj.pos.z = z; actObj.label = label || '';
  }
  function beginAct(def, o) {
    o.id = def.id; o.title = def.title; o.t = 0; ACT = o;
    o.pub = S().activity = { id: def.id, title: def.title, text: '', timer: null, timerMode: '', progress: '' };
    emit('activityStart', { id: def.id, title: def.title });
    return true;
  }
  function endAct(ok, msg, pay2) {
    var o = ACT; if (!o) return;
    ACT = null;
    if (o.cleanup) try { o.cleanup(); } catch (e) {}
    setBeam('act', null); setBeam('act2', null); setActObj(null);
    S().activity = null;
    if (ok && pay2 > 0) { emit('activityPayout', { id: o.id, title: o.title, amount: pay2 }); addMoney(pay2); }
    if (ok) { stats.jobsDone++; }
    actBanner(ok ? o.title + '完成' : o.title + '失敗', (msg || '') + (ok && pay2 > 0 ? ' +$' + pay2 : ''), ok ? '#4be3a0' : '#ff5a5a');
    feed(o.title + (ok ? '完成' : '失敗') + (msg ? '：' + msg : '') + (ok && pay2 > 0 ? ' +$' + pay2 : ''));
    emit('activityEnd', { id: o.id, title: o.title, success: !!ok, payout: ok ? pay2 || 0 : 0 });
  }
  function abortActivity() { if (ACT) endAct(false, '已放棄'); return true; }
  function startActivity(id) {
    var def = defOf(id); if (!def) return false;
    if (ACT && ACT.id === id) return abortActivity();
    if (inInterior()) { feed('先離開室內'); return false; }
    var why = whyNot(def); if (why) { feed(why); return false; }
    var ok = false;
    try {
      if (id === 'race') ok = startRace(def, true);
      else if (id === 'trial') ok = startRace(def, false);
      else if (id === 'taxi' || id === 'delivery' || id === 'ambulance') ok = startJob(def);
      else if (id === 'vigilante' || id === 'arena') ok = startFight(def);
      else if (id === 'casino') { if (G.ui && G.ui.openCasino) { G.ui.openCasino(); return true; } feed('賭場暫時無法使用'); return false; }
      else ok = v8StartActivity(id, def);
    } catch (e) { if (window.console) console.error('[story] activity', e); ok = false; if (ACT) endAct(false, '發生錯誤'); }
    return !!(ok && ACT);
  }
  function pRand() { return G.world && G.world.randomRoadPoint ? G.world.randomRoadPoint() : roadNear(rand(-200, 200), rand(-200, 200)); }
  function findRoadAt(minD, maxD, from) {
    var best = null, bdv = Infinity, mid = (minD + maxD) / 2;
    for (var i = 0; i < 60; i++) {
      var q = pRand(); if (!q || isWater(q.x, q.z)) continue;
      var d = Math.sqrt(d2(q.x, q.z, from.x, from.z)); if (d >= minD && d <= maxD) return { x: q.x, z: q.z };
      if (Math.abs(d - mid) < bdv) { bdv = Math.abs(d - mid); best = { x: q.x, z: q.z }; }
    }
    return best;
  }
  function wrapA(a) { while (a > Math.PI) a -= 6.2832; while (a < -Math.PI) a += 6.2832; return a; }

  /* race */
  function buildPath(len) {
    var w = G.world; if (!w || !w.roads || !w.roads.length) return null;
    var pp = pPos(), bl = -1, bi = 0, bd = Infinity, j, k;
    for (j = 0; j < w.roads.length; j++) { var lp = w.roads[j]; for (k = 0; k < lp.length; k++) { var dd = d2(lp[k].x, lp[k].z, pp.x, pp.z); if (dd < bd) { bd = dd; bl = j; bi = k; } } }
    if (bl < 0) return null;
    var loop = w.roads[bl], n = loop.length, path = [{ x: loop[bi].x, z: loop[bi].z }], cum = [0], total = 0, i = bi, guard = 0;
    while (total < len && guard++ < 4000) {
      i = (i + 1) % n; var q = loop[i], pr = path[path.length - 1], d = Math.sqrt(d2(q.x, q.z, pr.x, pr.z));
      if (d < 1) continue; total += d; path.push({ x: q.x, z: q.z }); cum.push(total);
    }
    var back = [];
    for (k = 0; k < 2; k++) { var a0 = loop[(bi - 1 - k + n * 4) % n], a1 = loop[(bi - k + n * 4) % n]; back.push({ x: a0.x, z: a0.z, yaw: Math.atan2(a1.x - a0.x, a1.z - a0.z) }); }
    return { path: path, cum: cum, total: total, back: back };
  }
  function startRace(def, withRivals) {
    var pth = buildPath(withRivals ? 620 : 520); if (!pth || pth.path.length < 8) { feed('附近找不到適合的賽道'); return false; }
    var N = 8, cps = [], cpCum = [], target = pth.total / N, nx = target;
    for (var i = 1; i < pth.path.length && cps.length < N; i++) {
      if (pth.cum[i] >= nx - 0.01 || i === pth.path.length - 1) { cps.push(pth.path[i]); cpCum.push(pth.cum[i]); nx += target; }
    }
    var o = { kind: 'race', rivals: withRivals, path: pth.path, cum: pth.cum, total: pth.total, cps: cps, cpCum: cpCum, cpi: 0, riv: [], countdown: 3.4, lastCn: 99, running: false, elapsed: 0,
      limit: pth.total / 11 + 45, exitT: 0, cleanup: function () { for (var r = 0; r < o.riv.length; r++) removeVeh(o.riv[r].v); o.riv.length = 0; } };
    beginAct(def, o);
    if (withRivals) {
      var types = ['sports', 'muscle'];
      for (var r = 0; r < 2; r++) {
        var b = pth.back[r], v = spawnVeh(types[r], b, b.yaw);
        if (v) { v.driver = 'race'; v.hp = v.maxHp = 3000; v.rival = true; o.riv.push({ v: v, i: 1, fin: null, skill: 0.35 + r * 0.3, stuckT: 0 }); }
      }
    }
    actBanner(def.title, '前往檢查點，第一名獨拿大獎', '#ff4fa3');
    return true;
  }
  function raceProgress(o) {
    var pp = pPos(), ix = Math.min(o.cpi, o.cps.length - 1), c = o.cps[ix];
    return o.cpCum[ix] - Math.sqrt(d2(pp.x, pp.z, c.x, c.z));
  }
  function updateRace(dt) {
    var o = ACT, a = o.pub, v = P().vehicle, pp = pPos(), r, c, i;
    var cur = o.cps[Math.min(o.cpi, o.cps.length - 1)], nxt = o.cps[o.cpi + 1];
    setBeam('act', cur, 0xff4fa3, 1.3); setBeam('act2', nxt || null, 0x4fd8ff, 0.7); setActObj(cur.x, cur.z, '檢查點 ' + (o.cpi + 1) + '/' + o.cps.length);
    if (!o.running) {
      o.countdown -= dt; var cn = Math.ceil(o.countdown);
      if (cn !== o.lastCn) { o.lastCn = cn; if (cn > 0 && cn <= 3) actBanner(String(cn), '準備起跑', '#ffd23c'); else if (cn <= 0) actBanner('出發！', '', '#4be3a0'); }
      a.text = '起跑倒數 ' + Math.max(0, cn); a.timer = null; a.progress = '';
      for (i = 0; i < o.riv.length; i++) { c = o.riv[i].v.control; c.throttle = 0; c.brake = 1; c.steer = 0; }
      if (o.countdown <= 0) o.running = true;
      return;
    }
    o.elapsed += dt;
    if (!v || v.dead) { o.exitT += dt; if (o.exitT > 12) { endAct(false, '你離開了賽車'); return; } } else o.exitT = 0;
    if (o.elapsed > o.limit) { endAct(false, '超過時限'); return; }
    var myProg = raceProgress(o), ahead = 0;
    for (i = 0; i < o.riv.length; i++) {
      r = o.riv[i]; var rv = r.v, ctl = rv.control;
      if (!rv || rv.dead || rv._aiRemoved) continue;
      if (r.fin != null) { ctl.throttle = 0; ctl.brake = 1; ctl.steer = 0; continue; }
      var tw = o.path[Math.min(r.i, o.path.length - 1)], dx = tw.x - rv.pos.x, dz = tw.z - rv.pos.z, dist = Math.sqrt(dx * dx + dz * dz);
      if (dist < 10) { r.i++; if (r.i >= o.path.length) { r.fin = o.elapsed; continue; } }
      var diff = wrapA(Math.atan2(dx, dz) - rv.yaw), prog = o.cum[Math.min(r.i, o.cum.length - 1)] - dist;
      var want = (22 + r.skill * 7) * (1 - 0.45 * Math.min(1, Math.abs(diff) / 1.2));
      if (prog > myProg + 50) want *= 0.8; else if (prog < myProg - 40) want *= 1.15;
      var spd = rv.speed || 0;
      ctl.steer = Math.max(-1, Math.min(1, diff * 2)); ctl.throttle = spd < want ? 1 : 0; ctl.brake = spd > want + 4 ? 0.5 : 0; ctl.handbrake = false;
      if (Math.abs(spd) < 1.5) {
        r.stuckT += dt;
        if (r.stuckT > 2.5) { r.stuckT = 0; var pw = o.path[Math.max(0, r.i - 1)]; rv.pos.set(pw.x, 0, pw.z); rv.yaw = Math.atan2(tw.x - pw.x, tw.z - pw.z); rv.speed = 0; if (rv.vel) { rv.vel.x = 0; rv.vel.z = 0; } }
      } else r.stuckT = 0;
      if (prog > myProg) ahead++;
    }
    if (d2(pp.x, pp.z, cur.x, cur.z) < 14 * 14) {
      o.cpi++; emit('checkpoint', { index: o.cpi });
      if (o.cpi >= o.cps.length) {
        var rank = 1; for (i = 0; i < o.riv.length; i++) if (o.riv[i].fin != null) rank++;
        var pay2, msg;
        if (o.rivals) { pay2 = rank === 1 ? 1500 : rank === 2 ? 800 : 300; msg = '第 ' + rank + ' 名（' + o.elapsed.toFixed(1) + ' 秒）'; if (rank === 1) stats.racesWon++; }
        else { var par = o.total / 22; pay2 = o.elapsed <= par ? 900 : o.elapsed <= par * 1.3 ? 600 : 300; msg = '用時 ' + o.elapsed.toFixed(1) + ' 秒'; stats.racesWon++; }
        endAct(true, msg, pay2); return;
      }
      feed('檢查點 ' + o.cpi + '/' + o.cps.length);
    }
    a.text = o.rivals ? '依序通過檢查點，名次 ' + (1 + ahead) + '/' + (o.riv.length + 1) : '依序通過檢查點，盡快完賽';
    a.progress = '檢查點 ' + o.cpi + '/' + o.cps.length; a.timer = o.limit - o.elapsed; a.timerMode = 'left';
  }

  /* taxi / delivery / ambulance */
  function startJob(def) {
    var id = def.id, from = pPos(), pick = findRoadAt(110, 230, from); if (!pick) { feed('附近沒有可用的地點'); return false; }
    var o = { kind: 'job', stage: 'pickup', pick: pick, dest: null, ped: null, limit: 0, left: 0, base: 0, offFoot: 0, pickT: 120,
      cleanup: function () { if (o.ped && o.ped.alive) removePed(o.ped); o.ped = null; } };
    if (id === 'taxi' || id === 'ambulance') {
      let pair = G.ai?.pickupPair?.(pick);
      for (let i = 0; !pair && i < 5; i++) {
        const next = findRoadAt(110, 230, from);
        if (next) pair = G.ai?.pickupPair?.(next);
      }
      if (!pair) { feed('找不到安全接客點'); return false; }
      o.pick = pair.stop;
      var ped = mkPed(pair.wait.x, pair.wait.z, 'fare', pair.wait, 1);
      if (!ped) { feed('無法生成接送對象'); return false; }
      ped.role = 'fare'; o.ped = ped;
    }
    beginAct(def, o);
    actBanner(def.title, id === 'delivery' ? '前往取件點拿包裹' : id === 'ambulance' ? '前往現場接送傷患' : '前往接乘客', '#ffd23c');
    return true;
  }
  function updateJob(dt) {
    var o = ACT, a = o.pub, id = o.id, pp = pPos(), v = P().vehicle, who = id === 'delivery' ? '包裹' : id === 'ambulance' ? '傷患' : '乘客';
    if (o.stage === 'pickup') {
      o.pickT -= dt; a.timer = o.pickT; a.timerMode = 'left';
      const target = !v && o.ped ? o.ped.pos : o.pick;
      setBeam('act', target, 0xffd23c, 1); setActObj(target.x, target.z, '接' + who);
      if (o.ped) { if (!o.ped.alive) { endAct(false, who + '出事了'); return; } pinPed(o.ped, pp.x, pp.z); }
      a.text = '前往' + (id === 'delivery' ? '取件點' : '接' + who + '的地點'); a.progress = '';
      var dd = d2(pp.x, pp.z, target.x, target.z), slow = !v || Math.abs(v.speed || 0) < 9;
      if (o.pickT <= 0) { endAct(false, '來不及趕到'); return; }
      if (dd < (v ? 8 * 8 : 4 * 4) && slow) {
        if (o.ped) { removePed(o.ped); o.ped = null; }
        o.stage = 'drop';
        if (id === 'ambulance') {
          var best = null, bd = Infinity, far = null, fd = -1;
          for (var i = 0; i < V7.clinics.length; i++) { var cd = Math.sqrt(d2(V7.clinics[i].door.x, V7.clinics[i].door.z, pp.x, pp.z)); if (cd >= 120 && cd < bd) { bd = cd; best = V7.clinics[i].door; } if (cd > fd) { fd = cd; far = V7.clinics[i].door; } }
          o.dest = best || far || findRoadAt(250, 500, pp);
        } else o.dest = findRoadAt(260, 520, pp);
        if (!o.dest) { endAct(false, '找不到目的地'); return; }
        var dist = Math.sqrt(d2(o.dest.x, o.dest.z, pp.x, pp.z));
        o.limit = o.left = dist * 1.35 / 16 + 20;
        o.base = id === 'delivery' ? 150 + dist * 0.8 : id === 'ambulance' ? 250 + dist * 1.0 : 120 + dist * 0.6;
        actBanner('已' + (id === 'delivery' ? '取得包裹' : '接到' + who), '送往目的地：' + Math.round(dist) + ' 公尺', '#4be3a0');
      }
      return;
    }
    o.left -= dt; a.timer = o.left; a.timerMode = 'left';
    setBeam('act', o.dest, 0x4be3a0, 1.2); setActObj(o.dest.x, o.dest.z, id === 'ambulance' ? '送往診所' : '送達目的地');
    a.text = (id === 'delivery' ? '把包裹送到目的地' : id === 'ambulance' ? '把傷患送到診所' : '載乘客到目的地') + (v ? '' : '（請回到車上）');
    a.progress = '';
    if (!v) { o.offFoot += dt; if (o.offFoot > 25) { endAct(false, '你把' + who + '丟下了'); return; } } else o.offFoot = 0;
    if (v && v.dead) { endAct(false, '載具毀損'); return; }
    if (o.left <= 0) { endAct(false, '超過時限'); return; }
    if (d2(pp.x, pp.z, o.dest.x, o.dest.z) < 9 * 9) {
      var frac = clamp01(o.left / o.limit), tip = Math.round(o.base * 0.6 * frac / 5) * 5, tot = Math.round(o.base / 5) * 5 + tip;
      endAct(true, '小費 $' + tip, tot);
    }
  }

  /* vigilante / arena */
  function startFight(def) {
    var o, pp = pPos();
    if (def.id === 'vigilante') {
      var c = G.world && G.world.randomSidewalkPoint ? G.world.randomSidewalkPoint() : null, tries = 0;
      while (G.world && G.world.randomSidewalkPoint && (!c || Math.sqrt(d2(c.x, c.z, pp.x, pp.z)) < 60 || Math.sqrt(d2(c.x, c.z, pp.x, pp.z)) > 140) && tries++ < 40) c = G.world.randomSidewalkPoint();
      if (!c) c = { x: pp.x + 80, z: pp.z };
      o = { kind: 'fight', center: c, total: 0, left: 150, cleanup: function () { clearGang(); } };
      beginAct(def, o); spawnGang(6, c.x, c.z, 6); o.total = gang.length;
      if (o.total < 6) { endAct(false, '無法生成目標'); return false; }
      actBanner(def.title, '擊倒街頭歹徒 ×' + o.total, '#ff5a5a');
    } else {
      const center = encounterCenter(pp);
      if (!center) return false;
      o = { kind: 'fight', center: center, wave: 0, waves: [4, 6, 8], pause: 2.5, total: 0, cleanup: function () { clearGang(); } };
      beginAct(def, o);
      setActObj(center.x, center.z, '競技場');
      actBanner(def.title, '撐過 3 波敵人', '#ff5a5a');
    }
    return true;
  }
  function updateFight(dt) {
    var o = ACT, a = o.pub, id = o.id, pp = pPos(), alive = gangAlive(), i, best = null, bd = Infinity;
    for (i = 0; i < gang.length; i++) if (gang[i].alive && hasPed(gang[i])) { var dd = d2(pp.x, pp.z, gang[i].pos.x, gang[i].pos.z); if (dd < bd) { bd = dd; best = gang[i]; } }
    if (best) { setBeam('act', best.pos, 0xff4040, 0.8); setActObj(best.pos.x, best.pos.z, '目標'); }
    else if (id === 'arena') { setBeam('act', o.center, 0xffd23c, 1); setActObj(o.center.x, o.center.z, '競技場'); }
    else { setBeam('act', null); setActObj(null); }
    if (id === 'vigilante') {
      o.left -= dt; a.timer = o.left; a.timerMode = 'left';
      var down = o.total - alive; a.progress = '擊倒 ' + down + '/' + o.total; a.text = '擊倒所有街頭歹徒';
      if (alive === 0) { endAct(true, '全部歹徒已被制伏', 1800 + Math.round(o.left) * 5); return; }
      if (o.left <= 0) endAct(false, '時間到');
    } else {
      a.timer = null;
      if (alive === 0) {
        if (o.wave >= o.waves.length) { endAct(true, '全數撐過', 4000); return; }
        o.pause -= dt;
        a.text = '第 ' + (o.wave + 1) + ' 波即將開始…'; a.progress = '第 ' + o.wave + '/' + o.waves.length + ' 波';
        if (o.pause <= 0) {
          if (o.wave > 0) { addMoney(400); feed('第 ' + o.wave + ' 波完成 +$400'); }
          var n = o.waves[o.wave]; o.wave++; o.pause = 3.5; clearGang();
          spawnGang(n, o.center.x, o.center.z, 24); o.total = gang.length;
          if (o.total < n) { endAct(false, '無法生成敵人'); return; }
          actBanner('第 ' + o.wave + ' 波', '敵人 ×' + o.total, '#ff5a5a');
        }
      } else { a.text = '擊倒所有敵人'; a.progress = '第 ' + o.wave + '/' + o.waves.length + ' 波 · 剩餘 ' + alive; o.pause = 3.5; }
    }
  }
  function updateActivity(dt) {
    if (!ACT) { return; }
    if (run) { endAct(false, '主線任務開始'); return; }
    if (P().alive === false) return;
    if (ACT.kind === 'race') updateRace(dt); else if (ACT.kind === 'job') updateJob(dt); else if (ACT.kind === 'fight') updateFight(dt); else if (ACT.kind === 'v8' && ACT.upd) ACT.upd(ACT, dt);
  }

  function v7Blips() {
    var b = [], i, pp = P().pos;
    for (i = 0; i < V7.clinics.length; i++) b.push({ x: V7.clinics[i].door.x, z: V7.clinics[i].door.z, type: 'shop', sub: 'clinic', color: '#39ff7a', label: '+', name: V7.clinics[i].name });
    for (i = 0; i < V7.shardList.length; i++) { var s = V7.shardList[i]; if (!V7.shards[s.id] && d2(pp.x, pp.z, s.x, s.z) < 90 * 90) b.push({ x: s.x, z: s.z, type: 'shard', color: '#35f4ff', label: '', name: '霓虹碎片' }); }
    return b;
  }
  function v7Init() {
    var p = P(); if (p.armor == null) p.armor = 0; p.maxArmor = MAX_ARMOR;
    hookV7(); genShards(); stats.shards = shardCount();
    if (!V7.bounty || V7.bounty.day !== dayKey()) genBounty();
  }
  function v7Update(dt) {
    var p = P(); if (p.armor == null) p.armor = 0; p.maxArmor = MAX_ARMOR;
    if (!window.THREE || !G.scene) return;
    if (!V7.built) buildFixedPickups();
    buildClinics();
    updatePickups(dt); updateClinics(dt); updateShards(dt); updateStyle(dt); updateActivity(dt);
    V7.clinicT -= dt; if (V7.clinicT <= 0) { V7.clinicT = 1; updateBounty(); }
    V7.hintT -= dt; if (V7.hintT <= 0) { V7.hintT = 1e9; feed('提示：按 ↑ 開手機，「活動」可開始賽車、載客、外送等玩法'); }
    var keys = (G.input && G.input.keys) || {}, st = S();
    var kx = !!keys.KeyX, kv = !!keys.KeyV;
    if (((kx && !V7.prevX) || (kv && !V7.prevV)) && !st.phoneOpen && !st.paused && !st.uiModal && !st.chatOpen && onFoot() && nearestDoor()) { if (kx && !V7.prevX) buyMedkit(); else buyArmor(); }
    V7.prevX = kx; V7.prevV = kv;
  }

  /* ================================================================== v8 (Systems): inventory, rep, try-on, shops, new activities */
  var V8 = { owned: { lucia: [], jason: [] }, inv: { drink: 2, snack: 2, medkit: 1 }, chips: 1000, gPrev: false, gEdge: false, flashOn: false, flashLight: null,
    wp: null, lastRep: 0, bobber: null, repT: 0 };
  stats.heists = 0; stats.fishCaught = 0; stats.chaseWins = 0;
  var ITEMS = {
    drink: { name: '能量飲料', price: 8, desc: '回復 15 生命', ic: '🥤' },
    snack: { name: '零食', price: 10, desc: '回復 25 生命', ic: '🍪' },
    medkit: { name: '急救包', price: 60, desc: '生命回滿', ic: '🩹' },
    armor: { name: '防彈衣', price: 150, desc: '護甲補滿', ic: '🛡' },
    lockpick: { name: '開鎖器', price: 80, desc: '撬開附近載具；搶劫時間減半', ic: '🔑' },
    flashlight: { name: '手電筒', price: 40, desc: '開關手電筒（夜間照明）', ic: '🔦' }
  };
  var ITEM_ORDER = ['drink', 'snack', 'medkit', 'armor', 'lockpick', 'flashlight'];
  var STORE_STOCK = { convenience: ['drink', 'snack', 'medkit', 'flashlight'], gas: ['drink', 'snack', 'flashlight'], gun: ['armor', 'lockpick'], cafe: ['drink', 'snack'] };

  function rep() { var p = P(); if (typeof p.rep !== 'number') p.rep = 0; return p.rep; }
  function addRep(n, why) {
    var p = P(), b = rep(); p.rep = Math.max(-100, Math.min(100, b + n));
    if (p.rep !== b) emit('repChanged', { rep: p.rep, delta: p.rep - b, reason: why || '' });
    return p.rep;
  }
  function repTitle() { var r = rep(); return r >= 60 ? '街頭英雄' : r >= 25 ? '好市民' : r > -25 ? '路人' : r > -60 ? '麻煩人物' : '惡名昭彰'; }
  // 聲望高 → 折扣；聲望低 → 漲價
  function priceMul() { var r = rep(); return r >= 60 ? 0.85 : r >= 25 ? 0.93 : r <= -60 ? 1.3 : r <= -25 ? 1.15 : 1; }
  function adj(n) { return Math.max(1, Math.round(n * priceMul())); }
  function spend(n, label, grant) {
    n = Math.round(n);
    if (!Number.isSafeInteger(n) || n < 0) return false;
    if ((P().money || 0) < n) { feed('金額不足（需要 $' + n + '）'); return false; }
    addMoney(-n);
    if (grant) {
      const ok = G.player?.tryEquipment ? G.player.tryEquipment(grant, () => save(true)) : safe(() => grant() !== false);
      if (!ok) { addMoney(n); feed('購買失敗，請重新載入或檢查儲存空間'); return false; }
    }
    if (label) emit('shopPurchase', { item: label, cost: n });
    return true;
  }
  function invCount(id) { return Object.hasOwn(V8.inv, id) ? V8.inv[id] : 0; }
  function addItem(id, n = 1) { if (!Object.hasOwn(ITEMS, id) || !Number.isSafeInteger(n) || !n) return false; V8.inv[id] = Math.max(0, invCount(id) + n); emit('inventoryChanged', { id: id, count: V8.inv[id] }); return true; }
  function invList() {
    var out = [];
    for (var i = 0; i < ITEM_ORDER.length; i++) { var id = ITEM_ORDER[i]; if (invCount(id) > 0) out.push({ id: id, name: ITEMS[id].name, desc: ITEMS[id].desc, count: invCount(id), ic: ITEMS[id].ic }); }
    return out;
  }
  function buyItem(id, n = 1, useNow) {
    const it = ITEMS[id];
    if (!Object.hasOwn(ITEMS, id) || !Number.isSafeInteger(n) || n <= 0) return { ok: false, msg: '沒有這個商品' };
    var cost = adj(it.price) * n;
    if (!spend(cost, id)) return { ok: false, msg: '金額不足' };
    addItem(id, n);
    var msg = '購買 ' + it.name + ' ×' + n + '  -$' + cost;
    if (useNow) { var r = useItem(id); msg += '  ' + (r.msg || ''); }
    feed(msg); return { ok: true, msg: msg, cost: cost };
  }
  function setFlash(on) {
    V8.flashOn = !!on;
    try {
      if (!window.THREE || !G.camera) return;
      if (!V8.flashLight) {
        var l = new THREE.SpotLight(0xfff2cc, 1.6, 70, 0.5, 0.5, 1); l.position.set(0.2, -0.1, 0);
        l.target.position.set(0, 0, -12); G.camera.add(l); G.camera.add(l.target); V8.flashLight = l;
        if (G.scene && G.camera.parent !== G.scene) G.scene.add(G.camera);
      }
      V8.flashLight.visible = V8.flashOn;
    } catch (e) {}
  }
  function useItem(id) {
    var p = P(), it = ITEMS[id];
    if (!it || p.alive === false) return { ok: false, msg: '無法使用' };
    if (id === 'flashlight') { if (invCount(id) < 1) return { ok: false, msg: '沒有手電筒' }; setFlash(!V8.flashOn); return { ok: true, msg: V8.flashOn ? '手電筒已開啟' : '手電筒已關閉' }; }
    if (invCount(id) < 1) return { ok: false, msg: '沒有這個道具' };
    var msg = '';
    if (id === 'drink' || id === 'snack' || id === 'medkit') {
      var mx = p.maxHp || 100;
      if (p.hp >= mx) return { ok: false, msg: '生命值已滿' };
      var amt = id === 'drink' ? 15 : id === 'snack' ? 25 : mx;
      var got = healPlayer(amt); msg = '生命 +' + Math.round(got); emit('pickup', { kind: 'health', amount: got });
    } else if (id === 'armor') {
      if ((p.armor || 0) >= MAX_ARMOR) return { ok: false, msg: '護甲已滿' };
      addArmor(MAX_ARMOR); msg = '穿上防彈衣'; emit('pickup', { kind: 'armor', amount: MAX_ARMOR });
    } else if (id === 'lockpick') {
      var pp = p.pos, best = null, bd = 100, vs = S().vehicles || [];
      for (var i = 0; i < vs.length; i++) { var v = vs[i]; if (!v || v.dead || !v.pos) continue; var dd = d2(pp.x, pp.z, v.pos.x, v.pos.z); if (dd < bd) { bd = dd; best = v; } }
      if (!best) return { ok: false, msg: '附近沒有載具' };
      best.locked = false; best.alarm = false; msg = '撬開了車門';
      if (onFoot() && G.vehicle && G.vehicle.tryEnter && bd < 16) { try { G.vehicle.tryEnter(); msg += '並坐進去'; } catch (e) {} }
    }
    addItem(id, -1); feed(it.name + '：' + msg);
    return { ok: true, msg: msg };
  }
  function ownedOutfits(ch) {
    var l = (V8.owned[ch] || []).slice();
    var pl = G.player;
    if (pl && typeof pl.ownedOutfits === 'function') { try { (pl.ownedOutfits(ch) || []).forEach(function (id) { if (l.indexOf(id) < 0) l.push(id); }); } catch (e) {} }
    return l;
  }
  function outfitOwned(ch, id) { return ownedOutfits(ch).indexOf(id) >= 0; }
  function wearOutfit(ch, id) {
    story.outfits[ch] = id; applyOutfit(ch, id);
    emit('outfitChanged', { character: ch, seed: id, id: id });
  }
  function buyOutfit(ch, id, price) {
    price = Math.max(0, Math.round(price || 0));
    if (outfitOwned(ch, id)) { wearOutfit(ch, id); return { ok: true, free: true, msg: '已換上（已擁有）' }; }
    var cost = adj(price);
    if ((P().money || 0) < cost) { feed('金額不足'); return { ok: false, msg: '金額不足' }; }
    addMoney(-cost);
    if (!V8.owned[ch]) V8.owned[ch] = [];
    V8.owned[ch].push(id);
    const previous = story.outfits[ch];
    const wear = () => wearOutfit(ch, id);
    if (G.player?.tryEquipment) {
      if (!G.player.tryEquipment(wear, () => save(true), ch)) {
        V8.owned[ch].pop();
        story.outfits[ch] = previous;
        addMoney(cost);
        return { ok: false, msg: '無法儲存，未扣款' };
      }
    } else { wear(); save(true); }
    emit('shopPurchase', { item: 'outfit', cost: cost, outfit: id });
    feed(charName(ch) + '買下並換上新衣服  -$' + cost);
    return { ok: true, cost: cost, msg: '購買完成  -$' + cost };
  }
  function refillAmmo(price) {
    var cost = adj(price == null ? 200 : price);
    var pl = G.player;
    if (!spend(cost, 'ammo', () => pl?.refillAmmo?.() !== false)) return false;
    if (pl && !pl.tryEquipment) {
      // Legacy player builds unlock these with the ammunition bundle.
      if (!pl.weaponList) for (const id of ['smg', 'shotgun']) safe(() => pl.unlockWeapon?.(id));
      var ws = pl.weapons;
      if (ws && ws.length) for (var i = 0; i < ws.length; i++) if (ws[i] && ws[i].max != null) ws[i].clip = ws[i].max;
      if (pl.weapon && pl.weapon.max != null) pl.weapon.clip = pl.weapon.max;
      if (pl.ammo && pl.ammo.max != null) pl.ammo.clip = pl.ammo.max;
    }
    feed('彈藥已補滿  -$' + cost); emit('ammoRefill', {}); return true;
  }
  function setWaypoint(x, z, name) {
    if (x == null) { V8.wp = null; return; }
    V8.wp = { x: x, z: z, name: name || '標記地點' }; feed('已在地圖標記：' + V8.wp.name);
  }

  /* ---- shop entry points (UI owns the panels; fall back gracefully) ---- */
  function openShopUI(s) {
    var ui = G.ui;
    if (s.type === 'clothes') {
      if (ui && ui.openTryOn) { ui.openTryOn(s); return true; }
      feed('試衣間暫時無法使用'); return false;
    }
    if (s.type === 'gun') {
      if (ui && ui.openGunShop) { ui.openGunShop(s); return true; }
      return refillAmmo(200);
    }
    if (ui && ui.openStore) { ui.openStore(s); return true; }
    var p = P();
    if (p.hp >= p.maxHp) { feed('你不餓'); return false; }
    if (!pay(adj(10))) return false;
    healPlayer(25); feed('零食 +25 生命'); return true;
  }

  /* ---- new activities ---- */
  var V8ACT = {}, V8_DEFS = [
    { id: 'heist', title: '搶劫小店', desc: '撬開保險箱後甩開警察逃跑', reward: '$900 起', veh: false },
    { id: 'chase', title: '飛車追逐', desc: '追上逃跑的車並攔停或撞毀它', reward: '$1400', veh: true },
    { id: 'bodyguard', title: '保鑣護送', desc: '護送 VIP 走到目的地，擊退埋伏', reward: '$1600', veh: false },
    { id: 'fishing', title: '釣魚', desc: '到岸邊拋竿，抓準時機收竿', reward: '依魚獲', veh: false },
    { id: 'jog', title: '慢跑', desc: '徒步跑完 4 個檢查點', reward: '$600 起', veh: false },
    { id: 'boxing', title: '拳擊擂台', desc: '徒手打倒 3 位對手', reward: '$1800', veh: false },
    { id: 'casino', title: '賭場（虛構籌碼）', desc: '21 點與輪盤，使用遊戲內籌碼', reward: '籌碼', veh: false },
    { id: 'drone', title: '無人機偵察', desc: '前往 3 個地點拍照（按 G）', reward: '$900', veh: false },
    { id: 'courier', title: '外送員', desc: '取餐後限時送到 3 個地址', reward: '$500 起', veh: false },
    { id: 'garbage', title: '垃圾清運', desc: '沿街收集 5 袋垃圾（開卡車更快）', reward: '$900', veh: false },
    { id: 'parkour', title: '跑酷收集', desc: '限時蒐集 8 顆高處光球（需要跳躍）', reward: '$1200', veh: false },
    { id: 'undercover', title: '警察臥底', desc: '混入幫派取得證據，別被識破', reward: '$2800', veh: false }
  ];
  ACT_DEFS.push.apply(ACT_DEFS, V8_DEFS);
  function sidewalkNear(minD, maxD, from) {
    var w = G.world;
    for (var i = 0; i < 50; i++) {
      var q = w && w.randomSidewalkPoint ? w.randomSidewalkPoint() : pRand(); if (!q || isWater(q.x, q.z)) continue;
      var d = Math.sqrt(d2(q.x, q.z, from.x, from.z)); if (d >= minD && d <= maxD) return { x: q.x, z: q.z };
    }
    return findRoadAt(minD, maxD, from);
  }
  function v8Act(def, kind, extra) {
    var o = { kind: 'v8', k: kind, steps: [], si: 0, started: {}, left: 0, limit: 0, footOnly: false, cleanup: function () {}, upd: null };
    for (var k in extra) o[k] = extra[k];
    beginAct(def, o); return o;
  }
  function pubTimer(o) { o.pub.timer = o.left; o.pub.timerMode = 'left'; }
  // generic step runner; returns 'done' when all steps finished
  function runSteps(o, dt) {
    var s = o.steps[o.si]; if (!s) return 'done';
    var a = o.pub, pp = pPos();
    if (!o.started[o.si]) { o.started[o.si] = true; if (s.onStart) s.onStart(o); if (ACT !== o) return; if (s.banner) actBanner(s.banner[0], s.banner[1], '#ffd23c'); }
    if (s.x != null) { setBeam('act', s, s.color || 0xffd23c, 1); setActObj(s.x, s.z, s.label); } else { setBeam('act', null); setActObj(null); }
    a.text = s.text || s.label || ''; a.progress = (o.si + 1) + '/' + o.steps.length;
    var done = false;
    if (s.check) done = !!s.check(o, dt);
    else {
      var inR = s.x != null && d2(pp.x, pp.z, s.x, s.z) < s.r * s.r && (!s.foot || onFoot());
      if (s.hold) {
        if (inR) s.t = (s.t || 0) + dt; else s.t = Math.max(0, (s.t || 0) - dt * 0.6);
        if (s.t > 0) a.progress += '  ' + Math.min(100, Math.round(100 * s.t / s.hold)) + '%';
        done = (s.t || 0) >= s.hold;
      } else if (s.key) { done = inR && V8.gEdge; if (inR) a.text = (s.text || s.label) + '（按 G）'; }
      else done = inR;
    }
    if (done) { if (s.onDone) s.onDone(o); o.si++; if (o.si < o.steps.length) { var nx = o.steps[o.si]; feed('下一步：' + (nx.label || '')); } }
    return o.si >= o.steps.length ? 'done' : 'run';
  }
  function v8CommonFail(o, dt) {
    if (P().alive === false) { endAct(false, '你倒下了'); return true; }
    if (o.limit > 0) { o.left -= dt; pubTimer(o); if (o.left <= 0) { endAct(false, '超過時限'); return true; } }
    if (o.footOnly && !onFoot()) { o.offT = (o.offT || 0) + dt; o.pub.text = '請下車徒步進行'; if (o.offT > 8) { endAct(false, '不能搭車'); return true; } } else o.offT = 0;
    return false;
  }
  function stepsUpd(o, dt) {
    if (v8CommonFail(o, dt)) return;
    if (o.extra && o.extra(o, dt)) return;
    if (runSteps(o, dt) === 'done') { var pay2 = typeof o.pay === 'function' ? o.pay(o) : o.pay; endAct(true, o.okMsg || '', pay2); }
  }

  // --- 搶劫小店
  V8ACT.heist = { start: function (def) {
    var pp = pPos(), best = null, bd = Infinity;
    for (var i = 0; i < shops.length; i++) { var s = shops[i]; if (s.type !== 'convenience' && s.type !== 'gas' && s.type !== 'clothes') continue; var dd = d2(pp.x, pp.z, s.door.x, s.door.z); if (dd < bd) { bd = dd; best = s; } }
    if (!best) { feed('附近沒有可搶的店'); return false; }
    var door = best.door, loot = Math.round(rand(500, 900) / 10) * 10, pick2 = invCount('lockpick') > 0;
    var o = v8Act(def, 'steps', { limit: 400, left: 400, loot: loot, upd: stepsUpd, okMsg: '成功帶著贓款逃脫' });
    o.pay = function () { return 400 + loot; };
    o.steps = [
      { label: '前往目標商店', x: door.x, z: door.z, r: 6, foot: true, text: '前往 ' + sName(best) },
      { label: '撬開保險箱', x: door.x, z: door.z, r: 7, foot: true, hold: pick2 ? 3 : 6, text: '待在店內，撬開保險箱', color: 0xff5a5a,
        onStart: function () { if (pick2) { addItem('lockpick', -1); feed('使用開鎖器，時間減半'); } setWanted(Math.max(wanted(), 2)); },
        onDone: function () { setWanted(Math.max(wanted(), 3)); emit('robberyCompleted', { shop: best.def, amount: loot, heist: true }); stats.robberies++; stats.heists++; addRep(-6, '搶劫'); feed('得手！快逃！'); } },
      { label: '甩開警察', x: null, text: '遠離現場並甩開通緝', check: function (o2, dt) {
          var far = d2(pPos().x, pPos().z, door.x, door.z) > 140 * 140;
          o2.calm = (far && wanted() === 0) ? (o2.calm || 0) + dt : 0; o2.pub.progress = far ? '已拉開距離' + (wanted() > 0 ? '，通緝中' : '') : '離開現場 140 m';
          return o2.calm > 3; } }
    ];
    actBanner(def.title, '前往商店，得手後甩開警察', '#ff5a5a'); return true;
  } };

  // --- 慢跑 / 無人機偵察 / 外送員 / 垃圾清運 / 警察臥底（步驟型）
  V8ACT.jog = { start: function (def) {
    var pp = pPos(), cur = { x: pp.x, z: pp.z }, pts = [];
    for (var i = 0; i < 4; i++) { var q = sidewalkNear(70, 130, cur); if (!q) { feed('找不到路線'); return false; } pts.push(q); cur = q; }
    var o = v8Act(def, 'steps', { limit: 170, left: 170, footOnly: true, upd: stepsUpd, okMsg: '體力超好' });
    o.pay = function () { return 600 + Math.round(Math.max(0, o.left) * 4 / 5) * 5; };
    o.steps = pts.map(function (q, k) { return { label: '檢查點 ' + (k + 1) + '/4', x: q.x, z: q.z, r: 5, foot: true, text: '用跑的！（Shift 奔跑）' }; });
    actBanner(def.title, '徒步依序跑完 4 個檢查點', '#4be3a0'); return true;
  } };
  V8ACT.drone = { start: function (def) {
    var pp = pPos(), cur = { x: pp.x, z: pp.z }, pts = [];
    for (var i = 0; i < 3; i++) { var q = sidewalkNear(60, 150, cur); if (!q) return false; pts.push(q); cur = q; }
    var o = v8Act(def, 'steps', { limit: 240, left: 240, upd: stepsUpd, okMsg: '偵察照片已回傳', pay: 900 });
    o.steps = pts.map(function (q, k) { return { label: '偵察點 ' + (k + 1) + '/3', x: q.x, z: q.z, r: 14, key: true, text: '抵達後拍照',
      onDone: function () { emit('photoRequest', { reason: 'drone', index: k }); } }; });
    actBanner(def.title, '到 3 個偵察點按 G 拍照', '#35f4ff'); return true;
  } };
  V8ACT.courier = { start: function (def) {
    var pp = pPos(), shop = null, bd = Infinity;
    for (var i = 0; i < shops.length; i++) { var s = shops[i]; if (s.type !== 'convenience' && s.type !== 'gas') continue; var dd = d2(pp.x, pp.z, s.door.x, s.door.z); if (dd < bd) { bd = dd; shop = s; } }
    var from = shop ? shop.door : pp, cur = { x: from.x, z: from.z }, pts = [];
    for (i = 0; i < 3; i++) { var q = sidewalkNear(80, 190, cur); if (!q) return false; pts.push(q); cur = q; }
    var o = v8Act(def, 'steps', { limit: 260, left: 260, upd: stepsUpd, okMsg: '全部送達，好評！' });
    o.pay = function () { return 500 + Math.round(Math.max(0, o.left) * 2 / 5) * 5; };
    o.steps = [{ label: '到店裡取餐', x: from.x, z: from.z, r: 7, text: '前往取餐：' + (shop ? sName(shop) : '商店') }].concat(pts.map(function (q, k) { return { label: '送達 ' + (k + 1) + '/3', x: q.x, z: q.z, r: 7, text: '把餐點送到客人手上' }; }));
    actBanner(def.title, '取餐後送到 3 個地址（機車最快）', '#ffb347'); return true;
  } };
  V8ACT.garbage = { start: function (def) {
    var pp = pPos(), cur = { x: pp.x, z: pp.z }, pts = [], truck = P().vehicle && P().vehicle.type === 'truck';
    for (var i = 0; i < 5; i++) { var q = findRoadAt(50, 140, cur); if (!q) return false; pts.push(q); cur = q; }
    var o = v8Act(def, 'steps', { limit: 220, left: 220, upd: stepsUpd, okMsg: '街道乾淨了' });
    o.pay = function () { return 900 + (P().vehicle && P().vehicle.type === 'truck' ? 300 : 0); };
    o.steps = pts.map(function (q, k) { return { label: '垃圾袋 ' + (k + 1) + '/5', x: q.x, z: q.z, r: 6, hold: 1.2, text: '靠近垃圾袋停留一下裝車', color: 0x9aff6a }; });
    actBanner(def.title, truck ? '卡車清運加成 +$300' : '提示：開卡車完成有加成', '#9aff6a'); return true;
  } };
  V8ACT.undercover = { start: function (def) {
    var pp = pPos(), a1 = sidewalkNear(80, 150, pp), a2 = a1 && sidewalkNear(70, 140, a1), a3 = a2 && sidewalkNear(80, 160, a2);
    if (!a3) return false;
    var o = v8Act(def, 'steps', { limit: 420, left: 420, upd: stepsUpd, okMsg: '證據已交給警方', pay: 2800,
      cleanup: function () { clearGang(); },
      extra: function () { if (wanted() >= 2) { endAct(false, '身分曝光，通緝過高'); return true; } return false; } });
    o.steps = [
      { label: '與線人接頭', x: a1.x, z: a1.z, r: 6, hold: 4, foot: true, text: '假裝交易，取得信任（別惹到警察）' },
      { label: '潛入幫派據點', x: a2.x, z: a2.z, r: 8, key: true, text: '偷拍幫派交易',
        onStart: function () { spawnGang(3, a2.x, a2.z, 10); if (gangAlive() < 3) endAct(false, '無法生成敵人'); }, onDone: function () { emit('photoRequest', { reason: 'evidence' }); clearGang(); addRep(5, '臥底'); } },
      { label: '把證據交給警方', x: a3.x, z: a3.z, r: 6, hold: 3, foot: true, text: '把證據交給接應的警探' }
    ];
    actBanner(def.title, '別被識破：通緝 2 星以上任務失敗', '#4fa3ff'); return true;
  } };

  // --- 跑酷收集
  V8ACT.parkour = { start: function (def) {
    if (!window.THREE || !G.scene) return false;
    var pp = pPos(), orbs = [], geo = new THREE.SphereGeometry(0.55, 12, 10), mat = new THREE.MeshBasicMaterial({ color: 0x35f4ff, transparent: true, opacity: 0.9, fog: false });
    for (var i = 0; i < 8; i++) {
      var ang = i / 8 * 6.283 + rand(-0.3, 0.3), rr = rand(18, 48), x = pp.x + Math.sin(ang) * rr, z = pp.z + Math.cos(ang) * rr;
      for (var tr = 0; tr < 40 && (blocked(x, z, 1.4) || isWater(x, z)); tr++) { var ang2 = rand(0, 6.283), rr2 = rand(14, 48); x = pp.x + Math.sin(ang2) * rr2; z = pp.z + Math.cos(ang2) * rr2; }
      var y = gh(x, z) + (i % 2 ? 2.1 : 1.0), m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); G.scene.add(m); orbs.push({ m: m, x: x, y: y, z: z, got: false });
    }
    v8Act(def, 'parkour', { limit: 80, left: 80, orbs: orbs, upd: updParkour,
      cleanup: function () { for (var j = 0; j < orbs.length; j++) G.scene.remove(orbs[j].m); orbs.length = 0; } });
    actBanner(def.title, '跳起來吃掉 8 顆光球', '#35f4ff'); return true;
  } };
  function updParkour(o, dt) {
    if (v8CommonFail(o, dt)) return;
    var pp = P().pos, n = 0, near = null, nd = Infinity;
    for (var i = 0; i < o.orbs.length; i++) {
      var b = o.orbs[i]; if (b.got) { n++; continue; }
      b.m.rotation.y += dt * 2; b.m.position.y = b.y + Math.sin(now() * 3 + i) * 0.15;
      var dd = d2(pp.x, pp.z, b.x, b.z), dy = (pp.y || 0) + 0.9 - b.y;
      if (dd < 2.2 * 2.2 && Math.abs(dy) < 1.5) { b.got = true; b.m.visible = false; n++; feed('光球 ' + n + '/' + o.orbs.length); if (G.audio && G.audio.playDing) G.audio.playDing(); }
      else if (dd < nd) { nd = dd; near = b; }
    }
    o.pub.text = '跳起來收集高處光球'; o.pub.progress = n + '/' + o.orbs.length;
    if (near) { setBeam('act', { x: near.x, z: near.z }, 0x35f4ff, 0.8); setActObj(near.x, near.z, '光球'); }
    if (n >= o.orbs.length) endAct(true, '全部收集', 1200 + Math.round(o.left) * 5);
  }

  // --- 釣魚
  var FISH = [['小鯖魚', 40], ['吳郭魚', 55], ['鱸魚', 120], ['黑鯛', 180], ['石斑魚', 260], ['旗魚', 400]];
  function shoreSpot(from) {
    for (var r = 25; r <= 320; r += 18) for (var k = 0; k < 18; k++) {
      var a = k / 18 * 6.283 + r * 0.1, x = from.x + Math.sin(a) * r, z = from.z + Math.cos(a) * r;
      if (isWater(x, z) || blocked(x, z, 0.8)) continue;
      for (var d = 0; d < 4; d++) { var wx = x + Math.sin(d * 1.571) * 5, wz = z + Math.cos(d * 1.571) * 5; if (isWater(wx, wz)) return { x: x, z: z, wx: wx, wz: wz }; }
    }
    return null;
  }
  V8ACT.fishing = { start: function (def) {
    var sp = shoreSpot(pPos()); if (!sp) { feed('附近沒有可釣魚的水邊'); return false; }
    v8Act(def, 'fish', { sp: sp, st: 'go', t: 0, catches: [], total: 0, limit: 200, left: 200, upd: updFish,
      cleanup: function () { if (V8.bobber) V8.bobber.visible = false; } });
    actBanner(def.title, '前往岸邊釣點，抓準時機收竿', '#4fa3ff'); return true;
  } };
  function updFish(o, dt) {
    if (v8CommonFail(o, dt)) return;
    var sp = o.sp, a = o.pub, pp = P().pos;
    if (window.THREE && G.scene && !V8.bobber) { V8.bobber = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff3344, fog: false })); G.scene.add(V8.bobber); }
    if (V8.bobber) { V8.bobber.visible = o.st !== 'go'; V8.bobber.position.set(sp.wx, (G.world && G.world.waterLevel != null ? G.world.waterLevel : -0.3) + 0.1 + (o.st === 'bite' ? Math.sin(now() * 30) * 0.12 : 0), sp.wz); }
    if (o.st === 'go') {
      setBeam('act', sp, 0x4fa3ff, 1); setActObj(sp.x, sp.z, '釣點'); a.text = '前往岸邊釣點'; a.progress = '';
      if (d2(pp.x, pp.z, sp.x, sp.z) < 5 * 5 && onFoot()) { o.st = 'idle'; setBeam('act', null); setActObj(null); }
      return;
    }
    a.progress = '已釣到 ' + o.catches.length + ' 條';
    if (d2(pp.x, pp.z, sp.x, sp.z) > 14 * 14) { a.text = '回到釣點'; return; }
    if (o.st === 'idle') { a.text = '按 G 拋竿'; if (V8.gEdge) { o.st = 'wait'; o.t = rand(2, 5); if (G.audio && G.audio.playSplash) G.audio.playSplash(false); } }
    else if (o.st === 'wait') { a.text = '等待魚上鉤…'; o.t -= dt; if (V8.gEdge) { o.st = 'idle'; feed('太早收竿了'); } else if (o.t <= 0) { o.st = 'bite'; o.t = 1.3; actBanner('魚上鉤了！', '快按 G 收竿', '#ff5a5a'); if (G.audio && G.audio.playDing) G.audio.playDing(); } }
    else if (o.st === 'bite') {
      a.text = '魚上鉤了！快按 G！'; o.t -= dt;
      if (V8.gEdge) { var f = pick(FISH), w = rand(0.6, 3.2), val = Math.round(f[1] * (0.7 + w / 3) / 5) * 5; o.catches.push({ n: f[0], v: val }); o.total += val; stats.fishCaught++;
        feed('釣到 ' + f[0] + '（' + w.toFixed(1) + ' 公斤）價值 $' + val); o.st = 'idle'; }
      else if (o.t <= 0) { o.st = 'idle'; feed('魚跑掉了'); }
    }
    if (o.catches.length >= 4) endAct(true, '滿載而歸', o.total);
    else if (o.left < 1.2 && o.catches.length) endAct(true, '時間到，收穫 ' + o.catches.length + ' 條', o.total);
  }

  // --- 拳擊擂台（徒手）
  V8ACT.boxing = { start: function (def) {
    var pp = P().pos, o = v8Act(def, 'box', { round: 0, rounds: 3, cd: 0, fighter: null, pause: 3, upd: updBox, center: { x: pp.x, z: pp.z },
      cleanup: function () { if (o.fighter && o.fighter.alive) removePed(o.fighter); o.fighter = null; } });
    actBanner(def.title, '收起武器（按 1 拳頭）用拳頭打倒 3 位對手', '#ff9a3c'); return true;
  } };
  function updBox(o, dt) {
    if (P().alive === false) { endAct(false, '你倒下了'); return; }
    var a = o.pub, pp = P().pos;
    if (armed()) { a.text = '請換成拳頭（按 1）才能開打'; a.progress = '第 ' + Math.max(1, o.round) + '/' + o.rounds + ' 回合'; return; }
    if (!o.fighter || !o.fighter.alive) {
      if (o.fighter && !o.fighter.alive) { if (o.round >= o.rounds) { endAct(true, '三連勝！', 1800); addRep(2, '拳擊'); return; } addMoney(150); feed('第 ' + o.round + ' 回合獲勝 +$150'); removePed(o.fighter); o.fighter = null; o.pause = 3; }
      o.pause -= dt; a.text = '下一位對手準備中…'; a.progress = '第 ' + o.round + '/' + o.rounds + ' 回合';
      if (o.pause <= 0) {
        const center = encounterCenter(pp);
        const ang = rand(0, 6.283);
        const p = center && mkPed(center.x + Math.sin(ang) * 6, center.z + Math.cos(ang) * 6, 'boxer', center, 8);
        if (!p) { endAct(false, '無法生成對手'); return; }
        p.role = 'boxer'; p.hp = 55 + o.round * 15; o.round++; o.fighter = p; o.cd = 1; tintPed(p, 0xd23b2a);
        (function (ped) { var orig = ped.takeHit; ped.takeHit = function (dmg, src) { var w0 = wanted(); orig.call(ped, dmg, src); setWanted(w0); if (ped.alive) { ped.state = 'walk'; ped.fleeT = 0; ped.panic = false; } }; })(p);
        actBanner('第 ' + o.round + ' 回合', '開打！', '#ff9a3c');
      }
      return;
    }
    var f = o.fighter, dx = pp.x - f.pos.x, dz = pp.z - f.pos.z, dist = Math.sqrt(dx * dx + dz * dz) || 1;
    f.state = 'walk'; f.fleeT = 0; f.panic = false; f.cx = pp.x; f.cz = pp.z;
    if (dist > 1.5) { var sp = 2.6 * dt; f.pos.x += dx / dist * sp; f.pos.z += dz / dist * sp; f.yaw = Math.atan2(dx, dz); if (f.mesh) { f.mesh.position.set(f.pos.x, f.pos.y || 0, f.pos.z); f.mesh.rotation.y = f.yaw; } }
    o.cd -= dt;
    if (dist < 1.9 && o.cd <= 0) { o.cd = 1.1; if (G.damagePlayer) G.damagePlayer(5 + o.round * 1.5, 'fists'); }
    setBeam('act', f.pos, 0xff9a3c, 0.8); setActObj(f.pos.x, f.pos.z, '對手');
    a.text = '用拳頭打倒對手'; a.progress = '第 ' + o.round + '/' + o.rounds + ' 回合  對手生命 ' + Math.max(0, Math.round(f.hp));
  }

  // --- 保鑣護送
  // Choose the three destinations from reachable ground at activity start.
  // Each leg stays on one side of the road, so a crossing is never required.
  function escortLeg(from, previous, spacing) {
    const {safeFoot, walkable} = G.ai;
    const goal = rand(66, 84);
    const start = { x: from.x, z: from.z, i: 0, j: 0, length: 0, score: 0 };
    // 130 m at the finer 1.5 m spacing fits within +/-87 grid units.
    const open = [start], seen = new Set([0]);
    let end = null;
    for (let budget = 220; open.length && budget > 0; budget--) {
      let best = 0;
      for (let k = 1; k < open.length; k++) if (open[k].score > open[best].score) best = k;
      const current = open[best];
      open[best] = open[open.length - 1];
      open.pop();
      if (current.distance >= 60 && (!previous || d2(current.x, current.z, previous.x, previous.z) > 20 ** 2)) {
        end = current;
        if (current.distance >= goal) break;
      }
      for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
        const i = current.i + di, j = current.j + dj, key = i * 256 + j;
        if (seen.has(key)) continue;
        const x = from.x + spacing * i, z = from.z + spacing * j;
        const length = current.length + spacing * Math.hypot(di, dj);
        const distance = Math.hypot(x - from.x, z - from.z);
        if (distance > 110 || length > 130 || !safeFoot(x, z)) continue;
        // 30 cm probes against the 46 cm clearance margin cover the
        // 40 cm body between probes, including convex obstacle corners.
        const probes = Math.ceil((length - current.length) / 0.3);
        let clear = true;
        for (let k = 1; k < probes; k++) {
          if (!safeFoot(current.x + (x - current.x) * k / probes, current.z + (z - current.z) * k / probes)) {
            clear = false;
            break;
          }
        }
        if (!clear) continue;
        seen.add(key);
        const onward = previous ? Math.hypot(x - previous.x, z - previous.z) : 0;
        const score = distance + 0.35 * onward - 0.2 * length + (walkable(x, z) ? 14 : 0);
        open.push({ x, z, i, j, length, distance, score, parent: current });
      }
    }
    if (!end) return null;
    const path = [];
    for (let p = end, next; p.parent; next = p, p = p.parent) {
      if (!next || next.i - p.i !== p.i - p.parent.i || next.j - p.j !== p.j - p.parent.j) path.push(p);
    }
    return path.reverse().map(({x,z}) => ({x,z}));
  }

  function escortRoute(start) {
    const legs = [];
    let from = start, previous;
    for (let i = 0; i < 3; i++) {
      const leg = escortLeg(from, previous, 3) || escortLeg(from, previous, 1.5);
      if (!leg) return null;
      legs.push(leg);
      previous = from;
      from = leg[leg.length - 1];
    }
    return legs;
  }

  V8ACT.bodyguard = { start: function (def) {
    const start = encounterCenter(pPos());
    if (!start || !G.ai?.encounterSpot) { feed('找不到 VIP'); return false; }
    let spot = G.ai.encounterSpot(start.x + 2, start.z + 2, start, 5);
    let legs = spot && escortRoute(spot);
    // A short, isolated frontage may have no 60 m destination. In that
    // case offer a nearby meeting point before creating any actor.
    for (let i = 0, tries = 0; !legs && i < 12 && tries < 2; i++) {
      const angle = i * Math.PI / 6;
      const q = G.ai.encounterSpot(start.x + Math.cos(angle) * 28, start.z + Math.sin(angle) * 28, start, 36);
      if (!q || !G.ai.walkable(q.x, q.z) || d2(q.x, q.z, start.x, start.z) < 20 ** 2) continue;
      tries++;
      spot = q;
      legs = escortRoute(q);
    }
    if (!legs) { feed('附近沒有安全護送路線，請到較開闊的步道再試。'); return false; }
    const wps = legs.map(leg => leg[leg.length - 1]);
    const vip = mkPed(spot.x, spot.z, 'vip', spot, 1);
    if (!vip) { feed('找不到 VIP'); return false; }
    vip.role = 'vip'; vip.hp = 120;
    v8Act(def, 'vip', { vip: vip, wps, legs, wi: 0, turn: 0, ambush: false, farT: 0, upd: updVip, limit: 360, left: 360, vx: vip.pos.x, vz: vip.pos.z,
      cleanup: function () { if (vip && vip.alive) removePed(vip); clearGang(); } });
    const meet = d2(pPos().x, pPos().z, spot.x, spot.z) > 18 ** 2;
    setActObj(spot.x, spot.z, 'VIP');
    actBanner(def.title, meet ? '先到標記與 VIP 會合' : 'VIP 會自己走，請貼身保護', '#ffd23c'); return true;
  } };
  function updVip(o, dt) {
    if (v8CommonFail(o, dt)) return;
    var vip = o.vip, a = o.pub, pp = P().pos;
    if (!vip.alive || !hasPed(vip)) { endAct(false, 'VIP 出事了'); return; }
    var w = o.wps[o.wi], dxp = pp.x - o.vx, dzp = pp.z - o.vz, dpl = Math.sqrt(dxp * dxp + dzp * dzp);
    var alive = gangAlive();
    if (dpl > 70) { o.farT += dt; if (o.farT > 15) { endAct(false, '你離 VIP 太遠'); return; } } else o.farT = 0;
    if (dpl <= 18 && !alive) {
      const leg = o.legs[o.wi], next = leg[o.turn];
      const dx = next.x - o.vx, dz = next.z - o.vz, d = Math.hypot(dx, dz);
      if (d < 1e-6) {
        if (++o.turn < leg.length) return;
        o.turn = 0;
        o.wi++;
        if (o.wi >= o.wps.length) { endAct(true, 'VIP 平安抵達', 1600 + Math.round(vip.hp) * 2); addRep(4, '護送'); return; }
        if (o.wi === 2 && !o.ambush) { o.ambush = true; spawnGang(3, o.vx, o.vz, 16); if (gangAlive() < 3) { endAct(false, '無法生成敵人'); return; } actBanner('埋伏！', '幫派分子出現了', '#ff5a5a'); }
        return;
      }
      const sp = Math.min(d, 1.9 * dt);
      o.vx += dx / d * sp; o.vz += dz / d * sp; vip.yaw = Math.atan2(dx, dz);
    }
    vip.pos.x = o.vx; vip.pos.z = o.vz; vip.pos.y = gh(o.vx, o.vz); vip.state = 'walk'; vip.fleeT = 0; vip.panic = false; vip.mode = 'chat'; vip.idle = 1e9;
    if (vip.mesh) { vip.mesh.position.copy(vip.pos); vip.mesh.rotation.y = vip.yaw || 0; }
    const target = dpl > 18 ? vip.pos : w;
    setBeam('act', target, 0xffd23c, 1); setActObj(target.x, target.z, dpl > 18 ? 'VIP' : 'VIP 目的地');
    a.text = alive > 0 ? '擊倒埋伏的歹徒' : (dpl > 18 ? '靠近 VIP 他才會走' : '跟著 VIP 前進'); a.progress = '路段 ' + (o.wi + 1) + '/' + o.wps.length + '  VIP 生命 ' + Math.round(vip.hp);
  }

  // --- 飛車追逐
  V8ACT.chase = { start: function (def) {
    var pth = buildPath(900); if (!pth || pth.path.length < 20) { feed('附近找不到追逐路線'); return false; }
    var si = 1; while (si < pth.path.length - 2 && pth.cum[si] < 70) si++;
    var tp = pth.path[si], nx = pth.path[si + 1], yaw = Math.atan2(nx.x - tp.x, nx.z - tp.z);
    var v = spawnVeh('sports', tp, yaw); if (!v) return false;
    v.driver = 'race'; v.hp = v.maxHp = 1600; v.rival = true;
    v8Act(def, 'chase', { v: v, path: pth.path, i: si + 1, lock: 0, upd: updChase, limit: 150, left: 150, stuckT: 0,
      cleanup: function () { removeVeh(v); } });
    actBanner(def.title, '追上目標車：貼近 8 秒攔停，或直接撞毀', '#ff4040'); return true;
  } };
  function updChase(o, dt) {
    if (v8CommonFail(o, dt)) return;
    var v = o.v, a = o.pub, pp = pPos(), my = P().vehicle;
    if (!v || v.dead || v.hp <= 0) { endAct(true, '目標車被撞毀', 1400); stats.chaseWins++; return; }
    var ctl = v.control, tw = o.path[Math.min(o.i, o.path.length - 1)], dx = tw.x - v.pos.x, dz = tw.z - v.pos.z, dist = Math.sqrt(dx * dx + dz * dz);
    if (dist < 10) { o.i++; if (o.i >= o.path.length) { endAct(false, '目標逃脫了'); return; } }
    var diff = wrapA(Math.atan2(dx, dz) - v.yaw), want = 25 * (1 - 0.5 * Math.min(1, Math.abs(diff) / 1.2)), spd = v.speed || 0;
    ctl.steer = Math.max(-1, Math.min(1, diff * 2)); ctl.throttle = spd < want ? 1 : 0; ctl.brake = spd > want + 4 ? 0.5 : 0; ctl.handbrake = false;
    if (Math.abs(spd) < 1.5) { o.stuckT += dt; if (o.stuckT > 2.5) { o.stuckT = 0; var pw = o.path[Math.max(0, o.i - 1)]; v.pos.set(pw.x, 0, pw.z); v.yaw = Math.atan2(tw.x - pw.x, tw.z - pw.z); v.speed = 0; if (v.vel) { v.vel.x = 0; v.vel.z = 0; } } } else o.stuckT = 0;
    var gap = Math.sqrt(d2(pp.x, pp.z, v.pos.x, v.pos.z));
    if (my && gap < 16) o.lock += dt; else o.lock = Math.max(0, o.lock - dt * 0.5);
    if (gap > 240) { endAct(false, '距離拉得太遠'); return; }
    setBeam('act', v.pos, 0xff4040, 1); setActObj(v.pos.x, v.pos.z, '目標車');
    a.text = my ? (gap < 16 ? '保持貼近！' : '追上目標車') : '請回到車上'; a.progress = '距離 ' + Math.round(gap) + ' m  鎖定 ' + Math.min(100, Math.round(o.lock / 8 * 100)) + '%';
    if (o.lock >= 8) { endAct(true, '成功攔停目標', 1400); stats.chaseWins++; }
  }

  function v8StartActivity(id, def) {
    var a = V8ACT[id];
    if (!a || !a.start) { feed('這個活動尚未開放'); return false; }
    return !!a.start(def);
  }
  // --- v8 per-frame + persistence
  function v8Update(dt) { try { v8UpdateInner(dt); } catch (e) { if (!V8._err) { V8._err = 1; if (window.console) console.error('[story v8]', e); } } }
  function v8UpdateInner(dt) {
    var keys = (G.input && G.input.keys) || {}, g = !!keys.KeyG;
    V8.gEdge = g && !V8.gPrev && !S().uiModal && !S().phoneOpen; V8.gPrev = g;
    V8.repT -= dt; var r = rep();
    if (V8.lastRep !== r) { V8.lastRep = r; }
    // map waypoint: beam + blip, cleared on arrival
    if (V8.wp) {
      var pp = pPos();
      if (d2(pp.x, pp.z, V8.wp.x, V8.wp.z) < 8 * 8) { feed('已抵達：' + V8.wp.name); V8.wp = null; setBeam('wp', null); }
      else setBeam('wp', V8.wp, 0x4fa3ff, 0.8);
    } else setBeam('wp', null);
  }
  function v8Save() { return { owned: V8.owned, inv: V8.inv, chips: V8.chips, rep: P().rep || 0 }; }
  function v8Load(d) {
    if (!d) return;
    if (d.owned) for (var k of ["lucia", "jason"]) if (Array.isArray(d.owned[k])) V8.owned[k] = d.owned[k].slice();
    if (d.inv) { V8.inv = {}; for (var j in d.inv) if (Object.hasOwn(ITEMS, j) && Number.isSafeInteger(d.inv[j]) && d.inv[j] > 0) V8.inv[j] = d.inv[j]; }
    if (typeof d.chips === 'number') V8.chips = Math.max(0, d.chips | 0);
    if (typeof d.rep === 'number') P().rep = Math.max(-100, Math.min(100, d.rep));
  }
  function v8Reset() { V8.owned = { lucia: [], jason: [] }; V8.inv = { drink: 2, snack: 2, medkit: 1 }; V8.chips = 1000; P().rep = 0; V8.wp = null; }
  function v8Hook() {
    if (!G.on) return;
    G.on('waypointRequest', function (d) { d = d || {}; var q = d.pos || d; if (q && q.x != null) setWaypoint(q.x, q.z != null ? q.z : q.y, d.name || d.label); });
    G.on('playerDied', function () { if (V8.flashOn) setFlash(false); });
  }

  /* ================================================================== v8.1: enterable interiors ==================================================================
     Contract-driven and tolerant: if Game.world.enterInterior / interiors are missing the old "open shop at the door" flow still works. */
  var IT = { busy: false, id: null };
  var IT_DOOR_R = 2.8, IT_EXIT_R = 2.4, IT_Y_R = 2.0;
  function itWorld() { var w = G.world; return (w && typeof w.enterInterior === 'function' && typeof w.exitInterior === 'function') ? w : null; }
  function itList() { var w = G.world; return (w && w.interiors && w.interiors.length) ? w.interiors : []; }
  function itById(id) { var l = itList(); for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i]; return null; }
  function itCurId() {
    var st = S(), id = st.interior || null;
    if (!id && G.world && typeof G.world.currentInterior === 'function') { try { id = G.world.currentInterior() || null; } catch (e) { id = null; } }
    return id;
  }
  function inInterior() { return !!itCurId(); }
  function itName(it) { return (it && (it.nameZh || it.name)) || '店內'; }
  function itHas(id) { return !!(itWorld() && itById(id)); }
  function itNearestDoor() {
    var w = itWorld(); if (!w || inInterior()) return null;
    var l = itList(), pp = P().pos, best = null, bd = IT_DOOR_R * IT_DOOR_R;
    for (var i = 0; i < l.length; i++) { var d = l[i].doorOutside; if (!d) continue; var dd = d2(pp.x, pp.z, d.x, d.z); if (dd < bd) { bd = dd; best = l[i]; } }
    return best;
  }
  // zone inside the current interior: counter / wardrobe / bed (Y) and exit (F)
  function itZone() {
    var id = itCurId(); if (!id) return null;
    var it = itById(id); if (!it) return null;
    var pp = P().pos, z = { it: it, y: null, exit: false }, bd = IT_Y_R * IT_Y_R;
    var cand = [['counter', it.kind === 'bank' ? null : it.counter], ['wardrobe', it.wardrobe], ['bed', it.bed], ['vault', it.vault]];
    for (var i = 0; i < cand.length; i++) { var c = cand[i][1]; if (!c) continue; var dd = d2(pp.x, pp.z, c.x, c.z); if (dd < bd) { bd = dd; z.y = cand[i][0]; } }
    if (it.exit && d2(pp.x, pp.z, it.exit.x, it.exit.z) < IT_EXIT_R * IT_EXIT_R) z.exit = true;
    return z;
  }
  function itClearInput() { if (G.input) { for (const key in G.input.keys) G.input.keys[key] = false; G.input.mouseDown = false; G.input.rightDown = false; } }
  function itTransition(mid) {
    IT.busy = true;
    var finish = function () { IT.busy = false; };
    if (G.ui && typeof G.ui.fade === 'function') { try { G.ui.fade(mid, finish); return; } catch (e) { } }
    try { mid(); } catch (e2) { }
    finish();
  }
  function itEnter(it) {
    var w = itWorld(); if (!w || !it || IT.busy) return false;
    if (wanted() > 0) { feed('先甩掉警察'); return false; }
    if (!onFoot()) return false;
    itTransition(function () {
      if (wanted() > 0 || !onFoot()) return;
      var ok = false; try { ok = w.enterInterior(it.id) !== false; } catch (e) { ok = false; }
      if (!ok) { feed('這裡暫時進不去'); return; }
      itClearInput();
      itOnEntered(it.id);
    });
    return true;
  }
  function itExit() {
    var w = itWorld(); if (!w || IT.busy || !inInterior()) return false;
    itTransition(function () { try { w.exitInterior(); } catch (e) { } itClearInput(); itOnExited(); });
    return true;
  }
  function itOnEntered(id) {
    var it = itById(id), st = S(); IT.id = id; st.interior = id;
    // multiplayer: broadcast the door position while we are inside (net.js may read player.netPos; otherwise this is informational)
    if (it && it.doorOutside) P().netPos = { x: it.doorOutside.x, z: it.doorOutside.z, yaw: it.doorOutside.yaw || 0 };
  }
  function itOnExited() { IT.id = null; S().interior = null; P().netPos = null; }
  // leave an interior without moving the player (used when respawn / load already decided where we are)
  function itForceOutside(keepPos) {
    if (!inInterior()) { if (S().interior) S().interior = null; P().netPos = null; return; }
    var p = P(), kx = p.pos.x, kz = p.pos.z, ky = p.pos.y, kyaw = p.yaw;
    var w = itWorld(); if (w) { try { w.exitInterior(); } catch (e) { } }
    if (keepPos && p.pos) { p.pos.x = kx; p.pos.z = kz; if (ky != null) p.pos.y = ky; if (kyaw != null) p.yaw = kyaw; }
    itOnExited();
  }
  function itShopDef(it, type) { return { type: type, id: it.id, nameZh: it.nameZh, name: it.nameZh || it.name, def: it, interior: true }; }
  function itOpenCounter(it) {
    var k = it.kind;
    if (k === 'safehouse') return false;
    var type = k === 'cafe' ? 'cafe' : k;
    return openShopUI(itShopDef(it, type));
  }
  function itOpenWardrobe(it) {
    var ui = G.ui;
    if (it.kind === 'clothes') { if (ui && ui.openTryOn) { ui.openTryOn(itShopDef(it, 'clothes')); return true; } feed('試衣間暫時無法使用'); return false; }
    if (ui && ui.openTryOn) { ui.openTryOn(itShopDef(it, 'clothes'), { ownedOnly: true, wardrobe: true }); return true; }
    feed('衣櫃暫時無法使用'); return false;
  }
  function itSleep(it) {
    if (wanted() > 0) { feed('先甩掉警察'); return false; }
    if (IT.busy) return false;
    itTransition(function () {
      var st = S(), online = !!(st.net && st.net.status === 'online');
      if (!run && !online) { st.timeOfDay = 0.3; emit('timeSkipped', { timeOfDay: 0.3, sleep: true }); }
      P().hp = P().maxHp || 100;
      var ok = save();
      banner(ok ? '已存檔' : '早安', itName(it) + (online ? '' : ' · 你睡到天亮'), '#4be3a0');
    });
    return true;
  }
  // Y key (called by ui.js first). returns true when an interior action consumed the key.
  function interiorUse() {
    if (!inInterior() || IT.busy || P().alive === false || S().uiModal) return false;
    var z = itZone(); if (!z || !z.y) return false;
    var it = z.it;
    if (z.y === 'counter') return itOpenCounter(it) || true;
    if (z.y === 'wardrobe') return itOpenWardrobe(it) || true;
    if (z.y === 'bed') return itSleep(it) || true;
    if (z.y === 'vault') return bkVaultUse(it) || true;
    return false;
  }
  function interiorPrompt() {
    var z = itZone(); if (!z) return null;
    var it = z.it, parts = [], nm = itName(it);
    if (z.y === 'counter') parts.push('購物 - ' + nm);
    else if (z.y === 'wardrobe') parts.push(it.kind === 'clothes' ? '試衣間（試穿免費）' : '衣櫃：換衣服');
    else if (z.y === 'bed') parts.push('睡覺並存檔');
    else if (z.y === 'vault') parts.push(bkVaultPrompt());
    if (z.y) { var t = parts[0]; if (z.exit) t += '  |  F  離開'; return { key: 'Y', text: t }; }
    if (z.exit) return { key: 'F', text: '離開：' + nm };
    return null;
  }
  function onInteriorKey(e) {
    if (e.code !== 'KeyF') return;
    var st = S();
    if (!st.running || st.paused || st.cutscene || st.chatOpen || st.uiModal || st.phoneOpen || P().alive === false) return;
    var t = e.target; if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (!itWorld()) return;
    if (IT.busy) { e.stopImmediatePropagation(); e.preventDefault(); return; }
    var swallow = false;
    if (inInterior()) {
      swallow = true;
      if (!e.repeat) { var z = itZone(); if (z && z.exit) itExit(); }
    } else if (onFoot()) {
      var it = itNearestDoor();
      if (it) { swallow = true; if (!e.repeat) itEnter(it); }
    }
    if (swallow) { e.stopImmediatePropagation(); e.preventDefault(); }
  }
  function itHook() {
    window.addEventListener?.('keydown', onInteriorKey, true);
    if (!G.on) return;
    G.on('interiorEnter', function (d) { if (d && d.id) itOnEntered(d.id); });
    G.on('interiorExit', function () { itOnExited(); });
    G.on('playerRespawn', function () { if (inInterior()) itForceOutside(true); });
    G.on('busted', function () { if (inInterior()) itForceOutside(true); });
    G.on('gameLoaded', function () { itForceOutside(false); });
    G.on('gameReset', function () { itForceOutside(false); });
  }
  function itEntryPrompt() {
    var it = itNearestDoor(); if (!it) return null;
    if (wanted() > 0) return '先甩掉警察';
    var isHouse = it.kind === 'safehouse';
    return { key: 'F', text: '按 F 進入：' + itName(it) + (isHouse ? '  |  G  存檔' : '') };
  }

  /* ================================================================== v8.6: 搶銀行（自由模式） ==================================================================
     流程：進入銀行 → 持槍瞄準 0.8 秒／開槍／對行員選「搶劫」→ 警報＋2★ → 金庫按 Y 站著撬 8 秒（被打斷／受傷／移動就重置）
           → 錢袋 $8,000–20,000，通緝升 3★ → 逃離並甩掉通緝才入帳（被擊倒／逮捕會掉一半）。
     同一間銀行冷卻：3 個遊戲日或現實 10 分鐘（先到者）。冷卻存在 story.bank.cd，缺值＝從未搶過。 */
  var BK_CRACK_T = 8, BK_CD_REAL = 600000, BK_CD_GAME = 720, BK_STAR3_T = 25;
  var BK = { phase: 'idle', id: null, t: 0, vaultT: 0, cracking: false, bag: 0, hpHurt: false, cx: 0, cz: 0, aimT: 0, alarmT: 0, reactT: 0,
    star3: false, copsPending: false, cdMsgT: 0, refund: 0, cd: {} };
  function bkRec() { var id = itCurId(), it = id ? itById(id) : null; return (it && it.kind === 'bank') ? it : null; }
  function bkCool(id) {
    var c = BK.cd[id]; if (!c || typeof c.t !== 'number') return 0;
    var rem = Math.min(BK_CD_REAL, BK_CD_REAL - (Date.now() - c.t)), gt = S().time || 0;
    if (typeof c.g === 'number' && gt >= c.g) rem = Math.min(rem, (BK_CD_GAME - (gt - c.g)) * 1000);
    return Math.max(0, rem);
  }
  function bkLoad(b) {
    BK.cd = {};
    if (b && b.cd && typeof b.cd === 'object') for (var k in b.cd) { var c = b.cd[k]; if (c && typeof c.t === 'number' && isFinite(c.t)) BK.cd[k] = { t: c.t, g: typeof c.g === 'number' ? c.g : null }; }
  }
  function bkEnd() {
    BK.phase = 'idle'; BK.id = null; BK.t = 0; BK.vaultT = 0; BK.cracking = false; BK.bag = 0; BK.aimT = 0; BK.reactT = 0; BK.alarmT = 0; BK.star3 = false; BK.copsPending = false;
    var st = S(); if (st.robbery && st.robbery.heist) st.robbery = null; st.bankHeist = null;
  }
  function bkReset() { BK.cd = {}; BK.refund = 0; bkEnd(); }
  function bkArmedAim() {
    var w = G.player && G.player.weapon;
    return aiming() && !!(w && w.id && !/^fist/.test(String(w.id)) && !w.melee);
  }
  function bkNpcs() { return (G.ai && G.ai.interiorNpcs) || []; }
  function bkGuard() { var l = bkNpcs(); for (var i = 0; i < l.length; i++) if (l[i] && l[i].role === 'guard') return l[i]; return null; }
  function bkReact(first) {
    var l = bkNpcs();
    for (var i = 0; i < l.length; i++) {
      var p = l[i]; if (!p || !p.alive) continue;
      if (p.role === 'guard') { if (first) p.gAlert = Math.max(p.gAlert || 0, 20); continue; }
      if (p.state !== 'cower' || !(p.cowerT > 4)) { p.state = 'cower'; p.cowerT = 9; }
      p.handsUp = p.role === 'clerk';
    }
  }
  function bkLos(a, b) {
    var w = G.world; if (!w || !w.collide) return true;
    for (var i = 1; i < 8; i++) { var t = i / 8; if (w.collide(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, 0.1)) return false; }
    return true;
  }
  function bkMinutes(ms) { return Math.max(1, Math.ceil(ms / 60000)); }
  function bkStart(id, how) {
    var it = itById(id); if (!it || it.kind !== 'bank') return { ok: false, line: '……' };
    if (BK.phase !== 'idle') return { ok: true, line: '通通別動！錢在金庫，我、我不敢開！' };
    var cd = bkCool(id);
    if (cd > 0) {
      var lines = ['金庫剛被搶空，今天真的沒錢了……（約 ' + bkMinutes(cd) + ' 分鐘後才會補錢）'];
      if (!BK.cdMsgT || now() - BK.cdMsgT > 6) { BK.cdMsgT = now(); feed('這間銀行剛被搶過，金庫還是空的（冷卻中，約 ' + bkMinutes(cd) + ' 分鐘）'); }
      return { ok: false, line: lines[0] };
    }
    BK.phase = 'alarm'; BK.id = id; BK.t = 0; BK.vaultT = 0; BK.cracking = false; BK.bag = 0; BK.star3 = false; BK.copsPending = false; BK.reactT = 1.5; BK.alarmT = 0;
    BK.cd[id] = { t: Date.now(), g: S().time || 0 };
    bkReact(true);
    if (wanted() < 2) setWanted(2);
    emit('robberyAlarm', { pos: P().pos });
    banner('銀行搶案！', '警報響了——衝進金庫按 Y 撬開它', '#ff4d6d');
    feed('行員：「趴下！通通趴下！」');
    post('news', '快訊：索拉拉銀行發生持槍搶案，警方正趕往現場，疑犯仍在行內，請民眾遠離。', 'robbery');
    emit('bankRobberyStarted', { id: id, how: how || 'aim' });
    return { ok: true, line: '別、別開槍！金庫在後面，我不敢開——你自己想辦法！' };
  }
  function bkVaultUse(it) {
    if (BK.cracking) return true;
    if (BK.phase === 'idle') {
      var cd = bkCool(it.id);
      feed(cd > 0 ? '金庫剛被清空，還在補錢（約 ' + bkMinutes(cd) + ' 分鐘）' : '金庫鎖得死死的——先持槍威嚇行員，警報響了才有機會撬開');
      return true;
    }
    if (BK.bag > 0 || BK.phase !== 'alarm') { feed('金庫已經被你搬空了，快逃！'); return true; }
    if (!onFoot()) return true;
    BK.cracking = true; BK.vaultT = 0; BK.hpHurt = false; BK.cx = P().pos.x; BK.cz = P().pos.z;
    feed('開始撬金庫——站著別動 ' + BK_CRACK_T + ' 秒！');
    return true;
  }
  function bkVaultPrompt() {
    if (BK.cracking) return '撬金庫中… 站著別動（' + Math.round(BK.vaultT / BK_CRACK_T * 100) + '%）';
    if (BK.phase === 'alarm' && !BK.bag) return '站著撬開金庫（' + BK_CRACK_T + ' 秒，被打斷要重來）';
    if (BK.phase === 'escape') return '金庫已搬空——快逃！';
    var it = bkRec(); return (it && bkCool(it.id) > 0) ? '金庫補錢中（冷卻）' : '金庫（先威嚇行員才能撬）';
  }
  function bkCrackFail(why) {
    BK.cracking = false; BK.vaultT = 0; var st = S(); if (st.robbery && st.robbery.heist) st.robbery = null;
    feed(why + '——撬鎖被打斷，到金庫前按 Y 重新開始');
  }
  function bkLoot() {
    BK.cracking = false; BK.vaultT = 0; BK.phase = 'escape'; BK.bag = Math.round(rand(8000, 20000) / 100) * 100;
    if (wanted() < 3) setWanted(3);
    var st = S(); if (st.robbery && st.robbery.heist) st.robbery = null;
    banner('金庫打開了！', '錢袋 $' + BK.bag + '——逃離警方，甩掉通緝才能入帳', '#ffd23c');
    emit('bankVaultOpened', { id: BK.id, amount: BK.bag });
  }
  function bkSpawnCops() {
    var it = BK.id ? itById(BK.id) : null, ai = G.ai, w = G.world; if (!it || !it.doorOutside || !ai || !ai.spawnCop) return;
    var n = Math.min(8, 3 + Math.floor(BK.t / 10)), k = 0, tries = 0, d = it.doorOutside;
    while (k < n && tries < 80) {
      tries++;
      var a = rand(0, 6.283), r = rand(7, 14), x = d.x + Math.sin(a) * r, z = d.z + Math.cos(a) * r;
      if (w && ((w.collide && w.collide(x, z, 0.6)) || (w.isWater && w.isWater(x, z)))) continue;
      try { if (ai.spawnCop(x, z, wanted() >= 3 && rand(0, 1) < 0.25)) k++; } catch (e) { break; }
    }
    if (k) feed('警察包圍了銀行！');
  }
  function bkSettle() {
    if (BK.bag > 0) {
      var amt = BK.bag;
      addMoney(amt); stats.robberies++; stats.bankHeists++; addRep(-10, '搶銀行');
      emit('cash', { amount: amt, source: 'bank_heist' });
      emit('bankHeistComplete', { id: BK.id, amount: amt });
      banner('搶銀行成功！', '$' + amt + ' 已入帳', '#4be3a0');
      post('jason', '剛看到新聞說有人把索拉拉銀行的金庫搬空了。我什麼都沒說，也請妳什麼都別說。', 'heist');
    } else feed('你逃出了銀行——這次什麼也沒撈到');
    bkEnd();
  }
  function bkDown() {
    if (BK.phase === 'idle') return;
    if (BK.bag > 0) {
      var half = Math.floor(BK.bag / 2 / 10) * 10, pp = P().pos;
      if (!inInterior() && half > 0 && G.ai && G.ai.dropCash) { for (var i = 0; i < 4; i++) G.ai.dropCash(pp.x + rand(-1.6, 1.6), pp.z + rand(-1.6, 1.6), Math.round(half / 4 / 10) * 10); }
      BK.refund = BK.bag - half;
      feed('錢袋被打散了，掉了 $' + half + (BK.refund ? '，醒來時只剩 $' + BK.refund : ''));
    }
    bkEnd();
  }
  function bkHook() {
    if (!G.on) return;
    G.on('playerDied', bkDown);
    G.on('busted', bkDown);
    G.on('playerRespawn', function () { if (BK.refund > 0) { addMoney(BK.refund); BK.refund = 0; } });
    G.on('interiorExit', function () { if (BK.phase !== 'idle') { BK.cracking = false; BK.copsPending = true; var st = S(); if (st.robbery && st.robbery.heist) st.robbery = null; } });
    G.on('playerHurt', function () { if (BK.cracking) BK.hpHurt = true; });
    G.on('gameLoaded', bkEnd);
    G.on('shoot', function (d) {
      var it = bkRec(); if (!it || BK.phase !== 'idle' || !d || d.fromAI || !d.weapon || /^(fist|bat|knife|crowbar|machete)/.test(String(d.weapon))) return;
      bkStart(it.id, 'shoot');
    });
  }
  function bkGuardUpdate(dt) {
    var g = bkGuard(); if (!g || !g.alive) return;
    var pp = P().pos, dx = pp.x - g.pos.x, dz = pp.z - g.pos.z, dist = Math.sqrt(dx * dx + dz * dz);
    if (g.gAlert > 0) g.gAlert -= dt;
    var threat = BK.phase !== 'idle' || g.gAlert > 0 || (onFoot() && dist < 14 && bkArmedAim());
    if (!threat || P().alive === false) { if (g.state === 'hostile') { g.state = 'walk'; g.aiming = false; } return; }
    g.state = 'hostile'; g.aiming = true; g.handsUp = false; g.yaw = Math.atan2(dx, dz);
    if (typeof g.shotT !== 'number') g.shotT = 0.9;
    g.shotT -= dt;
    if (g.shotT <= 0 && dist < 18 && onFoot() && bkLos(g.pos, pp)) {
      g.shotT = rand(0.9, 1.5);
      emit('shoot', { pos: g.pos, dir: null, weapon: 'pistol', source: 'ped', fromAI: true });
      if (rand(0, 1) < Math.max(0.2, 0.6 - dist * 0.03) && G.damagePlayer) G.damagePlayer(Math.round(rand(6, 10)), 'guard');
    }
  }
  function bkUpdate(dt) {
    var st = S(), rec = bkRec(), pl = P();
    if (BK.copsPending && !inInterior() && !IT.busy && pl.alive !== false && wanted() > 0) { BK.copsPending = false; bkSpawnCops(); }
    if (BK.phase !== 'idle') {
      BK.t += dt;
      if (!inInterior() && wanted() === 0 && pl.alive !== false && !IT.busy && !BK.copsPending) { bkSettle(); return; }
      if (BK.phase === 'alarm' && !BK.star3 && BK.t >= BK_STAR3_T && wanted() > 0) { BK.star3 = true; if (wanted() < 3) setWanted(3); banner('增援抵達', '警察正在銀行外集結', '#ff7a4d'); }
    }
    if (rec && !IT.busy) {
      if (BK.phase === 'idle') {
        if (onFoot() && pl.alive !== false && bkArmedAim()) {
          BK.aimT += dt;
          if (BK.aimT >= 0.8) { BK.aimT = 0; bkStart(rec.id, 'aim'); }
        } else BK.aimT = Math.max(0, BK.aimT - dt * 2);
      } else {
        BK.reactT -= dt; if (BK.reactT <= 0) { BK.reactT = 1.5; bkReact(false); }
        BK.alarmT -= dt; if (BK.alarmT <= 0) { BK.alarmT = 7; emit('robberyAlarm', { pos: pl.pos }); }
      }
      bkGuardUpdate(dt);
      if (BK.cracking) {
        var vp = rec.vault, why = null;
        if (pl.alive === false) why = '你倒下了';
        else if (!onFoot() || st.uiModal) why = '你分心了';
        else if (Math.sqrt(d2(pl.pos.x, pl.pos.z, BK.cx, BK.cz)) > 0.8 || (vp && d2(pl.pos.x, pl.pos.z, vp.x, vp.z) > 2.6 * 2.6)) why = '你離開了金庫';
        else if (BK.hpHurt) why = '你被打中了';
        BK.hpHurt = false;
        if (why) bkCrackFail(why);
        else {
          BK.vaultT += dt;
          st.robbery = { heist: true, phase: 'bag', progress: Math.min(1, BK.vaultT / BK_CRACK_T), aim: 1, shop: '銀行金庫', label: '撬開金庫' };
          if (BK.vaultT >= BK_CRACK_T) bkLoot();
        }
      }
    } else if (BK.cracking) { BK.cracking = false; BK.vaultT = 0; }
    st.bankHeist = BK.phase === 'idle' ? null : { phase: BK.phase, bag: BK.bag, cracking: BK.cracking, progress: BK.vaultT / BK_CRACK_T, inside: !!rec, t: BK.t };
  }

  G.story = {
    missions: MISSIONS, startMission: startMission, abortMission: abortMission, retry: retry,
    save: save, load: load, reset: reset, interact: interact, post: post,
    getContacts: getContacts, missionList: missionList,
    getActivities: getActivities, startActivity: startActivity, abortActivity: abortActivity, respawnPoint: respawnPoint,
    buyMedkit: buyMedkit, buyArmor: buyArmor, addArmor: addArmor, healPlayer: healPlayer,
    get clinics() { return V7.clinics; }, get pickups() { return V7.pickups; }, get shards() { return V7.shardList; },
    activity: function () { return ACT; },
    isActive: function () { return !!run; },
    get shops() { return shops; }, get safehouses() { return houses; }, get stats() { return stats; }, get progress() { return story; },
    get gang() { return gang; },
    bankHeist: { start: bkStart, phase: function () { return BK.phase; }, bag: function () { return BK.bag; }, cooldown: bkCool, cooling: function (id) { return bkCool(id) > 0; }, state: function () { return { phase: BK.phase, bag: BK.bag, cracking: BK.cracking, progress: BK.vaultT / BK_CRACK_T, cd: BK.cd }; } },
    interior: { current: itCurId, zone: itZone, use: interiorUse, prompt: interiorPrompt, enter: itEnter, exit: itExit, busy: function () { return IT.busy; }, forceOutside: itForceOutside },
    v8: { items: ITEMS, itemOrder: ITEM_ORDER, storeStock: STORE_STOCK, invList: invList, invCount: invCount, addItem: addItem, buyItem: buyItem, useItem: useItem,
      rep: rep, addRep: addRep, repTitle: repTitle, priceMul: priceMul, adj: adj, spend: spend,
      ownedOutfits: ownedOutfits, outfitOwned: outfitOwned, buyOutfit: buyOutfit, wearOutfit: wearOutfit, refillAmmo: refillAmmo,
      setWaypoint: setWaypoint, waypoint: function () { return V8.wp; }, flashOn: function () { return V8.flashOn; },
      get chips() { return V8.chips; }, set chips(n) { V8.chips = Math.max(0, Math.round(n) | 0); } }
  };
  G.modules.story = { init: init, update: update };
})();
