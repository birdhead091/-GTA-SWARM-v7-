'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
global.window = global;
global.THREE = require('../lib/three.min.js');
Object.defineProperty(global,'localStorage',{value:{}, configurable:true});
const original = Math.random;
let seed = 527193;
Math.random = () => ((seed = (Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
require('../js/core.js');
require('../js/world.js');
require('../js/char-rig.js');
function instrument(name, marker, hook) {
  const path = require.resolve('../js/'+name+'.js');
  const source = fs.readFileSync(path,'utf8');
  assert.ok(source.includes(marker));
  vm.runInThisContext(source.replace(marker,hook+marker),{filename:path});
}
instrument('ai','Game.modules.ai =', 'Game.sim={updatePed,removePed};');
const {state:S, world:w, sim, ai} = Game;
Game.scene=new THREE.Scene();
Game.camera=new THREE.PerspectiveCamera();
Game.settings={quality:'high',shadows:true};
Game.input={keys:{}};
const pp=new THREE.Vector3();
S.player={alive:true,hp:100,pos:pp,yaw:0,wanted:0,rep:0};
S.running=true;
Game.modules.ai.init(Game);
instrument('story','G.modules.story =',`G.probe={MISSIONS,syncWorldPlaces,updateClerks,
  get shops(){return shops},startActivity,updateActivity,abortActivity,get act(){return ACT},
  clearGang,clearCrew:()=>clearPeds(crew)};`);
const t=Game.probe;
Game.player={weapon:{id:'fists'}};
t.syncWorldPlaces();
const dist=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const roadRects=[...w.roadSurfaces,w.airport.runway,w.airport.apron];
function checkBirth(p) {
  const {x,z}=p.pos, r=p.radius;
  assert.ok(!w.collide(x,z,r) && !w.isWater(x,z));
  for (const q of roadRects) {
    assert.ok(x+r<q.x0 || x-r>q.x1 || z+r<q.z0 || z-r>q.z1,
      (p.role || 'officer')+' overlaps road at '+x+','+z);
  }
  assert.equal(p.mesh.position.x,x);
  assert.equal(p.mesh.position.z,z);
}
const spawnActor=ai.spawnPed;
ai.spawnPed=(...args)=>{
  const p=spawnActor(...args);
  if (p) checkBirth(p);
  return p;
};
for (const [x,z] of [[50,50],[39.9,0],[-398,0],[368,-60],[352,-70],[0,405]]) {
  const cop=ai.spawnCop(x,z,false);
  assert.ok(cop);
  checkBirth(cop);
}
ai.clearCops();
function clear() {
  t.abortActivity();
  t.clearGang();
  t.clearCrew();
  for (const p of S.peds.slice()) sim.removePed(p);
}
for (const s of t.shops) {
  pp.set(s.counter.x+5,0,s.counter.z);
  t.updateClerks(.05);
  assert.equal(dist(s.clerk.pos,s.counter),0);
}
assert.equal(t.shops.length,12);
clear();

function missionSteps(failure) {
  for (const m of t.MISSIONS) for (const [i,step] of m.steps.entries()) {
    const fight=step.type==='kill';
    if (!fight && !(m.id==='big_score' && step.r===8 && step.type==='goto' && step.label.includes('倉庫與'))) continue;
    seed=231;
    const c={data:{}};
    if (fight) m.steps[i-1].enter(c);
    step.enter(c);
    const target=c.data.shack || c.data.ware || c.data.beach;
    pp.set(target.x,0,target.z);
    c.target=target;
    S.time=(S.time||0)+2;
    if (failure) {
      assert.ok(step.fail(c));
      assert.equal(step.check(c),false);
    } else if (fight) {
      assert.equal(S.peds.length,m.id==='swamp_deal'?5:7);
      assert.equal(step.check(c),false);
      for (const p of S.peds) p.alive=false;
      assert.ok(step.check(c));
    } else {
      assert.equal(S.peds.length,2);
      for (const p of S.peds) assert.ok(dist(p.pos,target)<8);
      assert.ok(step.check(c));
      for (const p of S.peds) checkBirth(p);
      for (const q of roadRects)
        assert.ok(target.x<q.x0 || target.x>q.x1 || target.z<q.z0 || target.z>q.z1);
    }
    clear();
  }
}
missionSteps(false);
const sites=[[420,-60],[400,-60],[-415,360],[-410,430],[-405,425],[-410,-395],
  [-405,-260],[-410,270],[-380,430],[50,50],[375,200],[375,0],[360,400],
  [375,435],[-405,250],[310,-355],[285,0],[347,240]];
for (const [x,z] of sites) {
  assert.ok(!w.isWater(x,z) && !w.collide(x,z,.4));
  for (const id of ['arena','boxing','bodyguard','taxi','ambulance','vigilante','undercover']) {
    seed=98231;
    pp.set(x,0,z);
    S.player.vehicle=['taxi','ambulance','vigilante'].includes(id)?{speed:0,type:'sedan'}:null;
    assert.ok(t.startActivity(id),id);
    const o=t.act;
    if (id==='taxi'||id==='ambulance') {
      assert.ok(dist(o.ped.pos,o.pick)<4);
      t.updateActivity(.03);
      assert.ok(dist(o.ped.pos,o.pick)<4);
      checkBirth(o.ped);
      assert.equal(dist(S.objective.pos,o.pick),0);
      const vehicle=S.player.vehicle;
      S.player.vehicle=null;
      t.updateActivity(.03);
      assert.equal(dist(S.objective.pos,o.ped.pos),0);
      pp.set(o.ped.pos.x+4.1,0,o.ped.pos.z);
      t.updateActivity(.03);
      assert.equal(o.stage,'pickup');
      if (id==='taxi') {
        S.player.vehicle=vehicle;
        pp.set(o.pick.x+8.1,0,o.pick.z);
        t.updateActivity(.03);
        assert.equal(o.stage,'pickup');
        pp.set(o.pick.x+7.9,0,o.pick.z);
      } else pp.set(o.ped.pos.x+3.9,0,o.ped.pos.z);
    }
    if (id==='undercover') o.steps[1].onStart(o);
    for (let i=0;i<34 && t.act;i++) t.updateActivity(.1);
    assert.equal(t.act,o,id+' at '+x+','+z);
    if (id==='arena') {
      assert.equal(o.total,4);
      for (const n of [6,8]) {
        for (const p of S.peds) if (p.role==='gang' && p.alive) p.takeHit(500,'player');
        for (let i=0;i<40;i++) t.updateActivity(.1);
        assert.equal(o.total,n);
        assert.equal(S.peds.filter(p=>p.role==='gang' && p.alive).length,n);
      }
    }
    if (id==='vigilante') assert.equal(o.total,6);
    if (id==='bodyguard') assert.ok(o.vip.alive);
    if (id==='boxing') assert.ok(o.fighter.alive);
    if (id==='undercover') assert.equal(S.peds.filter(p=>p.role==='gang').length,3);
    if (o.pick) assert.equal(o.stage,'drop');
    clear();
  }
}
const spawn=ai.spawnPed;
ai.spawnPed=()=>null;
missionSteps(true);
S.player.vehicle={speed:0,type:'sedan'};
for (const id of ['taxi','ambulance','vigilante']) assert.equal(t.startActivity(id),false);
ai.spawnPed=spawn;
S.player.vehicle=null;
clear();

// Follow the actual VIP, including the pier, port quay and marina fingers.
// Check the swept footprint independently of the planner's safeFoot query.
let escortResult;
Game.on('activityEnd',e=>{if (e.id==='bodyguard') escortResult=e;});
function checkEscortPosition(x,z) {
  assert.ok(!w.collide(x,z,.4), 'VIP intersects an obstacle at '+x+','+z);
  assert.ok(!w.isWater(x,z) && !w.isWater(x-.4,z) && !w.isWater(x+.4,z) &&
    !w.isWater(x,z-.4) && !w.isWater(x,z+.4), 'VIP leaves dry ground at '+x+','+z);
  for (const q of roadRects)
    assert.ok(x+.4<q.x0 || x-.4>q.x1 || z+.4<q.z0 || z-.4>q.z1, 'VIP overlaps a road');
}
for (const [x,z] of [...sites,[70,-417],[-120,-415],[340,-394],[318,-425]]) {
  seed=63175;
  pp.set(x,0,z);
  escortResult=null;
  assert.ok(t.startActivity('bodyguard'), 'no route at '+x+','+z);
  const o=t.act, p=o.vip;
  assert.equal(o.wps.length,3);
  let last=p.pos, travelled=0, enemies=0;
  for (const goal of o.wps) {
    assert.ok(dist(last,goal)>=60 && dist(last,goal)<=110);
    last=goal;
  }
  for (let i=0;t.act && i<2400;i++) {
    const before=p.pos.clone();
    pp.copy(before);
    const attackers=S.peds.filter(q=>q.alive && q.role==='gang');
    if (attackers.length) {
      assert.equal(o.wi,2);
      t.updateActivity(.2);
      assert.equal(dist(before,p.pos),0);
      for (const q of attackers) { enemies++; q.takeHit(500,'player'); }
    }
    const dt=i%13===0?.05:.2;
    t.updateActivity(dt);
    const d=dist(p.pos,before);
    assert.ok(d<=1.9*dt+1e-6);
    travelled+=d;
    for (let j=1;j<=4;j++) checkEscortPosition(before.x+(p.pos.x-before.x)*j/4,
      before.z+(p.pos.z-before.z)*j/4);
  }
  assert.ok(escortResult?.success, 'VIP did not arrive at '+x+','+z);
  assert.equal(enemies,3);
  assert.ok(travelled>=180);
  clear();
}
// A missing route must not leave an actor. Distance and timeout still fail.
const safeFoot=ai.safeFoot;
ai.safeFoot=()=>false;
pp.set(420,0,-60);
assert.equal(t.startActivity('bodyguard'),false);
assert.equal(S.peds.length,0);
ai.safeFoot=safeFoot;
for (const reason of ['distance','timeout','death']) {
  escortResult=null;
  pp.set(420,0,-60);
  assert.ok(t.startActivity('bodyguard'));
  const o=t.act, initial=o.vip.pos.clone();
  pp.set(initial.x-25,0,initial.z);
  t.updateActivity(.2);
  assert.equal(dist(o.vip.pos,initial),0);
  if (reason==='distance') pp.set(0,0,0);
  if (reason==='timeout') o.left=.1;
  if (reason==='death') o.vip.takeHit(500,'player');
  for (let i=0;i<80 && t.act;i++) t.updateActivity(.2);
  assert.equal(t.act,null);
  assert.equal(escortResult.success,false);
  clear();
}

// End a second invitation mid-crossing. Finish the validated route, then
// enforce the same pavement limits as ordinary pedestrians.
for (const dismiss of [false,true]) {
  pp.set(37,0,1);
  const p=ai.spawnPed(37,0,'city',{kind:'casual'});
  p.pers='friendly'; p.mood=80;
  assert.ok(ai.interact(p.id,'follow').ok);
  let crossed=false;
  for (let i=0;i<750;i++) {
    pp.x=Math.min(68,37+i*.08);
    const prev=p.pos.clone();
    sim.updatePed(p,.04,true);
    assert.ok(dist(prev,p.pos)<=.241);
    assert.ok(!w.collide(p.pos.x,p.pos.z,p.radius));
    if (!crossed && p.pos.x>48 && p.pos.x<52) {
      crossed=true;
      if (dismiss) p.comp.t=.01;
    }
    if (crossed && !p.crossing && dismiss) assert.ok(p.pos.x>=60.4);
  }
  assert.ok(crossed);
  if (dismiss) assert.equal(p.comp,null);
  else assert.ok(dist(p.pos,pp)<4);
  clear();
}
// Reproduce the moving-car case with real vehicle collision handling.
instrument('vehicle','Game.modules.vehicle =','Game.hitTest=runOverPeds;');
for (const direction of [-1,1,0]) {
  S.vehicles=[];
  pp.set(37,0,1);
  const p=ai.spawnPed(37,0,'city',{kind:'casual'});
  p.pers='friendly'; p.mood=80;
  assert.ok(ai.interact(p.id,'follow').ok);
  pp.set(64,0,1);
  const v=direction && Game.vehicle.spawn('sedan',50,30,direction<0?Math.PI:0);
  if (v) v.speed=13;
  for (let i=0;i<180;i++) {
    S.time+=.04;
    sim.updatePed(p,.04,true);
    if (v) { v.pos.z+=direction*.52; Game.hitTest(v); }
    assert.ok(p.alive);
    if (i===25) assert.ok(direction<0 ? p.pos.x<39.6 : p.pos.x>40);
  }
  assert.ok(p.pos.x>60.4);
  clear();
}
Math.random=original;
console.log('PASS: 18 activity sites, 22 escort routes, mission anchors, missing actors and invited crossings');
