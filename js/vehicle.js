/* js/vehicle.js - shared vehicle templates, arcade physics and pooled effects. */
(function () {
  'use strict';
  const Game = window.Game;
  Game.state.vehicles ||= [];
  const { clamp, rand: rnd, lerp, s2l, pick, bindEvents } = Game.u;
  const { makeCanvas, makeRadialTex, disposeObj } = Game.gfx;
  const { groundAt, surfaceAt, waterLevel, isWater: waterAt } = Game.wq;
  const { sin, cos, abs, min, max, sqrt, PI } = Math;
  const emit = (event, data) => Game.emit(event, data);
  const shadowsOn = () => Game.settings?.shadows !== false;

  // ---------- type specs ----------
  // L length(z), W width(x), bh body height, ch cabin height, clear ground clearance, wr wheel radius
  var SPECS = {
    sedan:  { L: 4.4, W: 1.9,  bh: 0.7,  ch: 0.55, clear: 0.35, wr: 0.36, cabZ: -0.1,  cabL: 2.2, maxSpeed: 38, accel: 14, hp: 240, grip: 8,   mass: 1.0, steer: 0.55 },
    sports: { L: 4.4, W: 1.95, bh: 0.5,  ch: 0.4,  clear: 0.28, wr: 0.34, cabZ: -0.3,  cabL: 1.9, maxSpeed: 52, accel: 22, hp: 200, grip: 9.5, mass: 0.9, steer: 0.6 },
    suv:    { L: 4.7, W: 2.0,  bh: 0.9,  ch: 0.7,  clear: 0.45, wr: 0.42, cabZ: -0.2,  cabL: 2.8, maxSpeed: 34, accel: 12, hp: 350, grip: 7,   mass: 1.4, steer: 0.5 },
    truck:  { L: 6.2, W: 2.3,  bh: 0.6,  ch: 1.0,  clear: 0.6,  wr: 0.5,  cabZ: 1.85,  cabL: 1.8, maxSpeed: 28, accel: 8,  hp: 500, grip: 6,   mass: 2.4, steer: 0.45 },
    police: { L: 4.5, W: 1.92, bh: 0.7,  ch: 0.55, clear: 0.35, wr: 0.36, cabZ: -0.1,  cabL: 2.2, maxSpeed: 44, accel: 17, hp: 300, grip: 8.5, mass: 1.1, steer: 0.56 },
    muscle: { L: 4.9, W: 1.95, bh: 0.62, ch: 0.42, clear: 0.3,  wr: 0.38, cabZ: -0.35, cabL: 2.0, maxSpeed: 50, accel: 21, hp: 260, grip: 7.2, mass: 1.3, steer: 0.55 },
    van:    { L: 5.2, W: 2.0,  bh: 1.0,  ch: 0.75, clear: 0.4,  wr: 0.4,  cabZ: -0.6,  cabL: 3.8, maxSpeed: 32, accel: 10, hp: 330, grip: 6.5, mass: 1.8, steer: 0.48 },
    convertible: { L: 4.45, W: 1.92, bh: 0.55, ch: 0, clear: 0.3, wr: 0.35, cabZ: -0.3, cabL: 2.0, maxSpeed: 48, accel: 19, hp: 210, grip: 8.8, mass: 1.0, steer: 0.58 },
    motorbike: { L: 2.15, W: 0.8, bh: 0.5, ch: 0, clear: 0.3, wr: 0.32, cabZ: 0, cabL: 0, maxSpeed: 56, accel: 24, hp: 150, grip: 9.5, mass: 0.35, steer: 0.75, bike: true },
    boat:   { L: 6.2, W: 2.4,  bh: 0.8,  ch: 0.5,  clear: 0,    wr: 0.3,  cabZ: 0,     cabL: 0,   maxSpeed: 40, accel: 12, hp: 280, grip: 1.6, mass: 1.6, steer: 1.0, boat: true }
  };
  var COLORS = [0xc0392b, 0x2980b9, 0x27ae60, 0xf1c40f, 0xe67e22, 0x8e44ad, 0x1abc9c, 0xecf0f1, 0x2c3e50, 0x7f8c8d, 0xe84393, 0x16a085, 0x34495e, 0x111418, 0x9b1c1c];
  var PASTEL = [0xf7a8c4, 0x7fe0d0, 0xa8d8f0, 0xf9e79f, 0xd7b8f3, 0xfdfdfd, 0xffb38a, 0xff7eb6, 0x5fd3e8];
  var BOATC = [0x1b2a5c, 0xc0392b, 0x16a085, 0x111418, 0xe84393, 0x2980b9, 0xf39c12];
  var CARGO = [0xbdc3c7, 0x95a5a6, 0xd35400, 0x2c3e50, 0xeeeeee];

  // Profiles. body rows: [z, yBottom, yTop, halfWidthFraction]; cab rows: [z, yBelt, yRoof, halfWidthFracBottom, halfWidthFracTop]
  // hy/ty head/tail lamp height, by/bhh bumper centre/height.
  var PROF = {
    sedan: {
      body: [[-2.2, .50, .88, .92], [-2.05, .40, 1.0, .98], [-1.6, .36, 1.05, 1], [0.9, .36, 1.05, 1], [1.7, .38, .98, .99], [2.2, .46, .80, .93]],
      cab: [[-1.6, 1.0, 1.07, .88, .80], [-0.95, 1.0, 1.60, .88, .74], [0.35, 1.0, 1.60, .88, .74], [1.15, 1.0, 1.06, .88, .80]],
      hood: [1.15, 2.2], by: .47, bhh: .22, hy: .68, ty: .74
    },
    police: {
      body: [[-2.25, .50, .88, .92], [-2.1, .40, 1.0, .98], [-1.65, .36, 1.05, 1], [0.95, .36, 1.05, 1], [1.75, .38, .98, .99], [2.25, .46, .80, .93]],
      cab: [[-1.65, 1.0, 1.07, .88, .80], [-1.0, 1.0, 1.60, .88, .74], [0.4, 1.0, 1.60, .88, .74], [1.2, 1.0, 1.06, .88, .80]],
      hood: [1.2, 2.25], by: .47, bhh: .22, hy: .68, ty: .74
    },
    sports: {
      body: [[-2.2, .40, .72, .92], [-2.0, .30, .80, .98], [-1.2, .28, .80, 1], [0.6, .28, .80, 1], [1.5, .28, .68, .99], [2.2, .36, .52, .92]],
      cab: [[-1.4, .76, .83, .86, .78], [-0.5, .76, 1.18, .86, .70], [0.1, .76, 1.18, .86, .70], [0.95, .76, .80, .86, .78]],
      hood: [0.95, 2.2], by: .38, bhh: .16, hy: .50, ty: .62, stripeY: .6, stripes: true, wing: true, spokes: 5
    },
    suv: {
      body: [[-2.35, .55, 1.20, .94], [-2.2, .48, 1.36, .99], [-1.9, .45, 1.36, 1], [1.2, .45, 1.36, 1], [1.95, .46, 1.22, .99], [2.35, .52, 1.05, .94]],
      cab: [[-2.15, 1.30, 1.38, .9, .86], [-1.95, 1.30, 2.05, .9, .84], [0.55, 1.30, 2.05, .9, .84], [1.25, 1.30, 1.36, .9, .84]],
      hood: [1.25, 2.35], by: .6, bhh: .26, hy: .98, ty: 1.0, cladding: true, rails: true, cabF: .88
    },
    van: {
      body: [[-2.6, .50, 1.30, .94], [-2.45, .45, 1.45, .99], [-2.0, .40, 1.45, 1], [1.2, .40, 1.45, 1], [2.0, .42, 1.05, .99], [2.6, .50, .90, .93]],
      cab: [[-2.5, 1.38, 2.25, .92, .88], [-2.35, 1.38, 2.25, .92, .88], [0.55, 1.38, 2.25, .92, .88], [1.35, 1.38, 1.50, .92, .86]],
      hood: [1.35, 2.6], by: .56, bhh: .26, hy: .82, ty: .98, cladding: true, glassMinZ: -0.9, noC: true, vent: true, cabF: .92
    },
    muscle: {
      body: [[-2.45, .42, .90, .93], [-2.3, .34, 1.0, .99], [-1.7, .30, 1.02, 1], [0.7, .30, 1.02, 1], [1.8, .32, 1.0, .99], [2.45, .40, .88, .93]],
      cab: [[-1.55, .96, 1.0, .88, .80], [-0.95, .96, 1.40, .88, .74], [0.05, .96, 1.40, .88, .74], [0.7, .96, 1.0, .88, .80]],
      hood: [0.7, 2.45], by: .42, bhh: .2, hy: .66, ty: .72, stripeY: .8, stripes: true, scoop: true, spokes: 5
    },
    truck: {
      body: [[-3.1, .70, 1.15, .9], [-2.95, .62, 1.22, .96], [2.4, .62, 1.22, .96], [3.1, .66, 1.0, .9]],
      cab: [[0.95, 1.16, 2.2, .9, .86], [2.25, 1.16, 2.2, .9, .86], [2.8, 1.16, 1.62, .9, .86]],
      hood: [2.8, 3.1], by: .75, bhh: .28, hy: .9, ty: 1.0, cargo: true, noC: true, noB: true, stacks: true, cabF: .9, sill: .32, glassMinZ: 1.25
    },
    // open-top: body profile dips into a cockpit tub (tubY) between tub[0]..tub[1]; doors are separate panels
    convertible: {
      body: [[-2.22, .42, .80, .92], [-2.05, .32, .88, .98], [-1.12, .30, .88, 1], [-1.06, .30, .56, 1], [0.86, .30, .56, 1], [0.92, .30, .86, 1], [1.6, .30, .78, .99], [2.22, .38, .58, .92]],
      cab: [[-1.35, .84, .88, .9, .88], [-1.05, .84, .88, .9, .88], [0.3, .84, 1.26, .9, .86], [0.92, .84, .86, .9, .86]],
      hood: [0.92, 2.22], by: .40, bhh: .18, hy: .58, ty: .66, open: true, tubY: .56, tub: [-1.08, 0.9], noB: true, noC: true, spokes: 6,
      intCol: [0.86, 0.79, 0.66]
    }
  };
  PROF.sports.intCol = [0.32, 0.05, 0.05];

  // ---------- shared textures / materials ----------
  const PLATE_CELLS = 15;
  function gradient(g, coords, stops) {
    const grad = coords.length === 4 ? g.createLinearGradient(...coords) : g.createRadialGradient(...coords);
    for (const [offset, color] of stops) grad.addColorStop(offset, color);
    return grad;
  }
  // 4 x 4 clipped cells, with white reserved for lamp UVs.
  function plateAtlas() {
    const target = makeCanvas(1024, 512);
    if (!target) return null;
    const { canvas, ctx: g } = target, L = 'ABCDEFGHJKLMNPRSTUVWXYZ', D = '0123456789';
    const border = [[4, 8, '#1c1f24'], [10, 2, 'rgba(255,255,255,0.7)'], [14, 1, 'rgba(40,46,54,0.35)']];
    g.fillStyle = '#fff';
    g.fillRect(0, 0, 1024, 512);
    for (let n = 0; n < PLATE_CELLS; n++) {
      const ox = n % 4 * 256, oy = (n / 4 | 0) * 128;
      const text = pick(L) + pick(L) + pick(L) + ' ' + pick(D) + pick(D) + pick(D);
      g.save();
      g.beginPath();
      g.rect(ox, oy, 256, 128);
      g.clip();
      g.fillStyle = gradient(g, [0, oy, 0, oy + 128], n % 5 === 3
        ? [[0, '#f5d65c'], [.55, '#e8c441'], [1, '#c6a12c']]
        : [[0, '#fbfcfb'], [.55, '#eef0ef'], [1, '#d4d9d7']]);
      g.fillRect(ox, oy, 256, 128);
      for (const [pad, width, color] of border) {
        g.strokeStyle = color;
        g.lineWidth = width;
        g.strokeRect(ox + pad, oy + pad, 256 - pad * 2, 128 - pad * 2);
      }
      g.fillStyle = gradient(g, [0, oy + 14, 0, oy + 44], [[0, '#ff7aa8'], [1, '#c03266']]);
      g.fillRect(ox + 14, oy + 14, 228, 30);
      Object.assign(g, { fillStyle: '#fff', font: 'bold 21px Arial', textAlign: 'center', textBaseline: 'middle' });
      g.fillText('SOLARA', ox + 128, oy + 30, 212);
      for (const y of [oy + 17, oy + 111]) for (const x of [ox + 17, ox + 239]) {
        disc(g, '#3a3f47', x, y, 4.5);
        disc(g, 'rgba(210,220,230,0.55)', x - 1.2, y - 1.2, 1.4);
      }
      g.fillStyle = '#15171a';
      g.font = 'bold 64px "Courier New",Consolas,monospace';
      g.fillText(text, ox + 128, oy + 86, 220);
      g.restore();
    }
    g.fillStyle = '#ffffff';
    g.fillRect(768, 384, 256, 128);
    return Object.assign(new THREE.CanvasTexture(canvas), { anisotropy: 4, encoding: THREE.sRGBEncoding });
  }
  function disc(g, fill, x, y, r) {
    g.fillStyle = fill;
    g.beginPath();
    g.arc(x, y, r, 0, PI * 2);
    g.fill();
  }
  // Keep the full skyline while the HDR environment is loading or unavailable.
  function envTexture() {
    if (Game.scene?.environment || !THREE.CubeTexture) return null;
    const faces = [];
    for (let face = 0; face < 6; face++) {
      const target = makeCanvas(256, 256);
      if (!target) return null;
      drawReflection(target.ctx, face);
      faces.push(target.canvas);
    }
    return Object.assign(new THREE.CubeTexture(faces), { encoding: THREE.sRGBEncoding, needsUpdate: true });
  }
  function drawReflection(g, f) {
    const S = 256;
    let i;
    if (f === 2) {
      // top face: zenith sky gradient + soft layered cloud puffs
      g.fillStyle = gradient(g, [S / 2, S / 2, 6, S / 2, S / 2, S * 0.72], [
        [0, '#eef9ff'], [0.35, '#a6d5ff'], [0.72, '#4f93e0'],
        [1, '#2457a8']
      ]); g.fillRect(0, 0, S, S);
      for (i = 0; i < 28; i++) {
        var px = Math.random() * S, py = Math.random() * S, pr = 16 + Math.random() * 48;
        g.fillStyle = gradient(g, [px, py, 0, px, py, pr], [
          [0, 'rgba(255,255,255,' + (0.10 + Math.random() * 0.16).toFixed(2) + ')'], [0.55, 'rgba(255,255,255,0.05)'], [1, 'rgba(255,255,255,0)']
        ]); g.beginPath(); g.arc(px, py, pr, 0, Math.PI * 2); g.fill();
      }
    } else if (f === 3) {
      // bottom face: dark speckled asphalt aggregate
      g.fillStyle = '#232427'; g.fillRect(0, 0, S, S);
      g.fillStyle = gradient(g, [S / 2, S / 2, 8, S / 2, S / 2, S * 0.75], [[0, 'rgba(78,80,86,0.45)'], [1, 'rgba(14,15,18,0.15)']]); g.fillRect(0, 0, S, S);
      for (i = 0; i < 1500; i++) {
        var ax = Math.random() * S, ay = Math.random() * S, asz = 1 + Math.random() * 2.2;
        var lum = 42 + ((Math.random() * 78) | 0);
        g.fillStyle = 'rgba(' + lum + ',' + (lum + 2) + ',' + (lum + 6) + ',' + (0.16 + Math.random() * 0.34).toFixed(2) + ')';
        g.fillRect(ax, ay, asz, asz);
      }
    } else {
      // side faces: golden-hour sky -> sunset horizon -> ocean/asphalt bounce
      g.fillStyle = gradient(g, [0, 0, 0, S], [
        [0, '#26467e'], [0.24, '#5b86c6'], [0.40, '#c7b0c4'],
        [0.49, '#ffb978'], [0.55, '#ffdba0'], [0.60, '#f08f68'],
        [0.66, '#5a4f6c'], [0.76, '#242838'], [1, '#12151f']
      ]); g.fillRect(0, 0, S, S);
      var sunX = S * (0.24 + Math.random() * 0.52), sunY = S * 0.515;
      g.fillStyle = gradient(g, [sunX, sunY, 2, sunX, sunY, 92], [
        [0, 'rgba(255,248,214,0.95)'], [0.25, 'rgba(255,204,128,0.55)'], [1, 'rgba(255,150,80,0)']
      ]); g.fillRect(0, 0, S, S * 0.68);
      // soft distant clouds
      for (i = 0; i < 18; i++) {
        var cxx = Math.random() * S, cyy = S * (0.12 + Math.random() * 0.30), cw = 28 + Math.random() * 62, ch = 5 + Math.random() * 10;
        g.fillStyle = gradient(g, [cxx, cyy, 1, cxx, cyy, cw * 0.55], [
          [0, 'rgba(255,238,225,' + (0.16 + Math.random() * 0.22).toFixed(2) + ')'], [1, 'rgba(255,238,225,0)']
        ]); g.beginPath(); g.ellipse(cxx, cyy, cw, ch, 0, 0, Math.PI * 2); g.fill();
      }
      // horizon haze band
      g.fillStyle = gradient(g, [0, S * 0.48, 0, S * 0.64], [
        [0, 'rgba(255,214,160,0)'], [0.45, 'rgba(255,214,160,0.34)'], [1, 'rgba(255,180,130,0)']
      ]); g.fillRect(0, S * 0.48, S, S * 0.16);
      // distant skyline layer
      g.fillStyle = 'rgba(74,82,112,0.55)';
      for (i = 0; i < 26; i++) { var fbw = 6 + Math.random() * 14, fbh = 10 + Math.random() * 36; g.fillRect(i * 10 + Math.random() * 5, S * 0.605 - fbh, fbw, fbh + 4); }
      // crisp foreground skyline + lit window dots
      var blds = [], bx = 0, horizon = S * 0.61;
      while (bx < S) {
        var bw = 12 + Math.random() * 26, bh = 18 + Math.random() * 64, top = horizon - bh;
        g.fillStyle = 'rgba(21,25,41,0.95)'; g.fillRect(bx, top, bw, bh + 6);
        g.fillStyle = 'rgba(54,60,86,0.55)'; g.fillRect(bx, top, bw, 2);
        blds.push([bx, top, bw, bh]);
        bx += bw + Math.random() * 4;
      }
      for (i = 0; i < blds.length; i++) {
        var bd = blds[i];
        for (var wy = bd[1] + 6; wy < horizon - 5; wy += 8) {
          for (var wx = bd[0] + 3; wx < bd[0] + bd[2] - 3; wx += 7) {
            if (Math.random() > 0.36) continue;
            var neon = Math.random() < 0.24;
            g.fillStyle = neon ? 'rgba(110,238,255,' + (0.34 + Math.random() * 0.46).toFixed(2) + ')'
              : 'rgba(255,214,138,' + (0.34 + Math.random() * 0.52).toFixed(2) + ')';
            g.fillRect(wx, wy, 2, 3);
          }
        }
      }
      // palm silhouettes
      function palm(px2, py2, sc) {
        g.strokeStyle = 'rgba(12,16,24,0.95)'; g.lineCap = 'round';
        g.lineWidth = 3 * sc; g.beginPath(); g.moveTo(px2, py2);
        g.quadraticCurveTo(px2 + 4 * sc, py2 - 24 * sc, px2 + 2 * sc, py2 - 46 * sc); g.stroke();
        var tx = px2 + 2 * sc, ty = py2 - 46 * sc;
        g.lineWidth = 2.2 * sc;
        for (var a = -2.7; a <= 0.5; a += 0.72) {
          g.beginPath(); g.moveTo(tx, ty);
          g.quadraticCurveTo(tx + Math.cos(a) * 18 * sc, ty + Math.sin(a) * 12 * sc - 5 * sc,
            tx + Math.cos(a) * 34 * sc, ty + Math.sin(a) * 18 * sc + 9 * sc);
          g.stroke();
        }
      }
      var pCount = 2 + ((Math.random() * 2) | 0);
      for (i = 0; i < pCount; i++) palm(S * (0.08 + Math.random() * 0.84), horizon + 4 + Math.random() * 8, 0.9 + Math.random() * 0.35);
      // ocean/asphalt lower bounce reflection
      g.fillStyle = gradient(g, [0, horizon + 4, 0, S], [
        [0, 'rgba(255,196,140,0.20)'], [0.18, 'rgba(84,92,124,0.28)'], [0.5, 'rgba(34,38,54,0.55)'],
        [1, 'rgba(14,16,24,0.92)']
      ]); g.fillRect(0, horizon + 4, S, S - horizon - 4);
      g.fillStyle = gradient(g, [0, horizon + 5, 0, S * 0.92], [[0, 'rgba(255,214,158,0.32)'], [1, 'rgba(255,214,158,0)']]); g.fillRect(sunX - 18, horizon + 5, 36, S * 0.92 - horizon - 5);
    }
  }
  function shadowTexture() {
    const target = makeCanvas(128, 128);
    if (!target) return null;
    const { canvas, ctx: g } = target;
    g.clearRect(0, 0, 128, 128);
    g.fillStyle = gradient(g, [64, 64, 8, 64, 64, 62], [
      [0, 'rgba(0,0,0,0.92)'], [0.45, 'rgba(0,0,0,0.72)'], [0.75, 'rgba(0,0,0,0.28)'],
      [1, 'rgba(0,0,0,0)']
    ]);
    g.fillRect(0, 0, 128, 128);
    var layers = [[18, 14, 92, 100, 26, 0.14], [24, 20, 80, 88, 22, 0.18], [30, 26, 68, 76, 18, 0.22]];
    for (var i = 0; i < layers.length; i++) {
      var l = layers[i], x = l[0], y = l[1], w = l[2], h = l[3], r = l[4];
      g.fillStyle = 'rgba(0,0,0,' + l[5] + ')';
      g.beginPath();
      g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
      g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r);
      g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y);
      g.closePath(); g.fill();
    }
    return new THREE.CanvasTexture(canvas);
  }

  var M = {};
  function currentEnvMap() { return (Game.scene && Game.scene.environment) ? null : M.env; }
  function initMaterials() {
    if (M.trim) return;
    M.env = envTexture();
    var em = currentEnvMap();
    M.trim = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, metalness: 0.62, roughness: 0.30, envMap: em, envMapIntensity: 1.18 });
    M.glass = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.08, metalness: 0.12, transparent: true, opacity: 0.52, envMap: em, envMapIntensity: 1.35 });
    M.atlas = plateAtlas();
    M.lamp = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, map: M.atlas });
    M.rider = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true });
    M.glowTex = makeRadialTex(64, [
      [0, 'rgba(255,255,255,1)'], [.25, 'rgba(255,255,255,0.55)'], [1, 'rgba(255,255,255,0)']
    ]);
    M.cone = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, transparent: true, opacity: 0.32, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    M.shadowTex = shadowTexture();
    M.shadow = new THREE.MeshBasicMaterial({ color: 0x000000, map: M.shadowTex, transparent: true, opacity: 0.38, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  }

  // ---------- geometry building helpers ----------
  function mat4(x, y, z, rx, ry, rz) {
    var m = new THREE.Matrix4();
    if (rx || ry || rz) m.makeRotationFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0));
    m.setPosition(x || 0, y || 0, z || 0);
    return m;
  }
  const up = new THREE.Vector3(0, 1, 0);
  const sides = [-1, 1];
  function box(w, h, d, x, y, z, segments = [], pitch = 0, roll = 0) {
    return { g: new THREE.BoxGeometry(w, h, d, ...segments), m: mat4(x, y, z, pitch, 0, roll) };
  }
  function beam(x, y, z, x1, y1, z1, width) {
    const len = Math.sqrt((x1 - x) ** 2 + (y1 - y) ** 2 + (z1 - z) ** 2) || .01;
    const m = new THREE.Matrix4().lookAt(new THREE.Vector3(x1, y1, z1), new THREE.Vector3(x, y, z), up);
    return { g: new THREE.BoxGeometry(width, width, len), m: m.setPosition((x + x1) / 2, (y + y1) / 2, (z + z1) / 2) };
  }
  function oval(rx, ry, rz, x, y, z) {
    return { g: new THREE.SphereGeometry(1, 14, 10).scale(rx, ry, rz), m: mat4(x, y, z) };
  }
  function limb(x, y, z, x1, y1, z1, r0, r1) {
    const axis = new THREE.Vector3(x1 - x, y1 - y, z1 - z);
    const g = new THREE.CylinderGeometry(r1, r0, axis.length(), 10);
    const q = new THREE.Quaternion().setFromUnitVectors(up, axis.normalize());
    const m = new THREE.Matrix4().makeRotationFromQuaternion(q);
    return { g, m: m.setPosition((x + x1) / 2, (y + y1) / 2, (z + z1) / 2) };
  }
  // Rows start with a tone, RGB color or lamp name, then box dimensions and position
  // or a shape factory and its arguments. Preserve order for draw ranges and dents.
  function addParts(target, ...rows) {
    for (const row of rows) {
      if (!row) continue;
      const [finish, shape, ...args] = row;
      const part = typeof shape === 'function' ? shape(...args) : box(shape, ...args);
      if (typeof finish === 'number') part.tone = finish;
      else if (typeof finish === 'string') part.name = finish;
      else part.col = finish;
      target.push(part);
    }
  }
  // Merge in draw order so the static LOD can select a prefix without a second mesh.
  function mergeParts(parts, smooth) {
    const count = parts.reduce((n, { g }) => n + (g.index || g.attributes.position).count, 0);
    const pos = new Float32Array(count * 3), uv = new Float32Array(count * 2), tone = new Float32Array(count);
    const col = parts.some(p => p.col) ? new Float32Array(count * 3) : null;
    const ranges = {}, geo = new THREE.BufferGeometry();
    let offset = 0;
    for (const p of parts) {
      const g = p.g.index ? p.g.toNonIndexed() : p.g.clone();
      if (p.m) g.applyMatrix4(p.m);
      const attrs = g.attributes, n = attrs.position.count, a = attrs.position.array;
      pos.set(a, offset * 3);
      if (attrs.uv) uv.set(attrs.uv.array, offset * 2);
      if (p.name) ranges[p.name] = [offset, n];
      const paint = typeof p.tone === 'function', tint = typeof p.col === 'function';
      if (!paint) tone.fill(p.tone || 0, offset, offset + n);
      if (col || paint) {
        let rgb = col && !tint ? p.col.map(s2l) : null;
        for (let j = 0; j < a.length; j += 9) {
          const start = offset + j / 3;
          if (paint || tint) {
            const x = (a[j] + a[j + 3] + a[j + 6]) / 3;
            const y = (a[j + 1] + a[j + 4] + a[j + 7]) / 3;
            const z = (a[j + 2] + a[j + 5] + a[j + 8]) / 3;
            if (paint) tone.fill(p.tone(x, y, z), start, start + 3);
            if (tint) rgb = p.col(x, y, z).map(s2l);
          }
          if (col) for (let i = 0; i < 3; i++) col.set(rgb, (start + i) * 3);
        }
      }
      offset += n;
      g.dispose();
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    if (col) geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const sg = smooth ? weldInfo(pos) : null;
    if (sg) smoothNormals(geo, sg);
    else geo.computeVertexNormals();
    return { geo, tone, ranges, sg };
  }

  // Weld coincident vertices once. Reuse the template's normal buffers when denting a car.
  function weldInfo(pa) {
    const groups = new Map(), faces = [];
    for (let i = 0; i < pa.length; i += 3) {
      let key = 0;
      for (let j = i; j < i + 3; j++) key = key * 8001 + Math.round(pa[j] * 400) + 4000;
      if (!groups.has(key)) groups.set(key, []);
      const group = groups.get(key);
      group.push((i / 9 | 0) * 3);
      faces.push(group);
    }
    return { faces, normal: new Float32Array(faces.length), unit: new Float32Array(faces.length) };
  }
  function smoothNormals(geo, { faces, normal, unit }) {
    const a = geo.attributes.position.array;
    for (let i = 0; i < a.length; i += 9) {
      const ux = a[i + 3] - a[i], uy = a[i + 4] - a[i + 1], uz = a[i + 5] - a[i + 2];
      const vx = a[i + 6] - a[i], vy = a[i + 7] - a[i + 1], vz = a[i + 8] - a[i + 2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      const length = sqrt(x * x + y * y + z * z);
      put3(normal, i / 3, x, y, z);
      if (length > 1e-12) put3(unit, i / 3, x / length, y / length, z / length);
      else put3(unit, i / 3, 0, 0, 0);
    }
    if (!geo.attributes.normal) geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(a.length), 3));
    const attr = geo.attributes.normal;
    for (let i = 0; i < faces.length; i++) {
      const f = (i / 3 | 0) * 3, ax = unit[f], ay = unit[f + 1], az = unit[f + 2];
      let x = 0, y = 0, z = 0;
      if (abs(ax) <= .999) {
        const adjacent = faces[i];
        for (let k = 0; k < adjacent.length; k++) {
          const j = adjacent[k];
          if (abs(unit[j]) > .999 || unit[j] * ax + unit[j + 1] * ay + unit[j + 2] * az < .8) continue;
          x += normal[j];
          y += normal[j + 1];
          z += normal[j + 2];
        }
      }
      const length = sqrt(x * x + y * y + z * z);
      if (length < 1e-12) {
        const len = sqrt(ax * ax + ay * ay + az * az) || 1;
        put3(attr.array, i * 3, ax / len, ay / len, az / len);
      } else put3(attr.array, i * 3, x / length, y / length, z / length);
    }
    attr.needsUpdate = true;
  }

  function profileY(points, z, index = 1) {
    if (z <= points[0][0]) return points[0][index];
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      if (z <= b[0]) return lerp(a[index], b[index], (z - a[0]) / (b[0] - a[0]));
    }
    return points[points.length - 1][index];
  }
  function chaikin(points, iterations) {
    for (let n = 0; n < iterations; n++) {
      const next = [points[0]];
      for (let i = 1; i < points.length; i++) {
        const [x, y] = points[i - 1], [u, v] = points[i];
        next.push([x * .75 + u * .25, y * .75 + v * .25], [x * .25 + u * .75, y * .25 + v * .75]);
      }
      next.push(points[points.length - 1]);
      points = next;
    }
    return points;
  }
  function extrudeSide(pts, width, bev, steps = 1) {
    const sh = new THREE.Shape(), depth = max(.02, width - 2 * bev);
    let last = pts[0];
    sh.moveTo(...last);
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i];
      if (abs(p[0] - last[0]) <= 1e-4 && abs(p[1] - last[1]) <= 1e-4) continue;
      if (i === pts.length - 1 && abs(p[0] - pts[0][0]) < 1e-4 && abs(p[1] - pts[0][1]) < 1e-4) break;
      sh.lineTo(...p);
      last = p;
    }
    sh.closePath();
    const g = new THREE.ExtrudeBufferGeometry(sh, {
      depth, steps, bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelOffset: -bev,
      bevelSegments: 3, curveSegments: 1
    });
    return g.translate(0, 0, -depth / 2).rotateY(-PI / 2);
  }

  // ---------- per-type templates (built once) ----------
  var TPL = {}, wheelGeoCache = {};
  var DARK = [0.06, 0.06, 0.07], GREY = [0.2, 0.21, 0.23], CHROME = [0.85, 0.87, 0.9], INT = [0.13, 0.12, 0.12], ALLOY = [0.6, 0.62, 0.66], CREAM = [0.9, 0.86, 0.76];
  function isLow() { return !!(Game.settings && Game.settings.quality === 'low'); }

  function latheOut(prof, segs) { // lathe around Y with faces pointing away from the axis
    var pts = prof.map(function (p) { return new THREE.Vector2(p[0], p[1]); });
    var g = new THREE.LatheGeometry(pts, segs);
    g.computeVertexNormals();
    var pa = g.attributes.position.array, na = g.attributes.normal.array, best = -1, bi = 0, i;
    for (i = 0; i < pa.length; i += 3) { var r = pa[i] * pa[i] + pa[i + 2] * pa[i + 2]; if (r > best) { best = r; bi = i; } }
    if (na[bi] * pa[bi] + na[bi + 2] * pa[bi + 2] < 0) { g.dispose(); g = new THREE.LatheGeometry(pts.slice().reverse(), segs); }
    return g;
  }
  // tyre with rounded sidewalls (lathe) + alloy rim lip, spokes over a dark brake disc, chrome hub. Axis = X.
  function wheelGeo(wr, spokes, tw) {
    tw = tw || 0.3;
    var k = wr.toFixed(2) + ':' + spokes + ':' + tw.toFixed(2);
    if (wheelGeoCache[k]) return wheelGeoCache[k];
    var parts = [], i, s, h = tw / 2, ri = wr * 0.64, seg = isLow() ? 12 : 20;
    var tire = latheOut([[ri, -h * 0.92], [wr * 0.86, -h], [wr * 0.97, -h * 0.82], [wr, -h * 0.4], [wr, h * 0.4], [wr * 0.97, h * 0.82], [wr * 0.86, h], [ri, h * 0.92]], seg);
    tire.rotateZ(PI / 2);
    parts.push({ g: tire, col: [0.045, 0.045, 0.05] });
    for (s = -1; s <= 1; s += 2) {
      var lip = new THREE.RingGeometry(ri * 0.8, ri * 1.0, seg); lip.rotateY(s * PI / 2);
      parts.push({ g: lip, m: mat4(s * h * 0.74, 0, 0), col: CHROME });
      var disc = new THREE.CylinderGeometry(ri * 0.8, ri * 0.8, 0.03, seg); disc.rotateZ(PI / 2);
      parts.push({ g: disc, m: mat4(s * h * 0.3, 0, 0), col: [0.13, 0.13, 0.14] });
      for (i = 0; i < spokes; i++) {
        var a = i / spokes * PI * 2;
        parts.push({ g: new THREE.BoxGeometry(0.035, ri * 0.74, ri * 0.16), m: mat4(s * h * 0.7, cos(a) * ri * 0.5, sin(a) * ri * 0.5, a, 0, 0), col: ALLOY });
      }
      var hub = new THREE.CylinderGeometry(ri * 0.2, ri * 0.26, 0.05, 10); hub.rotateZ(-s * PI / 2);
      parts.push({ g: hub, m: mat4(s * h * 0.74, 0, 0), col: CHROME });
    }
    return (wheelGeoCache[k] = mergeParts(parts, true).geo);
  }
  // cheap static wheels baked into the trim mesh for far LOD
  function farWheelParts(slots, wr, tw, out) {
    for (var i = 0; i < slots.length; i++) {
      var sl = slots[i], xs = sl.dual ? [sl.x, sl.x - (sl.x > 0 ? 1 : -1) * 0.34] : [sl.x];
      for (var k = 0; k < xs.length; k++) {
        var t = new THREE.CylinderGeometry(wr, wr, tw, 10); t.rotateZ(PI / 2);
        out.push({ g: t, m: mat4(xs[k], sl.y, sl.z), col: [0.05, 0.05, 0.055], name: (i === 0 && k === 0) ? 'farW0' : undefined });
        var d = new THREE.CylinderGeometry(wr * 0.62, wr * 0.62, tw + 0.012, 8); d.rotateZ(PI / 2);
        out.push({ g: d, m: mat4(xs[k], sl.y, sl.z), col: ALLOY });
      }
    }
  }
  function coneGeo(srcs) {
    var cp = [], cc = [], seg = 10, len = 15, rad = 3.2, i, k;
    for (k = 0; k < srcs.length; k++) {
      var ax = srcs[k][0], ay = srcs[k][1], az = srcs[k][2];
      for (i = 0; i < seg; i++) {
        var a0 = i / seg * PI * 2, a1 = (i + 1) / seg * PI * 2;
        cp.push(ax, ay, az, ax + cos(a0) * rad, ay - 0.9 + sin(a0) * rad * 0.55, az + len, ax + cos(a1) * rad, ay - 0.9 + sin(a1) * rad * 0.55, az + len);
        cc.push(0.6, 0.55, 0.38, 0, 0, 0, 0, 0, 0);
      }
    }
    var cg = new THREE.BufferGeometry();
    cg.setAttribute('position', new THREE.Float32BufferAttribute(cp, 3));
    cg.setAttribute('color', new THREE.Float32BufferAttribute(cc, 3));
    return cg;
  }
  // lamps + licence plates share one mesh (plate atlas; lamps sample its white cell)
  function finishLamps(T, lamps, plates) {
    plates.forEach((p, i) => { p.name = 'plate' + i; });
    const lm = T.lamps = mergeParts(lamps.concat(plates));
    const { geo } = lm, uv = geo.attributes.uv.array, n = geo.attributes.position.count;
    T.plates = plates.map(({ name }) => {
      const r = lm.ranges[name];
      return { r, uv: uv.slice(r[0] * 2, (r[0] + r[1]) * 2) };
    });
    for (let i = 0; i < uv.length; i++) uv[i] = i % 2 ? .125 : .875;
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(.2), 3));
    for (const plate of T.plates) setLamp(geo, plate.r, [.95, .95, .95]);
  }

  // A strip follows the same profile on its upper and lower faces.
  const band = (pts, top, bottom) => [
    ...pts.map(([z, y]) => [z, y + top]),
    ...pts.slice().reverse().map(([z, y]) => [z, y - bottom])
  ];
  function template(type) {
    if (TPL[type]) return TPL[type];
    const s = SPECS[type];
    if (s.bike) return TPL[type] = templateBike(type);
    if (s.boat) return TPL[type] = templateBoat(type);
    const { L, W, clear: c } = s, hw = W / 2, P = PROF[type];
    const { cab, stripes, open, body: bRows, tubY } = P;
    const [r0, r1] = cab, f0 = cab[cab.length - 1], f1 = cab[cab.length - 2];
    const belt = r1[1], roofY = r1[2], cabZc = (r1[0] + f1[0]) / 2;
    const isPolice = type === 'police', intC = P.intCol || INT, cabW = W * (P.cabF || .82), px = cabW / 2 - .01;
    const zF0 = r0[0], zF1 = f0[0], zG0 = P.glassMinZ ?? zF0, sill = P.sill || 0;
    const last = bRows[bRows.length - 1], z0 = P.hood[0], zE = min(P.hood[1], last[0]);
    const top = chaikin(bRows.map(([z, , y]) => [z, y]), 2);
    const y0 = profileY(top, z0), yE = profileY(top, zE);
    const hoodLine = [[z0, y0], ...top.filter(([z]) => z > z0 + .001 && z < zE - .001), [zE, yE]];
    const outline = [
      bRows[0].slice(0, 2), ...top.filter(([z]) => z < z0 - .001), [z0, y0],
      ...hoodLine.map(([z, y]) => [z, y - .05]), [zE, last[1]],
      ...bRows.slice(0, -1).reverse().map(r => r.slice(0, 2))
    ];
    function paint(x, y, z) {
      if (open && abs(x) < hw * .9 && z > P.tub[0] - .08 && z < P.tub[1] + .06 &&
          y > tubY - .06 && y < tubY + .28) return 7;
      return stripes && y > P.stripeY && abs(x) < .2 * hw ? 1 : 0;
    }
    function cabTop(a, b, base, n) {
      const line = [[a, profileY(cab, a, 2)],
        ...cab.filter(([z]) => z > a + .001 && z < b - .001).map(([z, , y]) => [z, y]),
        [b, profileY(cab, b, 2)]];
      return [[a, base], ...chaikin(line, n), [b, base]];
    }
    const bodyP = [{ g: extrudeSide(outline, W, .085, stripes ? 10 : 1), tone: paint }];
    const trimP = [], glassP = [], lampP = [];
    addParts(bodyP,
      ...sides.map(sg => isPolice && [1, .03, .44, 2.8, sg * (hw + .004), .64, -.1]),
      ...sides.map(sg => P.cladding && [4, .04, .26, L * .78, sg * (hw + .004), c + .13, 0])
    );
    if (!open) {
      const gp = cabTop(zG0, zF1, belt + sill, 2);
      const tint = (x, y) => {
        const t = clamp((y - belt) / (roofY - belt + .01), 0, 1);
        return [.1 + .1 * t, .13 + .12 * t, .17 + .17 * t];
      };
      glassP.push({ g: extrudeSide(gp, cabW, .035), col: tint });
      const roof = gp.slice(1, -1).filter(p => p[1] >= roofY - .07);
      if (roof.length > 1) bodyP.push({
        g: extrudeSide(band(roof, .02, .05), cabW + .05, .025, stripes ? 8 : 1),
        tone: x => stripes && abs(x) < .23 * hw ? 1 : 0
      });
      if (P.glassMinZ !== undefined) bodyP.push({ g: extrudeSide(cabTop(zF0, zG0, belt - .1, 1), cabW, .04) });
      if (sill) bodyP.push({
        g: extrudeSide([[zF0, belt - .1], [zF1, belt - .1], [zF1, belt + sill], [zF0, belt + sill]], cabW, .04)
      });
    } else {
      const [wz1, , wy1] = f1, tubL = P.tub[1] - P.tub[0], tubM = (P.tub[1] + P.tub[0]) / 2;
      const screen = [[zF1, belt], [zF1 + .08, belt + .02], [wz1 + .08, wy1 + .01], [wz1, wy1]];
      glassP.push({ g: extrudeSide(screen, cabW, .01), col: [.12, .16, .2] });
      addParts(trimP, [CHROME, beam, px + .02, wy1 + .015, wz1 + .04, -px - .02, wy1 + .015, wz1 + .04, .04]);
      for (const sg of sides) {
        addParts(bodyP, [0, .08, .34, tubL, sg * (hw - .045), P.tubY + .15, tubM]);
        addParts(trimP,
          [intC, .02, .24, tubL - .12, sg * (hw - .095), P.tubY + .14, tubM],
          [CHROME, .09, .02, tubL, sg * (hw - .045), P.tubY + .33, tubM]
        );
      }
      addParts(trimP, [[.86, .84, .8], cabW * .9, .13, .42, 0, P.tubY + .38, P.tub[0] - .28]);
    }
    const zB = cabZc - .1;
    for (const sg of sides) addParts(bodyP,
      [0, beam, sg * px, f1[2], f1[0], sg * px, f0[1], f0[0], open ? .05 : .075],
      !P.noC && [0, beam, sg * px, r1[2], r1[0], sg * px, r0[1], r0[0], .075],
      !P.noB && [0, beam, sg * px, belt, zB, sg * px, roofY, zB, .07]
    );
    const racing = stripes && type === 'muscle';
    const hg = extrudeSide(band(hoodLine, 0, .09), W * .9, .028, racing ? 8 : 1);
    const hoodP = [{ g: hg.translate(0, -y0, -z0), tone: x => racing && abs(x) < .22 * hw ? 1 : 0 }];
    if (P.scoop) addParts(hoodP, [1, .55, .1, .8, 0, .1, 1.0]);
    const hoodPivot = [0, y0, z0];
    if (P.wing) addParts(bodyP,
      [1, W * .9, .05, .36, 0, roofY - .62, -L / 2 + .2],
      [1, .06, .3, .12, hw * .55, roofY - .78, -L / 2 + .25],
      [1, .06, .3, .12, -hw * .55, roofY - .78, -L / 2 + .25]
    );
    if (P.cargo) addParts(bodyP, [3, W * .96, 1.75, 3.7, 0, 1.2 + .9, -1.2, [3, 3, 6]]);
    // Bumpers, grille, mirrors, exhaust, chrome and underbody.
    const bz = L / 2 - .06, gy = P.hy, gz = L / 2 + .012;
    addParts(trimP,
      P.cargo && [DARK, W * .98, .08, 3.74, 0, 1.2 + .03, -1.2],
      [GREY, W + .06, P.bhh, .24, 0, P.by, bz, [4, 1, 1]],
      [GREY, W + .06, P.bhh, .24, 0, P.by, -bz, [4, 1, 1]],
      [CHROME, W * .8, .035, .03, 0, P.by + P.bhh * .15, bz + .125],
      [CHROME, W * .8, .035, .03, 0, P.by + P.bhh * .15, -bz - .125],
      [DARK, W * .4, .15, .03, 0, gy, gz],
      ...[-1, 0, 1].map(i => [CHROME, W * .38, .012, .035, 0, gy + i * .045, gz + .005]),
      [CHROME, W * .42, .02, .04, 0, gy + .085, gz + .004],
      [DARK, W * .9, .04, L * .96, 0, c + .06, 0]
    );
    var seatZ = f1[0] - (type === 'truck' ? 0.55 : 0.6), chh = open ? 0.5 : max(0.3, roofY - belt), sx = hw * 0.42;
    var seamF = min(f0[0] - 0.15, L * 0.31 - s.wr - 0.15), fourDoor = type === 'sedan' || type === 'police' || type === 'suv';
    const seamH = belt - c - .17, seamY = (belt + c + .13) / 2;
    const zR = max(seatZ - 1.3, -L * .31 + s.wr + .12);
    const bTop = belt + chh * .8 - .16, bH = bTop - (belt - .35);
    const radius = type === 'muscle' ? .07 : .05;
    for (const sg of sides) {
      addParts(trimP,
        [GREY, .06, .1, L * .4, sg * (hw * .995), c + .12, 0],
        [DARK, .14, .1, .18, sg * (cabW / 2 + .1), belt + .1, f0[0] - .35],
        [CHROME, .02, .085, .16, sg * (cabW / 2 + .17), belt + .1, f0[0] - .35],
        [DARK, .03, .03, .08, sg * (cabW / 2 + .03), belt + .04, f0[0] - .3]
      );
      const ex = new THREE.CylinderGeometry(radius, radius, .3, 8).rotateX(PI / 2);
      trimP.push({ g: ex, m: mat4(sg * hw * (type === 'sports' ? 0.3 : 0.62), c + 0.14, -L / 2 - 0.08), col: CHROME });
      addParts(trimP,
        !open && [CHROME, .025, .022, zF1 - zG0 - .15, sg * (cabW / 2 + .012), belt + .012, (zF1 + zG0) / 2],
        [CHROME, .025, .035, .16, sg * (hw + .012), belt - .16, seatZ + .25],
        type !== 'truck' && [DARK, .012, seamH, .018, sg * (hw + .004), seamY, seamF],
        type !== 'truck' && [DARK, .012, seamH, .018, sg * (hw + .004), seamY, seatZ - .4],
        fourDoor && [DARK, .012, seamH, .018, sg * (hw + .004), seamY, zR],
        fourDoor && [CHROME, .025, .035, .16, sg * (hw + .012), belt - .16, seatZ - .62],
        [intC, .46, bH, .12, sg * sx, bTop - bH / 2, seatZ - .22, [], -.17],
        [intC, .26, .15, .1, sg * sx, belt + chh * .8 - .075, seatZ - .27],
        [intC, .46, .12, .5, sg * sx, (open ? P.tubY + .08 : belt - .2), seatZ + .05]
      );
    }
    // dashboard, steering wheel (driver sits on +x = left), centre console, rear bench
    var dashY = open ? belt + 0.0 : belt + 0.06, dashZ = open ? P.tub[1] - 0.14 : seatZ + 0.95;
    addParts(trimP, [INT, cabW * .92, .16, .32, 0, dashY, dashZ]);
    var sw = new THREE.TorusGeometry(0.17, 0.022, 5, 14);
    trimP.push({ g: sw, m: mat4(sx, belt + 0.14, seatZ + 0.5, -0.5, 0, 0), col: DARK });
    const bench = !open && type !== 'sports' && type !== 'truck' && r1[0] < seatZ - .9;
    const rTop = belt + chh * .62, rH = rTop - (belt - .35);
    addParts(trimP,
      [DARK, beam, sx, belt + .14, seatZ + .5, sx, dashY - .02, dashZ - .1, .05],
      [DARK, .2, .18, .7, 0, (open ? P.tubY + .08 : belt - .05), seatZ + .25],
      bench && [intC, cabW * .8, rH, .12, 0, rTop - rH / 2, seatZ - 1.08, [], -.2],
      ...sides.map(sg => bench && [intC, .24, .13, .09, sg * sx, rTop + .06, seatZ - 1.12]),
      ...sides.map(sg => P.rails && [DARK, .05, .06, cab[2][0] - cab[1][0] - .2, sg * hw * .62, roofY + .05, (cab[1][0] + cab[2][0]) / 2]),
      P.vent && [GREY, .7, .1, .5, 0, roofY + .05, -1.0],
      ...sides.map(sg => P.stacks && [CHROME, .1, 1.5, .1, sg * (hw + .02), 1.9, .82]),
      isPolice && [DARK, 1.2, .07, .4, 0, roofY + .04, cabZc],
      isPolice && [DARK, W * .6, .3, .08, 0, .62, L / 2 + .16]
    );
    // Static wheels and bonnet must follow the regular geometry for the far LOD.
    const truck = type === 'truck', wz = L * (truck ? .3 : .31);
    const slots = sides.flatMap(sg => [true, false].map(front => ({
      x: sg * (hw - .13), y: s.wr, z: front ? wz : -wz, front, dual: truck && !front
    })));
    farWheelParts(slots, s.wr, .3, trimP);
    hoodP.forEach(({ g, m, tone }, i) => {
      const pivot = mat4(0, y0, z0);
      bodyP.push({ g, m: m ? pivot.multiply(m) : pivot, tone, name: i === 0 ? 'hoodCopy' : undefined });
    });
    // --- lamps
    var hx = hw * 0.66, tx = hw * 0.68;
    addParts(lampP,
      ['hl', .36, .16, .06, hx, P.hy, L / 2 + .015],
      ['hr', .36, .16, .06, -hx, P.hy, L / 2 + .015],
      ['tl', .34, .16, .06, tx, P.ty, -L / 2 - .015],
      ['tr', .34, .16, .06, -tx, P.ty, -L / 2 - .015],
      (stripes || open) && ['bar', W * .5, .06, .05, 0, P.ty, -L / 2 - .02],
      ['sfl', .16, .07, .05, hw * .87, P.hy - .1, L / 2 + .012],
      ['sfr', .16, .07, .05, -hw * .87, P.hy - .1, L / 2 + .012],
      ['srl', .16, .07, .05, hw * .87, P.ty - .12, -L / 2 - .012],
      ['srr', .16, .07, .05, -hw * .87, P.ty - .12, -L / 2 - .012],
      isPolice && ['pr', .5, .14, .32, .27, roofY + .14, cabZc],
      isPolice && ['pb', .5, .14, .32, -.27, roofY + .14, cabZc]
    );
    // glow sprite anchors: [x, y, z, kind] kind 0 head 1 tail 2 sigL 3 sigR 4 polR 5 polB 6 navRed 7 navGreen 8 navWhite
    var glow = [[hx, P.hy, L / 2 + 0.12, 0], [-hx, P.hy, L / 2 + 0.12, 0], [tx, P.ty, -L / 2 - 0.1, 1], [-tx, P.ty, -L / 2 - 0.1, 1],
      [hw * 0.87, P.hy - 0.1, L / 2 + 0.08, 2], [hw * 0.87, P.ty - 0.12, -L / 2 - 0.08, 2], [-hw * 0.87, P.hy - 0.1, L / 2 + 0.08, 3], [-hw * 0.87, P.ty - 0.12, -L / 2 - 0.08, 3]];
    if (isPolice) glow.push([0.27, roofY + 0.24, cabZc, 4], [-0.27, roofY + 0.24, cabZc, 5]);
    // --- plates
    var pg1 = new THREE.PlaneGeometry(0.52, 0.26), pg2 = new THREE.PlaneGeometry(0.52, 0.26); pg2.rotateY(PI);
    var T = { spec: s, prof: P, hoodPivot: hoodPivot, belt: belt, roofY: roofY, cabZ: cabZc, hx: hx, glow: glow, wheels: slots, wheelGeo: wheelGeo(s.wr, P.spokes || 3) };
    finishLamps(T, lampP, [{ g: pg1, m: mat4(0, P.by, bz + 0.126) }, { g: pg2, m: mat4(0, P.by + 0.02, -bz - 0.126) }]);
    return TPL[type] = finishModel(T, bodyP, trimP, glassP, hoodP, [[hx, P.hy, L / 2], [-hx, P.hy, L / 2]]);
  }

  function finishModel(T, body, trim, glass, hood, cones) {
    T.body = mergeParts(body, true);
    T.hood = hood ? mergeParts(hood, true) : null;
    T.trim = mergeParts(trim);
    T.bodyCut = T.body.ranges.hoodCopy?.[0] ?? Infinity;
    T.trimCut = T.trim.ranges.farW0?.[0] ?? Infinity;
    T.glass = mergeParts(glass, true).geo;
    T.cone = coneGeo(cones);
    return T;
  }

  // ---- sport bike: painted tank / fairing / tail, frame + engine trim, steering fork group, rider figure
  function templateBike(type) {
    var s = SPECS[type], wr = s.wr, zf = 0.72, zr = -0.7;
    var bodyP = [], trimP = [], forkP = [], lampP = [], riderP = [], glassP = [];
    addParts(bodyP, [0, oval, .21, .14, .34, 0, .93, .1]);
    bodyP.push({ g: extrudeSide([[0.42, 0.62], [0.8, 0.6], [1.02, 0.8], [0.92, 1.08], [0.62, 1.14], [0.42, 0.98]], 0.5, 0.06, 1) });
    bodyP.push({ g: extrudeSide([[-0.2, 0.42], [0.5, 0.36], [0.64, 0.6], [0.44, 0.8], [0.05, 0.8], [-0.25, 0.62]], 0.44, 0.05, 1), tone: function (x, y) { return y < 0.5 ? 1 : 0; } });
    bodyP.push({ g: extrudeSide([[-0.3, 0.86], [-0.6, 0.84], [-1.02, 1.03], [-1.06, 0.97], [-0.62, 0.72], [-0.3, 0.72]], 0.3, 0.05, 1) });
    addParts(trimP,
      ...sides.flatMap(sg => [
        [GREY, beam, sg * .12, .98, .56, sg * .15, .6, -.14, .06],
        [GREY, beam, sg * .1, .47, -.1, sg * .1, wr, zr, .07],
        [CHROME, .12, .03, .05, sg * .21, .44, -.16],
        [CHROME, .1, .03, .05, sg * .18, .62, -.5]
      ]),
      [DARK, .34, .3, .42, 0, .52, .1],
      [GREY, .3, .16, .24, 0, .72, .3],
      ...[0, 1, 2].map(i => [ALLOY, .36, .012, .18, 0, .66 + i * .05, .33]),
      [CHROME, beam, .13, .36, .22, .16, .42, -.5, .07]
    );
    var can = new THREE.CylinderGeometry(0.075, 0.06, 0.42, 10); can.rotateX(PI / 2);
    trimP.push({ g: can, m: mat4(0.17, 0.5, -0.72, 0.35, 0, 0), col: CHROME });
    addParts(trimP, [CHROME, beam, 0, .8, -.2, 0, .42, -.45, .045]);
    trimP.push({ g: extrudeSide([[-0.62, 0.88], [-0.12, 0.86], [0.02, 0.92], [-0.06, 0.97], [-0.62, 0.99]], 0.3, 0.03, 1), col: DARK });
    addParts(trimP, [DARK, beam, 0, .74, -.82, 0, .58, -1.0, .05]);
    // Front axle and steering fork.
    addParts(forkP,
      ...sides.flatMap(sg => [
        [CHROME, beam, sg * .09, 0, 0, sg * .085, .66, -.17, .05],
        [DARK, beam, sg * .22, .76, -.24, sg * .26, .9, -.2, .02],
        [CHROME, .1, .06, .02, sg * .27, .92, -.2],
        [[.02, .02, .02], .1, .045, .045, sg * .31, .74, -.26]
      ]),
      [GREY, .26, .05, .09, 0, .64, -.16],
      [DARK, beam, -.3, .74, -.26, .3, .74, -.26, .035],
      [DARK, .13, .03, .5, 0, wr + .06, .02]
    );
    glassP.push({ g: extrudeSide([[0.8, 1.1], [0.88, 1.12], [0.68, 1.38], [0.6, 1.36]], 0.36, 0.01, 1), col: [0.12, 0.16, 0.2] });
    addParts(lampP,
      ['hl', .2, .1, .06, 0, .92, .98],
      ['tl', .16, .07, .05, 0, .98, -1.06],
      ['sfl', .06, .04, .07, .26, .86, .86],
      ['sfr', .06, .04, .07, -.26, .86, .86],
      ['srl', .06, .04, .06, .14, .86, -.98],
      ['srr', .06, .04, .06, -.14, .86, -.98]
    );
    var pg = new THREE.PlaneGeometry(0.24, 0.14); pg.rotateY(PI);
    // rider (shown only while someone is riding): leather jacket, jeans, white helmet with dark visor
    var JK = [0.1, 0.1, 0.12], JN = [0.14, 0.2, 0.34], HL = [0.92, 0.92, 0.95], VS = [0.03, 0.03, 0.05], GL = [0.04, 0.04, 0.04], BT = [0.08, 0.06, 0.05];
    addParts(riderP, [JN, oval, .18, .105, .15, 0, 1.02, -.3]);
    var jacket = new THREE.CylinderGeometry(.21, .16, .49, 14);
    jacket.scale(1, 1, .67);
    riderP.push({ g: jacket, m: mat4(0, 1.22, -.155, .62, 0, 0), col: JK });
    addParts(riderP,
      [JK, oval, .225, .11, .14, 0, 1.405, -.02],
      [HL, oval, .15, .15, .17, 0, 1.6, .07],
      [VS, oval, .137, .055, .094, 0, 1.6, .161],
      ...sides.flatMap(sg => [
        [JK, oval, .076, .079, .08, sg * .2, 1.4, 0],
        [JK, limb, sg * .2, 1.4, 0, sg * .27, 1.2, .24, .071, .054],
        [JK, oval, .056, .059, .057, sg * .27, 1.2, .24],
        [JK, limb, sg * .27, 1.2, .24, sg * .3, 1.07, .44, .055, .041],
        [GL, oval, .052, .054, .069, sg * .3, 1.06, .46],
        [JN, limb, sg * .13, 1, -.28, sg * .21, .92, .12, .095, .075],
        [JN, oval, .078, .079, .079, sg * .21, .92, .12],
        [JN, limb, sg * .21, .92, .12, sg * .21, .5, -.1, .074, .054],
        [BT, oval, .064, .08, .07, sg * .21, .51, -.1],
        [BT, oval, .065, .055, .13, sg * .21, .46, -.06]
      ])
    );
    var slots = [{ x: 0, y: wr, z: zf, front: true }, { x: 0, y: wr, z: zr, front: false }];
    farWheelParts(slots, wr, 0.13, trimP);
    var T = { spec: s, prof: { spokes: 5 }, hoodPivot: null, belt: 0.9, roofY: 1.1, cabZ: 0, hx: 0, wheels: slots, wheelGeo: wheelGeo(wr, 5, 0.13), bike: true,
      glow: [[0, 0.92, 1.08, 0], [0, 0.98, -1.12, 1], [0.27, 0.86, 0.92, 2], [0.14, 0.86, -1.04, 2], [-0.27, 0.86, 0.92, 3], [-0.14, 0.86, -1.04, 3]] };
    finishLamps(T, lampP, [{ g: pg, m: mat4(0, 0.62, -1.03) }]);
    T.fork = mergeParts(forkP).geo;
    T.rider = mergeParts(riderP, true).geo;
    return finishModel(T, bodyP, trimP, glassP, null, [[0, .92, 1]]);
  }

  // Loft the hull between stations and close the stern with a triangle fan.
  function templateBoat(type) {
    const s = SPECS[type], bodyP = [], trimP = [], glassP = [], lampP = [], steerP = [];
    const stations = [ // z, halfWidth, gunwaleY, chineY, keelY
      [-3.1, 1.10, 0.76, -0.16, -0.36], [-2.3, 1.17, 0.77, -0.19, -0.41], [-1.1, 1.20, 0.79, -0.2, -0.43], [0.2, 1.19, 0.83, -0.18, -0.41],
      [1.3, 1.08, 0.89, -0.1, -0.33], [2.1, 0.84, 0.96, 0.06, -0.15], [2.7, 0.48, 1.02, 0.32, 0.16], [3.1, 0.04, 1.08, 0.66, 0.62]];
    const sections = stations.map(([z, width, gunwale, chine, keel]) => {
      const side = [0, .25, .45, .75, 1].map(t => [width * (1 - .1 * t), lerp(gunwale, chine, t), z]);
      return [...side, [0, keel, z], ...side.slice().reverse().map(([x, y]) => [-x, y, z])];
    });
    const hull = [], deck = [], stern = sections[0];
    const quad = (out, a, b, c, d) => out.push(...a, ...b, ...c, ...a, ...c, ...d);
    for (let i = 1; i < sections.length; i++) {
      const a = sections[i - 1], b = sections[i], last = a.length - 1;
      for (let j = 0; j < last; j++) quad(hull, a[j], b[j], b[j + 1], a[j + 1]);
      if (i >= 4) quad(deck, a[0], a[last], b[last], b[0]);
    }
    stern.forEach((p, i) => hull.push(0, .3, stations[0][0], ...p, ...stern[(i + 1) % stern.length]));
    const surface = vertices => new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    bodyP.push({ g: surface(hull), tone: (x, y) => y < 0 ? 5 : y > .36 && y < .56 ? 0 : 6 });
    bodyP.push({ g: surface(deck), tone: 6 });
    addParts(bodyP,
      [8, 2.12, .06, 3.0, 0, .3, -1.33],
      ...sides.map(sg => [6, .06, .5, 3.1, sg * 1.1, .55, -1.33]),
      [6, 2.25, .55, .06, 0, .56, .18]
    );
    for (const sg of sides) {
      const caps = [], rails = [];
      for (let i = 1; i < stations.length; i++) {
        const [z, w, y] = stations[i - 1], [z1, w1, y1] = stations[i];
        caps.push([[.93, .93, .94], beam, sg * w, y + .02, z, sg * w1, y1 + .02, z1, .07]);
        if (i < 5) continue;
        const x = sg * max(.02, w - .1), x1 = sg * max(.02, w1 - .1);
        rails.push(
          [CHROME, beam, x, y + .3, z, x1, y1 + .3, z1 - .02, .03],
          [CHROME, beam, x, y, z, x, y + .3, z, .025]
        );
      }
      addParts(trimP, ...caps, ...rails);
    }
    addParts(trimP,
      [[.92, .92, .94], .7, .55, .5, .5, .58, -.25],
      [DARK, .6, .03, .26, .5, .86, -.32]
    );
    trimP.push({ g: new THREE.TorusGeometry(0.16, 0.02, 5, 14), m: mat4(0.5, 0.98, -0.55, -0.6, 0, 0), col: DARK });
    addParts(trimP,
      ...sides.flatMap(sg => [
        [CREAM, .55, .14, .55, sg * .5, .55, -1.05],
        [CREAM, .55, .5, .12, sg * .5, .82, -1.33, [], -.2]
      ]),
      [CREAM, 2.0, .2, .6, 0, .5, -2.45],
      [CREAM, 2.0, .4, .12, 0, .75, -2.8],
      [CHROME, beam, 1.05, 1.31, .08, -1.05, 1.31, .08, .04],
      [CHROME, beam, 0, .8, -2.95, 0, 1.7, -2.95, .035]
    );
    glassP.push({ g: extrudeSide([[0.25, 0.83], [0.4, 0.84], [0.12, 1.3], [0.04, 1.29]], 2.1, 0.01, 1), col: [0.12, 0.16, 0.2] });
    // outboard motor (rudder pivot at the transom)
    addParts(steerP,
      [[.05, .05, .06], .44, .55, .6, 0, .35, -.32],
      [[.75, .1, .1], .46, .05, .62, 0, .45, -.32],
      [GREY, .14, 1.1, .2, 0, -.5, -.28],
      [GREY, .18, .18, .42, 0, -1.15, -.28],
      [GREY, .04, .2, .15, 0, -1.3, -.35],
      ...[0, 1, 2].map(i => [ALLOY, .04, .26, .08, 0, -1.15, -.52, [], 0, i * PI * 2 / 3])
    );
    addParts(lampP,
      ['hl', .18, .1, .06, 0, 1.12, 2.95],
      ['nl', .06, .06, .1, 1.06, 1.31, .12],
      ['nr', .06, .06, .1, -1.06, 1.31, .12],
      ['nw', .08, .08, .08, 0, 1.74, -2.95]
    );
    var T = { spec: s, prof: {}, hoodPivot: null, belt: 0.8, roofY: 1.3, cabZ: 0, hx: 0, wheels: [], wheelGeo: null, boat: true,
      glow: [[0, 1.14, 3.05, 0], [1.08, 1.31, 0.14, 6], [-1.08, 1.31, 0.14, 7], [0, 1.8, -2.95, 8]] };
    finishLamps(T, lampP, []);
    T.steer = { geo: mergeParts(steerP).geo, pos: [0, .7, -3.12] };
    return finishModel(T, bodyP, trimP, glassP, null, [[0, 1.12, 3]]);
  }

  function setColors(geo, tone, cols) {
    const linear = cols.map(rgb => rgb.map(s2l));
    const colors = new Float32Array(tone.length * 3);
    for (let i = 0; i < tone.length; i++) colors.set(linear[tone[i]], i * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
  function setLamp(geo, range, rgb) {
    if (!range) return;
    const a = geo.attributes.color.array, end = (range[0] + range[1]) * 3;
    for (let i = range[0] * 3; i < end; i += 3) a.set(rgb, i);
  }

  // Metalness, roughness, base environment intensity.
  const finishes = {
    sports: [.52, .2, 1.25], convertible: [.52, .2, 1.25], sedan: [.44, .24, 1.15], muscle: [.44, .24, 1.15],
    suv: [.3, .3, 1.05], boat: [.06, .28, 1.1], motorbike: [.4, .26, 1.1]
  };
  function buildModel(type, color) {
    initMaterials();
    const tpl = template(type), s = tpl.spec, group = new THREE.Group(), bodyG = new THREE.Group();
    group.add(bodyG);
    const pc = new THREE.Color(color), cargo = new THREE.Color(pick(CARGO));
    const palette = [
      [pc.r, pc.g, pc.b], [.04, .04, .05], [.93, .93, .94], [cargo.r, cargo.g, cargo.b], [.26, .27, .3],
      Math.random() < .5 ? [.5, .08, .08] : [.08, .1, .22], [.95, .95, .96], tpl.prof.intCol || INT, [.55, .36, .2]
    ];
    const [metalness, roughness, envBase] = finishes[type] || [.18, .36, .95];
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0xffffff, vertexColors: true, metalness, roughness, envMap: currentEnvMap(),
      envMapIntensity: envBase, side: THREE.DoubleSide
    });
    const info = {
      group, bodyG, spec: s, tpl, bodyMat, envBase, bodySg: tpl.body.sg, wheels: [], front: [], pivots: [], casters: [],
      lampKey: -1, shadow: null, lod: -1, hoodGone: false,
      ls: { head: 0, tail: 0, sl: false, sr: false, pol: 0, nav: 0, dark: false }
    };
    function mesh(geo, mat, parent = bodyG, casts = true) {
      const obj = new THREE.Mesh(geo, mat);
      parent.add(obj);
      if (casts) info.casters.push(obj);
      return obj;
    }
    function painted({ geo, tone }, parent) {
      const clone = geo.clone();
      setColors(clone, tone, palette);
      return mesh(clone, bodyMat, parent);
    }
    function pivot(parent, x, y, z) {
      const node = new THREE.Group();
      node.position.set(x, y, z);
      parent.add(node);
      return node;
    }
    info.body = painted(tpl.body);
    info.bodyGeo = info.body.geometry;
    if (tpl.hood) {
      info.hoodPivot = pivot(bodyG, ...tpl.hoodPivot);
      info.hood = painted(tpl.hood, info.hoodPivot);
      info.hoodGeo = info.hood.geometry;
    }
    info.trimGeo = tpl.trim.geo.clone();
    info.trim = mesh(info.trimGeo, M.trim);
    info.glass = mesh(tpl.glass, M.glass, bodyG, false);
    info.lampGeo = tpl.lamps.geo.clone();
    if (tpl.plates.length) {
      const cell = Math.random() * PLATE_CELLS | 0, u = cell % 4 / 4, v = 1 - ((cell / 4 | 0) + 1) / 4;
      const uv = info.lampGeo.attributes.uv.array;
      for (const plate of tpl.plates) {
        for (let j = 0; j < plate.uv.length; j++) {
          uv[plate.r[0] * 2 + j] = (j % 2 ? v : u) + .006 + plate.uv[j] * .238;
        }
      }
    }
    info.lamps = mesh(info.lampGeo, M.lamp, bodyG, false);
    info.cone = mesh(tpl.cone, M.cone, bodyG, false);
    info.cone.visible = info.cone.frustumCulled = false;
    for (const slot of tpl.wheels) {
      const node = pivot(s.bike ? bodyG : group, slot.x, slot.y, slot.z);
      const wheel = mesh(tpl.wheelGeo, M.trim, node, false);
      if (slot.x < 0) wheel.rotation.y = PI;
      info.wheels.push(wheel);
      const rec = { pivot: node, mesh: wheel, front: slot.front, gone: false, extra: null };
      info.pivots.push(rec);
      if (slot.front) info.front.push(node);
      if (slot.dual) {
        rec.extra = mesh(tpl.wheelGeo, M.trim, node, false);
        rec.extra.position.x = slot.x > 0 ? -.34 : .34;
        info.wheels.push(rec.extra);
      }
      if (tpl.fork && slot.front) info.fork = mesh(tpl.fork, M.trim, node);
    }
    if (tpl.steer) {
      info.steerG = pivot(bodyG, ...tpl.steer.pos);
      mesh(tpl.steer.geo, M.trim, info.steerG);
    }
    if (tpl.rider) {
      info.rider = mesh(tpl.rider, M.rider);
      info.rider.visible = false;
    }
    if (!s.boat) {
      info.shadowMat = M.shadow.clone();
      info.shadow = mesh(new THREE.PlaneGeometry(s.W * 1.15, s.L * 1.1), info.shadowMat, group, false);
      info.shadow.rotation.x = -PI / 2;
      info.shadow.position.y = .03;
      info.shadow.renderOrder = 3;
    }
    applyShadows(info);
    return info;
  }
  function applyShadows(info, on = shadowsOn()) {
    for (const obj of info.casters) obj.castShadow = on;
  }
  // LOD 0 = full detail; LOD 1 = hood + wheels folded into the body / trim draw ranges (saves ~5 draw calls per car)
  function setLod(v, lod) {
    var info = v.info, T = info.tpl;
    if (info.lod === lod) return;
    info.lod = lod;
    info.body.geometry.setDrawRange(0, (info.hood && (lod === 0 || info.hoodGone)) ? T.bodyCut : Infinity);
    if (info.hoodPivot && !info.hoodGone) info.hoodPivot.visible = lod === 0;
    info.trim.geometry.setDrawRange(0, lod === 0 ? T.trimCut : Infinity);
    info.lamps.visible = lod === 0; // far away the shared glow sprites carry the lights
    for (var i = 0; i < info.pivots.length; i++) if (!info.pivots[i].gone) info.pivots[i].pivot.visible = lod === 0;
  }

  // ---------- point-sprite particle systems (1 draw call each) ----------
  const systems = [];
  let smoke, fire, foam, T = 0, RAIN = 0, camScale = 800;
  function makeSys(n, additive, glow = false) {
    var geo = new THREE.BufferGeometry();
    var pos = new Float32Array(n * 3), col = new Float32Array(n * 4), siz = new Float32Array(n);
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(col, 4));
    geo.setAttribute('aSize', new THREE.BufferAttribute(siz, 1));
    var mat = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 800 } },
      vertexShader: 'attribute vec4 aColor; attribute float aSize; uniform float uScale; varying vec4 vC;\nvoid main(){ vC=aColor; vec4 mv=modelViewMatrix*vec4(position,1.0); gl_Position=projectionMatrix*mv; gl_PointSize=clamp(aSize*uScale/max(0.1,-mv.z),0.0,300.0); if(aColor.a<0.004) gl_Position=vec4(2.0,2.0,2.0,1.0); }',
      fragmentShader: 'varying vec4 vC; void main(){ vec2 d=gl_PointCoord-0.5; float r=dot(d,d)*4.0; if(r>1.0) discard; float a=1.0-r; a*=a; gl_FragColor=vec4(vC.rgb,a*vC.a); }',
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = glow ? 6 : 5;
    const parts = Array.from({ length: glow ? 0 : n }, () => ({
      on: false, life: 0, max: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, ay: 0,
      s0: 1, s1: 1, o: 1, r: 1, g: 1, b: 1
    }));
    const sys = { pts, mat, parts, pos, col, siz, geo, cursor: 0, n, dirty: false, add: additive };
    systems.push(sys);
    Game.scene.add(pts);
    return glow ? sys : spawnP.bind(null, sys);
  }
  function spawnP(sys, x, y, z, vx, vy, vz, hex, life, s0, s1, o, ay) {
    const { parts, n } = sys;
    let i = sys.cursor;
    while (parts[i].on) {
      i = (i + 1) % n;
      if (i === sys.cursor) break;
    }
    const p = parts[i];
    sys.cursor = (i + 1) % n;
    sys.dirty = p.on = true;
    p.life = p.max = life;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.ay = ay || 0;
    p.s0 = s0;
    p.s1 = s1;
    p.o = o;
    p.r = ((hex >> 16) & 255) / 255;
    p.g = ((hex >> 8) & 255) / 255;
    p.b = (hex & 255) / 255;
  }
  function updateSys(sys, dt) {
    if (!sys || !sys.dirty) return;
    var any = false, ps = sys.parts, pa = sys.pos, ca = sys.col, sa = sys.siz;
    for (var i = 0; i < sys.n; i++) {
      var p = ps[i];
      if (!p.on) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.on = false;
        ca[i * 4 + 3] = sa[i] = 0;
        continue;
      }
      any = true;
      const k = 1 - p.life / p.max;
      p.vy += p.ay * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      put3(pa, i * 3, p.x, p.y, p.z);
      sa[i] = lerp(p.s0, p.s1, k);
      put3(ca, i * 4, p.r, sys.add ? p.g * (1 - .7 * k) : p.g, sys.add ? p.b * (1 - k) : p.b);
      ca[i * 4 + 3] = p.o * (k < .15 ? k / .15 : 1 - k);
    }
    markParticles(sys);
    sys.dirty = any;
  }


  // ---------- skid marks (ribbon pool in a single mesh) ----------
  var SK_N = 700, SK = null;
  function initSkids() {
    const pos = new Float32Array(SK_N * 12), birth = new Float32Array(SK_N * 4).fill(-1e6);
    const edge = new Float32Array(SK_N * 4), idx = new Uint16Array(SK_N * 6);
    for (let i = 0; i < SK_N; i++) {
      const base = i * 4;
      edge[base + 1] = edge[base + 2] = 1;
      idx.set([base, base + 1, base + 2, base, base + 2, base + 3], i * 6);
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aBirth', new THREE.BufferAttribute(birth, 1));
    geo.setAttribute('aEdge', new THREE.BufferAttribute(edge, 1));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    var mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uLife: { value: 35 } },
      vertexShader: 'attribute float aBirth; attribute float aEdge; uniform float uTime; uniform float uLife; varying float vA;\nvoid main(){ float age=uTime-aBirth; vA=clamp(1.0-age/uLife,0.0,1.0)*0.55*smoothstep(0.0,0.4,min(aEdge,1.0-aEdge)); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: 'varying float vA; void main(){ if(vA<0.01) discard; gl_FragColor=vec4(0.03,0.03,0.035,vA); }',
      transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
    });
    var mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.renderOrder = 2;
    SK = { mesh: mesh, mat: mat, geo: geo, pos: pos, birth: birth, cursor: 0, dirty: false };
    Game.scene.add(mesh);
  }
  function skidQuad(ax, az, bx, bz, cx, cz, dx, dz, gy) { // pL, pR, cR, cL
    const b = SK.cursor * 4, p = SK.pos, y = gy || .06;
    put3(p, b * 3, ax, y, az);
    put3(p, b * 3 + 3, bx, y, bz);
    put3(p, b * 3 + 6, cx, y, cz);
    put3(p, b * 3 + 9, dx, y, dz);
    SK.birth.fill(T, b, b + 4);
    SK.cursor = (SK.cursor + 1) % SK_N;
    SK.dirty = true;
  }

  // ---------- debris (detached wheels / hood) ----------
  var DEB = [];
  var _dp = new THREE.Vector3(), _dq = new THREE.Quaternion(), _ds = new THREE.Vector3();
  function detach(obj, kind, v) {
    if (!Game.scene) return;
    obj.updateMatrixWorld(true);
    obj.matrixWorld.decompose(_dp, _dq, _ds);
    Game.scene.add(obj);
    obj.position.copy(_dp); obj.quaternion.copy(_dq); obj.scale.set(1, 1, 1);
    var a = Math.random() * 6.28, sp = rnd(4, 11);
    DEB.push({ o: obj, kind: kind, vx: v.vel.x + cos(a) * sp, vy: rnd(5, 11), vz: v.vel.z + sin(a) * sp, wx: rnd(-8, 8), wz: rnd(-8, 8), life: 28, gy: kind === 0 ? v.spec.wr : 0.08, bounces: 0 });
  }
  function updateDebris(dt) {
    for (var i = DEB.length - 1; i >= 0; i--) {
      var d = DEB[i], o = d.o;
      d.life -= dt;
      if (d.life <= 0) { if (o.parent) o.parent.remove(o); DEB.splice(i, 1); continue; }
      d.vy -= 22 * dt;
      o.position.x += d.vx * dt; o.position.y += d.vy * dt; o.position.z += d.vz * dt;
      if (o.position.y < d.gy) {
        o.position.y = d.gy;
        if (d.vy < -2.5) { d.vy = -d.vy * 0.35; d.bounces++; } else d.vy = 0;
        d.vx *= 0.93; d.vz *= 0.93; d.wx *= 0.8; d.wz *= 0.8;
      }
      if (d.vy !== 0 || abs(d.vx) + abs(d.vz) > 0.4) {
        if (d.kind === 0) { o.rotation.y = Math.atan2(d.vx, d.vz); if (d.mesh) d.mesh.rotation.x += 6 * dt; o.rotateX(d.wx * dt * 0.3); }
        else { o.rotateX(d.wx * dt); o.rotateZ(d.wz * dt); }
      }
    }
  }

  // ---------- helpers ----------
  function pedPos(p) { return p.pos || (p.mesh && p.mesh.position) || null; }
  var plateId = 1;
  var WL = -0.3, HAS_WATER = false, ENVI = 1;
  var remoteVisuals = [];
  const offsets = [0, 0, 0];
  function refreshEnvIntensity() {
    const tod = Game.state.timeOfDay ?? .5, env = Game.world?.envIntensity;
    const day = clamp((.27 - abs(tod - .5)) / .05, 0, 1);
    ENVI = typeof env === 'number' ? clamp(env * 1.45, .25, 1.15) : .3 + .7 * day;
  }
  function syncIntensity(mat, base) {
    const value = ENVI * base;
    if (mat && abs(mat.envMapIntensity - value) > .02) mat.envMapIntensity = value;
  }
  function syncBodyEnv(info) {
    if (Game.scene?.environment && info.bodyMat.envMap !== null) clearEnv(info.bodyMat);
    if (info.lastEnv === ENVI) return;
    info.lastEnv = ENVI;
    syncIntensity(info.bodyMat, info.envBase);
  }
  function updateContactShadow(info, pos, ground, sunk, parked = false) {
    const { shadow, shadowMat } = info;
    if (!shadow) return;
    const { x, y, z } = pos, height = max(0, y - ground), sun = shadowsOn();
    if (sunk || height >= 1.2) {
      shadow.visible = false;
      return;
    }
    // Road heights are static. Invalidate when the car moves, leaves the LOD or changes world.
    const world = Game.wq.world();
    if (parked && shadow.visible && info.shadowWorld === world && info.surface === world?.surfaceHeight &&
        info.shadowX === x && info.shadowZ === z && info.shadowY === y && info.ground === ground && info.sun === sun) return;
    info.shadowWorld = parked ? world : null;
    if (parked) {
      info.surface = world?.surfaceHeight;
      info.shadowX = x;
      info.shadowY = y;
      info.shadowZ = z;
      info.ground = ground;
      info.sun = sun;
    }
    shadow.visible = true;
    shadow.position.y = max(ground, surfaceAt(x, z)) + .015 - y;
    shadowMat.opacity = (sun ? .24 : .38) * (1 - height / 1.2);
  }
  function isBoat(type) { return !!(SPECS[type] && SPECS[type].boat); }
  function isBike(type) { return !!(SPECS[type] && SPECS[type].bike); }

  function spawn(type, x, z, yaw, opts) {
    opts = opts || {};
    if (!SPECS[type]) type = 'sedan';
    var s = SPECS[type];
    var pal = type === 'convertible' ? PASTEL : (s.boat ? BOATC : COLORS);
    var color = opts.color != null ? opts.color : (type === 'police' ? 0xf4f4f4 : pal[(Math.random() * pal.length) | 0]);
    var info = buildModel(type, color);
    var v = {
      mesh: info.group, pos: new THREE.Vector3(x || 0, 0, z || 0), yaw: yaw || 0, speed: 0,
      hp: opts.hp || s.hp, maxHp: opts.hp || s.hp, type: type, color: color,
      driver: opts.driver || (type === 'police' && opts.cop ? 'cop' : null),
      control: { throttle: 0, steer: 0, brake: 0, handbrake: false },
      radius: s.W * 0.5 + 0.3, isCop: type === 'police', dead: false,
      // internals
      vel: { x: 0, z: 0 }, vy: 0, slip: 0, steerSm: 0, spec: s, info: info, length: s.L, width: s.W,
      deadTime: 0, fireT: 0, fxT: 0, crashCd: 0, wheelRot: 0, pitch: 0, roll: 0, tumX: 0, tumZ: 0, lastAcc: 0,
      pitchV: 0, rollV: 0, hv: 0, hvV: 0, accSm: 0, yawRate: 0, phase: Math.random() * 6.28, landImp: 0, hvImp: 0,
      engineOn: true, sigDir: 0, sigT: 0, signal: 0, sigMan: 0, sigAuto: 0, sigAutoT: 0, sigYaw0: 0, kQ: false, kZ: false, hornT: 0, dentCd: 0, dentN: 0, hoodDmg: 0, hoodPop: 0, hoodSkew: Math.random() < 0.5 ? 1 : -1,
      sk: [0, 0], skP: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], plate: plateId++,
      // v4
      sinkT: 0, sinkY0: 0, sunk: false, fallen: false, fallSide: 1, lean: 0, wheelie: 0, inWater: false, wakeT: 0, gY: 0
    };
    if (s.bike) v.radius = 0.75;
    if (s.boat) { v.inWater = waterAt(v.pos.x, v.pos.z); v.pos.y = v.inWater ? waterLevel() : 0; v.gY = v.pos.y; }
    if (v.driver === 'cop') v.isCop = true;
    info.group.position.copy(v.pos);
    info.group.rotation.y = v.yaw;
    if (Game.scene) Game.scene.add(info.group);
    Game.state.vehicles.push(v);
    return v;
  }

  function worldCollide(x, z, r) {
    if (!Game.world || !Game.world.collide) return null;
    try { return Game.world.collide(x, z, r); } catch (e) { return null; }
  }

  // ---------- damage / deformation ----------
  function posHash(x, z) { var s = sin(x * 12.9898 + z * 78.233) * 43758.5453; return s - Math.floor(s); }
  function deform(geo, px, py, pz, ix, iz, rad, amt, sg) {
    var a = geo.attributes.position.array, r2 = rad * rad;
    for (var i = 0; i < a.length; i += 3) {
      var dx = a[i] - px, dy = (a[i + 1] - py) * 1.3, dz = a[i + 2] - pz, d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= r2) continue;
      var f = 1 - d2 / r2; f *= f;
      var n = amt * f * (0.7 + 0.6 * posHash(a[i], a[i + 2]));
      a[i] += ix * n; a[i + 2] += iz * n; a[i + 1] -= n * 0.12;
    }
    geo.attributes.position.needsUpdate = true;
    if (sg) smoothNormals(geo, sg); else geo.computeVertexNormals();
  }
  // world direction (dx,dz) pointing from vehicle toward what it hit
  function dentHit(v, dx, dz, impact) {
    if (v.dentCd > 0 || v.dentN > 18 || !v.info.bodyGeo) return;
    v.dentCd = 0.12; v.dentN++;
    var yaw = v.yaw, fx = sin(yaw), fz = cos(yaw), lx = cos(yaw), lz = -sin(yaw);
    var lf = dx * fx + dz * fz, ll = dx * lx + dz * lz, m = Math.sqrt(lf * lf + ll * ll) || 1;
    lf /= m; ll /= m;
    var s = v.spec, t = 1 / max(abs(lf) / (s.L * 0.5), abs(ll) / (s.W * 0.5), 1e-3);
    var px = ll * t, pz = lf * t, py = s.clear + s.bh * 0.55 + rnd(-0.1, 0.1);
    var amt = min(0.32, 0.06 + impact * 0.018), rad = 0.9 + min(0.8, impact * 0.05);
    deform(v.info.bodyGeo, px, py, pz, -ll, -lf, rad, amt, v.info.bodySg);
    deform(v.info.trimGeo, px, py, pz, -ll, -lf, rad, amt * 0.8);
    if (lf > 0.35) v.hoodDmg = min(1, v.hoodDmg + amt * 1.6);
  }
  function damage(v, amount, dx, dz) {
    if (!v || v.dead || !(amount > 0)) return;
    v.hp -= amount;
    if (dx === undefined && amount >= 12 && v.info) { var a = Math.random() * 6.28; dx = cos(a); dz = sin(a); }
    if (dx !== undefined && amount >= 4) dentHit(v, dx, dz, amount * 0.5);
    if (v.hp <= 0) { v.hp = 0; explode(v); }
  }

  function ejectPlayer(v, hurt) {
    var st = Game.state;
    if (st.player && st.player.vehicle === v) {
      exitVehicle(true);
      if (hurt && Game.damagePlayer) Game.damagePlayer(hurt, 'explosion');
    } else if (v.driver === 'player') { v.driver = null; }
  }

  // motorbike: hard crash -> bike goes down, rider thrown off (player ejected + damaged)
  function bikeFall(v, impact) {
    if (!v.spec.bike || v.fallen || v.dead) return;
    v.fallen = true; v.fallSide = Math.random() < 0.5 ? 1 : -1;
    v.signal = v.sigMan = v.sigAuto = 0;
    var st = Game.state;
    if (st.player && st.player.vehicle === v) {
      exitVehicle(true);
      if (Game.damagePlayer) Game.damagePlayer(min(60, 6 + impact * 1.8), 'vehicle');
    } else if (v.driver) v.driver = null;
    emit('bikeFall', { vehicle: v, speed: impact });
  }

  // land vehicle in deep water: engine dies, occupant swims out, wreck marked dead (no explosion)
  function drown(v) {
    var st = Game.state;
    v.dead = true; v.sunk = true; v.hp = 0; v.fireT = 0; v.deadTime = 0; v.engineOn = false;
    v.control.throttle = 0; v.control.steer = 0; v.control.brake = 0; v.control.handbrake = false;
    if (st.player && st.player.vehicle === v) {
      st.player.vehicle = null; v.driver = null;
      if (st.player.pos) { st.player.pos.x = v.pos.x + cos(v.yaw) * (v.width / 2 + 0.8); st.player.pos.z = v.pos.z - sin(v.yaw) * (v.width / 2 + 0.8); st.player.pos.y = WL; }
      emit('vehicleExited', { vehicle: v, reason: 'water' });
    } else if (v.driver) v.driver = null;
  }

  function explode(v) {
    if (v.dead) return;
    v.dead = true; v.deadTime = 0; v.fireT = 40; v.engineOn = false; v.signal = v.sigMan = v.sigAuto = 0;
    v.control.throttle = 0; v.control.steer = 0; v.control.handbrake = false; v.control.brake = 0.1;
    var hadPlayer = v.driver === 'player';
    if (hadPlayer) ejectPlayer(v, 45);
    v.driver = null;
    v.vy = 7 + Math.random() * 3;
    v.tumX = rnd(-2, 2); v.tumZ = rnd(-3, 3);
    var info = v.info, i;
    // wreck: blacken, crumple, blow out windows, pop hood + wheels off
    info.bodyMat.color.setHex(0x1c1c1c);
    if (info.glass) info.glass.visible = false;
    if (info.cone) info.cone.visible = false;
    if (info.rider) info.rider.visible = false;
    setLod(v, 0);
    for (i = 0; i < 6; i++) {
      var a = Math.random() * 6.28, s = v.spec;
      v.dentCd = 0; v.dentN = 0;
      dentHit(v, cos(a), sin(a), rnd(6, 14));
    }
    v.dentN = 99;
    if (Game.scene) {
      v.mesh.position.copy(v.pos); v.mesh.rotation.y = v.yaw;
      if (info.hoodPivot) { info.hoodPivot.visible = true; detach(info.hoodPivot, 1, v); info.hoodGone = true; info.body.geometry.setDrawRange(0, info.tpl.bodyCut); }
      var np = info.pivots.length, idx = [];
      for (i = 0; i < np; i++) idx.push(i);
      idx.sort(function () { return Math.random() - 0.5; });
      var nw = min(np, (np > 2 ? 2 : 1) + ((Math.random() * 2) | 0));
      for (i = 0; i < nw; i++) { var rec = info.pivots[idx[i]]; rec.gone = true; rec.pivot.visible = true; detach(rec.pivot, 0, v); DEB[DEB.length - 1].mesh = rec.mesh; }
    }
    v.vel.x += rnd(-3, 3); v.vel.z += rnd(-3, 3);
    updateLamps(v, Game.state.timeOfDay != null ? Game.state.timeOfDay : 0.5);
    emit('explosion', { pos: v.pos.clone() });
    for (i = 0; i < 26; i++) {
      var an = Math.random() * 6.28, sp = rnd(2, 9);
      if (i % 3 !== 2) fire(v.pos.x, 0.8 + Math.random(), v.pos.z, cos(an) * sp * 0.6, rnd(2, 8), sin(an) * sp * 0.6, i % 3 === 0 ? 0xffee66 : 0xff7722, rnd(0.5, 1.2), rnd(1.5, 2.5), rnd(3, 5.5), 0.95, 0);
      else smoke(v.pos.x, 1 + Math.random(), v.pos.z, cos(an) * sp * 0.4, rnd(2, 6), sin(an) * sp * 0.4, 0x222222, rnd(1.6, 2.8), 1.5, rnd(4, 7), 0.85, 0.5);
    }
    // blast damage
    var R = 8, st = Game.state;
    for (i = 0; i < st.vehicles.length; i++) {
      var o = st.vehicles[i];
      if (o === v || o.dead) continue;
      var d = Math.sqrt((o.pos.x - v.pos.x) * (o.pos.x - v.pos.x) + (o.pos.z - v.pos.z) * (o.pos.z - v.pos.z));
      if (d < R) {
        var nx = (o.pos.x - v.pos.x) / (d || 1), nz = (o.pos.z - v.pos.z) / (d || 1);
        damage(o, (1 - d / R) * 120, -nx, -nz);
        o.vel.x += nx * 8; o.vel.z += nz * 8;
      }
    }
    var lists = [st.peds, st.cops];
    for (var li = 0; li < 2; li++) {
      var arr = lists[li]; if (!arr) continue;
      for (var pi = 0; pi < arr.length; pi++) {
        var p = arr[pi], pp = pedPos(p); if (!pp || p.alive === false || p.state === 'dead') continue;
        var dd = Math.sqrt((pp.x - v.pos.x) * (pp.x - v.pos.x) + (pp.z - v.pos.z) * (pp.z - v.pos.z));
        if (dd < R && p.takeHit) p.takeHit((1 - dd / R) * 120 + 20, 'explosion');
      }
    }
    if (st.player && st.player.pos && !st.player.vehicle) {
      var dp = Math.sqrt((st.player.pos.x - v.pos.x) * (st.player.pos.x - v.pos.x) + (st.player.pos.z - v.pos.z) * (st.player.pos.z - v.pos.z));
      if (dp < 6 && Game.damagePlayer) Game.damagePlayer((1 - dp / 6) * 60, 'explosion');
    }
    emit('crime', { severity: 2 });
  }

  // ---------- enter / exit / horn ----------
  const distance2 = (a, b) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
  function resetControl(v, brake) {
    const c = v.control;
    c.throttle = c.steer = 0;
    c.brake = brake;
    c.handbrake = false;
  }
  function tryEnter() {
    const { player, vehicles } = Game.state;
    if (!player?.pos || player.vehicle) return null;
    let best = null, nearest = 4;
    for (const v of vehicles) {
      if (v.dead || v.sinkT > 0) continue;
      const d = sqrt(distance2(v.pos, player.pos)) - v.width * .35;
      if (d >= nearest) continue;
      best = v;
      nearest = d;
    }
    if (!best) return null;
    const prev = best.driver;
    best.driver = 'player';
    resetControl(best, 0);
    best.signal = best.sigMan = best.sigAuto = 0;
    best.kQ = best.kZ = true;
    best.fallen = false;
    player.vehicle = best;
    if (prev === 'ai' || prev === 'cop') emit('crime', { severity: prev === 'cop' ? 3 : 2 });
    emit('vehicleEntered', { vehicle: best });
    return best;
  }
  function exitVehicle() {
    const player = Game.state.player, v = player?.vehicle;
    if (!v) return null;
    const left = cos(v.yaw), forward = sin(v.yaw), side = v.width / 2 + 1, end = v.length / 2 + 1.2;
    let x = v.pos.x + left * side, z = v.pos.z - forward * side;
    // Try a nearby dock first, then allow swimming at the regular exit offsets.
    search: for (let r = v.spec.boat && HAS_WATER ? 0 : 3; r <= 3; r++) {
      for (let i = 0; i < 4; i++) {
        const d = ((i < 2 ? side : end) + (r % 3) * 1.5) * (i === 0 || i === 3 ? 1 : -1);
        const px = v.pos.x + (i < 2 ? left : forward) * d;
        const pz = v.pos.z + (i < 2 ? -forward : left) * d;
        if ((r < 3 && waterAt(px, pz)) || worldCollide(px, pz, .5)) continue;
        x = px;
        z = pz;
        break search;
      }
    }
    if (player.pos) player.pos.set(x, HAS_WATER && waterAt(x, z) ? WL : groundAt(x, z), z);
    player.vehicle = v.driver = null;
    v.signal = v.sigMan = v.sigAuto = v.sigAutoT = 0;
    resetControl(v, .5);
    emit('vehicleExited', { vehicle: v });
    return v;
  }

  function honk(v) {
    if (!v || v.dead) return;
    v.hornT = 0.35;
    emit('honk', { pos: v.pos.clone() });
  }

  // ---------- physics ----------
  function readPlayerInput(v, dt) {
    var k = Game.input && Game.input.keys; if (!k) return;
    var c = v.control;
    var fwd = k['KeyW'] || k['ArrowUp'], back = k['KeyS'] || k['ArrowDown'];
    var left = k['KeyA'] || k['ArrowLeft'], right = k['KeyD'] || k['ArrowRight'];
    c.throttle = 0; c.brake = 0;
    if (fwd && !back) { c.throttle = 1; }
    else if (back && !fwd) {
      if (v.speed > 1.5) { c.brake = 1; } else { c.throttle = -1; }
    }
    c.steer = (left ? 1 : 0) - (right ? 1 : 0); // + = left (yaw increases)
    c.handbrake = !!k['Space'];
    // turn signals: Q = left toggle, Z = right toggle; auto blink when steering hard at low speed
    var qd = !!k['KeyQ'], zd = !!k['KeyZ'];
    if (qd && !v.kQ) { v.sigMan = v.sigMan === -1 ? 0 : -1; v.sigYaw0 = v.yaw; }
    if (zd && !v.kZ) { v.sigMan = v.sigMan === 1 ? 0 : 1; v.sigYaw0 = v.yaw; }
    v.kQ = qd; v.kZ = zd;
    var spd0 = abs(v.speed);
    if (abs(c.steer) > 0.6 && spd0 > 0.8 && spd0 < 12) { v.sigAuto = c.steer > 0 ? -1 : 1; v.sigAutoT = 1.1; }
    else if (v.sigAutoT > 0) { v.sigAutoT -= dt; if (v.sigAutoT <= 0) v.sigAuto = 0; }
    if (v.sigMan && abs(Math.atan2(sin(v.yaw - v.sigYaw0), cos(v.yaw - v.sigYaw0))) > 1.0 && abs(c.steer) < 0.25) v.sigMan = 0; // self-cancel after the turn
    v.signal = v.sigMan || v.sigAuto;
    v.hornT -= dt;
    if (k['KeyH'] && v.hornT <= 0) honk(v);
  }

  const slow = (speed, delta) => abs(speed) <= delta ? 0 : speed - Math.sign(speed) * delta;
  function step(v, dt) {
    const s = v.spec, c = v.control, boat = !!s.boat;
    const fx = sin(v.yaw), fz = cos(v.yaw), lx = fz, lz = -fx;
    const vf0 = v.vel.x * fx + v.vel.z * fz;
    let vf = vf0, vl = v.vel.x * lx + v.vel.z * lz;
    const disabled = v.dead || v.sinkT > 0 || v.fallen;
    const brk = disabled ? (v.fallen ? .5 : .15) : clamp(c.brake || 0, 0, 1);
    const steerT = disabled ? 0 : clamp(c.steer || 0, -1, 1), hand = !disabled && !!c.handbrake;
    const wet = 1 - .3 * RAIN, acc = boat ? s.accel : s.accel * (1 - .18 * RAIN);
    let thr = disabled ? 0 : clamp(c.throttle || 0, -1, 1), inW = false;
    if (boat) {
      inW = v.inWater = waterAt(v.pos.x, v.pos.z);
      // Beached boats retain partial thrust while the stern is in water.
      if (!inW) thr *= waterAt(v.pos.x - fx * s.L * .5, v.pos.z - fz * s.L * .5) ? .3 : 0;
    }
    if (thr > 0) {
      if (!boat && vf < -.5) vf = min(0, vf + 30 * thr * dt);
      else vf += acc * thr * max(0, 1 - vf / s.maxSpeed) * dt * (vf < -.5 ? 2 : 1);
    } else if (thr < 0) {
      if (!boat && vf > .5) vf = max(0, vf - 30 * wet * -thr * dt);
      else vf -= acc * (boat ? .55 : .6) * -thr * max(0, 1 - (-vf) / (s.maxSpeed * .3)) * dt;
    } else if (!boat) vf = slow(vf, 3 * dt);
    if (boat) vf = slow(vf, (inW ? 1.4 : 16) * dt);
    if (brk > 0) vf = slow(vf, (boat ? 9 : (v.fallen ? 14 : 32) * wet) * brk * dt);
    if (!boat && hand) vf = slow(vf, 7 * dt);
    vf -= vf * abs(vf) * (boat ? .004 : .0022) * dt;

    // lateral grip (reduced in rain; boats slide)
    var speedTot = Math.sqrt(vf * vf + vl * vl), grip;
    if (boat) grip = inW ? s.grip * (hand ? 0.5 : 1) * (1 + min(1, speedTot / 20)) : 8;
    else {
      grip = s.grip * wet * (1 - 0.3 * abs(v.steerSm) * min(1, speedTot / 30));
      if (hand) grip = 1.0 + 0.4 * wet;
      if (v.fallen) grip = 2.5;
    }
    var keep = Math.exp(-grip * dt);
    var removed = vl * (1 - keep);
    vl *= keep;
    if (!hand && vf !== 0 && abs(vf) < s.maxSpeed * 0.9) vf += (vf > 0 ? 1 : -1) * min(abs(removed) * (boat ? 0.3 : 0.85), s.maxSpeed * 0.9 - abs(vf));
    if (v.sinkT > 0) { var dk = Math.exp(-2.4 * dt); vf *= dk; vl *= dk; }

    // steering (boats: rudder authority grows with speed / thrust)
    var rate = abs(steerT) > abs(v.steerSm) || steerT * v.steerSm < 0 ? 5 : 8;
    v.steerSm += clamp(steerT - v.steerSm, -rate * dt, rate * dt);
    var yawRate;
    if (boat) {
      var auth = inW ? (0.3 + 0.7 * min(1, abs(vf) / 8)) / (1 + abs(vf) / 45) * min(1, (abs(vf) + abs(thr) * 4) / 4) : 0.04 * min(1, abs(vf));
      yawRate = clamp(v.steerSm * s.steer * auth * (vf >= -0.5 ? 1 : -1) * (hand ? 1.4 : 1), -1.6, 1.6);
    } else {
      var ang = v.steerSm * s.steer / (1 + abs(vf) / 15);
      var wb = s.L * 0.6;
      yawRate = vf * Math.tan(ang) / wb;
      if (hand) yawRate += v.steerSm * 2.4 * min(1, speedTot / 10) * (vf >= -0.5 ? 1 : -1);
      yawRate = clamp(yawRate, -3, 3);
    }
    v.yaw += yawRate * dt;
    v.yawRate = yawRate;

    v.vel.x = fx * vf + lx * vl;
    v.vel.z = fz * vf + lz * vl;
    v.speed = vf;
    v.slip = vl;
    v.lastAcc = (vf - vf0) / dt;

    v.pos.x += v.vel.x * dt;
    v.pos.z += v.vel.z * dt;

    // vertical: ground (incl. World ramps via groundHeight) / water surface for floating boats; sinking handled in waterCheck
    if (v.sinkT > 0) return;
    var gY = (boat && inW) ? WL : groundAt(v.pos.x, v.pos.z);
    v.gY = gY;
    if (v.pos.y > gY + 0.002 || v.vy > 0) {
      v.vy -= 22 * dt; v.pos.y += v.vy * dt;
      if (v.pos.y <= gY) {
        if (v.vy < 0) {
          var imp = -v.vy;
          v.landImp = max(v.landImp, imp);
          v.vy = v.vy < -4 ? -v.vy * (boat ? 0.1 : 0.25) : 0;
          if (v.dead) { v.tumX *= 0.3; v.tumZ *= 0.3; }
          if (s.bike && imp > 12) bikeFall(v, imp);
          if (boat && inW && imp > 3) for (var k = 0; k < 8; k++) foam(v.pos.x + rnd(-1, 1), WL + 0.1, v.pos.z + rnd(-2, 2), rnd(-2, 2), rnd(2, 4), rnd(-2, 2), 0xffffff, 0.8, 0.4, 1.2, 0.8, -9);
        }
        v.pos.y = gY;
      }
    } else if (v.pos.y < gY) {
      var rise = gY - v.pos.y;
      // following a ramp upward keeps vertical speed so cars launch off the lip
      v.vy = (!boat && rise <= max(0.12, abs(vf) * dt * 0.6)) ? min(12, rise / dt) : 0;
      v.pos.y = gY;
    }
  }

  // deep water for land vehicles (and burnt-out boats): slow, sink ~4 s, occupant swims out
  function waterCheck(v, dt) {
    if (!HAS_WATER) return;
    var s = v.spec;
    if (v.sinkT > 0) {
      v.sinkT += dt;
      var k = min(1, v.sinkT / (s.boat ? 7 : 4)), e = k * k * (3 - 2 * k), depth = 1.3 + s.clear + s.bh + (s.ch || 0);
      v.pos.y = v.sinkY0 + (WL - depth - v.sinkY0) * e;
      v.engineOn = false;
      if (v.sinkT > 1.1 && !v.dead) drown(v);
      if (v.sinkT > (s.boat ? 8 : 5.5)) v.mesh.visible = false;
      return;
    }
    if (s.boat && !(v.dead && v.deadTime > 5)) return;
    if (v.pos.y > WL + 0.4 || v.vy > 0.5) return; // airborne / on a bridge deck
    if (!waterAt(v.pos.x, v.pos.z)) return;
    v.sinkT = 0.001; v.sinkY0 = v.pos.y; v.vy = 0; v.engineOn = false; v.signal = v.sigMan = v.sigAuto = 0;
    if (s.bike) v.fallen = false;
    for (var i = 0; i < 22; i++) {
      var a = Math.random() * 6.28, sp = rnd(1, 4);
      foam(v.pos.x + cos(a) * v.width * 0.5, WL + 0.1, v.pos.z + sin(a) * v.length * 0.4, cos(a) * sp, rnd(2.5, 6), sin(a) * sp, 0xffffff, rnd(0.7, 1.2), 0.5, 1.6, 0.85, -9);
    }
    emit('vehicleSplash', { vehicle: v, pos: v.pos.clone() });
  }

  function crashEffects(v, impact, x, z) {
    if (v.crashCd > 0) return;
    v.crashCd = 0.28;
    v.hvImp = max(v.hvImp, min(8, impact));
    emit('vehicleCrash', { vehicle: v, speed: impact });
    var n = min(10, 3 + (impact / 3) | 0);
    for (var i = 0; i < n; i++) fire(x, 0.6, z, rnd(-5, 5), rnd(1, 5), rnd(-5, 5), 0xffcc66, rnd(0.25, 0.5), 0.2, 0.05, 1, -10);
    if (impact > 8) smoke(x, 0.8, z, 0, 1, 0, 0xcccccc, 0.9, 0.8, 2.4, 0.5, 0.3);
  }

  function collideWorld(v) {
    if (!Game.world || !Game.world.collide || v.sunk) return;
    var s = v.spec, r = s.W * 0.5 + 0.05;
    offsets[0] = s.L * .3;
    offsets[2] = -offsets[0];
    const offs = offsets;
    var maxImpact = 0, hitNx = 0, hitNz = 0, hitX = 0, hitZ = 0;
    for (var iter = 0; iter < 2; iter++) {
      for (var i = 0; i < offs.length; i++) {
        var px = v.pos.x + sin(v.yaw) * offs[i], pz = v.pos.z + cos(v.yaw) * offs[i];
        var c = worldCollide(px, pz, r);
        if (!c) continue;
        var nx = c.nx, nz = c.nz, pen = c.pen;
        if (nx === undefined || nz === undefined) { if (c.x !== undefined) { v.pos.x += c.x - px; v.pos.z += c.z - pz; } continue; }
        if (!(pen > 0)) pen = 0.01;
        v.pos.x += nx * pen; v.pos.z += nz * pen;
        var vn = v.vel.x * nx + v.vel.z * nz;
        if (vn < 0) {
          v.vel.x -= (1.25) * vn * nx; v.vel.z -= 1.25 * vn * nz;
          v.vel.x *= 0.97; v.vel.z *= 0.97;
          var impact = -vn;
          if (impact > maxImpact) {
            maxImpact = impact; hitNx = nx; hitNz = nz; hitX = px; hitZ = pz;
          }
        }
      }
    }
    if (maxImpact > 6) {
      if (maxImpact > 13) bikeFall(v, maxImpact);
      dentHit(v, -hitNx, -hitNz, maxImpact);
      if (v.crashCd <= 0) {
        damage(v, min(v.maxHp * 0.30, (maxImpact - 6) * 1.45 / (v.spec.bike ? 1.5 : (v.spec.mass * 0.55 + 0.45))));
        crashEffects(v, maxImpact, hitX, hitZ);
      }
    }
  }

  function collideVehicles(list) {
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (a.sunk) continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (b.sunk || abs(a.pos.y - b.pos.y) > 2) continue;
        if (distance2(a.pos, b.pos) <= ((a.length + b.length) * .5) ** 2) collidePair(a, b);
      }
    }
  }
  // Resolve only the first overlapping pair of front/rear samples.
  function collidePair(a, b) {
    const minD = (a.width + b.width) * .5;
    const axOff = sin(a.yaw) * a.length * .25, azOff = cos(a.yaw) * a.length * .25;
    const bxOff = sin(b.yaw) * b.length * .25, bzOff = cos(b.yaw) * b.length * .25;
    for (let m = 1; m >= -1; m -= 2) {
      const ax = a.pos.x + axOff * m, az = a.pos.z + azOff * m;
      for (let n = 1; n >= -1; n -= 2) {
        const bx = b.pos.x + bxOff * n, bz = b.pos.z + bzOff * n;
        const dx = ax - bx, dz = az - bz, d = sqrt(dx * dx + dz * dz);
        if (d >= minD) continue;
        const nx = d < .001 ? 1 : dx / d, nz = d < .001 ? 0 : dz / d;
        const pen = minD - (d < .001 ? 1 : d);
        const ma = a.dead ? 4 : a.spec.mass, mb = b.dead ? 4 : b.spec.mass;
        const wa = mb / (ma + mb), wb = ma / (ma + mb);
        a.pos.x += nx * pen * wa;
        a.pos.z += nz * pen * wa;
        b.pos.x -= nx * pen * wb;
        b.pos.z -= nz * pen * wb;
        const impact = -((a.vel.x - b.vel.x) * nx + (a.vel.z - b.vel.z) * nz);
        if (impact <= 0) return;
        const impulse = 1.35 * impact / (1 / ma + 1 / mb);
        a.vel.x += impulse / ma * nx;
        a.vel.z += impulse / ma * nz;
        b.vel.x -= impulse / mb * nx;
        b.vel.z -= impulse / mb * nz;
        if (impact <= 5) return;
        dentHit(a, -nx, -nz, impact);
        dentHit(b, nx, nz, impact);
        if (impact > 11) {
          bikeFall(a, impact);
          bikeFall(b, impact);
        }
        const force = (impact - 5) * 1.65, aHit = a.crashCd <= 0;
        if (aHit) damage(a, min(a.maxHp * .25, force * mb / (ma + mb)));
        const bHit = b.crashCd <= 0;
        if (bHit) damage(b, min(b.maxHp * .25, force * ma / (ma + mb)));
        if (aHit || bHit) crashEffects(aHit ? a : b, impact, (ax + bx) / 2, (az + bz) / 2);
        if (aHit) a.crashCd = .28;
        if (bHit) b.crashCd = .28;
        a.yaw += clamp(m * impact * .004, -.1, .1) * wa;
        b.yaw -= clamp(n * impact * .004, -.1, .1) * wb;
        return;
      }
    }
  }

  function runOverList(v, arr, t, fx, fz, lx, lz, hw, hl) {
    for (var i = 0; i < arr.length; i++) {
      var p = arr[i]; if (!p || p.alive === false || p.state === 'dead' || !p.takeHit) continue;
      var pp = pedPos(p); if (!pp) continue;
      var dx = pp.x - v.pos.x, dz = pp.z - v.pos.z;
      if (dx * dx + dz * dz > 25) continue;
      var lf = dx * fx + dz * fz, ll = dx * lx + dz * lz;
      if (abs(lf) < hl && abs(ll) < hw) {
        if (p._vhit !== undefined && t - p._vhit < 0.4) continue;
        p._vhit = t;
        p.takeHit(30 + abs(v.speed) * 3, 'vehicle');
        v.vel.x *= 0.97; v.vel.z *= 0.97;
        damage(v, 1);
        if (v.driver === 'player') smoke(pp.x, 0.8, pp.z, rnd(-1, 1), 2, rnd(-1, 1), 0xaa1111, 0.5, 0.2, 0.5, 0.9, 0);
      }
    }
  }
  function runOverPeds(v) {
    if (v.dead || abs(v.speed) < 5) return;
    var st = Game.state, t = st.time || 0;
    var fx = sin(v.yaw), fz = cos(v.yaw), lx = cos(v.yaw), lz = -sin(v.yaw);
    var hw = v.width / 2 + 0.35, hl = v.length / 2 + 0.2;
    if (st.peds) runOverList(v, st.peds, t, fx, fz, lx, lz, hw, hl);
    if (st.cops) runOverList(v, st.cops, t, fx, fz, lx, lz, hw, hl);
  }

  // ---------- lights ----------
  const heads = [[.2, .2, .17], [.6, .58, .42], [1, .96, .75]];
  const tails = [[.28, .02, .02], [.55, .04, .04], [1, .1, .08], [.95, .95, .9]];
  const off = [.1, .08, .08], amber = [1, .6, .05], dim = [.28, .15, .02];
  const red = [[.28, 0, 0], [1, .1, .1]], blue = [[0, 0, .28], [.25, .4, 1]];
  const port = [[.3, .04, .04], [1, .12, .1]], starboard = [[.04, .3, .08], [.15, 1, .3]];
  const sternLight = [[.35, .35, .33], [1, 1, .95]];
  const isDark = tod => tod < .24 || tod > .76 || RAIN > .65;
  function updateLamps(v, tod) {
    const { info, driver, control } = v, { ls, lampGeo: g } = info, R = info.tpl.lamps.ranges;
    const alive = !v.dead && !(v.sinkT > 0), dark = ls.dark = isDark(tod);
    const reversing = control.throttle < 0 && v.speed <= .5 && driver;
    const braking = control.brake > .1 || (control.throttle < 0 && v.speed > .5);
    const head = info.headState = ls.head = alive && (driver || Game.state.player?.vehicle === v) ? (dark ? 2 : 1) : 0;
    const tail = ls.tail = !alive ? 0 : braking ? 2 : reversing ? 3 : dark && driver ? 1 : 0;
    const blink = alive && ((T / .36) | 0) % 2 === 0;
    const direction = v.signal || (v.sigT > 0 ? -v.sigDir : 0);
    const sl = ls.sl = blink && direction < 0, sr = ls.sr = blink && direction > 0;
    const flash = R.pr && alive && driver ? (T * 12 | 0) % 12 : -1;
    const pol = ls.pol = flash === 0 || flash === 2 ? 1 : flash === 6 || flash === 8 ? 2 : 0;
    const nav = ls.nav = R.nl && alive && dark ? 1 : 0;
    const key = head | (tail << 2) | (sl ? 16 : 0) | (sr ? 32 : 0) | (pol << 6) | (alive ? 0 : 256) | (nav << 9);
    if (key === info.lampKey) return;
    info.lampKey = key;
    const rear = alive ? tails[tail] : off, left = sl ? amber : alive ? dim : off, right = sr ? amber : alive ? dim : off;
    setLamp(g, R.hl, heads[head]);
    setLamp(g, R.hr, heads[head]);
    setLamp(g, R.tl, rear);
    setLamp(g, R.tr, rear);
    setLamp(g, R.bar, rear);
    setLamp(g, R.sfl, left);
    setLamp(g, R.srl, left);
    setLamp(g, R.sfr, right);
    setLamp(g, R.srr, right);
    setLamp(g, R.pr, red[pol === 1 ? 1 : 0]);
    setLamp(g, R.pb, blue[pol === 2 ? 1 : 0]);
    setLamp(g, R.nl, port[nav]);
    setLamp(g, R.nr, starboard[nav]);
    setLamp(g, R.nw, sternLight[nav]);
    g.attributes.color.needsUpdate = true;
  }

  // Alpha and size by anchor kind. Reverse lights use the white navigation light color.
  let GLOW, glowFrame = 0;
  var GLOWC = [[1, 0.93, 0.78], [1, 0.12, 0.08], [1, 0.62, 0.08], [1, 0.62, 0.08], [1, 0.1, 0.1], [0.2, 0.35, 1], [1, 0.12, 0.1], [0.15, 1, 0.3], [1, 1, 0.95]];
  const glowStyle = [[.85, 1.7], null, [.8, .75], [.8, .75], [.95, 2.6], [.95, 2.6], [.8, .7], [.8, .7], [.8, .7]];
  const tailStyle = [null, [.55, .9], [.85, .8], [.6, .8], [.85, 1.3]];
  function glowFor(ls, kind) {
    if (kind === 1) return tailStyle[ls.tail === 2 && ls.dark ? 4 : ls.tail];
    const on = kind === 0 ? ls.head === 2 : kind === 2 ? ls.sl : kind === 3 ? ls.sr :
      kind === 4 ? ls.pol === 1 : kind === 5 ? ls.pol === 2 : ls.nav;
    return on && glowStyle[kind];
  }
  function markParticles(sys) {
    const a = sys.geo.attributes;
    a.position.needsUpdate = a.aColor.needsUpdate = a.aSize.needsUpdate = true;
  }
  function put3(array, i, x, y, z) {
    array[i] = x;
    array[i + 1] = y;
    array[i + 2] = z;
  }
  function writeGlows(list) {
    if (!GLOW) return;
    const { pos, col, siz, geo, pts, n: cap } = GLOW;
    let n = 0, dirty = false;
    glowFrame++;
    for (let i = 0; i < list.length && n < cap; i++) {
      const v = list[i], info = v.info;
      if (!info.nearVis || v.dead) continue;
      const { ls, tpl } = info, by = v.pos.y + info.bodyG.position.y;
      const parked = !v.driver && !v.speed && !v.sinkT;
      const key = info.lampKey | (ls.dark ? 1024 : 0);
      // The prefix ends at n. Only reuse untouched slots from the immediately preceding frame.
      if (parked && info.glowFrame === glowFrame - 1 && info.glowStart === n && info.glowKey === key &&
          info.gx === v.pos.x && info.gy === by && info.gz === v.pos.z && info.glowYaw === v.yaw) {
        info.glowFrame = glowFrame;
        n = info.glowEnd;
        continue;
      }
      const fx = sin(v.yaw), fz = cos(v.yaw), start = n;
      for (let k = 0; k < tpl.glow.length && n < cap; k++) {
        const e = tpl.glow[k], kind = e[3], style = glowFor(ls, kind);
        if (!style) continue;
        put3(pos, n * 3, v.pos.x + fz * e[0] + fx * e[2], by + e[1], v.pos.z - fx * e[0] + fz * e[2]);
        col.set(GLOWC[kind === 1 && ls.tail === 3 ? 8 : kind], n * 4);
        col[n * 4 + 3] = style[0];
        siz[n++] = style[1];
      }
      if (n !== start) dirty = true;
      if (parked) {
        info.glowFrame = glowFrame;
        info.glowStart = start;
        info.glowEnd = n;
        info.glowKey = key;
        info.gx = v.pos.x;
        info.gy = by;
        info.gz = v.pos.z;
        info.glowYaw = v.yaw;
      }
    }
    if (dirty) markParticles(GLOW);
    geo.setDrawRange(0, n);
    pts.visible = n > 0;
  }

  // ---------- visuals ----------
  function turnWheels(info, rotation, steer, speed) {
    const s = info.spec;
    let angle = steer * s.steer * .8;
    if (s.bike) angle *= .6 / (1 + abs(speed) / 8);
    if (info.lastSpin === rotation && info.lastSteer === angle) return;
    info.lastSpin = rotation;
    info.lastSteer = angle;
    for (let i = 0; i < info.pivots.length; i++) {
      const rec = info.pivots[i];
      if (rec.gone) continue;
      rec.mesh.rotation.x = rotation;
      if (rec.extra) rec.extra.rotation.x = rotation;
      if (rec.front) rec.pivot.rotation.y = angle;
    }
    if (info.steerG) info.steerG.rotation.y = -steer * .45;
  }
  let _pv = null;
  function visuals(v, dt, near, tod, d2) {
    var m = v.mesh, info = v.info, s = v.spec;
    m.position.copy(v.pos);
    m.rotation.y = v.yaw;
    info.nearVis = near && m.visible;
    var lodD = isLow() ? 26 : 48;
    setLod(v, (!v.dead && d2 > lodD * lodD) ? 1 : 0);
    syncBodyEnv(info);
    if (!near) {
      info.shadowWorld = null;
      return;
    }
    var sdt = min(dt, 0.033), alive = !v.dead && !(v.sinkT > 0);
    // body dynamics: spring-damper pitch / roll / heave
    v.accSm += (v.lastAcc - v.accSm) * min(1, dt * 8);
    var spd = min(1, abs(v.speed) / 18), tp, tr, bump;
    if (s.boat) {
      var wv = T * 1.45 + v.phase, plane = clamp((abs(v.speed) - 8) / 14, 0, 1), inW = v.inWater, calm = inW ? (1 - 0.6 * plane) : 0;
      tp = inW ? (-clamp(v.speed / 10, 0, 1) * (1 - plane) * 0.13 - plane * 0.045 + sin(wv * 0.8) * 0.03 * calm - clamp(v.accSm * 0.004, -0.04, 0.05)) : 0.04;
      tr = inW ? (sin(wv * 0.9 + 1.3) * 0.045 * calm - Math.atan(v.speed * (v.yawRate || 0) / 9.8) * 0.3) : 0.09;
      bump = inW ? (sin(wv) * 0.07 + sin(wv * 1.7 + 2) * 0.03) * calm + plane * 0.16 + sin(T * 9 + v.phase) * 0.012 * spd : 0.36;
      if (!alive) { tp = 0; tr = 0.1; bump = 0; }
    } else if (s.bike) {
      tp = alive ? clamp(-v.accSm * 0.002, -0.04, 0.04) : 0; tr = 0;
      bump = alive ? sin(T * 17 + v.phase) * 0.004 * spd : 0;
    } else {
      tp = alive ? clamp(-v.accSm * 0.0034, -0.06, 0.06) : 0;
      tr = alive ? clamp((v.yawRate || 0) * v.speed * 0.0042, -0.1, 0.1) : 0;
      bump = alive ? (sin(T * 17 + v.phase) * 0.006 + sin(T * 7.3 + v.phase * 2) * 0.006) * spd : 0;
    }
    if (v.landImp > 0) { v.hvV -= v.landImp * 0.12; v.landImp = 0; }
    if (v.hvImp > 0) { v.hvV += v.hvImp * 0.05; v.pitchV += rnd(-1, 1) * v.hvImp * 0.05; v.rollV += rnd(-1, 1) * v.hvImp * 0.07; v.hvImp = 0; }
    v.pitchV += (-90 * (v.pitch - tp) - 11 * v.pitchV) * sdt; v.pitch += v.pitchV * sdt;
    v.rollV += (-90 * (v.roll - tr) - 11 * v.rollV) * sdt; v.roll += v.rollV * sdt;
    v.hvV += (-140 * (v.hv - bump) - 14 * v.hvV) * sdt; v.hv += v.hvV * sdt;
    v.pitch = clamp(v.pitch, -0.2, 0.2); v.roll = clamp(v.roll, -0.25, 0.25); v.hv = clamp(v.hv, -0.2, s.boat ? 0.45 : 0.2);
    var bg = info.bodyG;
    if (v.sinkT > 0) { // nose dives as it sinks
      var kk = min(1, v.sinkT / 3), f = min(1, dt * 2);
      bg.rotation.x += (0.32 * kk - bg.rotation.x) * f; bg.rotation.z += (0.12 * kk * v.hoodSkew - bg.rotation.z) * f;
      bg.position.y += (0 - bg.position.y) * f; bg.position.z = 0;
    } else if (v.dead && !s.boat) {
      if (v.pos.y - (v.gY || 0) > 0.01) { bg.rotation.x += v.tumX * dt; bg.rotation.z += v.tumZ * dt; }
      else { bg.rotation.x += (0.08 - bg.rotation.x) * min(1, dt * 4); bg.rotation.z += ((s.bike ? 1.3 : -0.1) - bg.rotation.z) * min(1, dt * 4); }
      bg.position.y += (-0.1 - bg.position.y) * min(1, dt * 4); bg.position.z = 0;
    } else if (s.bike) {
      var leanT;
      if (v.fallen) leanT = 1.35 * v.fallSide;
      else if (!v.driver && abs(v.speed) < 0.5) leanT = -0.17; // on the side stand
      else leanT = -Math.atan(clamp(v.speed * (v.yawRate || 0) / 9.8, -1.2, 1.2));
      v.lean += (leanT - v.lean) * min(1, dt * (v.fallen ? 5 : 7));
      var wl = (v.driver && !v.fallen && v.control.throttle > 0.9 && v.speed > 1 && ((v.speed < 17 && v.accSm > 7) || (v.wheelie > 0.05 && v.speed < 24))) ? 0.34 : 0;
      v.wheelie += (wl - v.wheelie) * min(1, dt * (wl > v.wheelie ? 2.2 : 4));
      var th = v.pitch - v.wheelie, zr = -0.7; // wheelie pivots about the rear contact patch
      bg.rotation.x = th; bg.rotation.z = v.lean;
      bg.position.y = v.hv + zr * sin(th); bg.position.z = zr * (1 - cos(th));
      if (info.rider) info.rider.visible = !!v.driver && !v.fallen;
    } else {
      bg.rotation.x = v.pitch; bg.rotation.z = v.roll;
      bg.position.y = v.hv - (!s.boat && v.hp / v.maxHp < 0.3 ? 0.04 : 0);
    }
    // hood: pops with damage (detached on explosion)
    if (alive) {
      var hpf = v.hp / v.maxHp;
      if (info.hood) {
        var pop = hpf < 0.3 ? 0.55 : (hpf < 0.5 ? 0.16 : 0) + v.hoodDmg * 0.14;
        v.hoodPop += (pop - v.hoodPop) * min(1, dt * 5);
        info.hoodPivot.rotation.x = -v.hoodPop;
        info.hood.rotation.z = v.hoodDmg * 0.05 * v.hoodSkew;
        info.hood.scale.z = 1 - v.hoodDmg * 0.14;
      }
      var k = 0.5 + 0.5 * hpf; info.bodyMat.color.setRGB(k, k, k);
    }
    // wheels / fork / outboard
    v.wheelRot += v.speed * dt / (s.wr || 0.3);
    turnWheels(info, v.wheelRot, v.steerSm, v.speed);
    var cs = v.control.steer;
    if (alive && v.driver !== 'player' && abs(cs) > 0.4) { v.sigDir = cs > 0 ? 1 : -1; v.sigT = 1.4; }
    else if (v.sigT > 0) v.sigT -= dt;
    updateLamps(v, tod);
    // beam cone for non-player cars at night
    if (info.cone) info.cone.visible = alive && isDark(tod) && info.headState === 2 && v !== _pv && !isLow() && d2 < 70 * 70;
    updateContactShadow(info, v.pos, v.gY, v.sinkT > 0, !v.driver && !v.speed && !v.dead);
  }

  // ---------- effects (fire/smoke/skids/wake) ----------
  function fxUpdate(v, dt, near) {
    var low = isLow();
    if (v.sinkT > 0) { // bubbles only
      if (v.dead) v.deadTime += dt;
      if (near && Math.random() < dt * (v.sinkT < 4 ? 14 : 3)) foam(v.pos.x + rnd(-0.4, 0.4) * v.width, WL + 0.05, v.pos.z + rnd(-0.3, 0.3) * v.length, 0, rnd(0.3, 0.8), 0, 0xffffff, rnd(0.6, 1.1), 0.3, 1.0, 0.7, 0);
      return;
    }
    var hpf = v.hp / v.maxHp;
    var x = v.pos.x, z = v.pos.z, fxv = sin(v.yaw), fzv = cos(v.yaw), lxv = cos(v.yaw), lzv = -sin(v.yaw), L = v.length;
    if (v.dead) { v.deadTime += dt; if (v.fireT > 0) v.fireT -= dt; }
    var burning = (v.dead && v.fireT > 0) || (!v.dead && hpf < 0.12);
    var smoking = v.dead || hpf < 0.5;
    if (!v.dead && hpf < 0.12) { v.hp -= max(1.2, v.maxHp * 0.008) * dt; if (v.hp <= 0) { v.hp = 0; explode(v); return; } }
    if (!near) return;
    v.fxT -= dt;
    if (v.fxT <= 0) {
      v.fxT = burning ? (low ? 0.09 : 0.05) : (smoking ? (low ? 0.2 : 0.12) : 1e9);
      var yy = v.pos.y + 0.9;
      if (burning) {
        var cnt = v.dead ? 2 : 1;
        for (var f = 0; f < cnt; f++) {
          var along = v.dead ? rnd(-0.35, 0.35) * L : L * 0.3, side = rnd(-0.4, 0.4) * v.width;
          var ox = x + fxv * along + lxv * side, oz = z + fzv * along + lzv * side;
          fire(ox, yy, oz, rnd(-0.4, 0.4), rnd(1.5, 3.5), rnd(-0.4, 0.4), Math.random() < 0.5 ? 0xff7a1a : 0xffc030, rnd(0.45, 0.8), rnd(0.8, 1.3), 0.2, 0.9, 1.0);
        }
        if (Math.random() < 0.6) smoke(x + fxv * L * 0.2 + rnd(-0.5, 0.5), yy + 0.4, z + fzv * L * 0.2 + rnd(-0.5, 0.5), rnd(-0.4, 0.4), rnd(2, 3.5), rnd(-0.4, 0.4), 0x151515, rnd(1.6, 2.6), 0.9, rnd(3, 4.5), 0.75, 0.4);
      } else if (smoking) {
        var hoodUp = v.hoodPop > 0.1 ? 0.35 : 0, ez = v.spec.boat ? -0.5 : 0.33;
        smoke(x + fxv * L * ez, yy + hoodUp, z + fzv * L * ez, rnd(-0.3, 0.3), rnd(1.2, 2.2), rnd(-0.3, 0.3), hpf < 0.3 ? 0x333333 : 0x999999, 1.3, 0.4, 1.9, 0.55, 0.3);
      }
    }
    if (v.dead) return;
    var s = v.spec, sp = abs(v.speed), w;
    if (s.boat) { // foam wake trail, prop wash, bow spray
      v.wakeT -= dt;
      if (v.inWater && sp > 1.2 && v.wakeT <= 0) {
        v.wakeT = low ? 0.07 : 0.035;
        var sx = x - fxv * L * 0.5, sz = z - fzv * L * 0.5, out = 0.6 + sp * 0.05;
        for (w = -1; w <= 1; w += 2) foam(sx + lxv * w * 0.7, WL + 0.06, sz + lzv * w * 0.7, -fxv * sp * 0.15 + lxv * w * out, 0, -fzv * sp * 0.15 + lzv * w * out, 0xf4fbff, rnd(1.8, 2.8), 0.7, 2.6 + sp * 0.05, 0.6, 0);
        foam(sx, WL + 0.08, sz, -fxv * sp * 0.25 + rnd(-0.3, 0.3), 0.2, -fzv * sp * 0.25 + rnd(-0.3, 0.3), 0xffffff, rnd(0.8, 1.4), 0.6, 1.8, 0.8, 0);
        if (sp > 14 && !low) for (w = -1; w <= 1; w += 2) foam(x + fxv * L * 0.3 + lxv * w * 1.1, WL + 0.3, z + fzv * L * 0.3 + lzv * w * 1.1, lxv * w * 3 + rnd(-0.5, 0.5), rnd(1.5, 3), lzv * w * 3 + rnd(-0.5, 0.5), 0xffffff, 0.6, 0.25, 0.8, 0.7, -9);
      }
      return;
    }
    if (v.fallen) return;
    // sliding -> skid marks + tyre smoke
    var sl = abs(v.slip), c = v.control;
    var slide = (sl > 2.4 && sp + sl > 6) || (c.handbrake && sp > 6) || (c.brake > 0.75 && sp > 13) || (c.throttle > 0.95 && sp < 9 && sp > 0.5 && sl > 1.5);
    if (v.pos.y - (v.gY || 0) > 0.3) slide = false;
    var wzr = s.bike ? -0.7 : -s.L * (v.type === 'truck' ? 0.3 : 0.31), xw = s.bike ? 0 : s.W / 2 - 0.13, nW = s.bike ? 1 : 2, hxn, hzn, gy = (v.gY || 0) + 0.06;
    for (var i = 0; i < 2; i++) {
      if (!slide || i >= nW) { v.sk[i] = 0; continue; }
      var side = i === 0 ? 1 : -1;
      var wx = x + fxv * wzr + lxv * side * xw, wz = z + fzv * wzr + lzv * side * xw;
      var vm = Math.sqrt(v.vel.x * v.vel.x + v.vel.z * v.vel.z);
      if (vm > 0.5) { hxn = v.vel.x / vm; hzn = v.vel.z / vm; } else { hxn = fxv; hzn = fzv; }
      var nx = -hzn * 0.12, nz = hxn * 0.12, o = i * 6, P = v.skP;
      const first = !SK || !v.sk[i];
      if (first || (wx - P[o + 4]) ** 2 + (wz - P[o + 5]) ** 2 > .16) {
        if (!first) skidQuad(P[o], P[o + 1], P[o + 2], P[o + 3], wx - nx, wz - nz, wx + nx, wz + nz, gy);
        v.sk[i] = 1;
        P[o] = wx + nx;
        P[o + 1] = wz + nz;
        P[o + 2] = wx - nx;
        P[o + 3] = wz - nz;
        P[o + 4] = wx;
        P[o + 5] = wz;
      }
      if (Math.random() < dt * (low ? 14 : 28)) smoke(wx, gy + 0.09, wz, rnd(-0.6, 0.6) - hxn * 0.5, rnd(0.6, 1.4), rnd(-0.6, 0.6) - hzn * 0.5, 0xd8d8d8, rnd(0.7, 1.1), 0.5, rnd(1.5, 2.2), 0.42, 0.2);
    }
  }

  // ---------- module ----------
  var ready = false, spot = null, spotTarget = null;
  function initAll() {
    if (ready || !Game.scene) return;
    initMaterials();
    smoke = makeSys(240, false);
    fire = makeSys(140, true);
    foam = makeSys(320, false);
    GLOW = makeSys(240, true, true);
    initSkids();
    spot = new THREE.SpotLight(0xfff0cc, 0, 75, .52, .55, 2);
    spotTarget = spot.target = new THREE.Object3D();
    Game.scene.add(spot);
    Game.scene.add(spotTarget);
    ready = true;
  }

  function clearEnv(mat) {
    if (!mat) return;
    mat.envMap = null;
    mat.needsUpdate = true;
  }
  function onEnvReady() {
    clearEnv(M.trim);
    clearEnv(M.glass);
    for (const v of Game.state.vehicles) clearEnv(v.info?.bodyMat);
    for (const v of remoteVisuals) clearEnv(v.info.bodyMat);
    if (Game.scene?.environment && M.env) {
      M.env.dispose?.();
      M.env = null;
    }
  }
  function disposeVehicle({ mesh, info }) {
    mesh.parent?.remove(mesh);
    // The other geometries and texture maps belong to the template or material cache.
    disposeObj(info.shadow, true);
    info.shadowMat?.dispose();
    info.bodyGeo.dispose();
    info.trimGeo.dispose();
    info.hoodGeo?.dispose();
    info.lampGeo.dispose();
    info.bodyMat.dispose();
  }

  function update(dt, game) {
    if (!ready) initAll();
    T += dt;
    var list = Game.state.vehicles, st = Game.state;
    var tod = st.timeOfDay != null ? st.timeOfDay : 0.5;
    RAIN = (st.weather && st.weather.rain) || 0;
    HAS_WATER = !!(Game.world && typeof Game.world.isWater === 'function');
    WL = waterLevel();
    refreshEnvIntensity();
    syncIntensity(M.trim, 1.18);
    syncIntensity(M.glass, 1.35);
    var sub = max(1, Math.ceil(dt / 0.0167)), sdt = dt / sub;
    var pp = st.player && st.player.pos, i, k;
    _pv = st.player && st.player.vehicle;

    for (i = 0; i < list.length; i++) {
      var v = list[i];
      v.crashCd -= dt; v.dentCd -= dt;
      if (v.driver === 'player') readPlayerInput(v, dt);
      else if (!v.driver && !v.dead) { v.control.throttle = 0; v.control.steer = 0; v.control.brake = 0.6; v.control.handbrake = false; }
    }
    for (var s = 0; s < sub; s++) {
      for (var a = 0; a < list.length; a++) step(list[a], sdt);
      collideVehicles(list);
      for (var b = 0; b < list.length; b++) collideWorld(list[b]);
    }
    for (k = list.length - 1; k >= 0; k--) {
      var q = list[k];
      waterCheck(q, dt);
      q.engineOn = !q.dead && !(q.sinkT > 0) && !q.fallen;
      var far2 = pp ? (q.pos.x - pp.x) * (q.pos.x - pp.x) + (q.pos.z - pp.z) * (q.pos.z - pp.z) : 0;
      var near = far2 < 110 * 110;
      runOverPeds(q);
      fxUpdate(q, dt, near);
      visuals(q, dt, near, tod, far2);
      if ((q.dead && q.deadTime > 60 && far2 > 900) || (q.sunk && q.deadTime > 8)) {
        disposeVehicle(q);
        list.splice(k, 1);
      }
    }
    for (let i = 0; i < remoteVisuals.length; i++) syncRemote(remoteVisuals[i]);
    writeGlows(list);
    // keep player in sync with vehicle
    var pv = st.player && st.player.vehicle;
    if (pv) {
      if (pv.dead) { st.player.vehicle = null; }
      else {
        if (st.player.pos) { st.player.pos.x = pv.pos.x; st.player.pos.z = pv.pos.z; st.player.pos.y = pv.pos.y; }
        st.player.yaw = pv.yaw;
      }
    }
    // player headlight spot
    if (spot) {
      var on = pv && !pv.dead && isDark(tod);
      spot.intensity += ((on ? 180 : 0) - spot.intensity) * min(1, dt * 8);
      if (pv) {
        var fx = sin(pv.yaw), fz = cos(pv.yaw);
        spot.position.set(pv.pos.x + fx * pv.length * 0.45, pv.pos.y + 0.8, pv.pos.z + fz * pv.length * 0.45);
        spotTarget.position.set(pv.pos.x + fx * 22, pv.pos.y, pv.pos.z + fz * 22);
      }
    }
    // particles / skids / debris
    if (Game.renderer && Game.camera) {
      var rh = Game.renderer.domElement ? Game.renderer.domElement.height : 800;
      camScale = rh / (2 * Math.tan((Game.camera.fov || 60) * PI / 360));
    }
    for (let i = 0; i < systems.length; i++) {
      const sys = systems[i];
      sys.mat.uniforms.uScale.value = camScale;
      if (sys.dirty) updateSys(sys, dt);
    }
    if (SK) {
      SK.mat.uniforms.uTime.value = T;
      if (SK.dirty) {
        SK.geo.attributes.position.needsUpdate = SK.geo.attributes.aBirth.needsUpdate = true;
        SK.dirty = false;
      }
    }
    updateDebris(dt);
  }

  const subscriptions = [];
  function onSettings() {
    for (const { info } of Game.state.vehicles) {
      if (!info) continue;
      applyShadows(info);
      info.lod = -1;
    }
  }
  function init() {
    Game.state.vehicles ||= [];
    initAll();
    bindEvents(subscriptions, [['settingsChanged', onSettings], ['environmentReady', onEnvReady]]);
    if (Game.scene?.environment) onEnvReady();
  }
  function syncRemote({ mesh, info }) {
    const pos = mesh.position;
    syncBodyEnv(info);
    updateContactShadow(info, pos, groundAt(pos.x, pos.z), false);
  }

  // Multiplayer models do not participate in local physics.
  function createVisual(type, colorHex) {
    if (!Object.hasOwn(SPECS, type)) type = 'sedan';
    const info = buildModel(type, colorHex ?? 0xcc2222), bg = info.bodyG, s = info.spec;
    const phase = Math.random() * 6.28;
    let rotation = 0, lean = 0, elapsed = 0, disposed = false;
    const vis = {
      mesh: info.group, type, info,
      update(dt, pose) {
        if (disposed) return;
        const speed = +pose?.speed || 0, steer = +pose?.steer || 0;
        if (!(dt > 0)) dt = 0;
        elapsed += dt;
        rotation += speed * dt / s.wr;
        turnWheels(info, rotation, steer, speed);
        if (s.bike) {
          lean = lerp(lean, +pose?.lean || 0, min(1, dt * 8));
          bg.rotation.z = lean;
        } else if (s.boat) {
          bg.position.y = sin(elapsed * 2 + phase) * .06 * (.3 + min(1, abs(speed) / 15));
          bg.rotation.x = sin(elapsed * 1.6 + phase) * .02 - min(.08, abs(speed) * .003);
          bg.rotation.z = sin(elapsed * 1.3 + phase * 2) * .03;
        } else bg.rotation.z = clamp(-steer * speed * .0025, -.06, .06);
        refreshEnvIntensity();
        syncRemote(vis);
      },
      setShadows(on) { applyShadows(info, !!on); },
      dispose() {
        if (disposed) return;
        disposed = true;
        remoteVisuals.splice(remoteVisuals.indexOf(vis), 1);
        disposeVehicle(vis);
      }
    };
    if (info.rider) info.rider.visible = true;
    refreshEnvIntensity();
    if (Game.scene?.environment) clearEnv(info.bodyMat);
    syncRemote(vis);
    vis.setShadows(false);
    remoteVisuals.push(vis);
    return vis;
  }

  Game.vehicle = {
    spawn, createVisual, update, tryEnter, exit: () => exitVehicle(false), damage, explode, honk,
    isBoat, isBike, types: Object.keys(SPECS), specs: SPECS
  };
  Game.modules.vehicle = { init, update };
})();

