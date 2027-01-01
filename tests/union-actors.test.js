'use strict';
const assert = require('node:assert/strict');
const vm = require('node:vm'), fs = require('node:fs');
const T = require('../lib/three.min.js');
const ctx = vm.createContext({THREE:T, console, document:{}});
ctx.window = ctx;
for (const name of ['core','char-rig','player','ai']) {
  const path = require.resolve('../js/'+name+'.js');
  vm.runInContext(fs.readFileSync(path,'utf8'), ctx, {filename:path});
}
const G = ctx.Game, P = G.player, A = G.ai, S = G.state;
const st = S.player = {hp:100,maxHp:100,armor:0,wanted:0,money:500,alive:true,pos:new T.Vector3(),yaw:0};
G.scene = new T.Scene();
G.camera = new T.PerspectiveCamera();
G.input = {keys:{}};
G.settings = {quality:'low',shadows:true};
G.world = {colliders:[],size:600};
S.running = true;
// main owns HP and story owns armor. Count calls to catch double absorption.
let absorbed=0;
G.absorbDamage = n => {
  absorbed++;
  const amount = Math.min(st.armor,n*.7);
  st.armor -= amount;
  return n-amount;
};
G.damagePlayer = n => { st.hp -= G.absorbDamage(n); };
G.modules.player.init(G);
G.modules.player.init(G);
S.cops.push({pos:st.pos.clone().add(new T.Vector3(0,0,10))});
for (const [armor,on,src,hp,left] of [
  [0,false,'cop',80,0], [40,false,'cop',94,26], [40,true,'cop',97,33],
  [0,true,'cop',90,0], [40,true,'fire',94,26], [4,true,'cop',94,0]
]) {
  Object.assign(P.cover,{on,amt:on?1:0,nx:0,nz:-1,peek:0});
  Object.assign(st,{hp:100,armor});
  absorbed=0;
  G.damagePlayer(20,src);
  assert.deepEqual([st.hp,st.armor,absorbed],[hp,left,1]);
}
S.cops.pop();
Object.assign(st,{hp:100,armor:0});
Object.assign(P.cover,{on:false,amt:0});
G.modules.ai.init(G);
function tick(n=1) {
  while (n--) {
    S.time = (S.time||0)+1/60;
    G.modules.player.update(1/60,G);
    G.modules.ai.update(1/60,G);
  }
}
for (const id of ['lucia','jason']) {
  const catalog = P.outfitCatalog(id);
  assert(catalog.length>=14);
  for (const o of catalog) {
    assert(P.previewOutfit(id,o.id));
    assert.equal(P.currentOutfit(id),'casual');
    assert(Number.isInteger(P.getLook(id).top));
  }
  assert(P.previewOutfit(id,null));
}
assert.equal(P.weaponList().length,18);
for (const w of P.weaponList()) {
  assert(P.giveWeapon(w.id));
  assert(P.selectWeapon(w.id));
  assert.equal(P.weapon.id,w.id);
  tick();
}
assert(P.giveAttachment('rifle','sight'));
assert(P.hasAttachment('rifle','sight'));
P.selectWeapon('rifle');
// A low rifle crosses the teller desk before the player's capsule reaches it.
// Check the actual mesh in world space, including recovery after aiming.
function rifleTip() {
  for (let i=0;i<30;i++) G.modules.player.update(1/60,G);
  P.mesh.updateMatrixWorld(true);
  let tip;
  P.mesh.traverseVisible(o=>{
    if (!o.isMesh || o.isSkinnedMesh) return;
    o.geometry.computeBoundingBox();
    const y=o.geometry.boundingBox.min.y;
    if (y < -.8) tip=o.localToWorld(new T.Vector3(0,y,0));
  });
  assert.ok(tip);
  return tip.y;
}
G.world.interiors=[{id:'testBank',kind:'bank'}];
const desk={interior:'testBank',kind:'prop',minX:-4,maxX:4,minZ:.4,maxZ:1.12,h:1.45};
for (const id of ['jason','lucia']) {
  P.switchCharacter(id,{force:true,instant:true});
  P.selectWeapon('rifle');
  st.pos.set(0,0,0);
  st.yaw=P.camYaw=0;
  S.interior=desk.interior;
  G.world.colliders.push(desk);
  assert.ok(rifleTip()>desk.h);
  assert.equal(P.aiming,false);
  G.input.rightDown=true;
  assert.ok(rifleTip()<1.8);
  assert.equal(P.aiming,true);
  G.input.rightDown=false;
  assert.ok(rifleTip()>desk.h);
  st.pos.z=-3;
  assert.ok(rifleTip()<1.1);
  G.world.colliders.pop();
  S.interior=null;
}
st.pos.set(0,0,0);
const ammo = P.ammoPools().rifle;
G.emit('pickup',{kind:'ammo',amount:30});
assert(P.ammoPools().rifle>ammo);
// Let the draw cooldown expire and verify a shot traverses the real event bus.
let shot;
G.on('shoot',event=>{ if (!event.fromAI) shot=event; });
for (let i=0;i<18;i++) G.modules.player.update(1/60);
const rounds = P.ammo.clip;
G.input.mouseDown=true;
G.modules.player.update(1/60);
G.input.mouseDown=false;
assert.equal(shot.weapon,'rifle');
assert.equal(P.ammo.clip,rounds-1);
assert(shot.dir.toArray().every(Number.isFinite));
const look = A.genLook('city','business');
const first = A.makeHuman(look), next = A.makeHuman(look);
const a = first.mesh, b = next.mesh;
assert.equal(a.material,G.charRig.getMaterials(true));
assert.equal(a.geometry.attributes.position,b.geometry.attributes.position);
assert.notEqual(a.geometry.attributes.color,b.geometry.attributes.color);
a.onBeforeRender(); b.onBeforeRender();
G.gfx.disposeObj(a,true);
assert(b.geometry.index.count);
A.poseHuman({...next,look,alive:true},1/60,3);
const swimmer = {...next,look,alive:true,mode:'swim',swimming:true,ph:2*Math.PI-0.1};
A.poseHuman(swimmer,0.1,1.8);
const stroke = swimmer.ph - 2*Math.PI;
assert(stroke > 0 && stroke < Math.PI);
assert(Math.abs(swimmer.rig.uaL.rotation.x + stroke) < 1e-9);
assert(Math.abs(swimmer.rig.uaR.rotation.x + stroke + Math.PI) < 1e-9);
assert.equal(b.skeleton.bones.length,17);
let disposed=0;
const dispose=b.skeleton.dispose.bind(b.skeleton);
b.skeleton.dispose=()=>{ disposed++; dispose(); };
G.gfx.disposeObj(b,true);
assert.equal(disposed,1);
const far=A.spawnPed(230,230,'suburb',{kind:'business'});
tick();
assert(!S.peds.includes(far));
const reused=A.spawnPed(3,0,'suburb');
assert.equal(reused.rig,far.rig);
tick(8);
assert.equal(reused.mesh.userData.lod,0);
assert(reused.mesh.geometry.groups.length>1);
const p = A.spawnPed(st.pos.x+1,st.pos.z,'city',{kind:'casual'});
let interacted;
G.on('npcInteract',e => interacted=e);
A.interact(p.id,'greet');
assert.equal(interacted.id,p.id);
G.world.interiors=[{id:'bank',kind:'bank',spawn:{x:0,z:0},counter:{x:2,z:0},guard:{x:3,z:1}}];
S.interior='bank';
G.emit('interiorEnter',{id:S.interior});
const people=A.interiorNpcs.slice();
assert.equal(p.mesh.visible,false);
assert(people.some(o=>o.role==='clerk') && people.some(o=>o.role==='guard'));
let released=0;
for (const o of people) o.mesh.geometry.addEventListener('dispose',()=>released++);
S.interior=null;
G.emit('interiorExit',{});
assert.equal(p.mesh.visible,true);
assert.equal(released,people.length);
G.world.roads=[[{x:60,z:0},{x:60,z:60},{x:0,z:60}]];
G.vehicle = {
  specs:{jet:{}},createVisual:()=>({mesh:new T.Group()}),
  spawn(type,x,z,yaw) {
    const v={type,pos:new T.Vector3(x,0,z),yaw,control:{},speed:0,radius:2};
    S.vehicles.push(v);
    return v;
  }
};
assert(A.spawnTrafficCar());
assert.equal(A.traffic[0].v.driver,'ai');
const jet=A.spawnJet();
assert(jet.isJet);
let freed=0;
jet.vis.dispose=()=>freed++;
jet.pos.set(st.pos.x,55,st.pos.z-110);
jet.yaw=jet.cool=0;
A.reportCrime(22);
tick(2);
assert.equal(jet.burst,9);
G.world.colliders.push({minX:st.pos.x-5,maxX:st.pos.x+5,minZ:st.pos.z-45,maxZ:st.pos.z-35,h:45});
tick();
assert.equal(jet.burst,0);
G.world.colliders.pop();
jet.leave=true;
jet.leaveT=14;
tick();
assert.equal(freed,1);
assert(!S.helis.includes(jet));
st.wanted=0;
A.clearCops();
assert(A.spawnHeli());
tick(60);
S.interior='shop';
assert.equal(P.canSwitch(),false);
S.interior=null;
let entered=0;
G.vehicle.tryEnter=()=>{
  entered++;
  st.vehicle={spec:{air:true},pos:new T.Vector3(8,80,10),speed:45,yaw:0};
};
G.vehicle.exit=()=>{ st.vehicle=null; G.emit('vehicleExited',{}); };
G.input.keys.KeyF=true;
G.modules.player.update(1/60);
assert.equal(entered,1);
assert.equal(st.pos.y,80);
G.input.keys.KeyF=false;
G.modules.player.update(1/60);
G.input.keys.KeyF=true;
G.modules.player.update(1/60);
assert.equal(st.vehicle,null);
assert(P.mesh.visible);
G.input.keys.KeyF=false;
assert.equal(G.errors.length,0);
console.log('PASS: wardrobes, equipment, pickup, shared buffers, NPC interaction, interior cleanup and aircraft');
