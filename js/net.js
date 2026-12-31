/* js/net.js - WebSocket, WebRTC and host loopback share one game protocol. */
(function () {
  'use strict';
  const G = window.Game, V3 = THREE.Vector3;
  const { clamp, lerp, wrap, num, r2, linCol, mkRng, bindEvents } = G.u;
  const { disposeObj } = G.gfx;
  const { abs, sin, cos, sqrt, min, max, fround } = Math;
  const length2D = (x, z) => sqrt(x * x + z * z);
  const BUF = 8, DELAY = 0.1, SEND_DT = 1 / 15, STALE_S = 15, DEAD_SHOW = 3;
  const COLORS = [0xe63946, 0x2a9df4, 0x2ec4b6, 0xffbe0b, 0xfb5607, 0xff006e, 0x8338ec, 0x06d6a0];
  const WDMG = {
    fists: { dmg: 18 }, pistol: { dmg: 25 }, smg: { dmg: 13 },
    shotgun: { dmg: 14, pellets: 6, spread: 0.07 }
  };
  const S = G.state.net = Object.assign(G.state.net || {}, {
    status: 'offline', url: '', id: 0, name: '', ping: 0, count: 0, error: '', connected: false, room: null
  });
  const players = {}, plist = [], tracers = [], eventUnsubs = [];
  const me = { id: 0, name: '', k: 0, d: 0, ping: 0 };
  const prev = new V3(), tO = new V3(), tD = new V3(), tR = new V3(), tU = new V3();
  let session, scoreList = [], lastAtk, tracerIx = 0, clock = 0, hitY = 0;
  let sendT, rainT, envTod, envRain, meleeCd, locSpeed, prevInit;
  const nowS = () => (globalThis.performance?.now?.() ?? Date.now()) / 1000;
  const emit = (name, data) => G.emit(name, data);
  const colorOf = id => COLORS[((id | 0) % COLORS.length + COLORS.length) % COLORS.length];
  const character = name => name === 'jason' || name === 'jace' ? 'jace' : 'luna';
  const rounded = v => [r2(v.x), r2(v.y || 0), r2(v.z)];
  const validVec = (a, limit) => Array.isArray(a) && a.length === 3 &&
    a.every(n => Number.isFinite(n) && abs(n) <= limit);
  const readVec = (a, z = 0) => new V3(num(+a[0]), num(+a[1]), num(+a[2], z));
  const isHost = () => session?.role === 'host';
  const wsProto = () => globalThis.location?.protocol === 'https:' ? 'wss://' : 'ws://';
  function defaultUrl() {
    const loc = globalThis.location;
    return loc?.host && /^https?:$/.test(loc.protocol) ? wsProto() + loc.host + '/ws' : 'ws://localhost:8080/ws';
  }
  function wsUrl(url) {
    let u = String(url || '').trim();
    if (!u) return defaultUrl();
    if (!/^wss?:\/\//i.test(u)) u = wsProto() + u.replace(/^https?:\/\//i, '');
    return /^wss?:\/\/[^/]+\/./.test(u) ? u : u.replace(/\/+$/, '') + '/ws';
  }
  function sendRaw(data) {
    const sock = session?.sock;
    if (sock?.readyState !== 1) return false;
    try {
      sock.send(JSON.stringify(data));
      return true;
    } catch { return false; }
  }
  function sendChat(text) {
    text = String(text || '').replace(/[\x00-\x1f]/g, ' ').trim().slice(0, 120);
    return !!text && S.connected && sendRaw({ t: 'chat', text });
  }

  // Eight snapshots per player, sampled 100 ms behind the receive clock.
  function makePlayer(o) {
    const id = o.id | 0;
    let p = players[id];
    if (!p) {
      p = players[id] = {
        id, name: '', ch: 'luna', outfit: 0, k: 0, d: 0, ping: 0, color: colorOf(id),
        pos: new V3(), yaw: 0, hp: 100, an: 0, wp: 'pistol', veh: null, sw: false, dist: 9999,
        _n: 0, _head: 0, samples: Array.from({ length: BUF }, () => ({ pos: new V3(), yaw: 0, time: 0 })),
        _spd: 0, _seen: 0, _av: null, _ghost: null, pose: {},
        _deadAt: 0, _aimT: 0, _ramCd: 0, _hidden: false, _sh: false
      };
      plist.push(p);
    }
    if (o.name !== undefined) p.name = String(o.name).slice(0, 24);
    if (o.ch) p.ch = character(o.ch);
    if (o.outfit !== undefined) p.outfit = o.outfit | 0;
    if (o.k !== undefined) p.k = o.k | 0;
    if (o.d !== undefined) p.d = o.d | 0;
    return p;
  }
  const poseLimits = { pitch: [-1, .8], bank: [-.95, .95], rotorSpeed: [0, 1], thr: [0, 1], gY: [-20000, 20000] };
  const poseKeys = Object.keys(poseLimits);
  const poseValue = (value, key) => Number.isFinite(value) ? r2(clamp(value, ...poseLimits[key])) : undefined;
  const recent = (p, age) => p.samples[(p._head + BUF - age - 1) % BUF];
  function applyState(p, s, time) {
    if (s.p?.length >= 3) {
      const x = num(+s.p[0]), y = num(+s.p[1]), z = num(+s.p[2]);
      const last = recent(p, 0), next = p.samples[p._head];
      if ((x - last.pos.x) ** 2 + (z - last.pos.z) ** 2 > 900 || time - last.time > 3) p._n = 0;
      next.pos.set(fround(x), fround(y), fround(z));
      next.yaw = fround(num(+s.yaw, p.yaw));
      next.time = p._seen = time;
      p._head = (p._head + 1) % BUF;
      p._n = min(BUF, p._n + 1);
      if (!p.pos.x && !p.pos.z && p._n === 1) p.pos.set(x, y, z);
    } else if (s.yaw !== undefined) p.yaw = num(+s.yaw);
    if (s.an !== undefined) p.an = s.an | 0;
    if (s.wp !== undefined) p.wp = String(s.wp).slice(0, 12);
    if (s.hp !== undefined) p.hp = clamp(num(+s.hp, 100), 0, 100);
    if (s.sw !== undefined) p.sw = !!s.sw;
    const v = s.veh;
    if (v === undefined) return;
    if (!v || typeof v !== 'object') {
      p.veh = null;
      dropGhost(p);
      return;
    }
    if (v.of) dropGhost(p);
    p.veh ||= {};
    p.veh.of = v.of | 0;
    p.veh.seat = v.of ? clamp(v.seat | 0, 1, 3) : 0;
    // Clear previous samples without overriding the visual's legacy defaults with zero.
    for (const key of poseKeys) p.veh[key] = p.pose[key] = poseValue(v[key], key);
    p.veh.roof = !!v.roof;
    p.veh.ty = typeof v.ty === 'string' && /^[a-zA-Z0-9_-]{1,16}$/.test(v.ty) &&
      !Object.hasOwn(Object.prototype, v.ty) ? v.ty : 'sedan';
    p.veh.c = v.c | 0;
    p.veh.y = num(+v.y);
    p.veh.sp = p.pose.speed = num(+v.sp);
    p.veh.ln = p.pose.lean = num(+v.ln);
    p.veh.st = p.pose.steer = num(+v.st);
  }
  // Passenger offsets and rider proxy adapted from guo11223344 @ 09d9afc.
  let ride;
  const SEAT = [[0.4, 0.45], [-0.4, 0.45], [0.4, -0.6], [-0.4, -0.6]];  // [left, forward] metres
  function seatPos(out, pos, yaw, seat, ty) {
    const o = (ty === 'motorbike' && seat === 1) ? [0, -0.7] : SEAT[seat | 0] || SEAT[1];
    out.x = pos.x + Math.cos(yaw) * o[0] + Math.sin(yaw) * o[1]; out.z = pos.z - Math.sin(yaw) * o[0] + Math.cos(yaw) * o[1]; out.y = pos.y;
    return out;
  }
  function driving(p) {
    return p?._n && p.veh && !p.veh.of && p.hp > 0 && p.an !== 5 && nowS() - p._seen <= STALE_S;
  }
  function board() {
    const st = G.state.player;
    if (!S.connected || ride || st.vehicle || !st.pos || st.alive === false) return null;
    let best, distance = 5.5;
    for (const p of plist) {
      if (!driving(p)) continue;
      const d = p.pos.distanceTo(st.pos);
      if (d < distance) { best = p; distance = d; }
    }
    if (!best) return null;
    const cap = G.vehicle?.seatCount?.(best.veh.ty) ?? (best.veh.ty === 'motorbike' ? 2 : 4);
    let seat = 1;
    while (seat < cap && plist.some(p => p.veh?.of === best.id && p.veh.seat === seat)) seat++;
    if (seat >= cap) { emit('killFeed', { text: '座位已滿' }); return null; }
    const ty = best.veh.ty, proxy = {
      pos: new V3(best.pos.x, best.pos.y, best.pos.z), yaw: best.yaw, speed: 0, vel: { x: 0, z: 0 }, hp: 100, maxHp: 100, dead: false, isRider: true, driver: 'rider',
      type: ty, color: best.veh.c | 0, spec: G.vehicle?.specs?.[ty] || {}, width: 2, length: 4.5, radius: 1.5, lean: 0, steerSm: 0,
      control: { throttle: 0, steer: 0, brake: 0, handbrake: false }, signal: 0, sigMan: 0, sigAuto: 0, sigAutoT: 0
    };
    proxy.width = proxy.spec.W || 2;
    proxy.length = proxy.spec.L || 4.5;
    ride = { id: best.id, seat: seat, proxy: proxy };
    st.vehicle = proxy;
    rideTick();
    emit('vehicleEntered', { vehicle: proxy });
    G.emit('killFeed', { text: '搭乘 ' + (best.name || '玩家') + ' 的車（座位 ' + (seat + 1) + '/' + cap + '），F 下車' });
    return proxy;
  }
  function dismount(reason) {
    if (!ride) return;
    const { proxy } = ride;
    ride = null;
    const st = G.state.player;
    if (st.vehicle !== proxy) return;
    st.pos.copy(proxy.pos);
    st.vehicle = null;
    emit('vehicleExited', { vehicle: proxy, reason });
  }
  function rideTick() {
    if (!ride) return;
    const st = G.state.player, driver = players[ride.id], { proxy, seat } = ride;
    if (st.vehicle !== proxy) { ride = null; return; }
    if (!driving(driver) || driver.veh.ty !== proxy.type) return dismount('driverGone');
    const v = driver.veh;
    seatPos(proxy.pos, driver.pos, driver.yaw, seat, v.ty);
    proxy.yaw = driver.yaw;
    proxy.speed = v.sp;
    proxy.lean = v.ln;
    proxy.steerSm = proxy.control.steer = v.st;
    proxy.pAng = v.pitch;
    for (const key of ['bank', 'rotorSpeed', 'thr', 'gY', 'roof']) proxy[key] = v[key];
    st.pos.copy(proxy.pos);
  }
  function sample(p, rt, dt) {
    const oldest = recent(p, p._n - 1), newest = recent(p, 0);
    let yaw = oldest.yaw, speed = 0;
    if (p._n === 1 || rt <= oldest.time) {
      p.pos.copy(oldest.pos);
    } else if (rt >= newest.time) {
      const last = recent(p, 1), span = newest.time - last.time;
      yaw = newest.yaw;
      p.pos.copy(newest.pos);
      if (span > 0.001) {
        const ex = min(rt - newest.time, 0.25), damp = 1 - ex * 2;
        const vx = (p.pos.x - last.pos.x) / span, vz = (p.pos.z - last.pos.z) / span;
        p.pos.x += vx * ex * damp;
        p.pos.y += (p.pos.y - last.pos.y) / span * ex * damp * 0.5;
        p.pos.z += vz * ex * damp;
        speed = length2D(vx, vz) * damp;
      }
    } else {
      // Render time usually lies between the most recent two or three samples.
      let i = 1, b = newest, a = recent(p, i);
      while (i < p._n - 1 && a.time >= rt) {
        b = a;
        a = recent(p, ++i);
      }
      const span = b.time - a.time;
      const t = span > 1e-4 ? (rt - a.time) / span : 1;
      p.pos.copy(a.pos).lerp(b.pos, t);
      yaw = a.yaw + wrap(b.yaw - a.yaw) * t;
      if (span > 1e-4) speed = length2D((b.pos.x - a.pos.x) / span, (b.pos.z - a.pos.z) / span);
    }
    p.yaw = p._pinit ? p.yaw + wrap(yaw - p.yaw) * min(1, dt * 18) : yaw;
    p._pinit = true;
    p._spd = lerp(p._spd, speed, min(1, dt * 10));
  }

  // Remote characters use the same rig and shared materials as local pedestrians.
  function buildAvatar(p) {
    const ai = G.ai, orig = Math.random, male = p.ch === 'jace';
    const seed = (p.outfit * 7919 + (male ? 104729 : 1299709)) | 0;
    let look, human;
    if (ai?.makeHuman && ai.genLook) {
      try {
        for (let i = 0; i < 14; i++) {
          Math.random = mkRng(seed + i * 977);
          look = ai.genLook('city', 'casual');
          if (look.sex === (male ? 'm' : 'f')) break;
        }
        Object.assign(look, { kid: false, elder: false, hat: null, topCol: p.color, top: 'tee', sleeves: 'short' });
        Math.random = mkRng(seed + 5);
        human = ai.makeHuman(look);
      } catch (e) {
        console.warn('[net] makeHuman failed', e);
      } finally { Math.random = orig; }
    }
    const fallback = !human?.mesh, mesh = human?.mesh || new THREE.Group();
    if (fallback) {
      const material = hex => new THREE.MeshStandardMaterial({
        color: linCol(hex), roughness: 0.70, metalness: 0.06, envMapIntensity: 0.55
      });
      const shirt = material(p.color), skin = material(0xe0ac80);
      for (const [x, y, w, h, d, mat = shirt] of [
        [0, 1.11, .25, .43, .17], [0, 1.37, .32, .13, .16],
        [0, 1.49, .09, .14, .09, skin], [0, 1.65, .14, .17, .15, skin],
        [-.115, .46, .105, .46, .12], [-.27, 1.13, .075, .33, .085],
        [.115, .46, .105, .46, .12], [.27, 1.13, .075, .33, .085]
      ]) {
        const part = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), mat);
        part.scale.set(w, h, d);
        part.position.set(x, y, 0);
        mesh.add(part);
      }
    }
    mesh.frustumCulled = false;
    return { mesh, rig: human?.rig, look, ph: 0, state: 'walk', mode: 0, alive: true, isCop: false, fallback };
  }
  function dropGhost(p) {
    if (!p._ghost) return;
    try { p._ghost.dispose(); } catch { disposeObj(p._ghost.mesh, true); }
    p._ghost = null;
  }
  function removePlayer(id) {
    const p = players[id];
    if (!p) return;
    scoreList = scoreList.filter(row => row.id !== id);
    if (ride?.id === id) dismount('driverGone');
    if (p._av) disposeObj(p._av.mesh, true);
    p._av = null;
    dropGhost(p);
    delete players[id];
    plist.splice(plist.indexOf(p), 1);
    return p;
  }
  function vehicleFor(p) {
    const { ty, c } = p.veh, color = c || p.color;
    if (p._ghost && p._ghostType === ty && p._ghostColor === c) return p._ghost;
    dropGhost(p);
    p._ghostType = ty;
    p._ghostColor = c;
    p._sh = false;
    try {
      p._ghost = G.vehicle?.createVisual?.(ty, color);
      if (p._ghost) return p._ghost;
    } catch (e) { console.warn('[net] createVisual', e); }
    const mesh = new THREE.Group();
    const box = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 4.2), new THREE.MeshStandardMaterial({
      color: linCol(color), roughness: 0.35, metalness: 0.35, envMapIntensity: 0.90
    }));
    box.position.y = 0.6;
    mesh.add(box);
    return p._ghost = { mesh, update() {}, dispose: () => disposeObj(mesh, true) };
  }
  function updatePlayer(p, dt, now, lp) {
    if (p._n) sample(p, now - DELAY, dt);
    p.dist = sqrt((p.pos.x - lp.x) ** 2 + (p.pos.z - lp.z) ** 2 + (p.pos.y - lp.y) ** 2 * 0.25);
    if (!p._n) return;
    const dead = p.an === 5 || p.hp <= 0;
    p._deadAt = dead ? p._deadAt || now : 0;
    const show = now - p._seen <= STALE_S && !(dead && now - p._deadAt > DEAD_SHOW);
    const driving = !!p.veh && !p.veh.of && !dead, shadows = G.settings?.shadows !== false && p.dist < 40;
    if (p._ghost) p._ghost.mesh.visible = show && driving;
    if (p._av) p._av.mesh.visible = show && !driving;
    p._hidden = !show;
    if (!show) return;
    const av = driving ? vehicleFor(p) : (p._av ||= buildAvatar(p));
    const m = av.mesh;
    if (!m.parent) G.scene?.add(m);
    m.position.copy(p.pos);
    if (m.rotation.y !== p.yaw) m.rotation.y = p.yaw;
    if (driving) {
      const spec = G.vehicle?.specs?.[p.veh.ty];
      if (p.dist < 120 || spec?.air || spec?.heli) {
        av.update(dt, p.pose);
        if (shadows !== p._sh) av.setShadows?.(shadows);
        p._sh = shadows;
      }
      return;
    }
    if (p.veh?.of && !dead) {
      const driver = p.veh.of === S.id ? G.state.player.vehicle : players[p.veh.of];
      if (driver?.pos && !driver.isRider) {
        seatPos(m.position, driver.pos, driver.yaw, p.veh.seat, p.veh.ty);
        m.position.y -= 0.3;
        m.rotation.y = driver.yaw;
      }
    }
    if (p.dist >= 90) return;
    const cast = shadows && G.settings?.quality !== 'low';
    if (cast !== !!p._avSh) m.castShadow = p._avSh = cast;
    const tilt = dead ? -1.5 : p.sw ? 1.15 : 0;
    if (m.rotation.x !== tilt) m.rotation.x = lerp(m.rotation.x, tilt, min(1, dt * (tilt ? 8 : 10)));
    if (dead) {
      m.position.y += 0.18;
      if (av.rig) av.rig.root.position.y = lerp(av.rig.root.position.y, 0, min(1, dt * 8));
      return;
    }
    p._aimT = max(0, p._aimT - dt);
    if (p.sw) m.position.y -= 0.55;
    av.state = !p.sw && (p.an === 4 || p._aimT > 0) ? 'hostile' : 'walk';
    const speed = p._spd > (p.an >= 1 ? 0.05 : 0.25) ? p._spd : 0;
    if (av.rig) G.ai?.poseHuman?.(av, dt, p.sw ? 1.8 : speed);
  }

  // Tracers and shooter-authoritative combat.
  function addTracer(pos, dir) {
    if (!G.scene) return;
    if (!tracers.length) {
      const mat = new THREE.LineBasicMaterial({ color: 0xffe080, transparent: true, opacity: 0.8 });
      for (let i = 0; i < 10; i++) {
        const line = new THREE.Line(new THREE.BufferGeometry(), mat);
        line.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
        Object.assign(line, { visible: false, frustumCulled: false, renderOrder: 5 });
        G.scene.add(line);
        tracers.push(line);
      }
    }
    const tr = tracers[tracerIx++ % tracers.length], attr = tr.geometry.attributes.position;
    pos.toArray(attr.array);
    tO.copy(pos).addScaledVector(dir, 60).toArray(attr.array, 3);
    attr.needsUpdate = tr.visible = true;
    tr._life = 0.07;
  }
  const targetAlive = p => p._n && !p._hidden && p.an !== 5 && p.hp > 0 &&
    (p._av?.mesh.visible || p._ghost?.mesh.visible);
  function rayCapsule(o, d, range, x, y, z, rad, h) {
    const wx = o.x - x, wy = o.y - y, wz = o.z - z;
    const b = d.y, dd = d.x * wx + d.y * wy + d.z * wz, den = 1 - b * b;
    let sc = den < 1e-6 ? 0 : (b * wy - dd) / den;
    let tc = clamp(den < 1e-6 ? wy : wy + sc * b, 0, h);
    for (let it = 0; it < 2; it++) {
      sc = clamp(b * tc - dd, 0, range);
      tc = clamp(wy + sc * b, 0, h);
    }
    if ((wx + d.x * sc) ** 2 + (wy + d.y * sc - tc) ** 2 + (wz + d.z * sc) ** 2 > rad * rad) return -1;
    hitY = y + tc;
    return sc;
  }
  function raySphere(o, d, range, cx, cy, cz, rad) {
    const wx = cx - o.x, wy = cy - o.y, wz = cz - o.z, tc = wx * d.x + wy * d.y + wz * d.z;
    if (tc < 0 || tc > range + rad) return -1;
    const q = wx * wx + wy * wy + wz * wz - tc * tc;
    if (q > rad * rad) return -1;
    return max(0, tc - sqrt(rad * rad - q));
  }
  function resolveShot(ev) {
    const wid = ev.weapon?.id || ev.weapon || 'pistol';
    const def = G.player?.weapons?.find(w => w.id === wid) || WDMG[wid] || WDMG.pistol;
    tD.copy(ev.dir).normalize();
    const cam = G.camera, st = G.state.player;
    if (cam && st) {
      const t0 = clamp((st.pos.x - cam.position.x) * tD.x + (st.pos.y + 1.5 - cam.position.y) * tD.y + (st.pos.z - cam.position.z) * tD.z, 0, 30);
      tO.copy(cam.position).addScaledVector(tD, t0);
    } else {
      tO.copy(ev.pos);
    }
    const range = wid === 'shotgun' ? 60 : 160, pellets = max(1, def.pellets | 0), cap = pellets > 1 ? 45 : 250;
    const bx = tD.x, by = tD.y, bz = tD.z;
    if (pellets > 1) {
      tR.set(bz, 0, -bx).normalize();
      tU.set(by * tR.z - bz * tR.y, bz * tR.x - bx * tR.z, bx * tR.y - by * tR.x);
    }
    const dmgAcc = {};
    for (let pi = 0; pi < pellets; pi++) {
      if (pellets > 1) {
        tD.set(bx, by, bz)
          .addScaledVector(tR, (Math.random() - 0.5) * 2 * (def.spread || 0))
          .addScaledVector(tU, (Math.random() - 0.5) * 2 * (def.spread || 0))
          .normalize();
      }
      // Start beyond the 5 cm dead zone so a near face cannot mask a second wall.
      const wall = G.wq.raycast(tO.x + tD.x * .05, tO.y + tD.y * .05, tO.z + tD.z * .05,
        tD.x, tD.y, tD.z, range - .05);
      let bestT = wall ? wall.t + .05 : range, best = null, bestHead = false;
      for (const p of plist) {
        if (!targetAlive(p)) continue;
        const t = p.veh
          ? raySphere(tO, tD, bestT, p.pos.x, p.pos.y + 1, p.pos.z, 2)
          : rayCapsule(tO, tD, bestT, p.pos.x, p.pos.y, p.pos.z, 0.5, 1.8);
        if (t >= 0 && t < bestT) {
          bestT = t;
          best = p;
          bestHead = !p.veh && hitY - p.pos.y > 1.55;
        }
      }
      if (best) dmgAcc[best.id] = (dmgAcc[best.id] || 0) + def.dmg * (bestHead ? 2 : 1) * (best.veh ? 0.5 : 1);
    }
    for (const key of Object.keys(dmgAcc)) {
      const amt = Math.round(min(100, cap, dmgAcc[key]));
      if (amt > 0) sendRaw({ t: 'hit', to: key | 0, dmg: amt, wp: wid });
    }
  }
  function meleeCheck() {
    const st = G.state.player, fx = sin(st.yaw), fz = cos(st.yaw);
    for (const p of plist) {
      if (!targetAlive(p) || p.veh) continue;
      const dx = p.pos.x - st.pos.x, dz = p.pos.z - st.pos.z, d = length2D(dx, dz);
      if (d <= 2.3 && abs(p.pos.y - st.pos.y) <= 1.6 && (d <= 0.5 || (dx * fx + dz * fz) / d >= 0.35)) {
        sendRaw({ t: 'hit', to: p.id, dmg: 18, wp: 'fists' });
      }
    }
  }
  function ramCheck(dt, lp) {
    const st = G.state.player;
    if (!st.alive) return;
    for (const p of plist) {
      if (p._ramCd > 0) p._ramCd -= dt;
      if (ride?.id === p.id || !p.veh || p.veh.of || !p._ghost?.mesh.visible || p.an === 5 || p._ramCd > 0) continue;
      const sp = abs(p.veh.sp), rr = st.vehicle ? 2.8 : 2.0;
      if (sp <= 8 || (p.pos.x - lp.x) ** 2 + (p.pos.z - lp.z) ** 2 > rr * rr || abs(p.pos.y - lp.y) > 2.5) continue;
      p._ramCd = 0.9;
      lastAtk = { id: p.id, t: clock, wp: 'vehicle' };
      const damage = clamp((sp - 6) * 3.5, 6, 90) * (st.vehicle ? 0.35 : 1);
      sendRaw({ t: 'hit', to: S.id, dmg: Math.round(damage), wp: 'vehicle', by: p.id });
    }
  }
  function buildState() {
    const st = G.state.player, P = G.player, v = st.vehicle?.pos && st.vehicle;
    const dead = st.alive === false || P?.dead, sw = !v && !!P?.swimming;
    const an = dead ? 5 : v ? 0 : sw ? 3 : P?.aiming ? 4 : locSpeed > 5 ? 2 : locSpeed > 0.4 ? 1 : 0;
    const yaw = r2(wrap(num(v ? v.yaw : st.yaw)));
    return {
      t: 's', p: rounded(v ? v.pos : st.pos), yaw, an, sw, wp: P?.weapon?.id || 'pistol',
      hp: Math.round(clamp(num(+st.hp, 100), 0, 100)),
      veh: v ? {
        ...(v === ride?.proxy ? { of: ride.id, seat: ride.seat } : {}),
        pitch: poseValue(v.pAng, 'pitch'), bank: poseValue(v.bank, 'bank'),
        rotorSpeed: poseValue(v.rotorSpeed, 'rotorSpeed'), thr: poseValue(v.thr, 'thr'),
        gY: poseValue(v.gY, 'gY'), roof: !!v.roof,
        ty: v.type || 'sedan', c: (v.color | 0) || 0xcc2222, y: yaw,
        sp: r2(num(v.speed)), ln: r2(num(v.lean)), st: r2(clamp(num(v.steerSm ?? v.control?.steer), -1, 1))
      } : null
    };
  }
  function getScores() {
    const rows = new Map(scoreList.map(e => [e.id | 0, e]));
    if (S.id && !rows.has(S.id)) rows.set(S.id, me);
    for (const p of plist) if (!rows.has(p.id)) rows.set(p.id, p);
    return Array.from(rows, ([id, e]) => ({
      id, name: e.name, k: e.k | 0, d: e.d | 0, ping: e.ping | 0, me: id === S.id
    })).sort((a, b) => b.k - a.k || a.d - b.d || a.id - b.id);
  }
  function setRain(value) {
    if (G.world?.setRain) G.world.setRain(value);
    else if (G.state.weather) G.state.weather.rain = value;
  }
  const cycle = t => ((t % 1) + 1) % 1;
  function applyEnv(e, snap) {
    if (isHost()) return;
    if (isFinite(+e.tod)) {
      envTod = cycle(+e.tod);
      if (snap) G.state.timeOfDay = envTod;
    }
    if (isFinite(+e.rain)) {
      envRain = clamp(+e.rain, 0, 1);
      if (snap) setRain(envRain);
    }
  }
  function serverError(msg) {
    if (/full/i.test(msg)) return session.role ? G.room.ERR.full : '伺服器已滿（最多 8 人）';
    if (/bad name/i.test(msg)) return '名稱無效，請換一個名字';
    if (/room closed/i.test(msg)) return G.room?.ERR?.hostClosed || '房主已關閉房間';
    return String(msg ?? '') || '伺服器發生錯誤';
  }
  function setStatus(status, error = '') {
    Object.assign(S, { status, error, connected: status === 'online' });
    emit('netStatus', { status, error });
  }
  function countPlayers() {
    S.count = plist.length + 1;
    if (S.room) S.room.count = S.count;
  }
  function ping() {
    sendRaw({ t: 'ping', ts: Date.now(), ms: S.ping | 0 });
    if (session && !isHost() && Date.now() - session.lastRx > 15000) close(session.sock);
  }
  const messages = {
    welcome(m) {
      const current = session, { code, role } = current;
      me.id = S.id = m.id | 0;
      me.name = S.name;
      for (const pl of m.players || []) {
        if ((pl.id | 0) !== S.id) makePlayer(pl);
        else {
          me.k = pl.k | 0;
          me.d = pl.d | 0;
          if (pl.name) S.name = me.name = pl.name;
        }
      }
      if (m.env) applyEnv(m.env, true);
      countPlayers();
      clearTimeout(current.timer);
      clearInterval(current.ping);
      if (role) S.room = { code, role, count: S.count };
      setStatus('online');
      if (session !== current) return;
      current.ping = setInterval(ping, 3000);
      ping();
      if (role) {
        emit('netRoom', { code, role });
        current.resolve?.({ code, role });
        current.resolve = current.reject = null;
      }
    },
    join({ player }) {
      if (!Number.isSafeInteger(player?.id) || player.id <= 0 || plist.length >= 7 || player.id === S.id) return;
      const p = makePlayer(player);
      countPlayers();
      emit('netJoin', { player: p });
    },
    leave({ id }) {
      const player = removePlayer(id | 0);
      countPlayers();
      if (player) emit('netLeave', { player });
    },
    st({ n }, time) {
      for (const s of n || []) {
        const id = s?.id | 0;
        if (players[id] && validVec(s.p, 20000)) applyState(players[id], s, time);
      }
      countPlayers();
    },
    chat({ id, name = '', text }) {
      emit('netChat', { id: id | 0, name: String(name).slice(0, 24), text: String(text || '').slice(0, 200) });
    },
    unseat({ of, seat }) {
      if (ride && ride.id === of && ride.seat === seat) dismount('seatLost');
    },
    shoot({ id, p, d, wp, silenced }) {
      if (!players[id] || !validVec(p, 20000) || !validVec(d, 10)) return;
      if (players[id | 0]) players[id | 0]._aimT = 1.2;
      const pos = readVec(p), dir = readVec(d, 1);
      addTracer(pos, dir);
      emit('shoot', { pos, dir, weapon: String(wp || 'pistol'), silenced: silenced === true, fromAI: true, fromNet: true });
    },
    hit(m) {
      const dmg = clamp(num(+m.dmg), 0, 100);
      if (!players[m.from] || !dmg || !G.state.running) return;
      lastAtk = { id: m.from | 0, t: clock, wp: String(m.wp || '') };
      G.damagePlayer?.(dmg, 'net');
    },
    kill({ killer, victim, kn = '', vn = '', wp }) {
      emit('netKill', { killer: killer | 0, victim: victim | 0, kn: String(kn), vn: String(vn), wp: String(wp || '') });
    },
    score({ list }) {
      if (!list) return;
      scoreList = list.map(e => ({ ...e, name: typeof e.name === 'string' ? e.name.slice(0, 24) : '' }));
      for (const e of scoreList) {
        const p = (e.id | 0) === S.id ? me : players[e.id | 0];
        if (p) Object.assign(p, { k: e.k | 0, d: e.d | 0, ping: e.ping | 0, name: e.name || p.name });
      }
      emit('netScore', { list: getScores() });
    },
    env: m => applyEnv(m, false),
    pong({ ts }) {
      const ms = Date.now() - num(+ts);
      if (ms >= 0 && ms < 60000) S.ping = me.ping = ms;
    },
    err({ msg }) {
      session.error = S.error = serverError(msg);
    }
  };

  // A transport belongs to one session, including while host/join is still pending.
  function close(handle) {
    try { handle?.close(); } catch {}
  }
  function closeTransport() {
    if (!session) return;
    const { timer, ping, request, host, relay, sock } = session;
    session = null;
    clearTimeout(timer);
    clearInterval(ping);
    try { request?.cancel?.(); } catch {}
    if (host) close(host);
    else if (relay) {
      try { relay.shutdown('room closed'); } catch {}
    }
    try { relay?.stop(); } catch {}
    if (sock) {
      sock.onopen = sock.onmessage = sock.onerror = sock.onclose = null;
      close(sock);
    }
  }
  function reset(status, error) {
    const old = session;
    closeTransport();
    dismount('disconnect');
    while (plist.length) removePlayer(plist[plist.length - 1].id);
    for (const tr of tracers) tr.visible = false;
    rainT = locSpeed = sendT = meleeCd = 0;
    envTod = envRain = lastAtk = null;
    scoreList = [];
    prevInit = false;
    Object.assign(me, { k: 0, d: 0, ping: 0, id: 0 });
    Object.assign(S, { id: 0, ping: 0, count: 0, room: null });
    setStatus(status, error);
    if (old?.reject) {
      const zh = error || (status === 'offline' ? '已取消' : G.room?.ERR?.lost || '連線失敗');
      old.reject(Object.assign(new Error(zh), { zh }));
    }
  }
  const fail = msg => reset('error', msg);
  function disconnect() {
    const previous = S.status;
    reset('offline');
    return previous;
  }
  function attach(current, sock, timeout) {
    current.sock = sock;
    current.lastRx = Date.now();
    current.timer = setTimeout(() => {
      if (session === current && !S.connected) fail(timeout);
    }, 9000);
    sock.onopen = () => {
      if (session !== current) return;
      const c = G.player?.current, ch = character(c);
      let o;
      try { o = G.player?.getOutfits?.(); } catch {}
      const outfit = (o?.[c] ?? o?.[ch] ?? o?.[c === 'lucia' ? 'luna' : 'jace']) | 0;
      sendRaw({ t: 'join', name: S.name, ch, outfit, v: 1 });
    };
    sock.onerror = () => {}; // onclose supplies the final error
    sock.onclose = () => {
      if (session !== current) return;
      const err = current.error;
      if (current.role) fail(err || (isHost() ? '房間已中斷' : G.room.ERR.lost));
      else if (S.connected && !err) {
        const { url, name } = S;
        reset('connecting');
        const retry = session = { role: '' };
        retry.timer = setTimeout(() => {
          if (session === retry) connect(url, name);
        }, 1000);
      } else if (S.connected) fail(err);
      else fail(err ? '伺服器拒絕：' + err : '無法連線到伺服器（' + S.url + '）');
    };
    sock.onmessage = ev => {
      if (session !== current) return;
      if (typeof ev.data !== 'string' || ev.data.length > 32768) return;
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (typeof m?.t !== 'string' || !Object.hasOwn(messages, m.t)) return;
      if (!S.connected && m.t !== 'welcome' && m.t !== 'err') return;
      if (m.t === 'welcome' && (S.connected || !Number.isSafeInteger(m.id) || m.id <= 0)) return;
      const rows = { st: m.n, score: m.list, welcome: m.players }[m.t];
      if (['st', 'score', 'welcome'].includes(m.t) && (!Array.isArray(rows) || rows.length > 8 ||
          rows.some(row => !Number.isSafeInteger(row?.id) || row.id <= 0))) return;
      current.lastRx = Date.now();
      try { messages[m.t](m, nowS()); } catch (e) { console.error('[net] message error', e); }
    };
    if (sock.readyState === 1) sock.onopen();
  }
  async function openRoom(current, code) {
    const R = G.room, host = isHost(), errors = R?.ERR;
    if (!R?.supported?.() || !(host ? R.host && R.RoomRelay : R.join)) {
      return fail(errors?.unsupported || '這個瀏覽器不支援多人連線');
    }
    try {
      if (host) {
        current.relay = new R.RoomRelay({
          max: 8, getEnv: () => ({ tod: G.state.timeOfDay, rain: G.state.weather?.rain || 0 })
        });
        current.request = R.host(current.relay);
      } else {
        current.code = R.normalizeCode(code);
        if (!current.code) return fail(errors.badCode);
        current.request = R.join(current.code);
      }
      const handle = await current.request;
      if (current !== session) return close(handle);
      current.request = null;
      if (!host) return attach(current, handle, errors.timeout);
      current.host = handle;
      current.code = handle.code;
      attach(current, current.relay.loopback(), '建立房間逾時');
      handle.start();
      current.relay.start();
    } catch (e) {
      if (session === current) fail(e?.zh || e?.message || (host ? errors.broker : errors.timeout));
    }
  }
  function connect(url, name, role = '', code) {
    reset('connecting');
    const current = session = { role };
    S.name = String(name || '玩家').replace(/[\x00-\x1f<>]/g, '').trim().slice(0, 16) || '玩家';
    S.url = role ? '' : wsUrl(url);
    if (role) return new Promise((resolve, reject) => {
      Object.assign(current, { resolve, reject });
      openRoom(current, code);
    });
    try {
      const WS = globalThis.WebSocket || window.WebSocket;
      attach(current, new WS(S.url), '連線逾時（' + S.url + '）');
    } catch { fail('網址無效，或這個瀏覽器不支援 WebSocket'); }
  }

  function onShoot(d) {
    if (!S.connected || !d?.pos || !d.dir || d.fromAI || d.fromNet || d.source) return;
    sendRaw({ t: 'shoot', p: rounded(d.pos), d: rounded(d.dir), wp: d.weapon?.id || d.weapon || 'pistol', silenced: !!d.silenced });
    resolveShot(d);
  }
  function onDeath() {
    if (!S.connected) return;
    const by = lastAtk && clock - lastAtk.t < 6 && lastAtk.id ? lastAtk.id : null;
    sendRaw({ t: 'died', by, wp: by ? lastAtk.wp : '' });
    lastAtk = null;
  }
  function init() {
    bindEvents(eventUnsubs, [['shoot', onShoot], ['playerDied', onDeath]]);
    window.removeEventListener?.('beforeunload', closeTransport);
    window.addEventListener?.('beforeunload', closeTransport);
  }
  function update(dt) {
    if (!S.connected) return;
    const st = G.state, player = st.player, pos = player.pos, lp = player.vehicle?.pos || pos;
    const now = nowS();
    if (st.rawDt > 0) dt = st.rawDt;
    clock += dt;
    if (prevInit && dt > 0) {
      const speed = length2D(pos.x - prev.x, pos.z - prev.z) / dt;
      locSpeed = lerp(locSpeed, speed > 60 ? 0 : speed, min(1, dt * 8));
    }
    prev.copy(pos);
    prevInit = true;
    for (const p of plist) updatePlayer(p, dt, now, lp);
    rideTick();
    for (const tr of tracers) if (tr.visible && (tr._life -= dt) <= 0) tr.visible = false;
    if (st.running) {
      if (meleeCd > 0) meleeCd -= dt;
      if (plist.length && player.alive !== false) {
        if (meleeCd <= 0 && G.player?.weapon?.id === 'fists' && G.input?.mouseDown &&
            !player.vehicle && !st.paused && !st.chatOpen && !G.player.swimming) {
          meleeCd = 0.4;
          meleeCheck();
        }
        ramCheck(dt, lp);
      }
      if ((sendT -= dt) <= 0) {
        sendT = SEND_DT;
        sendRaw(buildState());
      }
    }
    if (envTod !== null) {
      const diff = envTod - st.timeOfDay;
      st.timeOfDay = cycle(st.timeOfDay + (diff - Math.round(diff)) * min(1, dt * 1.2));
    }
    if (envRain !== null && (rainT -= dt) <= 0) {
      rainT = 0.5;
      const cur = st.weather?.rain || 0, dr = envRain - cur;
      if (abs(dr) > 0.004) setRain(abs(dr) < 0.03 ? envRain : cur + dr * 0.3);
    }
  }
  G.net = {
    board, connect, disconnect, leaveRoom: disconnect, sendChat, getScores, defaultUrl, colorOf, players, isHost,
    hostRoom: name => connect('', name, 'host'),
    joinRoom: (code, name) => connect('', name, 'guest', code),
    roomCode: () => S.room?.code || '',
    get id() { return S.id; },
    get connected() { return S.connected; },
    get list() { return plist; }
  };
  G.modules.net = { init, update };
})();
