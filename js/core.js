/* js/core.js */
(function (root) {
  'use strict';

  // Re-loading core must preserve captured state, module registrations and listeners.
  if (root.Game?.u && root.Game.gfx && root.Game.wq) return;

  const DEBUG_KEY = 'gtaswarm.debug', MAX_ERRORS = 50, OVERLAY_ID = 'gtaswarm-debug-errors';
  const TAU = Math.PI * 2, WHITE = [1, 1, 1];
  const BOX_F = [[0, 1, 3, 2], [5, 4, 6, 7], [1, 5, 7, 3], [4, 0, 2, 6], [2, 3, 7, 6], [4, 5, 1, 0]];
  let ovEl = null, ovTimer = null;

  const getDoc = () => root.document || (typeof document !== 'undefined' ? document : null);
  const getThree = () => root.THREE || (typeof THREE !== 'undefined' ? THREE : null);
  const safeDispose = (x) => { if (x && typeof x.dispose === 'function') try { x.dispose(); } catch (e) {} };
  const hasLS = () => typeof localStorage !== 'undefined' && localStorage;
  function detectDebug() {
    try { if (typeof location !== 'undefined' && location && /(?:^|[?&])debug=1(?:&|$)/.test(location.search || '')) return true; } catch (e) {}
    try { if (hasLS() && localStorage.getItem(DEBUG_KEY) === '1') return true; } catch (e) {}
    return false;
  }
  function normalizeError(source, err, recoveryNote) {
    const obj = err && typeof err === 'object' && ('message' in err || 'stack' in err);
    return {
      ts: Date.now(), source: String(source || 'unknown'), recovery: recoveryNote ? String(recoveryNote) : '',
      message: obj && err.message != null ? String(err.message) : String(err), stack: obj && err.stack ? String(err.stack) : ''
    };
  }
  function ensureOverlay(doc) {
    if (ovEl && ovEl.parentNode) return ovEl;
    ovEl = doc.getElementById(OVERLAY_ID);
    if (!ovEl) {
      const box = doc.createElement('div');
      const btn = 'pointer-events:auto;cursor:pointer;background:#fff2;color:#fff;border:1px solid #fff4;border-radius:3px;padding:1px 6px;font:11px monospace';
      box.id = OVERLAY_ID;
      box.setAttribute('style', 'position:fixed;right:12px;bottom:12px;max-width:460px;max-height:42vh;overflow:hidden;z-index:99990;pointer-events:none;font:12px/1.4 monospace;color:#ffd7d7;background:#14080ce0;border:1px solid #ff5a5aa6;border-radius:6px;padding:8px 10px;box-shadow:0 4px 18px #0007;display:none');
      box.innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px"><span data-role="title" style="font-weight:bold;color:#ff8a8a"></span><span style="display:inline-flex;gap:6px"><button type="button" data-a="c" style="${btn}">Clear</button><button type="button" data-a="d" style="${btn}">Dismiss</button></span></div><div data-role="list" style="white-space:pre-wrap;word-break:break-word;max-height:32vh;overflow:hidden"></div>`;
      box.querySelector('[data-a="c"]').onclick = () => { Game.errors.length = 0; renderOverlay(true); };
      box.querySelector('[data-a="d"]').onclick = () => Game.setDebug(false);
      doc.body.appendChild(box);
      ovEl = box;
    }
    return ovEl;
  }
  function renderOverlay(immediate) {
    if (ovTimer && (!Game.debug || immediate)) { clearTimeout(ovTimer); ovTimer = null; }
    if (!Game.debug) { if (ovEl) ovEl.style.display = 'none'; return; }
    const doc = getDoc();
    if (!doc || !doc.body) return;
    if (!immediate) { if (!ovTimer) ovTimer = setTimeout(() => renderOverlay(true), 150); return; }
    const box = ensureOverlay(doc);
    box.style.display = 'block';
    const title = box.querySelector('[data-role="title"]'), list = box.querySelector('[data-role="list"]');
    if (title) title.textContent = `DEBUG ERRORS (${Game.errors.length}) [F9]`;
    if (list) {
      const recent = Game.errors.slice(-6).reverse().map((e) => `[${e.source}] ${e.message}${e.recovery ? ' -> ' + e.recovery : ''}`);
      list.textContent = recent.length ? recent.join('\n') : '(no errors)';
    }
  }
  // Shared utilities (Game.u)
  const u = {
    clamp: (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v),
    lerp: (a, b, t) => a + (b - a) * t,
    smooth(a, b, t) {
      const x = arguments.length === 1 ? u.clamp(a, 0, 1) : b === a ? +(t >= b) : u.clamp((t - a) / (b - a), 0, 1);
      return x * x * (3 - 2 * x);
    },
    rand: (a, b) => a + Math.random() * (b - a),
    pick: (arr) => (arr && arr.length ? arr[(Math.random() * arr.length) | 0] : undefined),
    wrap: (a) => ((a %= TAU) > Math.PI ? a - TAU : a < -Math.PI ? a + TAU : a),
    angDiff: (a, b) => u.wrap(a - b),
    num: (v, def = 0) => (typeof v === 'number' && isFinite(v) ? v : def),
    r2: (v) => Math.round(v * 100) / 100,
    mkRng(seed) {
      let s = seed | 0;
      return () => {
        s = (s + 0x6D2B79F5) | 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    },
    s2l: (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)),
    linCol(hex, out) {
      const T = getThree(), c = out ? out.set(hex) : (T ? new T.Color(hex) : null);
      if (c && c.convertSRGBToLinear) c.convertSRGBToLinear();
      return c;
    },
    hexRgb: (h) => [u.s2l(((h >> 16) & 255) / 255), u.s2l(((h >> 8) & 255) / 255), u.s2l((h & 255) / 255)],
    assetUrl: (rel) => (root.__GTA_EMBEDDED_ASSETS__ && root.__GTA_EMBEDDED_ASSETS__[rel]) || rel,
    shadowsOn: () => !!(Game.renderer && Game.renderer.shadowMap && Game.renderer.shadowMap.enabled),
    bindEvents(unsubs, pairs) {
      const list = unsubs || [];
      const unhook = () => { while (list.length) try { list.pop()(); } catch (e) {} };
      unhook();
      if (pairs) pairs.forEach((p) => p && typeof p[1] === 'function' && list.push(Game.on(p[0], p[1])));
      return unhook;
    }
  };
  // Shared graphics helpers (Game.gfx)
  const colOf = (c) => (typeof c === 'number' ? u.hexRgb(c) : c || WHITE);
  class GeomBuilder {
    constructor() { this.p = []; this.n = []; this.c = []; }
    addTri(a, b, c, col, nrm) {
      const cc = colOf(col);
      let nx = 0, ny = 1, nz = 0;
      if (nrm) { [nx, ny, nz] = nrm; } else {
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
        const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        const rx = uy * vz - uz * vy, ry = uz * vx - ux * vz, rz = ux * vy - uy * vx;
        const len = Math.hypot(rx, ry, rz);
        if (len > 1e-12) { nx = rx / len; ny = ry / len; nz = rz / len; }
      }
      this.p.push(...a, ...b, ...c);
      this.n.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
      this.c.push(...cc, ...cc, ...cc);
      return this;
    }
    addQuad(a, b, c, d, col, nrm) { return this.addTri(a, b, c, col, nrm).addTri(a, c, d, col, nrm); }
    addPoly(pts, col, nrm) {
      if (!pts || pts.length < 3) return this;
      const cc = colOf(col);
      for (let i = 1; i < pts.length - 1; i++) this.addTri(pts[0], pts[i], pts[i + 1], cc, nrm);
      return this;
    }
    addBox(cx, cy, cz, sx, sy, sz, col) {
      const cc = colOf(col), hx = sx / 2, hy = sy / 2, hz = sz / 2;
      const v = Array.from({ length: 8 }, (_, i) => [cx + (i & 1 ? hx : -hx), cy + (i & 2 ? hy : -hy), cz + (i & 4 ? -hz : hz)]);
      for (const [a, b, c, d] of BOX_F) this.addQuad(v[a], v[b], v[c], v[d], cc);
      return this;
    }
    addCyl(cx, cy, cz, rTop, rBot, h, seg = 12, col) {
      const cc = colOf(col), y0 = cy - h / 2, y1 = cy + h / 2;
      const pt = (r, a, y) => [cx + r * Math.cos(a), y, cz + r * Math.sin(a)];
      for (let i = 0; i < seg; i++) {
        const a0 = (i / seg) * TAU, a1 = ((i + 1) / seg) * TAU;
        const b0 = pt(rBot, a0, y0), b1 = pt(rBot, a1, y0), t0 = pt(rTop, a0, y1), t1 = pt(rTop, a1, y1);
        this.addQuad(b1, b0, t0, t1, cc);
        if (rTop > 1e-4) this.addTri([cx, y1, cz], t1, t0, cc, [0, 1, 0]);
        if (rBot > 1e-4) this.addTri([cx, y0, cz], b0, b1, cc, [0, -1, 0]);
      }
      return this;
    }
    toGeometry() {
      const T = getThree();
      if (!T) return null;
      const g = new T.BufferGeometry();
      [['position', this.p], ['normal', this.n], ['color', this.c]].forEach(([k, a]) => g.setAttribute(k, new T.BufferAttribute(new Float32Array(a), 3)));
      g.computeBoundingSphere();
      return g;
    }
  }
  const gfx = {
    GeomBuilder,
    makeCanvas(w, h) {
      const doc = getDoc();
      if (!doc || !doc.createElement) return null;
      const canvas = Object.assign(doc.createElement('canvas'), { width: w, height: h });
      const ctx = canvas.getContext && canvas.getContext('2d');
      return ctx ? { canvas, ctx } : null;
    },
    makeRadialTex(size, stops, srgb) {
      const T = getThree(), res = gfx.makeCanvas(size, size);
      if (!T || !res) return null;
      const half = size / 2, grad = res.ctx.createRadialGradient(half, half, 0, half, half, half);
      for (const [off, col] of stops) grad.addColorStop(off, col);
      res.ctx.fillStyle = grad;
      res.ctx.fillRect(0, 0, size, size);
      const tex = new T.CanvasTexture(res.canvas);
      if (srgb && T.sRGBEncoding !== undefined) tex.encoding = T.sRGBEncoding;
      return tex;
    },
    disposeObj(obj, keepShared) {
      if (!obj) return;
      if (obj.parent && obj.parent.remove) obj.parent.remove(obj);
      for (const stack = [obj]; stack.length;) {
        const o = stack.pop();
        if (!o) continue;
        safeDispose(o.geometry);
        if (o.isSkinnedMesh) safeDispose(o.skeleton);
        if (!keepShared && o.material) {
          for (const m of [].concat(o.material)) {
            if (!m) continue;
            for (const k in m) if (m[k] && m[k].isTexture) safeDispose(m[k]);
            safeDispose(m);
          }
        }
        if (o.children) stack.push(...o.children);
      }
    },
    makeBeacon(color = 0xffd23c, height = 80, radius = 1.6) {
      const T = getThree();
      if (!T) return null;
      const mkMat = (c, opacity, dbl) => new T.MeshBasicMaterial({ color: c, transparent: true, opacity, blending: T.AdditiveBlending, depthWrite: false, fog: false, side: dbl ? T.DoubleSide : T.FrontSide });
      const g = new T.Group(), mat = mkMat(color, 0.34, true), rmat = mkMat(color, 0.62, true);
      const beam = new T.Mesh(new T.CylinderGeometry(radius, radius, height, 18, 1, true), mat);
      const core = new T.Mesh(new T.CylinderGeometry(radius * 0.22, radius * 0.22, height, 8, 1, true), mkMat(0xffffff, 0.58, false));
      const ring = new T.Mesh(new T.RingGeometry(radius * 1.4, radius * 1.9, 36), rmat);
      beam.position.y = core.position.y = height / 2;
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.18;
      g.add(beam, core, ring);
      g.userData = { beam, core, ring, mats: [mat, rmat] };
      return g;
    }
  };
  // Shared world queries (Game.wq)
  const _wpt = { x: 0, z: 0 };
  const callW = (fn, x, z, fb) => {
    const w = wq.world();
    if (!w || typeof w[fn] !== 'function') return fb;
    try { return w[fn](x, z); } catch (e) { return fb; }
  };
  const numW = (fn, x, z, fb) => { const v = callW(fn, x, z, undefined); return v == null ? fb : u.num(+v, fb); };
  const wq = {
    world: () => Game.world || (Game.modules && Game.modules.world) || null,
    isWater(x, z) {
      const w = wq.world();
      if (!w || typeof w.isWater !== 'function') return false;
      try { return w.isWater.length === 1 ? !!w.isWater((_wpt.x = x, _wpt.z = z, _wpt)) : !!w.isWater(x, z); } catch (e) { return false; }
    },
    waterLevel(x, z) {
      const w = wq.world();
      return !w ? -0.3 : typeof w.waterLevel === 'function' ? numW('waterLevel', x, z, -0.3) : u.num(w.waterLevel, -0.3);
    },
    groundAt: (x, z) => numW('groundHeight', x, z, 0),
    surfaceAt(x, z) { const h = numW('surfaceHeight', x, z, null); return h !== null ? h : wq.groundAt(x, z); },
    visualSurfaceAt(x, z) { const h = numW('visualSurfaceHeight', x, z, null); return h !== null ? h : wq.surfaceAt(x, z); },
    zoneAt: (x, z) => callW('zoneAt', x, z, null) || null,
    spawnPt(kind = 'player') {
      const w = wq.world();
      let sp = w && w.spawnPoints && w.spawnPoints[kind];
      if (Array.isArray(sp)) sp = u.pick(sp);
      return sp ? { x: sp.x || 0, y: sp.y || 0, z: sp.z || 0, yaw: sp.yaw || 0 } : { x: 0, y: 0, z: 0, yaw: 0 };
    },
    rayBox(ox, oy, oz, dx, dy, dz, box, maxT = Infinity) {
      let t0 = 0, t1 = maxT;
      const slab = (o, d, lo, hi) => {
        if (Math.abs(d) < 1e-8) return o >= lo && o <= hi;
        let a = (lo - o) / d, b = (hi - o) / d;
        if (a > b) [a, b] = [b, a];
        return (t0 = Math.max(t0, a)) <= (t1 = Math.min(t1, b));
      };
      const y0 = box.minY != null ? box.minY : 0, y1 = box.maxY != null ? box.maxY : (box.h || 20);
      return slab(ox, dx, box.minX, box.maxX) && slab(oy, dy, y0, y1) && slab(oz, dz, box.minZ, box.maxZ) && t0 > 0 ? t0 : -1;
    },
    raycast(ox, oy, oz, dx, dy, dz, maxT = Infinity) {
      const w = wq.world();
      if (!w) return null;
      if (typeof w.raycast === 'function') return w.raycast(ox, oy, oz, dx, dy, dz, maxT);
      if (!w.colliders) return null;
      let best = maxT, hit = null;
      for (const box of w.colliders) {
        const t = wq.rayBox(ox, oy, oz, dx, dy, dz, box, best);
        if (t >= 0 && t < best) { best = t; hit = box; }
      }
      return hit ? { t: best, box: hit, x: ox + dx * best, y: oy + dy * best, z: oz + dz * best } : null;
    }
  };
  // Event bus & lifecycle
  const Game = {
    modules: {}, state: {}, _h: {}, errors: [], debug: detectDebug(), u, gfx, wq,
    on(e, f) {
      if (typeof f !== 'function') return () => {};
      const list = this._h[e] || (this._h[e] = []);
      if (list.indexOf(f) === -1) list.push(f);
      return () => this.off(e, f);
    },
    off(e, f) {
      const list = this._h[e];
      if (!list) return;
      if (arguments.length < 2 || f == null) { delete this._h[e]; return; }
      const next = list.filter((h) => h !== f && (!h || h._orig !== f));
      if (next.length) this._h[e] = next; else delete this._h[e];
    },
    once(e, f) {
      if (typeof f !== 'function') return () => {};
      let fired = false;
      const w = (d) => { if (fired) return; fired = true; this.off(e, w); f(d); };
      w._orig = f;
      return this.on(e, w);
    },
    listenerCount(e) {
      if (arguments.length >= 1 && e != null) return this._h[e] ? this._h[e].length : 0;
      return Object.keys(this._h).reduce((sum, k) => sum + (this._h[k] ? this._h[k].length : 0), 0);
    },
    emit(e, d) {
      const list = this._h[e];
      if (!list || !list.length) return;
      for (const fn of list.slice()) try { fn(d); } catch (err) { this.reportError('event:' + e, err); }
    },
    setDebug(flag) {
      this.debug = !!flag;
      try { if (hasLS()) localStorage.setItem(DEBUG_KEY, this.debug ? '1' : '0'); } catch (e) {}
      renderOverlay(true);
      return this.debug;
    },
    reportError(source, err, recoveryNote) {
      const src = String(source || 'unknown');
      if (typeof console !== 'undefined' && console.error) console.error(`[GTA-SWARM][${src}]`, err);
      const entry = normalizeError(src, err, recoveryNote);
      this.errors.push(entry);
      if (this.errors.length > MAX_ERRORS) this.errors.splice(0, this.errors.length - MAX_ERRORS);
      if (this.debug) renderOverlay(false);
      return entry;
    }
  };
  root.Game = Game;
})(typeof window !== 'undefined' ? window : globalThis);
