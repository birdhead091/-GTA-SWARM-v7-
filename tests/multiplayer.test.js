'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { setTimeout: wait } = require('node:timers/promises');
const vm = require('node:vm');
const fs = require('node:fs');
const THREE = require('../lib/three.min.js');
const { RoomRelay } = require('../js/room');

async function until(check) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await wait(20);
  }
  assert.fail(String(check));
}

function client(t, url, name) {
  const ctx = vm.createContext({ THREE, console, performance, setInterval, clearInterval, setTimeout, clearTimeout,
    WebSocket: class extends WebSocket { constructor(url) { super(url); ctx.socket = this; } }
  });
  ctx.window = ctx;
  for (const mod of ['core', 'vehicle', 'room', 'net'])
    vm.runInContext(fs.readFileSync(require.resolve('../js/' + mod), 'utf8'), ctx);
  const g = ctx.Game;
  g.state.running = true;
  g.state.player = { alive: true, pos: new THREE.Vector3(), yaw: 0, hp: 100 };
  if (g.vehicle.isHeli) {
    g.scene = new THREE.Scene();
    g.modules.vehicle.init();
  } else {
    // v7 has no aircraft models. Record the same update/dispose calls until vehicle.js is merged.
    for (const type of ['plane', 'jet', 'helicopter']) g.vehicle.specs[type] = { air: type !== 'helicopter', heli: type === 'helicopter' };
    g.vehicle.createVisual = () => ({ mesh: new THREE.Group(), update() {}, dispose() {} });
  }
  const create = g.vehicle.createVisual;
  g.vehicle.createVisual = (...args) => {
    const model = create(...args), { update, dispose } = model;
    model.ticks = 0;
    model.update = (dt, pose) => { model.ticks++; update.call(model, dt, pose); };
    model.dispose = () => { model.disposed = true; dispose.call(model); };
    return model;
  };
  g.modules.net.init();
  if (url) g.net.connect(url, name);
  t.after(() => g.net.disconnect());
  g.tick = () => g.modules.net.update(0.1);
  g.drop = () => ctx.socket.close();
  return g;
}

async function flightPackets(a, b) {
  const remote = b.net.list[0], close = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-6, value + ' vs ' + expected);
  async function fly(type, fields) {
    const before = remote._head;
    a.state.player.vehicle = { type, pos: new THREE.Vector3(200, 0, 0), speed: 20, yaw: 0, steerSm: .5, ...fields };
    a.tick();
    await until(() => remote._head !== before);
    b.tick();
    assert.ok(remote.dist > 120);
    return remote._ghost;
  }
  const plane = await fly('plane', { pAng: .25, bank: .6, rotorSpeed: .5, thr: 1, gY: 10 });
  assert.equal(plane.ticks, 1);
  assert.equal(remote.pose.bank, .6);
  if (plane.info) {
    close(plane.info.bodyG.rotation.z, -.6);
    close(plane.info.bodyG.rotation.x, -.25);
    close(plane.info.rotorG.rotation.z, 2.4);
  }
  await fly('plane', { pAng: 0, bank: 0, rotorSpeed: 0, thr: 0, gY: 0 });
  const fields = ['pitch', 'bank', 'rotorSpeed', 'thr', 'gY'];
  for (const key of fields) assert.equal(remote.pose[key], 0);
  if (plane.info) {
    close(plane.info.bodyG.rotation.z, 0);
    close(plane.info.rotorG.rotation.z, 2.4);
  }
  await fly('plane', {});
  for (const key of fields) assert.equal(remote.pose[key], undefined);
  if (plane.info) {
    close(plane.info.bodyG.rotation.z, -.35);
    close(plane.info.rotorG.rotation.z, 7.2);
  }
  await fly('plane', { pAng: NaN, bank: '0', rotorSpeed: null, thr: true, gY: Infinity });
  for (const key of fields) assert.equal(remote.pose[key], undefined);
  await fly('plane', { pAng: 2, bank: -2, rotorSpeed: 4, thr: -1, gY: -30000 });
  assert.deepEqual(fields.map(k => remote.pose[k]), [.8, -.95, 1, 0, -20000]);
  const heli = await fly('helicopter', {});
  assert.ok(plane.disposed && !plane.mesh.parent);
  assert.equal(heli.ticks, 1);
  if (heli.info) {
    close(heli.info.rotorG.rotation.y, 3.4);
    close(heli.info.bodyG.rotation.x, .084);
  }
  await fly('helicopter', { rotorSpeed: .75, gY: 0 });
  if (heli.info) {
    close(heli.info.rotorG.rotation.y, 5.95);
    close(heli.info.bodyG.rotation.x, 0);
  }
  await fly('helicopter', { rotorSpeed: 0 });
  if (heli.info) close(heli.info.rotorG.rotation.y, 5.95);
  const car = await fly('sedan', {});
  assert.ok(heli.disposed && !heli.mesh.parent);
  assert.equal(car.ticks, 0);
  a.state.player.vehicle = null;
  a.tick();
  await until(() => car.disposed);
}

test('loopback HTTP allowlist, WebSocket driving, boarding, exit and reconnect', async t => {
  const child = spawn(process.execPath, [require.resolve('../server')], {
    env: { ...process.env, PORT: '0', SWARM_HOST: '127.0.0.1', MAX_PLAYERS: '8' }, stdio: ['ignore', 'pipe', 'inherit']
  });
  t.after(() => child.kill());
  let log = '';
  child.stdout.on('data', data => { log += data; });
  await until(() => /SERVER_READY port=\d+/.test(log));
  const host = '127.0.0.1:' + log.match(/port=(\d+)/)[1];
  const http = 'http://' + host, url = 'ws://' + host + '/ws';
  for (const file of ['/', '/css/style.css', '/js/core.js', '/lib/three.min.js', '/assets/textures/grass/diff.jpg', '/assets/hdri/urban_street_01_1k.hdr'])
    assert.equal((await fetch(http + file, { method: 'HEAD' })).status, 200, file);
  for (const file of ['/.git/config', '/.env', '/js/.env', '/server.js', '/tests/multiplayer.test.js', '/js/%2e%2e%2fserver.js'])
    assert.equal((await fetch(http + file)).status, 404, file);
  assert.equal((await fetch(http, { headers: { Origin: 'https://example.invalid' } })).status, 403);
  const a = client(t, url, '甲'), b = client(t, url, '乙');
  await until(() => a.net.list.length === 1 && b.net.list.length === 1);
  let chat, shot, damage, killer;
  b.damagePlayer = amount => { damage = amount; };
  a.on('netKill', e => { killer = e.killer; });
  b.state.player.pos.z = 4;
  b.tick();
  await until(() => a.net.list[0]._n);
  a.tick();
  b.on('netChat', e => { if (e.id) chat = e.text; });
  b.on('shoot', e => { shot = e; });
  a.net.sendChat('hello');
  a.emit('shoot', { pos: new THREE.Vector3(), dir: new THREE.Vector3(0, 0, 1), weapon: 'rifle', silenced: true });
  await until(() => chat === 'hello' && shot?.silenced && damage > 0);
  b.emit('playerDied');
  await until(() => killer === a.net.id);
  await wait(550);
  b.tick();
  await flightPackets(a, b);
  for (const type of ['sedan', 'motorbike', 'boat', 'helicopter', 'plane', 'jet']) {
    const v = a.state.player.vehicle = { type, pos: new THREE.Vector3(), speed: 0, yaw: 0, rotorSpeed: .8, thr: .6, pAng: .3, bank: .4 };
    a.tick();
    await until(() => b.net.list[0].veh?.ty === type);
    b.tick();
    b.state.player.pos.copy(b.net.list[0].pos);
    const rider = b.vehicle.seatCount ? b.vehicle.tryEnter() : b.net.board();
    assert.ok(rider?.isRider);
    b.tick();
    await until(() => a.net.list[0].veh?.of === a.net.id);
    assert.equal(a.net.list[0].veh.seat, 1);
    v.pos.set(40, 12, 20);
    v.speed = 44;
    a.tick();
    await until(() => b.net.list[0].veh?.sp === 44);
    b.tick();
    assert.equal(rider.pos.y, 12);
    assert.equal(rider.speed, 44);
    assert.equal(rider.thr, .6);
    assert.equal(rider.pAng, .3);
    assert.equal(rider.rotorSpeed, .8);
    if (b.vehicle.isHeli && (rider.spec.air || rider.spec.heli)) assert.equal(b.vehicle.exit(), null);
    if (type === 'jet') break;
    if (type === 'sedan') {
      b.vehicle.exit();
      b.tick();
      await until(() => !a.net.list[0].veh);
    }
    a.state.player.vehicle = null;
    a.tick();
    await until(() => !b.state.player.vehicle && !b.net.list[0].veh);
  }
  const id = a.net.id, jet = b.net.list[0]._ghost;
  a.drop();
  await until(() => !b.net.list.length && !b.state.player.vehicle);
  assert.ok(jet.disposed && !jet.mesh.parent);
  await until(() => a.net.connected && a.net.id !== id && b.net.list.length === 1);
  b.net.disconnect();
  await until(() => !a.net.list.length);
  assert.equal(b.net.connected, false);
  assert.equal(a.errors.length + b.errors.length, 0);
});

test('shared relay rejects malformed state, duplicate seats and invalid motorcycle seats', () => {
  const relay = new RoomRelay();
  function join(name) {
    const c = relay.addClient(() => {}, () => {});
    c.receive(JSON.stringify({ t: 'join', name }));
    return veh => c.receive(JSON.stringify({ t: 's', p: [0, 0, 0], veh }));
  }
  const drive = join('a'), b = join('b'), c = join('c');
  drive({ ty: 'plane', rotorSpeed: '0', bank: null, pitch: false, thr: {}, gY: [] });
  const wire = () => JSON.parse(JSON.stringify(relay.players.get(1).state.veh));
  for (const key of ['pitch', 'bank', 'rotorSpeed', 'thr', 'gY']) assert.ok(!(key in wire()));
  drive({ ty: 'plane', rotorSpeed: -1, bank: 2, pitch: -3, thr: 5, gY: 30000 });
  assert.deepEqual(['pitch', 'bank', 'rotorSpeed', 'thr', 'gY'].map(k => wire()[k]), [-1, .95, 0, 1, 20000]);
  drive({ ty: 'motorbike' });
  b({ of: 1, seat: 1 });
  c({ of: 1, seat: 1 });
  assert.equal(relay.players.get(3).state.veh, null);
  c({ of: 1, seat: 2 });
  assert.equal(relay.players.get(3).state.veh, null);
  const p = relay.players.get(2);
  relay._recv(p, '{"t":"s","p":[null,0,1]}');
  relay._recv(p, '{"t":"__proto__"}');
  assert.equal(p.state.veh.of, 1);
  drive(null);
  assert.equal(p.state.veh, null);
});

test('room host and guest use the same boarding protocol over local transports', async t => {
  const a = client(t), b = client(t);
  let relay;
  a.room.supported = b.room.supported = () => true;
  a.room.host = async r => {
    relay = r;
    return { code: 'ABCDE', start() {}, close() { r.shutdown(); } };
  };
  b.room.join = async () => relay.loopback();
  await a.net.hostRoom('host');
  await b.net.joinRoom('ABCDE', 'guest');
  await flightPackets(a, b);
  a.state.player.vehicle = { type: 'jet', pos: new THREE.Vector3(), thr: .7 };
  a.tick();
  await until(() => b.net.list[0].veh?.ty === 'jet');
  b.tick();
  assert.equal(b.net.board().thr, .7);
  b.tick();
  await until(() => a.net.list[0].veh?.seat === 1);
  a.net.disconnect();
  await until(() => !b.net.connected && !b.state.player.vehicle);
  assert.equal(relay.count, 0);
});
