const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const THREE = require('../lib/three.min.js');

test('new game resets both inventories and ammo but retains permanent attachments', () => {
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
    return { G, P: G.player, leave: ctx.leave };
  }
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
