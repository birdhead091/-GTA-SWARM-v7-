/* js/main.js */
(function () {
  const win = window, doc = document, T = THREE, G = win.Game, st = G.state;
  if (G.renderer) return; // One renderer and animation loop per Game.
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
    running: false, cutscene: false, time: 0, timeOfDay: 0.35, objective: null, weather: { rain: 0 }, radio: { station: 0, name: '' },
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
      if (!pl.alive || !st.running || st.cutscene || !Number.isFinite(n) || n < 0) return;
      const hpPart = G.absorbDamage?.(n);
      pl.hp = Math.max(0, pl.hp - (Number.isFinite(hpPart) && hpPart >= 0 ? hpPart : n));
      G.emit('playerHurt', { amount: n, source: src });
    },
    setWanted: (lvl) => (lvl = G.u.clamp(Math.round(lvl), 0, 5)) !== pl.wanted && G.emit('wantedChanged', { level: (pl.wanted = lvl) }),
    pause(p) {
      if (st.paused === (p = !!p) || !st.running || (p && st.cutscene)) return;
      G.emit('pause', { paused: (st.paused = p) });
      if (p) tryLock(true);
    },
    quality: 'high',
    qualityLevels: ['low', 'mid', 'high'],
    qualityNames: { low: '低', mid: '中', high: '高' },
    cycleQuality() {
      G.setQuality({ high: 'mid', mid: 'low', low: 'high' }[G.settings.quality]);
    },
    setQuality(q) {
      if (q !== 'low' && q !== 'mid') q = 'high';
      G.quality = G.settings.quality = q;
      ren.shadowMap.enabled = G.settings.shadows = q !== 'low';
      ren.setPixelRatio(q === 'low' ? 1 : Math.min(win.devicePixelRatio || 1, q === 'mid' ? 1.25 : 2));
      resize();
      try { G.world?.setQuality?.(q); } catch (e) { G.reportError('world.setQuality', e); }
      scene.traverse((o) => {
        if (Array.isArray(o.material)) {
          for (const m of o.material) if (m) m.needsUpdate = true;
        } else if (o.material) o.material.needsUpdate = true;
      });
      try { localStorage.setItem('gta_swarm_quality', q); } catch (e) {}
      G.emit('settingsChanged', G.settings);
      G.emit('qualityChanged', { quality: q });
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
    F4: () => G.cycleQuality(),
    F9: (e) => G.setDebug && (e.preventDefault(), G.setDebug(!G.debug)),
    KeyT: () => st.running && !st.paused && !st.cutscene && st.net?.status !== 'online' && G.emit('timeSkipped', { timeOfDay: (st.timeOfDay = (st.timeOfDay + 0.08) % 1) }),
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
  const ORDER = 'cutscene world vehicle player ai story net ui audio'.split(' ');
  for (const n of ORDER) {
    const m = G.modules[n];
    if (!m) console.warn('[main] module missing:', n);
    else try { m.init?.(G); } catch (e) { G.reportError('init:' + n, e); }
  }
  let savedQuality;
  try { savedQuality = localStorage.getItem('gta_swarm_quality'); } catch (e) {}
  if (savedQuality === 'low' || savedQuality === 'mid') G.setQuality(savedQuality);

  // r128 submits each opaque rig group separately for shadows. Merge adjacent
  // depth ranges only, keeping double-sided hair and the color pass separate.
  const draw = ren.renderBufferDirect, rigMaterials = G.charRig?.getMaterials?.(true);
  const span = { start: 0, count: 0 };
  const renderShadows = ren.shadowMap.render;
  let batching = false;
  function standardDepth(m) {
    return m?.isMeshStandardMaterial && m.skinning && !m.transparent && !m.alphaTest && !m.alphaMap &&
      !m.wireframe && !m.morphTargets && !m.displacementMap && !m.clippingPlanes &&
      !m.clipShadows && m.shadowSide == null;
  }
  ren.shadowMap.render = function (...args) {
    const previous = batching;
    batching = !ren.localClippingEnabled && ren.shadowMap.type === T.PCFSoftShadowMap &&
      Array.isArray(rigMaterials) && rigMaterials.every(standardDepth);
    try { return renderShadows.apply(this, args); }
    finally { batching = previous; }
  };
  function joins(a, b) {
    const left = rigMaterials[a.materialIndex], right = rigMaterials[b.materialIndex];
    return a.count % 3 === 0 && b.count % 3 === 0 && a.start + a.count === b.start && left?.visible && right?.visible &&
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
  // Screen effects adapted from guo11223344 GTA-SWARM v8.10 (09d9afc).
  // ---------- v7 screen-space polish: grade, vignette, grain, rain lens, speed lines (DOM overlays, no addons) ----------
  var FX = (function () {
    var host = document.createElement('div'); host.id = 'fx-root';
    function mk(id) { var d = document.createElement('div'); d.id = id; d.className = 'fx'; host.appendChild(d); return d; }
    var grade = mk('fx-grade'), vig = mk('fx-vig'), grain = mk('fx-grain'), speed = mk('fx-speed'), rain = mk('fx-rain'), glare = mk('fx-glare');
    glare.style.cssText = 'opacity:0;mix-blend-mode:screen;background:radial-gradient(circle at var(--gx,50%) var(--gy,30%),rgba(255,236,190,.85) 0,rgba(255,200,120,.38) 9%,rgba(255,160,90,.14) 26%,rgba(255,150,90,0) 55%)';
    var sunV = null;
    // film grain tile
    try {
      var c = document.createElement('canvas'); c.width = c.height = 128; var x = c.getContext('2d'), im = x.createImageData(128, 128);
      for (var i = 0; i < im.data.length; i += 4) { var v = Math.random() * 255 | 0; im.data[i] = im.data[i + 1] = im.data[i + 2] = v; im.data[i + 3] = 255; }
      x.putImageData(im, 0, 0); grain.style.backgroundImage = 'url(' + c.toDataURL('image/png') + ')';
    } catch (e) {}
    // lens raindrops
    for (var k = 0; k < 16; k++) {
      var d = document.createElement('i'); d.className = 'fx-drop';
      var sz = 10 + Math.random() * 26;
      d.style.cssText = 'left:' + (Math.random() * 100).toFixed(1) + '%;top:' + (Math.random() * 100).toFixed(1) + '%;width:' + sz.toFixed(0) + 'px;height:' + (sz * 1.3).toFixed(0) + 'px;animation-delay:-' + (Math.random() * 9).toFixed(1) + 's;animation-duration:' + (6 + Math.random() * 6).toFixed(1) + 's';
      rain.appendChild(d);
    }
    document.body.insertBefore(host, document.getElementById('ui-root'));
    var cur = { a: '', b: 0 }, acc = 0;
    const { lerp } = G.u;
    function update(dt) {
      var q = G.settings.quality, low = q === 'low';
      host.className = low ? 'fx-low' : '';
      var st = G.state, rn = (st.weather && st.weather.rain) || 0;
      var sy = (G.world && G.world.sunDir) ? G.world.sunDir.y : 0.8;
      if (st.interior) { sy = 0.8; rn = 0; }   // v8.1: 室內不套用日夜／雨色調
      // speed streaks
      var veh = st.player && st.player.vehicle, sp = veh ? Math.abs(veh.speed || 0) : 0;
      var tgt = Math.max(0, Math.min(1, (sp - 24) / 34)); if (veh && veh.type === 'boat') tgt *= 0.6;
      cur.b += (tgt - cur.b) * Math.min(1, dt * 4);
      speed.style.opacity = cur.b < 0.02 ? 0 : (cur.b * 0.55).toFixed(3);
      rain.style.opacity = rn > 0.3 && !low ? Math.min(1, (rn - 0.3) * 1.6).toFixed(2) : 0;
      // v8.9 sun glare: soft bloom around the sun when it is in front of the camera (day/dusk only)
      try {
        var sd = G.world && G.world.sunDir, cm = G.camera;
        if (sd && cm && !low && !st.interior && sd.y > -0.02) {
          sunV = sunV || new T.Vector3(); cm.updateMatrixWorld(); sunV.set(cm.position.x + sd.x * 500, cm.position.y + sd.y * 500, cm.position.z + sd.z * 500).project(cm);
          var inFront = sunV.z < 1 && Math.abs(sunV.x) < 1.6 && Math.abs(sunV.y) < 1.6, ga = 0;
          if (inFront) ga = Math.max(0, 1 - Math.hypot(sunV.x, sunV.y) / 1.5) * Math.min(1, sd.y * 5 + 0.25) * (1 - Math.min(1, rn * 1.2)) * 0.8;
          glare.style.setProperty('--gx', ((sunV.x * 0.5 + 0.5) * 100).toFixed(1) + '%'); glare.style.setProperty('--gy', ((0.5 - sunV.y * 0.5) * 100).toFixed(1) + '%');
          glare.style.opacity = ga.toFixed(3);
        } else glare.style.opacity = 0;
      } catch (e) { glare.style.opacity = 0; }
      acc += dt; if (acc < 0.25) return; acc = 0;
      // colour grade by sun elevation: golden/pink at the horizon, cool blue at night, grey in rain
      var dusk = Math.max(0, 1 - Math.abs(sy) / 0.3), night = Math.max(0, Math.min(1, (0.05 - sy) / 0.25));
      var r = 255, g = 236, b = 205;
      r = lerp(r, 255, dusk); g = lerp(g, 120, dusk); b = lerp(b, 40, dusk);
      r = lerp(r, 30, night); g = lerp(g, 50, night); b = lerp(b, 140, night);
      r = lerp(r, 110, rn * 0.7); g = lerp(g, 125, rn * 0.7); b = lerp(b, 145, rn * 0.7);
      var op = 0.16 + dusk * 0.14 + night * 0.18 + rn * 0.1;
      grade.style.background = 'rgb(' + (r | 0) + ',' + (g | 0) + ',' + (b | 0) + ')';
      grade.style.opacity = op.toFixed(2);
      vig.style.opacity = (0.5 + night * 0.25 + rn * 0.1).toFixed(2);
      var f = 'contrast(' + (1.07 + night * 0.04).toFixed(3) + ') saturate(' + (1.12 - rn * 0.25 + dusk * 0.1).toFixed(3) + ')';
      if (low) f = '';
      if (f !== cur.a) cv.style.filter = cur.a = f;
    }
    return { update: update };
  })();

  const duringCutscene = new Set(['cutscene', 'world', 'ui', 'audio']);
  let last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    const rawDt = st.rawDt = G.u.clamp((now - last) / 1000, 0, 0.05);
    const dt = rawDt * (st.timeScale > 0 && st.timeScale <= 1 ? st.timeScale : 1);
    last = now;
    if (st.running && !st.paused && !st.cutscene) st.time += dt;
    for (const n of ORDER) {
      if (st.cutscene && !duringCutscene.has(n)) continue;
      const m = (!st.paused || n === 'ui') && G.modules[n];
      if (!m?.update) continue;
      try { m.update(n === 'cutscene' ? rawDt : dt, G); } catch (e) {
        const t = Date.now();
        if (!m._errT || t - m._errT >= 5000) {
          G.reportError('update:' + n, e, m._errN ? `略過 ${m._errN} 次重複錯誤` : '');
          Object.assign(m, { _errT: t, _errN: 0 });
        } else m._errN = (m._errN || 0) + 1;
      }
    }
    try { G.cutscene?.late?.(rawDt); } catch (e) { G.reportError('cutscene.late', e); }
    try { FX.update(rawDt); } catch (e) { G.reportError('fx', e); }
    inp.mouseDX = inp.mouseDY = 0;
    ren.render(scene, cam);
  }
  requestAnimationFrame(frame);
  const splash = doc.getElementById('boot-splash');
  if (splash) {
    splash.style.opacity = 0;
    setTimeout(() => splash.remove(), 600);
  }
  console.log('[GTA-SWARM] ready');
})();
