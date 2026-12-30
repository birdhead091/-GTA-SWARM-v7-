/* js/audio.js */
(function () {
  'use strict';
  let Game = window.Game;
  if (!Game) {
    window.Game = Game = { modules: {}, state: {}, on: () => {}, emit: () => {} };
  }

  let ctx, master, sfxBus, musicBus, ambBus, ambFx, radioFilter, radioGain, slowLP, noiseBuf, outDest;
  let eng, bike, boat, squeal, siren, amb, wind, rain, heli, zoneBeds, robDrone, musicTimer, G, camV, _nearPos;
  const sg = [], sqPool = [], voiceEnds = [], audioUnsubs = [], MAXV = 26;
  let audioDomBound = false, musicMuted = false, nextNoteTime = 0, step = 0, curStation = 0, STEP = 60 / 112 / 4;
  let camRX = 1, camRZ = 0, _vol = 1, _pan = 0, _d = 0, slowDetune = 0, slowAmt = 0;
  const ZK = ['city', 'suburb', 'beach', 'marina', 'swamp', 'industrial'];
  const zw = { city: 1, suburb: 0, beach: 0, marina: 0, swamp: 0, industrial: 0 };
  let zTarget = 'city', zPoll = 0, zEvT = 4, nightW = 0, clubT = 0, clubStep = 0;
  let sirenPhase = 0, chatterT = 6, thunderCd = 10, blinkT = 0, blinkOn = false;
  let lastHonk = 0, lastWanted = 0, lastMoney = null, lastPhone = null, lastDing = 0;
  let robBeatT = 0, lastAlarm = -99, lastVKind = 'car', slapT = 0;
  let swimDist = 0, swimIdleT = 1, wasInWater = false, hasSwimPos = false, hasStepPos = false, stepDist = 0;
  const swimPos = { x: 0, z: 0 }, stepPos = { x: 0, z: 0 }, tmpPos = { x: 0, z: 0 };
  const EMPTY_ARR = [], EMPTY_OBJ = {}, CLUB_BASS = [45, 45, 41, 43];
  const FLT = { lp: 'lowpass', hp: 'highpass', bp: 'bandpass' };
  const WAV = { sin: 'sine', tri: 'triangle', sq: 'square', saw: 'sawtooth' };
  const min = Math.min, max = Math.max, abs = Math.abs, rand = Math.random;

  // ---------- Pure & WebAudio Helpers ----------
  const fin = (x, d) => (typeof x === 'number' && isFinite(x)) ? x : d;
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const rnd = (a, b) => a + rand() * (b - a);
  const clamp = (v, a, b) => max(a, min(b, v));
  const distXZ = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  const now = () => ctx.currentTime;
  const setP = (p, v, t) => (t != null ? p.setValueAtTime(v, t) : (p.value = v));
  const tryOr = (fn, fb) => {
    try { return fn(); } catch { return fb; }
  };
  const sT = (p, v, tc) => {
    if (p && typeof v === 'number' && isFinite(v)) {
      try { p.setTargetAtTime(v, now(), tc); } catch {}
    }
  };
  const chain = (...nodes) => nodes.reduce((a, b) => {
    if (!b) return a;
    if (a) a.connect(b);
    return b;
  }, null);
  const gain = (v, t) => {
    const g = ctx.createGain();
    if (v != null) setP(g.gain, v, t);
    return g;
  };
  const filt = (type, freq, q, t) => {
    const f = ctx.createBiquadFilter();
    f.type = FLT[type] || type;
    if (freq != null) setP(f.frequency, fin(freq, 1000), t);
    if (q) f.Q.value = q;
    return f;
  };
  const env = (p, v0, v1, t0, t1, exp) => {
    if (v0 != null) p.setValueAtTime(v0, t0);
    if (exp) p.exponentialRampToValueAtTime(max(0.0001, v1), t1);
    else p.linearRampToValueAtTime(v1, t1);
  };
  const adEnv = (g, t, a, pk, dec) => {
    env(g.gain, 0.0001, max(0.0002, fin(pk, 0.1)), t, t + a);
    env(g.gain, null, 0.0001, t + a, t + a + dec, true);
  };
  const asrEnv = (g, t, a, pk, hold, rel) => {
    env(g.gain, 0.0001, pk, t, t + a);
    env(g.gain, pk, 0.0001, hold, rel, true);
  };
  const osc = (type, freq, t0, t1, dest, det) => {
    const o = ctx.createOscillator();
    if (type) o.type = WAV[type] || type;
    if (freq != null) setP(o.frequency, fin(freq, 440), t0);
    if (det) tryOr(() => { o.detune.value = det; });
    if (dest) o.connect(dest);
    o.start(t0 ?? 0);
    if (t1 != null) o.stop(t1);
    return o;
  };
  const makeNoiseBuf = (ac, sec = 2) => {
    const len = Math.floor(ac.sampleRate * sec);
    const b = ac.createBuffer(1, len, ac.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = rand() * 2 - 1;
    return b;
  };
  const noiseSrc = (loop, t0, t1, dest) => {
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf;
    s.loop = !!loop;
    if (dest) s.connect(dest);
    if (t0 != null) s.start(t0, rand());
    if (t1 != null) s.stop(t1);
    return s;
  };
  const mkPan = (p) => {
    if (!ctx.createStereoPanner) return null;
    const sp = ctx.createStereoPanner();
    sp.pan.value = fin(p, 0);
    return sp;
  };
  const makeAM = (rate, depth, base, type = 'sin', t0, t1) => {
    const am = gain(base), lg = gain(depth);
    const lfo = osc(type, rate, t0, t1, lg);
    lg.connect(am.gain);
    return { am, lfo };
  };
  const lfoGain = (r, d, b, ty, t0, t1) => makeAM(r, d, b, ty, t0, t1).am;

  // ---------- Positional & Synthesis Primitives ----------
  function updateCam() {
    try {
      const cam = G?.camera;
      if (cam?.getWorldDirection && window.THREE) {
        if (!camV) camV = new THREE.Vector3();
        cam.getWorldDirection(camV);
        const l = Math.hypot(camV.x, camV.z);
        if (l > 0.001) {
          camRX = -camV.z / l;
          camRZ = camV.x / l;
          return;
        }
      }
      const yaw = fin(G?.state?.player?.yaw, 0);
      camRX = Math.cos(yaw);
      camRZ = -Math.sin(yaw);
    } catch {}
  }
  function place(pos) {
    _vol = 1;
    _pan = 0;
    _d = 0;
    const pp = G?.state?.player?.pos;
    if (pos && pp && isFinite(pos.x) && isFinite(pos.z)) {
      const dx = pos.x - pp.x, dz = pos.z - pp.z, d = Math.hypot(dx, dz);
      _d = d;
      _vol = d > 220 ? 0 : 1 / (1 + d / 18);
      if (d > 0.5) _pan = clamp((dx * camRX + dz * camRZ) / d, -1, 1) * min(1, d / 15);
    }
  }
  function spatial(pos, dur = 0.5, force = false, bus = sfxBus, mul = null) {
    if (!ctx) return null;
    place(pos);
    if (mul != null) _vol *= max(0, fin(mul, 1));
    const t = now();
    for (let i = voiceEnds.length - 1; i >= 0; i--) if (voiceEnds[i] < t) voiceEnds.splice(i, 1);
    if ((_vol < 0.01 && !force) || (!force && voiceEnds.length >= MAXV)) return null;
    voiceEnds.push(t + dur);
    const g = gain(fin(_vol, 0));
    const lp = _d > 35 ? filt('lp', max(1400, 14000 / (1 + _d / 25))) : null;
    chain(g, lp, mkPan(_pan), bus || sfxBus);
    return { node: g, vol: _vol, d: _d };
  }
  const withSpatial = (pos, dur, force, fn) => {
    const sp = spatial(pos, dur, force);
    if (sp) fn(sp.node, now(), sp);
  };
  const noiseAt = (out, t, dur, type, f0, f1, pk, a = 0.002, q) => {
    const f = filt(type, f0, q, t), g = gain();
    if (f1 && f1 !== f0) env(f.frequency, null, max(20, fin(f1, f0)), t, t + dur, true);
    adEnv(g, t, a, pk, dur);
    chain(noiseSrc(false, t, t + dur + 0.05), f, g, out);
  };
  const toneAt = (out, type, f, t, dur, pk, f2, a = 0.005) => {
    const g = gain(), o = osc(type, f, t, t + dur + 0.05, g, slowDetune);
    if (f2) env(o.frequency, null, max(10, f2), t, t + dur, true);
    adEnv(g, t, a, pk, dur);
    g.connect(out);
  };
  const sweepVoice = (out, wav, f0, segs, fltCfg, atk, pk, dec, t, endT, lin) => {
    const o = osc(wav, f0, t, endT), g = gain();
    for (const [freq, dt, exp] of segs) env(o.frequency, null, freq, t, t + dt, exp);
    if (lin) {
      env(g.gain, 0.0001, pk, t, t + atk);
      env(g.gain, null, 0.0001, t + atk, t + dec);
    } else adEnv(g, t, atk, pk, dec);
    chain(o, fltCfg ? filt(...fltCfg) : null, g, out);
  };
  function playLayers(out, t, layers) {
    for (const s of layers) {
      if (s[0] === 'n') noiseAt(out, t + s[1], s[2], s[3], s[4], s[5], s[6], s[7], s[8]);
      else if (s[0] === 't') toneAt(out, s[3], s[4], t + s[1], s[2], s[6], s[5], s[7]);
      else {
        const [, dt, gap, dur, wav, ns, pk, atk, sh = 0, ratio] = s;
        for (let j = 0; j < ns.length; j++) {
          const f = mtof(ns[j] + sh);
          toneAt(out, wav, f, t + dt + j * gap, dur, pk, ratio ? f * ratio : 0, atk);
        }
      }
    }
  }
  const playRecipe = (key, pos, dur, force, bus, mul, delay = 0) => {
    const sp = spatial(pos, dur, force, bus, mul);
    if (sp) playLayers(sp.node, now() + delay, RECIPES[key]);
    return sp;
  };
  const playHorn = (dest, t, freqs, lpF, atk, pk, hold, rel, falloff) => {
    freqs.forEach((f, i) => {
      const g = gain();
      asrEnv(g, t, atk, falloff ? pk / (i + 1) : pk, t + hold, t + hold + rel);
      chain(osc('saw', f, t, t + hold + rel + 0.08), filt('lp', lpF), g, dest);
    });
  };
  const formant = (dest, wav, f0, f1, tt, len, aF, aQ, bF, bQ, atk, pk, det) => {
    const a = filt('bp', aF, aQ), b = filt('bp', bF, bQ), g = gain();
    env(g.gain, 0.0001, pk, tt, tt + atk);
    env(g.gain, null, 0.0001, tt + atk, tt + len, true);
    const o = osc(wav, f0, tt, tt + len + 0.03, null, det);
    env(o.frequency, null, f1, tt, tt + len);
    o.connect(a);
    o.connect(b);
    a.connect(g);
    b.connect(g);
    g.connect(dest);
  };
  const choppedNoise = (dest, t, dur, freq, q, sLo, sHi, prob, aLo, aHi, off = 0) => {
    const g = gain(0.0001, t);
    for (let x = 0; x < dur; x += rnd(sLo, sHi)) {
      g.gain.setValueAtTime(rand() < prob ? rnd(aLo, aHi) : 0.0001, t + off + x);
    }
    g.gain.setValueAtTime(0.0001, t + off + dur);
    chain(noiseSrc(false, t, t + dur + 0.2), filt('bp', freq, q), g, dest);
  };

  // ---------- Declarative SFX & Stinger Recipes ----------
  const RECIPES = {
    punch: [['t', 0, 0.11, 'sin', 130, 45, 0.8, 0.003], ['n', 0, 0.07, 'lp', 1400, 300, 0.45]],
    smg: [['n', 0, 0.1, 'lp', 7000, 700, 0.6], ['n', 0, 0.03, 'hp', 4500, 0, 0.4], ['t', 0, 0.07, 'tri', 320, 90, 0.45, 0.003]],
    shotgun: [
      ['n', 0, 0.45, 'lp', 4500, 150, 1], ['n', 0, 0.12, 'hp', 2500, 0, 0.5],
      ['t', 0, 0.35, 'sin', 140, 35, 1, 0.003], ['t', 0, 0.15, 'tri', 260, 60, 0.5, 0.003],
      ['n', 0.5, 0.04, 'bp', 2600, 2000, 0.25], ['n', 0.62, 0.05, 'bp', 1800, 1400, 0.3]
    ],
    pistol: [['n', 0, 0.18, 'lp', 6000, 400, 0.9], ['n', 0, 0.05, 'hp', 3000, 0, 0.5], ['t', 0, 0.12, 'tri', 220, 50, 0.7, 0.003]],
    flesh: [['n', 0, 0.08, 'lp', 1500, 400, 0.5], ['t', 0, 0.08, 'sin', 140, 60, 0.4, 0.003]],
    explosion: [['n', 0, 1.6, 'lp', 2500, 60, 1, 0.005], ['t', 0, 1, 'sin', 90, 25, 1, 0.003], ['n', 0, 0.6, 'bp', 800, 200, 0.5, 0.01]],
    door: [
      ['t', 0, 0.08, 'sq', 180, 70, 0.5, 0.003], ['n', 0, 0.06, 'bp', 1200, 800, 0.3],
      ['n', 0.09, 0.03, 'bp', 3000, 2500, 0.2, 0.001]
    ],
    thunder: [['n', 0, 0.2, 'hp', 2500, 1500, 0.5], ['n', 0.05, 3.5, 'lp', 900, 50, 1, 0.08], ['t', 0.1, 2.5, 'sin', 55, 28, 0.6, 0.1]],
    wantedClear: [
      ['t', 0, 0.4, 'sin', 784, 0, 0.1, 0.01], ['t', 0.18, 0.6, 'sin', 587, 0, 0.1, 0.01],
      ['t', 0.36, 0.8, 'tri', 392, 0, 0.1, 0.01]
    ],
    ding: [
      ['t', 0, 0.5, 'sin', 1760, 0, 0.08, 0.002], ['t', 0, 0.25, 'sin', 3520, 0, 0.025, 0.002],
      ['t', 0.09, 0.7, 'sin', 2637, 0, 0.08, 0.002], ['t', 0.09, 0.2, 'tri', 5274, 0, 0.015, 0.002]
    ],
    register: [
      ['n', 0, 0.05, 'bp', 1800, 1200, 0.25, 0.001, 3], ['n', 0.07, 0.18, 'lp', 1600, 300, 0.35],
      ['t', 0.2, 0.12, 'sin', 160, 70, 0.4, 0.002], ['t', 0.22, 0.9, 'sin', 2637, 0, 0.12, 0.002],
      ['t', 0.22, 0.7, 'sin', 3520, 0, 0.06, 0.002], ['t', 0.22, 0.5, 'sin', 5274, 0, 0.04, 0.002]
    ],
    splashBig: [['n', 0, 0.7, 'lp', 3000, 250, 0.6, 0.005], ['t', 0, 0.3, 'sin', 140, 45, 0.4, 0.003]],
    mission: [
      ['m', 0, 0.13, 0.2, 'sq', [67, 72, 76, 79], 0.11, 0.005], ['m', 0, 0.13, 0.25, 'tri', [67, 72, 76, 79], 0.12, 0.005, -12],
      ['m', 0.56, 0, 1, 'saw', [72, 76, 79, 84], 0.06, 0.01], ['m', 0.56, 0, 1, 'tri', [72, 76, 79, 84], 0.08, 0.01, -12],
      ['n', 0.56, 0.4, 'hp', 6000, 0, 0.08, 0.005]
    ],
    died: [
      ['t', 0, 1.2, 'saw', 300, 40, 0.5, 0.003],
      ['m', 0.2, 0.45, 0.9, 'tri', [64, 60, 57], 0.14, 0.02, 0, 0.97],
      ['n', 0, 0.8, 'lp', 1200, 80, 0.3, 0.005]
    ],
    failed: [
      ['t', 0, 0.9, 'saw', 220, 70, 0.18, 0.01], ['m', 0, 0, 0.5, 'tri', [62, 65, 69], 0.07, 0.01],
      ['m', 0.32, 0, 0.5, 'tri', [58, 62, 65], 0.07, 0.01], ['m', 0.64, 0, 1.4, 'tri', [57, 60, 64], 0.07, 0.01],
      ['t', 0.64, 1.2, 'sin', 70, 32, 0.6, 0.005], ['n', 0.64, 0.9, 'lp', 1500, 80, 0.25, 0.005]
    ],
    saved: [
      ['m', 0, 0.11, 0.7, 'sin', [76, 79, 83, 88], 0.08, 0.004],
      ['m', 0, 0.11, 0.25, 'tri', [76, 79, 83, 88], 0.02, 0.004, 12],
      ['m', 0.44, 0, 1.2, 'tri', [64, 71, 76], 0.04, 0.08]
    ]
  };

  function weaponKind(e) {
    let w = e?.weapon;
    if (w && typeof w === 'object') w = w.id || w.name;
    w = String(w || G?.player?.weapon?.id || G?.player?.weapon?.name || 'pistol').toLowerCase();
    return /fist|punch|melee/.test(w) ? 'punch' : /smg|uzi|rifle/.test(w) ? 'smg' : w.includes('shot') ? 'shotgun' : 'pistol';
  }
  const sfxShoot = (e) => {
    const k = weaponKind(e), sp = playRecipe(k, e?.pos, k === 'shotgun' ? 1 : 0.4, k === 'shotgun');
    if (!sp) return;
    if (k === 'punch' && rand() < 0.5) noiseAt(sp.node, now() + 0.02, 0.05, 'bp', 2200, 1200, 0.15);
    else if (k === 'pistol' && rand() < 0.6) toneAt(sp.node, 'sin', 3900 + rand() * 900, now() + 0.28, 0.06, 0.05);
  };
  const sfxHit = (e) => {
    if (e?.target?.takeHit || e?.target?.state) return playRecipe('flesh', e.pos, 0.3);
    withSpatial(e?.pos, 0.3, false, (o, t) => {
      const f = 1800 + rand() * 1500;
      noiseAt(o, t, 0.04, 'bp', 3000, 2000, 0.3);
      toneAt(o, 'sin', f, t + 0.01, 0.3, 0.12, f * 0.55, 0.002);
      if (rand() < 0.4) toneAt(o, 'sin', f * 1.3, t + 0.12, 0.2, 0.05, f * 0.8, 0.002);
    });
  };
  const sfxGlass = (e) => withSpatial(e?.pos, 0.8, false, (o, t) => {
    noiseAt(o, t, 0.12, 'hp', 4500, 3000, 0.5, 0.001);
    for (let i = 0; i < 7; i++) {
      const tt = t + 0.02 + rand() * 0.35;
      noiseAt(o, tt, 0.04, 'hp', 5500 + rand() * 3000, 4000, 0.18, 0.001);
      toneAt(o, 'sin', 3000 + rand() * 4000, tt, 0.08, 0.05, 0, 0.001);
    }
  });
  const sfxCrash = (e) => withSpatial(e?.vehicle?.pos, 1, false, (o, t) => {
    const k = min(1, abs(fin(e?.speed, 10)) / 30);
    noiseAt(o, t, 0.25 + 0.3 * k, 'lp', 3500, 200, 0.4 + 0.6 * k);
    toneAt(o, 'sin', 140, t, 0.25, 0.5 + 0.5 * k, 40, 0.003);
    if (k > 0.3) noiseAt(o, t, 0.3, 'hp', 5000, 2500, 0.25 * k, 0.01);
    if (k > 0.4) sfxGlass({ pos: e?.vehicle?.pos });
  });
  const sfxExplosion = (e) => {
    const sp = playRecipe('explosion', e?.pos, 2, true);
    if (sp && sp.d < 120) sfxGlass({ pos: e?.pos });
  };
  const sfxCash = (up) => withSpatial(null, 0.5, true, (o, t) => {
    (up === false ? [440, 330] : [1318.5, 1760]).forEach((f, i) => {
      toneAt(o, 'sq', f, t + i * 0.07, 0.18, 0.1);
      toneAt(o, 'sin', f * 2, t + i * 0.07, 0.25, 0.05);
    });
  });
  const sfxScream = (e) => withSpatial(e?.ped?.pos, 0.6, false, (o, t, sp) => {
    if (sp.vol < 0.02) return;
    const f = 500 + rand() * 300;
    sweepVoice(o, 'saw', f, [[f * 0.6, 0.4]], null, 0.02, 0.15, 0.4, t, t + 0.5);
  });
  const sfxHonk = (e) => {
    if (!ctx || now() - lastHonk < 0.15) return;
    withSpatial(e?.pos, 0.6, false, (o, t, sp) => {
      lastHonk = t;
      const pm = 1 - min(0.12, fin(sp.d, 0) / 1800);
      playHorn(o, t, [392 * pm, 494 * pm], 1800, 0.012, 0.16, 0.32 + rand() * 0.12, 0.04);
    });
  };
  const sfxTick = (on) => withSpatial(null, 0.1, false, (o, t) => {
    noiseAt(o, t, 0.02, 'bp', on ? 3200 : 2400, on ? 2800 : 2000, 0.16, 0.001, 4);
    toneAt(o, 'sq', on ? 1500 : 1100, t, 0.015, 0.03, 0, 0.001);
  });
  const sfxChatter = () => withSpatial(null, 1.6, false, (o, t) => {
    const dur = 0.5 + rand() * 0.9;
    choppedNoise(o, t, dur, 1500 + rand() * 700, 1.4, 0.07, 0.15, 0.8, 0.05, 0.11, 0.05);
    toneAt(o, 'sq', 1100, t, 0.07, 0.04, 0, 0.003);
    toneAt(o, 'sq', 1100, t + dur + 0.1, 0.07, 0.04, 0, 0.003);
  });
  const stingMission = () => {
    if (!ctx) return;
    playLayers(sfxBus, now() + 0.02, RECIPES.mission);
    setTimeout(() => tryOr(() => sfxCash(true)), 900);
  };
  const stingBusted = () => {
    if (!ctx) return;
    const t = now() + 0.02;
    sweepVoice(sfxBus, 'saw', 420, [[900, 0.35], [420, 0.7], [900, 1.05]], ['lp', 2000], 0.02, 0.18, 1.1, t, t + 1.3);
    toneAt(sfxBus, 'sin', 110, t, 0.5, 0.7, 40);
    toneAt(sfxBus, 'tri', mtof(57), t + 1.1, 0.9, 0.12, mtof(50), 0.02);
  };
  const stingWanted = (e) => {
    if (!ctx) return;
    const lv = fin(e?.level, 0), t = now() + 0.01;
    if (lv > lastWanted) {
      for (let i = 0, n = clamp(lv, 1, 3); i < n; i++) {
        toneAt(sfxBus, 'sq', 880, t + i * 0.2, 0.08, 0.09, 0, 0.004);
        toneAt(sfxBus, 'sq', 1175, t + i * 0.2 + 0.09, 0.08, 0.09, 0, 0.004);
      }
    } else if (lv === 0 && lastWanted > 0) playLayers(sfxBus, t, RECIPES.wantedClear);
    lastWanted = lv;
  };
  const sfxPhone = (open) => withSpatial(null, 0.3, true, (o, t) => {
    toneAt(o, 'sin', open ? 1046.5 : 1568, t, 0.07, 0.09, 0, 0.003);
    toneAt(o, 'sin', open ? 1568 : 1046.5, t + 0.07, 0.1, 0.09, 0, 0.003);
    noiseAt(o, t, 0.02, 'hp', 5000, 0, 0.05, 0.001);
  });
  const sfxDing = () => {
    if (!ctx || now() - lastDing < 0.45) return;
    lastDing = now();
    playRecipe('ding', null, 0.9, true);
  };
  function speakerPitch(sp) {
    const s = String(sp || '').toLowerCase();
    if (/lucia|luna|\u9732\u5a1c/.test(s)) return 290;
    if (/jason|jace|\u5091\u65af/.test(s)) return 150;
    if (!s) return 210;
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 1000;
    return 130 + (h % 230);
  }
  function sfxBabble(e) {
    if (!ctx) return;
    let who = e && (e.speaker || e.speakerName || e.who || e.name || e.character || e.from);
    if (who && typeof who === 'object') who = who.id || who.name;
    const text = String((e && (e.text || e.line || e.msg)) || 'hello there');
    const n = clamp(Math.round(text.length / (/[\u3000-\u9fff]/.test(text) ? 2 : 4)), 3, 14);
    withSpatial(null, n * 0.12 + 0.2, true, (o, t) => {
      for (let k = 0, f0 = speakerPitch(who), tt = t + 0.03; k < n; k++) {
        const len = rnd(0.05, 0.09);
        const f = f0 * rnd(0.88, 1.3) * (k === n - 1 && text.includes('?') ? 1.25 : 1);
        const wav = k % 3 === 0 ? 'sq' : 'tri';
        formant(o, wav, f, f * rnd(0.9, 1.12), tt, len, rnd(450, 900), 4, rnd(1100, 2500), 5, 0.012, 0.11, slowDetune);
        tt += len + rnd(0.015, 0.05) + (rand() < 0.12 ? 0.08 : 0);
      }
    });
  }
  const sfxRegister = (e) => {
    const sp = playRecipe('register', e?.pos, 1.2, true);
    if (!sp) return;
    for (let i = 0, t = now(); i < 5; i++) {
      toneAt(sp.node, 'sin', rnd(4200, 7000), t + 0.35 + i * rnd(0.03, 0.07), 0.07, 0.03, 0, 0.001);
    }
  };
  const sfxAlarm = (pos) => {
    if (!ctx || now() - lastAlarm < 6) return;
    withSpatial(pos, 5.5, true, (o, t) => {
      lastAlarm = t;
      const bp = filt('bp', 2800, 2), g = gain();
      asrEnv(g, t, 0.03, 0.09, t + 5, t + 5.4);
      osc('sq', 2450, t, t + 5.5, bp);
      osc('sq', 3380, t, t + 5.5, bp);
      chain(bp, lfoGain(19, 0.5, 0.5, 'sq', t, t + 5.5), g, o);
    });
  };
  const sfxSwitch = () => withSpatial(null, 1.6, true, (o, t) => {
    const f = filt('bp', 250, 2.5, t), g = gain();
    env(f.frequency, null, 3500, t, t + 0.45, true);
    env(f.frequency, null, 180, t + 0.45, t + 1, true);
    env(g.gain, 0.0001, 0.45, t, t + 0.4);
    env(g.gain, null, 0.0001, t + 0.4, t + 1.05, true);
    chain(noiseSrc(false, t, t + 1.1), f, g, o);
    toneAt(o, 'sin', 300, t, 0.45, 0.06, 1200, 0.2);
    toneAt(o, 'sin', 110, t + 0.95, 0.5, 0.7, 38, 0.004);
    noiseAt(o, t + 0.95, 0.25, 'lp', 1200, 100, 0.25, 0.003);
  });
  const robActive = () => {
    const r = Game.state?.robbery;
    return !!(r && (typeof r !== 'object' || r.active !== false));
  };
  const robPos = () => {
    const r = Game.state?.robbery;
    const s = (r && typeof r === 'object') ? (r.pos || r.shop?.door || r.shop?.counter || r.door) : null;
    return (s && isFinite(s.x) && isFinite(s.z)) ? s : null;
  };

  // ---------- Zone Ambience One-Shots & Water ----------
  function aroundPos(r0, r1) {
    const pp = Game.state?.player?.pos;
    if (!pp) return null;
    const a = rand() * Math.PI * 2, r = rnd(r0, r1);
    tmpPos.x = pp.x + Math.cos(a) * r;
    tmpPos.z = pp.z + Math.sin(a) * r;
    return tmpPos;
  }
  const withAmb = (r0, r1, dur, mul, fn) => {
    const sp = spatial(aroundPos(r0, r1), dur, false, ambFx, mul);
    if (sp) fn(sp.node, now());
  };
  const zGull = (mul) => withAmb(15, 50, 1.4, mul, (o, t) => {
    for (let i = 0, n = 2 + (rand() * 3 | 0), f0 = rnd(1500, 2100); i < n; i++) {
      const tt = t + i * rnd(0.22, 0.34);
      sweepVoice(o, 'saw', f0 * 0.8, [[f0 * 1.15, 0.05], [f0 * 0.6, 0.22, true]], ['bp', f0 * 1.2, 3], 0.02, 0.12, 0.2, tt, tt + 0.3);
    }
  });
  const zCreak = (mul) => withAmb(6, 25, 1, mul, (out, t) => {
    const d = rnd(0.4, 0.8), g = gain(), o = osc('saw', rnd(70, 110), t, t + d + 0.05);
    env(o.frequency, null, rnd(110, 160), t, t + d);
    chain(osc('sin', rnd(25, 40), t, t + d + 0.05), gain(25), o.frequency);
    adEnv(g, t, d * 0.4, 0.12, d * 0.6);
    chain(o, filt('bp', rnd(500, 900), 5), g, out);
  });
  const zBoatHorn = (mul) => withAmb(60, 160, 2.2, mul, (o, t) => {
    playHorn(o, t, [98, 147, 196], 700, 0.15, 0.12, rnd(1, 1.8), 0.4, true);
  });
  const zFrog = (mul) => withAmb(8, 35, 1.2, mul, (o, t) => {
    for (let i = 0, n = 3 + (rand() * 5 | 0), f = rnd(95, 170), gap = rnd(0.11, 0.2); i < n; i++) {
      sweepVoice(o, 'sq', f, [[f * 0.82, 0.08]], ['lp', 750, 6], 0.01, 0.16, 0.08, t + i * gap, t + i * gap + 0.12);
    }
  });
  const zGator = (mul) => withAmb(15, 45, 2, mul, (out, t) => {
    const d = rnd(1, 1.6), lp = filt('lp', 220, 3), g = gain(), o = osc('saw', 48, t, t + d + 0.4);
    env(o.frequency, null, 36, t, t + d);
    chain(o, gain(0.35), lp);
    noiseSrc(false, t, t + d + 0.4, lp);
    adEnv(g, t, 0.3, 0.7, d);
    chain(lp, lfoGain(rnd(8, 13), 0.5, 0.5, 'sin', t, t + d + 0.4), g, out);
  });
  const zBird = (mul) => withAmb(10, 40, 1, mul, (o, t) => {
    for (let i = 0, n = 3 + (rand() * 5 | 0), f = rnd(2600, 4200); i < n; i++) {
      toneAt(o, 'sin', f * rnd(0.85, 1.1), t + i * rnd(0.07, 0.13), 0.06, 0.06, f * rnd(1.2, 1.5), 0.004);
    }
  });
  const zClang = (mul) => withAmb(30, 90, 1.6, mul, (o, t) => {
    const f = rnd(180, 420);
    noiseAt(o, t, 0.08, 'bp', 2500, 1500, 0.4, 0.001, 2);
    [1, 2.76, 5.4, 8.93].forEach((r, i) => toneAt(o, 'sin', f * r, t, 1.4 - i * 0.25, 0.18 / (i + 1), 0, 0.001));
    if (rand() < 0.5) noiseAt(o, t + 0.4, 0.3, 'lp', 600, 120, 0.3, 0.01);
  });
  const SIREN_SEGS = [[980, 0.5], [650, 1.06], [980, 1.56], [650, 2.12], [980, 2.62], [650, 3.18]];
  const zSiren = (mul) => withAmb(150, 210, 3.5, mul, (o, t) => {
    sweepVoice(o, 'tri', 650, SIREN_SEGS, ['lp', 1400], 1, 0.35, 3.2, t, t + 3.25, true);
  });
  const zCrowd = (mul) => withAmb(8, 25, 2, mul, (o, t) => {
    for (let v = 0, d = rnd(1.2, 2); v < 3; v++) {
      choppedNoise(o, t, d, rnd(500, 1400), 3, 0.08, 0.16, 0.7, 0.04, 0.12);
    }
  });
  function zClubKick(mul, bass) {
    const pp = Game.state?.player?.pos;
    if (!pp) return;
    tmpPos.x = pp.x + 45;
    tmpPos.z = pp.z + 35;
    const sp = spatial(tmpPos, 0.3, false, ambFx, mul * 2.2);
    if (!sp) return;
    const t = now() + 0.01, lp = filt('lp', 180);
    lp.connect(sp.node);
    toneAt(lp, 'sin', 110, t, 0.22, 0.9, 42, 0.003);
    if (bass) toneAt(lp, 'tri', bass, t + 0.01, 0.35, 0.35, 0, 0.01);
  }
  function sfxSplash(big, mul) {
    const sp = spatial(null, big ? 1.2 : 0.5, !!big, sfxBus, mul);
    if (!sp) return;
    const t = now();
    if (big) playLayers(sp.node, t, RECIPES.splashBig);
    else {
      noiseAt(sp.node, t, 0.22, 'bp', rnd(900, 1400), 350, 0.3, 0.02, 1.2);
      noiseAt(sp.node, t + 0.12, 0.18, 'lp', 1800, 400, 0.18, 0.02);
    }
    for (let i = 0, n = big ? 7 : 3; i < n; i++) {
      const f = rnd(400, 1100);
      toneAt(sp.node, 'sin', f, t + 0.05 + rand() * (big ? 0.6 : 0.3), 0.05, 0.04, f * 1.6, 0.003);
    }
  }
  const sfxSlap = (k) => {
    const sp = spatial(null, 0.4, false, sfxBus, 0.4 + 0.6 * k);
    if (!sp) return;
    noiseAt(sp.node, now(), 0.12 + 0.1 * k, 'lp', 900 + 900 * k, 200, 0.25 + 0.3 * k, 0.004);
    toneAt(sp.node, 'sin', 85, now(), 0.12, 0.25 * k + 0.08, 42, 0.003);
  };

  // ---------- Continuous Builders & Declarative Zone Beds ----------
  const noiseChain = (flt, freq, q, gVal, dest, usePan) => {
    const f = filt(flt, freq, q), g = gain(gVal), p = usePan ? mkPan(0) : null;
    chain(noiseSrc(true, 0), f, g, p, dest);
    return { f, g, p };
  };
  const motorSynth = (t1, f1, t2, f2, g2v, fType, fFreq, fQ, amCfg, extraFlt) => {
    const f = filt(fType, fFreq, fQ), o1 = osc(t1, f1, null, null, f), o2 = osc(t2, f2);
    chain(o2, gain(g2v), f);
    const am = amCfg ? makeAM(...amCfg) : null, g = gain(0);
    chain(f, extraFlt ? filt(...extraFlt) : null, am?.am, g, sfxBus);
    return { o1, o2, f, lfo: am?.lfo, g };
  };
  function buildCoreContinuous() {
    eng = motorSynth('saw', 50, 'sq', 25, 0.5, 'lp', 400, 2);
    squeal = noiseChain('bp', 1800, 8, 0, sfxBus);
    for (let i = 0; i < 3; i++) {
      sqPool.push(Object.assign(noiseChain('bp', 1600 + i * 230, 9, 0, sfxBus, true), { score: 0, pan: 0 }));
    }
    const sg0 = gain(0), so = osc('sq', 700);
    chain(so, filt('lp', 2200), sg0, sfxBus);
    siren = { o: so, g: sg0 };
    const a1 = noiseChain('lp', 500, 0, 0.35, ambBus), a2 = noiseChain('bp', 2500, 0.7, 0.05, ambBus);
    amb = { f: a1.f, g: a1.g, g2: a2.g };
    wind = noiseChain('bp', 600, 0.6, 0, ambBus);
    const lr = filt('lp', 7000), gr = gain(0);
    chain(noiseSrc(true, 0), filt('hp', 700), lr, gr, ambBus);
    rain = { lp: lr, g: gr };
    const hAM = makeAM(11, 0.5, 0.5, 'tri'), hg = gain(0), hp = mkPan(0);
    chain(noiseSrc(true, 0), filt('lp', 320, 1), hAM.am);
    chain(osc('sin', 62), gain(0.35), hAM.am);
    chain(hAM.am, hg, hp, sfxBus);
    heli = { g: hg, p: hp, lfo: hAM.lfo };
  }
  function buildBoat() {
    const m = motorSynth('saw', 55, 'tri', 110, 0.6, 'lp', 500, 3, [14, 0.35, 0.65, 'sin']);
    const wl = filt('lp', 900), wg = gain(0);
    chain(noiseSrc(true, 0), filt('hp', 120), wl, wg, sfxBus);
    return { o1: m.o1, o2: m.o2, lp: m.f, lfo: m.lfo, g: m.g, wl, wg };
  }
  const ZONE_BED_SPEC = {
    beach: [{ flt: ['lp', 650], lfos: [[0.11, 0.45, 0.55]] }, { flt: ['hp', 2500], lfos: [[0.11, 0.18, 0.18]] }],
    marina: [{ flt: ['bp', 380, 1.4], lfos: [[0.65, 0.35, 0.4], [0.37, 0.3, 0.6]] }],
    swamp: [{ flt: ['bp', 5600, 7], lfos: [[42, 0.5, 0.5, 'saw'], [0.09, 0.4, 0.6]], g: 1.6 }, { flt: ['lp', 300], g: 0.3 }],
    industrial: [{ oscs: [['saw', 50], ['sin', 100.6]], flt: ['lp', 260], lfos: [[1.7, 0.25, 0.5]], g: 0.35 }, { flt: ['bp', 160, 0.8] }],
    night: [
      { oscs: [['sin', 4300]], lfos: [[21, 0.5, 0.5, 'sq'], [1.1, 0.5, 0.5, 'sq']], g: 0.18 },
      { oscs: [['sin', 4900]], lfos: [[17, 0.5, 0.5, 'sq'], [0.8, 0.5, 0.5, 'sq']], g: 0.18 }
    ]
  };
  function buildZones() {
    const Z = {};
    for (const [key, layers] of Object.entries(ZONE_BED_SPEC)) {
      const bed = Z[key] = gain(0);
      bed.connect(ambBus);
      for (const cfg of layers) {
        let head = cfg.flt ? filt(...cfg.flt) : null, tail = head;
        for (const lf of cfg.lfos || EMPTY_ARR) {
          const am = lfoGain(...lf);
          if (tail) tail.connect(am);
          else head = am;
          tail = am;
        }
        chain(tail, cfg.g != null ? gain(cfg.g) : null, bed);
        if (cfg.oscs) cfg.oscs.forEach(([w, f]) => osc(w, f, null, null, head));
        else noiseSrc(true, 0, null, head);
      }
    }
    return Z;
  }
  function buildRobbery() {
    const lp = filt('lp', 240, 4), g = gain(0), tg = lfoGain(5.5, 0.5, 0.5);
    osc('saw', 55, null, null, lp);
    osc('saw', 55.7, null, null, lp);
    osc('sin', mtof(70), null, null, tg);
    osc('sin', mtof(71), null, null, tg);
    chain(lp, g, sfxBus);
    chain(tg, gain(0.08), g);
    return { g, lp };
  }

  // ---------- Vehicle, Zone, Swim & Continuous Update ----------
  const ZONE_MATCH = [
    [/beach|ocean|sand/, 'beach'], [/marina|harbo|port|dock/, 'marina'],
    [/swamp|glade|bayou|marsh/, 'swamp'], [/indust|factory|yard/, 'industrial'], [/suburb|keys|resid/, 'suburb']
  ];
  // [maxS, gears, idleR, idleB, idleT, rpmB, rpmS, fB, fR, fG, o2M, lfoM, fltB, fltR, gB, gT, gS, tcF, tcFlt, tcG]
  const MOTOR_CFG = {
    car: [45, 4, 0.05, 0.15, 0.15, 0.25, 0.75, 38, 70, 4, 0.5, 0, 300, 900, 0.10, 0.08, 0.05, 0.06, 0.08, 0.1],
    bike: [50, 6, 0.04, 0.12, 0.30, 0.20, 0.80, 70, 190, 6, 2.01, 0.5, 700, 1800, 0.08, 0.09, 0.04, 0.04, 0.06, 0.08]
  };
  const RADIO_LEVEL = { convertible: 1.3, bike: 0.6, boat: 0.9, car: 1 };
  const WIND_MUL = { convertible: 1.9, bike: 2.3, boat: 1.4, car: 1 };

  function vKind(v) {
    if (!v) return 'none';
    const ty = String(v.type || '').toLowerCase();
    try { if (Game.vehicle?.isBoat?.(v.type)) return 'boat'; } catch {}
    if (v.isBoat || /boat|jetski|dinghy|speeder/.test(ty)) return 'boat';
    try { if (Game.vehicle?.isBike?.(v.type)) return 'bike'; } catch {}
    if (v.isBike || /bike|moto|scooter|chopper/.test(ty)) return 'bike';
    return (/convert|cabrio/.test(ty) || v.convertible || v.openTop) ? 'convertible' : 'car';
  }
  function zoneKeyOf(z) {
    if (!z) return null;
    const t = String(z.type || '').toLowerCase();
    if (Object.prototype.hasOwnProperty.call(zw, t)) return t;
    const id = (String(z.id || '') + ' ' + String(z.name || '')).toLowerCase();
    for (let i = 0; i < ZONE_MATCH.length; i++) if (ZONE_MATCH[i][0].test(id)) return ZONE_MATCH[i][1];
    return 'city';
  }
  function inWaterAt(x, z) {
    try { return !!Game.world?.isWater?.(x, z); } catch { return false; }
  }
  function nearest(list, ppos, copOnly) {
    let best = 9999;
    _nearPos = null;
    if (!list || !ppos) return best;
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      if (!it || it.dead || (copOnly && !it.isCop)) continue;
      const pos = it.pos || (!copOnly && it.mesh?.position);
      if (!pos) continue;
      const d = distXZ(pos, ppos);
      if (d < best) {
        best = d;
        _nearPos = pos;
      }
    }
    return best;
  }
  function updateMotor(node, c, active, spd, thr, pm, gainMul) {
    if (!node) return;
    if (!active) return sT(node.g.gain, 0, 0.1);
    const r = min(1.3, spd / c[0]), gp = r * c[1], gear = Math.floor(gp);
    const rpm = r < c[2] ? c[3] + c[4] * thr : min(1, c[5] + (gp - gear) * c[6]);
    const base = (c[7] + rpm * c[8] + gear * c[9]) * pm;
    sT(node.o1.frequency, base, c[17]);
    sT(node.o2.frequency, base * c[10], c[17]);
    if (c[11]) sT(node.lfo.frequency, base * c[11], c[17]);
    sT(node.f.frequency, c[12] + rpm * c[13], c[18]);
    sT(node.g.gain, (c[14] + c[15] * thr + c[16] * r) * gainMul, c[19]);
  }
  function triggerZoneEvent(zk, mul, day, v) {
    const r = rand();
    if (zk === 'beach') {
      if (day > 0.5 || r < 0.3) zGull(mul);
    } else if (zk === 'marina') {
      if (r < 0.45) zCreak(mul);
      else if (r < 0.7) zBoatHorn(mul * 0.8);
      else zGull(mul * 0.7);
    } else if (zk === 'swamp') {
      if (r < 0.35 + 0.3 * nightW) zFrog(mul);
      else if (r < 0.75) (day > 0.5 ? zBird : zFrog)(mul);
      else if (r < 0.88) zGator(mul);
    } else if (zk === 'industrial') {
      if (r < 0.7) zClang(mul);
      else zSiren(mul * 0.6);
    } else if (zk === 'suburb') {
      if (day > 0.5 && r < 0.6) zBird(mul * 0.7);
      else if (r < 0.75) zCrowd(mul * 0.4);
    } else {
      if (r < 0.3) zSiren(mul);
      else if (r < 0.65) zCrowd(mul * (v ? 0.4 : 1));
      else if (r < 0.8) sfxHonk({ pos: aroundPos(40, 90) });
      else if (day > 0.6 && !v) zBird(mul * 0.4);
    }
    if (nightW > 0.5 && zk !== 'city' && rand() < 0.15) zFrog(mul * 0.6);
  }
  function updateZones(dt, v, day) {
    const st = Game.state, pp = st.player?.pos;
    if ((zPoll -= dt) <= 0 && pp) {
      zPoll = 0.3;
      let key = null;
      try { key = zoneKeyOf(Game.world?.zoneAt?.(pp.x, pp.z)); } catch {}
      zTarget = key || (inWaterAt(pp.x, pp.z) ? 'beach' : 'city');
    }
    const k = min(1, dt / 1.6);
    for (let i = 0; i < ZK.length; i++) zw[ZK[i]] += ((ZK[i] === zTarget ? 1 : 0) - zw[ZK[i]]) * k;
    const sun = Math.sin((st.timeOfDay != null ? fin(st.timeOfDay, 0.4) : 0.4) * Math.PI * 2 - Math.PI / 2);
    nightW += (clamp((0.1 - sun) * 2.5, 0, 1) - nightW) * min(1, dt / 3);
    const inside = !v ? 1 : (lastVKind === 'convertible' || lastVKind === 'bike' || lastVKind === 'boat' ? 0.85 : 0.45);
    sT(zoneBeds.beach.gain, zw.beach * 1.1 * inside, 0.4);
    sT(zoneBeds.marina.gain, zw.marina * 0.9 * inside, 0.4);
    sT(zoneBeds.swamp.gain, zw.swamp * (0.35 + 0.65 * day) * 0.8 * inside, 0.4);
    sT(zoneBeds.industrial.gain, zw.industrial * 0.9 * inside, 0.4);
    sT(zoneBeds.night.gain, nightW * (1 - 0.75 * zw.city - 0.5 * zw.industrial) * 0.5 * inside, 0.6);
    if (st.paused) return;
    if (zw.beach > 0.15 && (clubT -= dt) <= 0) {
      clubT = clubT + 60 / 124 < 0 ? 60 / 124 : clubT + 60 / 124;
      zClubKick(zw.beach * (0.12 + 0.18 * nightW) * inside, clubStep % 2 ? mtof(CLUB_BASS[(clubStep >> 2) % 4]) : 0);
      clubStep++;
    }
    if ((zEvT -= dt) <= 0) {
      zEvT = rnd(2.5, 6.5);
      triggerZoneEvent(zTarget, max(0.2, zw[zTarget]) * inside * 0.8, day, v);
    }
  }
  function updateSwim(dt, v) {
    const p = Game.state.player;
    const swim = !!(!v && p?.pos && (p.swimming || p.inWater || inWaterAt(p.pos.x, p.pos.z)));
    if (swim && !wasInWater && p.alive !== false) sfxSplash(true, 1);
    wasInWater = swim;
    if (!swim) {
      hasSwimPos = false;
      swimDist = 0;
      return false;
    }
    if (hasSwimPos) {
      const d = distXZ(p.pos, swimPos);
      if (d < 3 && (swimDist += d) > 1.7) {
        swimDist = 0;
        sfxSplash(false, 0.9);
        swimIdleT = 1.5;
      }
    }
    swimPos.x = p.pos.x;
    swimPos.z = p.pos.z;
    hasSwimPos = true;
    if ((swimIdleT -= dt) <= 0) {
      swimIdleT = rnd(1.4, 2.6);
      sfxSplash(false, 0.3);
    }
    return true;
  }
  function updateContinuous(dt) {
    const st = Game.state, p = st.player, t = now();
    const v = p?.vehicle && !p.vehicle.dead ? p.vehicle : null;
    const spd = v ? abs(fin(v.speed, 0)) : 0, vk = vKind(v), pm = 1 - 0.18 * slowAmt;
    const thr = v?.control ? abs(fin(v.control.throttle, 0)) : 0;
    lastVKind = vk;

    updateMotor(eng, MOTOR_CFG.car, !!(v && (vk === 'car' || vk === 'convertible')), spd, thr, pm, vk === 'convertible' ? 1.15 : 1);
    updateMotor(bike, MOTOR_CFG.bike, !!(v && vk === 'bike'), spd, thr, pm, 1);
    if (boat) {
      if (v && vk === 'boat') {
        const rbo = min(1.2, spd / 30), bo = (48 + rbo * 60 + thr * 18) * pm;
        sT(boat.o1.frequency, bo, 0.12);
        sT(boat.o2.frequency, bo * 2, 0.12);
        sT(boat.lfo.frequency, 9 + rbo * 22 + thr * 6, 0.12);
        sT(boat.lp.frequency, 350 + rbo * 900 + thr * 300, 0.12);
        sT(boat.g.gain, 0.09 + 0.08 * thr + 0.05 * rbo, 0.15);
        sT(boat.wl.frequency, 500 + rbo * 2500, 0.2);
        sT(boat.wg.gain, 0.04 + 0.3 * rbo, 0.2);
        if ((slapT -= dt) <= 0 && !st.paused) {
          const cl = min(1, rbo);
          slapT = (0.95 - 0.7 * cl) * rnd(0.7, 1.3);
          sfxSlap(cl);
          if (rbo > 0.5 && rand() < 0.15) sfxSplash(false, 0.5 * rbo);
        }
      } else {
        sT(boat.g.gain, 0, 0.15);
        sT(boat.wg.gain, 0, 0.3);
        slapT = 0.3;
      }
    }

    let sq = 0;
    if (v && vk !== 'boat') {
      const c = v.control || EMPTY_OBJ;
      const hb = (Game.input?.keys?.Space && v.driver === 'player') ? 1 : 0;
      const turn = abs(fin(c.steer, 0)) * min(1, spd / 25), brk = fin(c.brake, 0) * min(1, spd / 20);
      sq = spd < 4 ? 0 : max(hb * min(1, spd / 10), turn > 0.6 ? turn - 0.5 : 0, brk * 0.8);
      sT(squeal.f.frequency, 1400 + spd * 20, 0.1);
    }
    sT(squeal.g.gain, min(0.22, sq * 0.22), 0.05);

    const vs = st.vehicles || EMPTY_ARR;
    for (let k = 0; k < 3; k++) sqPool[k].score = 0;
    for (let k = 0; k < vs.length; k++) {
      const ov = vs[k];
      if (!ov || ov === v || ov.dead || !ov.pos) continue;
      const os = abs(fin(ov.speed, 0));
      if (os < 6 || vKind(ov) === 'boat') continue;
      const oc = ov.control || EMPTY_OBJ;
      const amt = max(abs(fin(oc.steer, 0)) * min(1, os / 25) - 0.5, fin(oc.brake, 0) * 0.7 * min(1, os / 20) - 0.15, 0);
      if (amt <= 0) continue;
      place(ov.pos);
      const score = amt * _vol;
      if (score < 0.02) continue;
      for (let j = 0; j < 3; j++) {
        if (score <= sqPool[j].score) continue;
        for (let m = 2; m > j; m--) {
          sqPool[m].score = sqPool[m - 1].score;
          sqPool[m].pan = sqPool[m - 1].pan;
        }
        sqPool[j].score = score;
        sqPool[j].pan = _pan;
        break;
      }
    }
    for (let k = 0; k < 3; k++) {
      sT(sqPool[k].g.gain, min(0.14, sqPool[k].score * 0.5), 0.06);
      if (sqPool[k].p) sT(sqPool[k].p.pan, sqPool[k].pan, 0.06);
    }

    const w = fin(p?.wanted, 0);
    if (w > 0) {
      sirenPhase += dt;
      sT(siren.o.frequency, ((sirenPhase % 1.2) / 1.2) < 0.5 ? 660 : 880, 0.02);
      const bestCop = nearest(vs, p?.pos, true), vol = bestCop < 9999 ? 1 / (1 + bestCop / 40) : 0.15;
      sT(siren.g.gain, 0.06 * min(1, vol * 1.5 + 0.1) * min(1, 0.4 + w * 0.2), 0.1);
      if ((chatterT -= dt) <= 0) {
        chatterT = rnd(4, 9);
        sfxChatter();
      }
    } else {
      sT(siren.g.gain, 0, 0.2);
      chatterT = min(chatterT, 3);
    }

    let hv = 0, hpan = 0;
    const hd = nearest(st.helis, p?.pos, false);
    if (_nearPos) {
      place(_nearPos);
      hv = hd > 400 ? 0 : 0.55 / (1 + hd / 50);
      hpan = _pan;
    }
    sT(heli.g.gain, hv * (v ? 0.6 : 1), 0.2);
    if (heli.p) sT(heli.p.pan, hpan, 0.1);

    const day = max(0.3, Math.sin((st.timeOfDay ?? 0.4) * Math.PI * 2 - Math.PI / 2) * 0.5 + 0.6);
    const open = vk === 'convertible' || vk === 'bike' || vk === 'boat';
    const cityMix = 0.25 + 0.75 * min(1, zw.city + 0.55 * zw.suburb + 0.4 * zw.industrial);
    sT(amb.g.gain, (v ? (open ? 0.26 : 0.15) : 0.35) * day * cityMix, 0.5);
    sT(amb.g2.gain, (v ? (open ? 0.035 : 0.02) : 0.05) * day * cityMix, 0.5);
    if (zoneBeds) updateZones(dt, v, day);
    const rn = clamp(fin(st.weather?.rain, 0), 0, 1);
    sT(rain.g.gain, rn * 0.5 * (v ? 0.55 : 1), 0.6);
    sT(rain.lp.frequency, v ? 2600 : 7000, 0.3);
    if (rn > 0.6 && !st.paused) {
      if ((thunderCd -= dt) <= 0 && rand() < dt * 0.05) {
        thunderCd = 18;
        playRecipe('thunder', null, 4, true, sfxBus, null, rand() * 1.5);
      }
    } else thunderCd = max(thunderCd, 8);
    const wn = v ? Math.pow(min(1.2, spd / 45), 1.6) * (WIND_MUL[vk] || 1) : 0;
    sT(wind.g.gain, min(0.9, wn * 0.45), 0.3);
    sT(wind.f.frequency, 500 + spd * 28, 0.3);

    if (v && (v.signal || v.blinker || v.indicator || v.turnSignal)) {
      if ((blinkT -= dt) <= 0) {
        blinkT = 0.36;
        blinkOn = !blinkOn;
        sfxTick(blinkOn);
      }
    } else {
      blinkT = 0;
      blinkOn = false;
    }
    sT(radioGain.gain, musicMuted ? 0 : radioLevel(v, vk) * (1 - 0.3 * slowAmt), 0.35);
    sT(radioFilter.frequency, max(320, (v ? 16000 : 520) * Math.pow(0.06, slowAmt)), 0.08);

    const swimming = updateSwim(dt, v), po = !!st.phoneOpen;
    if (lastPhone === null) lastPhone = po;
    else if (po !== lastPhone) {
      lastPhone = po;
      sfxPhone(po);
    }
    if (robDrone) {
      const ra = robActive();
      sT(robDrone.g.gain, ra ? 0.11 : 0, ra ? 0.8 : 0.5);
      if (ra && !st.paused) {
        if ((robBeatT -= dt) <= 0) {
          robBeatT = 0.8;
          toneAt(sfxBus, 'sin', 62, t + 0.01, 0.14, 0.35, 40, 0.004);
          toneAt(sfxBus, 'sin', 58, t + 0.2, 0.16, 0.25, 38, 0.004);
        }
      } else robBeatT = 0;
    }
    const ts = fin(st.timeScale, 1), sTgt = (ts < 0.999 && !st.paused) ? min(1, (1 - ts) / 0.75) : 0;
    slowAmt += (sTgt - slowAmt) * min(1, dt * 8);
    if (slowAmt < 0.01 && sTgt === 0) slowAmt = 0;
    slowDetune = -350 * slowAmt;
    if (slowLP) sT(slowLP.frequency, 20000 * Math.pow(900 / 20000, slowAmt), 0.05);
    if (p?.pos && !v && !swimming) {
      if (hasStepPos) {
        const dd = distXZ(p.pos, stepPos);
        if (dd < 3 && (p.pos.y || 0) < 0.3) {
          const stride = (Game.input?.keys?.ShiftLeft || Game.input?.keys?.ShiftRight) ? 2.2 : 1.5;
          if ((stepDist += dd) > stride) {
            stepDist = 0;
            const spF = spatial(null, 0.1);
            if (spF) noiseAt(spF.node, t, 0.07, 'lp', 900 + rand() * 300, 300, 0.12, 0.003);
          }
        } else stepDist = 0;
      }
      stepPos.x = p.pos.x;
      stepPos.z = p.pos.z;
      hasStepPos = true;
    } else hasStepPos = false;
  }

  // ---------- Radio Instruments & Declarative 5 Stations ----------
  const mNote = (type, freq, t, dur, pk, cut = 2000, dest = outDest || musicBus) => {
    if (!(freq > 0) || !(dur > 0) || !(pk > 0)) return;
    cut = cut > 0 ? cut : 2000;
    const f = filt('lp', cut, 0, t), g = gain();
    env(f.frequency, null, max(80, cut * 0.25), t, t + dur, true);
    env(g.gain, 0.0001, pk, t, t + 0.01);
    env(g.gain, null, 0.0001, t + 0.01, t + dur, true);
    chain(osc(type, freq, t, t + dur + 0.05, null, slowDetune), f, g, dest);
  };
  const mChord = (wav, ns, from, to, t, dur, pk, cut, sh = 0) => {
    for (let k = from; k < to; k++) mNote(wav, mtof(ns[k] + sh), t, dur, pk, cut);
  };
  const mKick = (t, pk = 0.9, low = 40) => {
    const g = gain(), o = osc('sin', 150, t, t + 0.3, g, slowDetune);
    env(g.gain, pk, 0.0001, t, t + 0.25, true);
    env(o.frequency, null, low, t, t + 0.15, true);
    g.connect(outDest || musicBus);
  };
  const mNoise = (t, dur, type, freq, pk, q) => {
    const g = gain();
    env(g.gain, pk, 0.0001, t, t + dur, true);
    chain(noiseSrc(false, t, t + dur + 0.02), filt(type, freq, q), g, outDest || musicBus);
  };
  function playBeat(st, bar, i, t, ch) {
    if (st.kick && (st.kick[2][i] === 'x' || (st.kick[3] === i && bar % 2 === 1))) mKick(t, st.kick[0], st.kick[1]);
    if (st.snare?.[0][i] === 'x') {
      const [, bd, bf, bp, bq, tf, td, tp, tc, n2] = st.snare;
      mNoise(t, bd, 'bp', bf, bp, bq);
      if (tf) mNote('tri', tf, t, td, tp, tc);
      if (n2) mNoise(t + n2[0], n2[1], n2[2], n2[3], n2[4]);
    }
    if (st.hat && i % 2 === 0) mNoise(t, st.hat[0], 'hp', st.hat[1], i % 4 === 2 ? st.hat[3] : st.hat[2]);
    if (i === 0 && st.pad) mChord(st.pad[0], ch, st.pad[1], st.pad[2], t, STEP * 15, st.pad[3], st.pad[4], st.pad[5]);
  }

  const STATIONS = [
    {
      name: 'SWARM FM', bpm: 112,
      ch: [[33, 57, 60, 64, 67], [29, 57, 60, 65, 69], [36, 55, 60, 64, 67], [31, 55, 59, 62, 65]],
      kick: [0.9, 40, 'x...x...x...x...'], snare: ['....x.......x...', 0.16, 1800, 0.45, 0, 190, 0.1, 0.2, 2000],
      hat: [0.04, 7000, 0.1, 0.22], pad: ['tri', 1, 4, 0.07, 1400, 0], arp: [0, 1, 2, 3, 2, 1, 2, 3, 0, 1, 2, 3, 2, 3, 1, 2],
      fn(s, bar, i, t, t0, ch) {
        if (i % 2 === 0) mNote('saw', mtof(ch[0] + (i % 8 === 6 ? 12 : 0)), t, STEP * 1.8, 0.32, 900);
        if (i === 15) mNoise(t, 0.08, 'hp', 6000, 0.15);
        mNote('sq', mtof(ch[1 + (this.arp[i] % 4)] + (i >= 8 && i % 4 === 3 ? 12 : 0)), t, STEP * 1.6, 0.09, 2600);
        if ((s >> 6) % 2 === 1 && (i === 0 || i === 6 || i === 10)) {
          mNote('saw', mtof(ch[1 + ((i / 2) % 4 | 0)] + 12), t, STEP * 3, 0.07, 3000);
        }
      }
    },
    {
      name: 'PALM BEACH HIP-HOP', bpm: 90, swing: 0.3,
      ch: [[38, 62, 65, 69, 72], [34, 62, 65, 70, 74], [31, 58, 62, 67, 70], [33, 61, 64, 69, 73]],
      kick: [0.95, 38, 'x.........x.....', 7],
      snare: ['....x.......x...', 0.2, 1600, 0.5, 0, 185, 0.12, 0.22, 2500, [0, 0.05, 'hp', 5000, 0.15]],
      hat: [0.035, 8500, 0.1, 0.2],
      fn(s, bar, i, t, t0, ch) {
        if (i === 15 && bar % 2) mNoise(t, 0.03, 'hp', 8500, 0.08);
        if (i === 0) mNote('sin', mtof(ch[0]), t, STEP * 6, 0.55, 400);
        if (i === 7) mNote('sin', mtof(ch[0]), t, STEP * 2.5, 0.42, 400);
        if (i === 10) mNote('sin', mtof(ch[0] + (bar === 3 ? 7 : 0)), t, STEP * 4, 0.48, 400);
        if (i === 0 || (i === 10 && bar % 2 === 0)) {
          mChord('tri', ch, 1, 5, t, STEP * (i === 0 ? 5 : 3), 0.045, 1500);
          mChord('sin', ch, 1, 5, t + 0.005, STEP * 2, 0.02, 3000, 12);
        }
        mNoise(t0, STEP * 1.05, 'bp', 6000, 0.012);
        if (rand() < 0.35) mNoise(t0 + rand() * STEP, 0.01, 'hp', 2500, 0.1);
        if (i === 14 && bar % 2 === 1) {
          mNoise(t, 0.12, 'bp', 900, 0.14, 3);
          mNoise(t + 0.07, 0.1, 'bp', 1400, 0.12, 3);
        }
      }
    },
    {
      name: 'DISCO HEAT', bpm: 120, bass: 'x.xx.xx.x.xx.xxx',
      ch: [[45, 57, 60, 64, 67], [50, 57, 60, 65, 69], [43, 55, 59, 62, 65], [48, 55, 59, 64, 67]],
      kick: [0.85, 45, 'x...x...x...x...'], pad: ['saw', 1, 4, 0.03, 1200, 0],
      snare: ['....x.......x...', 0.13, 1400, 0.4, 0, 0, 0, 0, 0, [0.012, 0.1, 'bp', 1900, 0.3]],
      fn(s, bar, i, t, t0, ch) {
        if (i % 4 === 2) {
          mNoise(t, 0.1, 'hp', 7500, 0.2);
          mChord('sq', ch, 2, 5, t, STEP * 1.3, 0.035, 3200, 12);
        } else if (i % 2 === 1) mNoise(t, 0.03, 'hp', 9000, 0.07);
        if (i % 2 === 1) mNoise(t, 0.025, 'bp', 3800, 0.05);
        if (this.bass[i] === 'x') {
          const nf = mtof(ch[0] + (i % 4 === 1 || i % 8 === 7 ? 12 : 0));
          mNote('saw', nf, t, STEP * 0.85, 0.28, 2200);
          mNote('sin', nf, t, STEP * 0.9, 0.18, 600);
        }
        if (bar >= 2 && (i === 0 || i === 6 || i === 10 || i === 14)) {
          mNote('tri', mtof(ch[1 + ((i / 2 | 0) % 4)] + 24), t, STEP * 2.5, 0.07, 3500);
        }
      }
    },
    {
      name: 'TALK 99', bpm: 80, jingle: [72, 76, 79, 84, 79],
      fn(s, bar, i, t) {
        mNoise(t, STEP * 1.05, 'bp', 2800 + rand() * 1500, 0.03, 0.8);
        if (rand() < 0.15) mNoise(t + rand() * STEP, 0.012, 'hp', 3000, 0.08);
        if (i === 0 && Math.floor(s / 16) % 2 === 0 && rand() < 0.65) {
          const n = 5 + (rand() * 5 | 0), f0 = rand() < 0.5 ? rnd(95, 130) : rnd(170, 230), dst = outDest || musicBus;
          for (let k = 0, tt = t + 0.05; k < n; k++) {
            const len = rnd(0.09, 0.17);
            formant(dst, 'saw', f0 * rnd(0.9, 1.15), f0 * rnd(0.85, 1.2), tt, len, rnd(400, 800), 5, rnd(1000, 2200), 6, 0.02, 0.14);
            tt += len + rnd(0.02, 0.09);
          }
        }
        if (s % 64 === 0) {
          this.jingle.forEach((m, j) => {
            mNote('sin', mtof(m), t + j * STEP * 1.5, 0.16, 0.12, 5000);
            mNote('sq', mtof(m + 12), t + j * STEP * 1.5, 0.08, 0.025, 6000);
          });
        }
      }
    },
    {
      name: 'SOLARA LATIN', bpm: 95, bass: 'x..x..x.x..x..x.', pluck: [0, 1, 2, 1, 2, 0, 1, 2],
      ch: [[33, 69, 72, 76], [29, 69, 72, 77], [36, 67, 72, 76], [31, 67, 71, 74]],
      kick: [0.95, 42, 'x...x...x...x...'], snare: ['...x..x....x..x.', 0.11, 2100, 0.42, 1.2, 240, 0.06, 0.16, 2000],
      hat: [0.03, 8000, 0.07, 0.14], pad: ['saw', 1, 4, 0.022, 1100, -12],
      fn(s, bar, i, t, t0, ch) {
        const phrase = Math.floor(s / 64) % 4;
        if (i === 7 || i === 15) mNoise(t, 0.12, 'hp', 7000, 0.07);
        if ((bar % 2 === 0) ? (i === 0 || i === 6 || i === 12) : (i === 4 || i === 8)) {
          mNote('sin', 2450, t, 0.05, 0.12, 6000);
          mNoise(t, 0.02, 'bp', 3000, 0.08, 6);
        }
        if (this.bass[i] === 'x') {
          const bn = ch[0] + (i === 14 ? 7 : (i === 11 && bar % 2 ? 12 : 0));
          const len = (i === 0 || i === 8) ? STEP * 2.6 : STEP * 1.5;
          mNote('sin', mtof(bn + 12), t, len, 0.42, 500);
          mNote('sq', mtof(bn + 12), t, len * 0.8, 0.06, 700);
        }
        if (phrase > 0 && i % 2 === 1) {
          const pn = ch[1 + this.pluck[(i >> 1) % 8]] + ((i === 13 && bar === 3) ? 12 : 0);
          mNote('tri', mtof(pn), t, STEP * 0.9, 0.085, 4200);
          mNote('sq', mtof(pn + 12), t, STEP * 0.5, 0.018, 5000);
        }
        if (bar === 3 && i === 12 && rand() < 0.7) {
          mNoise(t, 0.14, 'bp', 850, 0.16, 4);
          mNoise(t + 0.03, 0.12, 'bp', 1750, 0.1, 5);
        }
        if (bar === 3 && i >= 12 && phrase === 3) {
          mNoise(t, STEP, 'hp', 3000 + (i - 12) * 1500, 0.04 + (i - 12) * 0.02);
        }
      }
    }
  ];

  function musicTick() {
    if (!ctx || ctx.state !== 'running') return;
    const tNow = now();
    if (nextNoteTime < tNow - 0.5) nextNoteTime = tNow + 0.05;
    for (let n = 0; nextNoteTime < tNow + 0.35 && n < 64; n++) {
      if (!musicMuted && nextNoteTime >= tNow - 0.05) {
        outDest = sg[curStation] || musicBus;
        const st = STATIONS[curStation], bar = Math.floor(step / 16) % 4, i = step % 16;
        const t = nextNoteTime + (st.swing && (i & 1) ? STEP * st.swing : 0), ch = st.ch?.[bar];
        try {
          playBeat(st, bar, i, t, ch);
          st.fn(step, bar, i, t, nextNoteTime, ch);
        } catch {}
      }
      nextNoteTime += STEP;
      step++;
    }
  }
  const radioLevel = (v, vk) => v ? (RADIO_LEVEL[vk || vKind(v)] || 1) : 0.14;
  const applyMute = () => {
    if (ctx && radioGain) sT(radioGain.gain, musicMuted ? 0 : radioLevel(Game.state?.player?.vehicle), 0.05);
  };
  function setStation(i) {
    const ns = STATIONS.length, old = curStation;
    curStation = i = ((Math.floor(fin(i, 0)) % ns) + ns) % ns;
    STEP = 60 / STATIONS[i].bpm / 4;
    if (Game.state) Game.state.radio = Object.assign(Game.state.radio || {}, { station: i, name: STATIONS[i].name });
    if (ctx && sg.length && old !== i) {
      const t = now();
      sT(sg[old].gain, 0, 0.06);
      sg[i].gain.cancelScheduledValues(t);
      env(sg[i].gain, 0, 1, t, t + 0.2);
      step = 0;
      nextNoteTime = t + 0.15;
      withSpatial(null, 0.3, true, (o) => {
        noiseAt(o, t, 0.22, 'bp', 3000, 900, 0.22, 0.01);
        toneAt(o, 'sin', 1400, t, 0.05, 0.04, 0, 0.002);
      });
    }
    tryOr(() => Game.emit?.('radioChanged', { station: i, name: STATIONS[i].name }));
    return i;
  }

  // ---------- Setup, Lifecycle & Public API ----------
  const isInactive = () => !!(Game.state?.paused) || (typeof document !== 'undefined' && document.hidden);
  const resumeCtx = () => {
    if (ctx?.state === 'suspended' && !isInactive()) tryOr(() => ctx.resume());
  };
  const syncAudioActive = () => {
    if (!ctx) return;
    if (isInactive()) {
      if (ctx.state === 'running' && ctx.suspend) tryOr(() => ctx.suspend());
    } else resumeCtx();
  };
  const makeBus = (v) => {
    const g = gain(v);
    g.connect(master);
    return g;
  };
  function ensureCtx() {
    if (ctx) return resumeCtx();
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
      master = gain(0.8);
      slowLP = filt('lp', 20000, 0.7);
      chain(master, slowLP, ctx.createDynamicsCompressor(), ctx.destination);
      sfxBus = makeBus(0.9);
      ambBus = makeBus(0.25);
      ambFx = makeBus(0.55);
      musicBus = gain(0.35);
      radioFilter = filt('lp', 520, 0.5);
      radioGain = gain(0);
      chain(musicBus, radioFilter, radioGain, master);
      for (let i = 0; i < STATIONS.length; i++) {
        const g = gain(i === curStation ? 1 : 0);
        g.connect(musicBus);
        sg.push(g);
      }
      noiseBuf = makeNoiseBuf(ctx, 2);
      buildCoreContinuous();
      bike = tryOr(() => motorSynth('saw', 90, 'sq', 181, 0.35, 'bp', 900, 0.9, [45, 0.3, 0.7, 'sq'], ['lp', 3000]), null);
      boat = tryOr(buildBoat, null);
      zoneBeds = tryOr(buildZones, null);
      robDrone = tryOr(buildRobbery, null);
      const st = Game.state;
      lastPhone = !!st?.phoneOpen;
      lastMoney = st?.player ? st.player.money : null;
      lastWanted = fin(st?.player?.wanted, 0);
      STEP = 60 / STATIONS[curStation].bpm / 4;
      if (!musicTimer) {
        nextNoteTime = now() + 0.1;
        step = 0;
        musicTimer = setInterval(musicTick, 90);
      }
    } catch {
      ctx = null;
    }
  }
  const safe = (fn) => (e) => tryOr(() => fn(e));
  const guard = (fn) => (...a) => {
    if (ctx) tryOr(() => fn(...a));
  };

  function setMute(m) {
    musicMuted = !!m;
    api.muted = musicMuted;
    applyMute();
    return musicMuted;
  }

  const api = {
    ctx: null,
    muted: false,
    toggleMusic: () => setMute(!musicMuted),
    setMusicMuted: (m) => { setMute(m); },
    nextStation: () => tryOr(() => setStation(curStation + 1), curStation),
    setStation: (i) => tryOr(() => setStation(i), curStation),
    getStation: () => ({ station: curStation, name: STATIONS[curStation].name }),
    stationCount: () => STATIONS.length,
    getZone: () => zTarget,
    playShot: guard((pos, weapon) => sfxShoot({ pos, weapon })),
    playExplosion: guard((pos) => sfxExplosion({ pos })),
    playCrash: guard((pos, speed) => sfxCrash({ vehicle: { pos }, speed })),
    playDialogue: guard((speaker, text) => sfxBabble({ speaker, text })),
    playDing: guard(sfxDing),
    playRegister: guard((pos) => sfxRegister({ pos })),
    playAlarm: guard(sfxAlarm),
    playSplash: guard((big) => sfxSplash(!!big, 1))
  };

  function onAudioKeyDown(e) {
    if (e.repeat) return;
    tryOr(() => {
      if (e.code === 'KeyM') api.toggleMusic();
      else if (e.code === 'KeyN') api.nextStation();
    });
  }
  function bindDom(add) {
    if (typeof window === 'undefined') return;
    const m = add ? 'addEventListener' : 'removeEventListener';
    if (!window[m]) return;
    window[m]('keydown', onAudioKeyDown);
    window[m]('click', resumeCtx);
    window[m]('keydown', resumeCtx);
    if (typeof document !== 'undefined' && document[m]) document[m]('visibilitychange', syncAudioActive);
    audioDomBound = !!add;
  }
  function unhookEvents() {
    while (audioUnsubs.length) tryOr(() => audioUnsubs.pop()());
    if (audioDomBound) bindDom(false);
  }

  const EVENTS = {
    start() {
      ensureCtx();
      api.ctx = ctx;
    },
    shoot: sfxShoot, hit: sfxHit, vehicleCrash: sfxCrash, explosion: sfxExplosion,
    glassBreak: sfxGlass, honk: sfxHonk, pedKilled: sfxScream, busted: stingBusted,
    missionComplete: stingMission, storyDialogue: sfxBabble, cash: sfxRegister,
    characterSwitched: sfxSwitch, pause: syncAudioActive,
    vehicleEntered: () => playRecipe('door', null, 0.3),
    vehicleExited: () => playRecipe('door', null, 0.3),
    playerDied: () => { if (ctx) playLayers(sfxBus, now(), RECIPES.died); },
    missionFailed: () => { if (ctx) playLayers(sfxBus, now() + 0.02, RECIPES.failed); },
    gameSaved: () => { if (ctx) playLayers(sfxBus, now() + 0.02, RECIPES.saved); },
    socialPost: () => { if (Game.state?.running) sfxDing(); },
    storeAlarm: (e) => sfxAlarm(e?.pos || robPos()),
    robberyAlarm: (e) => sfxAlarm(e?.pos || robPos()),
    moneyChanged(e) {
      if (!ctx || !Game.state.running) return;
      const m = fin(e?.money, fin(Game.state.player?.money, 0));
      const up = lastMoney == null || m >= lastMoney;
      lastMoney = m;
      sfxCash(up);
    },
    wantedChanged(e) {
      if (ctx && robActive() && fin(e?.level, 0) > 0 && lastWanted === 0) sfxAlarm(robPos());
      stingWanted(e);
    }
  };

  const mod = {
    init(game) {
      G = game || Game;
      unhookEvents();
      if (Game.state) Game.state.radio = { station: 0, name: STATIONS[0].name };
      if (G.on) {
        for (const [ev, raw] of Object.entries(EVENTS)) {
          const fn = safe(raw), u = G.on(ev, fn);
          audioUnsubs.push(typeof u === 'function' ? u : () => G.off?.(ev, fn));
        }
      }
      bindDom(true);
    },
    update(dt, game) {
      if (!ctx) return;
      try {
        G = game || G || Game;
        if (!G.state?.running) return;
        updateCam();
        updateContinuous(dt);
      } catch {}
    }
  };

  Game.modules = Game.modules || {};
  Game.modules.audio = mod;
  Game.audio = api;
})();
