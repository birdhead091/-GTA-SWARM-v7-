/* js/room.js - serverless multiplayer rooms: host browser runs RoomRelay over WebRTC. */
(function () {
  'use strict';
  var inBrowser = typeof window !== 'undefined' && window.Game;
  var BROKER = 'wss://0.peerjs.com/peerjs', KEY = 'peerjs', PREFIX = 'gtaswarm-v6-';
  var CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var ICE = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];
  var SIGNAL_TIMEOUT = 8000, JOIN_TIMEOUT = 15000, HOST_HANDSHAKE_TIMEOUT = 20000;
  var MAX_MSG = 4096, IDLE_MS = 20000, TICK_HZ = 15, JOIN_GRACE_MS = 5000;
  var DETACH_KEYS = ['onopen','onmessage','onerror','onclose','onicecandidate','onconnectionstatechange','ondatachannel'];
  var NAME_STRIP = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g;
  var ERR = {
    notFound: '找不到這個房間，請確認房號', full: '房間已滿（最多 8 人）',
    broker: '無法連上配對服務，請檢查網路',
    timeout: '連線逾時，雙方網路可能無法直連（可改用同一個 Wi-Fi 或手機熱點）',
    hostClosed: '房主已關閉房間', lost: '與房主的連線中斷',
    unsupported: '這個瀏覽器不支援多人連線', badCode: '房號格式不正確'
  };

  function mkErr(msg) { var e = new Error(msg); e.zh = msg; return e; }
  function perfNow() { return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now(); }
  function clearT(id) { if (id) clearTimeout(id); return null; }
  function noop() {}
  function sendJson(target, obj) { target.send(JSON.stringify(obj)); }
  function rndStr(n, chars) {
    chars = chars || 'abcdefghijklmnopqrstuvwxyz0123456789';
    var out = '', i, buf = null;
    try { if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(buf = new Uint32Array(n)); } catch (e) {}
    for (i = 0; i < n; i++) out += chars.charAt((buf ? buf[i] : Math.floor(Math.random() * 4294967296)) % chars.length);
    return out;
  }
  function genCode() { return rndStr(5, CODE_CHARS); }
  function normalizeCode(s) {
    s = String(s == null ? '' : s).trim().toUpperCase();
    return /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}$/.test(s) ? s : null;
  }
  function supported() { return typeof RTCPeerConnection !== 'undefined' && typeof WebSocket !== 'undefined'; }
  var defer = typeof queueMicrotask === 'function' ? queueMicrotask : function (f) { Promise.resolve().then(f); };

  function detach(obj, shouldClose) {
    if (!obj) return;
    for (var i = 0; i < DETACH_KEYS.length; i++) {
      if (DETACH_KEYS[i] in obj) try { obj[DETACH_KEYS[i]] = null; } catch (e) {}
    }
    if (shouldClose) try { obj.close(); } catch (e) {}
  }

  // Background-safe timer using Web Worker with setInterval fallback.
  function makeTicker(ms, fn) {
    var w = null, iv = null, stopped = false, url = null;
    function killWorker() {
      if (w) try { w.onmessage = w.onerror = null; w.terminate(); } catch (e) {}
      if (url) try { URL.revokeObjectURL(url); } catch (e) {}
      w = url = null;
    }
    function runTick() { if (!stopped) try { fn(); } catch (e) { console.error('[room] tick', e); } }
    function fallback() { if (!iv && !stopped) iv = setInterval(runTick, ms); }
    try {
      if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined' && URL.createObjectURL) {
        url = URL.createObjectURL(new Blob(['setInterval(function(){postMessage(0)},' + Math.round(ms) + ')'], { type: 'text/javascript' }));
        w = new Worker(url);
        w.onmessage = runTick;
        w.onerror = function () { killWorker(); fallback(); };
      } else fallback();
    } catch (e) { killWorker(); fallback(); }
    return { stop: function () { stopped = true; if (iv) clearInterval(iv); iv = null; killWorker(); } };
  }

  // WebSocket-like transport used by Net (guest data channel, host loopback).
  function makeTransport(hooks) {
    hooks = hooks || {};
    var t = { readyState: 0, onopen: null, onerror: null, onclose: null, _om: null, _buf: [] };
    function fire(fn, arg, label) { if (fn) try { fn(arg); } catch (e) { console.error(label || '[room]', e); } }
    Object.defineProperty(t, 'onmessage', {
      get: function () { return t._om; },
      set: function (f) { t._om = f; while (f && t._buf.length) fire(f, { data: t._buf.shift() }, '[room] onmessage'); }
    });
    t._deliver = function (s) {
      if (t._om) fire(t._om, { data: s }, '[room] onmessage');
      else if (t._buf.length < 200) t._buf.push(s);
    };
    t._opened = function () { if (t.readyState === 0) { t.readyState = 1; fire(t.onopen, {}); } };
    t._closed = function (code) {
      if (t.readyState === 3) return;
      t.readyState = 3;
      t._buf.length = 0;
      fire(t.onclose, { code: code || 1000 });
    };
    t.send = function (s) { if (t.readyState === 1 && hooks.send) hooks.send(s); };
    t.close = function () {
      if (t.readyState === 3) return;
      if (hooks.close) try { hooks.close(); } catch (e) {}
      t._closed(1000);
    };
    return t;
  }

  // ------------------------------------------------------------------ RoomRelay
  function cleanStr(raw, isName) {
    if (typeof raw !== 'string') return '';
    var s = (isName ? raw.normalize('NFKC') : raw)
      .replace(NAME_STRIP, isName ? '' : ' ')
      .replace(isName ? /[<>&"'`\\\/]/g : /[<>]/g, '')
      .replace(/\s+/g, ' ').trim();
    s = Array.from(s).slice(0, isName ? 16 : 120).join('');
    return isName ? s.trim() : s;
  }
  function num(v, lo, hi, d) { return typeof v === 'number' && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; }
  function r2(v) { return Math.round(v * 100) / 100; }
  function r2n(v, lo, hi, d) { return r2(num(v, lo, hi, d)); }
  function optionalPose(v, lo, hi) {
    return Number.isFinite(v) ? r2n(v, lo, hi) : undefined;
  }
  function intn(v, lo, hi, d) { return Math.floor(num(v, lo, hi, d)); }
  function vec3(a, lim) {
    if (!Array.isArray(a) || a.length < 3) return null;
    for (var i = 0; i < 3; i++) if (typeof a[i] !== 'number' || !isFinite(a[i])) return null;
    return [r2n(a[0], -lim, lim, 0), r2n(a[1], -lim, lim, 0), r2n(a[2], -lim, lim, 0)];
  }
  function wpStr(w) { return typeof w === 'string' ? w.replace(/[^\w\-]/g, '').slice(0, 16) : ''; }

  var MSG_RL = { s:[30,1000], chat:[1,700], shoot:[20,1000], hit:[12,1000], ping:[10,1000] };
  var MSG_HANDLERS = {
    s: function (relay, p, m) {
      var pos = vec3(m.p, 20000);
      if (!pos) return;
      var s = {
        p:pos, yaw:r2n(m.yaw,-1000,1000,0), an:intn(m.an,0,5,0),
        wp:wpStr(m.wp), hp:r2n(m.hp,0,100,100), sw:!!m.sw, veh:null
      };
      var v = m.veh;
      if (v && typeof v === 'object' && !Array.isArray(v) && s.hp && s.an !== 5) {
        if (v.of != null && v.of !== 0) {
          var driver = relay.players.get(v.of), car = driver?.state?.veh;
          var occupied = Array.from(relay.players.values()).some(q =>
            q !== p && q.state?.veh?.of === v.of && q.state.veh.seat === v.seat);
          if (!Number.isInteger(v.of) || !Number.isInteger(v.seat)) return;
          if (!car || driver === p || driver.dead || car.of || occupied ||
              v.seat < 1 || v.seat > (car.ty === 'motorbike' ? 1 : 3)) {
            sendJson(p, { t:'unseat', of:v.of, seat:v.seat });
          } else {
            s.veh = { ...car, of:driver.id, seat:v.seat };
            s.p = driver.state.p;
            s.yaw = driver.state.yaw;
          }
        } else {
          s.veh = {
            ty:wpStr(v.ty) || 'car', c:intn(v.c,0,0xffffff,0), y:r2n(v.y,-1000,1000,s.yaw),
            sp:r2n(v.sp,-500,500,0), ln:r2n(v.ln,-10,10,0), st:r2n(v.st,-1,1,0),
            pitch:optionalPose(v.pitch,-1,.8), bank:optionalPose(v.bank,-.95,.95), rotorSpeed:optionalPose(v.rotorSpeed,0,1),
            thr:optionalPose(v.thr,0,1), gY:optionalPose(v.gY,-20000,20000), roof:!!v.roof
          };
        }
      }
      if (p.state?.veh && !p.state.veh.of && (s.veh?.of || p.state.veh.ty !== s.veh?.ty)) relay._unseat(p);
      p.state = s;
      p.dirty = true;
      if (p.dead && s.hp > 0 && s.an !== 5 && relay.now() - p.deadAt > 500) p.dead = false;
    },
    chat: function (relay, p, m) {
      var tx = cleanStr(m.text, false);
      if (tx) relay._broadcast({ t:'chat', id:p.id, name:p.name, text:tx });
    },
    shoot: function (relay, p, m) {
      var sp = vec3(m.p, 20000), sd = vec3(m.d, 10);
      if (sp && sd) relay._broadcast({ t:'shoot', id:p.id, p:sp, d:sd, wp:wpStr(m.wp), silenced:m.silenced === true }, p);
    },
    hit: function (relay, p, m) {
      var dmg = m.dmg, victim = relay.players.get(m.to);
      if (typeof dmg !== 'number' || !isFinite(dmg) || dmg <= 0 || dmg > 100 || !victim || !victim.joined || victim.dead) return;
      var wp = wpStr(m.wp), from = p.id;
      if (wp === 'vehicle' && m.by !== undefined) {
        var by = relay.players.get(m.by);
        if (victim !== p || !by || by === p || !by.joined) return;
        from = by.id;
      } else {
        if (victim === p || p.dead) return;
        if (p.state && victim.state && Math.hypot(p.state.p[0]-victim.state.p[0], p.state.p[1]-victim.state.p[1], p.state.p[2]-victim.state.p[2]) > 600) return;
      }
      sendJson(victim, { t:'hit', from:from, dmg:r2(dmg), wp:wp });
    },
    died: function (relay, p, m) {
      var now = relay.now();
      if (p.dead && now - p.deadAt < 1500) return;
      relay._unseat(p);
      if (p.state) { p.state.veh = null; p.dirty = true; }
      p.dead = true;
      p.deadAt = now;
      var k = m.by != null ? relay.players.get(m.by) : null;
      var killer = k && k.joined && k !== p ? k : null;
      p.d++;
      if (killer) killer.k++;
      relay._broadcast({ t:'kill', killer:killer ? killer.id : 0, victim:p.id, kn:killer ? killer.name : '', vn:p.name, wp:wpStr(m.wp) });
      relay.scoreDirty = true;
    },
    ping: function (relay, p, m) {
      if (typeof m.ms === 'number' && isFinite(m.ms)) p.ping = intn(m.ms, 0, 9999, 0);
      sendJson(p, { t:'pong', ts:typeof m.ts === 'number' ? m.ts : 0 });
    }
  };

  function RoomRelay(opts) {
    opts = opts || {};
    this.max = opts.max || 8;
    this.getEnv = opts.getEnv || function () { return { tod:0.35, rain:0 }; };
    this.now = opts.now || perfNow;
    this.log = opts.log || noop;
    this.players = new Map();
    this.clients = new Set();
    this.nextId = 1;
    this.scoreDirty = this.closed = false;
    var t = this.now();
    this.last = { snap:t, env:t, score:t, scoreChk:t, idle:t };
    this.ticker = null;
  }
  RoomRelay.prototype = {
    constructor: RoomRelay,
    get size() { return this.players.size; },
    get count() { return this.players.size; },
    addClient: function (sendFn, closeFn, o) {
      var self = this, now = this.now();
      var p = {
        id:0, name:'', ch:'luna', outfit:0, k:0, d:0, ping:0, joined:false, state:null, dirty:false,
        dead:false, deadAt:0, rl:{}, lastSeen:now, created:now, local:!!(o && o.local), dropped:this.closed,
        closeFn:closeFn, send:function (s) { if (!p.dropped) try { sendFn(s); } catch (e) {} }
      };
      if (this.closed) return { receive:noop, close:noop, get id() { return 0; } };
      this.clients.add(p);
      return { receive:function (str) { self._recv(p, str); }, close:function () { self._drop(p); }, get id() { return p.id; } };
    },
    loopback: function () {
      var client = null;
      var t = makeTransport({
        send:function (s) { if (client) client.receive(s); },
        close:function () { if (client) client.close(); }
      });
      client = this.addClient(
        function (s) { defer(function () { if (t.readyState === 1) t._deliver(s); }); },
        function () { defer(function () { t._closed(1000); }); },
        { local:true }
      );
      t.readyState = 1;
      return t;
    },
    _due: function (key, ms, now) {
      if (now - this.last[key] < ms) return false;
      this.last[key] = now;
      return true;
    },
    _bucket: function (p, name, max, win) {
      var now = this.now(), b = p.rl[name];
      if (!b || now - b.t >= win) b = p.rl[name] = { t:now, n:0 };
      return ++b.n <= max;
    },
    _broadcast: function (obj, except) {
      var s = typeof obj === 'string' ? obj : JSON.stringify(obj);
      this.players.forEach(function (p) { if (p !== except && p.joined) p.send(s); });
    },
    _pub: function (p) { return { id:p.id, name:p.name, ch:p.ch, outfit:p.outfit, k:p.k, d:p.d }; },
    _joined: function () { return Array.from(this.players.values()).filter(function (p) { return p.joined; }); },
    _scoreList: function () { return this._joined().map(function (p) { return { id:p.id, name:p.name, k:p.k, d:p.d, ping:p.ping }; }); },
    _uniqueName: function (base) {
      var taken = new Set();
      this.players.forEach(function (p) { taken.add(p.name.toLowerCase()); });
      if (!taken.has(base.toLowerCase())) return base;
      for (var i = 2; i < 100; i++) {
        var suf = String(i), cand = Array.from(base).slice(0, 16 - suf.length).join('') + suf;
        if (!taken.has(cand.toLowerCase())) return cand;
      }
      return base.slice(0, 12) + (Math.random() * 9999 | 0);
    },
    _system: function (text) { this._broadcast({ t:'chat', id:0, name:'', text:text }); },
    _kick: function (p, errMsg) {
      if (errMsg) sendJson(p, { t:'err', msg:errMsg });
      var f = p.closeFn;
      this._drop(p);
      if (f) try { f(); } catch (e) {}
    },
    _unseat: function (driver) {
      for (const p of this.players.values()) {
        const v = p.state?.veh;
        if (v?.of !== driver.id) continue;
        p.state.veh = null;
        p.dirty = true;
        sendJson(p, { t:'unseat', of:driver.id, seat:v.seat });
      }
    },
    _drop: function (p) {
      if (p.dropped) return;
      p.dropped = true;
      this.clients.delete(p);
      if (!p.joined || this.players.get(p.id) !== p) return;
      this.players.delete(p.id);
      this._unseat(p);
      if (!this.closing) {
        this._broadcast({ t:'leave', id:p.id });
        this._system(p.name + ' 離開了房間');
      }
      this.scoreDirty = true;
      this.log('- leave #' + p.id + ' ' + p.name);
    },
    _onJoin: function (p, m) {
      if (m.t !== 'join') return;
      if (this.players.size >= this.max) return this._kick(p, 'server full');
      var base = cleanStr(m.name, true);
      if (!base) return this._kick(p, 'bad name');
      p.name = this._uniqueName(base);
      p.ch = m.ch === 'jace' ? 'jace' : 'luna';
      p.outfit = intn(m.outfit, 0, 99, 0);
      p.id = this.nextId++;
      p.joined = true;
      this.players.set(p.id, p);
      var env = this.getEnv() || {};
      sendJson(p, {
        t:'welcome', id:p.id, tick:TICK_HZ, max:this.max, players:this._joined().map(this._pub),
        env:{ tod:num(env.tod,0,1,0.35), rain:num(env.rain,0,1,0) }
      });
      this._broadcast({ t:'join', player:this._pub(p) }, p);
      this._system(p.name + ' 加入了房間');
      this.scoreDirty = true;
      this.log('+ join #' + p.id + ' ' + p.name + ' (' + this.players.size + '/' + this.max + ')');
    },
    _recv: function (p, text) {
      if (p.dropped || typeof text !== 'string' || text.length > MAX_MSG) return;
      p.lastSeen = this.now();
      var m;
      try { m = JSON.parse(text); } catch (e) { return; }
      if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
      if (!p.joined) return this._onJoin(p, m);
      if (!Object.hasOwn(MSG_HANDLERS, m.t)) return;
      var handler = MSG_HANDLERS[m.t], rl = MSG_RL[m.t];
      if (handler && (!rl || this._bucket(p, m.t, rl[0], rl[1]))) handler(this, p, m);
    },
    _snapshot: function () {
      var players = this.players, dirty = [];
      if (players.size < 2) return players.forEach(function (p) { p.dirty = false; });
      players.forEach(function (p) {
        if (p.joined && p.dirty && p.state) {
          p.dirty = false;
          dirty.push({ p:p, js:JSON.stringify(Object.assign({ id:p.id }, p.state)) });
        }
      });
      if (!dirty.length) return;
      players.forEach(function (q) {
        if (!q.joined) return;
        var parts = dirty.filter(function (d) { return d.p !== q; }).map(function (d) { return d.js; });
        if (parts.length) q.send('{"t":"st","n":[' + parts.join(',') + ']}');
      });
    },
    step: function (now) {
      if (this.closed) return;
      if (now === undefined) now = this.now();
      if (this._due('snap', 1000 / TICK_HZ - 12, now)) this._snapshot();
      if (this._due('env', 3000, now)) {
        var e = this.getEnv() || {};
        this._broadcast({ t:'env', tod:Math.round(num(e.tod,0,1,0.35)*10000)/10000, rain:r2n(e.rain,0,1,0) });
      }
      if (this._due('scoreChk', 500, now) && (this.scoreDirty || now - this.last.score >= 2000)) {
        this.scoreDirty = false;
        this.last.score = now;
        if (this.players.size) this._broadcast({ t:'score', list:this._scoreList() });
      }
      if (this._due('idle', 5000, now)) {
        var self = this;
        Array.from(this.clients).forEach(function (p) {
          if (p.local) return;
          if (!p.joined && now - p.created > JOIN_GRACE_MS) self._kick(p);
          else if (p.joined && now - p.lastSeen > IDLE_MS) { self.log('~ timeout #' + p.id + ' ' + p.name); self._kick(p); }
        });
      }
    },
    start: function () {
      if (this.ticker || this.closed) return;
      var self = this;
      this.ticker = makeTicker(1000 / TICK_HZ, function () { self.step(self.now()); });
    },
    stop: function () { if (this.ticker) this.ticker.stop(); this.ticker = null; },
    shutdown: function (msg) {
      if (this.closed) return;
      this.stop();
      var self = this;
      this.closing = true;
      Array.from(this.clients).forEach(function (p) { self._kick(p, msg || 'room closed'); });
      this.closed = true;
    }
  };

  // ------------------------------------------------------------------ broker + WebRTC peer
  function broker(peerId, cb) {
    var ws = null, hb = null, opened = false, ended = false, timer = null;
    function finish(shouldClose) {
      ended = true;
      timer = clearT(timer);
      if (hb) hb.stop();
      hb = null;
      var w = ws;
      ws = null;
      detach(w, shouldClose);
    }
    function fail(why) { if (!ended) { finish(true); if (cb.error) cb.error(why); } }
    var self = {
      send: function (o) { try { if (ws && ws.readyState === 1) sendJson(ws, o); } catch (e) {} },
      close: function () { finish(true); }
    };
    try { ws = new WebSocket(BROKER + '?key=' + KEY + '&id=' + encodeURIComponent(peerId) + '&token=' + rndStr(10)); }
    catch (e) { defer(function () { fail('ctor'); }); return self; }
    timer = setTimeout(function () { fail('timeout'); }, SIGNAL_TIMEOUT);
    ws.onmessage = function (ev) {
      var m;
      try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (!m || typeof m.type !== 'string') return;
      if (!opened) {
        if (m.type === 'OPEN') {
          opened = true;
          timer = clearT(timer);
          hb = makeTicker(5000, function () { self.send({ type:'HEARTBEAT' }); });
          if (cb.open) cb.open();
        } else if (m.type === 'ID-TAKEN') { finish(true); if (cb.idTaken) cb.idTaken(); }
        else if (m.type === 'INVALID-KEY' || m.type === 'ERROR' || m.type === 'INVALID-PASSWORD') fail(m.type);
        return;
      }
      if (cb.message) try { cb.message(m); } catch (e) { console.error('[room] broker msg', e); }
    };
    ws.onerror = noop;
    ws.onclose = function () {
      if (ended) return;
      var wasOpen = opened;
      finish(false);
      if (wasOpen && cb.close) cb.close();
      else if (!wasOpen && cb.error) cb.error('closed');
    };
    return self;
  }

  // Shared RTCPeerConnection + ICE + data-channel lifecycle for host and guest.
  function wirePeer(opts) {
    var pc = new RTCPeerConnection({ iceServers:ICE });
    var game = null, fast = null, pend = [], outCands = [], remoteSet = false, readyOut = !opts.queueOut, disc = null;
    var onFail = opts.onFail || noop, onClose = opts.onClose || noop, onOpen = opts.onOpen || noop;
    var onMsg = function (ev) { if (typeof ev.data === 'string' && opts.onMsg) opts.onMsg(ev.data); };
    function bindGame(ch) {
      game = ch;
      ch.onmessage = onMsg;
      ch.onclose = onClose;
      if (opts.isHost && ch.readyState === 'open') onOpen();
      else ch.onopen = onOpen;
    }
    if (opts.isHost) {
      pc.ondatachannel = function (e) {
        if (e.channel.label === 'fast') { fast = e.channel; fast.onmessage = onMsg; }
        else if (e.channel.label === 'game') bindGame(e.channel);
      };
    } else {
      bindGame(pc.createDataChannel('game'));
      fast = pc.createDataChannel('fast', { ordered:false, maxRetransmits:0 });
      fast.onmessage = onMsg;
    }
    pc.onicecandidate = function (e) {
      if (!e.candidate) return;
      var c = e.candidate;
      var msg = { type:'CANDIDATE', dst:opts.dst, payload:{ candidate:{ candidate:c.candidate, sdpMid:c.sdpMid, sdpMLineIndex:c.sdpMLineIndex }, type:'data', connectionId:opts.cid } };
      if (readyOut) opts.sendSig(msg);
      else outCands.push(msg);
    };
    pc.onconnectionstatechange = function () {
      if (!pc) return;
      var st = pc.connectionState;
      if (st === 'failed') onFail();
      else if (st === 'closed') onClose();
      else if (st === 'disconnected' && !disc) disc = setTimeout(function () { disc = null; if (pc && pc.connectionState !== 'connected') onFail(); }, opts.discMs);
      else if (st === 'connected') disc = clearT(disc);
    };
    function sendDesc(type, desc, extra) {
      return pc.setLocalDescription(desc).then(function () {
        var d = pc.localDescription;
        opts.sendSig({ type:type, dst:opts.dst, payload:Object.assign({ sdp:{ type:d.type, sdp:d.sdp }, type:'data', connectionId:opts.cid }, extra) });
      });
    }
    function setRemote(sdp) {
      return pc.setRemoteDescription(sdp).then(function () {
        remoteSet = true;
        pend.forEach(function (c) { pc.addIceCandidate(c).catch(noop); });
        pend = [];
      });
    }
    return {
      setRemote: setRemote,
      answer: function (sdp) { return setRemote(sdp).then(function () { return pc.createAnswer(); }).then(function (a) { return sendDesc('ANSWER', a); }); },
      offer: function (extra) {
        return pc.createOffer().then(function (o) { return sendDesc('OFFER', o, extra); }).then(function () {
          readyOut = true;
          outCands.forEach(opts.sendSig);
          outCands = [];
        });
      },
      addCand: function (cand) {
        var ic;
        try { ic = new RTCIceCandidate(cand); } catch (e) { return; }
        if (remoteSet) pc.addIceCandidate(ic).catch(noop);
        else pend.push(ic);
      },
      send: function (s, fastPrefix, maxBuf) {
        if (fast && fast.readyState === 'open' && s.indexOf(fastPrefix) === 0 && (!maxBuf || fast.bufferedAmount < maxBuf)) {
          try { fast.send(s); return; } catch (e) {}
        }
        if (game && game.readyState === 'open') try { game.send(s); } catch (e) {}
      },
      close: function () {
        disc = clearT(disc);
        pend.length = outCands.length = 0;
        detach(game, true);
        detach(fast, true);
        detach(pc, true);
        game = fast = pc = null;
      }
    };
  }

  // ------------------------------------------------------------------ host & guest
  function host(relay) {
    return new Promise(function (resolve, reject) {
      if (!supported()) return reject(mkErr(ERR.unsupported));
      var tries = 0, closed = false, accepting = false, queue = [], peers = {}, br = null, closeTimer = null;
      var h = {
        code:'', peerId:'', brokerAlive:true,
        start: function () { accepting = true; var q = queue; queue = []; q.forEach(handleSig); },
        count: function () { return Object.keys(peers).length; },
        close: function () {
          if (closed) return;
          closed = true;
          queue.length = 0;
          try { relay.shutdown('room closed'); } catch (e) {}
          if (br) br.close();
          br = null;
          closeTimer = clearT(closeTimer);
          var keys = Object.keys(peers);
          if (keys.length) closeTimer = setTimeout(function () { closeTimer = null; keys.forEach(function (k) { drop(peers[k]); }); }, 400);
        }
      };
      function sendSig(o) { if (br) br.send(o); }
      function drop(rec) {
        if (!rec || rec.dead) return;
        rec.dead = true;
        rec.timer = clearT(rec.timer);
        rec.kickTimer = clearT(rec.kickTimer);
        delete peers[rec.key];
        if (rec.client) try { rec.client.close(); } catch (e) {}
        if (rec.peer) rec.peer.close();
        rec.client = rec.peer = null;
      }
      function handleSig(m) {
        if (closed || !m || !m.type) return;
        var pl = m.payload || {}, key = String(m.src) + '|' + String(pl.connectionId || '');
        if (m.type === 'OFFER') {
          if (!pl.sdp || peers[key] || typeof m.src !== 'string' || Object.keys(peers).length >= 24) return;
          var rec = { key:key, peer:null, client:null, dead:false, timer:null, kickTimer:null };
          var onDrop = function () { drop(rec); };
          try {
            rec.peer = wirePeer({
              isHost:true, dst:m.src, cid:pl.connectionId, discMs:8000, sendSig:sendSig,
              onMsg:function (data) { if (rec.client) rec.client.receive(data); },
              onFail:onDrop, onClose:onDrop,
              onOpen:function () {
                if (rec.client || rec.dead) return;
                rec.timer = clearT(rec.timer);
                rec.client = relay.addClient(
                  function (s) { if (rec.peer) rec.peer.send(s, '{"t":"st"', 262144); },
                  function () { if (!rec.kickTimer && !rec.dead) rec.kickTimer = setTimeout(onDrop, 300); }
                );
              }
            });
          } catch (e) { return; }
          peers[key] = rec;
          rec.timer = setTimeout(function () { rec.timer = null; if (!rec.client) drop(rec); }, HOST_HANDSHAKE_TIMEOUT);
          rec.peer.answer(pl.sdp).catch(function (e) { console.warn('[room] host handshake failed', e && e.message); drop(rec); });
        } else if (m.type === 'CANDIDATE') {
          if (peers[key] && peers[key].peer && pl.candidate) peers[key].peer.addCand(pl.candidate);
        } else if (m.type === 'LEAVE' && peers[key] && !peers[key].client) drop(peers[key]);
      }
      function attempt() {
        if (closed) return;
        if (++tries > 8) return reject(mkErr(ERR.broker));
        var code = genCode(), id = PREFIX + code, settled = false;
        br = broker(id, {
          open: function () { settled = true; h.code = code; h.peerId = id; resolve(h); },
          idTaken: function () { settled = true; attempt(); },
          error: function () { if (!settled) { settled = true; br = null; reject(mkErr(ERR.broker)); } },
          message: function (m) {
            if (m.type === 'OFFER' || m.type === 'CANDIDATE' || m.type === 'LEAVE') {
              if (accepting) handleSig(m);
              else queue.push(m);
            }
          },
          close: function () { h.brokerAlive = false; }
        });
      }
      attempt();
    });
  }

  function join(codeRaw) {
    var cancel = noop;
    var p = new Promise(function (resolve, reject) {
      var code = normalizeCode(codeRaw);
      if (!supported()) return reject(mkErr(ERR.unsupported));
      if (!code) return reject(mkErr(ERR.badCode));
      var hostId = PREFIX + code, myId = PREFIX + 'g-' + rndStr(8), cid = 'c' + rndStr(10);
      var done = false, br = null, peer = null, joinTimer = null;
      var transport = makeTransport({
        send:function (s) { if (peer) peer.send(s, '{"t":"s",', 0); },
        close:function () { teardown(); }
      });
      function teardown() {
        joinTimer = clearT(joinTimer);
        if (br) br.close();
        if (peer) peer.close();
        br = peer = null;
      }
      function fail(msg) {
        if (done) return;
        done = true;
        teardown();
        reject(mkErr(msg));
      }
      var failBroker = function () { fail(ERR.broker); };
      cancel = function () { fail('cancelled'); };
      joinTimer = setTimeout(function () { fail(ERR.timeout); }, JOIN_TIMEOUT);
      br = broker(myId, {
        open: function () {
          try {
            peer = wirePeer({
              isHost:false, queueOut:true, dst:hostId, cid:cid, discMs:10000,
              sendSig:function (o) { if (br) br.send(o); },
              onMsg:function (data) { transport._deliver(data); },
              onFail:function () { if (!done) fail(ERR.timeout); else transport._closed(1006); },
              onClose:function () { if (done) transport._closed(1006); },
              onOpen:function () {
                if (done) return;
                done = true;
                joinTimer = clearT(joinTimer);
                if (br) br.close();
                br = null;
                transport._opened();
                resolve(transport);
              }
            });
          } catch (e) { return fail(ERR.unsupported); }
          peer.offer({ label:'game', serialization:'none', reliable:true, browser:'chrome' }).catch(failBroker);
        },
        idTaken: failBroker, error: failBroker,
        close: function () { if (!done) fail(ERR.broker); },
        message: function (m) {
          if (done) return;
          if (m.type === 'EXPIRE') { if (m.src === hostId) fail(ERR.notFound); return; }
          if (m.src !== hostId) return;
          var pl = m.payload || {};
          if (pl.connectionId && pl.connectionId !== cid) return;
          if (m.type === 'ANSWER' && pl.sdp && peer) peer.setRemote(pl.sdp).catch(function () { fail(ERR.timeout); });
          else if (m.type === 'CANDIDATE' && pl.candidate && peer) peer.addCand(pl.candidate);
          else if (m.type === 'LEAVE') fail(ERR.notFound);
        }
      });
    });
    p.cancel = function () { cancel(); };
    return p;
  }

  var api = {
    version:6, BROKER:BROKER, PREFIX:PREFIX, ERR:ERR, supported:supported,
    genCode:genCode, normalizeCode:normalizeCode, host:host, join:join,
    RoomRelay:RoomRelay, makeTransport:makeTransport, makeTicker:makeTicker
  };
  if (inBrowser) {
    var R = window.Game.room = window.Game.room || {};
    for (var k in api) R[k] = api[k];
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
