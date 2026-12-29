'use strict';

var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ROOT = path.resolve(__dirname, '..');

function loadCore(extraCtx) {
  var code = fs.readFileSync(path.join(ROOT, 'js', 'core.js'), 'utf8');
  var win = {};
  var ctx = Object.assign({
    window: win,
    console: { error: function () {}, warn: function () {}, log: function () {} },
    setTimeout: setTimeout,
    clearTimeout: clearTimeout
  }, extraCtx || {});
  ctx.globalThis = ctx;
  vm.runInNewContext(code, ctx, { filename: 'js/core.js' });
  return win.Game;
}

var passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('ok - ' + name);
}

test('on() returns working unsubscribe, ignores non-functions, prevents duplicates', function () {
  var G = loadCore();
  var calls = 0;
  var fn = function (d) { calls += d; };

  var noop = G.on('ping', null);
  assert.strictEqual(typeof noop, 'function');
  noop();
  assert.strictEqual(G.listenerCount('ping'), 0);

  var unsub1 = G.on('ping', fn);
  var unsub2 = G.on('ping', fn);
  assert.strictEqual(G.listenerCount('ping'), 1);

  G.emit('ping', 5);
  assert.strictEqual(calls, 5);

  unsub1();
  assert.strictEqual(G.listenerCount('ping'), 0);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(G._h, 'ping'), false);

  unsub2(); // idempotent
  G.emit('ping', 5);
  assert.strictEqual(calls, 5);
});

test('off(e, f) removes exact handler; off(e) clears event and deletes empty slot', function () {
  var G = loadCore();
  var log = [];
  var a = function () { log.push('a'); };
  var b = function () { log.push('b'); };
  var c = function () { log.push('c'); };

  G.on('ev', a);
  G.on('ev', b);
  G.on('other', c);
  assert.strictEqual(G.listenerCount('ev'), 2);
  assert.strictEqual(G.listenerCount(), 3);

  G.off('ev', a);
  assert.strictEqual(G.listenerCount('ev'), 1);
  G.emit('ev');
  assert.deepStrictEqual(log, ['b']);

  G.off('ev', b);
  assert.strictEqual(G.listenerCount('ev'), 0);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(G._h, 'ev'), false);

  G.on('ev', a);
  G.on('ev', b);
  G.off('ev');
  assert.strictEqual(G.listenerCount('ev'), 0);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(G._h, 'ev'), false);
  assert.strictEqual(G.listenerCount('other'), 1);
  assert.strictEqual(G.listenerCount(), 1);
});

test('once(e, f) fires once and off(e, f) cancels unfired once listener', function () {
  var G = loadCore();
  var count = 0;
  var fn = function (v) { count += v; };

  G.once('boot', fn);
  assert.strictEqual(G.listenerCount('boot'), 1);
  G.emit('boot', 3);
  G.emit('boot', 3);
  assert.strictEqual(count, 3);
  assert.strictEqual(G.listenerCount('boot'), 0);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(G._h, 'boot'), false);

  // cancel via off(e, f) before firing
  G.once('boot', fn);
  assert.strictEqual(G.listenerCount('boot'), 1);
  G.off('boot', fn);
  assert.strictEqual(G.listenerCount('boot'), 0);
  G.emit('boot', 10);
  assert.strictEqual(count, 3);

  // cancel via returned unsubscriber
  var unsub = G.once('boot', fn);
  unsub();
  G.emit('boot', 10);
  assert.strictEqual(count, 3);
});

test('once() listener fires strictly once when a handler re-emits the same event', function () {
  var G = loadCore();
  var count = 0;
  var reemitted = false;
  var reemitter = function () {
    if (reemitted) return;
    reemitted = true;
    G.emit('nest', 'inner');
  };

  G.on('nest', reemitter);
  G.once('nest', function () { count++; });

  G.emit('nest', 'outer');
  assert.strictEqual(count, 1, 'once listener must run only once across nested emit');
  assert.strictEqual(G.listenerCount('nest'), 1, 'only the ordinary listener remains');
});

test('snapshot iteration: off() on self or sibling inside emit() never skips remaining handlers', function () {
  var G = loadCore();
  var order = [];
  var h1 = function () {
    order.push('h1');
    G.off('tick', h1);
    G.off('tick', h2);
  };
  var h2 = function () { order.push('h2'); };
  var h3 = function () { order.push('h3'); };

  G.on('tick', h1);
  G.on('tick', h2);
  G.on('tick', h3);

  G.emit('tick');
  assert.deepStrictEqual(order, ['h1', 'h2', 'h3']);
  assert.strictEqual(G.listenerCount('tick'), 1);

  order.length = 0;
  G.emit('tick');
  assert.deepStrictEqual(order, ['h3']);
});

test('emit() isolates exceptions, records into Game.errors capped at 50, reportError handles string/Error without DOM', function () {
  var logged = [];
  var G = loadCore({
    console: { error: function () { logged.push(Array.prototype.slice.call(arguments)); } }
  });
  var siblingRan = 0;

  G.on('boom', function () { throw new Error('kaboom'); });
  G.on('boom', function () { siblingRan++; });

  G.emit('boom');
  assert.strictEqual(siblingRan, 1);
  assert.strictEqual(G.errors.length, 1);
  assert.strictEqual(G.errors[0].source, 'event:boom');
  assert.strictEqual(G.errors[0].message, 'kaboom');
  assert.ok(G.errors[0].stack.indexOf('kaboom') >= 0);
  assert.strictEqual(G.errors[0].recovery, '');
  assert.strictEqual(typeof G.errors[0].ts, 'number');
  assert.strictEqual(logged.length, 1);

  // string error + recovery note + 50-entry cap
  for (var i = 0; i < 60; i++) {
    G.reportError('test:cap', 'err-' + i, i === 59 ? 'recovered' : '');
  }
  assert.strictEqual(G.errors.length, 50);
  assert.strictEqual(G.errors[0].message, 'err-10');
  assert.strictEqual(G.errors[49].message, 'err-59');
  assert.strictEqual(G.errors[49].recovery, 'recovered');
});

test('setDebug(true/false) works cleanly without DOM or localStorage and detects URL/localStorage', function () {
  var G = loadCore();
  assert.strictEqual(G.debug, false);
  assert.strictEqual(G.setDebug(true), true);
  assert.strictEqual(G.debug, true);
  G.reportError('test:nodom', 'safe without document');
  assert.strictEqual(G.setDebug(false), false);
  assert.strictEqual(G.debug, false);

  // URL ?debug=1
  var G2 = loadCore({ location: { search: '?foo=1&debug=1' } });
  assert.strictEqual(G2.debug, true);

  // localStorage persistence
  var store = {};
  var G3 = loadCore({
    localStorage: {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
      setItem: function (k, v) { store[k] = String(v); }
    }
  });
  assert.strictEqual(G3.debug, false);
  G3.setDebug(true);
  assert.strictEqual(store['gtaswarm.debug'], '1');
  var G4 = loadCore({
    localStorage: {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
      setItem: function (k, v) { store[k] = String(v); }
    }
  });
  assert.strictEqual(G4.debug, true);
});

test('room.js makeTicker terminates worker and revokes Blob URL on error and stop', function () {
  var roomCode = fs.readFileSync(path.join(ROOT, 'js', 'room.js'), 'utf8');
  var revoked = [], terminated = 0, workers = [];
  function FakeWorker(u) {
    this.url = u;
    this.onmessage = null;
    this.onerror = null;
    workers.push(this);
  }
  FakeWorker.prototype.terminate = function () { terminated++; };
  function FakeBlob(parts) { this.parts = parts; }

  var ctx = {
    module: { exports: {} },
    exports: {},
    Worker: FakeWorker,
    Blob: FakeBlob,
    URL: {
      createObjectURL: function () { return 'blob:fake-' + (workers.length + 1); },
      revokeObjectURL: function (u) { revoked.push(u); }
    },
    setInterval: function () { return 42; },
    clearInterval: function () {},
    console: { error: function () {}, warn: function () {}, log: function () {} }
  };
  vm.runInNewContext(roomCode, ctx, { filename: 'js/room.js' });
  var room = ctx.module.exports;

  // Case 1: normal stop
  var t1 = room.makeTicker(100, function () {});
  assert.strictEqual(workers.length, 1);
  t1.stop();
  assert.strictEqual(terminated, 1);
  assert.deepStrictEqual(revoked, ['blob:fake-1']);

  // Case 2: worker error fallback revokes Blob URL immediately
  var t2 = room.makeTicker(100, function () {});
  assert.strictEqual(workers.length, 2);
  workers[1].onerror();
  assert.strictEqual(terminated, 2);
  assert.deepStrictEqual(revoked, ['blob:fake-1', 'blob:fake-2']);
  t2.stop();
});

test('story.js double init does not duplicate listeners and mission errors recover safely', function () {
  var coreCode = fs.readFileSync(path.join(ROOT, 'js', 'core.js'), 'utf8');
  var storyCode = fs.readFileSync(path.join(ROOT, 'js', 'story.js'), 'utf8');
  var win = {};
  var ctx = {
    window: win,
    console: { error: function () {}, warn: function () {}, log: function () {} },
    setTimeout: setTimeout,
    clearTimeout: clearTimeout
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(coreCode, ctx, { filename: 'js/core.js' });
  win.Game.state = {
    running: true, time: 10, timeOfDay: 0.5,
    player: { pos: { x: 0, y: 0, z: 0 }, yaw: 0, hp: 100, maxHp: 100, money: 0, wanted: 0, vehicle: null, alive: true },
    vehicles: [], peds: [], cops: []
  };
  vm.runInNewContext(storyCode, ctx, { filename: 'js/story.js' });

  win.Game.modules.story.init();
  var countAfterFirst = win.Game.listenerCount();
  win.Game.modules.story.init();
  assert.strictEqual(win.Game.listenerCount(), countAfterFirst, 'double init must not leak duplicate listeners');

  // Inject a throwing step check into fresh_start and verify safe recovery
  var m0 = win.Game.story.missions[0];
  var origCheck = m0.steps[0].check;
  m0.steps[0].check = function () { throw new Error('broken mission step'); };
  assert.strictEqual(win.Game.story.startMission('fresh_start'), true);
  assert.strictEqual(win.Game.story.isActive(), true);

  win.Game.modules.story.update(0.016);
  m0.steps[0].check = origCheck;

  assert.strictEqual(win.Game.story.isActive(), false, 'broken mission should be aborted');
  assert.strictEqual(win.Game.state.story.activeMission, null);
  assert.strictEqual(win.Game.state.story.lockSwitch, false);
  assert.strictEqual(win.Game.state.mission, null);
  assert.strictEqual(win.Game.state.objective, null);
  assert.ok(win.Game.errors.some(function (e) {
    return e.source === 'story:mission' && e.message === 'broken mission step' && e.recovery === '已安全中止異常任務避免卡死';
  }), 'error should be reported with recovery note');
});

test('story.js re-init during an active mission preserves mission state, lockSwitch and listener count', function () {
  var coreCode = fs.readFileSync(path.join(ROOT, 'js', 'core.js'), 'utf8');
  var storyCode = fs.readFileSync(path.join(ROOT, 'js', 'story.js'), 'utf8');
  var win = {};
  var ctx = {
    window: win,
    console: { error: function () {}, warn: function () {}, log: function () {} },
    setTimeout: setTimeout,
    clearTimeout: clearTimeout
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(coreCode, ctx, { filename: 'js/core.js' });
  win.Game.state = {
    running: true, time: 10, timeOfDay: 0.5,
    player: { pos: { x: 0, y: 0, z: 0 }, yaw: 0, hp: 100, maxHp: 100, money: 0, wanted: 0, vehicle: null, alive: true },
    vehicles: [], peds: [], cops: []
  };
  vm.runInNewContext(storyCode, ctx, { filename: 'js/story.js' });

  win.Game.modules.story.init();
  assert.strictEqual(win.Game.story.startMission('fresh_start'), true);
  assert.strictEqual(win.Game.story.isActive(), true);
  assert.strictEqual(win.Game.state.story.activeMission, 'fresh_start');
  assert.strictEqual(win.Game.state.story.lockSwitch, true);
  var countBefore = win.Game.listenerCount();

  win.Game.modules.story.init();

  assert.strictEqual(win.Game.story.isActive(), true, 'active mission run must survive re-init');
  assert.strictEqual(win.Game.state.story.activeMission, 'fresh_start', 'activeMission must not be wiped');
  assert.strictEqual(win.Game.state.story.lockSwitch, true, 'lockSwitch must stay locked during mission');
  assert.strictEqual(win.Game.listenerCount(), countBefore, 're-init must not duplicate listeners');
});

console.log('ALL ' + passed + ' TESTS PASSED');
