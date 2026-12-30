/* js/main.js */
// Orchestrator: wires all swarm modules together (see ARCHITECTURE.md)
(function () {
  var G = window.Game;
  var canvas = document.getElementById('game-canvas');
  var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.physicallyCorrectLights = true;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  var scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87b8e8);
  var camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.1, 900);
  camera.position.set(0, 8, 20);

  G.renderer = renderer; G.scene = scene; G.camera = camera;
  G.input = { keys: {}, mouseDX: 0, mouseDY: 0, mouseDown: false, rightDown: false, locked: false };

  // IMPORTANT: modules may have captured Game.state at load time, so merge defaults into the SAME object.
  var defaults = {
    running: false, time: 0, timeOfDay: 0.35,
    player: { pos: new THREE.Vector3(0, 0, 0), yaw: 0, hp: 100, maxHp: 100, money: 0, wanted: 0, vehicle: null, alive: true },
    vehicles: [], peds: [], cops: []
  };
  Object.keys(defaults).forEach(function (k) { if (G.state[k] === undefined) G.state[k] = defaults[k]; });

  G.addMoney = function (n) { G.state.player.money = Math.max(0, G.state.player.money + n); G.emit('moneyChanged', { money: G.state.player.money }); };
  G.damagePlayer = function (n, src) {
    var p = G.state.player; if (!p.alive || !G.state.running) return;
    p.hp = Math.max(0, p.hp - n);
    G.emit('playerHurt', { amount: n, source: src });
  };
  G.setWanted = function (lvl) {
    lvl = Math.max(0, Math.min(5, Math.round(lvl)));
    if (lvl !== G.state.player.wanted) { G.state.player.wanted = lvl; G.emit('wantedChanged', { level: lvl }); }
  };
  // v2: settings, shadows, pause
  G.settings = { shadows: true, quality: 'high' };
  G.state.paused = false;
  G.state.weather = G.state.weather || { rain: 0 };
  G.state.radio = G.state.radio || { station: 0, name: '' };
  G.state.helis = G.state.helis || [];
  G.pause = function (p) {
    p = !!p; if (G.state.paused === p || !G.state.running) return;
    G.state.paused = p; G.emit('pause', { paused: p });
    if (p && document.exitPointerLock) try { document.exitPointerLock(); } catch (e) {}
  };
  G.setQuality = function (q) {
    G.settings.quality = q; G.settings.shadows = (q === 'high');
    renderer.shadowMap.enabled = G.settings.shadows;
    renderer.setPixelRatio(q === 'high' ? Math.min(window.devicePixelRatio || 1, 2) : 1);
    scene.traverse(function (o) { if (o.material) { var m = Array.isArray(o.material) ? o.material : [o.material]; m.forEach(function (x) { x.needsUpdate = true; }); } });
    G.emit('settingsChanged', G.settings);
  };
  window.addEventListener('keydown', function (e) {
    if (e.repeat) return;
    if (e.code === 'F4') G.setQuality(G.settings.quality === 'high' ? 'low' : 'high');
    if (e.code === 'F9' && G.setDebug) { e.preventDefault(); G.setDebug(!G.debug); }
    if (e.code === 'KeyT' && G.state.running && !G.state.paused && !(G.state.net && G.state.net.status === 'online')) {
      G.state.timeOfDay = (G.state.timeOfDay + 0.08) % 1; G.emit('timeSkipped', { timeOfDay: G.state.timeOfDay });
    }
    if (e.code === 'Escape' || e.code === 'KeyP') G.pause(!G.state.paused);
  });
  G.start = function () {
    if (G.state.running) return;
    G.state.running = true;
    try { canvas.requestPointerLock(); } catch (e) {}
    G.emit('start');
  };

  // input
  window.addEventListener('keydown', function (e) {
    G.input.keys[e.code] = true;
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'F3'].indexOf(e.code) >= 0) e.preventDefault();
  });
  window.addEventListener('keyup', function (e) { G.input.keys[e.code] = false; });
  window.addEventListener('blur', function () { G.input.keys = {}; G.input.mouseDown = false; G.input.rightDown = false; });
  document.addEventListener('pointerlockchange', function () { G.input.locked = document.pointerLockElement === canvas; });
  window.addEventListener('mousemove', function (e) {
    if (G.input.locked || G.input.mouseDown) { G.input.mouseDX += e.movementX || 0; G.input.mouseDY += e.movementY || 0; }
  });
  window.addEventListener('mousedown', function (e) {
    if (e.target !== canvas && e.target.id !== 'ui-root') return;
    if (e.button === 0) G.input.mouseDown = true;
    if (e.button === 2) G.input.rightDown = true;
    if (G.state.running && !G.input.locked) { try { canvas.requestPointerLock(); } catch (err) {} }
  });
  window.addEventListener('mouseup', function (e) {
    if (e.button === 0) G.input.mouseDown = false;
    if (e.button === 2) G.input.rightDown = false;
  });
  window.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  window.addEventListener('resize', function () {
    renderer.setSize(window.innerWidth, window.innerHeight);
    camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix();
  });

  // v4: requestPointerLock() returns a promise in newer browsers; a refused lock is harmless
  window.addEventListener('unhandledrejection', function (e) { if (e.reason && /pointer ?lock/i.test(String(e.reason.message || e.reason))) e.preventDefault(); });
  var ORDER = ['world', 'vehicle', 'player', 'ai', 'story', 'net', 'ui', 'audio'];
  G.state.timeScale = 1;          // v4: weapon wheel slow-motion etc.
  G.state.search = null; G.state.objective = G.state.objective || null;
  G.state.story = G.state.story || { activeMission: null };
  ORDER.forEach(function (n) {
    var m = G.modules[n];
    if (!m) { console.warn('[main] module missing:', n); return; }
    try { m.init && m.init(G); } catch (e) {
      if (G.reportError) G.reportError('init:' + n, e);
      else console.error('[main] init ' + n + ' failed', e);
    }
  });

  var last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    var rawDt = Math.min(0.05, (now - last) / 1000); last = now;
    var ts = G.state.timeScale; if (!(ts > 0 && ts <= 1)) ts = 1;
    var dt = rawDt * ts; G.state.rawDt = rawDt;
    if (G.state.running && !G.state.paused) G.state.time += dt;
    ORDER.forEach(function (n) {
      if (G.state.paused && n !== 'ui') return;
      var m = G.modules[n];
      if (m && m.update) {
        try {
          m.update(dt, G);
        } catch (e) {
          var errNow = Date.now();
          if (!m._errLast || errNow - m._errLast >= 5000) {
            var note = m._errSuppressed ? ('略過 ' + m._errSuppressed + ' 次重複錯誤') : '';
            m._errLast = errNow;
            m._errSuppressed = 0;
            if (G.reportError) G.reportError('update:' + n, e, note);
            else console.error('[main] update ' + n, e, note);
          } else {
            m._errSuppressed = (m._errSuppressed || 0) + 1;
          }
        }
      }
    });
    G.input.mouseDX = 0; G.input.mouseDY = 0;
    renderer.render(scene, camera);
  }
  requestAnimationFrame(frame);
  console.log('[GTA-SWARM] ready');
})();

