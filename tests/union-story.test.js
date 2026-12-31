/* Run with node --test tests/union-story.test.js */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

test('campaign progression, activity gating, retry and saved rewards', () => {
  const saves = new Map();
  const window = {
    addEventListener() {},
    localStorage: {
      getItem: key => saves.get(key),
      setItem: (key, value) => saves.set(key, value),
      removeItem: key => saves.delete(key)
    }
  };
  for (const file of ['core', 'story']) {
    const source = fs.readFileSync(path.join(__dirname, '../js', file + '.js'), 'utf8');
    vm.runInNewContext(source, { window, console }, { filename: file + '.js' });
  }
  const G = window.Game, s = G.state, story = G.story;
  const player = { alive: true, pos: { x: 0, z: 0 }, hp: 100, money: 0 };
  Object.assign(s, { running: true, time: 0, player, vehicles: [], peds: [] });
  G.vehicle = { spawn(type, x, z) {
    const car = { type, pos: { x, z }, hp: 100 };
    s.vehicles.push(car);
    return car;
  } };
  const tick = (dt = 0.25) => { s.time += dt; G.modules.story.update(dt); };
  G.modules.story.init();
  assert.equal(story.missions.length, 8);
  assert.equal(story.getActivities().activities.length, 19);
  assert.equal(story.shards.length, 20);
  assert.ok(story.getActivities().bounties.every(b => b.target > 0 && b.reward > 0));
  assert.equal(story.v8.buyItem('drink', -1).ok, false);
  assert.equal(story.v8.spend(-10), false);
  assert.equal(player.money, 0);
  assert.equal(story.startMission('finale'), false);
  assert.ok(story.startActivity('arena'));
  assert.equal(story.startMission('fresh_start'), false);
  story.abortActivity();
  assert.ok(story.startMission('fresh_start'));
  tick();
  assert.ok(s.storyDialogue);
  const played = story.stats.timePlayed;
  s.paused = true;
  G.modules.story.update(3);
  assert.equal(story.stats.timePlayed, played);
  s.paused = false;
  story.abortMission();
  assert.ok(story.retry());
  let rewards = 0;
  for (const mission of story.missions) {
    if (!story.isActive()) assert.ok(story.startMission(mission.id), mission.id);
    assert.equal(story.startActivity('arena'), false);
    for (let i = 0; i < 100 && story.isActive(); i++) {
      const step = mission.steps[s.mission.current];
      if (step.type === 'vehicle') player.vehicle = s.vehicles.at(-1);
      if (step.type === 'goto' || step.type === 'hold') player.vehicle = null;
      if (step.type === 'rob') G.emit('shopRobbed', { ok: true, kind: 'convenience' });
      if (step.type === 'switch') G.emit('characterSwitched', { id: 'jason' });
      if (step.type === 'escape') { player.wanted = 0; player.pos.x += 120; }
      if (s.objective) Object.assign(player.pos, s.objective.pos);
      tick();
    }
    assert.ok(story.progress.completed.includes(mission.id), mission.id);
    assert.equal(story.progress.lockSwitch, false);
    rewards += mission.reward;
    assert.equal(player.money, rewards);
    player.wanted = 0;
    player.vehicle = null;
  }
  assert.equal(story.progress.storyComplete, true);
  player.money = 0;
  assert.ok(story.load());
  assert.equal(player.money, rewards);
  assert.equal(G.errors.length, 0);
});
