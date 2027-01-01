const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const THREE = require('../lib/three.min.js');

function fixture() {
  const saves = new Map([['gta_swarm_quality', 'mid'], ['unrelated', 'keep']]);
  function boot() {
    const ctx = vm.createContext({
      THREE, console, document: {},
      addEventListener(name, fn) { if (name === 'beforeunload') ctx.leave = fn; },
      localStorage: {
        getItem: key => saves.get(key),
        setItem: (key, value) => saves.set(key, value),
        removeItem: key => saves.delete(key)
      }
    });
    ctx.window = ctx;
    for (const name of ['core', 'char-rig', 'player', 'story']) {
      const file = require.resolve('../js/' + name + '.js');
      vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: file });
    }
    const G = ctx.Game;
    G.scene = new THREE.Scene();
    G.camera = new THREE.PerspectiveCamera();
    G.state.player = { pos: new THREE.Vector3(), hp: 100, alive: true, money: 2000, yaw: 0 };
    G.modules.player.init(G);
    G.modules.story.init(G);
    return { G, P: G.player, leave: ctx.leave, storage: ctx.localStorage };
  }
  return { saves, boot };
}

test('late tab cannot undo a reset or erase newer attachments', () => {
  const { boot } = fixture();
  const stale = boot(), a = boot();
  a.P.giveWeapon('rifle');
  a.P.giveAttachment('rifle', 'mag');
  a.leave();
  stale.P.addAmmo('pistol', 1);
  stale.leave();
  assert(boot().P.hasAttachment('rifle', 'mag'));
  const old = boot();
  boot().G.story.reset();
  old.P.addAmmo('pistol', 2);
  old.leave();
  assert(!boot().P.hasArmsProgress());
});

test('ammo purchase charges once even on immediate exit', () => {
  const { boot } = fixture();
  const a = boot();
  assert(a.G.story.save(true));
  assert(a.G.story.v8.refillAmmo(200));
  a.leave();
  const b = boot();
  assert.equal(b.G.state.player.money, 1800);
  assert.equal(b.P.ammo.reserve, a.P.ammo.reserve);
});

test('a shot counts as progress and keeps its magazine across reloads', () => {
  const { boot } = fixture();
  const { G, P, leave } = boot();
  G.input = { keys: {} };
  G.world = { colliders: [], size: 600 };
  G.state.running = true;
  G.emit('start');
  for (let i = 0; i <= 30; i++) {
    G.state.time = i / 60;
    G.input.mouseDown = i === 30;
    G.modules.player.update(1/60, G);
  }
  assert.equal(P.ammo.clip, 11);
  leave();
  const next = boot();
  assert.equal(next.P.ammo.clip, 11);
  assert(next.P.hasArmsProgress());
});

test('legacy story without outfits does not unlock street', () => {
  const { saves, boot } = fixture();
  saves.set('gtaswarm.save', JSON.stringify({ v: 1, money: 4321 }));
  const { G, P } = boot();
  G.emit('start');
  assert.equal(G.state.player.money, 4321);
  for (const id of ['lucia', 'jason']) assert.deepEqual([...P.ownedOutfits(id)], ['casual']);
});

test('failed storage write preserves the previous campaign and gear', () => {
  const { saves, boot } = fixture();
  const a = boot();
  a.P.giveWeapon('rifle');
  a.leave();
  a.G.story.save(true);
  const before = new Map(saves);
  a.storage.setItem = () => { throw Error('quota'); };
  assert.equal(a.G.story.reset(), false);
  assert.deepEqual(saves, before);
  assert(a.P.selectWeapon('rifle'));
});

test('failed campaign removal leaves the loaded equipment alone', () => {
  const a = fixture().boot();
  a.P.giveWeapon('rifle');
  assert(a.G.story.save(true));
  a.storage.removeItem = () => { throw Error('blocked'); };
  assert.equal(a.G.story.reset(), false);
  assert(a.P.selectWeapon('rifle'));
});

test('failed purchase write does not charge or refill', () => {
  const a = fixture().boot();
  assert(a.G.story.save(true));
  const reserve = a.P.ammo.reserve;
  a.storage.setItem = () => { throw Error('quota'); };
  assert.equal(a.G.story.v8.refillAmmo(200), false);
  assert.equal(a.G.state.player.money, 2000);
  assert.equal(a.P.ammo.reserve, reserve);
  assert.equal(a.G.story.v8.buyOutfit('lucia', 'street', 260).ok, false);
  assert.equal(a.P.currentOutfit('lucia'), 'casual');
  assert(!a.G.story.v8.outfitOwned('lucia', 'street'));
  assert.equal(a.G.state.player.money, 2000);
});

test('a rejected grant is refunded with or without the equipment transaction helper', () => {
  const { G, P } = fixture().boot();
  for (const helper of [P.tryEquipment, undefined]) {
    P.tryEquipment = helper;
    assert.equal(G.story.v8.spend(500, 'weapon', () => false), false);
    assert.equal(G.state.player.money, 2000);
  }
});

test('stale campaign cannot buy or reset after another tab saved', () => {
  const { boot } = fixture();
  const a = boot(), b = boot();
  assert(b.G.story.save(true));
  assert.equal(a.G.story.v8.spend(500, 'weapon', () => a.P.giveWeapon('rifle')), false);
  assert(!a.P.selectWeapon('rifle'));
  assert.equal(a.G.story.reset(), false);
  assert.equal(a.G.state.player.money, 2000);
});

test('paid rifle and extended magazine persist with cash, failed second write rolls back', () => {
  const { boot, saves } = fixture();
  const a = boot();
  assert(a.G.story.v8.spend(1500, 'weapon', () => a.P.giveWeapon('rifle')));
  const b = boot();
  assert(b.P.selectWeapon('rifle'));
  assert.equal(b.G.state.player.money, 500);
  const before = new Map(saves), write = b.storage.setItem;
  b.storage.setItem = (k, v) => { if (k === 'gtaswarm.save') throw Error('quota'); write(k, v); };
  const buy = () => b.G.story.v8.spend(200, 'weapon', () => b.P.giveAttachment('rifle', 'mag'));
  assert.equal(buy(), false);
  assert.equal(b.G.state.player.money, 500);
  assert(!b.P.hasAttachment('rifle', 'mag'));
  b.leave();
  assert.deepEqual(saves, before);
  b.storage.setItem = write;
  assert(buy());
  const c = boot();
  assert.equal(c.G.state.player.money, 300);
  assert(c.P.hasAttachment('rifle', 'mag'));
});

test('legacy gear accepts empty and extended clips and defaults invalid ammo', () => {
  const { boot, saves } = fixture();
  saves.set('gtaswarm_arms_v8', JSON.stringify({
    owned: { rifle: 1 }, att: { rifle: { mag: 1 } }, pool: { pistol: -1 },
    clips: { pistol: 0, rifle: 44 }
  }));
  const { P } = boot();
  assert.equal(P.ammo.clip, 0);
  assert.equal(P.ammo.reserve, 120);
  assert(P.selectWeapon('rifle'));
  assert.equal(P.ammo.clip, 44);
  assert.equal(P.ammo.max, 45);
});

test('new game resets both inventories and ammo but retains permanent attachments', () => {
  const { saves, boot } = fixture();
  const first = boot(), p = first.P;
  const inventory = player => JSON.stringify(player.weaponList().map(w => [w.id, w.owned, w.clip, w.reserve]));
  const initial = inventory(p);
  assert.equal(p.hasArmsProgress(), false);
  assert.ok(p.giveWeapon('rifle'));
  assert.ok(p.giveAttachment('rifle', 'mag'));
  assert.ok(p.addAmmo('pistol', 30));
  assert.ok(first.G.story.v8.buyOutfit('lucia', 'street', 260).ok);
  assert.ok(first.G.story.v8.buyOutfit('jason', 'suit', 300).ok);
  first.leave();

  const next = boot();
  next.G.emit('start');
  assert.ok(next.P.hasArmsProgress());
  assert.ok(next.P.selectWeapon('rifle'));
  assert.equal(next.P.ammo.max, 45);
  assert.equal(next.P.currentOutfit('lucia'), 'street');
  assert.equal(next.P.currentOutfit('jason'), 'suit');
  next.P.previewOutfit('lucia', 'winter');
  next.G.story.reset();
  const resetSave = saves.get('gtaswarm_arms_v8');
  assert.equal(JSON.parse(resetSave).owned.rifle, undefined);
  next.leave();
  assert.equal(saves.get('gtaswarm_arms_v8'), resetSave);
  for (const { G, P } of [next, boot()]) {
    assert.equal(P.hasArmsProgress(), false);
    assert.equal(inventory(P), initial);
    assert.equal(P.weapon.id, 'pistol');
    assert.equal(P.selectWeapon('rifle'), false);
    assert.equal(G.state.weaponWheel.n, 6);
    for (const id of ['lucia', 'jason']) {
      assert.equal(P.currentOutfit(id), 'casual');
      assert.deepEqual([...P.ownedOutfits(id)], ['casual']);
      assert.ok(!P.outfitCatalog(id).some(o => o.previewing));
    }
    assert.ok(P.giveWeapon('rifle'));
    assert.ok(P.selectWeapon('rifle'));
    assert.equal(P.ammo.max, 45);
    assert.ok(P.hasAttachment('rifle', 'mag'));
    assert.equal(G.errors.length, 0);
  }
  assert.equal(saves.get('gta_swarm_quality'), 'mid');
  assert.equal(saves.get('unrelated'), 'keep');
});
