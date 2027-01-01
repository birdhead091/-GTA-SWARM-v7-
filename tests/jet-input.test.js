'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
global.window = global;
global.THREE = require('../lib/three.min.js');
require('../js/core.js');
require('../js/vehicle.js');

const s = Game.state;
Object.assign(s, { running: true, player: { alive: true } });
Game.input = { keys: {} };
let capture;
// Run the UI capture listener without building the HUD or drawing the phone.
const ui = fs.readFileSync(require.resolve('../js/ui.js'), 'utf8');
const setup = ui.indexOf('    loadBest();', ui.indexOf('  function init(game)'));
const ready = ui.indexOf('    setTimeout(', setup);
const bound = ui.indexOf('    }, true);', ready) + '    }, true);'.length;
assert.ok(setup > 0 && ready > setup && bound > ready);
vm.runInNewContext(ui.slice(0, setup) + `
  openPhone = () => PH.open = true;
  closePhone = () => PH.open = false;
` + ui.slice(ready, bound) + ' return;' + ui.slice(bound), {
  window: { Game, addEventListener(type, fn) { if (type === 'keydown') capture = fn; } },
  THREE, setTimeout() {}
});
Game.modules.ui.init(Game);

function up(repeat = false) {
  let stopped = false;
  capture({ code: 'ArrowUp', repeat, preventDefault() {}, stopPropagation() { stopped = true; } });
  if (!stopped) Game.input.keys.ArrowUp = true; // main.js bubble listener
  return [!!Game.input.keys.ArrowUp, Game.ui.isPhoneOpen()];
}
for (const type of ['jet', 'plane', 'helicopter']) {
  s.player.vehicle = { type, driver: 'player' };
  assert.deepEqual(up(), [true, false], type);
  assert.deepEqual(up(true), [true, false]);
  Game.input.keys.ArrowUp = false;
  assert.deepEqual(up(), [true, false]);
  Game.emit('vehicleExited', { vehicle: s.player.vehicle });
  s.player.vehicle = null;
  assert.deepEqual(up(true), [false, false]);
}
for (const vehicle of [null, { type: 'sedan', driver: 'player' },
  { type: 'jet', driver: 'rider', isRider: true }, { type: 'jet', driver: 'player', dead: true }]) {
  s.player.vehicle = vehicle;
  assert.deepEqual(up(), [false, true]);
  s.player.vehicle = { type: 'jet', driver: 'player' };
  assert.deepEqual(up(), [false, false], 'open phone retains priority');
}
s.paused = true;
assert.deepEqual(up(), [false, false]);
s.paused = false;
assert.deepEqual(up(true), [false, false], 'repeat after input reset');
assert.deepEqual(up(), [true, false]);
s.player.vehicle = { type: 'helicopter', driver: 'player' };
Game.emit('vehicleEntered', { vehicle: s.player.vehicle });
assert.deepEqual(up(true), [false, false], 'held key cannot transfer between aircraft');
for (const flag of ['uiModal', 'paused']) {
  s[flag] = true;
  assert.deepEqual(up(), [false, false], flag);
  s[flag] = false;
}
