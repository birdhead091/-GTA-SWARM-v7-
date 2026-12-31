'use strict';
const assert = require('assert');
const T = require('../lib/three.min.js');
const fs = require('fs');
const vm = require('vm');
const handlers = new Set();
const Game = { on(name, fn) {
  assert.strictEqual(name, 'settingsChanged');
  handlers.add(fn);
  return () => handlers.delete(fn);
} };
const source = fs.readFileSync(require.resolve('../js/char-rig.js'), 'utf8');
const context = { window: { THREE: T, Game }, Float32Array, Uint16Array };
vm.runInNewContext(source, context);
vm.runInNewContext(source, context);
assert.strictEqual(handlers.size, 1);
const R = Game.charRig;
assert.strictEqual(T.REVISION, '128');

// Fabric contrast uses the mean of the quantized grayscale pixels.
{
  const data = new Uint8ClampedArray([0,0,0,255, 8,0,0,255]);
  const document = { createElementNS() {}, createElement() {
    return { getContext() { return {
      canvas: this, drawImage() {}, putImageData(img) { this.canvas.pixels = img.data; },
      createImageData: (w,h) => ({data:new Uint8ClampedArray(w*h*4)}),
      getImageData: () => ({data:data.slice()})
    }; } };
  } };
  class ImageLoader {
    load(url, onLoad) { onLoad({width:2,height:1}); }
  }
  const window = { THREE: {...T,ImageLoader}, Game: {}, document };
  vm.runInNewContext(source, {window});
  const cotton = window.Game.charRig.getMaterials(false)[3].map.image;
  assert.deepStrictEqual(Array.from(cotton.pixels), [234,234,234,255, 236,236,236,255]);
}

function validate(g, max = 7) {
  const a = g.attributes;
  assert(a.position.count > 0 && g.groups.length);
  for (const [key, size] of Object.entries({
    position:3, normal:3, uv:2, uv2:2, color:3, skinIndex:4, skinWeight:4, skinThin:1
  })) {
    assert.strictEqual(a[key].itemSize, size);
    assert.strictEqual(a[key].count, a.position.count);
    assert(a[key].array instanceof (key === 'skinIndex' ? Uint16Array : Float32Array));
    assert(a[key].array.every(Number.isFinite));
  }
  assert.deepStrictEqual(a.uv.array, a.uv2.array);
  assert(a.skinIndex.array.every(n => n <= max));
  assert(a.skinWeight.array.every(w => w >= 0));
  assert(g.index.array.every(n => n < a.position.count));
  let offset = 0;
  for (const group of g.groups) {
    assert.strictEqual(group.start, offset);
    assert(group.count > 0 && group.materialIndex >= 0 && group.materialIndex < 8);
    offset += group.count;
  }
  assert.strictEqual(offset, g.index.count);
  const v = new T.Vector3();
  for (let i = 0; i < a.position.count; i++) {
    assert(Math.abs(v.fromBufferAttribute(a.normal,i).length()-1) < 1e-5);
    const w = a.skinWeight.array.subarray(4*i,4*i+4);
    assert(Math.abs(w.reduce((a,b) => a+b,0)-1) < 1e-4);
  }
  return g;
}
const builder = R.createBuilder(7);
R.loftTube(builder, {
  segments:12, matSlot:'cotton', region:'shirt', capStart:true, capEnd:true,
  rings:[
    {p:[0,0,0],rx:.18,rz:.12,weights:[{b:2,w:0}]},
    {p:[0,.25,0],rx:.17,rz:.14,weights:R.smoothBlendWeight(0,.1,2,3),
      bumps:[{theta:0,amp:.2,sigS:.06,sigTheta:.4}]},
    {p:[.04,.5,0],rx:.21,rz:.16,weights:[{b:99,w:1}]}
  ]
});
const g = validate(builder.build()), a = g.attributes;
assert.strictEqual(a.skinIndex.getX(0),2);
assert.strictEqual(a.skinWeight.getX(13),.5);
assert.strictEqual(a.skinIndex.getX(26),7);
assert.strictEqual(a.uv.getY(13),1.125);
assert(a.uv.getX(12) > .9);
assert(a.position.getZ(13) > .16);
for (const i of [0,13,26]) {
  assert.deepStrictEqual(a.normal.array.slice(i*3,i*3+3),a.normal.array.slice((i+12)*3,(i+13)*3));
}
assert.strictEqual(a.normal.getY(39),-1);
const weights = [0,-1,NaN,0], indices = [3,4,5,6];
R.normalizeWeights(indices,weights);
assert.deepStrictEqual(weights,[1,0,0,0]);
assert.strictEqual(indices[0],3);
const top = R.normalizeInfluences([1,2,3,4,5].map(b => ({b,w:b})));
assert.strictEqual(top.length,4);
assert.strictEqual(top[0].b,5);

function part(name, opts) {
  const b = R.createBuilder(7);
  R[name](b, Object.assign({bone:2},opts));
  return validate(b.build());
}
const playerSource = fs.readFileSync(require.resolve('../js/player.js'),'utf8');
const reduceDetail = vm.runInNewContext('('+playerSource.match(/function reduceDetail\(b\) \{[\s\S]*?\n  \}/)[0]+')');
const head = part('addSculptedHead',{female:true});
const thin = head.attributes.skinThin.array;
for (const value of [0,.15,.30,.85]) assert(thin.some(t => Math.abs(t-value)<1e-5));
assert(head.groups.some(group => group.materialIndex===1 && group.count>100));
assert(head.attributes.skinIndex.array.every((x,i) => i%4 || x===2));
head.computeBoundingBox();
assert(head.boundingBox.min.y>=.020);
const doubleSide = new T.MeshBasicMaterial({side:T.DoubleSide});
function crossSection(mesh,y,angle=0,x=0,z=0) {
  const ray = new T.Raycaster(new T.Vector3(x,y,z),new T.Vector3(Math.sin(angle),0,Math.cos(angle)));
  return ray.intersectObject(mesh);
}
const face = new T.Mesh(head,doubleSide);
for (const x of [-.051,-.041,-.031,.031,.041,.051]) {
  for (const y of [.096,.101,.106]) {
    const hits = crossSection(face,y,0,x);
    assert.strictEqual(hits.length,1,'separate cheek surface');
  }
}
for (const y of [.078,.082,.086,.091,.097,.11,.13]) {
  const hits = crossSection(face,y,0,.001);
  const skin = hits.find(h=>thin[h.face.a]===0);
  const nose = hits.filter(h=>Math.abs(thin[h.face.a]-.30)<1e-5);
  assert(skin && nose.length>=2 && nose[0].distance<skin.distance-.01,'nose root at '+y);
  assert(nose[nose.length-1].distance>skin.distance,'nose tip at '+y);
}
const skullBuilder = R.createBuilder(7);
R.addSculptedHead(skullBuilder,{bone:2});
reduceDetail(skullBuilder);
const scalp = new T.Mesh(skullBuilder.build(),doubleSide);
const shells = {};
for (const style of ['long','pony','bun','short','buzz','curly','afro']) {
  const b = R.createBuilder(7);
  R.addLayeredHair(b,{bone:2,style,bones:[3,4,5,6]});
  reduceDetail(b);
  const hair = new T.Mesh(validate(b.build()),doubleSide);
  if (style!=='pony' && style!=='short') continue;
  // Test the continuous shell alone, excluding the end caps and individual locks.
  const rows = b.seams.findIndex(([start],i)=>i && start!==b.seams[i-1][1]+1);
  const segments = b.seams[0][1];
  hair.geometry.setDrawRange(0,(rows-1)*segments*3);
  shells[style] = hair.geometry.attributes.position.array.slice(0,rows*(segments+1)*3);
  let min=Infinity, count=0;
  for (let i=0;i<96;i++) {
    const angle = (i+.3)*Math.PI/48, c = Math.cos(angle);
    const edge = .132+.034*c+.010*Math.max(0,c)**2;
    for (let y=.100;y<.237;y+=.002) {
      const shell = crossSection(hair,y,angle,0,-.007)[0];
      if (!shell && y<edge+(style==='short' ? .012 : .003)) continue;
      const skull = crossSection(scalp,y,angle,0,-.007).find(h=>scalp.geometry.attributes.skinThin.getX(h.face.a)===0);
      assert(skull && shell,style+' scalp at '+y+', '+i);
      min=Math.min(min,shell.distance-skull.distance);
      count++;
    }
  }
  assert(count>=4606 && min>=(style==='pony' ? .004 : 0),style+' clearance '+min);
  console.log('PASS: '+style+' minimum clearance '+(min*1000).toFixed(2)+' mm over '+count+' rays');
}
assert(shells.pony.some((v,i)=>Math.abs(v-shells.short[i])>.005));
assert(part('addPonytail',{bones:[3,4,5,6]}).attributes.skinWeight.array.some(w => w>0 && w<1));
for (const pose of ['relaxed','grip']) part('addArticulatedHand',{pose});
for (const side of [-1,1]) {
  const hand = part('addArticulatedHand',{side,pose:'grip'}).attributes.position;
  let maxX = 0;
  for (let i=0;i<hand.count;i++) {
    const x = -side*hand.getX(i), y = hand.getY(i), z = hand.getZ(i);
    assert(x<.015 || x>.033 || y<-.083 || y>-.061 || Math.abs(z)>.022,'grip core '+[x,y,z]);
    if (Math.abs(z)<=.022 && y>=-.083 && y<=-.061) maxX = Math.max(maxX,x);
  }
  assert(maxX>.035);
}
for (const style of ['sneaker','boot','loafer','barefoot']) part('addSculptedFoot',{style});

const original = T.ShaderChunk.lights_physical_pars_fragment;
const anchor = 'reflectedLight.directDiffuse += ( 1.0 - clearcoatDHR ) * irradiance * BRDF_Diffuse_Lambert( material.diffuseColor );';
assert(original.includes(anchor));
const mat = R.installSkin128(new T.MeshStandardMaterial());
const shader = {...T.ShaderLib.standard};
mat.onBeforeCompile(shader);
assert.strictEqual(T.ShaderChunk.lights_physical_pars_fragment,original);
assert(!shader.fragmentShader.includes(anchor));
assert(shader.fragmentShader.includes('vSkinThin * pow') && shader.fragmentShader.includes('wrapS'));
assert(shader.vertexShader.includes('vSkinThin=skinThin;') && shader.vertexShader.includes('#include <skinning_vertex>'));
assert.strictEqual(mat.customProgramCacheKey(),'skin-wrap-r128-v1');
for (const skinned of [true,false]) {
  const set = R.getMaterials(skinned);
  assert.strictEqual(set.length,8);
  assert.strictEqual(set,R.getMaterials(skinned));
  set.forEach((m,i) => {
    assert.strictEqual(m.skinning,skinned);
    assert.strictEqual(m.vertexColors,i!==1);
  });
  assert.strictEqual(set[1].map.encoding,T.sRGBEncoding);
  assert.strictEqual(set[3].normalMap.encoding,T.LinearEncoding);
  assert(set[0].envMapIntensity<=.40 && set[0].normalScale.x<=.10);
  assert(set[6].normalScale.x<=.10);
  const {width,data} = set[0].roughnessMap.image;
  assert.strictEqual(width,256);
  let sum = 0;
  for (let i=0;i<data.length;i+=4) sum+=data[i];
  const mean = sum/(data.length/4);
  assert(mean>=150 && mean<=185);
  for (const cloth of set.slice(3,7)) assert(cloth.normalScale.x<=.24);
}
handlers.forEach(fn => fn({quality:'low'}));
assert(R.getMaterials(true).every(m => !m.normalScale.length()));
R.setQuality(false);
assert.strictEqual(R.getMaterials(false)[4].normalScale.x,.22);
R.syncEnvIntensity(.5);
assert.strictEqual(R.getMaterials(true)[0].envMapIntensity,.18);

const palette = Object.freeze({shirt:0x808080});
R.paintSlots(g,palette);
R.paintSlots(g,palette);
const copy = R.ensureUniqueColors(g);
for (const key in a) assert.strictEqual(copy.attributes[key]===a[key],key!=='color');
assert.strictEqual(copy.index,g.index);
R.recolorRegion(copy,0x808080,0xff0080);
assert(Math.abs(a.color.getX(0)-.21586)<1e-4);
assert.strictEqual(copy.attributes.color.getX(0),1);
assert.strictEqual(copy.attributes.color.getZ(0),a.color.getX(0));
assert.strictEqual(palette.shirt,0x808080);
console.log('PASS: char-rig r128 geometry, skinning, parts, shaders, materials and isolated colors');

context.THREE = T;
context.document = {};
Game.scene = new T.Scene();
Game.state = {player:{pos:new T.Vector3(),hp:100,yaw:0}};
Game.world = {envIntensity:.7};
Game.on = () => () => {};
vm.runInNewContext(playerSource,context);
Game.modules.player.init(Game);
const player = Game.player;
Game.camera = new T.PerspectiveCamera();
Game.state.running = true;
Game.input = {keys:{},rightDown:true};
const meshes = [];
Game.scene.traverse(obj => { if (obj.isSkinnedMesh) meshes.push(obj); });
assert.strictEqual(meshes.length,2);
for (const mesh of meshes) {
  const id = mesh.name, bones = mesh.skeleton.bones, luna = id==='lucia';
  assert.strictEqual(id,player.current);
  assert.strictEqual(bones.length,luna?21:18);
  assert(bones.every(b => b instanceof T.Bone));
  assert.strictEqual(mesh.frustumCulled,false);
  assert.strictEqual(mesh.material,R.getMaterials(true));
  assert.strictEqual(mesh.castShadow,true);
  const variants = new Set(), names = player.outfitNames(id);
  assert.strictEqual(names.length,5);
  assert(mesh.geometry.index.count/3 >= 10000 && mesh.geometry.index.count/3 <= 20000);
  const first = mesh.geometry.attributes.color.array.slice();
  for (const name of names) {
    assert(player.setOutfit(name,id));
    const geo = mesh.geometry;
    const regions = geo.userData.colorRegions;
    for (const key of ['skin','hair','lips','top','bottom','legs','shoe','sole','laces','belt']) {
      assert(regions[key].length>0,key);
    }
    const leg = regions.legs[0];
    const material = geo.groups.find(group => geo.index.array.subarray(group.start,group.start+group.count).includes(leg));
    const jeans = luna && [1,3].includes(names.indexOf(name));
    assert.strictEqual(material.materialIndex,luna ? (jeans?4:0) : 6);
    const expected = regions[luna && !jeans ? 'skin' : 'bottom'][0];
    const colors = geo.attributes.color.array;
    assert.deepStrictEqual(colors.slice(leg*3,leg*3+3),colors.slice(expected*3,expected*3+3));
    if (!variants.has(geo)) {
      validate(geo,bones.length-1);
      geo.computeBoundingBox();
      assert(Math.abs(geo.boundingBox.min.y)<.001);
      const {skinIndex,position} = geo.attributes;
      for (let i=0;i<position.count;i++) {
        const indices = skinIndex.array.subarray(4*i,4*i+4);
        assert(!(indices.some(v=>v>=2 && v<=4) && indices.some(v=>v>=5 && v<=7)));
      }
      for (const group of geo.groups) assert(mesh.material[group.materialIndex]);
      variants.add(geo);
    }
    if (name!==names[0]) assert(!geo.attributes.color.array.every((v,i)=>v===first[i]));
  }
  assert.strictEqual(variants.size,luna?2:1);
  player.setOutfit(names[0],id);
  assert.deepStrictEqual(mesh.geometry.attributes.color.array,first);
  const hand = bones[17], muzzle = hand.children.find(obj=>obj.type==='Object3D');
  for (const weapon of [1,2,3]) {
    player.selectWeapon(weapon);
    const gun = hand.children[weapon];
    gun.geometry.computeBoundingBox();
    assert(Math.abs(muzzle.position.y-gun.position.y-gun.geometry.boundingBox.min.y)<.006);
    assert(gun.material.every(m=>m.isMeshStandardMaterial));
  }
  player.pitch = 0;
  for (let i=0;i<60;i++) {
    Game.state.time = i/60;
    Game.modules.player.update(1/60,Game);
  }
  Game.scene.updateMatrixWorld(true);
  const forward = new T.Vector3(0,0,1).transformDirection(player.mesh.matrixWorld);
  const barrel = new T.Vector3(0,-1,0).transformDirection(muzzle.matrixWorld);
  assert(barrel.dot(forward)>.95);
  assert(bones.every(b=>b.matrixWorld.elements.every(Number.isFinite)));
  console.log('PASS: '+id+' '+mesh.geometry.index.count/3+' triangles, '+bones.length+' bones, 5 outfits');
  if (luna) assert(player.switchTo('jason',{instant:true,force:true}));
}
Game.modules.player.update(1/60,Game);
assert(Math.abs(R.getMaterials(true)[0].envMapIntensity-.252)<1e-6);
