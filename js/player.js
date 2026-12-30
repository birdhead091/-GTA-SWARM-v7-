/* js/player.js */
(function () {
  'use strict';
  // v4 "Solara" Player: two protagonists (Luna / Jace), skinned characters,
  // swimming, weapon wheel (hold Q), character switch (C) with sky swoop, vaulting, ragdoll-ish death.
  var G = window.Game;
  if (!G) { console.warn('player.js: Game missing'); return; }

  var PI = Math.PI, TAU = Math.PI * 2;
  var V3 = THREE.Vector3;
  var WALK = 5.0, SPRINT = 9.0, JUMP_V = 7.5, GRAV = 24, RADIUS = 0.4;
  var SWIM = 2.4, SWIM_FAST = 3.8;
  var SENS = 0.0022, RANGE = 140, PUNCH_T = 0.3, SWITCH_DUR = 1.5, VAULT_MAX_H = 1.35;

  // ---------- weapon definitions ----------
  var WDEFS = [
    { id: 'fists', name: '拳頭', melee: true, clip: 0, max: 0, auto: false, delay: 0.32, reload: 0, dmg: 18, vdmg: 0, pellets: 0, spread: 0, recoil: 0, shake: 0, mz: 0, tracer: 0 },
    { id: 'pistol', name: '手槍', clip: 12, max: 12, auto: false, delay: 0.2, reload: 1.2, dmg: 25, vdmg: 15, pellets: 1, spread: 0.004, recoil: 0.02, shake: 0.10, mz: -0.22, tracer: 0xffe080, flash: 0.9 },
    { id: 'smg', name: '衝鋒槍', clip: 30, max: 30, auto: true, delay: 0.075, reload: 1.7, dmg: 13, vdmg: 8, pellets: 1, spread: 0.02, recoil: 0.009, shake: 0.07, mz: -0.46, tracer: 0xffd070, flash: 0.75 },
    { id: 'shotgun', name: '霰彈槍', clip: 6, max: 6, auto: false, delay: 0.95, reload: 2.3, dmg: 14, vdmg: 10, pellets: 6, spread: 0.07, recoil: 0.07, shake: 0.32, mz: -0.67, tracer: 0xffb060, flash: 1.5 }
  ];
  var wIndex = 1;

  var P = {
    mesh: null,
    weapons: WDEFS,
    weapon: { id: 'pistol', name: '手槍', clip: 12, max: 12, auto: false },
    ammo: { clip: 12, max: 12 },
    camYaw: 0, pitch: -0.15,
    aiming: false, reloading: false, dead: false,
    characters: [{ id: 'lucia', name: '露娜' }, { id: 'jason', name: '傑斯' }],
    current: 'lucia',
    swimming: false, vaulting: false, switching: false
  };

  var vy = 0, onGround = true, wasAir = false, vyBefore = 0;
  var fireCd = 0, reloadT = 0, shotRecent = 0, kick = 0, flashT = 0, pumpT = 0;
  var punchT = 0, punchHitT = 0, punchArm = 0, punchCombo = 0, punchLast = -9, punchRecent = 0, punchDmg = 0;
  var deadT = 0;
  var lastMouseMove = 0, lastCombat = -99, lastHp = 100, regenAcc = 0;
  var prevKeyF = false, prevKeyR = false, prevKeyC = false, prevFire = false, wheelPending = 0;
  var prevDigit = [false, false, false, false];
  var overCanvas = true;
  var prevVeh = null, enterT = 0;
  var sprintAmt = 0, shake = 0;
  var camPos = new V3(), camInit = false, camFov = 70, camDist = 4.6, camShoulder = 0.25, lookAheadSm = 0;
  var camBase = new V3(), camWant = new V3(), camDir = new V3(), camLook = new V3(), camClipD = new V3();
  var muzzle = null, flashGroup = null, flashLight = null;
  var tracers = [], sparks = [], puffs = [];
  var sparkGeo = null, puffGeo = null;
  var v1 = new V3(), v2 = new V3();
  var aimDir = new V3(), camR = new V3(), camU = new V3(), org = new V3(), mp = new V3(), pdir = new V3(), endP = new V3();
  var enterFrom = new V3();
  var initialized = false;

  var CH = {}, CHL = [], act = null;
  var swimming = false, trav = null;
  var sw = { active: false, t: 0, dur: SWITCH_DUR, from: new V3(), fromLook: new V3(), H: 40 };
  var wheel = { open: false, x: 0, y: 0 };
  var WW = { open: false, hover: -1, slots: [], layout: 'clockwise-from-top' };
  var unlocked = { fists: true, pistol: true, smg: true, shotgun: true };

  function S() { return G.state && G.state.player; }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function smooth(u) { return u * u * (3 - 2 * u); }
  function angDiff(a, b) { var d = (a - b) % TAU; if (d > PI) d -= TAU; if (d < -PI) d += TAU; return d; }
  function shadowsOn() { return !G.settings || G.settings.shadows !== false; }
  function isAlive(o) { return !(o.alive === false || o.dead || o.state === 'dead' || (typeof o.hp === 'number' && o.hp <= 0)); }
  function emit(e, d) { if (G.emit) G.emit(e, d); }


  // ---------- world queries (guarded) ----------
  var _wq = { x: 0, y: 0, z: 0 };
  function waterAt(x, z) {
    var w = G.world; if (!w || typeof w.isWater !== 'function') return false;
    try {
      if (w.isWater.length === 1) { _wq.x = x; _wq.z = z; return !!w.isWater(_wq); }
      return !!w.isWater(x, z);
    } catch (e) { return false; }
  }
  function waterLevel() { var w = G.world; return (w && typeof w.waterLevel === 'number') ? w.waterLevel : -0.3; }
  function groundAt(x, z) {
    var w = G.world, h = 0;
    if (w && typeof w.groundHeight === 'function') { try { h = +w.groundHeight(x, z) || 0; } catch (e) { h = 0; } }
    return h;
  }
  function surfaceAt(x, z) {
    var w = G.world;
    if (w && typeof w.surfaceHeight === 'function') {
      try { var h = +w.surfaceHeight(x, z); if (h === h) return h; } catch (e) {}
    }
    return groundAt(x, z);
  }
  function groundUnder(x, z) { return waterAt(x, z) ? waterLevel() - 3 : groundAt(x, z); }

  // =====================================================================
  // Static weapon and phone geometry
  var LOWQ = false, propMaterials;
  var _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _eu = new THREE.Euler(), _vp = new V3(), _vs = new V3();
  function MX(x, y, z, rx, ry, rz, sx, sy, sz) {
    _eu.set(rx || 0, ry || 0, rz || 0); _q.setFromEuler(_eu);
    _vp.set(x || 0, y || 0, z || 0); _vs.set(sx == null ? 1 : sx, sy == null ? 1 : sy, sz == null ? 1 : sz);
    return _m4.compose(_vp, _q, _vs);
  }
  var TPL = {};
  function tpl(key, make) { return TPL[key] || (TPL[key] = make()); }
  function sg(n) { return LOWQ ? Math.max(4, Math.round(n * 0.6)) : n; }

  function Builder() { this.p = []; this.n = []; this.s = []; }
  Builder.prototype.add = function (geo, slot, m) {
    var g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (m) g.applyMatrix4(m);
    var pa = g.attributes.position.array, na = g.attributes.normal.array;
    for (var i = 0; i < pa.length; i += 3) {
      this.p.push(pa[i], pa[i + 1], pa[i + 2]); this.n.push(na[i], na[i + 1], na[i + 2]);
      this.s.push(slot);
    }
    g.dispose(); return this;
  };
  Builder.prototype.box = function (slot, w, h, d, x, y, z, rx, ry, rz) {
    var g = tpl('box', function () { return new THREE.BoxGeometry(1, 1, 1); });
    return this.add(g, slot, MX(x, y, z, rx, ry, rz, w, h, d));
  };
  Builder.prototype.cyl = function (slot, rt, rb, h, x, y, z, rx, ry, rz, n, zs, open) {
    n = sg(n || 10); var k = rt / rb;
    var g = tpl('c' + n + '_' + k.toFixed(3) + (open ? 'o' : ''), function () { return new THREE.CylinderGeometry(k, 1, 1, n, 1, !!open); });
    return this.add(g, slot, MX(x, y, z, rx, ry, rz, rb, h, rb * (zs || 1)));
  };
  Builder.prototype.build = function () {
    var g = new THREE.BufferGeometry(), nV = this.p.length / 3;
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(nV * 3), 3));
    g.userData.slots = new Uint8Array(this.s);
    var groups = [[], [], []];
    this.s.forEach(function (slot,i) { groups[slot===3?0:slot].push(i); });
    var indices = [];
    groups.forEach(function (group,i) {
      if (group.length) g.addGroup(indices.length,group.length,i);
      indices.push.apply(indices,group);
    });
    g.setIndex(indices);
    g.computeBoundingSphere();
    return g;
  };
  var _linCol = new THREE.Color(), BLOB_TEX = null;
  function getBlobTex() {
    if (BLOB_TEX || typeof document === 'undefined' || !document.createElement) return BLOB_TEX;
    var c = document.createElement('canvas'); c.width = c.height = 64;
    var ctx = c.getContext && c.getContext('2d');
    if (!ctx) return null;
    var g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(0,0,0,1)');
    g.addColorStop(0.45, 'rgba(0,0,0,0.6)');
    g.addColorStop(0.75, 'rgba(0,0,0,0.18)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
    return (BLOB_TEX = new THREE.CanvasTexture(c));
  }
  function paint(geo, pal) {
    var sl = geo.userData.slots, col = geo.attributes.color, a = col.array;
    for (var i = 0; i < sl.length; i++) {
      _linCol.copy(pal[sl[i]] || pal[0]);
      if (_linCol.convertSRGBToLinear) _linCol.convertSRGBToLinear();
      a[i * 3] = _linCol.r; a[i * 3 + 1] = _linCol.g; a[i * 3 + 2] = _linCol.b;
    }
    col.needsUpdate = true;
  }
  function palFromHex(list) { var p = []; for (var i = 0; i < list.length; i++) p.push(new THREE.Color(list[i])); return p; }

  // ---------- character definitions ----------
  var CDEF = {
    lucia: {
      id: 'lucia', name: '露娜', female: true,
      D: { hipY: 0.91, hipX: 0.092, thigh: 0.43, shin: 0.392, foot: 0.088, spineY: 0.08, shX: 0.175, shY: 0.415, neckY: 0.48, upArm: 0.27, foreArm: 0.245 },
      base: { skin: 0xc68c62, hair: 0x17100c, iris: 0x4a2c18, lips: 0x9c4a4a },
      outfits: [
        { name: '白背心配牛仔短褲', en: 'White tank & denim shorts', top: 0xf0efe9, bottom: 0x5277b0, legsCovered: false, shoe: 0xf5f5f5, sole: 0xd8d8d8, belt: 0x6a4a2a },
        { name: '黑背心配牛仔褲', en: 'Black tank & jeans', top: 0x1c1c21, bottom: 0x2c4672, legsCovered: true, shoe: 0x26262a, sole: 0xeeeeee, belt: 0x1a1a1a },
        { name: '粉紅背心配短褲', en: 'Pink tank & shorts', top: 0xe2689c, bottom: 0x6f94c8, legsCovered: false, shoe: 0xffffff, sole: 0xe6e6e6, belt: 0xf0f0f0 },
        { name: '橘色背心配牛仔褲', en: 'Orange tank & jeans', top: 0xe0782c, bottom: 0x23324f, legsCovered: true, shoe: 0xe8e2d0, sole: 0x8a6a4a, belt: 0x3a2a1a },
        { name: '藍綠背心配破褲短褲', en: 'Teal tank & cut-offs', top: 0x1f9a8e, bottom: 0x8aa6cf, legsCovered: false, shoe: 0x2a2a2a, sole: 0xf0f0f0, belt: 0x5a3a1a }
      ]
    },
    jason: {
      id: 'jason', name: '傑斯', female: false,
      D: { hipY: 0.96, hipX: 0.1, thigh: 0.45, shin: 0.422, foot: 0.088, spineY: 0.08, shX: 0.215, shY: 0.46, neckY: 0.53, upArm: 0.29, foreArm: 0.26 },
      base: { skin: 0xd6a47c, hair: 0x2e2218, iris: 0x3d5d70, lips: 0xa87363 },
      outfits: [
        { name: '島嶼印花襯衫配橄欖工作褲', en: 'Island print shirt & olive cargos', top: 0x2a7c88, bottom: 0x5f6044, shoe: 0x5a3a22, sole: 0x2a2a2a, belt: 0x2a1d14 },
        { name: '灰襯衫配深色工作褲', en: 'Grey shirt & dark cargos', top: 0x7a7e84, bottom: 0x3b4536, shoe: 0x2b2b2b, sole: 0x1e1e1e, belt: 0x1a1a1a },
        { name: '黑襯衫配卡其工作褲', en: 'Black shirt & khaki cargos', top: 0x1f2024, bottom: 0x8a7b58, shoe: 0x6b4a2a, sole: 0x2a2a2a, belt: 0x3a2a1a },
        { name: '紅格紋襯衫配灰工作褲', en: 'Red flannel & grey cargos', top: 0x8c2626, bottom: 0x55585a, shoe: 0x3a2a1e, sole: 0x1a1a1a, belt: 0x222222 },
        { name: '白亞麻襯衫配駝色工作褲', en: 'White linen & tan cargos', top: 0xe9e4d8, bottom: 0xa08860, shoe: 0x4a3020, sole: 0x2a2a2a, belt: 0x3a2414 }
      ]
    }
  };

  // Shared parts are authored for close-ups. Use alternate radial samples on
  // dense rings, including their cap rims, before the builder computes normals.
  function reduceDetail(b) {
    var remap = b.skinThin.map(function (_, i) { return i; });
    b.seams.forEach(function (pair, i) {
      var start = pair[0], end = pair[1], n = end - start;
      if (n < 8 || n % 2) return;
      var last = !b.seams[i + 1] || b.seams[i + 1][0] !== end + 1;
      for (var j = 1; j < n; j += 2) {
        remap[start + j]--;
        if (last) {
          remap[end + 2 + j]--;
          remap[end + 3 + n + j]--;
        }
      }
    });
    b.faces.forEach(function (faces) {
      var count = 0;
      for (var i = 0; i < faces.length; i += 3) {
        var a = remap[faces[i]], c = remap[faces[i + 1]], d = remap[faces[i + 2]];
        if (a === c || c === d || d === a) continue;
        faces[count++] = a; faces[count++] = c; faces[count++] = d;
      }
      faces.length = count;
    });
  }

  function buildBody(ch, bones) {
    var R = G.charRig, J = R.JOINT_PROFILES, b = R.createBuilder(bones.length - 1);
    var F = ch.female, D = ch.D, base = ch.base, H = D.hipY, S = H + D.spineY + D.shY;
    var Y = H + D.spineY + D.neckY, W = S - D.upArm - D.foreArm;
    var head = [0, Y, 0], width = F ? .165 : .198, depth = F ? .11 : .129;
    var pants = F ? 'denim' : 'cotton';
    function blend(a, c, t) { return [{b:a,w:1-t},{b:c,w:t}]; }
    function bump(theta, amp, length, spread) { return {theta:theta,amp:amp,sigS:length,sigTheta:spread}; }
    function ring(x,y,z,rx,rz,weights,bumps,matSlot,region) {
      return {p:[x,y,z],rx:rx,rz:rz,weights:weights,bumps:bumps,matSlot:matSlot,region:region};
    }
    function tube(mat, region, bone, rings, segments, shape, open) {
      // Split UV rows at clothing edges so the previous strip ends in its own color.
      var row = b.seams.length, boundaries = [];
      rings.forEach(function (r,i) {
        r.seamGroup = r.region || region;
        if (i && r.seamGroup !== rings[i-1].seamGroup) {
          boundaries.push({row:row+i+boundaries.length,from:r.seamGroup,to:rings[i-1].seamGroup});
        }
      });
      R.loftTube(b,{matSlot:mat,region:region,bone:bone,rings:rings,segments:segments || 12,
        tile:mat === 'skin' ? 12 : 4.5,capStart:open!==true,capEnd:!open,shape:shape});
      boundaries.forEach(function (edge) {
        var pair = b.seams[edge.row], src = b.regions[edge.from];
        var strip = src.splice(src.indexOf(pair[0]),pair[1]-pair[0]+1);
        b.regions[edge.to].push.apply(b.regions[edge.to],strip);
      });
    }
    function band(mat,region,bone,x,y,z,w,h,d,n) {
      tube(mat,region,bone,[ring(x,y-h/2,z,w,d),ring(x,y+h/2,z,w,d)],n);
    }

    R.addSculptedHead(b,{p:head,bone:11,skin:base.skin,hair:base.hair,lip:base.lips,
      female:F,expression:F ? 'neutral' : 'stern'});
    R.addLayeredHair(b,{p:head,bone:11,hair:base.hair,style:F ? 'pony' : 'short',bones:F ? [18,19,20] : undefined});
    // Preserve the sculpt's painted skin details (nostrils, ear folds and lip line).
    b.regions.lips = []; b.regions.stubble = [];
    var skinRed = new THREE.Color(base.skin).convertSRGBToLinear().r;
    var lip = new THREE.Color(base.lips).convertSRGBToLinear();
    b.regions.skin = b.regions.skin.filter(function (i) {
      if (Math.abs(b.color[i*3]-lip.r)<1e-6) { b.regions.lips.push(i); return false; }
      if (Math.abs(b.color[i*3]-skinRed)>=1e-6) return false;
      var y = b.position[3*i+1]-Y, z = b.position[3*i+2];
      if (!F && y<.068 && z>.015) { b.regions.stubble.push(i); return false; }
      return true;
    });
    [1,-1].forEach(function (s) {
      R.addArticulatedHand(b,{p:[s*D.shX,W,0],bone:s>0?14:17,side:s,skin:base.skin,pose:s>0?'relaxed':'grip'});
      // Primary colors identify shoe and midsole independently of their shared leather slot.
      R.addSculptedFoot(b,{p:[s*D.hipX,D.foot,0],bone:s>0?4:7,side:s,style:F?'sneaker':'boot',
        skin:base.skin,col:0xff0000,sole:0x00ff00});
    });
    var footwear = (b.regions.fabric || []).concat(b.regions.leather);
    b.regions.shoe = footwear.filter(function (i) { return b.color[i*3] === 1; });
    b.regions.sole = footwear.filter(function (i) { return b.color[i*3+1] === 1; });
    b.regions.laces = b.regions.cotton;
    delete b.regions.fabric; delete b.regions.leather; delete b.regions.cotton;
    reduceDetail(b);

    var waist = F ? .139 : .171;
    var torso = [
      ring(0,H-.104,0,.112,.073),ring(0,H-.065,-.005,.177,.113,null,[bump(PI-.55,.13,.05,.42),bump(PI+.55,.13,.05,.42)]),
      ring(0,H,0,.185,.12,null,[bump(PI/2,.04,.045,.5),bump(-PI/2,.04,.045,.5)]),
      ring(0,H+.06,0,waist+.018,.109,blend(1,8,.25)),
      ring(0,H+.08,0,waist+.012,.106,blend(1,8,.5)),
      ring(0,H+.148,-.004,waist,depth*.9,blend(1,8,.93),[bump(PI,-.08,.065,.5)]),
      ring(0,H+.216,0,width*.92,depth,blend(8,9,.28)),
      ring(0,S-.15,0,width,depth,blend(8,9,.7),[bump(.53,F ? .29:.12,.053,.38),bump(-.53,F ? .29:.12,.053,.38)]),
      ring(0,S-.095,0,width,depth,blend(8,9,.94)),
      ring(0,S-.055,0,D.shX,depth*.91,blend(8,9,1)),
      ring(0,S,0,D.shX+.003,depth*.76,blend(9,10,.05)),
      ring(0,S+.032,0,F ? .124 : .15,depth*.6,blend(9,10,.19)),
      ring(0,S+.048,0,F ? .068 : .079,F ? .057 : .064,blend(9,10,.42)),
      ring(0,Y+.009,-.004,F ? .05 : .058,F ? .048 : .054,[{b:9,w:J.neck[0]},{b:10,w:J.neck[1]},{b:11,w:J.neck[2]}]),
      ring(0,Y+.056,-.006,F ? .053 : .061,F ? .05 : .057,blend(10,11,.96))
    ];
    torso.slice(4,9).forEach(function (r) { r.matSlot='cotton'; r.region='top'; });
    torso.slice(9,12).forEach(function (r) { r.matSlot=F?'skin':'cotton'; r.region=F?'skin':'top'; });
    torso.slice(12).forEach(function (r) { r.matSlot='skin'; r.region='skin'; });
    var skinStart=b.faces[0].length, topStart=b.faces[3].length;
    tube(pants,'bottom',1,torso,24,function (p,t,i) {
      var front = Math.max(0,Math.cos(t));
      if (i===11) p.y-=.011*Math.pow(Math.sin(t),4);
      if (F && i===9) p.y-=front*.035;
      if (!F && i>=9 && i<=12) {
        var opening = Math.pow(front,6);
        p.y-=opening*[.025,.06,.082,.09][i-9];
        p.z+=opening*(i-9)*.015;
      }
    });
    var chest=F && b.faces[0].slice(skinStart).concat(b.faces[3].slice(topStart));
    tube('leather','belt',1,[ring(0,H+.047,0,waist+.029,.116,blend(1,8,.2)),
      ring(0,H+.089,0,waist+.016,.111,blend(1,8,.56))],24);
    band('metal','buckle',1,0,H+.068,.115,.034,.036,.008,8);
    if (!F) {
      tube('cotton','topAccent',9,[ring(0,S+.03,0,.104,.081),ring(0,S+.064,0,.075,.066)],16,
        function (p,t) { var front=Math.pow(Math.max(0,Math.cos(t)),5); p.y-=front*.09; p.z+=front*.039; },true);
      tube('cotton','topAccent',8,[ring(0,H+.08,.103,.012,.006,blend(1,8,.5)),
        ring(0,H+.17,.117,.012,.006),ring(0,S-.16,.134,.012,.006,blend(8,9,.7)),ring(0,S-.068,.124,.012,.006,blend(8,9,1))],8);
      for (var j=0;j<4;j++) {
        var y=H+.13+j*.09;
        band('metal','buckle',j<2?8:9,0,y,j===0 ? .115:j===1 ? .131:.14,.005,.009,.005,6);
      }
      band('cotton','topAccent',9,.095,S-.17,.121,.044,.087,.015,8);
      band('cotton','topAccent',9,.095,S-.13,.123,.047,.014,.017,8);
    } else {
      tube('cotton','topAccent',9,[ring(0,S-.062,0,.174,.102),ring(0,S-.051,0,.174,.101)],24,
        function (p,t) { p.y-=Math.max(0,Math.cos(t))*.035; },true);
    }

    var legFaces = [], legRows = [];
    [1,-1].forEach(function (s) {
      var x=s*D.hipX, hip=s>0?2:5, knee=hip+1, ankle=hip+2, K=H-D.thigh;
      var start=b.faces[0].length;
      function leg(y,r,d,w,bumps,z) { return ring(x,y,z||0,r,d,w,bumps); }
      var legs=F ? [
        leg(D.foot-.012,.034,.038,blend(knee,ankle,1)),
        leg(D.foot+.019,.035,.04,blend(knee,ankle,.33)),
        leg(D.foot+.065,.037,.044,blend(knee,ankle,0),[bump(PI,.12,.06,.28)]),
        leg(K-.21,.051,.059,null,[bump(0,.08,.12,.22)],-.009),
        leg(K-.145,.061,.07,null,[bump(PI+s*.55,.14,.07,.46)],-.014),
        leg(K-.105,.059,.064,null,[bump(PI-s*.55,.1,.05,.44)],-.009)
      ] : [
        leg(D.foot+.08,.047,.052),leg(K-.21,.059,.065),leg(K-.145,.065,.071),
        leg(K-.105,.066,.072)
      ];
      J.knee.forEach(function (t,i) {
        legs.push(leg(K+(i-2)*.033,F ? .055+Math.abs(i-2)*.003 : .066+i*.0015,F ? .059 : .072+i*.0015,blend(knee,hip,t),
          F && i===2?[bump(0,.17,.032,.53),bump(PI,-.14,.027,.53)]:null));
      });
      legs.push(leg(K+.15,F ? .077 : .079,F ? .083 : .087,blend(hip,knee,0),F?[bump(s*.45,.1,.09,.55)]:null),
        leg(H-.185,.086,.096,blend(hip,knee,0),F?[bump(PI,.09,.09,.65)]:null));
      if (F) legs.push(leg(H-.138,.091,.102,blend(1,hip,.85)));
      J.hip.slice().reverse().forEach(function (pair,i) {
        var r=leg(H-.128+i*.074,.094-i*.005,.105-i*.008,blend(1,hip,pair[1]));
        r.matSlot=pants; r.region='bottom'; legs.push(r);
      });
      if (!F) band('fabric','legs',knee,x,D.foot+.095,0,.049,.035,.052);
      var firstRow=b.seams.length;
      tube(F?'skin':pants,'legs',knee,legs,F?24:16);
      if (F) {
        legFaces.push([start,b.faces[0].length]);
        legRows.push.apply(legRows,b.seams.slice(firstRow));
      } else {
        band(pants,'bottom',hip,x+s*.078,H-.215,0,.02,.126,.061,8);
        band(pants,'bottom',hip,x+s*.082,H-.16,0,.02,.022,.063,8);
      }
      x=s*D.shX;
      var sh=s>0?12:15, el=sh+1, hand=sh+2, E=S-D.upArm, size=F?1:1.19;
      function arm(y,r,d,w,bumps) { return ring(x,y,0,r*size,d*size,w,bumps); }
      var arms=[arm(W-.007,.019,.027,blend(el,hand,1)),arm(W+.008,.023,.029,blend(el,hand,J.wrist[1])),
        arm(W+.065,.031,.036),arm(E-.091,.043,.047,null,[bump(s*1.3,.1,.065,.6)])];
      J.elbow.forEach(function (t,i) {
        arms.push(arm(E+(i-2)*.024,.036,.04,blend(el,sh,t),i===2?[bump(PI,.16,.031,.44)]:null));
      });
      arms.push(arm(E+.1,.045,.049,blend(sh,el,0),[bump(0,.17,.07,.64),bump(PI,.12,.072,.65)]),
        arm(S-.115,.048,.053,blend(9,sh,.97)),arm(S-.065,.052,.058,blend(9,sh,.82)),
        arm(S-.027,.051,.056,[{b:8,w:J.shoulder[0]},{b:9,w:J.shoulder[1]},{b:sh,w:J.shoulder[2]}]),
        arm(S-.006,.041,.044,blend(9,sh,.2)),arm(S+.007,.026,.03,blend(9,sh,.06)),
        arm(S+.009,.014,.018,torso[10].weights));
      if (!F) arms.slice(9).forEach(function (r) { r.matSlot='cotton'; r.region='top'; });
      // Roll the deltoid inward and terminate the open loft inside the chest.
      tube('skin','skin',el,arms,20,function (p,t,i) {
        if (i>=12) {
          p.x-=s*[.003,.012,.029,.049][i-12]*size;
          p.y-=s*Math.sin(t)*[.004,.009,.006,0][i-12];
        }
      },'end');
      if (F) {
        // Project each strap cross-section onto the actual sculpted chest triangles.
        var ray=new THREE.Ray(), hit=new V3(), a=new V3(), c=new V3(), d=new V3();
        var straps=[], steps=24;
        for (var k=-1;k<=steps+1;k++) {
          var angle=PI*k/steps;
          straps.push(ring(s*.106,S-.08+.11*Math.sin(angle),.09*Math.cos(angle),
            .02,.001,torso[Math.min(11,9+Math.round(3*Math.sin(angle)))].weights));
        }
        tube('cotton','top',9,straps,12,function (p,t,i) {
          var angle=PI*(i-1)/steps;
          ray.origin.set(p.x,S-.08,0);
          ray.direction.set(0,Math.sin(angle),Math.cos(angle));
          for (var j=0;j<chest.length;j+=3) {
            a.fromArray(b.position,3*chest[j]);
            c.fromArray(b.position,3*chest[j+1]);
            d.fromArray(b.position,3*chest[j+2]);
            if (ray.intersectTriangle(a,c,d,false,hit)) {
              var inset=i===0 || i===steps+2;
              p.copy(hit).addScaledVector(ray.direction,inset ? -.001 : .006+.001*Math.cos(t));
              break;
            }
          }
        },true);
        var hoop=[];
        for (var i=0;i<=16;i++) hoop.push(ring(s*.091,Y+.075+.019*Math.cos(i*TAU/16),.014*Math.sin(i*TAU/16),.002,.002));
        tube('metal','buckle',11,hoop,6);
      }
      if (F || s>0) band(s>0?'leather':'metal',s>0?'belt':'buckle',el,x,W+.043,0,.034*size,F ? .016:.03,.039*size);
      if (!F && s>0) band('metal','buckle',el,x+.036,W+.043,0,.011,.04,.022);
    });
    // Share bind positions and weights, but give denim its own clothing UVs.
    ch.geoShort=b.build();
    if (F) {
      legFaces.reverse().forEach(function (range) {
        b.faces[4].push.apply(b.faces[4],b.faces[0].splice(range[0],range[1]-range[0]));
      });
      ch.geoLong=R.ensureUniqueColors(ch.geoShort);
      var uv=ch.geoShort.attributes.uv.clone();
      legRows.forEach(function (pair) {
        for (var i=pair[0];i<=pair[1];i++) uv.setXY(i,uv.getX(i)*4.5/12,uv.getY(i)*4.5/12);
      });
      ch.geoLong.setAttribute('uv',uv);
      ch.geoLong.setAttribute('uv2',uv);
      ch.geoLong.clearGroups();
      var indices=[];
      b.faces.forEach(function (faces,slot) {
        if (faces.length) ch.geoLong.addGroup(indices.length,faces.length,slot);
        indices.push.apply(indices,faces);
      });
      ch.geoLong.setIndex(indices);
    }
  }

  // weapons & phone: shared geometries, static palettes
  var W_PAL = null, PH_PAL = null, WGEO = [], PHONE_GEO = null;
  var receiverZ = [0,.041,.061,.065];
  function buildWeaponGeos() {
    W_PAL = palFromHex([0x1c1c1f, 0x3a2a20, 0x7a4b25, 0x4a4d52]);
    var M = 0, Gr = 1, Wd = 2, St = 3, b;
    WGEO[0] = null;
    b = new Builder();
    b.box(M, 0.045, 0.2, 0.05, 0, -0.1, 0.005); b.box(St, 0.02, 0.02, 0.02, 0, -0.205, 0.005);
    b.box(Gr, .018, .022, .044, 0, -.03, -receiverZ[1]); b.box(M, 0.01, 0.04, 0.03, 0, -0.07, -0.035);
    b.box(M, 0.01, 0.015, 0.012, 0, -0.18, 0.035);
    WGEO[1] = b.build(); paint(WGEO[1], W_PAL);
    b = new Builder();
    b.box(M, 0.06, 0.34, 0.08, 0, -0.17, 0); b.box(M, 0.04, 0.055, 0.125, 0, -0.14, -0.1);
    b.box(St, 0.03, 0.12, 0.03, 0, -0.4, 0.01); b.box(Gr, .018, .022, .044, 0, -.03, -receiverZ[2]);
    b.box(M, 0.03, 0.16, 0.04, 0, 0.1, -0.01); b.box(St, 0.02, 0.2, 0.015, 0, -0.18, 0.045);
    WGEO[2] = b.build(); paint(WGEO[2], W_PAL);
    b = new Builder();
    b.cyl(M, 0.022, 0.022, 0.62, 0, -0.36, 0.01, 0, 0, 0, 8); b.cyl(St, 0.016, 0.016, 0.45, 0, -0.3, -0.03, 0, 0, 0, 8);
    b.box(Wd, 0.05, 0.16, 0.06, 0, -0.42, -0.025); b.box(Wd, 0.06, 0.24, 0.07, 0, 0.07, -0.01);
    b.box(Wd, 0.065, 0.05, 0.1, 0, 0.19, -0.03); b.box(Gr, .018, .022, .044, 0, -.03, -receiverZ[3]);
    b.box(M, 0.05, 0.14, 0.06, 0, -0.09, 0);
    WGEO[3] = b.build(); paint(WGEO[3], W_PAL);
    PH_PAL = palFromHex([0x15171c, 0x7cc4ff]);
    b = new Builder();
    b.box(0, 0.012, 0.11, 0.055, 0, -0.04, 0.02);
    b.box(1, 0.014, 0.095, 0.045, 0, -0.04, 0.02);
    PHONE_GEO = b.build(); paint(PHONE_GEO, PH_PAL);
  }

  // ---------- pose keys ----------
  var KEYS = ['legLx', 'legRx', 'legLz', 'legRz', 'kneeL', 'kneeR', 'armLx', 'armLz', 'elbowL', 'armRx', 'armRz', 'elbowR',
    'aim', 'lean', 'twist', 'sideLean', 'headX', 'headY', 'headZ', 'bodyY', 'bodyRx', 'bodyRz', 'hipSway', 'hipYaw', 'hipShift'];
  var RATEMAP = { lean: 10, headX: 9, headY: 7, headZ: 7, bodyRx: 7, bodyRz: 6, hipSway: 10, hipYaw: 12, hipShift: 10, sideLean: 8, bodyY: 16,
    armLx: 18, armLz: 18, elbowL: 18, armRx: 18, armRz: 18, elbowR: 18, twist: 16 };
  var RATES = KEYS.map(function (k) { return RATEMAP[k] || 14; });
  function newPose() { var o = {}; for (var i = 0; i < KEYS.length; i++) o[KEYS[i]] = 0; return o; }
  function zeroPose(o) { for (var i = 0; i < KEYS.length; i++) o[KEYS[i]] = 0; }
  function copyPose(dst, src) { for (var i = 0; i < KEYS.length; i++) dst[KEYS[i]] = src[KEYS[i]]; }

  function buildCharacter(def) {
    var F = def.female, D = def.D;
    var ch = {
      id: def.id, name: def.name, female: F, D: D, base: def.base, outfits: def.outfits, outfit: 0, outfitSeed: 0,
      pos: new V3(), yaw: 0, camYaw: 0, wIndex: 1, C: newPose(), T: newPose(), weapons: [], parts: {},
      phase: 0, lastStep: 0, idleKind: 0, idleT: 4 + Math.random() * 3, landT: 0, landDur: 0.25, prevYaw: 0, prevSpeed: 0,
      runAmt: 0, pony: [], turnPh: 0, rag: null, phoneKind: 0, phoneT: 3 + Math.random() * 4,
      seed: Math.random() * 10, grounded: true, moving: false
    };
    var root = ch.root = new THREE.Group(), pr = ch.parts, bones = [];
    root.rotation.order = 'YXZ';
    function bone(name,parent,x,y,z) {
      var joint = pr[name] = new THREE.Bone();
      joint.name = name; joint.position.set(x,y,z || 0);
      if (parent) pr[parent].add(joint);
      bones.push(joint);
    }
    bone('root',null,0,0);
    bone('pelvis','root',0,D.hipY);
    ['L','R'].forEach(function (side,i) {
      bone('hip'+side,'pelvis',i?-D.hipX:D.hipX,0);
      bone('knee'+side,'hip'+side,0,-D.thigh);
      bone('ankle'+side,'knee'+side,0,-D.shin);
    });
    bone('spine','pelvis',0,D.spineY);
    bone('chest','spine',0,.19);
    bone('neck','chest',0,D.shY-.19);
    bone('head','neck',0,D.neckY-D.shY);
    ['L','R'].forEach(function (side,i) {
      bone('sh'+side,'chest',i?-D.shX:D.shX,D.shY-.19);
      bone('el'+side,'sh'+side,0,-D.upArm);
      bone('hand'+side,'el'+side,0,-D.foreArm);
    });
    if (F) {
      bone('pony','head',0,.18,-.123);
      bone('pony2','pony',.008,-.074,-.042);
      bone('pony3','pony2',-.01,-.074,-.024);
      ch.pony = bones.slice(18).map(function (joint) { return {joint:joint,a:0,v:0,z:0,vz:0}; });
    }
    buildBody(ch,bones);
    ch.mesh = new THREE.SkinnedMesh(ch.geoShort,G.charRig.getMaterials(true));
    ch.mesh.name = def.id;
    ch.mesh.frustumCulled = false;
    root.add(ch.mesh); ch.mesh.add(pr.root);
    root.updateMatrixWorld(true);
    ch.mesh.bind(new THREE.Skeleton(bones));
    // Local -Y follows the forearm and becomes +Z when raised to aim.
    for (var i = 0; i < WDEFS.length; i++) {
      var wm = WGEO[i] ? new THREE.Mesh(WGEO[i], propMaterials) : new THREE.Group();
      wm.position.set(.024,-.042,receiverZ[i]);
      wm.visible = false; pr.handR.add(wm); ch.weapons.push(wm);
    }
    ch.phone = new THREE.Mesh(PHONE_GEO, propMaterials);
    ch.phone.position.set(.023,-.026,-.02);
    ch.phone.visible = false; pr.handR.add(ch.phone);
    var blobOpts = { color: 0x000000, transparent: true, opacity: 0.36, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 };
    var blobTex = getBlobTex();
    if (blobTex) blobOpts.map = blobTex;
    ch.blob = new THREE.Mesh(new THREE.CircleGeometry(0.55, 16), new THREE.MeshBasicMaterial(blobOpts));
    ch.blob.rotation.x = -PI / 2; ch.blob.visible = false; ch.blob.renderOrder = 3;
    paintCharacter(ch);
    return ch;
  }
  function paintCharacter(ch) {
    var o = ch.outfits[ch.outfit] || ch.outfits[0];
    ch.mesh.geometry = o.legsCovered ? ch.geoLong : ch.geoShort;
    G.charRig.paintSlots(ch.mesh.geometry,Object.assign({},ch.base,o,{
      stubble:new THREE.Color(ch.base.skin).lerp(new THREE.Color(ch.base.hair),.24).getHex(),
      legs:ch.female && !o.legsCovered ? ch.base.skin : o.bottom,
      topAccent:new THREE.Color(o.top).multiplyScalar(.82).getHex(),
      buckle:ch.female ? 0xd8b04a : 0xa7a9ac, laces:0xe8dfce
    }));
  }

  function applyShadowSettings() {
    var on = shadowsOn();
    for (var c = 0; c < CHL.length; c++) {
      var ch = CHL[c], i;
      ch.mesh.castShadow = on; ch.mesh.receiveShadow = false;
      for (i = 0; i < ch.weapons.length; i++) ch.weapons[i].castShadow = on;
      ch.phone.castShadow = on;
    }
  }

  // ---------- weapons ----------
  function syncWeapon() {
    var W = WDEFS[wIndex], w = P.weapon;
    w.id = W.id; w.name = W.name; w.clip = W.clip; w.max = W.max; w.auto = W.auto; w.melee = !!W.melee;
    P.ammo.clip = W.clip; P.ammo.max = W.max;
  }
  function setWeapon(i, silent) {
    if (typeof i === 'string') { for (var k = 0; k < WDEFS.length; k++) if (WDEFS[k].id === i) { i = k; break; } }
    if (typeof i !== 'number' || isNaN(i)) return;
    i = ((i % WDEFS.length) + WDEFS.length) % WDEFS.length;
    if (!unlocked[WDEFS[i].id]) return;
    if (i === wIndex && !silent) return;
    wIndex = i; if (act) act.wIndex = i;
    P.reloading = false; pumpT = 0;
    if (muzzle) {
      muzzle.position.copy(act.weapons[i].position);
      muzzle.position.y += WDEFS[i].mz || -.3;
      muzzle.position.z += i===1 ? .005 : .01;
    }
    fireCd = Math.max(fireCd, 0.25);
    syncWeapon();
    if (!silent) emit('weaponChanged', { weapon: P.weapon });
  }
  P.selectWeapon = setWeapon;
  function startReload() {
    var W = WDEFS[wIndex];
    if (W.melee || P.reloading || W.clip >= W.max || P.dead) return;
    P.reloading = true; reloadT = W.reload;
  }
  P.reload = startReload;
  P.refillAmmo = function () {
    for (var i = 0; i < WDEFS.length; i++) WDEFS[i].clip = WDEFS[i].max;
    P.reloading = false; syncWeapon();
    emit('weaponChanged', { weapon: P.weapon });
  };
  P.unlockWeapon = function (id) { if (unlocked.hasOwnProperty(id)) unlocked[id] = true; };

  // ---------- fx ----------
  function addTracer(a, b, color) {
    var t = null;
    for (var i = 0; i < tracers.length; i++) if (tracers[i].life <= 0) { t = tracers[i]; break; }
    if (!t) {
      var m = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 1), new THREE.MeshBasicMaterial({ color: 0xffe080, transparent: true, opacity: 0.9 }));
      m.frustumCulled = false; m.visible = false; G.scene.add(m);
      t = { mesh: m, life: 0 }; tracers.push(t);
    }
    var len = a.distanceTo(b);
    t.mesh.material.color.setHex(color || 0xffe080);
    t.mesh.position.copy(a).add(b).multiplyScalar(0.5);
    t.mesh.scale.set(1, 1, Math.max(0.01, len));
    t.mesh.lookAt(b);
    t.mesh.visible = true; t.life = 0.07;
  }
  function spawnSparks(p, n, color) {
    if (!sparkGeo) sparkGeo = new THREE.BoxGeometry(0.06, 0.06, 0.06);
    for (var i = 0; i < n; i++) {
      var s = null;
      for (var j = 0; j < sparks.length; j++) if (sparks[j].life <= 0) { s = sparks[j]; break; }
      if (!s) {
        if (sparks.length > 80) return;
        var m = new THREE.Mesh(sparkGeo, new THREE.MeshBasicMaterial({ color: color }));
        m.visible = false; G.scene.add(m);
        s = { mesh: m, vel: new V3(), life: 0 }; sparks.push(s);
      }
      s.mesh.material.color.setHex(color);
      s.mesh.position.copy(p);
      s.vel.set((Math.random() - 0.5) * 6, Math.random() * 4 + 1, (Math.random() - 0.5) * 6);
      s.life = 0.3 + Math.random() * 0.3; s.mesh.visible = true;
    }
  }
  function spawnPuff(x, y, z, size, color) {
    if (!puffGeo) puffGeo = new THREE.SphereGeometry(0.5, 6, 5);
    var p = null;
    for (var i = 0; i < puffs.length; i++) if (puffs[i].life <= 0) { p = puffs[i]; break; }
    if (!p) {
      if (puffs.length >= 24) return;
      var m = new THREE.Mesh(puffGeo, new THREE.MeshBasicMaterial({ color: 0xc9b99a, transparent: true, opacity: 0.4, depthWrite: false }));
      m.visible = false; G.scene.add(m);
      p = { mesh: m, life: 0, max: 0.5, size: 0.3 }; puffs.push(p);
    }
    p.mesh.material.color.setHex(color || 0xc9b99a);
    p.mesh.position.set(x + (Math.random() - 0.5) * 0.2, y + 0.08, z + (Math.random() - 0.5) * 0.2);
    p.size = size; p.max = 0.45 + Math.random() * 0.2; p.life = p.max;
    p.mesh.scale.setScalar(size); p.mesh.visible = true;
  }
  function updateFx(dt) {
    var i, t, s, p;
    for (i = 0; i < tracers.length; i++) { t = tracers[i]; if (t.life > 0) { t.life -= dt; if (t.life <= 0) t.mesh.visible = false; } }
    for (i = 0; i < sparks.length; i++) {
      s = sparks[i];
      if (s.life > 0) {
        s.life -= dt; s.vel.y -= 14 * dt;
        s.mesh.position.addScaledVector(s.vel, dt);
        if (s.mesh.position.y < 0.02) { s.mesh.position.y = 0.02; s.vel.set(0, 0, 0); }
        if (s.life <= 0) s.mesh.visible = false;
      }
    }
    for (i = 0; i < puffs.length; i++) {
      p = puffs[i];
      if (p.life > 0) {
        p.life -= dt;
        if (p.life <= 0) { p.mesh.visible = false; continue; }
        var f = p.life / p.max;
        p.mesh.scale.setScalar(p.size * (1 + (1 - f) * 1.8));
        p.mesh.material.opacity = 0.4 * f;
        p.mesh.position.y += dt * 0.5;
      }
    }
    if (flashT > 0) { flashT -= dt; if (flashT <= 0) { flashGroup.visible = false; flashLight.intensity = 0; } }
  }

  // ---------- ray tests ----------
  function rayCyl(o, d, cx, cz, r, y0, y1, maxT) {
    var ox = o.x - cx, oz = o.z - cz;
    var a = d.x * d.x + d.z * d.z;
    if (a < 1e-8) return -1;
    var b = 2 * (ox * d.x + oz * d.z), c = ox * ox + oz * oz - r * r;
    var disc = b * b - 4 * a * c;
    if (disc < 0) return -1;
    var t = (-b - Math.sqrt(disc)) / (2 * a);
    if (t < 0 || t > maxT) return -1;
    var y = o.y + d.y * t;
    return (y >= y0 && y <= y1) ? t : -1;
  }
  var _t0 = 0, _t1 = 0;
  function slab(o, d, lo, hi) {
    if (d > -1e-9 && d < 1e-9) return o >= lo && o <= hi;
    var a = (lo - o) / d, b = (hi - o) / d;
    if (a > b) { var t = a; a = b; b = t; }
    if (a > _t0) _t0 = a;
    if (b < _t1) _t1 = b;
    return _t0 <= _t1;
  }
  function rayBox(o, d, c, maxT) {
    _t0 = 0; _t1 = maxT;
    if (!slab(o.x, d.x, c.minX, c.maxX)) return -1;
    if (!slab(o.y, d.y, 0, c.h || 20)) return -1;
    if (!slab(o.z, d.z, c.minZ, c.maxZ)) return -1;
    return _t0 > 0 ? _t0 : -1;
  }

  function killFeed(text) { emit('killFeed', { text: text }); }
  function targetName(kind) { return kind === 'cop' ? '警察' : '路人'; }
  var HIT_LISTS = ['peds', 'cops', 'vehicles'];
  var HIT_KINDS = ['ped', 'cop', 'veh'];

  function traceShot(W, dir) {
    var best = RANGE, hit = null, kind = null;
    for (var li = 0; li < 3; li++) {
      var arr = G.state[HIT_LISTS[li]]; if (!arr) continue;
      var isV = li === 2;
      for (var i = 0; i < arr.length; i++) {
        var o = arr[i];
        if (!o || !o.pos) continue;
        if (!isAlive(o)) continue;
        if (o.driver === 'player') continue;
        var r = isV ? (o.radius || 2) * 0.8 : Math.max(o.radius || 0.4, 0.4);
        var t = rayCyl(org, dir, o.pos.x, o.pos.z, r, o.pos.y, o.pos.y + (isV ? 2 : 1.9), best);
        if (t >= 0 && t < best) { best = t; hit = o; kind = HIT_KINDS[li]; }
      }
    }
    var w = G.world;
    if (w && w.colliders) {
      for (var k = 0; k < w.colliders.length; k++) {
        var tb = rayBox(org, dir, w.colliders[k], best);
        if (tb >= 0 && tb < best) { best = tb; hit = null; kind = 'wall'; }
      }
    }
    if (dir.y < -1e-4) {
      var tg = -org.y / dir.y;
      if (tg > 0 && tg < best) { best = tg; hit = null; kind = 'ground'; }
    }
    endP.copy(org).addScaledVector(dir, best);
    addTracer(mp, endP, W.tracer);
    if (kind === 'ped' || kind === 'cop') {
      var head = (endP.y - hit.pos.y) > 1.6;
      var dmg = W.dmg * (head ? 2 : 1);
      if (typeof hit.takeHit === 'function') hit.takeHit(dmg, 'player');
      spawnSparks(endP, 6, 0xaa1111);
      emit('hit', { pos: endP.clone(), target: hit });
      if (!isAlive(hit)) killFeed((head ? '爆頭！' : '') + '擊倒' + targetName(kind));
    } else if (kind === 'veh') {
      if (G.vehicle && G.vehicle.damage) G.vehicle.damage(hit, W.vdmg);
      spawnSparks(endP, 8, 0xffcc44);
      emit('hit', { pos: endP.clone(), target: hit });
      if (hit.dead) killFeed('載具被摧毀');
    } else if (kind) {
      spawnSparks(endP, 7, kind === 'ground' ? 0xb09060 : 0xffdd88);
      emit('hit', { pos: endP.clone(), target: null });
    }
  }

  function fireGun(W) {
    var st = S(), cam = G.camera;
    cam.updateMatrixWorld();
    cam.getWorldDirection(aimDir);
    var e = cam.matrixWorld.elements;
    camR.set(e[0], e[1], e[2]); camU.set(e[4], e[5], e[6]);
    v1.set(st.pos.x, st.pos.y + 1.5, st.pos.z);
    var t0 = clamp(v1.sub(cam.position).dot(aimDir), 0, 30);
    org.copy(cam.position).addScaledVector(aimDir, t0);
    P.mesh.updateMatrixWorld(true);
    muzzle.getWorldPosition(mp);
    for (var i = 0; i < W.pellets; i++) {
      pdir.copy(aimDir);
      if (W.spread > 0) {
        pdir.addScaledVector(camR, (Math.random() - 0.5) * 2 * W.spread)
          .addScaledVector(camU, (Math.random() - 0.5) * 2 * W.spread).normalize();
      }
      traceShot(W, pdir);
    }
    flashGroup.visible = true; flashGroup.scale.setScalar(W.flash || 1);
    flashGroup.rotation.y = Math.random() * 6.28;
    flashLight.intensity = 35; flashT = 0.05; flashLight.position.copy(mp);
    emit('shoot', { pos: mp.clone(), dir: aimDir.clone(), weapon: W.id });
    P.pitch = clamp(P.pitch + W.recoil, -1.2, 1.0);
    kick = 1; shotRecent = 1.5; lastCombat = G.state.time || 0;
    shake = Math.max(shake, W.shake);
  }

  function startPunch(now) {
    if (now - punchLast < 0.8) punchCombo = (punchCombo + 1) % 3; else punchCombo = 0;
    punchLast = now;
    punchArm = punchCombo === 1 ? 0 : 1; if (punchCombo === 2) punchArm = 0;
    punchT = PUNCH_T; punchHitT = 0.1; punchRecent = 2.5;
    punchDmg = WDEFS[0].dmg * (punchCombo === 2 ? 1.7 : 1);
    shotRecent = 0.8; lastCombat = now;
  }
  function meleeHit() {
    var st = S();
    var fx = Math.sin(st.yaw), fz = Math.cos(st.yaw);
    var best = 2.0, hit = null, kind = null;
    for (var li = 0; li < 2; li++) {
      var arr = G.state[HIT_LISTS[li]]; if (!arr) continue;
      for (var i = 0; i < arr.length; i++) {
        var o = arr[i];
        if (!o || !o.pos || !isAlive(o)) continue;
        var dx = o.pos.x - st.pos.x, dz = o.pos.z - st.pos.z;
        var d = Math.sqrt(dx * dx + dz * dz) - (o.radius || 0.4);
        if (d > best || d < -1) continue;
        var dd = Math.sqrt(dx * dx + dz * dz) || 1;
        if ((dx * fx + dz * fz) / dd < 0.35) continue;
        best = d; hit = o; kind = HIT_KINDS[li];
      }
    }
    if (!hit) return;
    if (typeof hit.takeHit === 'function') hit.takeHit(punchDmg, 'player');
    v1.set(hit.pos.x, st.pos.y + 1.3, hit.pos.z);
    spawnSparks(v1, 4, 0xaa1111);
    emit('hit', { pos: v1.clone(), target: hit, weapon: 'fists' });
    shake = Math.max(shake, 0.08);
    if (!isAlive(hit)) killFeed('打昏' + targetName(kind));
  }

  // ---------- weapon wheel ----------
  function refreshWheelSlots() {
    for (var i = 0; i < WDEFS.length; i++) {
      var W = WDEFS[i], s = WW.slots[i] || (WW.slots[i] = {});
      s.id = W.id; s.name = W.name; s.clip = W.clip; s.max = W.max; s.locked = !unlocked[W.id]; s.current = (i === wIndex);
    }
  }
  function openWheel() {
    wheel.open = true; wheel.x = 0; wheel.y = 0;
    WW.open = true; WW.hover = wIndex; refreshWheelSlots();
    G.state.weaponWheel = WW; G.state.timeScale = 0.25;
    emit('weaponWheel', { open: true });
  }
  function closeWheel(select) {
    if (!wheel.open) return;
    wheel.open = false; WW.open = false; G.state.timeScale = 1;
    if (select && WW.hover >= 0 && WW.hover !== wIndex) setWeapon(WW.hover);
    emit('weaponWheel', { open: false, selected: WW.hover });
  }
  function wheelInput(dx, dy) {
    wheel.x += dx; wheel.y += dy;
    var len = Math.sqrt(wheel.x * wheel.x + wheel.y * wheel.y);
    if (len > 150) { wheel.x *= 150 / len; wheel.y *= 150 / len; len = 150; }
    if (len > 18) {
      var a = Math.atan2(wheel.x, -wheel.y); // 0 = up, clockwise positive
      var n = WDEFS.length, idx = ((Math.round(a / (TAU / n)) % n) + n) % n; // UI: slot i centred at -90deg + i*360/n
      if (unlocked[WDEFS[idx].id]) WW.hover = idx;
    }
    refreshWheelSlots();
  }

  // ---------- death / respawn ----------
  function die() {
    var st = S();
    P.dead = true; deadT = 3; st.alive = false; st.hp = 0;
    P.reloading = false; punchT = 0; closeWheel(false);
    if (st.vehicle && G.vehicle && G.vehicle.exit) G.vehicle.exit();
    st.vehicle = null; prevVeh = null; enterT = 0;
    trav = null; P.vaulting = false;
    act.root.visible = true; act.root.scale.setScalar(1);
    act.rag = { ang: 0, vel: 0, t: 0, dir: Math.random() < 0.6 ? -1 : 1, side: (Math.random() - 0.5) * 0.7,
      aL: -0.4 - Math.random() * 1.2, aR: -0.3 - Math.random() * 1.4, bL: Math.random() * 0.6, bR: Math.random() * 0.6, k: Math.random() * 0.5 };
    shake = Math.max(shake, 0.4);
    emit('playerDied', {});
  }
  function respawn(reason) {
    var st = S(); if (!st) return;
    if (st.vehicle && G.vehicle && G.vehicle.exit) G.vehicle.exit();
    closeWheel(false); endSwitch();
    var sp = spawnPt();
    st.pos.set(sp.x, groundAt(sp.x, sp.z), sp.z); st.yaw = sp.yaw || 0; P.camYaw = st.yaw;
    st.hp = st.maxHp; st.alive = true; st.vehicle = null;
    if (reason !== 'busted') {
      st.money = Math.floor((st.money || 0) * 0.9);
      emit('moneyChanged', { money: st.money });
    }
    if (G.setWanted) G.setWanted(0); else st.wanted = 0;
    P.dead = false; vy = 0; onGround = true; prevVeh = null; enterT = 0; punchT = 0;
    swimming = false; P.swimming = false; trav = null; P.vaulting = false;
    for (var i = 0; i < WDEFS.length; i++) WDEFS[i].clip = WDEFS[i].max;
    syncWeapon();
    P.reloading = false; lastHp = st.hp; regenAcc = 0;
    act.rag = null; zeroPose(act.C); zeroPose(act.T);
    act.pos.copy(st.pos); act.yaw = st.yaw;
    act.root.rotation.set(0, st.yaw, 0); act.root.scale.setScalar(1); act.root.visible = true; camInit = false;
    emit('playerRespawn', {});
  }
  P.respawn = respawn;

  // ---------- characters: placement, switching, outfits ----------
  function spawnPt() { return (G.world && G.world.spawnPoints && G.world.spawnPoints.player) || { x: 0, z: 0, yaw: 0 }; }
  function pushOut(p) {
    if (!G.world || !G.world.collide) return;
    for (var it = 0; it < 4; it++) {
      var c = G.world.collide(p.x, p.z, RADIUS); if (!c) break;
      p.x += (c.nx || 0) * (c.pen || 0); p.z += (c.nz || 0) * (c.pen || 0);
    }
  }
  function placeCharacters() {
    var st = S(), sp = spawnPt();
    var L = CH.lucia, J = CH.jason, home = null, hs = G.world && G.world.safehouses;
    L.pos.set(sp.x, 0, sp.z); L.yaw = sp.yaw || 0; L.camYaw = L.yaw;
    if (hs && hs.length) for (var i = 0; i < hs.length; i++) if (hs[i] && hs[i].door && hs[i].owner === 'jason') { home = hs[i]; break; }
    if (home) J.pos.set(home.door.x + 1.5, 0, home.door.z + 1.5);
    else {
      var y = sp.yaw || 0;
      J.pos.set(sp.x + Math.cos(y) * 3 + Math.sin(y) * 2, 0, sp.z - Math.sin(y) * 3 + Math.cos(y) * 2);
    }
    pushOut(J.pos); J.yaw = (sp.yaw || 0) + 0.6; J.camYaw = J.yaw;
    L.pos.y = groundAt(L.pos.x, L.pos.z); J.pos.y = groundAt(J.pos.x, J.pos.z);
    if (st) { st.pos.copy(act.pos); st.yaw = act.yaw; P.camYaw = act.camYaw; }
  }
  function lockedByStory() { var s = G.state.story; return !!(s && s.lockSwitch); }
  function canSwitch(st) {
    return !P.dead && !st.vehicle && ((st.wanted | 0) === 0) && !lockedByStory() && !swimming && !trav && onGround && !sw.active && !wheel.open && st.alive !== false;
  }
  function endSwitch() {
    if (!sw.active) return;
    sw.active = false; P.switching = false;
    if (G.state.charSwitch) { G.state.charSwitch.active = false; G.state.charSwitch.t = 1; }
    emit('characterSwitchDone', { id: P.current });
  }
  function switchCharacter(id, opts) {
    var st = S(); opts = opts || {};
    if (!st || !act) return false;
    if (id == null) id = act.id === 'lucia' ? 'jason' : 'lucia';
    var to = CH[id];
    if (!to || to === act) return false;
    if (!opts.force && !canSwitch(st)) return false;
    if (opts.force && (st.vehicle || P.dead || sw.active)) {
      if (st.vehicle && G.vehicle && G.vehicle.exit) G.vehicle.exit();
      if (st.vehicle || P.dead) return false;
      endSwitch();
    }
    var from = act;
    from.pos.copy(st.pos); from.yaw = st.yaw; from.wIndex = wIndex; from.camYaw = P.camYaw;
    from.idleKind = 0; from.phoneKind = 0; from.phoneT = 5 + Math.random() * 4; from.rag = null;
    for (var i = 0; i < from.weapons.length; i++) from.weapons[i].visible = false;
    if (G.camera) { sw.from.copy(G.camera.position); sw.fromLook.copy(camLook); }
    var dx = to.pos.x - from.pos.x, dz = to.pos.z - from.pos.z;
    sw.H = clamp(25 + Math.sqrt(dx * dx + dz * dz) * 0.6, 25, 160);
    act = to; P.current = id; P.mesh = to.root;
    swimming = false; P.swimming = false; trav = null;
    st.pos.copy(to.pos); st.yaw = to.yaw; P.camYaw = to.camYaw; P.pitch = -0.15;
    vy = 0; onGround = true; wasAir = false; P.aiming = false; P.reloading = false; punchT = 0; shotRecent = 0; punchRecent = 0;
    to.prevYaw = to.yaw;
    to.parts.handR.add(muzzle);
    setWeapon(to.wIndex, true);
    st.character = id;
    var instant = !!opts.instant || !G.camera;
    G.state.charSwitch = { active: !instant, from: from.id, to: id, t: 0 };
    if (instant) { sw.active = false; P.switching = false; camInit = false; }
    else { sw.active = true; sw.t = 0; sw.dur = SWITCH_DUR; P.switching = true; }
    emit('weaponChanged', { weapon: P.weapon });
    emit('characterSwitched', { id: id, from: from.id });
    return true;
  }
  P.switchCharacter = switchCharacter;
  P.switchTo = switchCharacter;
  P.setCharacter = switchCharacter;
  P.canSwitch = function () { var st = S(); return !!st && canSwitch(st); };

  function setOutfit(seed, id) {
    var ch = CH[id || P.current] || act; if (!ch) return false;
    var n = ch.outfits.length, idx;
    if (typeof seed === 'string') { for (var i = 0; i < n; i++) if (ch.outfits[i].name === seed || ch.outfits[i].en === seed) idx = i; }
    if (idx == null) {
      seed = Math.abs(Math.floor(+seed || 0));
      idx = seed % n;
      if (idx === ch.outfit && seed !== ch.outfitSeed) idx = (idx + 1) % n; // a purchase always changes the look
    }
    ch.outfit = idx; ch.outfitSeed = typeof seed === 'number' ? seed : idx;
    paintCharacter(ch);
    emit('playerOutfit', { id: ch.id, outfit: idx, name: ch.outfits[idx].name });
    return true;
  }
  P.setOutfit = setOutfit;
  P.getOutfits = function () { var o = {}; for (var i = 0; i < CHL.length; i++) o[CHL[i].id] = CHL[i].outfitSeed; return o; };
  P.outfitNames = function (id) { var ch = CH[id || P.current]; return ch ? ch.outfits.map(function (o) { return o.name; }) : []; };
  P.getCharacter = function (id) {
    var ch = CH[id || P.current]; if (!ch) return null;
    var st = S(), isAct = ch === act;
    return { id: ch.id, name: ch.name, active: isAct, pos: (isAct && st) ? st.pos.clone() : ch.pos.clone(), yaw: isAct && st ? st.yaw : ch.yaw,
      weapon: WDEFS[isAct ? wIndex : ch.wIndex].id, outfit: ch.outfit, outfitName: ch.outfits[ch.outfit].name };
  };
  P.setCharacterPos = function (id, x, z, yaw) {
    var ch = CH[id]; if (!ch) return false;
    var st = S();
    ch.pos.set(x, groundAt(x, z), z); if (typeof yaw === 'number') { ch.yaw = yaw; ch.camYaw = yaw; }
    if (ch === act && st && !st.vehicle) { st.pos.copy(ch.pos); if (typeof yaw === 'number') { st.yaw = yaw; P.camYaw = yaw; } camInit = false; }
    return true;
  };

  // ---------- vault / climb traversal ----------
  function startTrav(type, st, tx, ty, tz, peak, dur) {
    trav = { type: type, t: 0, dur: dur, fx: st.pos.x, fy: st.pos.y, fz: st.pos.z, tx: tx, ty: ty, tz: tz, peak: peak };
    P.vaulting = true;
    emit('playerVault', { type: type });
  }
  function tryVault(st, fx, fz) {
    var w = G.world; if (!w || !w.colliders || trav) return false;
    var cs = w.colliders, px = st.pos.x + fx * (RADIUS + 0.35), pz = st.pos.z + fz * (RADIUS + 0.35), c = null;
    for (var i = 0; i < cs.length; i++) {
      var k = cs[i];
      if (px < k.minX - 0.05 || px > k.maxX + 0.05 || pz < k.minZ - 0.05 || pz > k.maxZ + 0.05) continue;
      var h = (typeof k.h === 'number') ? k.h : 99;
      if (h - st.pos.y > VAULT_MAX_H || h <= st.pos.y + 0.05) continue;
      c = k; break;
    }
    if (!c) return false;
    for (var d = 0.6; d <= 3.4; d += 0.2) {
      var tx = st.pos.x + fx * d, tz = st.pos.z + fz * d;
      if (tx > c.minX - RADIUS && tx < c.maxX + RADIUS && tz > c.minZ - RADIUS && tz < c.maxZ + RADIUS) continue;
      if (w.collide && w.collide(tx, tz, RADIUS)) continue;
      startTrav('vault', st, tx, groundAt(tx, tz), tz, c.h + 0.25, 0.3 + d * 0.08);
      return true;
    }
    return false;
  }
  function updateTrav(dt, st) {
    trav.t += dt;
    var u = clamp(trav.t / trav.dur, 0, 1), e = smooth(u);
    st.pos.x = trav.fx + (trav.tx - trav.fx) * e; st.pos.z = trav.fz + (trav.tz - trav.fz) * e;
    var base = trav.fy + (trav.ty - trav.fy) * u;
    var lift = Math.max(0, trav.peak - Math.max(trav.fy, trav.ty));
    st.pos.y = base + lift * Math.sin(PI * u);
    if (u >= 1) {
      st.pos.y = trav.ty;
      if (trav.type === 'climb') { swimming = false; P.swimming = false; }
      trav = null; P.vaulting = false; onGround = true; wasAir = false; vy = 0;
      act.landT = act.landDur = 0.18;
    }
  }

  // ---------- camera ----------
  function clipCam(base, pos, minLen) {
    var dx = pos.x - base.x, dy = pos.y - base.y, dz = pos.z - base.z;
    var len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < 0.01) return;
    camClipD.set(dx / len, dy / len, dz / len);
    var best = len, w = G.world;
    if (!w || !w.colliders) return;
    var loX = Math.min(base.x, pos.x) - 0.5, hiX = Math.max(base.x, pos.x) + 0.5;
    var loZ = Math.min(base.z, pos.z) - 0.5, hiZ = Math.max(base.z, pos.z) + 0.5;
    var cs = w.colliders;
    for (var i = 0; i < cs.length; i++) {
      var c = cs[i];
      if (c.maxX < loX || c.minX > hiX || c.maxZ < loZ || c.minZ > hiZ) continue;
      var t = rayBox(base, camClipD, c, best);
      if (t >= 0 && t < best) best = t;
    }
    if (best < len) pos.copy(base).addScaledVector(camClipD, Math.max(minLen, best - 0.35));
  }

  function updateCamera(dt) {
    var st = S(), cam = G.camera; if (!cam) return;
    var veh = st.vehicle, now = G.state.time || 0;
    var tdist, tfov, tsh = 0, tlook = 0;
    if (veh && veh.pos) {
      camBase.set(veh.pos.x, (veh.pos.y || 0) + 1.6, veh.pos.z);
      var sp = Math.abs(veh.speed || 0);
      tdist = 7 + Math.min(sp, 45) * 0.12;
      tfov = 65 + Math.min(sp, 50) * 0.6;
      tlook = clamp((veh.speed || 0) * 0.14, -6, 8);
      if (now - lastMouseMove > 1.2 && sp > 2) {
        var target = veh.yaw + ((veh.speed || 0) < -3 ? PI : 0);
        P.camYaw += angDiff(target, P.camYaw) * Math.min(1, dt * 2.5);
      }
      if (now - lastMouseMove > 1.2) P.pitch += (-0.2 - P.pitch) * Math.min(1, dt * 1.5);
    } else {
      var by = st.pos.y + 1.55;
      if (swimming) by = Math.max(by, waterLevel() + 0.85);
      camBase.set(st.pos.x, by, st.pos.z);
      tdist = P.aiming ? 2.2 : (swimming ? 4.2 : 4.6 + sprintAmt * 0.5);
      tfov = (P.aiming ? 50 : 70) + sprintAmt * 9;
      tsh = P.aiming ? 0.7 : 0.25;
      if (P.dead) tdist = 5 + (3 - Math.max(0, deadT)) * 0.8;
    }
    var ks = Math.min(1, dt * 8);
    camDist += (tdist - camDist) * ks;
    camShoulder += (tsh - camShoulder) * ks;
    lookAheadSm += (tlook - lookAheadSm) * Math.min(1, dt * 3);
    camFov += (tfov - camFov) * Math.min(1, dt * 5);

    var cp = Math.cos(P.pitch);
    camDir.set(Math.sin(P.camYaw) * cp, Math.sin(P.pitch), Math.cos(P.camYaw) * cp);
    var rx = -Math.cos(P.camYaw), rz = Math.sin(P.camYaw);
    camBase.x += rx * camShoulder; camBase.z += rz * camShoulder;
    camWant.copy(camBase).addScaledVector(camDir, -camDist);
    if (camWant.y < 0.4) camWant.y = 0.4;
    if (!camInit) { camPos.copy(camWant); camInit = true; camFov = tfov; camDist = tdist; }
    camPos.lerp(camWant, 1 - Math.exp(-dt * (veh ? 8 : (sw.active ? 30 : 16))));
    clipCam(camBase, camPos, veh ? 1.5 : 0.8);
    if (camPos.y < 0.4) camPos.y = 0.4;

    cam.position.copy(camPos);
    if (shake > 0.001) {
      var amp = shake * shake * 0.45;
      cam.position.x += (Math.sin(now * 53) + Math.sin(now * 37 + 1)) * 0.5 * amp;
      cam.position.y += (Math.sin(now * 47 + 2) + Math.sin(now * 29)) * 0.5 * amp;
      cam.position.z += (Math.sin(now * 41 + 4) + Math.sin(now * 61)) * 0.5 * amp;
      shake = Math.max(0, shake - dt * 1.8);
    }
    if (veh) camLook.set(camBase.x + Math.sin(veh.yaw || 0) * lookAheadSm, camBase.y, camBase.z + Math.cos(veh.yaw || 0) * lookAheadSm);
    else camLook.copy(camBase).addScaledVector(camDir, P.aiming ? 12 : 6);

    if (sw.active) {
      // GTA-V-style sky swoop: rise, travel, descend
      var u = clamp(sw.t / sw.dur, 0, 1);
      var hz = smooth(clamp((u - 0.15) / 0.7, 0, 1));
      var up = smooth(clamp(u / 0.3, 0, 1)) * (1 - smooth(clamp((u - 0.7) / 0.3, 0, 1)));
      v1.copy(sw.from).lerp(camPos, hz); v1.y += sw.H * up;
      v2.copy(sw.fromLook).lerp(camLook, hz);
      cam.position.copy(v1); cam.lookAt(v2);
      camFov += (70 + up * 8 - camFov) * Math.min(1, dt * 6);
    } else cam.lookAt(camLook);
    if (Math.abs(cam.fov - camFov) > 0.05) { cam.fov = camFov; cam.updateProjectionMatrix(); }
  }

  // =====================================================================
  //  ANIMATION
  // =====================================================================
  function restPose(ch, T, t) {
    var F = ch.female, br = Math.sin(t * 1.9 + ch.seed);
    T.lean = 0.02 + br * 0.012; T.armLx = br * 0.03; T.armRx = -br * 0.03;
    T.armLz = F ? 0.1 : 0.13; T.armRz = -T.armLz;
    T.elbowL = T.elbowR = -0.15; T.headX = br * 0.015;
    T.legLz = F ? -0.012 : 0.035; T.legRz = -T.legLz;
  }
  function walkCycle(ch, T, dt, speed, run, st) {
    var F = ch.female;
    ch.phase += speed * dt * (F ? 1.45 : 1.32);
    var ph = ch.phase, s = Math.sin(ph), c = Math.cos(ph);
    var amp = (F ? 0.36 : 0.32) + run * 0.45;
    T.legLx = s * amp; T.legRx = -s * amp;
    T.kneeL = Math.max(0, -c) * (0.35 + run * 1.0) + 0.05; T.kneeR = Math.max(0, c) * (0.35 + run * 1.0) + 0.05;
    var armAmp = (F ? 0.45 : 0.6) * (0.5 + run * 0.9);
    T.armLx = -s * armAmp; T.armRx = s * armAmp;
    T.elbowL = -0.25 - run * 0.95 - Math.max(0, -s) * 0.15; T.elbowR = -0.25 - run * 0.95 - Math.max(0, s) * 0.15;
    T.armLz = (F ? 0.12 : 0.1) + run * 0.05; T.armRz = -T.armLz;
    var sway = (F ? 0.11 : 0.045) * (1 - run * 0.55);
    T.hipSway = c * sway; T.hipShift = c * (F ? 0.025 : 0.01) * (1 - run * 0.5);
    T.hipYaw = s * (F ? 0.16 : 0.1) * (0.6 + run * 0.4);
    T.twist = -s * (F ? 0.1 : 0.14) * (0.5 + run);
    T.lean = 0.04 + run * 0.26;
    T.headX = -T.lean * 0.55; T.headZ = -c * sway * 0.3;
    var si = Math.floor(ph / PI);
    if (si !== ch.lastStep) {
      ch.lastStep = si;
      if (speed > 6 && onGround) spawnPuff(st.pos.x, st.pos.y, st.pos.z, 0.22 + run * 0.12);
      emit('footstep', { pos: st.pos, run: run, id: ch.id });
    }
  }
  function idlePose(ch, T, dt, t, yawRate, busy, gun) {
    ch.idleT -= dt;
    if (ch.idleT <= 0) {
      if (ch.idleKind === 0) { ch.idleKind = 1 + Math.floor(Math.random() * 4); ch.idleT = 2.5 + Math.random() * 2.5; }
      else { ch.idleKind = 0; ch.idleT = 4 + Math.random() * 5; }
    }
    if (busy) { ch.idleKind = 0; ch.idleT = Math.max(ch.idleT, 3); }
    var k = ch.idleKind;
    if (k === 1) { T.headY = Math.sin(t * 0.9) * 0.75; T.headX += 0.05; }
    else if (k === 2) { T.hipSway = 0.07; T.hipShift = 0.03; T.kneeR = 0.22; T.legRx = -0.06; T.legRz -= 0.05; T.sideLean = -0.04; }
    else if (k === 3) {
      if (ch.female) { T.armLz = 0.75; T.armLx = 0.3; T.elbowL = -1.5; T.hipSway = 0.06; T.hipShift = 0.025; }
      else if (!gun) { T.armLx = -0.55; T.armRx = -0.5; T.armLz = -0.3; T.armRz = 0.3; T.elbowL = T.elbowR = -1.75; }
      else { T.headZ = 0.15; }
    } else if (k === 4) { T.headZ = Math.sin(t * 1.6) * 0.25; T.armLz += 0.05; T.armRz -= 0.05; }
    if (Math.abs(yawRate) > 1.2) { // turn in place: small stepping
      ch.turnPh += dt * 10;
      var tp = Math.sin(ch.turnPh);
      T.legLx = tp * 0.25; T.legRx = -tp * 0.25;
      T.kneeL = Math.max(0, -Math.cos(ch.turnPh)) * 0.5; T.kneeR = Math.max(0, Math.cos(ch.turnPh)) * 0.5;
      ch.idleKind = 0;
    }
  }
  function airPose(T, rising, gunUp) {
    if (rising) {
      T.legLx = -0.6; T.kneeL = 0.8; T.legRx = 0.25; T.kneeR = 0.35;
      if (!gunUp) { T.armLx = -1.9; T.armRx = -1.9; T.armLz = 0.35; T.armRz = -0.35; T.elbowL = T.elbowR = -0.3; }
    } else {
      T.legLx = -0.35; T.legRx = 0.15; T.kneeL = 0.4; T.kneeR = 0.5;
      if (!gunUp) { T.armLx = -0.3; T.armRx = -0.3; T.armLz = 1.1; T.armRz = -1.1; }
      T.lean = 0.05;
    }
    T.hipSway = 0; T.hipYaw = 0;
  }
  function swimPose(ch, T, dt, speed, t) {
    var moving = speed > 0.3;
    ch.phase += dt * (moving ? (speed > 3 ? 6.5 : 5) : 2.4);
    var ph = ch.phase;
    if (moving) {
      T.bodyRx = 1.3; T.headX = -0.95;
      T.armRx = -1.7 + Math.sin(ph) * 1.45; T.armLx = -1.7 + Math.sin(ph + PI) * 1.45;
      T.armRz = -0.25 - Math.max(0, Math.cos(ph)) * 0.35; T.armLz = 0.25 + Math.max(0, Math.cos(ph + PI)) * 0.35;
      T.elbowR = -0.2 - Math.max(0, -Math.cos(ph)) * 0.9; T.elbowL = -0.2 - Math.max(0, -Math.cos(ph + PI)) * 0.9;
      var k2 = Math.sin(ph * 2);
      T.legLx = k2 * 0.32; T.legRx = -k2 * 0.32; T.kneeL = 0.15 + Math.max(0, k2) * 0.35; T.kneeR = 0.15 + Math.max(0, -k2) * 0.35;
      T.twist = Math.sin(ph) * 0.25; T.hipYaw = Math.sin(ph) * 0.15; T.bodyRz = Math.sin(ph) * 0.22;
    } else {
      T.bodyRx = 0.22;
      var sc = Math.sin(ph * 2);
      T.armLz = 0.95 + sc * 0.3; T.armRz = -0.95 - sc * 0.3; T.armLx = T.armRx = -0.5 + Math.cos(ph * 2) * 0.25; T.elbowL = T.elbowR = -0.6;
      var kk = Math.sin(ph * 1.5);
      T.legLx = kk * 0.45; T.legRx = -kk * 0.45; T.kneeL = 0.5 + kk * 0.3; T.kneeR = 0.5 - kk * 0.3;
      T.headX = -0.15;
    }
  }
  function travPose(T) {
    var u = trav.t / trav.dur;
    if (trav.type === 'vault') {
      T.legLx = -1.2; T.legRx = -0.9; T.kneeL = 1.5; T.kneeR = 1.2; T.lean = 0.45;
      T.armRx = -0.9 + u * 0.8; T.armRz = 0.25; T.elbowR = -0.1; T.armLx = -1.6; T.armLz = 0.6; T.elbowL = -0.4;
      T.bodyRz = 0.18; T.headX = -0.3;
    } else if (u < 0.45) {
      T.armLx = T.armRx = -2.7; T.elbowL = T.elbowR = -0.3; T.legLx = 0.2; T.legRx = 0.1; T.lean = 0.3;
    } else {
      T.armLx = T.armRx = -0.6; T.elbowL = T.elbowR = -1.4; T.legLx = -1.4; T.kneeL = 1.8; T.legRx = -0.4; T.kneeR = 0.9; T.lean = 0.5;
    }
  }
  function deathPose(ch, T) {
    var r = ch.rag;
    if (r.t < 0.22) {
      T.kneeL = T.kneeR = 1.3; T.legLx = T.legRx = -0.7; T.bodyY = -0.3; T.lean = 0.4;
      T.armLx = -1.0; T.armRx = -1.2; T.armLz = 0.5; T.armRz = -0.5; T.headX = 0.3;
      return;
    }
    T.armLx = r.aL; T.armLz = 0.9 + r.bL; T.armRx = r.aR; T.armRz = -0.9 - r.bR; T.elbowL = -0.5; T.elbowR = -0.7;
    T.legLx = -0.2 - r.k; T.legRx = 0.1; T.legLz = 0.15; T.legRz = -0.2; T.kneeL = 0.3 + r.k; T.kneeR = 0.2;
    T.headX = r.dir > 0 ? -0.5 : 0.3; T.headY = r.side * 1.2;
  }
  function phonePose(T, call) {
    if (call) { T.armRx = -0.25; T.armRz = -0.55; T.elbowR = -2.5; T.headZ = 0.15; }
    else { T.armRx = -0.45; T.armRz = 0.2; T.elbowR = -1.6; T.armLx = -0.4; T.armLz = -0.25; T.elbowL = -1.45; T.headX = 0.4; }
  }

  function poseActive(ch, dt, speed, airborne, st, now) {
    var T = ch.T, W = WDEFS[wIndex], gun = !W.melee;
    var run = clamp(speed / SPRINT, 0, 1);
    var dts = Math.max(dt, 1e-4);
    var yawRate = angDiff(st.yaw, ch.prevYaw) / dts; ch.prevYaw = st.yaw;
    var accel = (speed - ch.prevSpeed) / dts; ch.prevSpeed = speed;
    ch.runAmt += (run - ch.runAmt) * Math.min(1, dt * 5);
    ch.landT = Math.max(0, ch.landT - dt);
    zeroPose(T); restPose(ch, T, now);
    ch.grounded = false; ch.moving = false;
    if (P.dead && ch.rag) { deathPose(ch, T); return; }
    if (enterT > 0) {
      T.lean = 0.5; T.legLx = -0.9; T.legRx = -0.9; T.kneeL = 0.9; T.kneeR = 0.9;
      T.armLx = -0.8; T.armRx = -0.8; T.elbowL = -0.6; T.elbowR = -0.6;
      return;
    }
    if (trav) { travPose(T); return; }
    if (swimming) { swimPose(ch, T, dt, speed, now); return; }
    var moving = speed > 0.3 && !airborne;
    var aimed = (P.aiming || shotRecent > 0) && gun;
    var phone = !!G.state.phoneOpen && !aimed;
    ch.grounded = !airborne; ch.moving = moving;
    if (moving) walkCycle(ch, T, dt, speed, run, st);
    else if (!airborne) idlePose(ch, T, dt, now, yawRate, aimed || P.reloading || punchRecent > 0 || phone, gun);
    if (airborne) airPose(T, vy > 0.5, aimed);
    if (ch.landT > 0 && !airborne) {
      var f = ch.landT / ch.landDur;
      T.kneeL += 0.9 * f; T.kneeR += 0.9 * f; T.legLx -= 0.45 * f; T.legRx -= 0.45 * f; T.lean += 0.25 * f;
      T.armLz += 0.2 * f; T.armRz -= 0.2 * f;
    }
    if (moving) {
      T.lean += clamp(accel * 0.012, -0.12, 0.18);
      T.bodyRz = clamp(-yawRate * 0.035 * (0.3 + run), -0.22, 0.22);
    }
    // head looks toward camera direction
    var look = angDiff(P.camYaw, st.yaw);
    if (!aimed && Math.abs(look) < 2.0 && ch.idleKind !== 1) T.headY = clamp(look, -1.1, 1.1) * 0.7 - T.twist;
    T.headX += -P.pitch * (aimed ? 0.5 : 0.3);

    if (phone) phonePose(T, false);
    else if (gun) {
      if (P.reloading) {
        T.armRx = -1.0; T.elbowR = -1.3; T.armRz = 0.15;
        T.armLx = -1.1 + Math.sin(reloadT * 10) * 0.2; T.elbowL = -1.4; T.armLz = -0.35;
        T.headX = 0.2; T.lean = Math.max(T.lean, 0.1);
      } else if (aimed) {
        var ap = -PI / 2 - P.pitch;
        T.aim = 1; T.armRx = ap + kick * 0.12; T.elbowR = -0.05; T.armRz = 0;
        T.armLx = ap + 0.1 + (pumpT > 0 ? Math.sin(pumpT * 14) * 0.25 : 0); T.elbowL = -0.3; T.armLz = -0.42;
        T.lean = 0.03; T.twist = 0.12; T.headX = -P.pitch * 0.5; T.headY = -0.1; T.bodyRz = 0;
        if (!moving) { T.legLx = -0.12; T.legRx = 0.1; T.hipYaw = 0.1; }
      } else if (!airborne) {
        T.armRx = moving ? T.armRx * 0.4 - 0.45 : -0.55; T.elbowR = -0.6; T.armRz = -0.12;
      }
    } else if (punchRecent > 0 || punchT > 0) {
      T.armLx = -0.9; T.elbowL = -1.5; T.armLz = -0.2; T.armRx = -0.9; T.elbowR = -1.5; T.armRz = 0.2;
      if (!moving) T.lean = 0.08;
      if (punchT > 0) {
        var a = Math.sin(PI * (1 - punchT / PUNCH_T));
        if (punchArm) { T.armRx = -0.9 - 0.65 * a; T.elbowR = -1.5 * (1 - a); T.armRz = 0.2 - 0.2 * a; T.twist = 0.5 * a; }
        else { T.armLx = -0.9 - 0.65 * a; T.elbowL = -1.5 * (1 - a); T.armLz = -0.2 + 0.2 * a; T.twist = -0.5 * a; }
        T.lean = 0.2 * a; T.headX = 0;
      }
    }
  }

  function poseInactive(ch, dt, now, st) {
    var T = ch.T;
    zeroPose(T); restPose(ch, T, now);
    ch.grounded = true; ch.moving = false; ch.runAmt *= 0.9;
    ch.phoneT -= dt;
    if (ch.phoneT <= 0) { ch.phoneKind = (ch.phoneKind + 1) % 3; ch.phoneT = 6 + Math.random() * 6; }
    if (ch.phoneKind < 2) phonePose(T, ch.phoneKind === 1);
    else { T.hipSway = 0.06; T.hipShift = 0.025; T.kneeR = 0.2; if (ch.female) { T.armLz = 0.75; T.armLx = 0.3; T.elbowL = -1.5; } }
    if (ch.phoneKind === 1 && ch.female) { T.armLz = 0.7; T.armLx = 0.3; T.elbowL = -1.5; }
    // glance at the active protagonist when close
    var dx = st.pos.x - ch.pos.x, dz = st.pos.z - ch.pos.z, d2 = dx * dx + dz * dz;
    if (d2 < 100 && !st.vehicle) {
      var la = angDiff(Math.atan2(dx, dz), ch.yaw);
      if (Math.abs(la) < 1.8) { T.headY = clamp(la, -1.0, 1.0) * 0.8; T.headX = Math.min(T.headX, 0.1); }
    }
  }

  function applyPose(ch, dt) {
    var C = ch.C, T = ch.T, pr = ch.parts, D = ch.D, i, k;
    for (i = 0; i < KEYS.length; i++) { k = KEYS[i]; C[k] += (T[k] - C[k]) * (1 - Math.exp(-dt * RATES[i])); }
    // Standing shoes stay level while the legs stagger into an aiming stance.
    var planted = ch.grounded && !ch.moving;
    pr.ankleL.rotation.set(planted ? -C.legLx-C.kneeL : 0, 0, planted ? -C.legLz : 0, 'ZYX');
    pr.ankleR.rotation.set(planted ? -C.legRx-C.kneeR : 0, 0, planted ? -C.legRz : 0, 'ZYX');
    var drop = 0;
    if (ch.grounded) {
      var tl = D.thigh, sl = D.shin + (planted ? 0 : D.foot);
      var hl = tl * Math.cos(C.legLx) + sl * Math.cos(C.legLx + C.kneeL);
      var hr = tl * Math.cos(C.legRx) + sl * Math.cos(C.legRx + C.kneeR);
      if (planted) {
        hl = hl * Math.cos(C.legLz) - D.hipX * Math.sin(C.hipSway);
        hr = hr * Math.cos(C.legRz) + D.hipX * Math.sin(C.hipSway);
      }
      drop = (Math.max(hl, hr) - (tl + sl)) * (ch.moving ? 0.45 : 1);
    }
    pr.hipL.rotation.set(C.legLx, 0, C.legLz - C.hipSway);
    pr.hipR.rotation.set(C.legRx, 0, C.legRz - C.hipSway);
    pr.kneeL.rotation.x = C.kneeL; pr.kneeR.rotation.x = C.kneeR;
    pr.pelvis.position.set(C.hipShift, D.hipY + C.bodyY + drop, 0);
    pr.pelvis.rotation.set(0, C.hipYaw, C.hipSway);
    var twist = C.twist - C.hipYaw, side = C.sideLean - C.hipSway * .7;
    pr.spine.rotation.set(.35*C.lean,.35*twist,.35*side);
    pr.chest.rotation.set(.45*C.lean,.45*twist,.45*side);
    pr.neck.rotation.set(.2*C.lean,.2*twist,.2*side);
    pr.head.rotation.set(C.headX, C.headY, C.headZ);
    pr.shL.rotation.set(C.armLx, 0, C.armLz); pr.shR.rotation.set(C.armRx, 0, C.armRz);
    pr.elL.rotation.x = C.elbowL; pr.elR.rotation.x = C.elbowR;
    var r = ch.rag;
    if (r) {
      ch.root.rotation.x = r.dir * r.ang;
      ch.root.rotation.z = r.side * (r.ang / (PI / 2));
    } else { ch.root.rotation.x = C.bodyRx; ch.root.rotation.z = C.bodyRz; }
    if (pr.pony) {
      var sdt = Math.min(dt,.033), pitch = ch.root.rotation.x + C.lean + C.headX;
      var sway = -C.hipSway*1.5 - ch.root.rotation.z - C.headZ;
      for (i=0;i<3;i++) {
        var p = ch.pony[i], ph = ch.phase - i*.55;
        var tgt = Math.max(.04,.12 + ch.runAmt*.29 - pitch*.45) + Math.sin(ph*2)*.07*ch.runAmt;
        var tz = sway*.45 + Math.sin(ph)*.1*ch.runAmt;
        p.v += ((tgt-p.a)*(72-i*11)-p.v*10)*sdt; p.a += p.v*sdt;
        p.vz += ((tz-p.z)*(60-i*9)-p.vz*9)*sdt; p.z += p.vz*sdt;
        p.joint.rotation.set(p.a,0,p.z);
      }
    }
  }
  function updateRagdoll(ch, dt) {
    var r = ch.rag; if (!r) return;
    r.t += dt;
    if (r.t < 0.22) return;
    if (r.ang < PI / 2 || r.vel < 0) {
      r.vel += (5 + 16 * Math.sin(Math.max(r.ang, 0.05))) * dt;
      r.ang += r.vel * dt;
      if (r.ang >= PI / 2) {
        r.ang = PI / 2;
        if (r.vel > 1.5) { r.vel = -r.vel * 0.28; shake = Math.max(shake, 0.15); } else r.vel = 0;
      }
      if (r.ang < 0) { r.ang = 0; r.vel = 0; }
    }
  }
  function placeRoot(ch, x, y, z, yaw) {
    var lift = ch.rag ? 0.12 * (ch.rag.ang / (PI / 2)) : 0;
    var ground = groundAt(x, z);
    var surface = G.world && G.world.visualSurfaceHeight ? G.world.visualSurfaceHeight(x, z) : surfaceAt(x, z);
    lift += Math.max(0, surface - ground) * clamp(1 - Math.max(0, y - ground) / .25, 0, 1);
    ch.root.position.set(x, y + lift, z); ch.root.rotation.y = yaw;
  }
  function updateBlob(ch, x, y, z, gy, visible) {
    var b = ch.blob;
    if (!visible) { b.visible = false; return; }
    var h = Math.max(0, y - gy);
    if (h >= 2.0) { b.visible = false; return; }
    var base = shadowsOn() ? 0.22 : 0.36;
    var fade = 1 - h / 2.0;
    var sc = 1 / (1 + h * 0.35);
    var surfY = Math.max(gy, surfaceAt(x, z));
    b.visible = true;
    b.position.set(x, surfY + 0.015, z);
    b.scale.set(sc, sc, sc);
    b.material.opacity = base * fade;
  }

  function updateInactive(ch, dt, now, st) {
    ch.pos.y = groundAt(ch.pos.x, ch.pos.z);
    poseInactive(ch, dt, now, st);
    applyPose(ch, dt);
    placeRoot(ch, ch.pos.x, ch.pos.y, ch.pos.z, ch.yaw);
    ch.root.visible = true; ch.root.scale.setScalar(1);
    ch.phone.visible = ch.phoneKind < 2;
    for (var i = 0; i < ch.weapons.length; i++) ch.weapons[i].visible = false;
    updateBlob(ch, ch.pos.x, ch.pos.y, ch.pos.z, ch.pos.y, !waterAt(ch.pos.x, ch.pos.z));
  }

  // =====================================================================
  //  MAIN UPDATE
  // =====================================================================
  function update(dt, game) {
    if (G.charRig && G.world && typeof G.world.envIntensity === 'number') G.charRig.syncEnvIntensity(G.world.envIntensity);
    var st = S();
    if (!st || !G.state.running || !G.camera || !act) return;
    var inp = G.input || { keys: {}, mouseDX: 0, mouseDY: 0 };
    var keys = inp.keys || {};
    var now = G.state.time || 0;
    var rdt = (G.state.rawDt > 0) ? Math.min(G.state.rawDt, 0.05) : dt;
    var phoneOpen = !!G.state.phoneOpen;
    var i;

    // weapon wheel (hold Q on foot)
    var qWant = !!keys.KeyQ && !st.vehicle && !P.dead && !sw.active && !phoneOpen;
    if (qWant && !wheel.open) openWheel();
    else if (!qWant && wheel.open) closeWheel(!st.vehicle && !P.dead);

    // mouse look
    var dx = inp.mouseDX || 0, dy = inp.mouseDY || 0;
    if (!inp.locked && !inp.mouseDown) { dx = 0; dy = 0; }
    if (wheel.open) { wheelInput(dx, dy); dx = 0; dy = 0; }
    if (phoneOpen || sw.active) { dx = 0; dy = 0; }
    if (dx || dy) {
      var s = SENS * (P.aiming ? 0.6 : 1);
      P.camYaw -= dx * s;
      P.pitch = clamp(P.pitch - dy * s, -1.2, 1.0);
      lastMouseMove = now;
    }

    // damage tracking / regen
    if (st.hp < lastHp) lastCombat = now;
    if (!P.dead && st.hp > 0 && st.hp < st.maxHp && now - lastCombat > 8) {
      regenAcc += dt * 2.0;
      if (regenAcc >= 1) { var add = Math.floor(regenAcc); regenAcc -= add; st.hp = Math.min(st.maxHp, st.hp + add); }
    }
    lastHp = st.hp;

    // inactive protagonists idle where they were left
    for (i = 0; i < CHL.length; i++) if (CHL[i] !== act) updateInactive(CHL[i], dt, now, st);

    // character switch swoop timer (real time, unaffected by slow-mo)
    if (sw.active) {
      sw.t += rdt;
      if (G.state.charSwitch) G.state.charSwitch.t = clamp(sw.t / sw.dur, 0, 1);
      if (sw.t >= sw.dur) endSwitch();
    }

    if (!P.dead && st.hp <= 0) die();
    if (P.dead) {
      deadT -= dt;
      shotRecent = 0; P.aiming = false;
      updateRagdoll(act, dt);
      poseActive(act, dt, 0, false, st, now);
      applyPose(act, dt);
      placeRoot(act, st.pos.x, st.pos.y, st.pos.z, st.yaw);
      act.phone.visible = false;
      var deadGy = groundAt(st.pos.x, st.pos.z);
      updateBlob(act, st.pos.x, st.pos.y, st.pos.z, deadGy, !swimming && !(waterAt(st.pos.x, st.pos.z) && st.pos.y <= waterLevel() + 0.4));
      updateCamera(dt); updateFx(dt);
      if (deadT <= 0) respawn();
      return;
    }

    // weapon select
    for (i = 0; i < 4; i++) {
      var dn = !!keys['Digit' + (i + 1)];
      if (dn && !prevDigit[i] && !sw.active) setWeapon(i);
      prevDigit[i] = dn;
    }
    if (wheelPending !== 0) {
      var ni = wIndex;
      for (var tries = 0; tries < 4; tries++) { ni = (ni + (wheelPending > 0 ? 1 : -1) + 4) % 4; if (unlocked[WDEFS[ni].id]) break; }
      setWeapon(ni); wheelPending = 0;
    }

    // switch character (C)
    var cDown = !!keys.KeyC;
    if (cDown && !prevKeyC) {
      if (!switchCharacter(null)) {
        if ((st.wanted | 0) > 0) killFeed('通緝中無法切換角色');
        else if (lockedByStory()) killFeed('現在無法切換角色');
      }
    }
    prevKeyC = cDown;

    // enter / exit
    var fDown = !!keys.KeyF;
    if (fDown && !prevKeyF && G.vehicle && !sw.active && !trav) {
      if (st.vehicle) { if (G.vehicle.exit) G.vehicle.exit(); }
      else if (G.vehicle.tryEnter) G.vehicle.tryEnter();
      if (!st.vehicle) { vy = 0; var g0 = groundUnder(st.pos.x, st.pos.z); if (st.pos.y < g0) st.pos.y = g0; }
      else { swimming = false; P.swimming = false; closeWheel(false); }
    }
    prevKeyF = fDown;

    P.aiming = !!(P.rmb || inp.rightDown) && !st.vehicle && !swimming && !trav && !sw.active && !phoneOpen && !wheel.open;
    shotRecent = Math.max(0, shotRecent - dt);
    punchRecent = Math.max(0, punchRecent - dt);
    pumpT = Math.max(0, pumpT - dt);
    kick = Math.max(0, kick - dt * 8);
    var airborne = false, speed = 0, sprinting = false;

    // vehicle transitions
    if (st.vehicle && !prevVeh) { enterT = 0.28; enterFrom.copy(act.root.position); }
    else if (!st.vehicle && prevVeh) { act.root.scale.setScalar(1); enterT = 0; }
    prevVeh = st.vehicle;

    if (st.vehicle && st.vehicle.pos) {
      var v = st.vehicle;
      st.pos.copy(v.pos); st.pos.y = Math.max(waterLevel() - 1, v.pos.y || 0);
      st.yaw = v.yaw || 0;
      P.reloading = false; P.aiming = false; punchT = 0;
      if (enterT > 0) {
        enterT -= dt;
        var f = 1 - clamp(enterT / 0.28, 0, 1);
        act.root.visible = true;
        poseActive(act, dt, 0, false, st, now);
        applyPose(act, dt);
        placeRoot(act, enterFrom.x + (st.pos.x - enterFrom.x) * f, st.pos.y + (1 - f) * 0.2, enterFrom.z + (st.pos.z - enterFrom.z) * f, st.yaw);
        act.root.scale.setScalar(Math.max(0.05, 1 - f));
        if (enterT <= 0) { act.root.visible = false; act.root.scale.setScalar(1); }
      } else act.root.visible = false;
      sprintAmt += (0 - sprintAmt) * Math.min(1, dt * 6);
      act.blob.visible = false; act.phone.visible = false;
    } else {
      act.root.visible = true;
      var locked = sw.active;
      var fw = locked ? 0 : (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0);
      var rt = locked ? 0 : (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
      var sy = Math.sin(P.camYaw), cy = Math.cos(P.camYaw);
      var mx = sy * fw - cy * rt, mz = cy * fw + sy * rt;
      var ml = Math.sqrt(mx * mx + mz * mz);
      if (ml > 0.01) { mx /= ml; mz /= ml; }
      var shift = !!(keys.ShiftLeft || keys.ShiftRight);
      var wl = waterLevel(), blocked = false, gy;

      if (trav) {
        updateTrav(dt, st);
      } else if (swimming) {
        // ---- swimming ----
        var sspd = shift ? SWIM_FAST : SWIM;
        if (ml > 0.01) {
          var nx = st.pos.x + mx * sspd * dt, nz = st.pos.z + mz * sspd * dt;
          if (!waterAt(nx, nz)) {
            var lx = nx + mx * 0.5, lz = nz + mz * 0.5;
            if (!(G.world && G.world.collide && G.world.collide(lx, lz, RADIUS))) startTrav('climb', st, lx, groundAt(lx, lz), lz, groundAt(lx, lz) + 0.3, 0.6);
          } else { st.pos.x = nx; st.pos.z = nz; }
          speed = sspd;
          st.yaw += angDiff(Math.atan2(mx, mz), st.yaw) * Math.min(1, dt * 6);
        }
        if (!trav && !waterAt(st.pos.x, st.pos.z)) { swimming = false; P.swimming = false; onGround = false; vy = 0; }
      } else {
        // ---- on foot ----
        var sprint = shift && !P.aiming;
        var spd = (sprint ? SPRINT : WALK) * (P.aiming ? 0.6 : 1);
        if (ml > 0.01) {
          st.pos.x += mx * spd * dt; st.pos.z += mz * spd * dt;
          speed = spd; sprinting = sprint && onGround;
          if (!(P.aiming || shotRecent > 0)) st.yaw += angDiff(Math.atan2(mx, mz), st.yaw) * Math.min(1, dt * 12);
        }
        if (P.aiming || shotRecent > 0) st.yaw += angDiff(P.camYaw, st.yaw) * Math.min(1, dt * 16);

        if (onGround && keys.Space && !locked) {
          if (!(ml > 0.01 && tryVault(st, mx, mz))) { vy = JUMP_V; onGround = false; }
        }
        gy = groundUnder(st.pos.x, st.pos.z);
        vyBefore = vy;
        if (onGround && !trav) {
          if (st.pos.y - gy > 0.35) onGround = false;
          else st.pos.y = gy;
        }
        if (!onGround && !trav) {
          vy -= GRAV * dt; st.pos.y += vy * dt;
          if (st.pos.y <= gy && vy <= 0) { st.pos.y = gy; vy = 0; onGround = true; }
        }
        airborne = !onGround && !trav;
        if (wasAir && onGround) {
          var hard = vyBefore < -8;
          for (i = 0; i < (hard ? 4 : 2); i++) spawnPuff(st.pos.x, st.pos.y, st.pos.z, hard ? 0.4 : 0.28);
          if (hard) shake = Math.max(shake, 0.12);
          act.landDur = hard ? 0.35 : 0.22; act.landT = act.landDur;
        }
        wasAir = airborne;
        // enter water
        if (!trav && waterAt(st.pos.x, st.pos.z) && st.pos.y <= wl + 0.4) {
          swimming = true; P.swimming = true; onGround = false; wasAir = false; airborne = false;
          if (vy > 0) vy = 0;
          P.reloading = false; closeWheel(false);
          for (i = 0; i < 3; i++) spawnPuff(st.pos.x, wl, st.pos.z, 0.45, 0xe8f4ff);
          emit('splash', { pos: st.pos.clone(), speed: Math.abs(vy) });
        }
      }

      // collisions (skipped mid-vault)
      if (!trav && G.world && G.world.collide) {
        for (var it = 0; it < 3; it++) {
          var c = G.world.collide(st.pos.x, st.pos.z, RADIUS);
          if (!c) break;
          var pen = c.pen || 0;
          if (pen > 0.001) blocked = true;
          st.pos.x += (c.nx || 0) * pen; st.pos.z += (c.nz || 0) * pen;
        }
        if (blocked && sprinting && ml > 0.01 && onGround && !swimming) tryVault(st, mx, mz);
      }
      // bump into the idle protagonist
      for (i = 0; i < CHL.length; i++) {
        var o = CHL[i]; if (o === act) continue;
        var ox = st.pos.x - o.pos.x, oz = st.pos.z - o.pos.z, od = Math.sqrt(ox * ox + oz * oz);
        if (od < 0.7 && od > 1e-4 && Math.abs(st.pos.y - o.pos.y) < 1.5) { st.pos.x = o.pos.x + ox / od * 0.7; st.pos.z = o.pos.z + oz / od * 0.7; }
      }
      sprintAmt += ((sprinting ? 1 : 0) - sprintAmt) * Math.min(1, dt * 5);

      // reload
      var W = WDEFS[wIndex];
      var rDown = !!keys.KeyR;
      if (rDown && !prevKeyR && !swimming) startReload();
      prevKeyR = rDown;
      if (P.reloading) {
        reloadT -= dt;
        if (reloadT <= 0) { P.reloading = false; W.clip = W.max; syncWeapon(); }
      }

      // firing (LMB when locked or hovering the canvas, or E); not while swimming / vaulting / wheel / switching / phone
      fireCd -= dt;
      var canFire = !swimming && !trav && !wheel.open && !sw.active && !phoneOpen;
      var fireHeld = ((inp.mouseDown && (inp.locked || overCanvas)) || !!keys.KeyE) && canFire;
      var press = fireHeld && !prevFire;
      prevFire = fireHeld;
      if (fireCd <= 0 && !P.reloading && (W.auto ? fireHeld : press)) {
        if (W.melee) { startPunch(now); fireCd = W.delay; }
        else if (W.clip <= 0) { startReload(); fireCd = 0.25; }
        else {
          W.clip--; fireCd = W.delay; fireGun(W);
          if (W.id === 'shotgun') pumpT = 0.6;
          syncWeapon();
          if (W.clip <= 0 && W.auto) startReload();
        }
      }
      if (punchT > 0) {
        punchT -= dt;
        if (punchHitT > 0) { punchHitT -= dt; if (punchHitT <= 0) meleeHit(); }
      }

      // animate
      poseActive(act, dt, speed, airborne, st, now);
      applyPose(act, dt);
      if (swimming && !trav) {
        var hzn = clamp(act.C.bodyRx / 1.3, 0, 1);
        var tgt = wl - 1.42 + 1.12 * hzn + Math.sin(now * 2.2) * 0.04 + (keys.Space ? 0.1 : 0);
        if (vy < 0 && st.pos.y > tgt) { vy -= GRAV * dt; st.pos.y = Math.max(tgt, st.pos.y + vy * dt); if (st.pos.y <= tgt) vy = 0; }
        else { vy = 0; st.pos.y += (tgt - st.pos.y) * Math.min(1, dt * 3); }
      }
      placeRoot(act, st.pos.x, st.pos.y, st.pos.z, st.yaw);
      var showGun = !swimming && !trav && !(phoneOpen && !P.aiming);
      for (i = 0; i < act.weapons.length; i++) act.weapons[i].visible = showGun && i === wIndex;
      act.phone.visible = phoneOpen && !swimming && !trav && !P.aiming;
      var blobGy = groundAt(st.pos.x, st.pos.z);
      var inWater = swimming || (waterAt(st.pos.x, st.pos.z) && st.pos.y <= wl + 0.4);
      updateBlob(act, st.pos.x, st.pos.y, st.pos.z, blobGy, !inWater);
    }
    act.pos.copy(st.pos); act.yaw = st.yaw;
    if (wheel.open) refreshWheelSlots();

    updateCamera(dt);
    // Swing the arm in chest space so the grip and muzzle stay rigid on handR.
    if (act.T.aim && !st.vehicle) {
      var pr = act.parts;
      G.camera.getWorldDirection(aimDir).applyQuaternion(pr.chest.getWorldQuaternion(_q).invert());
      v1.set(0,-1,0).applyQuaternion(pr.elR.quaternion).applyQuaternion(pr.shR.quaternion);
      _q.setFromUnitVectors(v1,aimDir).multiply(pr.shR.quaternion);
      pr.shR.quaternion.slerp(_q,act.C.aim);
    }
    updateFx(dt);
  }

  var eventUnsubs = [], domUnsubs = [];
  function unhookEvents() {
    while (eventUnsubs.length) { try { eventUnsubs.pop()(); } catch (e) {} }
    while (domUnsubs.length) { try { domUnsubs.pop()(); } catch (e) {} }
  }
  function bindDom(target, type, fn, opts) {
    if (!target || !target.addEventListener) return;
    target.addEventListener(type, fn, opts);
    domUnsubs.push(function () { target.removeEventListener(type, fn, opts); });
  }
  function bindGame(ev, fn) {
    if (!G.on) return;
    var unsub = G.on(ev, fn);
    eventUnsubs.push(typeof unsub === 'function' ? unsub : function () { if (G.off) G.off(ev, fn); });
  }
  function hookEvents() {
    unhookEvents();
    bindDom(document, 'mousedown', function (e) {
      if (e.button === 2) P.rmb = true;
    });
    bindDom(document, 'mouseup', function (e) { if (e.button === 2) P.rmb = false; });
    bindDom(document, 'mousemove', function (e) {
      var tg = e.target, tn = tg && tg.tagName;
      overCanvas = !(tn === 'BUTTON' || tn === 'INPUT' || tn === 'SELECT' || tn === 'A' || tn === 'TEXTAREA');
    });
    bindDom(document, 'contextmenu', function (e) { if (G.state.running) e.preventDefault(); });
    bindDom(document, 'wheel', function (e) {
      if (G.state.running && !G.state.paused && e.deltaY && !G.state.phoneOpen) wheelPending = e.deltaY > 0 ? 1 : -1;
    }, { passive: true });
    bindDom(window, 'blur', function () { P.rmb = false; });

    if (G.on) {
      bindGame('start', function () {
        var s = S();
        if (s && !s.vehicle) { placeCharacters(); camInit = false; }
        lastHp = s ? s.hp : 100;
      });
      bindGame('settingsChanged', applyShadowSettings);
      bindGame('pause', function (d) { if (d && d.paused && wheel.open) closeWheel(false); });
      bindGame('explosion', function (d) {
        var s = S(); if (!s || !d || !d.pos) return;
        var dist = Math.sqrt(Math.pow(d.pos.x - s.pos.x, 2) + Math.pow(d.pos.z - s.pos.z, 2));
        shake = Math.max(shake, clamp(1.1 - dist / 70, 0, 1));
      });
      bindGame('vehicleCrash', function (d) {
        var s = S(); if (!s || !d) return;
        var mine = d.vehicle && d.vehicle === s.vehicle;
        var amt = clamp((d.speed || 0) / 30, 0, 1);
        if (mine) shake = Math.max(shake, 0.25 + amt * 0.6);
        else if (d.vehicle && d.vehicle.pos) {
          var dist = Math.sqrt(Math.pow(d.vehicle.pos.x - s.pos.x, 2) + Math.pow(d.vehicle.pos.z - s.pos.z, 2));
          shake = Math.max(shake, clamp(amt * (1 - dist / 40), 0, 0.5));
        }
      });
      // Vehicle may eject the player itself (bike crash, sinking car, boat exit): hand over to foot / swim mode
      bindGame('vehicleExited', function (d) {
        var s = S(); if (!s || s.vehicle) return;
        vy = 0; trav = null; P.vaulting = false; enterT = 0;
        if (act) { act.root.visible = true; act.root.scale.setScalar(1); }
        if (waterAt(s.pos.x, s.pos.z) && s.pos.y <= waterLevel() + 0.4) {
          swimming = true; P.swimming = true; onGround = false; wasAir = false;
          emit('splash', { pos: s.pos.clone(), speed: 0 });
        } else { onGround = s.pos.y - groundAt(s.pos.x, s.pos.z) < 0.35; wasAir = !onGround; }
      });
      bindGame('bikeFall', function () {
        shake = Math.max(shake, 0.35);
        if (act) { act.landDur = 0.5; act.landT = 0.5; }
      });
      bindGame('busted', function () {
        var s = S(); if (!s || P.dead) return;
        // AI already deducts the fine before emitting 'busted'; do not charge twice
        respawn('busted');
      });
    }
  }

  function init(game) {
    if (initialized) { hookEvents(); return; }
    initialized = true;
    var st = S();
    LOWQ = !!(G.settings && G.settings.quality === 'low');
    propMaterials = [[.31,.82],[.68,.06],[.55,.02]].map(function (pair) {
      return new THREE.MeshStandardMaterial({vertexColors:true,roughness:pair[0],metalness:pair[1]});
    });
    buildWeaponGeos();
    CH.lucia = buildCharacter(CDEF.lucia); CH.jason = buildCharacter(CDEF.jason);
    CHL = [CH.lucia, CH.jason];
    for (var i = 0; i < CHL.length; i++) { G.scene.add(CHL[i].root); G.scene.add(CHL[i].blob); }
    act = CH.lucia; P.mesh = act.root; P.current = 'lucia';
    muzzle = new THREE.Object3D(); muzzle.position.set(0, -0.3, 0); act.parts.handR.add(muzzle);
    flashGroup = new THREE.Group(); flashGroup.visible = false; muzzle.add(flashGroup);
    var fm = new THREE.MeshBasicMaterial({ color: 0xffd060, transparent: true, opacity: 0.95, depthWrite: false });
    flashGroup.add(new THREE.Mesh(new THREE.SphereGeometry(0.1, 6, 6), fm));
    var f2 = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.3, 0.02), fm); f2.position.y = -0.12; flashGroup.add(f2);
    flashGroup.add(new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.02, 0.02), fm));
    flashGroup.add(new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.02, 0.2), fm));
    flashLight = new THREE.PointLight(0xffaa44, 0, 12, 2);
    G.scene.add(flashLight);
    CH.jason.wIndex = 1;
    setWeapon(1, true);
    applyShadowSettings();
    refreshWheelSlots();
    G.state.weaponWheel = WW;
    G.state.charSwitch = { active: false, from: null, to: 'lucia', t: 1 };
    placeCharacters();
    if (st) { st.character = 'lucia'; lastHp = st.hp; }
    hookEvents();
  }

  G.player = P;
  G.modules = G.modules || {};
  G.modules.player = { init: init, update: update };
})();

