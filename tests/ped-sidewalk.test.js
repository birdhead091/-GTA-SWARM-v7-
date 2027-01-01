'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
global.window = global;
Object.defineProperty(global, 'localStorage', { value: {}, configurable: true });
global.THREE = require('../lib/three.min.js');
require('../js/core.js');
require('../js/world.js');
require('../js/char-rig.js');
// Run the real population loop in isolation, including its four-frame LOD cadence.
const src = fs.readFileSync(require.resolve('../js/ai.js'), 'utf8');
vm.runInThisContext(src.replace('function initPed(p, x, z, zone, kind) {',
  '$& p.life = (p.life || 0) + 1;').replace('Game.modules.ai =', `
  Game.pedTest = {
    tick(dt) { frame++; clock += dt; managePeds(dt); },
    clear() { for (const p of S.peds.slice()) removePed(p); },
    scare, updatePed
  };
  Game.modules.ai =`));
const {state: S, world: w, pedTest: sim} = Game;
Game.scene = new THREE.Scene();
Game.camera = new THREE.PerspectiveCamera();
Game.settings = {quality:'high', shadows:true};
Game.input = {keys:{}};
S.player = {alive:true, hp:100, pos:new THREE.Vector3(), yaw:0, wanted:0, rep:0};
S.running = true;
Game.modules.ai.init(Game);

// Independent footprint oracle from world.js flatW road meshes, including
// square ends on local roads, Ocean Drive, and the airfield.
const roads = [];
for (const x of [-350,-250,-150,-50,50,150,250,300]) roads.push([x-10,-360,x+10,360]);
for (let z=-350; z<=350; z+=100) roads.push([-360,z-10,310,z+10]);
for (const [x0,z0,x1,z1,r] of [
  [-398,-200,-350,-200,4],[-398,-200,-398,200,4],[-398,200,-350,200,4],
  [-300,350,-300,405,5],[-300,405,250,405,5],[250,350,250,405,5],
  [-250,-405,-250,-350,6],[-250,-405,250,-405,6],[250,-405,250,-350,6]
]) roads.push([x0-r,z0-r,x1+r,z1+r]);
roads.push([347,-96,360,-56],[360,-122,376,66]);
function onRoad(x,z,r) {
  for (const [a,b,c,d] of roads)
    if (x+r>a && x-r<c && z+r>b && z-r<d) return true;
  return false;
}
function paved(x,z,r) {
  const i = Math.round(x/100)+3, j = Math.round(z/100)+3;
  if (i>=0 && i<6 && j>=0 && j<7) {
    const b = w.blocks[i*7+j], dx = Math.abs(x-b.cx), dz = Math.abs(z-b.cz);
    if (Math.max(dx,dz)+r<=40 && (b.park ? Math.min(dx,dz)+r<=2.5 : Math.max(dx,dz)-r>=34)) return true;
  }
  if (x-r>=260 && x+r<=290 && Math.abs(z)+r<=340 && Math.abs(z-Math.round(z/100)*100)+r<=40) return true;
  if (x-r>=310 && x+r<=326 && z-r>=-360 && z+r<=445) return true;
  if (x-r>=260 && x+r<=310 && z-r>=360 && z+r<=368) return true;
  if (x-r>=300 && x+r<=380 && z-r>=-368 && z+r<=-360) return true;
  if (x-r>=-345 && x+r<=300 && z-r>=-425 && z+r<=-411) return x+r<=-113 || x-r>=-87;
  return false;
}

let birthRoad=0, samples=0, births=0, road=0, bad=0, teleports=0, active=0, eligible=0, swimmers=0;
let ticks=0, ms=0, minimum=Infinity, total=0, count=0;
const originalRandom = Math.random, collide = w.collide;
const sites = [[0,0],[50,50],[-100,-320],[300,50],[341,190],[-398,80],[0,405],[80,-405]];
for (const seed of [17,809,4921]) {
  Math.random = Game.u.mkRng(seed);
  const prev = new Map();
  for (const [x,z] of sites) {
    S.player.pos.set(x,0,z);
    if (seed!==809) sim.clear(); // otherwise exercise live despawn and pooling
    if (seed!==809) prev.clear();
    for (let i=0;i<600;i++) {
      const dt = i<90 ? 0.15 : i%17===0 ? 0.28 : i%9===0 ? 0.09 : 1/30;
      if (i===210) for (const p of S.peds) sim.scare(p,x,z,6,true);
      const t = performance.now();
      sim.tick(dt);
      ms+=performance.now()-t; ticks++;
      if (i>=100) { minimum=Math.min(minimum,S.peds.length); total+=S.peds.length; count++; }
      if (i===100) assert.equal(S.peds.length,44);
      for (const p of S.peds) {
        const {x:px,z:pz}=p.pos, last=prev.get(p), old=last && last.life===p.life ? last : null;
        samples++;
        if (!old) births++;
        if (onRoad(px,pz,p.radius)) { road++; if (!old) birthRoad++; }
        if (p.swimmer) swimmers++;
        if (w.collide(px,pz,p.radius)) bad++;
        if (!p.swimmer || !old) {
          const r=p.radius;
          if (!paved(px,pz,r) || w.isWater(px,pz) || w.isWater(px-r,pz-r) || w.isWater(px-r,pz+r) ||
              w.isWater(px+r,pz-r) || w.isWater(px+r,pz+r)) bad++;
        } else if (px<310+p.radius || pz< -360+p.radius) bad++;
        if (old) {
          const d=Math.hypot(px-old.x,pz-old.z);
          if (d>6*(old.acc+dt)+1e-6) teleports++;
          if (p.acc===0 && i>=100) { eligible++; if (d>0.001) active++; }
        }
        prev.set(p,{x:px,z:pz,acc:p.acc,life:p.life});
      }
      for (const p of prev.keys()) if (!S.peds.includes(p)) prev.delete(p);
    }
  }
}
console.log({ticks,samples,births,birthRoad,road,bad,teleports,minimum,mean:total/count,swimmers,active:active/eligible,msPerTick:ms/ticks});
assert.equal(road+bad+teleports,0);
assert.ok(total/count>=43.9);
assert.ok(active/eligible>0.5);
sim.clear();
S.player.pos.set(0,0,0);
let calls=0;
w.collide=()=>{calls++;return {nx:1,nz:0,pen:1};};
for (let i=0;i<100;i++) sim.tick(0.2);
assert.equal(S.peds.length,0);
assert.ok(calls<=3200);
w.collide=collide;
for (let i=0;i<90;i++) sim.tick(0.2);
assert.equal(S.peds.length,44);
sim.clear();
// A forced public request at an intersection must resolve before insertion.
const ped = Game.ai.spawnPed(50,50,'city',{kind:'casual'});
assert.ok(ped && paved(ped.pos.x,ped.pos.z,ped.radius));
assert.ok(!onRoad(ped.pos.x,ped.pos.z,ped.radius));
sim.clear();
for (const {counter} of w.shops) {
  if (!counter) continue;
  const clerk=Game.ai.spawnPed(counter.x,counter.z,false,{storyRole:'clerk'});
  clerk.role='clerk';
  sim.updatePed(clerk,0.2,true);
  assert.equal(clerk.pos.x,counter.x);
  assert.equal(clerk.pos.z,counter.z);
}
sim.clear();
// A companion across Ocean Drive and a solid barrier across the
// promenade exercise steering under sustained pressure toward a road.
const walker=Game.ai.spawnPed(314,100,'beach',{kind:'casual'});
S.player.pos.set(280,0,100);
walker.comp={t:60};
for (let i=0;i<180;i++) {
  sim.updatePed(walker,0.16,true);
  assert.ok(paved(walker.pos.x,walker.pos.z,0.4));
  assert.ok(!onRoad(walker.pos.x,walker.pos.z,0.4));
}
sim.clear();
for (const [x,z] of [[-405.2,0],[-209.7,411.9],[20.1,-398.1],[-87.5,-397.6]]) {
  const p=Game.ai.spawnPed(x,z,false);
  if (p) assert.ok(paved(p.pos.x,p.pos.z,p.radius));
}
sim.clear();
const trapped=Game.ai.spawnPed(314,0,'beach',{kind:'casual'});
trapped.walkDir=1; trapped.tx=314; trapped.tz=30; trapped.idle=0;
w.collide=(x,z,r)=>z+r>=3 ? {nx:0,nz:-1,pen:1} : collide(x,z,r);
let furthest=0;
for (let i=0;i<200;i++) {
  sim.updatePed(trapped,0.15,true);
  assert.ok(trapped.pos.z+0.4<3 && !onRoad(trapped.pos.x,trapped.pos.z,0.4));
  furthest=Math.min(furthest,trapped.pos.z);
}
assert.ok(furthest < -5,'must turn back when the entire path is blocked');
w.collide=collide;
sim.clear();
// Recorded narrow gap between furniture and the inner edge of the paving.
const stuck=Game.ai.spawnPed(20.541,-34.837,'city',{kind:'casual'});
const start=stuck.pos.clone();
stuck.idle=0;
stuck.tx=21; stuck.tz=-37;
let escaped=false;
for (let i=0;i<300;i++) {
  sim.updatePed(stuck,1/30,true);
  if (stuck.pos.distanceTo(start)>0.5) escaped=true;
  assert.ok(!w.collide(stuck.pos.x,stuck.pos.z,stuck.radius));
}
assert.ok(escaped);
sim.clear();
const follower=Game.ai.spawnPed(37,0,'city',{kind:'casual'});
const partner=Game.ai.spawnPed(63,0,'city',{kind:'casual'});
follower.mode='couple'; follower.isFollower=true; follower.partner=partner;
for (let i=0;i<200;i++) {
  if (i===100) sim.scare(follower,34,0,5,true);
  sim.updatePed(follower,.12,true);
  assert.ok(follower.pos.x<40 && !onRoad(follower.pos.x,follower.pos.z,.4));
}
sim.clear();
// A moving animation can still be trapped. Measure net range before panic.
let rng=44177;
Math.random=()=>((rng=(Math.imul(rng,1664525)+1013904223)>>>0)/4294967296);
const gap=Game.ai.spawnPed(234.83935398197727,72.50623800870592,'city',{kind:'casual'});
// Third actor from the recorded sequence, independent of pooled looks.
Object.assign(gap,{mode:'normal',speed:1.932900183624588,idle:0.12398656643927097,
  walkDir:-1,tx:237,tz:61.46});
const initial=gap.pos.clone();
S.player.pos.copy(initial);
let range=0;
for (let i=0;i<2700;i++) {
  const previous=gap.pos.clone();
  sim.updatePed(gap,.05,true);
  assert.ok(gap.pos.distanceTo(previous)<=.301);
  assert.ok(!onRoad(gap.pos.x,gap.pos.z,gap.radius) && !w.collide(gap.pos.x,gap.pos.z,gap.radius));
  assert.ok(S.peds.includes(gap));
  range=Math.max(range,gap.pos.distanceTo(initial));
}
assert.ok(range>5,'must actually leave the 1 m oscillation pocket');
sim.clear();
Game.settings.quality='low';
S.player.pos.set(0,0,0);
for (let i=0;i<80;i++) sim.tick(0.2);
assert.equal(S.peds.length,18);
Math.random=originalRandom;
