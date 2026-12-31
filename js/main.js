/* js/main.js */
(function () {
  const win = window, doc = document, T = THREE, G = win.Game, st = G.state;
  const cv = doc.getElementById('game-canvas');
  const ren = Object.assign(new T.WebGLRenderer({ canvas: cv, antialias: true }), { outputEncoding: T.sRGBEncoding, toneMapping: T.ACESFilmicToneMapping, toneMappingExposure: 1, physicallyCorrectLights: true });
  Object.assign(ren.shadowMap, { enabled: true, type: T.PCFSoftShadowMap });
  const scene = Object.assign(new T.Scene(), { background: new T.Color(0x87b8e8) });
  const cam = new T.PerspectiveCamera(65, 1, 0.1, 900);
  cam.position.set(0, 8, 20);
  const resize = () => {
    ren.setSize(win.innerWidth, win.innerHeight);
    cam.aspect = win.innerWidth / win.innerHeight;
    cam.updateProjectionMatrix();
  };
  ren.setPixelRatio(Math.min(win.devicePixelRatio || 1, 2));
  resize();
  const inp = { keys: {}, mouseDX: 0, mouseDY: 0, mouseDown: false, rightDown: false, locked: false };
  const defs = {
    running: false, time: 0, timeOfDay: 0.35, objective: null, weather: { rain: 0 }, radio: { station: 0, name: '' },
    story: { activeMission: null }, helis: [], vehicles: [], peds: [], cops: [],
    player: { pos: new T.Vector3(), yaw: 0, hp: 100, maxHp: 100, money: 0, wanted: 0, vehicle: null, alive: true }
  };
  for (const k in defs) if (st[k] === undefined) st[k] = defs[k];
  Object.assign(st, { paused: false, timeScale: 1, search: null });
  const pl = st.player;
  const tryLock = (exit) => { try { exit ? doc.exitPointerLock() : cv.requestPointerLock(); } catch (e) {} };
  Object.assign(G, {
    renderer: ren, scene, camera: cam, input: inp, settings: { shadows: true, quality: 'high' },
    addMoney: (n) => G.emit('moneyChanged', { money: (pl.money = Math.max(0, pl.money + n)) }),
    damagePlayer(n, src) {
      if (!pl.alive || !st.running) return;
      pl.hp = Math.max(0, pl.hp - n);
      G.emit('playerHurt', { amount: n, source: src });
    },
    setWanted: (lvl) => (lvl = G.u.clamp(Math.round(lvl), 0, 5)) !== pl.wanted && G.emit('wantedChanged', { level: (pl.wanted = lvl) }),
    pause(p) {
      if (st.paused === (p = !!p) || !st.running) return;
      G.emit('pause', { paused: (st.paused = p) });
      if (p) tryLock(true);
    },
    setQuality(q) {
      const hi = q === 'high';
      ren.shadowMap.enabled = hi;
      ren.setPixelRatio(hi ? Math.min(win.devicePixelRatio || 1, 2) : 1);
      scene.traverse((o) => o.material && [].concat(o.material).forEach((m) => (m.needsUpdate = true)));
      G.emit('settingsChanged', Object.assign(G.settings, { quality: q, shadows: hi }));
    },
    start() {
      if (st.running) return;
      st.running = true;
      tryLock();
      G.emit('start');
    }
  });
  const togPause = () => G.pause(!st.paused);
  const HOTKEYS = {
    F4: () => G.setQuality(G.settings.quality === 'high' ? 'low' : 'high'),
    F9: (e) => G.setDebug && (e.preventDefault(), G.setDebug(!G.debug)),
    KeyT: () => st.running && !st.paused && st.net?.status !== 'online' && G.emit('timeSkipped', { timeOfDay: (st.timeOfDay = (st.timeOfDay + 0.08) % 1) }),
    Escape: togPause, KeyP: togPause
  };
  const onMouse = (down) => (e) => {
    if (down && e.target !== cv && e.target.id !== 'ui-root') return;
    if (e.button === 0 || e.button === 2) inp[e.button ? 'rightDown' : 'mouseDown'] = down;
    if (down && st.running && !inp.locked) tryLock();
  };
  const winEv = {
    keydown: (e) => {
      inp.keys[e.code] = true;
      if (/^(Space|Arrow|F3$)/.test(e.code)) e.preventDefault();
      if (!e.repeat) HOTKEYS[e.code]?.(e);
    },
    keyup: (e) => { inp.keys[e.code] = false; },
    blur: () => Object.assign(inp, { keys: {}, mouseDown: false, rightDown: false }),
    mousemove: (e) => (inp.locked || inp.mouseDown) && (inp.mouseDX += e.movementX || 0, inp.mouseDY += e.movementY || 0),
    mousedown: onMouse(true), mouseup: onMouse(false), contextmenu: (e) => e.preventDefault(), resize,
    unhandledrejection: (e) => /pointer ?lock/i.test(e.reason?.message || e.reason || '') && e.preventDefault()
  };
  for (const ev in winEv) win.addEventListener(ev, winEv[ev]);
  doc.onpointerlockchange = () => { inp.locked = doc.pointerLockElement === cv; };
  const ORDER = 'world vehicle player ai story net ui audio'.split(' ');
  for (const n of ORDER) {
    const m = G.modules[n];
    if (!m) console.warn('[main] module missing:', n);
    else try { m.init?.(G); } catch (e) { G.reportError('init:' + n, e); }
  }
  // r128 submits each opaque rig group separately for shadows. Merge adjacent
  // depth ranges only, keeping double-sided hair and the color pass separate.
  const draw = ren.renderBufferDirect, rigMaterials = G.charRig?.getMaterials(true);
  const span = { start: 0, count: 0 };
  const renderShadows = ren.shadowMap.render;
  let batching = false;
  function standardDepth(m) {
    return m?.skinning && !m.transparent && !m.alphaTest && !m.alphaMap &&
      !m.wireframe && !m.morphTargets && !m.displacementMap && !m.clippingPlanes &&
      !m.clipShadows && m.shadowSide == null;
  }
  ren.shadowMap.render = function (...args) {
    const previous = batching;
    batching = !ren.localClippingEnabled && rigMaterials?.every(standardDepth);
    try { return renderShadows.apply(this, args); }
    finally { batching = previous; }
  };
  function joins(a, b) {
    const left = rigMaterials[a.materialIndex], right = rigMaterials[b.materialIndex];
    return a.start + a.count === b.start && left?.visible && right?.visible &&
      left.side === T.FrontSide && right.side === T.FrontSide;
  }
  ren.renderBufferDirect = function (camera, scene, geo, mat, obj, group) {
    if (batching && scene === null && mat.isMeshDepthMaterial && group && obj.material === rigMaterials &&
        obj.isSkinnedMesh && !obj.customDepthMaterial && !obj.customDistanceMaterial &&
        geo.drawRange.start === 0 && geo.drawRange.count === Infinity) {
      const groups = geo.groups, i = groups.indexOf(group);
      if (i < 0) return draw.apply(this, arguments);
      if (i > 0 && joins(groups[i - 1], group)) return;
      span.start = group.start;
      span.count = group.count;
      for (let j = i + 1; j < groups.length && joins(groups[j - 1], groups[j]); j++) {
        span.count += groups[j].count;
      }
      group = span;
    }
    draw.call(this, camera, scene, geo, mat, obj, group);
  };
  let last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    const rawDt = st.rawDt = G.u.clamp((now - last) / 1000, 0, 0.05);
    const dt = rawDt * (st.timeScale > 0 && st.timeScale <= 1 ? st.timeScale : 1);
    last = now;
    if (st.running && !st.paused) st.time += dt;
    for (const n of ORDER) {
      const m = (!st.paused || n === 'ui') && G.modules[n];
      if (!m?.update) continue;
      try { m.update(dt, G); } catch (e) {
        const t = Date.now();
        if (!m._errT || t - m._errT >= 5000) {
          G.reportError('update:' + n, e, m._errN ? `略過 ${m._errN} 次重複錯誤` : '');
          Object.assign(m, { _errT: t, _errN: 0 });
        } else m._errN = (m._errN || 0) + 1;
      }
    }
    inp.mouseDX = inp.mouseDY = 0;
    ren.render(scene, cam);
  }
  requestAnimationFrame(frame);
  console.log('[GTA-SWARM] ready');
})();
