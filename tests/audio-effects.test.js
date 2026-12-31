'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

class AudioMock {
  sampleRate = 44100;
  currentTime = 0;
  state = 'running';
  destination = {};
  sources = [];
  createBuffer() { return { getChannelData: () => new Float32Array(16) }; }
  createGain() {
    const param = () => ({
      setTargetAtTime(v) { this.value = v; }, setValueAtTime(v) { this.value = v; },
      linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {}
    });
    return { connect() {}, gain: param(), frequency: param(), detune: param(), Q: param() };
  }
  createBiquadFilter() { return this.createGain(); }
  createDynamicsCompressor() { return this.createGain(); }
  createOscillator() {
    const s = this.createGain();
    s.start = () => this.sources.push(s);
    s.stop = t => { s.stopped = t; };
    return s;
  }
  createBufferSource() { return this.createOscillator(); }
  suspend() { this.state = 'suspended'; }
  resume() { this.state = 'running'; }
}

function setup(AudioContext) {
  const ctx = vm.createContext({ AudioContext, console, setInterval: () => 1 });
  ctx.window = ctx;
  for (const mod of ['core', 'audio'])
    vm.runInContext(fs.readFileSync(require.resolve('../js/' + mod), 'utf8'), ctx);
  const g = ctx.Game;
  Object.assign(g.state, { running: true, player: { pos: { x: 0, y: 0, z: 0 } } });
  g.modules.audio.init(g);
  g.modules.audio.init(g);
  g.emit('start');
  return g;
}

test('audio remains optional', () => {
  const g = setup();
  g.emit('weaponSfx', { kind: 'flame', on: true });
  g.emit('vehicleBurning', { vehicle: g.state.player });
  g.modules.audio.update(.1);
  assert.ok(!g.audio.ctx);
  assert.equal(g.errors.length, 0);
});

test('aircraft and flame loops stop, events bind once and radio mute is independent', () => {
  const g = setup(AudioMock), ac = g.audio.ctx;
  const voices = () => ac.sources.filter(s => s.stopped == null);
  const base = voices().length;
  g.emit('start');
  assert.equal(g.audio.ctx, ac);
  assert.ok(g.audio.toggleMusic());
  const tick = () => g.modules.audio.update(.1);
  for (const type of ['plane', 'jet', 'plane']) {
    g.state.player.vehicle = { type, speed: 30, rotorSpeed: .7, thr: .9 };
    tick();
    tick();
    assert.equal(voices().length, base + 4);
  }
  g.state.player.vehicle = null;
  g.emit('vehicleExited');
  assert.equal(voices().length, base);
  for (let i = 0; i < 2; i++) g.emit('weaponSfx', { kind: 'flame', on: true });
  assert.equal(voices().length, base + 1);
  g.emit('netStatus', { status: 'offline' });
  assert.equal(voices().length, base);
  const n = ac.sources.length;
  g.emit('weaponSfx', { kind: 'reload' });
  assert.equal(ac.sources.length, n + 2);
  g.emit('shoot', { weapon: 'sniper', silenced: true });
  assert.equal(ac.sources.length, n + 6);
  g.emit('footstep', { surface: 'grass', run: true });
  assert.equal(ac.sources.length, n + 7);
  g.emit('vehicleBurning', { vehicle: g.state.player });
  assert.equal(ac.sources.length, n + 9);
  assert.equal(voices().length, base);
  g.state.paused = true;
  g.emit('pause');
  assert.equal(ac.state, 'suspended');
  g.state.paused = false;
  g.emit('pause');
  assert.equal(ac.state, 'running');
  assert.equal(g.audio.muted, true);
  assert.equal(g.errors.length, 0);
});
