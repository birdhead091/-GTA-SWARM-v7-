/* js/story.js */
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
    outfits: { lucia: 1, jason: 1 }, storyComplete: false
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
  function buyAt(store) {
    const { item, cost } = SHOP_INFO[store.type] || {};
    const player = P(), pl = G.player;
    if (!item) return reject(sName(store) + '已打烊');
    if (item === 'snacks' && player.hp >= player.maxHp) return reject('你不餓');
    if ((player.money || 0) < cost) return reject('錢不夠（需要 $' + cost + '）');
    addMoney(-cost);
    const purchase = () => emit('shopPurchase', { shop: store.def, item, cost });
    if (item === 'snacks') {
      player.hp = Math.min(player.maxHp || 100, player.hp + 30);
      feed('零食 +30 生命  -$10');
    } else if (item === 'ammo') {
      safe(() => pl?.refillAmmo?.());
      safe(() => ['smg', 'shotgun'].forEach(id => pl?.unlockWeapon?.(id)));
      for (const w of [...(pl?.weapons || []), pl?.weapon, pl?.ammo]) if (w?.max != null) w.clip = w.max;
      feed('彈藥已補滿  -$200');
    } else {
      const character = curChar(), seed = (story.outfits[character] || 1) + 1 + Math.floor(rand(0, 1000));
      story.outfits[character] = seed;
      safe(() => pl?.setOutfit?.(seed, character));
      emit('outfitChanged', { character, seed });
      purchase();
      feed(charName(character) + '換了新衣服  -$100');
      if (Math.random() < 0.6) post(character, pick(['新造型，請問哪位？', '購物療法 > 真正的心理治療', '如果你看到我這麼好看，不，你什麼都沒看到']), 'drama');
      return true;
    }
    purchase();
    if (item === 'ammo') emit('ammoRefill', {});
    return true;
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
  const mkPed = (x, z) => safe(() => G.ai?.spawnPed?.(x, z, false));
  const clearClerks = () => shops.forEach(s => {
    if (s.clerk?.alive) rmEnt('peds', s.clerk);
    s.clerk = null;
  });
  function facePlayer(p, cx, cz) {
    Object.assign(p, { state: 'walk', fleeT: 0, panic: false, mode: 'chat', idle: 1e9, cx, cz });
  }
  function pinPed(p, x, z, fx, fz) {
    Object.assign(p.pos, { x, z });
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
        const p = mkPed(c.x, c.z);
        if (p) {
          Object.assign(p, { role: 'clerk', shop: s.def?.id });
          Object.assign(s, { clerk: p, clerkDeadAt: 0 });
        }
      }
      if (!s.clerk?.alive) continue;
      const yaw = c.yaw || 0, handsUp = s.handsT > 0;
      const fx = handsUp ? pp.x : c.x + Math.sin(yaw) * 3;
      const fz = handsUp ? pp.z : c.z + Math.cos(yaw) * 3;
      pinPed(s.clerk, c.x, c.z, fx, fz);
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
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.283 + rand(-0.3, 0.3), rr = r * rand(0.7, 1.2);
      let x = cx + Math.sin(a) * rr, z = cz + Math.cos(a) * rr;
      if (isWater(x, z)) {
        x = cx + Math.sin(a) * 3;
        z = cz + Math.cos(a) * 3;
      }
      const p = mkPed(x, z);
      if (!p) continue;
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
        if (Math.random() < 0.18 + 0.4 * (1 - d / 40) * (P().vehicle ? 0.6 : 1)) G.damagePlayer?.(Math.round(rand(5, 9)), 'gang');
      }
    }
    for (let i = crew.length - 1; i >= 0; i--) {
      if (!hasPed(crew[i]) || !crew[i].alive) crew.splice(i, 1);
      else pinPed(crew[i], crew[i].pos.x, crew[i].pos.z, pp.x, pp.z);
    }
  }
  const gangAlive = () => gang.reduce((n, g) => n + (g.alive && hasPed(g) ? 1 : 0), 0);
  const clearPeds = arr => {
    for (const p of arr) if (p.alive) rmEnt('peds', p);
    arr.length = 0;
  };
  function spawnCrew(x, z) {
    [0xd94f70, 0x3a6fd9].forEach((col, i) => {
      const p = mkPed(x + (i ? 1.2 : -1.2), z + 1);
      if (p) {
        p.role = 'crew';
        tintPed(p, col);
        pinPed(p, p.pos.x, p.pos.z, x, z);
        crew.push(p);
      }
    });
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

  // --- mission factories & 8 campaign missions ---
  const distanceSq = ({ x, z }) => d2(P().pos.x, P().pos.z, x, z);
  const within = (target, r) => !!target && distanceSq(target) < r * r;
  const distInfo = ({ target }) => target ? Math.round(Math.sqrt(distanceSq(target))) + ' m' : '';
  const vehDead = ({ data: { mv, mvName } }) => mv && (mv.dead || mv.hp <= 0) ? (mvName || '載具') + '被毀了' : null;
  const bankTarget = ({ data }) => data.bank ||= bankPos();
  const homeDoor = () => houseFor('lucia').door;
  const gotoStep = (label, r, pos, { foot, enter, fail } = {}) => ({
    label, type: 'goto', r, pos, enter, fail, info: distInfo,
    check: ({ target }) => !target || ((!foot || onFoot()) && within(target, r))
  });
  const areaStep = (label, r, key, type, dx, dz, setup) => gotoStep(label, r, c => c.data[key], {
    enter({ data }) {
      const sp = spawnPt('player');
      data[key] = landIn(type, sp.x + (typeof dx === 'function' ? dx() : dx), sp.z + dz);
      setup?.(data[key]);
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
      c.data.started = now();
    },
    pos: () => gang.find(x => x.alive)?.pos || null,
    check: c => now() - c.data.started > 1 && gangAlive() === 0,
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
        areaStep('到倉庫與夥伴會合', 8, 'ware', 'industrial', 90, -140, q => spawnCrew(q.x + 3, q.z + 3)),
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
  function switchTo(id) {
    for (const fn of ['switchCharacter', 'switchTo', 'setCharacter']) {
      if (typeof G.player?.[fn] !== 'function') continue;
      try {
        G.player[fn](id, { force: true });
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
    if (!m) return reject('未知任務');
    if (run) return reject('請先完成「' + run.def.title + '」');
    if (!availM(m)) return reject('「' + m.title + '」尚未解鎖');
    if (wanted() > 0) return reject('先甩掉警察才能接任務');
    if (P().alive === false) return false;
    try {
      if (m.contact && curChar() !== m.contact && G.player?.characters) switchTo(m.contact);
      pendFail = null;
      story.failed = null;
      retryAt = 0;
      run = { def: m, step: -1, data: {}, target: null, t: 0, started: now() };
      Object.assign(story, { activeMission: m.id, lockSwitch: true, allowSwitch: false });
      S().mission = { id: m.id, title: m.title, steps: m.steps.map(s => ({ label: s.label, done: false })), current: 0, info: '' };
      banner(m.title, '任務開始', '#ff4fa3');
      dlgQ.length = 0;
      dlgT = 0;
      say(m.intro || []);
      emit('missionStarted', { id: m.id, title: m.title });
      advance();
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
    say(m.outro || []);
    banner('任務完成', m.title + '  +$' + reward, '#ffd23c');
    emit('missionComplete', { reward, id: m.id, title: m.title, story: true });
    post(m.contact === 'jason' ? 'jason' : 'lucia', pick([
      '又是平凡的一天，又搞定一件「' + m.title + '」。#索拉拉生活',
      '今天的事不能說。但我可以確認進行得非常順利。#' + m.id.replace(/_/g, ''),
      '顯化。執行。「' + m.title + '」完成。#蜂群'
    ]), 'mission');
    if (m.id === 'finale' && !story.storyComplete) {
      story.storyComplete = true;
      emit('storyComplete', {});
      post('news', '有人目擊兩名神秘人物在日出時乘船離去。警方本週第九次表示「無可奉告」。', 'finale');
      banner('索拉拉蜂群', '故事完結 - 感謝遊玩', '#ff4fa3');
    }
    save(true);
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
    if (!onFoot()) return null;
    let best = null, limit = 3.2 ** 2;
    for (const [kind, places] of [['shop', shops], ['house', houses]]) {
      for (const o of places) {
        const d = distanceSq(o.door);
        if (d >= limit) continue;
        limit = d;
        best = { kind, o };
      }
    }
    return best;
  }
  const canRetry = () => story.failed && !run && now() < retryAt;
  function computePrompt() {
    const st = S();
    if ((!st.running && st.running !== undefined) || P().alive === false) return null;
    if (rob) return rob.phase === 'bag' ? '待在附近，正在裝錢' : '持續瞄準店員';
    if (canRetry()) return 'G  重試任務：' + BY_ID[story.failed.id]?.title;
    const n = nearestDoor();
    if (!n) return null;
    if (n.kind === 'house') return wanted() > 0 ? '先甩掉警察才能使用安全屋' : 'G  存檔 / 睡覺 - ' + hName(n.o);
    const s = n.o, inf = SHOP_INFO[s.type] || {};
    return s.type === 'bank' ? null : 'G  ' + (inf.buy || '購物') + (inf.rob ? '  |  右鍵瞄準店員可搶劫' : '') + ' - ' + sName(s);
  }
  function interact() {
    if (P().alive === false) return false;
    const n = nearestDoor();
    if (!n) return canRetry() ? retry() : false;
    if (n.kind === 'shop') return buyAt(n.o);
    if (wanted() > 0) return reject('先甩掉警察');
    const st = S();
    if ((st.timeOfDay > 0.78 || st.timeOfDay < 0.22) && !run) {
      st.timeOfDay = 0.3;
      emit('timeSkipped', { timeOfDay: 0.3, sleep: true });
      P().hp = P().maxHp || 100;
      banner('早安', '你一覺睡到天亮', '#ffd23c');
    }
    const ok = save();
    banner('已存檔', hName(n.o), '#4be3a0');
    return ok;
  }

  // --- save / load / contacts / blips ---
  const ls = () => safe(() => window.localStorage);
  let loaded = null;
  function save(silent) {
    const st = ls();
    if (!st) return false;
    const outfits = { ...story.outfits, ...(safe(() => G.player?.getOutfits?.()) || {}) };
    const data = {
      v: 1, savedAt: Date.now(), money: P().money || 0, completed: story.completed.slice(),
      storyComplete: story.storyComplete, current: curChar(), outfits, stats: { ...stats }, timeOfDay: S().timeOfDay
    };
    try { st.setItem(SAVE_KEY, JSON.stringify(data)); } catch { return false; }
    emit('gameSaved', { data, silent: !!silent });
    return true;
  }
  function load() {
    const d = safe(() => JSON.parse(ls()?.getItem(SAVE_KEY)));
    if (!d || typeof d !== 'object') return false;
    P().money = Math.max(0, d.money | 0);
    emit('moneyChanged', { money: P().money });
    story.completed = Array.isArray(d.completed) ? d.completed.filter(id => BY_ID[id]) : [];
    story.storyComplete = !!d.storyComplete;
    if (d.outfits) Object.assign(story.outfits, d.outfits);
    if (d.stats) for (const s in stats) if (typeof d.stats[s] === 'number') stats[s] = d.stats[s];
    if (d.current) story.lastChar = d.current;
    loaded = d;
    emit('gameLoaded', { data: d });
    return true;
  }
  function reset() {
    safe(() => ls()?.removeItem(SAVE_KEY));
    if (run) cleanupRun(false);
    if (tracer) {
      disposeObj(tracer);
      tracer = null;
    }
    Object.assign(story, { completed: [], storyComplete: false, failed: null, outfits: { lucia: 1, jason: 1 } });
    loaded = null;
    for (const s in stats) stats[s] = 0;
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
    ['pedKilled', d => {
      if (d?.ped?.role === 'clerk') feed('店員死了。幹得真好。');
      stats.kills++;
    }],
    ['copKilled', () => { stats.kills++; }],
    ['wantedChanged', d => {
      const l = d?.level || 0;
      if (l > stats.wantedMax) stats.wantedMax = l;
      if (l >= 4 && !run && Math.random() < 0.5) post('cops', '各單位前往處理 ' + l + ' 星通緝事件。請別再問我們是不是「蜂群」幹的。', 'chaos');
    }],
    ['playerDied', () => interrupt('你死了')],
    ['busted', () => interrupt('你被逮捕了')],
    ['characterSwitched', d => {
      if (d?.id) story.lastChar = d.id;
      if (run?.def.steps[run.step]?.type === 'switch') run.data.switched = true;
      if (!run && Math.random() < 0.35) drama();
    }],
    ['start', () => {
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
    if (!inited) load();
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
    if (st.running === false) {
      st.interactPrompt = null;
      return;
    }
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
    updateMission(dt);
    updateDialogue(dt);

    const cm = contactMarker();
    setBeam('contact', cm, cm?.m.contact === 'jason' ? 0x4fa3ff : 0xff4fa3, 0.7);
    if (cm && onFoot() && now() > markCd && within(cm, 2.6)) {
      markCd = now() + 3;
      if (!startMission(cm.m.id) && wanted() > 0) feed('先甩掉警察');
    }

    const keys = G.input?.keys, kc = !!keys?.KeyC, g = !!keys?.KeyG;
    if (kc && !keyCPrev && run?.def.steps[run.step]?.type === 'switch' && !G.player?.characters) run.data.switched = true;
    keyCPrev = kc;
    if (g && !prevG && !st.phoneOpen && !st.paused) interact();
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

  G.story = {
    missions: MISSIONS, startMission, abortMission, retry, save, load, reset, interact, post, getContacts, missionList,
    isActive: () => !!run,
    get shops() { return shops; }, get safehouses() { return houses; }, get stats() { return stats; },
    get progress() { return story; }, get gang() { return gang; }
  };
  G.modules.story = { init, update };
})();
