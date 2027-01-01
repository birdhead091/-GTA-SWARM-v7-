/* js/vehicle.js - shared vehicle templates, arcade physics and pooled effects. */
/* vehicle.js v4 "Solara" - adds motorbike (lean, wheelie, visible rider, fall-off), boat (floats on Game.world.waterLevel,
   bobbing / planing / wake, rudder steering, grounds on land) and open-top convertible. Land vehicles that drive into deep
   water sink (~4 s) and eject the player to swim. Standard-material paint with a shared canvas CubeTexture env map, chrome
   trims, visible interiors, lathe tyres + alloy rims, one shared point-sprite system for all lamp glows, distance LOD
   (hood + wheels folded into body/trim draw ranges far away) to keep draw calls low.
   (v3:) extruded side-profile car bodies (bevelled), tinted glass cabin, turn signals; arcade physics, damage deformation, pooled fx.
   (v8.4:) +taxi bus pickup limo ambulance supercar monster atv jetski icecream (+ optional player helicopter) sharing the same template machinery.
   Registers Game.vehicle + Game.modules.vehicle. API of v1 preserved (spawn/tryEnter/exit/damage/explode/types/specs) + isBoat/isBike. */
(function () {
  'use strict';
  const Game = window.Game;
  Game.state.vehicles ||= [];
  const { clamp, rand: rnd, lerp, num, s2l, pick, bindEvents } = Game.u;
  const { makeCanvas, makeRadialTex, disposeObj } = Game.gfx;
  const { groundAt, surfaceAt, waterLevel, isWater: waterAt } = Game.wq;
  const { sin, cos, abs, min, max, sqrt, PI } = Math;
  const emit = (event, data) => Game.emit(event, data);
  const shadowsOn = () => Game.settings?.shadows !== false;

  // Dimensions in metres, then speed, acceleration, durability, grip, mass and steering.
  function spec([L, W, bh, ch, clear, wr, cabZ, cabL], [maxSpeed, accel, hp, grip, mass, steer]) {
    return { L, W, bh, ch, clear, wr, cabZ, cabL, maxSpeed, accel, hp, grip, mass, steer };
  }
  // v8.8: ground vehicles: top speed x0.75 but punchier launch (accel x1.3); Shift = nitro (top speed x1.4, accel x2.2, ~5 s per full tank, ~8 s to refill)
  var LAND_SCALE = 0.75, LAND_ACCEL = 1.3, NITRO_MULT = 1.4, NITRO_ACCEL = 2.2, NITRO_DRAIN = 1 / 5, NITRO_REFILL = 1 / 8;
  const SPECS = {
    //                  L     W     body  cab   gap   wheel  cabZ  cabL    max accel HP  grip mass steer
    sedan:       spec([4.4,  1.9,  .7,   .55,  .35,  .36,  -.1,  2.2], [38, 14, 240, 8,   1,   .55]),
    sports:      spec([4.4,  1.95, .5,   .4,   .28,  .34,  -.3,  1.9], [52, 22, 200, 9.5, .9,  .6]),
    suv:         spec([4.7,  2,    .9,   .7,   .45,  .42,  -.2,  2.8], [34, 12, 350, 7,   1.4, .5]),
    truck:       spec([6.2,  2.3,  .6,   1,    .6,   .5,   1.85, 1.8], [28,  8, 500, 6,   2.4, .45]),
    police:      spec([4.5,  1.92, .7,   .55,  .35,  .36,  -.1,  2.2], [44, 17, 300, 8.5, 1.1, .56]),
    muscle:      spec([4.9,  1.95, .62,  .42,  .3,   .38,  -.35, 2],   [50, 21, 260, 7.2, 1.3, .55]),
    van:         spec([5.2,  2,    1,    .75,  .4,   .4,   -.6,  3.8], [32, 10, 330, 6.5, 1.8, .48]),
    convertible: spec([4.45, 1.92, .55,  0,    .3,   .35,  -.3,  2],   [48, 19, 210, 8.8, 1,   .58]),
    motorbike:   spec([2.15, .8,   .5,   0,    .3,   .32,  0,    0],   [56, 24, 150, 9.5, .35, .75]),
    boat:        spec([6.2,  2.4,  .8,   .5,   0,    .3,   0,    0],   [40, 12, 280, 1.6, 1.6, 1]),
    // ---- v8.4 new types (colors = per-type paint palette; kind = engine / role hint for Audio and other modules)
    taxi:      { L: 4.5, W: 1.92, bh: 0.7,  ch: 0.55, clear: 0.35, wr: 0.36, cabZ: -0.1, cabL: 2.2, maxSpeed: 40, accel: 15, hp: 270, grip: 8.2, mass: 1.05, steer: 0.56, colors: [0xf4c20d, 0xf1c40f, 0xf7b500], kind: 'taxi' },
    bus:       { L: 9.6, W: 2.5,  bh: 1.1,  ch: 1.5,  clear: 0.5,  wr: 0.55, cabZ: 0,    cabL: 8,   maxSpeed: 26, accel: 6,  hp: 900, grip: 5,   mass: 4.0,  steer: 0.36, colors: [0x2980b9, 0xc0392b, 0xecf0f1, 0x27ae60, 0xe67e22], kind: 'bus' },
    pickup:    { L: 5.4, W: 2.0,  bh: 0.75, ch: 0.8,  clear: 0.42, wr: 0.42, cabZ: 0.7,  cabL: 2,   maxSpeed: 37, accel: 13, hp: 420, grip: 6.8, mass: 1.5,  steer: 0.5,  colors: [0x2c3e50, 0xc0392b, 0xe67e22, 0x7f8c8d, 0x27ae60, 0xecf0f1, 0x1b5e8a], kind: 'pickup' },
    limo:      { L: 7.0, W: 2.0,  bh: 0.7,  ch: 0.5,  clear: 0.33, wr: 0.36, cabZ: -0.6, cabL: 4.7, maxSpeed: 36, accel: 11, hp: 300, grip: 7,   mass: 1.6,  steer: 0.42, colors: [0x111418, 0x111418, 0xf4f4f4, 0x34495e, 0x4a1f2b], kind: 'limo' },
    ambulance: { L: 5.6, W: 2.1,  bh: 1.0,  ch: 0.9,  clear: 0.42, wr: 0.4,  cabZ: -0.9, cabL: 4.2, maxSpeed: 40, accel: 14, hp: 480, grip: 6.8, mass: 2.0,  steer: 0.48, colors: [0xf4f4f4, 0xf4f4f4, 0xfaf3d8], kind: 'ambulance' },
    supercar:  { L: 4.5, W: 2.02, bh: 0.4,  ch: 0.37, clear: 0.22, wr: 0.34, cabZ: -0.3, cabL: 1.9, maxSpeed: 66, accel: 30, hp: 220, grip: 11,  mass: 0.85, steer: 0.62, colors: [0xe8420d, 0xf1c40f, 0x0a84ff, 0x9b59b6, 0x2ecc71, 0xf4f4f4, 0x111418, 0xd62d52], kind: 'supercar' },
    monster:   { L: 5.4, W: 3.0,  bh: 0.95, ch: 0.95, clear: 1.05, wr: 0.95, cabZ: 0.4,  cabL: 2.5, maxSpeed: 30, accel: 14, hp: 950, grip: 6,   mass: 4.5,  steer: 0.5,  colors: [0x27ae60, 0xc0392b, 0x2980b9, 0xf39c12, 0x8e44ad, 0x111418], kind: 'monster' },
    atv:       { L: 2.3, W: 1.3,  bh: 0.5,  ch: 0,    clear: 0.32, wr: 0.38, cabZ: 0,    cabL: 0,   maxSpeed: 34, accel: 17, hp: 140, grip: 8,   mass: 0.6,  steer: 0.75, atv: true, colors: [0xc0392b, 0xf1c40f, 0x27ae60, 0x2980b9, 0xe67e22, 0x4b5320], kind: 'atv' },
    jetski:    { L: 3.0, W: 1.25, bh: 0.6,  ch: 0,    clear: 0,    wr: 0.3,  cabZ: 0,    cabL: 0,   maxSpeed: 48, accel: 22, hp: 150, grip: 2.4, mass: 0.5,  steer: 1.5,  boat: true, jetski: true, colors: [0xe84393, 0x1abc9c, 0xf1c40f, 0x2980b9, 0xe74c3c, 0xf39c12], kind: 'jetski' },
    helicopter: { L: 9.0, W: 2.3, bh: 1.2, ch: 0, clear: 0.15, wr: 0.3, cabZ: 0, cabL: 3, maxSpeed: 52, accel: 14, hp: 450, grip: 4, mass: 2.2, steer: 1.4, heli: true, colors: [0xf4f4f4, 0xc0392b, 0x2980b9, 0xf1c40f, 0x111418, 0x27ae60], kind: 'heli' },
    icecream:  { L: 5.0, W: 2.0,  bh: 1.0,  ch: 0.75, clear: 0.4,  wr: 0.4,  cabZ: -0.6, cabL: 3.6, maxSpeed: 30, accel: 10, hp: 340, grip: 6.5, mass: 1.7,  steer: 0.48, colors: [0xf7a8c4, 0xfdfdfd, 0x7fe0d0, 0xf9e79f, 0xa8d8f0], kind: 'icecream' },
    // ---- v8.6 fixed-wing aircraft (air: true). vStall = stall speed (m/s); span = wing span (model / shadow); brakeD = wheel-brake decel on the ground
    plane:     { L: 8.4, W: 3.0,  bh: 1.2,  ch: 0,    clear: 0.3,  wr: 0.32, cabZ: 0,    cabL: 2.6, maxSpeed: 58,  accel: 7,  hp: 320, grip: 4, mass: 2.0, steer: 1.0, air: true, plane: true, vStall: 20, span: 11, brakeD: 13, colors: [0xf4f4f4, 0xc0392b, 0x2980b9, 0xf1c40f, 0x27ae60, 0xe67e22], kind: 'plane' },
    jet:       { L: 12.6, W: 3.6, bh: 1.4,  ch: 0,    clear: 0.3,  wr: 0.36, cabZ: 0,    cabL: 3.2, maxSpeed: 130, accel: 16, hp: 520, grip: 4, mass: 3.4, steer: 1.0, air: true, jet: true, vStall: 40, span: 11, brakeD: 24, colors: [0x8d96a0, 0x4b5320, 0x2f3a4f, 0xbfc5cc, 0x1d2a44], kind: 'jet' }
  };
  SPECS.motorbike.bike = SPECS.boat.boat = true;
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
  // ---- v8.4 profiles. Extra flags: fourDoor, sign (taxi roof light), checker, lightbar (red/blue roof lamps), band [yLo,yHi,tone] side livery,
  // bed [z0,z1,floorY] open load bed, axles [zFront,zRear], dualRear, tw tyre width, noRear (no rear bench), aero, exX/exR exhaust, wingY, seats (bus rows)
  PROF.taxi = Object.assign({}, PROF.sedan, { sign: true, checker: true, fourDoor: true });
  PROF.limo = {
    body: [[-3.5, .50, .88, .92], [-3.35, .40, 1.0, .98], [-2.9, .36, 1.05, 1], [1.6, .36, 1.05, 1], [2.8, .38, .98, .99], [3.5, .46, .80, .93]],
    cab: [[-2.9, 1.0, 1.05, .88, .80], [-2.35, 1.0, 1.52, .88, .76], [0.95, 1.0, 1.52, .88, .76], [1.85, 1.0, 1.04, .88, .80]],
    hood: [1.85, 3.5], by: .47, bhh: .22, hy: .68, ty: .74, fourDoor: true, extraSeams: [-1.2, -2.1], longSeats: [-1.9, -0.9, 0.0], chrome: true, bar: true
  };
  PROF.pickup = {
    body: [[-2.7, .50, 1.0, .93], [-2.6, .45, 1.06, .98], [-2.5, .45, 1.06, 1], [-2.4, .45, .80, 1], [-0.45, .45, .80, 1], [-0.35, .45, 1.12, 1], [1.7, .45, 1.14, 1], [2.2, .46, 1.04, .99], [2.7, .50, .92, .93]],
    cab: [[-0.4, 1.12, 1.18, .88, .82], [0.1, 1.12, 1.95, .88, .76], [1.0, 1.12, 1.95, .88, .76], [1.7, 1.12, 1.16, .88, .82]],
    hood: [1.7, 2.7], by: .55, bhh: .26, hy: .82, ty: .9, bed: [-2.42, -0.43, 0.8], noRear: true, rollbar: true, cladding: true, spokes: 6, exX: 0.62
  };
  PROF.ambulance = {
    body: [[-2.8, .50, 1.3, .94], [-2.65, .45, 1.45, .99], [-2.2, .40, 1.45, 1], [1.4, .40, 1.45, 1], [2.2, .42, 1.05, .99], [2.8, .50, .90, .93]],
    cab: [[-2.7, 1.38, 2.35, .92, .88], [-2.55, 1.38, 2.45, .92, .88], [0.75, 1.38, 2.45, .92, .88], [1.55, 1.38, 1.55, .92, .86]],
    hood: [1.55, 2.8], by: .56, bhh: .26, hy: .82, ty: .98, glassMinZ: 0.1, noC: true, cabF: .92, lightbar: true, lbZ: 0.35, amb: true, band: [0.8, 1.02, 9]
  };
  PROF.icecream = {
    body: [[-2.5, .50, 1.3, .94], [-2.35, .45, 1.45, .99], [-1.9, .40, 1.45, 1], [1.1, .40, 1.45, 1], [1.8, .42, 1.05, .99], [2.5, .50, .90, .93]],
    cab: [[-2.4, 1.38, 2.35, .92, .88], [-2.25, 1.38, 2.35, .92, .88], [0.5, 1.38, 2.35, .92, .88], [1.2, 1.38, 1.5, .92, .86]],
    hood: [1.2, 2.5], by: .56, bhh: .26, hy: .82, ty: .98, glassMinZ: 0.0, noC: true, cabF: .92, cone: true, band: [0.78, 1.05, 2], sweet: true
  };
  PROF.supercar = {
    body: [[-2.25, .34, .60, .93], [-2.05, .26, .68, .99], [-1.0, .24, .70, 1], [0.5, .24, .68, 1], [1.4, .24, .52, .99], [2.25, .30, .38, .90]],
    cab: [[-1.3, .68, .74, .88, .80], [-0.55, .68, 1.06, .86, .66], [0.15, .68, 1.06, .86, .66], [0.95, .68, .70, .88, .80]],
    hood: [0.95, 2.25], by: .30, bhh: .13, hy: .42, ty: .54, stripes: true, stripeY: .5, wing: true, wingY: .74, spokes: 5, noRear: true, aero: true, exX: 0.2, bar: true, intCol: [0.55, 0.08, 0.06]
  };
  PROF.monster = {
    body: [[-2.7, 1.05, 1.85, .93], [-2.5, 1.0, 1.95, .98], [-0.3, 1.0, 1.95, 1], [1.6, 1.0, 1.95, 1], [2.2, 1.0, 1.8, .99], [2.7, 1.05, 1.65, .93]],
    cab: [[-0.9, 1.95, 2.0, .88, .82], [-0.4, 1.95, 2.9, .88, .76], [0.8, 1.95, 2.9, .88, .76], [1.6, 1.95, 2.0, .88, .82]],
    hood: [1.6, 2.7], by: .85, bhh: .3, hy: 1.5, ty: 1.5, band: [1.0, 1.28, 10], tw: 0.78, spokes: 8, noRear: true, noB: true, scoop: true, scoopZ: 0.6, bigBumper: true, monster: true, stacks2: true, rails: true
  };
  PROF.bus = {
    body: [[-4.8, .55, 1.5, .95], [-4.65, .50, 1.6, .99], [-4.2, .45, 1.6, 1], [4.0, .45, 1.6, 1], [4.55, .48, 1.5, .99], [4.8, .52, 1.3, .95]],
    cab: [[-4.7, 1.6, 2.95, .96, .92], [-4.55, 1.6, 3.1, .96, .92], [4.1, 1.6, 3.1, .96, .92], [4.65, 1.6, 2.9, .96, .92]],
    hood: [4.0, 4.8], by: .62, bhh: .32, hy: 1.0, ty: 1.1, band: [0.95, 1.2, 2], noC: true, noB: true, cabF: .97, axles: [3.35, -2.7], dualRear: true, tw: 0.36, pillars: [-3.4, -2.0, -0.6, 0.8, 2.2, 3.5], seats: [-3.6, -2.6, -1.6, -0.6, 0.4, 1.4, 2.4], busSign: true, roofUnits: [[-2.2, 1.6, 1.0], [0.4, 1.0, 1.0]], bigBumper: true
  };
  PROF.sedan.fourDoor = true; PROF.police.fourDoor = true; PROF.suv.fourDoor = true; PROF.truck.noRear = true; PROF.sports.noRear = true;
  // shared textures / materials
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
  function envTexture(night) {
    if (!THREE.CubeTexture) return null;
    const faces = [];
    for (let face = 0; face < 6; face++) {
      const target = makeCanvas(256, 256);
      if (!target) return null;
      if (!night) drawReflection(target.ctx, face);
      else {
        const g = target.ctx, f = face; let i; g.scale(4,4);
        var ng = g.createLinearGradient(0, 0, 0, 64); ng.addColorStop(0, '#0b1236'); ng.addColorStop(0.46, '#1b2350'); ng.addColorStop(0.5, '#3a2a55'); ng.addColorStop(0.53, '#14151c'); ng.addColorStop(1, '#0a0b0f');
        g.fillStyle = f === 3 ? '#0c0d10' : ng; g.fillRect(0, 0, 64, 64);
        if (f === 2) { g.fillStyle = 'rgba(200,215,255,0.5)'; g.beginPath(); g.arc(40, 24, 5, 0, 6.3); g.fill(); }
        else if (f !== 3) {
          g.fillStyle = 'rgba(40,46,70,0.9)'; for (i = 0; i < 9; i++) { var nbw = 4 + Math.random() * 7, nbh = 3 + Math.random() * 14; g.fillRect(i * 7 + Math.random() * 3, 33 - nbh, nbw, nbh); }
          var neon = ['#ff3ea5', '#35e0ff', '#ffb347', '#b48aff'];
          for (i = 0; i < 7; i++) { g.fillStyle = neon[i % 4]; g.fillRect((Math.random() * 60) | 0, 14 + ((Math.random() * 16) | 0), 2 + ((Math.random() * 4) | 0), 2); }
          g.fillStyle = 'rgba(255,214,140,0.95)'; for (i = 0; i < 4; i++) g.fillRect(6 + i * 16, 36, 3, 3);
        }
      }
      faces.push(target.canvas);
    }
    return Object.assign(new THREE.CubeTexture(faces), { encoding: THREE.sRGBEncoding, needsUpdate: true });
  }
  function drawReflection(g, f) {
    const S = 256;
    function fill(coords, stops, x = 0, y = 0, w = S, h = S) {
      g.fillStyle = gradient(g, coords, stops);
      g.fillRect(x, y, w, h);
    }
    let i;
    if (f === 2) {
      // top face: zenith sky gradient + soft layered cloud puffs
      fill([S / 2, S / 2, 6, S / 2, S / 2, S * 0.72], [
        [0, '#eef9ff'], [0.35, '#a6d5ff'], [0.72, '#4f93e0'],
        [1, '#2457a8']
      ]);
      for (i = 0; i < 28; i++) {
        var px = Math.random() * S, py = Math.random() * S, pr = 16 + Math.random() * 48;
        const cloud = gradient(g, [px, py, 0, px, py, pr], [
          [0, 'rgba(255,255,255,' + (0.10 + Math.random() * 0.16).toFixed(2) + ')'], [0.55, 'rgba(255,255,255,0.05)'], [1, 'rgba(255,255,255,0)']
        ]);
        disc(g, cloud, px, py, pr);
      }
    } else if (f === 3) {
      // bottom face: dark speckled asphalt aggregate
      g.fillStyle = '#232427';
      g.fillRect(0, 0, S, S);
      fill([S / 2, S / 2, 8, S / 2, S / 2, S * 0.75], [[0, 'rgba(78,80,86,0.45)'], [1, 'rgba(14,15,18,0.15)']]);
      for (i = 0; i < 1500; i++) {
        var ax = Math.random() * S, ay = Math.random() * S, asz = 1 + Math.random() * 2.2;
        var lum = 42 + ((Math.random() * 78) | 0);
        g.fillStyle = 'rgba(' + lum + ',' + (lum + 2) + ',' + (lum + 6) + ',' + (0.16 + Math.random() * 0.34).toFixed(2) + ')';
        g.fillRect(ax, ay, asz, asz);
      }
    } else {
      // side faces: golden-hour sky -> sunset horizon -> ocean/asphalt bounce
      fill([0, 0, 0, S], [
        [0, '#26467e'], [0.24, '#5b86c6'], [0.40, '#c7b0c4'],
        [0.49, '#ffb978'], [0.55, '#ffdba0'], [0.60, '#f08f68'],
        [0.66, '#5a4f6c'], [0.76, '#242838'], [1, '#12151f']
      ]);
      var sunX = S * (0.24 + Math.random() * 0.52), sunY = S * 0.515;
      fill([sunX, sunY, 2, sunX, sunY, 92], [
        [0, 'rgba(255,248,214,0.95)'], [0.25, 'rgba(255,204,128,0.55)'], [1, 'rgba(255,150,80,0)']
      ], 0, 0, S, S * 0.68);
      // soft distant clouds
      for (i = 0; i < 18; i++) {
        var cxx = Math.random() * S, cyy = S * (0.12 + Math.random() * 0.30), cw = 28 + Math.random() * 62, ch = 5 + Math.random() * 10;
        g.fillStyle = gradient(g, [cxx, cyy, 1, cxx, cyy, cw * 0.55], [
          [0, 'rgba(255,238,225,' + (0.16 + Math.random() * 0.22).toFixed(2) + ')'], [1, 'rgba(255,238,225,0)']
        ]);
        g.beginPath();
        g.ellipse(cxx, cyy, cw, ch, 0, 0, PI * 2);
        g.fill();
      }
      // horizon haze band
      fill([0, S * 0.48, 0, S * 0.64], [
        [0, 'rgba(255,214,160,0)'], [0.45, 'rgba(255,214,160,0.34)'], [1, 'rgba(255,180,130,0)']
      ], 0, S * 0.48, S, S * 0.16);
      // distant skyline layer
      g.fillStyle = 'rgba(74,82,112,0.55)';
      for (i = 0; i < 26; i++) {
        var fbw = 6 + Math.random() * 14, fbh = 10 + Math.random() * 36;
        g.fillRect(i * 10 + Math.random() * 5, S * 0.605 - fbh, fbw, fbh + 4);
      }
      // crisp foreground skyline + lit window dots
      var blds = [], bx = 0, horizon = S * 0.61;
      while (bx < S) {
        var bw = 12 + Math.random() * 26, bh = 18 + Math.random() * 64, top = horizon - bh;
        g.fillStyle = 'rgba(21,25,41,0.95)';
        g.fillRect(bx, top, bw, bh + 6);
        g.fillStyle = 'rgba(54,60,86,0.55)';
        g.fillRect(bx, top, bw, 2);
        blds.push([bx, top, bw]);
        bx += bw + Math.random() * 4;
      }
      for (const [left, y, width] of blds) {
        for (let wy = y + 6; wy < horizon - 5; wy += 8) {
          for (let wx = left + 3; wx < left + width - 3; wx += 7) {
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
        g.strokeStyle = 'rgba(12,16,24,0.95)';
        g.lineCap = 'round';
        g.lineWidth = 3 * sc;
        g.beginPath();
        g.moveTo(px2, py2);
        g.quadraticCurveTo(px2 + 4 * sc, py2 - 24 * sc, px2 + 2 * sc, py2 - 46 * sc);
        g.stroke();
        var tx = px2 + 2 * sc, ty = py2 - 46 * sc;
        g.lineWidth = 2.2 * sc;
        for (var a = -2.7; a <= 0.5; a += 0.72) {
          g.beginPath();
          g.moveTo(tx, ty);
          g.quadraticCurveTo(tx + cos(a) * 18 * sc, ty + sin(a) * 12 * sc - 5 * sc,
            tx + cos(a) * 34 * sc, ty + sin(a) * 18 * sc + 9 * sc);
          g.stroke();
        }
      }
      var pCount = 2 + ((Math.random() * 2) | 0);
      for (i = 0; i < pCount; i++) palm(S * (0.08 + Math.random() * 0.84), horizon + 4 + Math.random() * 8, 0.9 + Math.random() * 0.35);
      // ocean/asphalt lower bounce reflection
      fill([0, horizon + 4, 0, S], [
        [0, 'rgba(255,196,140,0.20)'], [0.18, 'rgba(84,92,124,0.28)'], [0.5, 'rgba(34,38,54,0.55)'],
        [1, 'rgba(14,16,24,0.92)']
      ], 0, horizon + 4, S, S - horizon - 4);
      fill([0, horizon + 5, 0, S * 0.92], [[0, 'rgba(255,214,158,0.32)'], [1, 'rgba(255,214,158,0)']], sunX - 18, horizon + 5, 36, S * 0.92 - horizon - 5);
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
    const layers = [[18, 14, 92, 100, 26, .14], [24, 20, 80, 88, 22, .18], [30, 26, 68, 76, 18, .22]];
    for (const [x, y, w, h, r, alpha] of layers) {
      g.fillStyle = 'rgba(0,0,0,' + alpha + ')';
      g.beginPath();
      g.moveTo(x + r, y);
      g.lineTo(x + w - r, y);
      g.quadraticCurveTo(x + w, y, x + w, y + r);
      g.lineTo(x + w, y + h - r);
      g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      g.lineTo(x + r, y + h);
      g.quadraticCurveTo(x, y + h, x, y + h - r);
      g.lineTo(x, y + r);
      g.quadraticCurveTo(x, y, x + r, y);
      g.closePath();
      g.fill();
    }
    return new THREE.CanvasTexture(canvas);
  }

  var M = {};
  function currentEnvMap() { return M.night ? M.nightMap : Game.scene?.environment ? null : M.env; }
  function updateReflection(night, list) {
    if (night === !!M.night) return;
    if (night) M.nightMap ||= envTexture(true);
    M.night = night;
    const map = currentEnvMap();
    function apply(mat) {
      if (!mat || mat.envMap === map) return;
      mat.envMap = map;
      mat.needsUpdate = true;
    }
    apply(M.trim); apply(M.glass);
    for (const v of list) apply(v.info?.bodyMat);
    for (const v of remoteVisuals) apply(v.info.bodyMat);
  }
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

  // geometry building helpers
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
    const len = sqrt((x1 - x) ** 2 + (y1 - y) ** 2 + (z1 - z) ** 2) || .01;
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
    const pos = new Float32Array(count * 3), uv = new Float32Array(count * 2);
    const tone = parts.some(p => p.tone != null) ? new Uint8Array(count) : null;
    const col = parts.some(p => p.col) ? new Float32Array(count * 3) : null;
    const ranges = {}, geo = new THREE.BufferGeometry();
    let offset = 0;
    for (const p of parts) {
      const g = p.g.index ? p.g.toNonIndexed() : p.m ? p.g.clone() : p.g;
      if (p.m) g.applyMatrix4(p.m);
      const attrs = g.attributes, n = attrs.position.count, a = attrs.position.array;
      pos.set(a, offset * 3);
      if (attrs.uv) uv.set(attrs.uv.array, offset * 2);
      if (p.name) ranges[p.name] = [offset, n];
      const paint = typeof p.tone === 'function', tint = typeof p.col === 'function';
      if (tone && !paint) tone.fill(p.tone || 0, offset, offset + n);
      if (col || paint) {
        let rgb = col && !tint ? (p.col || [1, 1, 1]).map(s2l) : null;
        for (let j = 0; j < a.length; j += 9) {
          const start = offset + j / 3;
          if (paint || tint) {
            const x = (a[j] + a[j + 3] + a[j + 6]) / 3;
            const y = (a[j + 1] + a[j + 4] + a[j + 7]) / 3;
            const z = (a[j + 2] + a[j + 5] + a[j + 8]) / 3;
            if (paint) tone.fill(p.tone(x, y, z), start, start + 3);
            if (tint) rgb = p.col(x, y, z).map(s2l);
          }
          if (col) for (let i = 0; i < 3; i++) putRgb(col, (start + i) * 3, rgb);
        }
      }
      offset += n;
      if (g !== p.g) g.dispose();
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

  // per-type templates (built once)
  var TPL = {}, wheelGeoCache = {};
  var DARK = [0.06, 0.06, 0.07], GREY = [0.2, 0.21, 0.23], CHROME = [0.85, 0.87, 0.9], INT = [0.13, 0.12, 0.12], ALLOY = [0.6, 0.62, 0.66], CREAM = [0.9, 0.86, 0.76];
  const isLow = () => Game.settings?.quality === 'low';

  function latheOut(prof, segs) { // lathe around Y with faces pointing away from the axis
    const pts = prof.map(([x, y]) => new THREE.Vector2(x, y));
    var g = new THREE.LatheGeometry(pts, segs);
    g.computeVertexNormals();
    var pa = g.attributes.position.array, na = g.attributes.normal.array, best = -1, bi = 0, i;
    for (i = 0; i < pa.length; i += 3) {
      var r = pa[i] * pa[i] + pa[i + 2] * pa[i + 2];
      if (r > best) {
        best = r;
        bi = i;
      }
    }
    if (na[bi] * pa[bi] + na[bi + 2] * pa[bi + 2] < 0) {
      g.dispose();
      g = new THREE.LatheGeometry(pts.slice().reverse(), segs);
    }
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
      var lip = new THREE.RingGeometry(ri * 0.8, ri * 1.0, seg).rotateY(s * PI / 2);
      parts.push({ g: lip, m: mat4(s * h * 0.74, 0, 0), col: CHROME });
      var disc = new THREE.CylinderGeometry(ri * 0.8, ri * 0.8, 0.03, seg).rotateZ(PI / 2);
      parts.push({ g: disc, m: mat4(s * h * 0.3, 0, 0), col: [0.13, 0.13, 0.14] });
      for (i = 0; i < spokes; i++) {
        var a = i / spokes * PI * 2;
        parts.push({ g: new THREE.BoxGeometry(0.035, ri * 0.74, ri * 0.16), m: mat4(s * h * 0.7, cos(a) * ri * 0.5, sin(a) * ri * 0.5, a, 0, 0), col: ALLOY });
      }
      var hub = new THREE.CylinderGeometry(ri * 0.2, ri * 0.26, 0.05, 10).rotateZ(-s * PI / 2);
      parts.push({ g: hub, m: mat4(s * h * 0.74, 0, 0), col: CHROME });
    }
    return (wheelGeoCache[k] = mergeParts(parts, true).geo);
  }
  // cheap static wheels baked into the trim mesh for far LOD
  function farWheelParts(slots, wr, tw, out) {
    const tire = new THREE.CylinderGeometry(wr, wr, tw, 10).rotateZ(PI / 2);
    const rim = new THREE.CylinderGeometry(wr * .62, wr * .62, tw + .012, 8).rotateZ(PI / 2);
    const start = out.length;
    for (const { x, y, z, dual } of slots) {
      const positions = dual ? [x, x - Math.sign(x) * .34] : [x];
      for (const px of positions) {
        const m = mat4(px, y, z);
        out.push({ g: tire, m, col: [.05, .05, .055] }, { g: rim, m, col: ALLOY });
      }
    }
    out[start].name = 'farW0';
  }
  function coneGeo(srcs) {
    const cp = [], cc = [], seg = 10, len = 15, rad = 3.2;
    for (const [ax, ay, az] of srcs) {
      for (let i = 0; i < seg; i++) {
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

  function boxPart(w, h, l, x, y, z, extra, segments) {
    return Object.assign(box(w,h,l,x,y,z,segments), extra);
  }
  function beamPart(x,y,z,x1,y1,z1,width,extra) {
    return Object.assign(beam(x,y,z,x1,y1,z1,width), extra);
  }
  // ---------- v8.4 helpers: extra detail for the new car profiles, ATV and jet-ski templates ----------
  var RED = [0.82, 0.08, 0.08], AMBER = [1, 0.8, 0.25], WHITE = [0.93, 0.93, 0.94], BLACKC = [0.04, 0.04, 0.05];
  function ellP(rx, ry, rz, x, y, z, extra) {
    var low = isLow(), g = new THREE.SphereGeometry(1, low ? 8 : 14, low ? 6 : 10); g.scale(rx, ry, rz);
    var p = { g: g, m: mat4(x, y, z) }; if (extra) for (var k in extra) p[k] = extra[k];
    return p;
  }
  function addExtras(P, type, s, trimP, bodyP, lampP, X) {
    var hw = X.hw, W = X.W, L = X.L, belt = X.belt, roofY = X.roofY, cabZc = X.cabZc, sg, i, z;
    if (P.sign) trimP.push(boxPart(0.5, 0.05, 0.2, 0, roofY + 0.025, cabZc, { col: DARK }));
    if (P.checker) for (sg = -1; sg <= 1; sg += 2) for (i = 0; i < 10; i++) for (var r = 0; r < 2; r++)
      trimP.push(boxPart(0.02, 0.07, 0.25, sg * (hw + 0.007), 0.66 + r * 0.07, -1.1 + i * 0.25, { col: ((i + r) & 1) ? BLACKC : WHITE }));
    if (P.chrome) for (sg = -1; sg <= 1; sg += 2) trimP.push(boxPart(0.025, 0.03, L * 0.78, sg * (hw + 0.01), 0.58, 0, { col: CHROME }));
    if (P.longSeats) for (i = 0; i < P.longSeats.length; i++) for (sg = -1; sg <= 1; sg += 2) {
      trimP.push(boxPart(0.3, 0.13, 0.85, sg * hw * 0.68, belt - 0.2, P.longSeats[i], { col: [0.7, 0.65, 0.55] }));
      trimP.push(boxPart(0.1, 0.34, 0.85, sg * hw * 0.84, belt - 0.0, P.longSeats[i], { col: [0.7, 0.65, 0.55] }));
    }
    if (P.bed) {
      var b0 = P.bed[0], b1 = P.bed[1], bl = b1 - b0, bc = (b0 + b1) / 2, fy = P.bed[2];
      for (sg = -1; sg <= 1; sg += 2) {
        bodyP.push(boxPart(0.08, 0.34, bl + 0.1, sg * (hw - 0.05), fy + 0.17, bc));
        trimP.push(boxPart(0.1, 0.025, bl + 0.12, sg * (hw - 0.05), fy + 0.35, bc, { col: CHROME }));
      }
      trimP.push(boxPart(W * 0.92, 0.025, 0.1, 0, fy + 0.33, b0 - 0.07, { col: CHROME }));
      for (i = 0; i < 6; i++) trimP.push(boxPart(W * 0.8, 0.012, 0.07, 0, fy + 0.012, b0 + 0.2 + i * (bl - 0.4) / 5, { col: DARK }));
      trimP.push(boxPart(0.3, 0.05, 0.03, 0, fy + 0.2, b0 - 0.1, { col: CHROME }));
      if (P.rollbar) {
        for (sg = -1; sg <= 1; sg += 2) trimP.push(beamPart(sg * hw * 0.72, fy, b1 - 0.1, sg * hw * 0.72, fy + 0.75, b1 - 0.1, 0.05, { col: DARK }));
        trimP.push(beamPart(hw * 0.72, fy + 0.75, b1 - 0.1, -hw * 0.72, fy + 0.75, b1 - 0.1, 0.05, { col: DARK }));
        for (i = -1; i <= 1; i += 2) trimP.push(boxPart(0.14, 0.1, 0.1, i * 0.4, fy + 0.82, b1 - 0.1, { col: [1, 0.95, 0.7] }));
      }
    }
    if (P.amb) {
      for (sg = -1; sg <= 1; sg += 2) {
        var xs = sg * (X.cabW / 2 + 0.012);
        trimP.push(boxPart(0.03, 0.2, 2.6, xs, 1.62, -1.35, { col: RED }));
        trimP.push(boxPart(0.03, 0.74, 0.22, xs, 2.0, -1.45, { col: RED }));
        trimP.push(boxPart(0.03, 0.22, 0.74, xs, 2.0, -1.45, { col: RED }));
      }
      trimP.push(boxPart(0.03, 0.74, 0.22, 0, 1.95, -L / 2 - 0.02, { col: RED }));
      trimP.push(boxPart(0.74, 0.22, 0.03, 0, 1.95, -L / 2 - 0.02, { col: RED }));
      trimP.push(boxPart(0.02, 1.0, 0.02, 0, 1.85, -L / 2 - 0.02, { col: DARK }));
      trimP.push(boxPart(1.0, 0.07, 0.3, 0, roofY + 0.04, 0.35, { col: DARK }));
    }
    if (P.cone) {
      var low = isLow();
      var cg = new THREE.ConeGeometry(0.42, 1.0, low ? 8 : 12); cg.rotateX(PI);
      trimP.push({ g: cg, m: mat4(0, roofY + 0.55, -0.3), col: [0.85, 0.62, 0.3] });
      trimP.push(ellP(0.5, 0.42, 0.5, 0, roofY + 1.2, -0.3, { col: [1, 0.68, 0.8] }));
      trimP.push(ellP(0.36, 0.3, 0.36, 0, roofY + 1.55, -0.3, { col: [0.98, 0.95, 0.85] }));
      trimP.push(ellP(0.1, 0.1, 0.1, 0, roofY + 1.82, -0.3, { col: [0.8, 0.05, 0.1] }));
      for (i = 0; i < 6; i++) trimP.push(boxPart(0.04, 0.8, 0.04, 0, roofY + 0.55, -0.3, { col: [0.7, 0.5, 0.25], m: mat4(0, roofY + 0.55, -0.3, 0, i * PI / 6, 0) }));
      // serving window on the kerb side with a striped awning
      trimP.push(boxPart(0.03, 0.62, 1.3, -(hw + 0.012), 1.78, -0.7, { col: [0.1, 0.13, 0.17] }));
      for (i = 0; i < 6; i++) trimP.push(boxPart(0.35, 0.05, 0.22, -(hw + 0.17), 2.15 - i * 0.015, -1.25 + i * 0.22, { col: (i & 1) ? WHITE : [0.9, 0.3, 0.45] }));
      trimP.push(boxPart(0.06, 0.04, 1.4, -(hw + 0.03), 1.45, -0.7, { col: CHROME }));
    }
    if (P.aero) {
      trimP.push(boxPart(W * 0.92, 0.035, 0.36, 0, 0.17, L / 2 + 0.05, { col: DARK }));
      for (sg = -1; sg <= 1; sg += 2) {
        trimP.push(boxPart(0.04, 0.17, 0.62, sg * (hw + 0.005), 0.46, -0.25, { col: DARK }));
        trimP.push(boxPart(0.04, 0.08, 0.5, sg * (hw + 0.005), 0.56, 1.1, { col: DARK }));
        trimP.push(boxPart(0.04, 0.2, 0.05, sg * (hw * 0.55), 0.62, -L / 2 + 0.06, { col: DARK }));
      }
      trimP.push(boxPart(W * 0.7, 0.07, 0.32, 0, 0.22, -L / 2 + 0.04, { col: DARK }));
      trimP.push(boxPart(0.5, 0.012, 0.22, 0, 0.7, 1.45, { col: DARK }));
    }
    if (P.monster) {
      var wzM = L * 0.31;
      for (i = -1; i <= 1; i += 2) {
        z = i * wzM;
        trimP.push(boxPart(W - 0.55, 0.22, 0.24, 0, s.wr, z, { col: GREY }));
        for (sg = -1; sg <= 1; sg += 2) {
          trimP.push(beamPart(sg * 0.8, s.wr, z, sg * 0.8, 1.62, z, 0.13, { col: [0.9, 0.7, 0.1] }));
          trimP.push(beamPart(sg * 0.55, s.wr, z, sg * 0.55, 1.45, z - i * 0.2, 0.08, { col: CHROME }));
        }
      }
      for (sg = -1; sg <= 1; sg += 2) trimP.push(boxPart(0.13, 1.2, 0.13, sg * (hw * 0.62), 2.7, -0.95, { col: CHROME }));
      trimP.push(boxPart(W * 0.9, 0.3, 0.22, 0, 1.18, L / 2 + 0.18, { col: CHROME }));
      trimP.push(boxPart(W * 0.9, 0.08, 0.26, 0, 1.4, L / 2 + 0.17, { col: DARK }));
      trimP.push(boxPart(1.5, 0.18, 0.22, 0, roofY + 0.1, 0.5, { col: DARK }));
      for (i = -1; i <= 1; i += 2) { trimP.push(boxPart(0.3, 0.16, 0.1, i * 0.5, roofY + 0.1, 0.62, { col: [1, 0.95, 0.7] })); trimP.push(boxPart(0.3, 0.16, 0.1, i * 0.1, roofY + 0.1, 0.62, { col: [1, 0.95, 0.7] })); }
    }
    if (P.busSign) lampP.push(boxPart(1.5, 0.2, 0.05, 0, roofY - 0.28, X.f0[0] + 0.04, { name: 'sign' }));
    if (P.pillars) for (i = 0; i < P.pillars.length; i++) for (sg = -1; sg <= 1; sg += 2)
      bodyP.push(boxPart(0.07, roofY - belt - 0.05, 0.1, sg * (X.cabW / 2 + 0.012), (belt + roofY) / 2, P.pillars[i]));
    if (P.seats) {
      for (i = 0; i < P.seats.length; i++) for (sg = -1; sg <= 1; sg += 2) {
        trimP.push(boxPart(0.8, 0.12, 0.45, sg * 0.62, belt + 0.28, P.seats[i], { col: [0.12, 0.25, 0.5] }));
        trimP.push(boxPart(0.8, 0.5, 0.1, sg * 0.62, belt + 0.6, P.seats[i] - 0.2, { col: [0.12, 0.25, 0.5] }));
      }
      for (sg = -1; sg <= 1; sg += 2) trimP.push(beamPart(sg * 0.2, roofY - 0.3, -4.2, sg * 0.2, roofY - 0.3, 3.2, 0.04, { col: CHROME }));
      trimP.push(boxPart(0.04, 1.75, 1.15, -(X.cabW / 2 + 0.014), belt + 0.9, 3.0, { col: [0.2, 0.32, 0.4] }));
      trimP.push(boxPart(0.05, 1.8, 0.05, -(X.cabW / 2 + 0.02), belt + 0.9, 2.4, { col: CHROME }));
      trimP.push(boxPart(0.05, 1.8, 0.05, -(X.cabW / 2 + 0.02), belt + 0.9, 3.6, { col: CHROME }));
    }
    if (P.roofUnits) for (i = 0; i < P.roofUnits.length; i++) trimP.push(boxPart(1.2, 0.25, P.roofUnits[i][1], 0, roofY + 0.12, P.roofUnits[i][0], { col: GREY }));
    if (P.bigBumper && !P.monster) trimP.push(boxPart(W * 0.96, 0.12, 0.12, 0, 0.3, L / 2 + 0.2, { col: DARK }));
  }
  // lofted trim for the sit-on-top rider shared by ATV and jet-ski (all coordinates local to the template)
  function riderParts(out, o) { // o: {seatZ, seatY, bar:[y,z], track, shortsCol, topCol, helmet}
    var sg, JK = o.topCol, JN = o.shortsCol, SK = o.skin || [0.82, 0.62, 0.48], GL = [0.05, 0.05, 0.05];
    out.push({ g: new THREE.BoxGeometry(0.4, 0.54, 0.25), m: mat4(0, o.seatY + 0.5, o.seatZ + 0.08, 0.28, 0, 0), col: JK });
    out.push(boxPart(0.36, 0.17, 0.3, 0, o.seatY + 0.14, o.seatZ, { col: JN }));
    out.push(ellP(0.15, 0.16, 0.17, 0, o.seatY + 0.98, o.seatZ + 0.24, { col: o.helmet || SK }));
    if (o.helmet) out.push(boxPart(0.2, 0.07, 0.05, 0, o.seatY + 0.98, o.seatZ + 0.4, { col: [0.03, 0.03, 0.05] }));
    for (sg = -1; sg <= 1; sg += 2) {
      out.push(beamPart(sg * 0.2, o.seatY + 0.74, o.seatZ + 0.12, sg * 0.3, o.seatY + 0.46, o.seatZ + 0.48, 0.1, { col: JK }));
      out.push(beamPart(sg * 0.3, o.seatY + 0.46, o.seatZ + 0.48, sg * 0.33, o.bar[0], o.bar[1] - 0.02, 0.08, { col: SK }));
      out.push(boxPart(0.09, 0.09, 0.1, sg * 0.33, o.bar[0], o.bar[1], { col: GL }));
      out.push(beamPart(sg * 0.13, o.seatY + 0.1, o.seatZ, sg * 0.27, o.seatY + 0.14, o.seatZ + 0.42, 0.14, { col: JN }));
      out.push(beamPart(sg * 0.27, o.seatY + 0.14, o.seatZ + 0.42, sg * o.track, o.footY + 0.1, o.footZ, 0.11, { col: o.legCol || JN }));
      out.push(boxPart(0.11, 0.1, 0.24, sg * o.track, o.footY, o.footZ + 0.04, { col: [0.08, 0.06, 0.05] }));
    }
  }

  function templateAtv(type) {
    var s = SPECS[type], wr = s.wr, i, sg, tw = 0.34;
    var bodyP = [], trimP = [], lampP = [], riderP = [], steerP = [];
    var tx = 0.56, zf = 0.8, zr = -0.78;
    for (sg = -1; sg <= 1; sg += 2) {
      bodyP.push({ g: extrudeSide([[-0.44, 0.02], [0.44, 0.02], [0.5, 0.1], [0.3, 0.2], [-0.32, 0.2], [-0.48, 0.1]], 0.36, 0.04, 1), m: mat4(sg * tx, 0.82, zf) });
      bodyP.push({ g: extrudeSide([[-0.46, 0.02], [0.44, 0.02], [0.42, 0.12], [-0.3, 0.22], [-0.5, 0.12]], 0.38, 0.04, 1), m: mat4(sg * tx, 0.84, zr) });
    }
    bodyP.push({ g: extrudeSide([[-0.15, 0.56], [0.2, 0.52], [0.72, 0.64], [0.78, 0.82], [0.42, 1.0], [0.0, 0.96], [-0.15, 0.8]], 0.58, 0.07, 1) });
    bodyP.push({ g: extrudeSide([[-0.95, 0.56], [-0.3, 0.54], [-0.3, 0.8], [-0.9, 0.76]], 0.62, 0.05, 1) });
    bodyP.push({ g: extrudeSide([[-0.82, 0.78], [-0.02, 0.84], [-0.02, 0.96], [-0.8, 0.9]], 0.46, 0.05, 1), tone: 1 });
    trimP.push(boxPart(0.5, 0.18, 1.4, 0, 0.5, 0.0, { col: DARK }));
    trimP.push(boxPart(0.52, 0.04, 0.46, 0, 0.74, 1.0, { col: GREY }));
    trimP.push(boxPart(0.54, 0.04, 0.5, 0, 0.9, -1.0, { col: GREY }));
    for (sg = -1; sg <= 1; sg += 2) {
      trimP.push(beamPart(sg * 0.4, 0.5, zf, sg * (tx - 0.1), wr, zf, 0.07, { col: GREY }));
      trimP.push(beamPart(sg * 0.4, 0.5, zr, sg * (tx - 0.1), wr, zr, 0.07, { col: GREY }));
      trimP.push(boxPart(0.2, 0.04, 0.7, sg * 0.4, 0.44, -0.02, { col: DARK }));
      trimP.push(boxPart(0.05, 0.05, 0.4, sg * 0.28, 0.9, 1.0, { col: DARK }));
    }
    trimP.push(boxPart(0.7, 0.07, 0.07, 0, wr, zf, { col: GREY })); trimP.push(boxPart(0.7, 0.07, 0.07, 0, wr, zr, { col: GREY }));
    var can = new THREE.CylinderGeometry(0.075, 0.06, 0.55, 8); can.rotateX(PI / 2);
    trimP.push({ g: can, m: mat4(0.28, 0.58, -0.98, 0.1, 0, 0), col: CHROME });
    // handlebars (rotate with the steering)
    steerP.push(beamPart(0, 0, 0, 0, 0.26, 0.05, 0.06, { col: DARK }));
    steerP.push(boxPart(0.74, 0.04, 0.05, 0, 0.27, 0.06, { col: DARK }));
    for (sg = -1; sg <= 1; sg += 2) { steerP.push(boxPart(0.12, 0.05, 0.05, sg * 0.36, 0.27, 0.06, { col: [0.02, 0.02, 0.02] })); steerP.push(boxPart(0.02, 0.1, 0.08, sg * 0.3, 0.3, 0.1, { col: CHROME })); }
    steerP.push(boxPart(0.16, 0.06, 0.1, 0, 0.14, 0.14, { col: GREY }));
    lampP.push(boxPart(0.18, 0.12, 0.07, 0.2, 0.86, zf + 0.5, { name: 'hl' }));
    lampP.push(boxPart(0.18, 0.12, 0.07, -0.2, 0.86, zf + 0.5, { name: 'hr' }));
    lampP.push(boxPart(0.16, 0.08, 0.05, 0.18, 0.86, zr - 0.4, { name: 'tl' }));
    lampP.push(boxPart(0.16, 0.08, 0.05, -0.18, 0.86, zr - 0.4, { name: 'tr' }));
    var pg = new THREE.PlaneGeometry(0.28, 0.16); pg.rotateY(PI);
    riderParts(riderP, { seatZ: -0.42, seatY: 0.86, bar: [1.2, 0.63], track: 0.37, footY: 0.46, footZ: -0.14, topCol: [0.85, 0.38, 0.08], shortsCol: [0.12, 0.16, 0.28], helmet: [0.92, 0.92, 0.95] });
    var slots = [];
    for (sg = -1; sg <= 1; sg += 2) { slots.push({ x: sg * tx, y: wr, z: zf, front: true }); slots.push({ x: sg * tx, y: wr, z: zr, front: false }); }
    farWheelParts(slots, wr, tw, trimP);
    var T = { spec: s, prof: { spokes: 6 }, hoodPivot: null, belt: 0.9, roofY: 1.1, cabZ: 0, hx: 0.2, wheels: slots, wheelGeo: wheelGeo(wr, 6, tw), atv: true,
      glow: [[0.2, 0.86, zf + 0.55, 0], [-0.2, 0.86, zf + 0.55, 0], [0.18, 0.86, zr - 0.45, 1], [-0.18, 0.86, zr - 0.45, 1]] };
    finishLamps(T, lampP, [{ g: pg, m: mat4(0, 0.7, zr - 0.49) }]);
    T.steer = { geo: mergeParts(steerP).geo, pos: [0, 0.95, 0.42] };
    T.rider = mergeParts(riderP).geo;
    return finishModel(T, bodyP, trimP, null, null, [[0.2, 0.86, zf + 0.5], [-0.2, 0.86, zf + 0.5]]);
  }

  function templateJetski(type) {
    var s = SPECS[type], i, sg;
    var bodyP = [], trimP = [], lampP = [], riderP = [], steerP = [], glassP = [];
    bodyP.push(ellP(0.6, 0.32, 1.52, 0, 0.2, 0, { tone: function (x, y) { return y < 0.0 ? 5 : (y > 0.38 ? 6 : 0); } }));
    bodyP.push(ellP(0.5, 0.2, 1.1, 0, 0.42, -0.2, { tone: 6 }));
    bodyP.push(ellP(0.44, 0.3, 0.78, 0, 0.55, 0.62));
    bodyP.push(ellP(0.24, 0.2, 0.42, 0, 0.3, 1.32));
    trimP.push(ellP(0.2, 0.1, 0.55, 0, 0.64, -0.5, { col: [0.05, 0.05, 0.06] }));
    trimP.push(ellP(0.4, 0.08, 0.34, 0, 0.5, -1.22, { col: [0.05, 0.05, 0.06] }));
    for (sg = -1; sg <= 1; sg += 2) {
      trimP.push(boxPart(0.24, 0.04, 1.2, sg * 0.56, 0.34, -0.45, { col: [0.07, 0.07, 0.08] }));
      trimP.push(boxPart(0.04, 0.06, 0.9, sg * 0.44, 0.38, 0.15, { col: CHROME }));
    }
    var nz = new THREE.CylinderGeometry(0.17, 0.13, 0.3, 10); nz.rotateX(PI / 2);
    trimP.push({ g: nz, m: mat4(0, 0.18, -1.55), col: GREY });
    trimP.push({ g: new THREE.TorusGeometry(0.15, 0.025, 5, 10), m: mat4(0, 0.18, -1.7), col: CHROME });
    trimP.push(beamPart(0.15, 0.55, -1.4, -0.15, 0.55, -1.4, 0.04, { col: CHROME }));
    glassP.push({ g: extrudeSide([[0.45, 0.8], [0.7, 0.8], [0.5, 1.02], [0.44, 1.0]], 0.4, 0.01, 1), col: [0.12, 0.16, 0.2] });
    steerP.push(beamPart(0, 0, 0, 0, 0.18, 0.03, 0.06, { col: DARK }));
    steerP.push(boxPart(0.62, 0.04, 0.05, 0, 0.2, 0.04, { col: DARK }));
    for (sg = -1; sg <= 1; sg += 2) { steerP.push(boxPart(0.12, 0.05, 0.05, sg * 0.34, 0.2, 0.04, { col: [0.02, 0.02, 0.02] })); steerP.push(boxPart(0.03, 0.06, 0.07, sg * 0.26, 0.24, 0.06, { col: CHROME })); }
    steerP.push(boxPart(0.18, 0.05, 0.1, 0, 0.09, 0.1, { col: GREY }));
    lampP.push(boxPart(0.22, 0.09, 0.06, 0, 0.62, 1.38, { name: 'hl' }));
    lampP.push(boxPart(0.2, 0.08, 0.06, 0, 0.6, -1.52, { name: 'tl' }));
    riderParts(riderP, { seatZ: -0.5, seatY: 0.62, bar: [0.98, 0.34], track: 0.5, footY: 0.4, footZ: -0.4, topCol: [0.95, 0.5, 0.08], shortsCol: [0.1, 0.3, 0.55], legCol: [0.84, 0.64, 0.5] });
    var T = { spec: s, prof: {}, hoodPivot: null, belt: 0.6, roofY: 1.0, cabZ: 0, hx: 0, wheels: [], wheelGeo: null, boat: true,
      glow: [[0, 0.7, 1.45, 0], [0, 0.62, -1.6, 1]] };
    finishLamps(T, lampP, []);
    T.steer = { geo: mergeParts(steerP).geo, pos: [0, 0.78, 0.36] };
    T.rider = mergeParts(riderP).geo;
    return finishModel(T, bodyP, trimP, glassP, null, [[0, 0.62, 1.4]]);
  }

  // ---- player helicopter (v8.4): painted cabin, glass canopy, tail boom + fin, skids; main / tail rotors spin as separate groups
  function templateHeli(type) {
    var s = SPECS[type], i, sg;
    var bodyP = [], trimP = [], lampP = [], glassP = [], rotP = [], tailP = [];
    var GL = [0.1, 0.14, 0.2];
    bodyP.push(ellP(1.05, 0.92, 2.05, 0, 1.2, 0.35, { tone: function (x, y) { return y < 0.65 ? 1 : 0; } }));
    bodyP.push(ellP(0.62, 0.5, 1.4, 0, 1.55, -0.55, { tone: 0 }));
    bodyP.push(beamPart(0, 1.5, -1.5, 0, 1.62, -4.5, 0.42, { tone: 0 }));
    bodyP.push(beamPart(0, 1.5, -1.6, 0, 1.6, -3.0, 0.55, { tone: 0 }));
    bodyP.push(boxPart(0.09, 1.05, 0.85, 0, 2.15, -4.55, { tone: 0 }));
    bodyP.push(boxPart(1.7, 0.07, 0.5, 0, 1.68, -4.1, { tone: 0 }));
    bodyP.push(boxPart(0.12, 0.5, 0.6, 0, 1.15, -4.6, { tone: 1 }));
    glassP.push({ g: (function () { var g = new THREE.SphereGeometry(1, isLow() ? 8 : 14, isLow() ? 6 : 10); g.scale(0.96, 0.7, 1.0); return g; })(), m: mat4(0, 1.45, 1.25), col: GL });
    for (sg = -1; sg <= 1; sg += 2) glassP.push({ g: new THREE.BoxGeometry(0.05, 0.55, 1.15), m: mat4(sg * 0.99, 1.45, 0.25), col: GL });
    // seats, console, dash, mast, gearbox, engine cowl, exhaust
    for (sg = -1; sg <= 1; sg += 2) {
      trimP.push(boxPart(0.5, 0.14, 0.5, sg * 0.4, 0.78, 0.55, { col: INT }));
      trimP.push({ g: new THREE.BoxGeometry(0.5, 0.6, 0.12), m: mat4(sg * 0.4, 1.12, 0.25, -0.15, 0, 0), col: INT });
      trimP.push(boxPart(0.5, 0.1, 0.9, sg * 0.4, 0.66, -0.6, { col: GREY }));
    }
    trimP.push(boxPart(1.5, 0.2, 0.4, 0, 1.12, 1.55, { col: DARK }));
    trimP.push({ g: new THREE.TorusGeometry(0.17, 0.02, 5, 12), m: mat4(0.4, 1.0, 1.15, -0.7, 0, 0), col: DARK });
    trimP.push(boxPart(0.1, 0.5, 0.1, 0, 0.9, 1.25, { col: GREY }));
    var mast = new THREE.CylinderGeometry(0.09, 0.14, 0.75, 8);
    trimP.push({ g: mast, m: mat4(0, 2.35, 0.2), col: CHROME });
    trimP.push(boxPart(0.6, 0.35, 0.8, 0, 2.15, -0.35, { col: GREY }));
    var ex = new THREE.CylinderGeometry(0.08, 0.1, 0.5, 8); ex.rotateX(PI / 2);
    trimP.push({ g: ex, m: mat4(0.25, 2.0, -1.2), col: CHROME });
    // skids
    for (sg = -1; sg <= 1; sg += 2) {
      trimP.push(boxPart(0.11, 0.1, 3.6, sg * 1.05, 0.16, 0.2, { col: GREY }));
      trimP.push(beamPart(sg * 1.05, 0.2, 1.7, sg * 1.02, 0.12, 2.2, 0.1, { col: GREY }));
      trimP.push(beamPart(sg * 1.05, 0.16, 1.0, sg * 0.75, 0.75, 1.0, 0.09, { col: GREY }));
      trimP.push(beamPart(sg * 1.05, 0.16, -0.7, sg * 0.75, 0.75, -0.7, 0.09, { col: GREY }));
    }
    trimP.push(boxPart(0.3, 0.12, 0.12, 0, 0.55, 1.95, { col: [0.9, 0.9, 0.7] }));
    // main rotor: two blades + hub (spins about Y); tail rotor: two blades (spins about X)
    for (i = 0; i < 2; i++) {
      rotP.push({ g: new THREE.BoxGeometry(5.4, 0.045, 0.32), m: mat4(0, 0, 0, 0, i * PI / 2, 0), col: [0.08, 0.08, 0.09] });
      rotP.push({ g: new THREE.BoxGeometry(0.55, 0.05, 0.34), m: mat4(0, 0, 0, 0, i * PI / 2, 0), col: [0.9, 0.7, 0.1] });
    }
    rotP.push(boxPart(0.3, 0.2, 0.3, 0, 0, 0, { col: GREY }));
    for (i = 0; i < 2; i++) tailP.push({ g: new THREE.BoxGeometry(0.04, 1.5, 0.12), m: mat4(0, 0, 0, i * PI / 2, 0, 0), col: [0.08, 0.08, 0.09] });
    tailP.push(boxPart(0.1, 0.16, 0.16, 0, 0, 0, { col: GREY }));
    lampP.push(boxPart(0.3, 0.14, 0.08, 0.55, 0.9, 2.2, { name: 'hl' }));
    lampP.push(boxPart(0.3, 0.14, 0.08, -0.55, 0.9, 2.2, { name: 'hr' }));
    lampP.push(boxPart(0.16, 0.1, 0.08, 0.15, 1.6, -4.95, { name: 'tl' }));
    lampP.push(boxPart(0.16, 0.1, 0.08, -0.15, 1.6, -4.95, { name: 'tr' }));
    lampP.push(boxPart(0.08, 0.08, 0.12, 1.07, 1.1, 0.3, { name: 'nl' }));
    lampP.push(boxPart(0.08, 0.08, 0.12, -1.07, 1.1, 0.3, { name: 'nr' }));
    lampP.push(boxPart(0.1, 0.1, 0.1, 0, 2.7, -4.55, { name: 'nw' }));
    var T = { spec: s, prof: {}, hoodPivot: null, belt: 1.0, roofY: 2.0, cabZ: 0, hx: 0.55, wheels: [], wheelGeo: null, heli: true,
      glow: [[0.55, 0.9, 2.3, 0], [-0.55, 0.9, 2.3, 0], [1.1, 1.1, 0.34, 6], [-1.1, 1.1, 0.34, 7], [0, 2.75, -4.55, 8]] };
    finishLamps(T, lampP, []);
    T.rotor = { geo: mergeParts(rotP).geo, pos: [0, 2.78, 0.2] };
    T.tailRotor = { geo: mergeParts(tailP).geo, pos: [0.2, 1.95, -4.62] };
    return finishModel(T, bodyP, trimP, glassP, null, [[0.55, 0.9, 2.2], [-0.55, 0.9, 2.2]]);
  }

  // ---- v8.6 fixed-wing aircraft. Shared geometry per type (TPL cache); wheels use the normal wheel machinery (nose wheel steers); LOD folds wheels into the trim range
  function gearLeg(trimP, x0, y0, z0, x1, y1, z1) { trimP.push(beamPart(x0, y0, z0, x1, y1, z1, 0.09, { col: GREY })); }
  function finishAir(T, bodyP, trimP, lampP, glassP, slots, wr, tw, glow, coneSrc) {
    farWheelParts(slots, wr, tw, trimP);
    finishLamps(T, lampP, []);
    T.wheels = slots; T.wheelGeo = wheelGeo(wr, 3, tw); T.glow = glow; T.air = true;
    return finishModel(T, bodyP, trimP, glassP, null, coneSrc);
  }
  function templatePlane(type) {
    var s = SPECS[type], i, sg, low = isLow(), wr = s.wr, tw = 0.16;
    var bodyP = [], trimP = [], lampP = [], glassP = [], rotP = [], GL = [0.1, 0.14, 0.2];
    // fuselage: painted top, black belly, tapered tail cone, white engine cowl
    bodyP.push(ellP(0.74, 0.8, 2.7, 0, 1.35, 0.25, { tone: function (x, y) { return y < 0.95 ? 1 : 0; } }));
    bodyP.push(ellP(0.46, 0.52, 2.5, 0, 1.52, -2.55, { tone: 0 }));
    bodyP.push(ellP(0.7, 0.7, 1.05, 0, 1.2, 2.9, { tone: 2 }));
    // high wing (white, painted tips) + tail plane + fin
    bodyP.push(boxPart(11, 0.14, 1.7, 0, 2.2, 0.5, { tone: function (x) { return Math.abs(x) > 4.3 ? 0 : 2; } }, [10, 1, 1]));
    bodyP.push(boxPart(3.8, 0.1, 1.1, 0, 1.75, -4.1, { tone: function (x) { return Math.abs(x) > 1.4 ? 0 : 2; } }, [4, 1, 1]));
    bodyP.push({ g: new THREE.BoxGeometry(0.1, 1.35, 1.3), m: mat4(0, 2.4, -4.3, -0.22, 0, 0), tone: 0 });
    bodyP.push(boxPart(0.1, 0.7, 0.5, 0, 2.15, -4.9, { tone: 2 }));
    glassP.push({ g: (function () { var g = new THREE.SphereGeometry(1, low ? 8 : 14, low ? 6 : 10); g.scale(0.68, 0.5, 1.3); return g; })(), m: mat4(0, 1.88, 0.6), col: GL });
    for (sg = -1; sg <= 1; sg += 2) glassP.push({ g: new THREE.BoxGeometry(0.05, 0.42, 1.2), m: mat4(sg * 0.72, 1.82, 0.4), col: GL });
    for (sg = -1; sg <= 1; sg += 2) {
      trimP.push(boxPart(0.45, 0.14, 0.45, sg * 0.34, 1.12, 0.8, { col: INT }));
      trimP.push({ g: new THREE.BoxGeometry(0.45, 0.55, 0.1), m: mat4(sg * 0.34, 1.4, 0.55, -0.15, 0, 0), col: INT });
      trimP.push(boxPart(0.08, 0.5, 0.08, sg * 0.34, 1.35, 1.35, { col: DARK })); // yoke
      if (!low) trimP.push(beamPart(sg * 0.5, 1.78, 0.5, sg * 3.3, 2.16, 0.5, 0.08, { col: GREY })); // wing struts
    }
    trimP.push(boxPart(1.2, 0.22, 0.3, 0, 1.55, 1.45, { col: DARK }));
    trimP.push(boxPart(0.3, 0.1, 0.1, 0, 0.7, 2.8, { col: [0.9, 0.9, 0.7] }));
    for (sg = -1; sg <= 1; sg += 2) trimP.push(boxPart(0.1, 0.1, 0.9, sg * 0.15, 1.15, 3.2, { col: CHROME })); // cowl louvres
    // landing gear (wheel slots: nose wheel steers) + tail skid
    var slots = [{ x: 0, y: wr, z: 2.5, front: true }, { x: 1.35, y: wr, z: 0.6, front: false }, { x: -1.35, y: wr, z: 0.6, front: false }];
    gearLeg(trimP, 0, 1.0, 2.4, 0, wr + 0.1, 2.5);
    for (sg = -1; sg <= 1; sg += 2) { gearLeg(trimP, sg * 0.5, 0.95, 0.55, sg * 1.35, wr + 0.1, 0.6); trimP.push(boxPart(0.3, 0.2, 0.9, sg * 1.35, wr * 0.9, 0.35, { col: GREY })); }
    trimP.push(boxPart(0.1, 0.12, 0.5, 0, 0.9, -4.5, { col: GREY }));
    // propeller (spins about Z): blade bar + hub + spinner; separate group
    rotP.push(boxPart(0.17, 2.3, 0.05, 0, 0, 0, { col: [0.07, 0.07, 0.08] }));
    rotP.push(boxPart(0.17, 0.45, 0.06, 0, 1.0, 0.0, { col: [0.9, 0.7, 0.1] }));
    rotP.push(boxPart(0.17, 0.45, 0.06, 0, -1.0, 0.0, { col: [0.9, 0.7, 0.1] }));
    var spin = new THREE.ConeGeometry(0.24, 0.55, 10); spin.rotateX(PI / 2);
    rotP.push({ g: spin, m: mat4(0, 0, 0.3), col: CHROME });
    lampP.push(boxPart(0.22, 0.1, 0.06, 2.6, 2.12, 1.38, { name: 'hl' }));
    lampP.push(boxPart(0.22, 0.1, 0.06, -2.6, 2.12, 1.38, { name: 'hr' }));
    lampP.push(boxPart(0.14, 0.1, 0.06, 0.2, 1.72, -4.7, { name: 'tl' }));
    lampP.push(boxPart(0.14, 0.1, 0.06, -0.2, 1.72, -4.7, { name: 'tr' }));
    lampP.push(boxPart(0.1, 0.08, 0.14, 5.45, 2.2, 0.5, { name: 'nl' }));
    lampP.push(boxPart(0.1, 0.08, 0.14, -5.45, 2.2, 0.5, { name: 'nr' }));
    lampP.push(boxPart(0.1, 0.1, 0.1, 0, 3.12, -4.4, { name: 'nw' }));
    var T = { spec: s, prof: { spokes: 3 }, hoodPivot: null, belt: 1.0, roofY: 2.2, cabZ: 0, hx: 0.5, plane: true };
    finishAir(T, bodyP, trimP, lampP, glassP, slots, wr, tw,
      [[2.6, 2.12, 1.45, 0], [-2.6, 2.12, 1.45, 0], [0.2, 1.72, -4.75, 1], [-0.2, 1.72, -4.75, 1], [5.45, 2.2, 0.5, 6], [-5.45, 2.2, 0.5, 7], [0, 3.12, -4.4, 8]],
      [[2.6, 2.1, 1.4], [-2.6, 2.1, 1.4]]);
    T.rotor = { geo: mergeParts(rotP).geo, pos: [0, 1.2, 4.0], axis: 'z' };
    return T;
  }
  function templateJet(type) {
    const s = SPECS[type], wr = s.wr, low = isLow(), sides = low ? 12 : 24;
    const body = [], trim = [], lamps = [], glass = [];
    const graphite = [.15, .18, .21], steel = [.56, .59, .61], shadow = [.045, .052, .064];
    // Stitch successive closed sections. A zero-radius section closes a tip
    // without emitting collapsed triangles. All surfaces join the usual batches.
    function skin(parts, rings, paint, reverse = false, seams = []) {
      const vertices = [], lines = [];
      function triangle(dest, a, b, c) {
        if (a === b || b === c || a === c) return;
        if (reverse) dest.push(...a, ...c, ...b);
        else dest.push(...a, ...b, ...c);
      }
      for (let i = 1; i < rings.length; i++) {
        const a = rings[i - 1], b = rings[i];
        for (let j = 0; j < a.length; j++) {
          const dest = seams.includes(j) && i < rings.length - 1 ? lines : vertices;
          const k = (j + 1) % a.length;
          triangle(dest, a[j], a[k], b[k]);
          triangle(dest, a[j], b[k], b[j]);
        }
      }
      if (lines.length) {
        const line = new THREE.BufferGeometry();
        line.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
        body.push({ g: line, tone: 4 });
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
      parts.push(parts === body ? { g, tone: paint } : { g, col: paint });
    }
    // Station format: longitudinal position, centre height, half-width,
    // half-height, lateral offset and optional inlet rake.
    function loft(parts, stations, paint, n = sides) {
      skin(parts, stations.map(([z, y, w, h, x = 0, rake = 0]) => {
        if (!w) return Array(n).fill([x, y, z]);
        return Array.from({ length: n }, (_, j) => {
          const a = 2 * PI * j / n;
          return [x + w * cos(a), y + h * sin(a), z + rake * sin(a)];
        });
      }), paint);
    }
    loft(body, [
      [-5.49, 1.62, 0], [-5.23, 1.62, .42, .25], [-4.45, 1.66, .79, .45],
      [-3.3, 1.68, 1.04, .6], [-1.8, 1.69, 1.16, .73], [-.35, 1.7, 1.09, .8],
      [.55, 1.68, .91, .79], [1.45, 1.64, .73, .68], [2.6, 1.61, .67, .59],
      [3.55, 1.59, .59, .5], [4.36, 1.56, .49, .415], [4.4, 1.56, .485, .41],
      [5.18, 1.52, .34, .295], [5.84, 1.47, .18, .155], [6.17, 1.45, .074, .07], [6.3, 1.45, 0]
    ], (x, y, z) => z > 4.36 && z < 4.4 ? 1 : z > 4.4 ? 4 : 0);

    // A single shell with a recessed sill and two bows around the glazing.
    const canopy = [[.05, 2.25, 0], [.56, 2.24, .34, .32], [1.12, 2.22, .48, .55],
      [1.25, 2.21, .5, .585], [1.31, 2.21, .505, .59], [1.85, 2.18, .535, .66],
      [2.38, 2.15, .5, .63], [2.72, 2.12, .46, .56], [2.79, 2.12, .45, .54],
      [3.15, 2.09, .36, .39], [3.6, 2.03, .2, .18], [3.92, 1.99, 0]];
    loft(glass, canopy, (x, y) => y > 2.5 ? [.41, .64, .77] : [.12, .29, .38]);
    for (const i of [3, 7]) loft(trim, canopy.slice(i, i + 2).map(([z, y, w, h]) => [z, y, w + .012, h + .012]), graphite);
    trim.push(boxPart(.55, .24, .31, 0, 2.4, 1.61, {col: graphite}),
      boxPart(.34, .19, .24, 0, 2.6, 1.66, {col: INT}),
      boxPart(.49, .22, .34, 0, 2.29, 2.85, {col: graphite}));

    // Each span station specifies distance, height, leading/trailing
    // edges and thickness. Fold the same airfoil upright for the fins.
    function foil(side, stations, fin = false) {
      // The narrow strips starting at profile indices 4 and 8 form the hinge lines.
      const profile = low ? [[0, 0], [.22, 1], [.77, .46], [1, 0], [.4, -.67]] :
        [[0, 0], [.045, .58], [.22, 1], [.42, .93], [.76, .48], [.768, .46], [.96, .12],
          [1, 0], [.768, -.32], [.76, -.324], [.35, -.65], [.09, -.5]];
      const rings = stations.map(([x, y, lead, trail, h]) => profile.map(([u, v]) => {
        const z = lerp(lead, trail, u);
        return fin ? [side * (x + h * v), y, z] : [side * x, y + h * v, z];
      }));
      const last = stations[stations.length-1];
      const cap = [side * last[0], last[1], (last[2] + last[3])/2];
      rings.push(Array(profile.length).fill(cap));
      skin(body, rings, (x, y, z) => {
        if (fin) return y > 3.68 ? 4 : y > 3.54 ? 10 : y > 3.47 ? 2 : 0;
        return abs(x) > 5.16 ? 4 : abs(x) > 5.03 ? 10 : 0;
      }, fin ? side < 0 : side > 0, low ? [] : [4, 8]);
    }
    const legs = [[], [], []];
    function strut(index, a, b, r, col) {
      const start = new THREE.Vector3(...a), end = new THREE.Vector3(...b);
      const axis = end.clone().sub(start);
      const g = new THREE.CylinderGeometry(r, r, axis.length(), low ? 6 : 10);
      g.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(up, axis.normalize())));
      legs[index].push({g, m: mat4(...start.lerp(end, .5).toArray()), col});
    }

    const slots = [{x: 0, y: wr, z: 3.4, front: true, hinge: [0, 1.21, 3.16]}];
    strut(0, [0, 1.21, 3.16], [0, .78, 3.38], .086, steel);
    for (const d of [1, -1]) {
      foil(d, [[.39, 1.68, 2.24, -4.3, .49], [.69, 1.65, 1.84, -4.04, .415], [1.2, 1.61, 1.71, -3.78, .37],
        [1.65, 1.62, 1.5, -3.13, .245], [2.5, 1.6, .54, -2.97, .177],
        [4.2, 1.56, -1.2, -2.95, .107], [5.03, 1.53, -1.98, -3.03, .07],
        [5.16, 1.53, -2.1, -3.04, .062], [5.5, 1.52, -2.4, -3.06, .047]]);
      foil(d, [[.62, 1.57, -2.92, -5.34, .17], [1.25, 1.56, -3.35, -5.41, .126],
        [3.21, 1.4, -4.9, -5.72, .056], [3.34, 1.39, -5.06, -5.68, .04]]);
      foil(d, [[.92, 1.73, -1.89, -5.07, .17], [1.04, 2.22, -2.67, -5.1, .122],
        [1.39, 3.47, -4.01, -5.28, .067], [1.41, 3.54, -4.08, -5.29, .063],
        [1.45, 3.68, -4.22, -5.3, .058], [1.53, 3.96, -4.52, -5.31, .041]], true);

      const x = d * .66, mouth = [2.48, 1.43, .434, .4, d * 1.16, .21];
      loft(body, [[-5.12, 1.59, .601, .601, x], [-4.67, 1.59, .644, .638, d * .68],
        [-3.36, 1.57, .706, .71, d * .76], [-1.7, 1.54, .72, .734, d * .83],
        [.25, 1.49, .632, .651, d * .94], [1.52, 1.43, .553, .535, d * 1.084],
        [2.39, 1.43, .495, .467, d * 1.16, .21], [2.5, 1.43, .48, .451, d * 1.16, .21], mouth], 0);
      loft(trim, [mouth, [2.36, 1.43, .411, .39, d * 1.16, .21],
        [2.02, 1.44, .341, .32, d * 1.15], [2.02, 1.44, 0, 0, d * 1.15]], (a, b, z) => z>2.39?graphite: shadow);

      // Alternating titanium petals sweep into the dark inner liner.
      const petals = sides;
      loft(trim, [[-5.65, 1.59, 0, 0, x], [-5.48, 1.59, .115, .115, x], [-5.42, 1.59, .35, .35, x],
        [-5.8, 1.59, .375, .375, x], [-5.83, 1.59, .399, .399, x], [-6.09, 1.59, .412, .412, x], [-6.09, 1.59, .464, .464, x],
        [-5.57, 1.59, .585, .585, x], [-5.5, 1.59, .594, .594, x],
        [-5.23, 1.59, .602, .602, x], [-5.12, 1.59, .601, .601, x]], (a, b, z) => {
        const r = Math.hypot(a-x, b-1.59);
        if (z < -5.8 && z > -5.83) return steel;
        if (r < .42) return r < .3 ? shadow : [.27, .24, .23];
        if (z > -5.23 || z < -5.5 && z > -5.57) return steel;
        const odd = Math.floor(Math.atan2(b-1.59, a-x)*petals/(2 * PI)) & 1;
        return odd ? [.37, .37, .38] : [.48, .46, .43];
      }, petals);
      for (let i=1;i<canopy.length-2;i++) {
        const [z, y, w] = canopy[i], [z1, y1, w1] = canopy[i + 1];
        trim.push(beamPart(d * w, y, z, d * w1, y1, z1, .047, {col: graphite}));
      }
      if (!low) {
        // Seat rails, harness and instrument coaming beneath the glass.
        trim.push(beamPart(d * .207, 2.28, 1.72, d * .207, 2.59, 1.61, .052, {col: steel}),
          beamPart(d * .117, 2.52, 1.81, d * .18, 2.32, 1.84, .045, {col: [.74, .52, .22]}),
          beamPart(d * .31, 2.23, 2.66, d * .21, 2.45, 2.85, .06, {col: graphite}));
        // Flush spine vents aft of the cockpit.
        for (let i = 0; i < 4; i++) {
          const z = -.73 - .125 * i;
          trim.push({ g: new THREE.BoxGeometry(.25, .022, .048),
            m: mat4(d * .4, 2.435 + (z + .73)*.052, z, -.05, 0, -d * .26), col: graphite });
        }
      }
      // Slender wing stores and rails follow the new swept planform.
      trim.push(boxPart(.105, .36, 1.18, d * 3, 1.32, -1.25, {col: GREY}));
      loft(trim, [[-2.64, 1.08, 0, 0, d * 3], [-2.64, 1.08, .114, .114, d * 3],
        [-.24, 1.08, .114, .114, d * 3], [.04, 1.08, .077, .077, d * 3], [.24, 1.08, 0, 0, d * 3]],
        (a, b, z) => z>-.24?graphite: [.75, .77, .76], low?6: 10);
      if (!low) {
        for (const sign of [-1, 1]) {
          const root = d * 3;
          const edge = root + sign * .27;
          const a = [root, 1.08, -2.03], b = [root, 1.08, -2.59];
          const c = [edge, 1.08, -2.62], e = [edge, 1.08, -2.45];
          const g = new THREE.BufferGeometry();
          g.setAttribute('position', new THREE.Float32BufferAttribute(
            [...a, ...b, ...c, ...a, ...c, ...e, ...a, ...c, ...b, ...a, ...e, ...c], 3));
          trim.push({g, col: steel});
        }
      }
      const main = slots.length, hinge = [d * 1.3, 1.22, -.63];
      slots.push({x: d * 1.55, y: wr, z: -.9, front: false, hinge});
      strut(0, [0, .36, 3.4], [d * .137, .36, 3.4], .057, steel);
      strut(0, [d * .137, .36, 3.4], [d * .137, .79, 3.38], .036, steel);
      strut(0, [d * .137, .78, 3.38], [0, .82, 3.36], .042, steel);
      strut(main, hinge, [d * 1.31, .63, -.84], .102, steel);
      strut(main, [d * 1.28, .72, -.81], [d * 1.4, .36, -.9], .061, GREY);
      strut(main, [d * 1.4, .36, -.9], [d * 1.55, .36, -.9], .072, steel);
      strut(main, [d * 1.32, .6, -.84], [d * 1.25, 1.22, -1.62], .043, steel);
    }
    // Keep the landing lights on the nose skin, clear of the moving fork.
    const glow = [[.19, 1.115, 3.38, 0], [-.19, 1.115, 3.38, 0], [1.53, 3.91, -5.29, 1], [-1.53, 3.91, -5.29, 1],
      [5.49, 1.53, -2.58, 6], [-5.49, 1.53, -2.58, 7], [0, 2.28, -3.28, 8]];
    const lampNames = ['hl', 'hr', 'tl', 'tr', 'nl', 'nr', 'nw'];
    glow.forEach(([x, y, z], i) => lamps.push(boxPart(.094, .08, .09, x, y, z,
      { name: lampNames[i] })));
    const T = { spec: s, prof: {spokes: 3}, hoodPivot: null, belt: 1, roofY: 2.5, cabZ: 0, hx: .5, jet: true };
    // Static trim, deployed legs, then distant wheel proxies. Only show the
    // separate shared leg meshes while the hinges are actually in transit.
    legs.forEach((parts, i) => {
      slots[i].leg = mergeParts(parts).geo;
      trim.push(...parts);
    });
    legs[0][0].name = 'noseLeg';
    finishAir(T, body, trim, lamps, glass, slots, wr, .2, glow, [[.19, 1.115, 3.4], [-.19, 1.115, 3.4]]);
    T.gearCut = T.trim.ranges.noseLeg[0];
    return T;
  }

  function template(type, police) {
    const tk = type + (police && type === 'boat' ? '#police' : '') + (isLow() ? '#low' : '');
    if (TPL[tk]) return TPL[tk];
    if (SPECS[type].bike) return (TPL[tk] = templateBike(type));
    if (SPECS[type].atv) return (TPL[tk] = templateAtv(type));
    if (SPECS[type].heli) return (TPL[tk] = templateHeli(type));
    if (SPECS[type].plane) return (TPL[tk] = templatePlane(type));
    if (SPECS[type].jet) return (TPL[tk] = templateJet(type));
    if (SPECS[type].jetski) return (TPL[tk] = templateJetski(type));
    if (SPECS[type].boat) return (TPL[tk] = templateBoat(type, !!police));
    var s = SPECS[type], P = PROF[type], L = s.L, W = s.W, hw = W / 2, c = s.clear;
    var bodyP = [], hoodP = [], glassP = [], trimP = [], lampP = [], i, sg;
    var cab = P.cab, nC = cab.length;
    var belt = cab[1][1], roofY = cab[1][2], cabZc = (cab[1][0] + cab[nC - 2][0]) / 2;
    var isPolice = type === 'police', stripes = !!P.stripes, open = !!P.open, intC = P.intCol || INT, lightbar = isPolice || !!P.lightbar;
    // --- main body: extruded SIDE PROFILE (rounded roofline via corner cutting, bevelled edges)
    var HT = 0.05, BV = 0.085;
    var bRows = P.body, nB = bRows.length, zLastB = bRows[nB - 1][0];
    var topS = chaikin(bRows.map(function (r) { return [r[0], r[2]]; }), 2);
    var z0 = P.hood[0], zE = min(P.hood[1], zLastB);
    var y0 = profileY(topS, z0), yE = profileY(topS, zE);
    var bp = [[bRows[0][0], bRows[0][1]], [bRows[0][0], topS[0][1]]];
    for (i = 1; i < topS.length; i++) { var tp = topS[i]; if (tp[0] < z0 - 1e-3) bp.push([tp[0], tp[1]]); }
    bp.push([z0, y0], [z0, y0 - HT]);
    for (i = 0; i < topS.length; i++) { var tq = topS[i]; if (tq[0] > z0 + 1e-3 && tq[0] < zE - 1e-3) bp.push([tq[0], tq[1] - HT]); }
    bp.push([zE, yE - HT], [zE, bRows[nB - 1][1]]);
    for (i = nB - 2; i >= 0; i--) bp.push([bRows[i][0], bRows[i][1]]);
    bodyP.push({
      g: extrudeSide(bp, W, BV, stripes ? 10 : 1), tone: function (x, y, z) {
        if (open && abs(x) < hw * 0.9 && z > P.tub[0] - 0.08 && z < P.tub[1] + 0.06 && y > P.tubY - 0.06 && y < P.tubY + 0.28) return 7;
        if (stripes && y > P.stripeY && abs(x) < 0.2 * hw) return 1;
        if (P.band && abs(x) > hw * 0.9 && y > P.band[0] && y < P.band[1]) return P.band[2];
        if (P.bed && abs(x) < hw * 0.93 && z > P.bed[0] && z < P.bed[1] && y > P.bed[2] - 0.05) return 4;
        return 0;
      }
    });
    if (isPolice) for (sg = -1; sg <= 1; sg += 2) bodyP.push(boxPart(0.03, 0.44, 2.8, sg * (hw + 0.004), 0.64, -0.1, { tone: 1 }));
    if (P.cladding) for (sg = -1; sg <= 1; sg += 2) bodyP.push(boxPart(0.04, 0.26, L * 0.78, sg * (hw + 0.004), c + 0.13, 0, { tone: 4 }));
    // --- greenhouse: tinted glass cabin (separate mesh) + painted roof / pillars
    var cabW = W * (P.cabF || 0.82), sill = P.sill || 0, zF0 = cab[0][0], zF1 = cab[nC - 1][0];
    var zG0 = P.glassMinZ !== undefined ? P.glassMinZ : zF0;
    var GT = function (x, y, z) { var t = clamp((y - belt) / (roofY - belt + 0.01), 0, 1); return [0.1 + 0.1 * t, 0.13 + 0.12 * t, 0.17 + 0.17 * t]; };
    function cabTop(zA, zB) {
      var pts = [[zA, profileY(cab, zA, 2)]];
      for (var q = 0; q < nC; q++) if (cab[q][0] > zA + 1e-3 && cab[q][0] < zB - 1e-3) pts.push([cab[q][0], cab[q][2]]);
      pts.push([zB, profileY(cab, zB, 2)]);
      return pts;
    }
    var f0 = cab[nC - 1], f1 = cab[nC - 2], r0 = cab[0], r1 = cab[1], px = cabW / 2 - 0.01;
    var tubL = open ? P.tub[1] - P.tub[0] : 0, tubM = open ? (P.tub[1] + P.tub[0]) / 2 : 0;
    if (!open) {
      var topC = chaikin(cabTop(zG0, zF1), 2), gBase = belt + sill;
      var gp = [[zG0, gBase]].concat(topC, [[zF1, gBase]]);
      glassP.push({ g: extrudeSide(gp, cabW, 0.035, 1), col: GT });
      // roof panel following the top of the glass line
      var rsel = topC.filter(function (p) { return p[1] >= roofY - 0.07; });
      if (rsel.length > 1) {
        var rp = rsel.map(function (p) { return [p[0], p[1] + 0.02]; }).concat(rsel.slice().reverse().map(function (p) { return [p[0], p[1] - 0.05]; }));
        bodyP.push({ g: extrudeSide(rp, cabW + 0.05, 0.025, stripes ? 8 : 1), tone: function (x, y, z) { return (stripes && abs(x) < 0.23 * hw) ? 1 : 0; } });
      }
      if (P.glassMinZ !== undefined) { // solid painted rear shell (van box, truck cab back)
        var sp = [[zF0, belt - 0.1]].concat(chaikin(cabTop(zF0, zG0), 1), [[zG0, belt - 0.1]]);
        bodyP.push({ g: extrudeSide(sp, cabW, 0.04, 1) });
      }
      if (sill > 0) bodyP.push({ g: extrudeSide([[zF0, belt - 0.1], [zF1, belt - 0.1], [zF1, belt + sill], [zF0, belt + sill]], cabW, 0.04, 1) });
    } else {
      // open top: raked windscreen with chrome header, doors over the cockpit tub, folded soft-top
      var wz0 = f0[0], wz1 = f1[0], wy1 = f1[2];
      glassP.push({ g: extrudeSide([[wz0, belt], [wz0 + 0.08, belt + 0.02], [wz1 + 0.08, wy1 + 0.01], [wz1, wy1]], cabW, 0.01, 1), col: [0.12, 0.16, 0.2] });
      trimP.push(beamPart(px + 0.02, wy1 + 0.015, wz1 + 0.04, -px - 0.02, wy1 + 0.015, wz1 + 0.04, 0.04, { col: CHROME }));
      for (sg = -1; sg <= 1; sg += 2) {
        bodyP.push(boxPart(0.08, 0.34, tubL, sg * (hw - 0.045), P.tubY + 0.15, tubM));
        trimP.push(boxPart(0.02, 0.24, tubL - 0.12, sg * (hw - 0.095), P.tubY + 0.14, tubM, { col: intC }));
        trimP.push(boxPart(0.09, 0.02, tubL, sg * (hw - 0.045), P.tubY + 0.33, tubM, { col: CHROME }));
      }
      trimP.push(boxPart(cabW * 0.9, 0.13, 0.42, 0, P.tubY + 0.38, P.tub[0] - 0.28, { col: [0.86, 0.84, 0.8] }));
    }
    // pillars
    for (sg = -1; sg <= 1; sg += 2) {
      bodyP.push(beamPart(sg * px, f1[2], f1[0], sg * px, f0[1], f0[0], open ? 0.05 : 0.075));
      if (!P.noC) bodyP.push(beamPart(sg * px, r1[2], r1[0], sg * px, r0[1], r0[0], 0.075));
      if (!P.noB) { var zB = (r1[0] + f1[0]) / 2 - 0.1; bodyP.push(beamPart(sg * px, belt, zB, sg * px, roofY, zB, 0.07)); }
    }
    // --- hood (separate plate on a pivot, pops with damage)
    var hTop = [[z0, y0]];
    for (i = 0; i < topS.length; i++) if (topS[i][0] > z0 + 1e-3 && topS[i][0] < zE - 1e-3) hTop.push(topS[i]);
    hTop.push([zE, yE]);
    var hp2 = hTop.map(function (p) { return [p[0], p[1]]; }).concat(hTop.slice().reverse().map(function (p) { return [p[0], p[1] - 0.09]; }));
    var hg = extrudeSide(hp2, W * 0.9, 0.028, (stripes && type === 'muscle') ? 8 : 1);
    hg.translate(0, -y0, -z0);
    hoodP.push({ g: hg, tone: function (x, y, z) { return (stripes && type === 'muscle' && abs(x) < 0.22 * hw) ? 1 : 0; } });
    if (P.scoop) hoodP.push(boxPart(P.monster ? 0.9 : 0.55, P.monster ? 0.25 : 0.1, 0.8, 0, P.monster ? 0.2 : 0.1, P.scoopZ || 1.0, { tone: 1 }));
    var hoodPivot = [0, y0, z0];
    // --- extras on body
    if (P.wing) {
      var wy = P.wingY !== undefined ? P.wingY : roofY - 0.62;
      bodyP.push(boxPart(W * 0.9, 0.05, 0.36, 0, wy, -L / 2 + 0.2, { tone: 1 }));
      bodyP.push(boxPart(0.06, 0.3, 0.12, hw * 0.55, wy - 0.16, -L / 2 + 0.25, { tone: 1 }));
      bodyP.push(boxPart(0.06, 0.3, 0.12, -hw * 0.55, wy - 0.16, -L / 2 + 0.25, { tone: 1 }));
    }
    if (P.cargo) {
      bodyP.push(boxPart(W * 0.96, 1.75, 3.7, 0, 1.2 + 0.9, -1.2, { tone: 3 }, [3, 3, 6]));
      trimP.push(boxPart(W * 0.98, 0.08, 3.74, 0, 1.2 + 0.03, -1.2, { col: DARK }));
    }
    // --- trim: bumpers, grille, mirrors, skirts, exhaust, chrome, interior, underbody
    var bz = L / 2 - 0.06;
    trimP.push(boxPart(W + 0.06, P.bhh, 0.24, 0, P.by, bz, { col: GREY }, [4, 1, 1]));
    trimP.push(boxPart(W + 0.06, P.bhh, 0.24, 0, P.by, -bz, { col: GREY }, [4, 1, 1]));
    trimP.push(boxPart(W * 0.8, 0.035, 0.03, 0, P.by + P.bhh * 0.15, bz + 0.125, { col: CHROME }));
    trimP.push(boxPart(W * 0.8, 0.035, 0.03, 0, P.by + P.bhh * 0.15, -bz - 0.125, { col: CHROME }));
    var gy = P.hy, gz = L / 2 + 0.012;
    trimP.push(boxPart(W * 0.4, 0.15, 0.03, 0, gy, gz, { col: DARK }));
    for (i = -1; i <= 1; i++) trimP.push(boxPart(W * 0.38, 0.012, 0.035, 0, gy + i * 0.045, gz + 0.005, { col: CHROME }));
    trimP.push(boxPart(W * 0.42, 0.02, 0.04, 0, gy + 0.085, gz + 0.004, { col: CHROME }));
    trimP.push(boxPart(W * 0.9, 0.04, L * 0.96, 0, c + 0.06, 0, { col: DARK }));
    var seatZ = f1[0] - (type === 'truck' ? 0.55 : 0.6), chh = open ? 0.5 : max(0.3, roofY - belt), sx = hw * 0.42;
    var seamF = min(f0[0] - 0.15, L * 0.31 - s.wr - 0.15), fourDoor = !!P.fourDoor;
    for (sg = -1; sg <= 1; sg += 2) {
      trimP.push(boxPart(0.06, 0.1, L * 0.4, sg * (hw * 0.995), c + 0.12, 0, { col: GREY }));
      trimP.push(boxPart(0.14, 0.1, 0.18, sg * (cabW / 2 + 0.1), belt + 0.1, f0[0] - 0.35, { col: DARK }));
      trimP.push(boxPart(0.02, 0.085, 0.16, sg * (cabW / 2 + 0.17), belt + 0.1, f0[0] - 0.35, { col: CHROME }));
      trimP.push(boxPart(0.03, 0.03, 0.08, sg * (cabW / 2 + 0.03), belt + 0.04, f0[0] - 0.3, { col: DARK }));
      var exr = (type === 'muscle' || P.monster) ? 0.07 : (type === 'supercar' ? 0.06 : 0.05), ex = new THREE.CylinderGeometry(exr, exr, 0.3, 8); ex.rotateX(PI / 2);
      trimP.push({ g: ex, m: mat4(sg * hw * (P.exX !== undefined ? P.exX : (type === 'sports' ? 0.3 : 0.62)), c + 0.14, -L / 2 - 0.08), col: CHROME });
      // chrome belt strip + door handles + door seams
      if (!open) trimP.push(boxPart(0.025, 0.022, zF1 - zG0 - 0.15, sg * (cabW / 2 + 0.012), belt + 0.012, (zF1 + zG0) / 2, { col: CHROME }));
      trimP.push(boxPart(0.025, 0.035, 0.16, sg * (hw + 0.012), belt - 0.16, seatZ + 0.25, { col: CHROME }));
      if (type !== 'truck') {
        var seamH = belt - c - 0.17, seamY = (belt + c + 0.13) / 2;
        trimP.push(boxPart(0.012, seamH, 0.018, sg * (hw + 0.004), seamY, seamF, { col: DARK }));
        trimP.push(boxPart(0.012, seamH, 0.018, sg * (hw + 0.004), seamY, seatZ - 0.4, { col: DARK }));
        if (P.extraSeams) for (var es = 0; es < P.extraSeams.length; es++) trimP.push(boxPart(0.012, seamH, 0.018, sg * (hw + 0.004), seamY, P.extraSeams[es], { col: DARK }));
        if (fourDoor) {
          var zR = max(seatZ - 1.3, -L * 0.31 + s.wr + 0.12);
          trimP.push(boxPart(0.012, seamH, 0.018, sg * (hw + 0.004), seamY, zR, { col: DARK }));
          trimP.push(boxPart(0.025, 0.035, 0.16, sg * (hw + 0.012), belt - 0.16, seatZ - 0.62, { col: CHROME }));
        }
      }
      // interior: reclined backrest, headrest, cushion
      var bTop = belt + chh * 0.8 - 0.16, bH = bTop - (belt - 0.35);
      trimP.push({ g: new THREE.BoxGeometry(0.46, bH, 0.12), m: mat4(sg * sx, bTop - bH / 2, seatZ - 0.22, -0.17, 0, 0), col: intC });
      trimP.push(boxPart(0.26, 0.15, 0.1, sg * sx, belt + chh * 0.8 - 0.075, seatZ - 0.27, { col: intC }));
      trimP.push(boxPart(0.46, 0.12, 0.5, sg * sx, (open ? P.tubY + 0.08 : belt - 0.2), seatZ + 0.05, { col: intC }));
    }
    // dashboard, steering wheel (driver sits on +x = left), centre console, rear bench
    var dashY = open ? belt + 0.0 : belt + 0.06, dashZ = open ? P.tub[1] - 0.14 : seatZ + 0.95;
    trimP.push(boxPart(cabW * 0.92, 0.16, 0.32, 0, dashY, dashZ, { col: INT }));
    var sw = new THREE.TorusGeometry(0.17, 0.022, 5, 14);
    trimP.push({ g: sw, m: mat4(sx, belt + 0.14, seatZ + 0.5, -0.5, 0, 0), col: DARK });
    trimP.push(beamPart(sx, belt + 0.14, seatZ + 0.5, sx, dashY - 0.02, dashZ - 0.1, 0.05, { col: DARK }));
    trimP.push(boxPart(0.2, 0.18, 0.7, 0, (open ? P.tubY + 0.08 : belt - 0.05), seatZ + 0.25, { col: DARK }));
    if (!open && !P.noRear && r1[0] < seatZ - 0.9) {
      var rTop = belt + chh * 0.62, rH = rTop - (belt - 0.35);
      trimP.push({ g: new THREE.BoxGeometry(cabW * 0.8, rH, 0.12), m: mat4(0, rTop - rH / 2, seatZ - 1.08, -0.2, 0, 0), col: intC });
      for (sg = -1; sg <= 1; sg += 2) trimP.push(boxPart(0.24, 0.13, 0.09, sg * sx, rTop + 0.06, seatZ - 1.12, { col: intC }));
    }
    if (P.rails) for (sg = -1; sg <= 1; sg += 2) trimP.push(boxPart(0.05, 0.06, cab[2][0] - cab[1][0] - 0.2, sg * hw * 0.62, roofY + 0.05, (cab[1][0] + cab[2][0]) / 2, { col: DARK }));
    if (P.vent) trimP.push(boxPart(0.7, 0.1, 0.5, 0, roofY + 0.05, -1.0, { col: GREY }));
    if (P.stacks) for (sg = -1; sg <= 1; sg += 2) trimP.push(boxPart(0.1, 1.5, 0.1, sg * (hw + 0.02), 1.9, 0.82, { col: CHROME }));
    var lbZ = P.lbZ !== undefined ? P.lbZ : cabZc;
    if (lightbar) {
      trimP.push(boxPart(1.2, 0.07, 0.4, 0, roofY + 0.04, lbZ, { col: DARK }));
      if (isPolice) trimP.push(boxPart(W * 0.6, 0.3, 0.08, 0, 0.62, L / 2 + 0.16, { col: DARK }));
    }
    addExtras(P, type, s, trimP, bodyP, lampP, { hw: hw, W: W, L: L, c: c, belt: belt, roofY: roofY, cabZc: cabZc, f0: f0, f1: f1, r0: r0, r1: r1, seatZ: seatZ, sx: sx, cabW: cabW });
    // wheel slots + far-LOD wheels appended at the END of the trim mesh
    var wz = L * (type === 'truck' ? 0.3 : 0.31), slots = [], axs = P.axles || [wz, -wz], twd = P.tw || 0.3;
    for (sg = -1; sg <= 1; sg += 2) for (var ax = 0; ax < 2; ax++) slots.push({ x: sg * (W / 2 - (P.monster ? 0.3 : 0.13)), y: s.wr, z: axs[ax], front: ax === 0, dual: (type === 'truck' || !!P.dualRear) && ax === 1 });
    farWheelParts(slots, s.wr, twd, trimP);
    // hood copy appended at the END of the body mesh (drawn instead of the hood mesh at far LOD)
    for (i = 0; i < hoodP.length; i++) {
      var hm = mat4(0, y0, z0); if (hoodP[i].m) hm.multiply(hoodP[i].m);
      bodyP.push({ g: hoodP[i].g, m: hm, tone: hoodP[i].tone, name: i === 0 ? 'hoodCopy' : undefined });
    }
    // --- lamps
    var hx = hw * 0.66, tx = hw * 0.68;
    lampP.push(boxPart(0.36, 0.16, 0.06, hx, P.hy, L / 2 + 0.015, { name: 'hl' }));
    lampP.push(boxPart(0.36, 0.16, 0.06, -hx, P.hy, L / 2 + 0.015, { name: 'hr' }));
    lampP.push(boxPart(0.34, 0.16, 0.06, tx, P.ty, -L / 2 - 0.015, { name: 'tl' }));
    lampP.push(boxPart(0.34, 0.16, 0.06, -tx, P.ty, -L / 2 - 0.015, { name: 'tr' }));
    if (type === 'sports' || type === 'muscle' || type === 'convertible' || P.bar) lampP.push(boxPart(W * 0.5, 0.06, 0.05, 0, P.ty, -L / 2 - 0.02, { name: 'bar' }));
    lampP.push(boxPart(0.16, 0.07, 0.05, hw * 0.87, P.hy - 0.1, L / 2 + 0.012, { name: 'sfl' }));
    lampP.push(boxPart(0.16, 0.07, 0.05, -hw * 0.87, P.hy - 0.1, L / 2 + 0.012, { name: 'sfr' }));
    lampP.push(boxPart(0.16, 0.07, 0.05, hw * 0.87, P.ty - 0.12, -L / 2 - 0.012, { name: 'srl' }));
    lampP.push(boxPart(0.16, 0.07, 0.05, -hw * 0.87, P.ty - 0.12, -L / 2 - 0.012, { name: 'srr' }));
    if (lightbar) {
      lampP.push(boxPart(0.5, 0.14, 0.32, 0.27, roofY + 0.14, lbZ, { name: 'pr' }));
      lampP.push(boxPart(0.5, 0.14, 0.32, -0.27, roofY + 0.14, lbZ, { name: 'pb' }));
    }
    if (P.sign) lampP.push(boxPart(0.56, 0.15, 0.24, 0, roofY + 0.1, cabZc, { name: 'sign' }));
    // glow sprite anchors: [x, y, z, kind] kind 0 head 1 tail 2 sigL 3 sigR 4 polR 5 polB 6 navRed 7 navGreen 8 navWhite
    var glow = [[hx, P.hy, L / 2 + 0.12, 0], [-hx, P.hy, L / 2 + 0.12, 0], [tx, P.ty, -L / 2 - 0.1, 1], [-tx, P.ty, -L / 2 - 0.1, 1],
      [hw * 0.87, P.hy - 0.1, L / 2 + 0.08, 2], [hw * 0.87, P.ty - 0.12, -L / 2 - 0.08, 2], [-hw * 0.87, P.hy - 0.1, L / 2 + 0.08, 3], [-hw * 0.87, P.ty - 0.12, -L / 2 - 0.08, 3]];
    if (lightbar) glow.push([0.27, roofY + 0.24, lbZ, 4], [-0.27, roofY + 0.24, lbZ, 5]);
    // --- plates
    var pg1 = new THREE.PlaneGeometry(0.52, 0.26), pg2 = new THREE.PlaneGeometry(0.52, 0.26); pg2.rotateY(PI);
    var T = { spec: s, prof: P, hoodPivot: hoodPivot, belt: belt, roofY: roofY, cabZ: cabZc, hx: hx, glow: glow, wheels: slots, wheelGeo: wheelGeo(s.wr, P.spokes || 3, P.tw) };
    finishLamps(T, lampP, [{ g: pg1, m: mat4(0, P.by, bz + 0.126) }, { g: pg2, m: mat4(0, P.by + 0.02, -bz - 0.126) }]);
    return TPL[tk] = finishModel(T, bodyP, trimP, glassP, hoodP, [[hx, P.hy, L / 2], [-hx, P.hy, L / 2]]);
  }

  function finishModel(T, body, trim, glass, hood, cones) {
    T.body = mergeParts(body, true);
    T.hood = hood ? mergeParts(hood, true) : null;
    T.trim = mergeParts(trim);
    T.bodyCut = T.body.ranges.hoodCopy?.[0] ?? Infinity;
    T.trimCut = T.trim.ranges.farW0?.[0] ?? Infinity;
    T.glass = glass?.length ? mergeParts(glass, true).geo : null;
    T.cone = coneGeo(cones);
    return T;
  }

  // ---- sport bike: painted tank / fairing / tail, frame + engine trim, steering fork group, rider figure
  function templateBike(type) {
    var s = SPECS[type], wr = s.wr, zf = 0.72, zr = -0.7;
    var bodyP = [], trimP = [], forkP = [], lampP = [], riderP = [], glassP = [];
    addParts(bodyP, [0, oval, .21, .14, .34, 0, .93, .1]);
    bodyP.push({ g: extrudeSide([[0.42, 0.62], [0.8, 0.6], [1.02, 0.8], [0.92, 1.08], [0.62, 1.14], [0.42, 0.98]], 0.5, 0.06, 1) });
    bodyP.push({ g: extrudeSide([[-0.2, 0.42], [0.5, 0.36], [0.64, 0.6], [0.44, 0.8], [0.05, 0.8], [-0.25, 0.62]], 0.44, 0.05, 1), tone: (x, y) => y < .5 ? 1 : 0 });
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
    var can = new THREE.CylinderGeometry(0.075, 0.06, 0.42, 10).rotateX(PI / 2);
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
    var pg = new THREE.PlaneGeometry(0.24, 0.14).rotateY(PI);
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
    var T = { spec: s, wheels: slots, wheelGeo: wheelGeo(wr, 5, 0.13),
      glow: [[0, 0.92, 1.08, 0], [0, 0.98, -1.12, 1], [0.27, 0.86, 0.92, 2], [0.14, 0.86, -1.04, 2], [-0.27, 0.86, 0.92, 3], [-0.14, 0.86, -1.04, 3]] };
    finishLamps(T, lampP, [{ g: pg, m: mat4(0, 0.62, -1.03) }]);
    T.fork = mergeParts(forkP).geo;
    T.rider = mergeParts(riderP, true).geo;
    return finishModel(T, bodyP, trimP, glassP, null, [[0, .92, 1]]);
  }

  function templateBoat(type, police) {
    var s = SPECS[type], hw = s.W / 2, i, j, sg;
    var bodyP = [], trimP = [], glassP = [], lampP = [], steerP = [];
    var ST = [ // z, halfWidth, gunwaleY, chineY, keelY
      [-3.1, 1.10, 0.76, -0.16, -0.36], [-2.3, 1.17, 0.77, -0.19, -0.41], [-1.1, 1.20, 0.79, -0.2, -0.43], [0.2, 1.19, 0.83, -0.18, -0.41],
      [1.3, 1.08, 0.89, -0.1, -0.33], [2.1, 0.84, 0.96, 0.06, -0.15], [2.7, 0.48, 1.02, 0.32, 0.16], [3.1, 0.04, 1.08, 0.66, 0.62]];
    var FR = [0, 0.25, 0.45, 0.75, 1];
    function sect(r) {
      var h = r[1], yg = r[2], yc = r[3], out = [], t;
      for (t = 0; t < FR.length; t++) out.push([h * (1 - 0.1 * FR[t]), yg + (yc - yg) * FR[t]]);
      out.push([0, r[4]]);
      for (t = FR.length - 1; t >= 0; t--) out.push([-h * (1 - 0.1 * FR[t]), yg + (yc - yg) * FR[t]]);
      return out;
    }
    var hp = [], dp = [];
    function tri(arr, a, b, c) { arr.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); }
    for (i = 0; i < ST.length - 1; i++) {
      var A = sect(ST[i]), B = sect(ST[i + 1]), za = ST[i][0], zb = ST[i + 1][0];
      for (j = 0; j < A.length - 1; j++) {
        var a0 = [A[j][0], A[j][1], za], a1 = [A[j + 1][0], A[j + 1][1], za], b0 = [B[j][0], B[j][1], zb], b1 = [B[j + 1][0], B[j + 1][1], zb];
        tri(hp, a0, b0, b1); tri(hp, a0, b1, a1);
      }
    }
    var S0 = sect(ST[0]), cT = [0, 0.3, ST[0][0]];
    for (j = 0; j < S0.length; j++) { var pA = S0[j], pB = S0[(j + 1) % S0.length]; tri(hp, cT, [pA[0], pA[1], ST[0][0]], [pB[0], pB[1], ST[0][0]]); }
    for (i = 3; i < ST.length - 1; i++) {
      var q0 = ST[i], q1 = ST[i + 1], l0 = [q0[1], q0[2], q0[0]], rr0 = [-q0[1], q0[2], q0[0]], l1 = [q1[1], q1[2], q1[0]], rr1 = [-q1[1], q1[2], q1[0]];
      tri(dp, l0, rr0, rr1); tri(dp, l0, rr1, l1);
    }
    var hullG = new THREE.BufferGeometry(); hullG.setAttribute('position', new THREE.Float32BufferAttribute(hp, 3));
    var deckG = new THREE.BufferGeometry(); deckG.setAttribute('position', new THREE.Float32BufferAttribute(dp, 3));
    bodyP.push({ g: hullG, tone: function (x, y, z) { return y < 0.0 ? 5 : ((y > 0.36 && y < 0.56) ? 0 : 6); } });
    bodyP.push({ g: deckG, tone: 6 });
    bodyP.push(boxPart(2.12, 0.06, 3.0, 0, 0.3, -1.33, { tone: 8 }));             // teak cockpit sole
    for (sg = -1; sg <= 1; sg += 2) bodyP.push(boxPart(0.06, 0.5, 3.1, sg * 1.1, 0.55, -1.33, { tone: 6 }));
    bodyP.push(boxPart(2.25, 0.55, 0.06, 0, 0.56, 0.18, { tone: 6 }));
    // gunwale caps, bow rail with stanchions
    for (sg = -1; sg <= 1; sg += 2) {
      for (i = 0; i < ST.length - 1; i++) trimP.push(beamPart(sg * ST[i][1], ST[i][2] + 0.02, ST[i][0], sg * ST[i + 1][1], ST[i + 1][2] + 0.02, ST[i + 1][0], 0.07, { col: [0.93, 0.93, 0.94] }));
      for (i = 4; i < ST.length - 1; i++) {
        var hA = max(0.02, ST[i][1] - 0.1), hB = max(0.02, ST[i + 1][1] - 0.1);
        trimP.push(beamPart(sg * hA, ST[i][2] + 0.3, ST[i][0], sg * hB, ST[i + 1][2] + 0.3, ST[i + 1][0] - 0.02, 0.03, { col: CHROME }));
        trimP.push(beamPart(sg * hA, ST[i][2], ST[i][0], sg * hA, ST[i][2] + 0.3, ST[i][0], 0.025, { col: CHROME }));
      }
    }
    // helm, seats, rear bench, windscreen frame, stern light pole
    trimP.push(boxPart(0.7, 0.55, 0.5, 0.5, 0.58, -0.25, { col: [0.92, 0.92, 0.94] }));
    trimP.push(boxPart(0.6, 0.03, 0.26, 0.5, 0.86, -0.32, { col: DARK }));
    trimP.push({ g: new THREE.TorusGeometry(0.16, 0.02, 5, 14), m: mat4(0.5, 0.98, -0.55, -0.6, 0, 0), col: DARK });
    for (sg = -1; sg <= 1; sg += 2) {
      trimP.push(boxPart(0.55, 0.14, 0.55, sg * 0.5, 0.55, -1.05, { col: CREAM }));
      trimP.push({ g: new THREE.BoxGeometry(0.55, 0.5, 0.12), m: mat4(sg * 0.5, 0.82, -1.33, -0.2, 0, 0), col: CREAM });
    }
    trimP.push(boxPart(2.0, 0.2, 0.6, 0, 0.5, -2.45, { col: CREAM }));
    trimP.push(boxPart(2.0, 0.4, 0.12, 0, 0.75, -2.8, { col: CREAM }));
    trimP.push(beamPart(1.05, 1.31, 0.08, -1.05, 1.31, 0.08, 0.04, { col: CHROME }));
    trimP.push(beamPart(0, 0.8, -2.95, 0, 1.7, -2.95, 0.035, { col: CHROME }));
    glassP.push({ g: extrudeSide([[0.25, 0.83], [0.4, 0.84], [0.12, 1.3], [0.04, 1.29]], 2.1, 0.01, 1), col: [0.12, 0.16, 0.2] });
    // outboard motor (rudder pivot at the transom)
    steerP.push(boxPart(0.44, 0.55, 0.6, 0, 0.35, -0.32, { col: [0.05, 0.05, 0.06] }));
    steerP.push(boxPart(0.46, 0.05, 0.62, 0, 0.45, -0.32, { col: [0.75, 0.1, 0.1] }));
    steerP.push(boxPart(0.14, 1.1, 0.2, 0, -0.5, -0.28, { col: GREY }));
    steerP.push(boxPart(0.18, 0.18, 0.42, 0, -1.15, -0.28, { col: GREY }));
    steerP.push(boxPart(0.04, 0.2, 0.15, 0, -1.3, -0.35, { col: GREY }));
    for (i = 0; i < 3; i++) steerP.push(boxPart(0.04, 0.26, 0.08, 0, -1.15, -0.52, { col: ALLOY, m: mat4(0, -1.15, -0.52, 0, 0, i * PI * 2 / 3) }));
    // lamps: bow light, port (red, +x) / starboard (green) nav lights, white stern light
    lampP.push(boxPart(0.18, 0.1, 0.06, 0, 1.12, 2.95, { name: 'hl' }));
    lampP.push(boxPart(0.06, 0.06, 0.1, 1.06, 1.31, 0.12, { name: 'nl' }));
    lampP.push(boxPart(0.06, 0.06, 0.1, -1.06, 1.31, 0.12, { name: 'nr' }));
    lampP.push(boxPart(0.08, 0.08, 0.08, 0, 1.74, -2.95, { name: 'nw' }));
    var bglow = [[0, 1.14, 3.05, 0], [1.08, 1.31, 0.14, 6], [-1.08, 1.31, 0.14, 7], [0, 1.8, -2.95, 8]];
    if (police) { // roof light bar on a post behind the windscreen
      trimP.push(boxPart(0.08, 0.5, 0.08, 0, 1.2, -0.7, { col: DARK }));
      trimP.push(boxPart(1.1, 0.07, 0.3, 0, 1.47, -0.7, { col: DARK }));
      lampP.push(boxPart(0.5, 0.14, 0.3, 0.3, 1.58, -0.7, { name: 'pr' }));
      lampP.push(boxPart(0.5, 0.14, 0.3, -0.3, 1.58, -0.7, { name: 'pb' }));
      bglow.push([0.3, 1.7, -0.7, 4], [-0.3, 1.7, -0.7, 5]);
    }
    var T = { spec: s, prof: {}, hoodPivot: null, belt: 0.8, roofY: 1.3, cabZ: 0, hx: 0, wheels: [], wheelGeo: null, boat: true, glow: bglow };
    finishLamps(T, lampP, []);
    T.steer = { geo: mergeParts(steerP).geo, pos: [0, 0.7, -3.12] };
    return finishModel(T, bodyP, trimP, glassP, null, [[0, 1.12, 3.0]]);
  }

  function putRgb(array, offset, rgb) {
    put3(array, offset, rgb[0], rgb[1], rgb[2]);
  }
  function setColors(geo, tone, cols) {
    const linear = cols.map(rgb => rgb.map(s2l));
    const colors = new Float32Array(geo.attributes.position.count * 3);
    for (let i = 0; i < colors.length / 3; i++) putRgb(colors, i * 3, linear[tone?.[i] ?? 0]);
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
  function setLamp(geo, range, rgb) {
    if (!range) return;
    const a = geo.attributes.color.array, end = (range[0] + range[1]) * 3;
    for (let i = range[0] * 3; i < end; i += 3) putRgb(a, i, rgb);
  }

  // Metalness, roughness, base environment intensity.
  const finishes = {
    jet: [.32, .46, .84],
    sports: [.52, .2, 1.25], convertible: [.52, .2, 1.25], sedan: [.44, .24, 1.15], muscle: [.44, .24, 1.15],
    suv: [.3, .3, 1.05], boat: [.06, .28, 1.1], motorbike: [.4, .26, 1.1]
  };
  function buildModel(type, color, police) {
    initMaterials();
    const tpl = template(type, police), s = tpl.spec, group = new THREE.Group(), bodyG = new THREE.Group();
    group.add(bodyG);
    const pc = new THREE.Color(color), cargo = new THREE.Color(pick(CARGO));
    const palette = [
      [pc.r, pc.g, pc.b], [.04, .04, .05], [.93, .93, .94], [cargo.r, cargo.g, cargo.b], [.26, .27, .3],
      Math.random() < .5 ? [.5, .08, .08] : [.08, .1, .22], [.95, .95, .96], tpl.prof?.intCol || INT, [.55, .36, .2],
      [0.78, 0.07, 0.09], [0.96, 0.78, 0.1], [0.12, 0.3, 0.7], // 9 red, 10 yellow, 11 blue (livery bands)
    ];
    const [metalness, roughness, envBase] = finishes[type] || [.18, .36, .95];
    const Paint = THREE.MeshPhysicalMaterial && !isLow() ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
    const bodyMat = new Paint({
      color: 0xffffff, vertexColors: true, metalness, roughness, envMap: currentEnvMap(),
      envMapIntensity: envBase, side: THREE.DoubleSide
    });
    if (bodyMat.isMeshPhysicalMaterial) { bodyMat.clearcoat = s.jet ? .24 : .65; bodyMat.clearcoatRoughness = s.jet ? .28 : .05; }
    const info = {
      group, bodyG, spec: s, tpl, bodyMat, envBase, bodySg: tpl.body.sg, wheels: [], pivots: [], casters: [],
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
    if (tpl.glass) info.glass = mesh(tpl.glass, M.glass, bodyG, false);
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
      const node = pivot(s.bike || s.jet ? bodyG : group, slot.x, slot.y, slot.z);
      const wheel = mesh(tpl.wheelGeo, M.trim, node, !!s.jet);
      if (slot.x < 0) wheel.rotation.y = PI;
      info.wheels.push(wheel);
      const rec = { pivot: node, mesh: wheel, front: slot.front, gone: false, extra: null };
      if (s.jet) {
        const hinge = rec.hinge = pivot(bodyG, ...slot.hinge);
        hinge.add(node);
        node.position.sub(hinge.position);
        rec.leg = mesh(slot.leg, M.trim, hinge);
        rec.leg.position.copy(hinge.position).negate();
        rec.leg.visible = false;
        rec.fold = slot.front ? 1.72 : -Math.sign(slot.x) * 2.26;
      }
      info.pivots.push(rec);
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
    if (tpl.rotor) {
      info.rotorG = pivot(bodyG, ...tpl.rotor.pos);
      mesh(tpl.rotor.geo, M.trim, info.rotorG);
      info.rotAxis = tpl.rotor.axis || 'y';
    }
    if (tpl.tailRotor) {
      info.tailG = pivot(bodyG, ...tpl.tailRotor.pos);
      mesh(tpl.tailRotor.geo, M.trim, info.tailG);
    }
    if (!s.boat && !s.heli) {
      info.shadowMat = M.shadow.clone();
      info.shadow = mesh(new THREE.PlaneGeometry(s.W * 1.15, s.L * 1.1), info.shadowMat, group, false);
      info.shadow.rotation.x = -PI / 2;
      info.shadow.position.y = .03;
      info.shadow.renderOrder = 3;
    }
    if (s.jet) info.gear = { travel: 0, retract: false, initialized: false };
    applyShadows(info);
    return info;
  }
  function applyShadows(info, on = shadowsOn()) {
    for (const obj of info.casters) obj.castShadow = on;
  }
  function poseJetGear(info) {
    const t = info.gear.travel, folded = t === 1, moving = t > 0 && !folded;
    const eased = t * t * (3 - 2 * t);
    const { tpl, lod } = info;
    info.trimGeo.setDrawRange(0, t > 0 ? tpl.gearCut : lod === 1 ? Infinity : tpl.trimCut);
    for (const rec of info.pivots) {
      rec.hinge.visible = moving || (!folded && lod !== 1);
      rec.leg.visible = moving;
      if (!rec.gone) rec.pivot.visible = true;
      if (rec.front) rec.hinge.rotation.x = rec.fold * eased;
      else rec.hinge.rotation.z = rec.fold * eased;
    }
  }
  function updateJetGear(info, dt, altitude, vy) {
    const gear = info.gear;
    const height = Number.isFinite(altitude) ? altitude : 0;
    // Allow a full extension stroke before impact even on a steep approach.
    // Separate thresholds prevent chatter on low passes over uneven terrain.
    const approach = max(6, 2 + 1.4 * max(0, -vy));
    if (height <= approach) gear.retract = false;
    else if (height >= 13 && height > approach + 4) gear.retract = true;
    let next = gear.retract ? min(1, gear.travel + dt / 1.35) : max(0, gear.travel - dt / 1.05);
    if (!gear.initialized && gear.retract) next = 1;
    gear.initialized = true;
    // A warp, packet gap or rising terrain can skip the approach entirely.
    next = min(next, clamp((height - 1.5) / 4.5, 0, 1));
    if (next === gear.travel) return;
    gear.travel = next;
    poseJetGear(info);
  }
  // LOD 0 = full detail; LOD 1 = hood + wheels folded into the body / trim draw ranges (saves ~5 draw calls per car)
  function setLod(v, lod) {
    var info = v.info, T = info.tpl;
    if (info.lod === lod) return;
    info.lod = lod;
    info.body.geometry.setDrawRange(0, (info.hood && (lod === 0 || info.hoodGone)) ? T.bodyCut : Infinity);
    if (info.hoodPivot && !info.hoodGone) info.hoodPivot.visible = lod === 0;
    info.lamps.visible = lod === 0; // far away the shared glow sprites carry the lights
    if (info.gear) return poseJetGear(info);
    info.trim.geometry.setDrawRange(0, lod === 0 ? T.trimCut : Infinity);
    for (var i = 0; i < info.pivots.length; i++) if (!info.pivots[i].gone) info.pivots[i].pivot.visible = lod === 0;
  }

  // point-sprite particle systems (1 draw call each)
  const systems = [];
  let smoke = () => {}, fire = smoke, foam = smoke;
  let T = 0, RAIN = 0, camScale = 800;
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

  // skid marks (ribbon pool in a single mesh)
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
    var mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    SK = { mesh, mat, geo, pos, birth, cursor: 0, dirty: false };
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

  // debris (detached wheels / hood)
  var DEB = [];
  const _dp = new THREE.Vector3(), _dq = new THREE.Quaternion(), _ds = new THREE.Vector3();
  function detach(obj, kind, v) {
    if (!Game.scene) return;
    obj.updateMatrixWorld(true);
    obj.matrixWorld.decompose(_dp, _dq, _ds);
    Game.scene.add(obj);
    obj.position.copy(_dp);
    obj.quaternion.copy(_dq);
    obj.scale.set(1, 1, 1);
    var a = Math.random() * 6.28, sp = rnd(4, 11);
    DEB.push({ o: obj, kind, vx: v.vel.x + cos(a) * sp, vy: rnd(5, 11), vz: v.vel.z + sin(a) * sp, wx: rnd(-8, 8), wz: rnd(-8, 8), life: 28, gy: kind === 0 ? v.spec.wr : 0.08, bounces: 0 });
  }
  function updateDebris(dt) {
    for (var i = DEB.length - 1; i >= 0; i--) {
      var d = DEB[i], o = d.o;
      d.life -= dt;
      if (d.life <= 0) {
        if (o.parent) o.parent.remove(o);
        DEB.splice(i, 1);
        continue;
      }
      d.vy -= 22 * dt;
      o.position.x += d.vx * dt;
      o.position.y += d.vy * dt;
      o.position.z += d.vz * dt;
      if (o.position.y < d.gy) {
        o.position.y = d.gy;
        if (d.vy < -2.5) {
          d.vy = -d.vy * 0.35;
          d.bounces++;
        } else d.vy = 0;
        d.vx *= 0.93;
        d.vz *= 0.93;
        d.wx *= 0.8;
        d.wz *= 0.8;
      }
      if (d.vy !== 0 || abs(d.vx) + abs(d.vz) > 0.4) {
        if (d.kind === 0) {
          o.rotation.y = Math.atan2(d.vx, d.vz);
          if (d.mesh) d.mesh.rotation.x += 6 * dt;
          o.rotateX(d.wx * dt * 0.3);
        }
        else {
          o.rotateX(d.wx * dt);
          o.rotateZ(d.wz * dt);
        }
      }
    }
  }

  // helpers
  function pedPos(p) { return p.pos || p.mesh?.position || null; }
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
    if (!M.night && Game.scene?.environment && info.bodyMat.envMap !== null) clearEnv(info.bodyMat);
    if (info.lastEnv === ENVI) return;
    info.lastEnv = ENVI;
    syncIntensity(info.bodyMat, info.envBase);
  }
  function updateContactShadow(info, pos, ground, sunk) {
    const { shadow, shadowMat } = info;
    if (!shadow) return;
    // Terrain is static. The network and vehicle ticks often visit the same point.
    const { x, y, z } = pos, world = Game.wq.world();
    const cached = info.shadowX === x && info.shadowZ === z && info.shadowWorld === world &&
      info.surface === world?.surfaceHeight && info.groundFn === world?.groundHeight;
    if (ground === undefined) ground = cached ? info.ground : groundAt(x, z);
    const height = max(0, y - ground);
    if (sunk || height >= 1.2) {
      shadow.visible = false;
      return;
    }
    if (!cached || info.ground !== ground) {
      info.shadowWorld = world;
      info.surface = world?.surfaceHeight;
      info.groundFn = world?.groundHeight;
      info.shadowX = x;
      info.shadowZ = z;
      info.ground = ground;
      info.roadY = max(ground, surfaceAt(x, z)) + .015;
    }
    shadow.visible = true;
    shadow.position.y = info.roadY - y;
    shadowMat.opacity = (shadowsOn() ? .24 : .38) * (1 - height / 1.2);
  }
  const isBoat = type => !!SPECS[type]?.boat;
  const isBike = type => !!SPECS[type]?.bike;

  function spawn(type, x, z, yaw, opts) {
    opts ||= {};
    if (!Object.hasOwn(SPECS, type)) type = 'sedan';
    var s = SPECS[type];
    var pal = s.colors || (type === 'convertible' ? PASTEL : (s.boat ? BOATC : COLORS));
    var polBoat = !!(opts.police && s.boat);
    var color = opts.color != null ? opts.color : ((type === 'police' || polBoat) ? 0xf4f4f4 : pick(pal));
    var info = buildModel(type, color, polBoat);
    var v = {
      mesh: info.group, pos: new THREE.Vector3(x || 0, 0, z || 0), yaw: yaw || 0, speed: 0,
      hp: opts.hp || s.hp, maxHp: opts.hp || s.hp, type, color,
      seatCap: seatCount(type), nitro: 1,
      driver: opts.driver || (type === 'police' && opts.cop ? 'cop' : null),
      control: { throttle: 0, steer: 0, brake: 0, handbrake: false },
      radius: s.W * 0.5 + 0.3, isCop: type === 'police', dead: false,
      // internals
      vel: { x: 0, z: 0 }, vy: 0, slip: 0, steerSm: 0, spec: s, info, length: s.L, width: s.W,
      deadTime: 0, fireT: 0, fxT: 0, crashCd: 0, wheelRot: 0, pitch: 0, roll: 0, tumX: 0, tumZ: 0, lastAcc: 0,
      pitchV: 0, rollV: 0, hv: 0, hvV: 0, accSm: 0, yawRate: 0, phase: Math.random() * 6.28, landImp: 0, hvImp: 0,
      engineOn: true, sigDir: 0, sigT: 0, signal: 0, sigMan: 0, sigAuto: 0, sigAutoT: 0, sigYaw0: 0, kQ: false, kZ: false, hornT: 0, dentCd: 0, dentN: 0, hoodDmg: 0, hoodPop: 0, hoodSkew: Math.random() < 0.5 ? 1 : -1,
      sk: [0, 0], skP: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], plate: plateId++,
      // v4
      sinkT: 0, sinkY0: 0, sunk: false, fallen: false, fallSide: 1, lean: 0, wheelie: 0, inWater: false, wakeT: 0, gY: 0
    };
    if (s.bike) v.radius = 0.75;
    if (s.air) { v.thr = 0; v.pAng = 0; v.bank = 0; v.rotorSpeed = 0; v.climb = 0; v.stall = 0; v.control.pitch = 0; v.radius = s.W * 0.5 + 0.8; }
    if (polBoat) v.police = true;
    if (s.boat) {
      v.inWater = waterAt(v.pos.x, v.pos.z);
      v.pos.y = v.inWater ? waterLevel() : 0;
      v.gY = v.pos.y;
    }
    if (v.driver === 'cop') v.isCop = true;
    info.group.position.copy(v.pos);
    info.group.rotation.y = v.yaw;
    if (Game.scene) Game.scene.add(info.group);
    Game.state.vehicles.push(v);
    return v;
  }

  function worldCollide(x, z, r) {
    try { return Game.world?.collide?.(x, z, r); } catch { return null; }
  }

  // damage / deformation
  function posHash(x, z) {
    var s = sin(x * 12.9898 + z * 78.233) * 43758.5453;
    return s - Math.floor(s);
  }
  function deform(geo, px, py, pz, ix, iz, rad, amt, sg) {
    var a = geo.attributes.position.array, r2 = rad * rad;
    for (var i = 0; i < a.length; i += 3) {
      var dx = a[i] - px, dy = (a[i + 1] - py) * 1.3, dz = a[i + 2] - pz, d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= r2) continue;
      const f = (1 - d2 / r2) ** 2;
      var n = amt * f * (0.7 + 0.6 * posHash(a[i], a[i + 2]));
      a[i] += ix * n;
      a[i + 2] += iz * n;
      a[i + 1] -= n * 0.12;
    }
    geo.attributes.position.needsUpdate = true;
    if (sg) smoothNormals(geo, sg);
    else geo.computeVertexNormals();
  }
  // world direction (dx,dz) pointing from vehicle toward what it hit
  function dentHit(v, dx, dz, impact) {
    if (v.dentCd > 0 || v.dentN > 18 || !v.info.bodyGeo) return;
    v.dentCd = 0.12;
    v.dentN++;
    var yaw = v.yaw, fx = sin(yaw), fz = cos(yaw), lx = fz, lz = -fx;
    var lf = dx * fx + dz * fz, ll = dx * lx + dz * lz, m = sqrt(lf * lf + ll * ll) || 1;
    lf /= m;
    ll /= m;
    var s = v.spec, t = 1 / max(abs(lf) / (s.L * 0.5), abs(ll) / (s.W * 0.5), 1e-3);
    var px = ll * t, pz = lf * t, py = s.clear + s.bh * 0.55 + rnd(-0.1, 0.1);
    var amt = min(0.32, 0.06 + impact * 0.018), rad = 0.9 + min(0.8, impact * 0.05);
    deform(v.info.bodyGeo, px, py, pz, -ll, -lf, rad, amt, v.info.bodySg);
    deform(v.info.trimGeo, px, py, pz, -ll, -lf, rad, amt * 0.8);
    if (lf > 0.35) v.hoodDmg = min(1, v.hoodDmg + amt * 1.6);
  }
  function damage(v, amount, dx, dz, kind) {
    if (!v || v.dead || !(amount > 0)) return;
    if (kind === 'bullet') amount *= .6;
    if (kind && v.driver === 'player') amount *= .75;
    if (v.hp >= v.maxHp * .5 && v.hp - amount < v.maxHp * .5) v.fxT = 0;
    v.hp -= amount;
    if (dx === undefined && amount >= 12 && v.info) {
      var a = Math.random() * 6.28;
      dx = cos(a);
      dz = sin(a);
    }
    if (dx !== undefined && amount >= 4) dentHit(v, dx, dz, amount * 0.5);
    if (v.hp <= 0) {
      v.hp = 0;
      if (kind === 'bullet' || kind === 'crash') startBurning(v);
      else explode(v);
    }
  }

  function startBurning(v) {
    if (v.dead || v.burning) return;
    v.fxT = v.hp = 0; v.burning = true; v.burnT = 6 + Math.random() * 3; v.beepT = 0;
    if (v.spec.bike) bikeFall(v, 12); // rider thrown clear before it can blow up
    emit('vehicleBurning', { vehicle: v });
  }
  function hpFraction(v) { return v && v.maxHp > 0 ? clamp(v.hp / v.maxHp, 0, 1) : 0; }
  function repair(v, amount) {
    if (!v || v.dead || !(amount > 0)) return false;
    var f0 = hpFraction(v);
    v.hp = min(v.maxHp, v.hp + amount);
    var was = v.burning;
    if (v.burning) { v.burning = false; v.burnT = 0; }
    var f1 = hpFraction(v);
    v.hoodDmg *= (f0 >= 1 ? 1 : max(0, 1 - (f1 - f0) * 2)); if (f1 >= 0.999) { v.hoodDmg = 0; v.dentN = 0; }
    v.power = f1 < 0.25 ? 0.75 : 1;
    emit('vehicleRepaired', { vehicle: v, hp: v.hp, extinguished: was });
    return true;
  }

  function ejectPlayer(v, hurt, reason) {
    if (Game.state.player?.vehicle === v) {
      exitVehicle(true);
      Game.damagePlayer?.(hurt, reason);
    } else v.driver = null;
  }

  // motorbike: hard crash -> bike goes down, rider thrown off (player ejected + damaged)
  function bikeFall(v, impact) {
    if (!v.spec.bike || v.fallen || v.dead) return;
    v.fallen = true;
    v.fallSide = Math.random() < 0.5 ? 1 : -1;
    v.signal = v.sigMan = v.sigAuto = 0;
    ejectPlayer(v, min(60, 6 + impact * 1.8), 'vehicle');
    emit('bikeFall', { vehicle: v, speed: impact });
  }

  // land vehicle in deep water: engine dies, occupant swims out, wreck marked dead (no explosion)
  function drown(v) {
    var st = Game.state;
    v.dead = v.sunk = true;
    v.hp = v.fireT = v.deadTime = 0;
    v.engineOn = false;
    resetControl(v, 0);
    if (st.player?.vehicle === v) {
      st.player.vehicle = null;
      v.driver = null;
      const off = v.width / 2 + .8;
      st.player.pos?.set(v.pos.x + cos(v.yaw) * off, WL, v.pos.z - sin(v.yaw) * off);
      emit('vehicleExited', { vehicle: v, reason: 'water' });
    } else if (v.driver) v.driver = null;
  }

  function explode(v) {
    if (!v || v.dead) return;
    v.burning = false;
    v.burnT = v.hp = 0;
    v.dead = true;
    v.deadTime = 0;
    v.fireT = 40;
    v.engineOn = false;
    v.signal = v.sigMan = v.sigAuto = 0;
    resetControl(v, .1);
    if (v.driver === 'player') ejectPlayer(v, 45, 'explosion');
    v.driver = null;
    v.vy = 7 + Math.random() * 3;
    v.tumX = rnd(-2, 2);
    v.tumZ = rnd(-3, 3);
    var info = v.info, i;
    // wreck: blacken, crumple, blow out windows, pop hood + wheels off
    info.bodyMat.color.setHex(0x1c1c1c);
    if (info.glass) info.glass.visible = false;
    if (info.cone) info.cone.visible = false;
    if (info.rider) info.rider.visible = false;
    setLod(v, 0);
    for (i = 0; i < 6; i++) {
      var a = Math.random() * 6.28, s = v.spec;
      v.dentCd = v.dentN = 0;
      dentHit(v, cos(a), sin(a), rnd(6, 14));
    }
    v.dentN = 99;
    if (Game.scene) {
      v.mesh.position.copy(v.pos);
      v.mesh.rotation.y = v.yaw;
      if (info.hoodPivot) {
        info.hoodPivot.visible = true;
        detach(info.hoodPivot, 1, v);
        info.hoodGone = true;
        info.body.geometry.setDrawRange(0, info.tpl.bodyCut);
      }
      const np = info.pivots.length, idx = info.pivots.map((_, i) => i);
      idx.sort(() => Math.random() - .5);
      var nw = min(np, (np > 2 ? 2 : 1) + ((Math.random() * 2) | 0));
      for (i = 0; i < nw; i++) {
        var rec = info.pivots[idx[i]];
        rec.gone = true;
        rec.pivot.visible = true;
        detach(rec.pivot, 0, v);
        DEB[DEB.length - 1].mesh = rec.mesh;
      }
    }
    v.vel.x += rnd(-3, 3);
    v.vel.z += rnd(-3, 3);
    updateLamps(v, Game.state.timeOfDay ?? .5);
    emit('explosion', { pos: v.pos.clone() });
    for (i = 0; i < 26; i++) {
      var an = Math.random() * 6.28, sp = rnd(2, 9);
      if (i % 3 !== 2) fire(v.pos.x, v.pos.y + 0.8 + Math.random(), v.pos.z, cos(an) * sp * 0.6, rnd(2, 8), sin(an) * sp * 0.6, i % 3 === 0 ? 0xffee66 : 0xff7722, rnd(0.5, 1.2), rnd(1.5, 2.5), rnd(3, 5.5), 0.95, 0);
      else smoke(v.pos.x, v.pos.y + 1 + Math.random(), v.pos.z, cos(an) * sp * 0.4, rnd(2, 6), sin(an) * sp * 0.4, 0x222222, rnd(1.6, 2.8), 1.5, rnd(4, 7), 0.85, 0.5);
    }
    // blast damage
    var R = 8, st = Game.state;
    for (i = 0; i < st.vehicles.length; i++) {
      var o = st.vehicles[i];
      if (o === v || o.dead) continue;
      var d = sqrt(distance2(o.pos, v.pos));
      if (d < R) {
        var nx = (o.pos.x - v.pos.x) / (d || 1), nz = (o.pos.z - v.pos.z) / (d || 1);
        damage(o, (1 - d / R) * 120, -nx, -nz);
        o.vel.x += nx * 8;
        o.vel.z += nz * 8;
      }
    }
    for (const list of [st.peds, st.cops]) {
      if (!list) continue;
      for (const p of list) {
        if (!p?.takeHit || p.alive === false || p.state === 'dead') continue;
        const pos = pedPos(p);
        if (!pos) continue;
        const d = sqrt(distance2(pos, v.pos));
        if (d < R) p.takeHit((1 - d / R) * 120 + 20, 'explosion');
      }
    }
    if (st.player?.pos && !st.player.vehicle) {
      var dp = sqrt(distance2(st.player.pos, v.pos));
      if (dp < 6 && Game.damagePlayer) Game.damagePlayer((1 - dp / 6) * 60, 'explosion');
    }
    emit('crime', { severity: 2 });
  }

  // enter / exit / horn
  const distance2 = (a, b) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
  function seatCount(type) { var sp = SPECS[type]; return sp && sp.bike ? 2 : 4; }
  function resetControl(v, brake) {
    const c = v.control;
    c.lift = c.pitch = c.throttle = c.steer = 0; v.boosting = v.boostOn = false;
    c.brake = brake;
    c.handbrake = false;
  }
  function tryEnter() {
    const { player, vehicles } = Game.state;
    if (!player?.pos || player.vehicle) return null;
    let best = null, nearest = 4;
    for (const v of vehicles) {
      if (v.dead || v.sinkT > 0 || abs(v.pos.y - player.pos.y) > 4) continue;
      const d = sqrt(distance2(v.pos, player.pos)) - v.width * .35;
      if (d >= nearest) continue;
      best = v;
      nearest = d;
    }
    if (!best) return Game.net?.board?.() ?? null;
    const prev = best.driver;
    best.driver = 'player';
    resetControl(best, 0);
    best.signal = best.sigMan = best.sigAuto = 0;
    best.kQ = best.kZ = true;
    best.fallen = false;
    player.vehicle = best;
    if (prev === 'ai' || prev === 'cop') emit('crime', { severity: prev === 'cop' ? 3 : 2 });
    emit('vehicleEntered', { vehicle: best });
    if (best.spec.air) { best.thr = 0; emit('killFeed', { text: (best.spec.jet ? '噴射機' : '螺旋槳飛機') + '：W/S 油門、A/D 滾轉轉彎、↑ 壓機頭／↓ 拉起機頭、空白鍵剎車；速度超過 ' + ((best.spec.vStall * 1.1) | 0) + ' 才能拉起離地，F 下車（需停穩）' }); }
    return best;
  }
  function exitVehicle(force = false) {
    const player = Game.state.player, v = player?.vehicle;
    if (!v) return null;
    if (!force && v.spec.heli && (v.pos.y - (v.gY || 0) > 1.6 || abs(v.speed) > 5 || v.roof)) { emit('vehicleExitDenied', { vehicle: v, reason: v.roof ? 'roof' : 'airborne' }); return null; }
    if (!force && v.spec.air && (v.pos.y - (v.gY || 0) > 0.8 || abs(v.speed) > 4)) { emit('vehicleExitDenied', { vehicle: v, reason: abs(v.speed) > 4 && v.pos.y - (v.gY || 0) <= 0.8 ? 'fast' : 'airborne' }); emit('killFeed', { text: '飛機必須停在地面且速度低於 4 才能下車（空白鍵剎車）' }); return null; }
    const left = cos(v.yaw), forward = sin(v.yaw), side = v.width / 2 + 1, end = v.length / 2 + 1.2;
    // The jet's low swept wings and missiles occupy both normal side exits.
    const jet = v.spec.jet && !force;
    let x = v.pos.x + left * side, z = v.pos.z - forward * side;
    // Try a nearby dock first, then allow swimming at the regular exit offsets.
    search: for (let r = v.spec.boat && HAS_WATER ? 0 : 3; r <= 3; r++) {
      for (let i = 0; i < 4; i++) {
        const d = ((i < 2 ? side : end) + (r % 3) * 1.5) * (i === 0 || i === 3 ? 1 : -1);
        const ahead = jet && i < 2 ? 3.4 : 0;
        const px = v.pos.x + (i < 2 ? left : forward) * d + forward * ahead;
        const pz = v.pos.z + (i < 2 ? -forward : left) * d + left * ahead;
        if ((r < 3 && waterAt(px, pz)) || worldCollide(px, pz, .5)) continue;
        if (jet && (waterAt(px, pz) || abs(groundAt(px, pz) - v.pos.y) > .8 ||
          Game.state.vehicles.some(other => {
            if (other === v || other.sunk || abs(other.pos.y - v.pos.y) > 2) return false;
            const dx = px - other.pos.x, dz = pz - other.pos.z, c = cos(other.yaw), s = sin(other.yaw);
            return abs(dx * c - dz * s) < (other.spec.span || other.width) / 2 + .5 &&
              abs(dx * s + dz * c) < other.length / 2 + .5;
          }))) continue;
        x = px;
        z = pz;
        break search;
      }
      if (jet) { emit('vehicleExitDenied', { vehicle: v, reason: 'blocked' }); return null; }
    }
    if (player.pos) player.pos.set(x, HAS_WATER && waterAt(x, z) ? WL : groundAt(x, z), z);
    if (player.pos && force && (v.spec.heli || v.spec.air)) player.pos.y = v.pos.y;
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

  // physics
  function readPlayerInput(v, dt) {
    const k = Game.input?.keys;
    if (!k) return;
    const c = v.control;
    const fwd = k.KeyW || k.ArrowUp, back = k.KeyS || k.ArrowDown;
    const left = k.KeyA || k.ArrowLeft, right = k.KeyD || k.ArrowRight;
    c.throttle = c.brake = 0;
    if (fwd && !back) c.throttle = 1;
    else if (back && !fwd) {
      if (v.speed > 1.5) c.brake = 1;
      else c.throttle = -1;
    }
    c.steer = (left ? 1 : 0) - (right ? 1 : 0); // + = left (yaw increases)
    c.handbrake = !!k.Space;
    v.boostOn = !!(k['ShiftLeft'] || k['ShiftRight']); // v8.8 nitro
    // turn signals: Q = left toggle, Z = right toggle; auto blink when steering hard at low speed
    const qd = !!k.KeyQ, zd = !!k.KeyZ;
    if (qd && !v.kQ) {
      v.sigMan = v.sigMan === -1 ? 0 : -1;
      v.sigYaw0 = v.yaw;
    }
    if (zd && !v.kZ) {
      v.sigMan = v.sigMan === 1 ? 0 : 1;
      v.sigYaw0 = v.yaw;
    }
    v.kQ = qd;
    v.kZ = zd;
    var spd0 = abs(v.speed);
    if (abs(c.steer) > 0.6 && spd0 > 0.8 && spd0 < 12) {
      v.sigAuto = c.steer > 0 ? -1 : 1;
      v.sigAutoT = 1.1;
    }
    else if (v.sigAutoT > 0) {
      v.sigAutoT -= dt;
      if (v.sigAutoT <= 0) v.sigAuto = 0;
    }
    if (v.sigMan && abs(Math.atan2(sin(v.yaw - v.sigYaw0), cos(v.yaw - v.sigYaw0))) > 1.0 && abs(c.steer) < 0.25) v.sigMan = 0; // self-cancel after the turn
    v.signal = v.sigMan || v.sigAuto;
    v.hornT -= dt;
    if (k.KeyH && v.hornT <= 0) honk(v);
  }

  const slow = (speed, delta) => abs(speed) <= delta ? 0 : speed - Math.sign(speed) * delta;
  function drive(v, dt) {
    const s = v.spec, c = v.control, boat = !!s.boat;
    const fx = sin(v.yaw), fz = cos(v.yaw), lx = fz, lz = -fx;
    const vf0 = v.vel.x * fx + v.vel.z * fz;
    let vf = vf0, vl = v.vel.x * lx + v.vel.z * lz;
    const disabled = v.dead || v.sinkT > 0 || v.fallen;
    const brk = disabled ? (v.fallen ? .5 : .15) : clamp(c.brake || 0, 0, 1);
    const steerT = disabled ? 0 : clamp(c.steer || 0, -1, 1), hand = !disabled && !!c.handbrake;
    let thr = disabled ? 0 : clamp(c.throttle || 0, -1, 1), inW = false;
    var pw = v.power || 1, pwA = pw;
    if (v.boostOn && v.driver === 'player' && thr > 0 && v.nitro > 0 && !v.dead) { pw *= NITRO_MULT; pwA *= NITRO_ACCEL; v.nitro = max(0, v.nitro - NITRO_DRAIN * dt); v.boosting = true; }
    else { v.boosting = false; v.nitro = min(1, v.nitro + NITRO_REFILL * dt); }
    var ms = s.maxSpeed * pw * (boat ? 1 : LAND_SCALE);
    pwA *= boat ? 1 : LAND_ACCEL;
    const wet = 1 - .3 * RAIN, acc = s.accel * pwA * (boat ? 1 : 1 - .18 * RAIN);
    if (boat) {
      inW = v.inWater = waterAt(v.pos.x, v.pos.z);
      // Beached boats retain partial thrust while the stern is in water.
      if (!inW) thr *= waterAt(v.pos.x - fx * s.L * .5, v.pos.z - fz * s.L * .5) ? .3 : 0;
    }
    if (thr > 0) {
      if (!boat && vf < -.5) vf = min(0, vf + 30 * thr * dt);
      else vf += acc * thr * max(0, 1 - vf / ms) * dt * (vf < -.5 ? 2 : 1);
    } else if (thr < 0) {
      if (!boat && vf > .5) vf = max(0, vf - 30 * wet * -thr * dt);
      else vf -= acc * (boat ? .55 : .6) * -thr * max(0, 1 - (-vf) / (ms * .3)) * dt;
    } else if (!boat) vf = slow(vf, 3 * dt);
    if (boat) vf = slow(vf, (inW ? 1.4 : 16) * dt);
    if (brk > 0) vf = slow(vf, (boat ? 9 : (v.fallen ? 14 : 32) * wet) * brk * dt);
    if (!boat && hand) vf = slow(vf, 7 * dt);
    vf -= vf * abs(vf) * (boat ? .004 : .0022) * dt;

    // lateral grip (reduced in rain; boats slide)
    var speedTot = sqrt(vf * vf + vl * vl), grip;
    if (boat) grip = inW ? s.grip * (hand ? 0.5 : 1) * (1 + min(1, speedTot / 20)) : 8;
    else {
      grip = s.grip * wet * (1 - 0.3 * abs(v.steerSm) * min(1, speedTot / 30));
      if (hand) grip = 1.0 + 0.4 * wet;
      if (v.fallen) grip = 2.5;
    }
    var keep = Math.exp(-grip * dt);
    var removed = vl * (1 - keep);
    vl *= keep;
    if (!hand && vf !== 0 && abs(vf) < ms * 0.9) vf += (vf > 0 ? 1 : -1) * min(abs(removed) * (boat ? 0.3 : 0.85), ms * 0.9 - abs(vf));
    if (v.sinkT > 0) {
      var dk = Math.exp(-2.4 * dt);
      vf *= dk;
      vl *= dk;
    }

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
  }

  function readPlaneInput(v, dt) {
    var k = Game.input && Game.input.keys; if (!k) return;
    var c = v.control;
    c.throttle = ((k['KeyW']) ? 1 : 0) - ((k['KeyS']) ? 1 : 0);
    c.steer = ((k['KeyA'] || k['ArrowLeft']) ? 1 : 0) - ((k['KeyD'] || k['ArrowRight']) ? 1 : 0);
    c.pitch = (k['ArrowDown'] ? 1 : 0) - (k['ArrowUp'] ? 1 : 0); // + = nose up (pull back)
    c.brake = k['Space'] ? 1 : 0; c.handbrake = false; c.lift = 0;
    v.hornT -= dt;
    if (k['KeyH'] && v.hornT <= 0) honk(v);
  }

  // ---------- v8.4 helicopter flight model ----------
  // Controls (player): W/S forward/back, A/D yaw, Space climb, Shift descend. Rotors spool up only with a pilot; lift needs rotorSpeed > 0.6.
  function roofTop(x, z, r) { // tallest collider footprint overlapping (x,z) +- r; null when none
    var w = Game.world, cs = w && w.colliders, best = null;
    if (!cs) return null;
    for (var i = 0; i < cs.length; i++) {
      var c = cs[i];
      if (x >= c.minX - r && x <= c.maxX + r && z >= c.minZ - r && z <= c.maxZ + r) {
        var h = +c.h; if (!(h > 0)) h = 6;
        if (best === null || h > best) best = h;
      }
    }
    return best;
  }
  function heliGround(v) {
    var x = v.pos.x, z = v.pos.z, g = waterAt(x, z) ? WL : groundAt(x, z);
    if (worldCollide(x, z, 0.05)) { var rt = roofTop(x, z, 0); if (rt !== null && v.pos.y >= rt - 0.8) g = max(g, rt); }
    v.roof = g > groundAt(x, z) + 1.2 && !waterAt(x, z);
    return g;
  }
  function readHeliInput(v, dt) {
    var k = Game.input && Game.input.keys; if (!k) return;
    var c = v.control;
    var fwd = k['KeyW'] || k['ArrowUp'], back = k['KeyS'] || k['ArrowDown'], left = k['KeyA'] || k['ArrowLeft'], right = k['KeyD'] || k['ArrowRight'];
    c.throttle = (fwd && !back) ? 1 : ((back && !fwd) ? -1 : 0);
    c.steer = (left ? 1 : 0) - (right ? 1 : 0);
    c.lift = (k['Space'] ? 1 : 0) - ((k['ShiftLeft'] || k['ShiftRight']) ? 1 : 0);
    c.brake = 0; c.handbrake = false;
    v.hornT -= dt;
    if (k['KeyH'] && v.hornT <= 0) honk(v);
  }
  function stepHeli(v, dt) {
    if (v.sinkT > 0) return;
    var s = v.spec, c = v.control, pilot = !!v.driver && !v.dead;
    var rs0 = v.rotorSpeed || 0;
    v.rotorSpeed = rs0 + clamp((pilot ? 1 : 0) - rs0, -(v.dead ? 0.6 : 0.2) * dt, 0.3 * dt);
    var rs = v.rotorSpeed, gY = heliGround(v); v.gY = gY;
    var alt = v.pos.y - gY, pw = v.power || 1;
    var power = v.dead ? 0 : clamp((rs - 0.6) / 0.3, 0, 1) * pw;
    var lift = pilot ? clamp(c.lift || 0, -1, 1) : 0;
    var vyT = lift > 0 ? 11 * lift : 9 * lift * clamp((alt - 0.4) / 7, 0.2, 1); // flares out near the ground
    if (alt <= 0.03 && lift <= 0) vyT = 0;
    if (v.pos.y > 300 && vyT > 0) vyT = 0;
    v.vy += (vyT - v.vy) * min(1, dt * 2.4) * power;
    v.vy -= 24 * dt * (1 - power);
    v.vy = clamp(v.vy, -45, 16);
    v.pos.y += v.vy * dt;
    if (v.pos.y <= gY) {
      var imp = -v.vy;
      if (imp > 6 && !v.dead) { damage(v, (imp - 6) * 30, undefined, undefined, 'crash'); crashEffects(v, imp, v.pos.x, v.pos.z); if (v.burning && imp > 5) explode(v); }
      if (imp > 1) v.landImp = max(v.landImp, imp * 0.6);
      v.vy = (v.dead && imp > 7) ? imp * 0.18 : 0;
      v.pos.y = gY; alt = 0;
    }
    var yaw = v.yaw, fx = sin(yaw), fz = cos(yaw), lx = cos(yaw), lz = -sin(yaw);
    var vf = v.vel.x * fx + v.vel.z * fz, vl = v.vel.x * lx + v.vel.z * lz, vf0 = vf;
    var airborne = alt > 0.45, fly = airborne && power > 0.25 && pilot;
    var thr = pilot ? clamp(c.throttle || 0, -1, 1) : 0;
    if (fly) {
      var ms = s.maxSpeed * pw, tg = thr > 0 ? ms * thr : ms * 0.35 * thr, a = s.accel * (thr === 0 ? 1.3 : 1);
      vf += clamp(tg - vf, -a * dt * 1.3, a * dt);
      vl *= Math.exp(-1.2 * dt);
    } else {
      var gd = Math.exp(-(airborne ? 0.3 : (v.dead ? 3 : 6)) * dt);
      vf *= gd; vl *= gd;
    }
    var steerT = pilot ? clamp(c.steer || 0, -1, 1) : 0, rate = abs(steerT) > abs(v.steerSm) || steerT * v.steerSm < 0 ? 4 : 6;
    v.steerSm += clamp(steerT - v.steerSm, -rate * dt, rate * dt);
    var yawRate = v.steerSm * s.steer * (fly ? 1 : ((pilot && power > 0.9) ? 0.35 : 0));
    v.yaw += yawRate * dt; v.yawRate = yawRate;
    v.vel.x = fx * vf + lx * vl; v.vel.z = fz * vf + lz * vl;
    v.speed = vf; v.slip = vl; v.climb = v.vy; v.lastAcc = (vf - vf0) / max(dt, 1e-4);
    v.pos.x = clamp(v.pos.x + v.vel.x * dt, -1600, 1600);
    v.pos.z = clamp(v.pos.z + v.vel.z * dt, -1600, 1600);
  }
  function collideHeli(v) {
    if (!Game.world || !Game.world.collide || v.sunk) return;
    var offs = [1.5, -0.4, -3.4], rr = [1.25, 1.25, 0.6];
    for (var i = 0; i < offs.length; i++) {
      var px = v.pos.x + sin(v.yaw) * offs[i], pz = v.pos.z + cos(v.yaw) * offs[i];
      var c = worldCollide(px, pz, rr[i]);
      if (!c || c.nx === undefined) continue;
      var top = roofTop(px, pz, rr[i]);
      if (top === null) top = 6;
      if (v.pos.y > top + 0.25) continue; // skids clear the roof
      var pen = c.pen > 0 ? c.pen : 0.01;
      v.pos.x += c.nx * pen; v.pos.z += c.nz * pen;
      var vn = v.vel.x * c.nx + v.vel.z * c.nz;
      if (vn < 0) {
        v.vel.x -= 1.3 * vn * c.nx; v.vel.z -= 1.3 * vn * c.nz;
        var impact = -vn;
        if (impact > 3) {
          if (!v.dead) damage(v, (impact - 4) * 12, undefined, undefined, 'crash');
          crashEffects(v, impact, px, pz);
        }
      }
    }
  }

  // ---------- v8.6 fixed-wing flight model ----------
  // v.speed = airspeed (>= 0, along the nose), v.thr = throttle setting 0..1 (persistent; W up / S down), v.pAng = pitch (+ nose up), v.bank = roll (+ left).
  // Below s.vStall lift fades (sink + nose drops); on the ground the nose only lifts once speed >= 1.08 * vStall. Touchdown: vertical speed / bank / nose-down angle decide damage.
  function planeGround(v) { var x = v.pos.x, z = v.pos.z; return waterAt(x, z) ? WL : groundAt(x, z); }
  function stepPlane(v, dt) {
    if (v.sinkT > 0) return;
    var s = v.spec, c = v.control, pilot = !!v.driver && !v.dead, vSt = s.vStall;
    var gY = planeGround(v); v.gY = gY;
    var alt = v.pos.y - gY, fx = sin(v.yaw), fz = cos(v.yaw);
    if (v.dead) { // wreck: ballistic, tumbles (visuals), skids to a halt
      v.thr = 0; v.rotorSpeed = max(0, (v.rotorSpeed || 0) - dt * 0.8);
      v.vy -= 24 * dt; v.pos.y += v.vy * dt;
      var grd = v.pos.y <= gY;
      if (grd) { v.vy = v.vy < -6 ? -v.vy * 0.2 : 0; v.pos.y = gY; }
      var gd = Math.exp(-(grd ? 2.5 : 0.12) * dt);
      v.vel.x *= gd; v.vel.z *= gd;
      v.speed = v.vel.x * fx + v.vel.z * fz; v.slip = 0; v.pAng = 0; v.bank = 0; v.climb = v.vy;
      v.pos.x += v.vel.x * dt; v.pos.z += v.vel.z * dt;
      return;
    }
    var burning = !!v.burning, pw = v.power || 1;
    var thrIn = pilot ? clamp(c.throttle || 0, -1, 1) : 0;
    if (pilot && !burning) v.thr = clamp((v.thr || 0) + thrIn * 0.5 * dt, 0, 1);
    else v.thr = max(0, (v.thr || 0) - (burning ? 0.08 : 0.5) * dt);
    var thr = v.thr * pw;
    v.rotorSpeed += ((pilot ? 0.25 + 0.75 * v.thr : 0) - v.rotorSpeed) * min(1, dt * 2);
    var pitchIn = (pilot && !burning) ? clamp(c.pitch || 0, -1, 1) : 0;
    var steerIn = (pilot && !burning) ? clamp(c.steer || 0, -1, 1) : 0;
    var brake = pilot ? clamp(c.brake || 0, 0, 1) : 1;
    var spd = max(0, v.speed), spd0 = spd, yawRate = 0;
    var rate = abs(steerIn) > abs(v.steerSm) || steerIn * v.steerSm < 0 ? 6 : 8;
    v.steerSm += clamp(steerIn - v.steerSm, -rate * dt, rate * dt);
    var onG = alt <= 0.06 && v.vy <= 0.3, a, tgt = thr * s.maxSpeed;
    if (onG) {
      var vRot = vSt * 1.08;
      v.pos.y = gY; v.vy = 0;
      if (tgt > spd + 0.2 && thr > 0.02) a = min(s.accel, (tgt - spd) * 0.7 + 1.0); else a = -(1.6 + spd * 0.05);
      a -= s.brakeD * brake;
      spd = max(0, spd + a * dt);
      yawRate = steerIn * 0.95 * (0.3 + 0.7 * min(1, spd / 6)) / (1 + spd / (vSt * 0.8));
      v.bank += (0 - v.bank) * min(1, dt * 6);
      if (spd >= vRot) v.pAng += pitchIn * 0.6 * dt; else v.pAng += (0 - v.pAng) * min(1, dt * 3);
      if (pitchIn <= 0.05) v.pAng *= Math.exp(-0.9 * dt);
      v.pAng = clamp(v.pAng, 0, 0.4);
      if (v.pAng > 0.06 && spd >= vRot * 0.98) { v.vy = max(0.35, spd * sin(v.pAng)); v.pos.y += v.vy * dt; } // rotate: lift-off
      v.stall = 0;
    } else {
      var liftK = clamp((spd - vSt * 0.72) / (vSt * 0.28), 0, 1);
      var auth = clamp((spd - vSt * 0.45) / (vSt * 0.55), 0.15, 1.2);
      v.pAng += pitchIn * 0.8 * auth * dt;
      if (pitchIn === 0) v.pAng *= Math.exp(-0.32 * dt); // gentle auto-level
      if (liftK < 1 && v.pAng > -0.6) v.pAng -= (1 - liftK) * 0.8 * dt; // stalled: nose drops
      if (burning) v.pAng += (-0.6 - v.pAng) * min(1, dt * 0.5);
      if (v.pos.y > 360 && v.pAng > 0) v.pAng *= Math.exp(-3 * dt);
      v.pAng = clamp(v.pAng, -1.0, 0.8);
      a = clamp((tgt - spd) * 0.5, -4.5, s.accel) - sin(v.pAng) * 15 - 3 * brake * (pilot ? 1 : 0);
      spd = max(0, spd + a * dt);
      var vyT = spd * sin(v.pAng) - (1 - liftK) * 26;
      v.vy += (vyT - v.vy) * min(1, dt * 3);
      var bankT = steerIn * 0.95 * (0.3 + 0.7 * liftK);
      v.bank += (bankT - v.bank) * min(1, dt * 2.4);
      var turnK = clamp(vSt * 1.5 / max(spd, 1), 0.45, 1);
      yawRate = clamp(sin(v.bank) * 1.2 * turnK * (0.4 + 0.6 * liftK), -1.2, 1.2);
      v.pos.y += v.vy * dt;
      var stl = liftK < 0.8 && alt > 1.5 ? 1 : 0;
      if (stl && !v.stall && v.driver === 'player' && (v.stallCd || 0) <= 0) { v.stallCd = 4; emit('killFeed', { text: '失速警告！壓下機頭（↑）並加油門（W）' }); }
      v.stall = stl;
      if (v.pos.y <= gY) { // touchdown
        var imp = max(0, -v.vy), dmg = 0;
        dmg += imp > 5 ? (imp - 5) * 24 : 0;
        if (imp > 1) { dmg += abs(v.bank) > 0.4 ? (abs(v.bank) - 0.4) * 60 : 0; dmg += v.pAng < -0.12 ? (-0.12 - v.pAng) * 90 : 0; }
        v.pos.y = gY; v.vy = 0; v.pAng = max(0, v.pAng) * 0.4; v.bank *= 0.3;
        if (imp > 1.5) v.landImp = max(v.landImp, imp * 0.5);
        if (imp > 6) crashEffects(v, imp, v.pos.x, v.pos.z);
        if (imp > 13 || burning) { explode(v); return; }
        if (dmg > 0) {
          damage(v, dmg, undefined, undefined, 'crash');
          if (v.driver === 'player' && dmg > 20 && Game.damagePlayer) Game.damagePlayer(min(25, dmg * 0.15), 'vehicle');
          if (v.dead || v.burning) emit('killFeed', { text: '著陸過猛！飛機受損' });
        }
        if (waterAt(v.pos.x, v.pos.z) && imp > 3) damage(v, imp * 10, undefined, undefined, 'crash');
      }
    }
    if (v.stallCd > 0) v.stallCd -= dt;
    v.yaw += yawRate * dt; v.yawRate = yawRate;
    fx = sin(v.yaw); fz = cos(v.yaw);
    var hs = alt <= 0.06 && v.vy <= 0.3 ? spd : spd * cos(v.pAng);
    v.vel.x = fx * hs; v.vel.z = fz * hs;
    v.speed = spd; v.slip = 0; v.climb = v.vy; v.lastAcc = (spd - spd0) / max(dt, 1e-4);
    v.pos.x = clamp(v.pos.x + v.vel.x * dt, -1600, 1600); v.pos.z = clamp(v.pos.z + v.vel.z * dt, -1600, 1600);
  }
  function collidePlane(v) {
    if (!Game.world || !Game.world.collide || v.sunk || v.dead) return;
    var s = v.spec, alt = v.pos.y - (v.gY || 0), fx = sin(v.yaw), fz = cos(v.yaw), lx = cos(v.yaw), lz = -sin(v.yaw), ground = alt < 0.6;
    var pts = [[0, s.L * 0.42, 1.2], [0, 0, 1.5], [0, -s.L * 0.4, 1.0], [s.span * 0.42, 0, 0.9], [-s.span * 0.42, 0, 0.9]];
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i], px = v.pos.x + fx * p[1] + lx * p[0], pz = v.pos.z + fz * p[1] + lz * p[0];
      var c = worldCollide(px, pz, p[2]);
      if (!c || c.nx === undefined) continue;
      var top = roofTop(px, pz, p[2]); if (top === null) top = 6;
      if (v.pos.y > top + 0.3) continue; // clears the roof
      var pen = c.pen > 0 ? c.pen : 0.02, spd = abs(v.speed);
      v.pos.x += c.nx * pen; v.pos.z += c.nz * pen;
      var vn = v.vel.x * c.nx + v.vel.z * c.nz;
      if (ground && spd < 9) { // slow taxi bump
        if (vn < 0) { v.vel.x -= vn * c.nx; v.vel.z -= vn * c.nz; v.speed *= 0.6; if (-vn > 2.5) { damage(v, (-vn - 2) * 10, undefined, undefined, 'crash'); crashEffects(v, -vn, px, pz); } }
        continue;
      }
      crashEffects(v, max(spd, 8), px, pz);
      damage(v, 60 + spd * 5, c.nx, c.nz, 'crash');
      if (!v.dead && (spd > 14 || !ground)) explode(v);
      else if (!v.dead) v.speed *= 0.3;
      return;
    }
  }

  function step(v, dt) {
    if (v.spec.heli) return stepHeli(v, dt);
    if (v.spec.air) return stepPlane(v, dt);
    const { boat, bike } = v.spec;
    // A parked car still needs the ground, gravity, collision and water checks.
    if (!boat && !v.driver && !v.dead && !v.steerSm && v.vel.x === 0 && v.vel.z === 0 && dt > 0) {
      v.speed = v.slip = v.lastAcc = v.yawRate = 0;
    } else drive(v, dt);
    if (v.sinkT > 0) return;
    const floating = boat && v.inWater;
    const gY = v.gY = floating ? WL : groundAt(v.pos.x, v.pos.z);
    if (v.pos.y > gY + 0.002 || v.vy > 0) {
      v.vy -= 22 * dt;
      v.pos.y += v.vy * dt;
      if (v.pos.y <= gY) {
        if (v.vy < 0) {
          var imp = -v.vy;
          v.landImp = max(v.landImp, imp);
          v.vy = v.vy < -4 ? -v.vy * (boat ? 0.1 : 0.25) : 0;
          if (v.dead) {
            v.tumX *= 0.3;
            v.tumZ *= 0.3;
          }
          if (bike && imp > 12) bikeFall(v, imp);
          if (floating && imp > 3) for (var k = 0; k < 8; k++) foam(v.pos.x + rnd(-1, 1), WL + 0.1, v.pos.z + rnd(-2, 2), rnd(-2, 2), rnd(2, 4), rnd(-2, 2), 0xffffff, 0.8, 0.4, 1.2, 0.8, -9);
        }
        v.pos.y = gY;
      }
    } else if (v.pos.y < gY) {
      var rise = gY - v.pos.y;
      // following a ramp upward keeps vertical speed so cars launch off the lip
      v.vy = (!boat && rise <= max(0.12, abs(v.speed) * dt * 0.6)) ? min(12, rise / dt) : 0;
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
    if (s.heli && !v.dead) return; // helicopters settle on the water surface like floats
    if (v.pos.y > WL + 0.4 || v.vy > 0.5) return; // airborne / on a bridge deck
    if (!waterAt(v.pos.x, v.pos.z)) return;
    v.sinkT = 0.001;
    v.sinkY0 = v.pos.y;
    v.vy = 0;
    v.engineOn = false;
    v.signal = v.sigMan = v.sigAuto = 0;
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
    const n = min(10, (3 + impact / 3) | 0);
    for (var i = 0; i < n; i++) fire(x, 0.6, z, rnd(-5, 5), rnd(1, 5), rnd(-5, 5), 0xffcc66, rnd(0.25, 0.5), 0.2, 0.05, 1, -10);
    if (impact > 8) smoke(x, 0.8, z, 0, 1, 0, 0xcccccc, 0.9, 0.8, 2.4, 0.5, 0.3);
  }

  function collideWorld(v) {
    if (!Game.world || !Game.world.collide || v.sunk) return;
    if (v.spec.heli) { collideHeli(v); return; }
    if (v.spec.air) { collidePlane(v); return; }
    const { spec, pos, vel } = v, r = spec.W * .5 + .05;
    offsets[0] = spec.L * .3;
    offsets[2] = -offsets[0];
    const fx = sin(v.yaw), fz = cos(v.yaw);
    var maxImpact = 0, hitNx = 0, hitNz = 0, hitX = 0, hitZ = 0;
    for (var iter = 0; iter < 2; iter++) {
      let contact = false;
      for (var i = 0; i < offsets.length; i++) {
        const px = pos.x + fx * offsets[i], pz = pos.z + fz * offsets[i];
        const c = worldCollide(px, pz, r);
        if (!c) continue;
        contact = true;
        const { nx, nz } = c;
        if (nx === undefined || nz === undefined) {
          if (c.x !== undefined) {
            pos.x += c.x - px;
            pos.z += c.z - pz;
          }
          continue;
        }
        const pen = c.pen > 0 ? c.pen : .01;
        pos.x += nx * pen;
        pos.z += nz * pen;
        const impact = -(vel.x * nx + vel.z * nz);
        if (!(impact > 0)) continue;
        vel.x = (vel.x + 1.25 * impact * nx) * .97;
        vel.z = (vel.z + 1.25 * impact * nz) * .97;
        if (impact > maxImpact) {
          maxImpact = impact;
          hitNx = nx;
          hitNz = nz;
          hitX = px;
          hitZ = pz;
        }
      }
      // Without penetration the next pass would query the exact same three points.
      if (!contact) break;
    }
    if (maxImpact > 6) {
      if (maxImpact > 13) bikeFall(v, maxImpact);
      dentHit(v, -hitNx, -hitNz, maxImpact);
      if (v.crashCd <= 0) {
        damage(v, min(v.maxHp * .3, (maxImpact - 6) * 1.45 / (spec.bike ? 1.5 : spec.mass * .55 + .45)));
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
  // Resolve the first overlap only. Long vehicles also sample the centre.
  function collidePair(a, b) {
    const minD = (a.width + b.width) * .5;
    const longA = a.length > 6.5, longB = b.length > 6.5;
    const da = a.length * (longA ? .3 : .25), db = b.length * (longB ? .3 : .25);
    const axOff = sin(a.yaw) * da, azOff = cos(a.yaw) * da;
    const bxOff = sin(b.yaw) * db, bzOff = cos(b.yaw) * db;
    for (let m = 1; m >= -1; m -= longA ? 1 : 2) {
      const ax = a.pos.x + axOff * m, az = a.pos.z + azOff * m;
      for (let n = 1; n >= -1; n -= longB ? 1 : 2) {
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
      var p = arr[i];
      if (!p || p.alive === false || p.state === 'dead' || !p.takeHit) continue;
      var pp = pedPos(p);
      if (!pp) continue;
      var dx = pp.x - v.pos.x, dz = pp.z - v.pos.z;
      if (dx * dx + dz * dz > 25) continue;
      var lf = dx * fx + dz * fz, ll = dx * lx + dz * lz;
      if (abs(lf) < hl && abs(ll) < hw) {
        if (p._vhit !== undefined && t - p._vhit < 0.4) continue;
        p._vhit = t;
        p.takeHit(30 + abs(v.speed) * 3, 'vehicle');
        v.vel.x *= 0.97;
        v.vel.z *= 0.97;
        damage(v, 1);
        if (v.driver === 'player') smoke(pp.x, 0.8, pp.z, rnd(-1, 1), 2, rnd(-1, 1), 0xaa1111, 0.5, 0.2, 0.5, 0.9, 0);
      }
    }
  }
  function runOverPeds(v) {
    if (v.dead || abs(v.speed) < 5) return;
    if ((v.spec.heli || v.spec.air) && v.pos.y - (v.gY || 0) > 1.5) return;
    var st = Game.state, t = st.time || 0;
    var fx = sin(v.yaw), fz = cos(v.yaw), lx = fz, lz = -fx;
    var hw = v.width / 2 + 0.35, hl = v.length / 2 + 0.2;
    if (st.peds) runOverList(v, st.peds, t, fx, fz, lx, lz, hw, hl);
    if (st.cops) runOverList(v, st.cops, t, fx, fz, lx, lz, hw, hl);
  }

  // lights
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
    const key = head | (tail << 2) | (sl ? 16 : 0) | (sr ? 32 : 0) | (pol << 6) | (alive ? 0 : 256) | (nav << 9) | (dark ? 1024 : 0);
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
    if (R.sign) setLamp(g, R.sign, alive ? [1, dark ? .85 : .7, .2] : [.15, .15, .15]);
    setLamp(g, R.nl, port[nav]);
    setLamp(g, R.nr, starboard[nav]);
    setLamp(g, R.nw, sternLight[nav]);
    g.attributes.color.needsUpdate = true;
  }

  // Alpha and size by anchor kind. Reverse lights use the white navigation light color.
  let GLOW, glowFrame = 0;
  const GLOWC = [[1, 0.93, 0.78], [1, 0.12, 0.08], [1, 0.62, 0.08], [1, 0.62, 0.08], [1, 0.1, 0.1], [0.2, 0.35, 1], [1, 0.12, 0.1], [0.15, 1, 0.3], [1, 1, 0.95]];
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
      if (ls.head !== 2 && !ls.tail && !ls.sl && !ls.sr && !ls.pol && !ls.nav) continue;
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
        putRgb(col, n * 4, GLOWC[kind === 1 && ls.tail === 3 ? 8 : kind]);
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

  // visuals
  function turnWheels(info, rotation, steer, speed) {
    const s = info.spec;
    let angle = steer * s.steer * .8;
    if (s.bike) angle *= .6 / (1 + abs(speed) / 8);
    const spin = info.lastSpin !== rotation, turn = info.lastSteer !== angle;
    if (!spin && !turn) return;
    info.lastSpin = rotation;
    info.lastSteer = angle;
    for (let i = 0; i < info.pivots.length; i++) {
      const rec = info.pivots[i];
      if (rec.gone) continue;
      if (spin) rec.mesh.rotation.x = rotation;
      if (spin && rec.extra) rec.extra.rotation.x = rotation;
      if (turn && rec.front) rec.pivot.rotation.y = angle;
    }
    if (turn && info.steerG) info.steerG.rotation.y = -steer * .45;
  }
  let _pv = null;
  function visuals(v, dt, near, tod, d2) {
    var m = v.mesh, info = v.info, s = v.spec;
    m.position.copy(v.pos);
    if (m.rotation.y !== v.yaw) m.rotation.y = v.yaw;
    info.nearVis = near && m.visible;
    var lodD = isLow() ? 26 : 48;
    setLod(v, (!v.dead && d2 > lodD * lodD) ? 1 : 0);
    if (s.jet && !v.dead) updateJetGear(info, dt, v.pos.y - v.gY, v.vy);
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
      if (!alive) {
        tp = 0;
        tr = 0.1;
        bump = 0;
      }
    } else if (s.bike) {
      tp = alive ? clamp(-v.accSm * 0.002, -0.04, 0.04) : 0;
      tr = 0;
      bump = alive ? sin(T * 17 + v.phase) * 0.004 * spd : 0;
    } else if (s.heli) {
      var hf = alive && (v.rotorSpeed || 0) > 0.6 && v.pos.y - (v.gY || 0) > 0.4;
      tp = hf ? clamp(v.speed * 0.0042 - v.accSm * 0.0025, -0.1, 0.2) : 0;
      tr = hf ? clamp(-(v.yawRate || 0) * 0.14 - (v.slip || 0) * 0.015, -0.24, 0.24) : 0;
      bump = alive ? sin(T * 31 + v.phase) * 0.012 * (v.rotorSpeed || 0) : 0;
    } else if (s.air) {
      var aalt = v.pos.y - (v.gY || 0), agr = aalt < 0.15;
      tp = alive ? -(v.pAng || 0) : 0; tr = alive ? -(v.bank || 0) : 0;
      bump = alive ? (agr ? sin(T * 23 + v.phase) * 0.012 * min(1, abs(v.speed) / 12) : 0) + sin(T * 41 + v.phase) * 0.006 * (v.rotorSpeed || 0) : 0;
    } else {
      tp = alive ? clamp(-v.accSm * 0.0034, -0.06, 0.06) : 0;
      tr = alive ? clamp((v.yawRate || 0) * v.speed * 0.0042, -0.1, 0.1) : 0;
      bump = alive ? (sin(T * 17 + v.phase) * 0.006 + sin(T * 7.3 + v.phase * 2) * 0.006) * spd : 0;
    }
    if (v.landImp > 0) {
      v.hvV -= v.landImp * 0.12;
      v.landImp = 0;
    }
    if (v.hvImp > 0) {
      v.hvV += v.hvImp * 0.05;
      v.pitchV += rnd(-1, 1) * v.hvImp * 0.05;
      v.rollV += rnd(-1, 1) * v.hvImp * 0.07;
      v.hvImp = 0;
    }
    v.pitchV += (-90 * (v.pitch - tp) - 11 * v.pitchV) * sdt;
    v.pitch += v.pitchV * sdt;
    v.rollV += (-90 * (v.roll - tr) - 11 * v.rollV) * sdt;
    v.roll += v.rollV * sdt;
    v.hvV += (-140 * (v.hv - bump) - 14 * v.hvV) * sdt;
    v.hv += v.hvV * sdt;
    const plim = s.air ? 1.25 : .2, rlim = s.air ? 1.2 : .25;
    v.pitch = clamp(v.pitch, -plim, plim);
    v.roll = clamp(v.roll, -rlim, rlim);
    v.hv = clamp(v.hv, -0.2, s.boat ? 0.45 : 0.2);
    var bg = info.bodyG;
    if (v.sinkT > 0) { // nose dives as it sinks
      var kk = min(1, v.sinkT / 3), f = min(1, dt * 2);
      bg.rotation.x += (0.32 * kk - bg.rotation.x) * f;
      bg.rotation.z += (0.12 * kk * v.hoodSkew - bg.rotation.z) * f;
      bg.position.y += (0 - bg.position.y) * f;
      bg.position.z = 0;
    } else if (v.dead && !s.boat) {
      if (v.pos.y - (v.gY || 0) > 0.01) {
        bg.rotation.x += v.tumX * dt;
        bg.rotation.z += v.tumZ * dt;
      }
      else {
        bg.rotation.x += (0.08 - bg.rotation.x) * min(1, dt * 4);
        bg.rotation.z += ((s.bike ? 1.3 : -0.1) - bg.rotation.z) * min(1, dt * 4);
      }
      bg.position.y += (-0.1 - bg.position.y) * min(1, dt * 4);
      bg.position.z = 0;
    } else if (s.bike) {
      var leanT;
      if (v.fallen) leanT = 1.35 * v.fallSide;
      else if (!v.driver && abs(v.speed) < 0.5) leanT = -0.17; // on the side stand
      else leanT = -Math.atan(clamp(v.speed * (v.yawRate || 0) / 9.8, -1.2, 1.2));
      v.lean += (leanT - v.lean) * min(1, dt * (v.fallen ? 5 : 7));
      var wl = (v.driver && !v.fallen && v.control.throttle > 0.9 && v.speed > 1 && ((v.speed < 17 && v.accSm > 7) || (v.wheelie > 0.05 && v.speed < 24))) ? 0.34 : 0;
      v.wheelie += (wl - v.wheelie) * min(1, dt * (wl > v.wheelie ? 2.2 : 4));
      var th = v.pitch - v.wheelie, zr = -0.7; // wheelie pivots about the rear contact patch
      bg.rotation.x = th;
      bg.rotation.z = v.lean;
      bg.position.y = v.hv + zr * sin(th);
      bg.position.z = zr * (1 - cos(th));
    } else {
      // The pitch spring can lag touchdown. Keep the nose wheel above the runway.
      const pitch = s.jet ? min(v.pitch, max(0, aalt) / info.tpl.wheels[0].z) : v.pitch;
      if (bg.rotation.x !== pitch) bg.rotation.x = pitch;
      if (bg.rotation.z !== v.roll) bg.rotation.z = v.roll;
      bg.position.y = v.hv - (!s.boat && v.hp / v.maxHp < 0.3 ? 0.04 : 0);
    }
    // hood: pops with damage (detached on explosion)
    if (alive) {
      var hpf = v.hp / v.maxHp;
      if (info.hood && (hpf < .5 || v.hoodDmg || v.hoodPop)) {
        var pop = hpf < 0.3 ? 0.55 : (hpf < 0.5 ? 0.16 : 0) + v.hoodDmg * 0.14;
        v.hoodPop += (pop - v.hoodPop) * min(1, dt * 5);
        info.hoodPivot.rotation.x = -v.hoodPop;
        const twist = v.hoodDmg * .05 * v.hoodSkew;
        if (info.hood.rotation.z !== twist) info.hood.rotation.z = twist;
        info.hood.scale.z = 1 - v.hoodDmg * 0.14;
      }
      var k = 0.5 + 0.5 * hpf;
      info.bodyMat.color.setRGB(k, k, k);
    }
    // wheels / fork / outboard
    if (info.rider) info.rider.visible = alive && !!v.driver && !v.fallen;
    spinRotor(info, dt, v.rotorSpeed || 0);
    v.wheelRot += v.speed * dt / (s.wr || 0.3);
    turnWheels(info, v.wheelRot, v.steerSm, v.speed);
    var cs = v.control.steer;
    if (alive && v.driver !== 'player' && abs(cs) > 0.4) {
      v.sigDir = cs > 0 ? 1 : -1;
      v.sigT = 1.4;
    }
    else if (v.sigT > 0) v.sigT -= dt;
    updateLamps(v, tod);
    // beam cone for non-player cars at night
    if (info.cone) info.cone.visible = alive && isDark(tod) && info.headState === 2 && v !== _pv && !isLow() && d2 < 70 * 70;
    updateContactShadow(info, v.pos, v.gY, v.sinkT > 0);
  }

  // effects (fire/smoke/skids/wake)
  function fxUpdate(v, dt, near) {
    if (v.sinkT > 0) { // bubbles only
      v.burning = false;
      if (v.dead) v.deadTime += dt;
      if (near && Math.random() < dt * (v.sinkT < 4 ? 14 : 3)) foam(v.pos.x + rnd(-0.4, 0.4) * v.width, WL + 0.05, v.pos.z + rnd(-0.3, 0.3) * v.length, 0, rnd(0.3, 0.8), 0, 0xffffff, rnd(0.6, 1.1), 0.3, 1.0, 0.7, 0);
      return;
    }
    const hpf = v.hp / v.maxHp;
    if (v.dead) {
      v.deadTime += dt;
      if (v.fireT > 0) v.fireT -= dt;
    }
    const burning = v.dead ? v.fireT > 0 : hpf < .12;
    const smoking = v.dead || hpf < .5;
    if (v.burning && !v.dead) {
      v.burnT -= dt;
      if (v.burnT <= 0) { explode(v); return; }
    }
    v.power = v.burning ? .5 : hpf < .25 ? .75 : 1;
    if (!v.dead && !v.burning && hpf < 0.12) {
      v.hp -= max(1.2, v.maxHp * 0.008) * dt;
      if (v.hp <= 0) {
        v.hp = 0;
        explode(v);
        return;
      }
    }
    if (!near) return;
    const { x, z } = v.pos, low = isLow(), L = v.length;
    const fxv = sin(v.yaw), fzv = cos(v.yaw), lxv = fzv, lzv = -fxv;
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
    if (s.heli) { // rotor wash near the ground
      var halt = v.pos.y - (v.gY || 0);
      if (halt < 8 && (v.rotorSpeed || 0) > 0.5 && Math.random() < dt * (low ? 10 : 24)) {
        var ha = Math.random() * 6.28, hr = rnd(1, 5), onW = waterAt(x, z);
        if (onW) foam(x + cos(ha) * hr, WL + 0.1, z + sin(ha) * hr, cos(ha) * 5, rnd(0.2, 0.8), sin(ha) * 5, 0xffffff, 0.8, 0.5, 1.8, 0.6, 0);
        else smoke(x + cos(ha) * hr, (v.gY || 0) + 0.2, z + sin(ha) * hr, cos(ha) * 6, rnd(0.2, 0.8), sin(ha) * 6, 0xc8bfa8, 0.9, 0.6, 2.2, 0.35, 0);
      }
      return;
    }
    if (s.air) { // jet exhaust flame / prop wash dust
      var aalt2 = v.pos.y - (v.gY || 0), tx0 = x - fxv * L * 0.5, tz0 = z - fzv * L * 0.5;
      if (s.jet && v.driver && v.thr > 0.2 && Math.random() < dt * (low ? 22 : 48)) {
        for (w = -1; w <= 1; w += 2) fire(tx0 + lxv * w * 0.5, v.pos.y + 1.6, tz0 + lzv * w * 0.5, -fxv * (3 + v.thr * 6), rnd(-0.2, 0.2), -fzv * (3 + v.thr * 6), v.thr > 0.85 ? 0xffd070 : 0xff8830, 0.16, 0.5 + 0.5 * v.thr, 0.1, 0.9, 0);
      }
      if (aalt2 < 3 && v.thr > 0.35 && v.driver && Math.random() < dt * (low ? 8 : 18)) smoke(tx0 + rnd(-1, 1), (v.gY || 0) + 0.3, tz0 + rnd(-1, 1), -fxv * 3 + rnd(-2, 2), rnd(0.2, 0.8), -fzv * 3 + rnd(-2, 2), 0xc8bfa8, 0.9, 0.6, 2.2, 0.3, 0);
      return;
    }
    // sliding -> skid marks + tyre smoke
    var sl = abs(v.slip), c = v.control;
    var slide = (sl > 2.4 && sp + sl > 6) || (c.handbrake && sp > 6) || (c.brake > 0.75 && sp > 13) || (c.throttle > 0.95 && sp < 9 && sp > 0.5 && sl > 1.5);
    if (!slide || v.pos.y - (v.gY || 0) > .3) {
      v.sk[0] = v.sk[1] = 0;
      return;
    }
    const wzr = s.bike ? -.7 : -s.L * (v.type === 'truck' ? .3 : .31), xw = s.bike ? 0 : s.W / 2 - .13;
    const vm = sqrt(v.vel.x * v.vel.x + v.vel.z * v.vel.z), gy = (v.gY || 0) + .06;
    const hxn = vm > .5 ? v.vel.x / vm : fxv, hzn = vm > .5 ? v.vel.z / vm : fzv;
    const nx = -hzn * .12, nz = hxn * .12, P = v.skP;
    for (let i = 0; i < (s.bike ? 1 : 2); i++) {
      var side = i === 0 ? 1 : -1;
      var wx = x + fxv * wzr + lxv * side * xw, wz = z + fzv * wzr + lzv * side * xw;
      const o = i * 6, first = !SK || !v.sk[i];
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

  // module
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
    M.night = false;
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

  // v8.4: one-time showcase seeding (no world.js changes): 2 jet-skis in the Neon Marina basin, 1 parked helicopter on open flat ground near the spawn
  var seeded = false;
  function segDist(px, pz, ax, az, bx, bz) {
    var dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz, t = l2 > 0 ? clamp(((px - ax) * dx + (pz - az) * dz) / l2, 0, 1) : 0;
    var ex = ax + dx * t - px, ez = az + dz * t - pz; return Math.sqrt(ex * ex + ez * ez);
  }
  function nearRoad(x, z, d) {
    var roads = Game.world && Game.world.roads; if (!roads) return false;
    for (var i = 0; i < roads.length; i++) { var l = roads[i]; if (!l || !l.length) continue; for (var j = 0; j < l.length; j++) { var a = l[j], b = l[(j + 1) % l.length]; if (a && b && segDist(x, z, a.x, a.z, b.x, b.z) < d) return true; } }
    return false;
  }
  function seedWorld() {
    var W = Game.world; if (!W || !W.spawnPoints) return;
    seeded = true;
    try {
      var mb = W.spawnPoints.marinaBoats || [], n = 0, i, r, a;
      for (i = 0; i < mb.length && n < 2; i++) {
        var done = false;
        for (r = 0; r < 24 && !done; r += 6) for (a = 0; a < 8 && !done; a++) {
          var x = mb[i].x + cos(a * 0.785) * r, z = mb[i].z + sin(a * 0.785) * r;
          if (waterAt(x, z) && waterAt(x + 3, z) && waterAt(x - 3, z) && waterAt(x, z + 3) && waterAt(x, z - 3) && !worldCollide(x, z, 2.5)) { var jv = spawn('jetski', x, z, mb[i].yaw || 0, {}); jv.seeded = true; n++; done = true; }
        }
      }
      var sp = W.spawnPoints.player || { x: 0, z: 0 }, found = false;
      for (r = 30; r < 220 && !found; r += 10) for (a = 0; a < 20 && !found; a++) {
        var hx = sp.x + cos(a * 0.314) * r, hz = sp.z + sin(a * 0.314) * r;
        if (waterAt(hx, hz) || worldCollide(hx, hz, 9) || nearRoad(hx, hz, 14) || abs(groundAt(hx, hz)) > 0.3) continue;
        var hv = spawn('helicopter', hx, hz, a * 0.314, {}); hv.seeded = true; found = true;
      }
      // v8.6 airfield: 2 parked light planes + 1 jet at the stalls world.js laid out; else (no airfield) one plane on open flat ground near the spawn
      var ap = W.airport;
      if (ap && ap.spots) {
        for (i = 0; i < ap.spots.length && i < 2; i++) { var pl = spawn('plane', ap.spots[i].x, ap.spots[i].z, ap.spots[i].yaw, {}); pl.seeded = true; }
        if (ap.jetSpot) { var jt = spawn('jet', ap.jetSpot.x, ap.jetSpot.z, ap.jetSpot.yaw, {}); jt.seeded = true; }
      } else {
        found = false;
        for (r = 60; r < 260 && !found; r += 10) for (a = 0; a < 20 && !found; a++) {
          var qx = sp.x + cos(a * 0.314 + 0.15) * r, qz = sp.z + sin(a * 0.314 + 0.15) * r;
          if (waterAt(qx, qz) || worldCollide(qx, qz, 12) || nearRoad(qx, qz, 16) || abs(groundAt(qx, qz)) > 0.3) continue;
          var pl2 = spawn('plane', qx, qz, a * 0.314, {}); pl2.seeded = true; found = true;
        }
      }
    } catch (e) { console.error('[vehicle] seed', e); }
  }

  function update(dt, game) {
    if (!ready) initAll();
    T += dt;
    const st = Game.state, list = st.vehicles, tod = st.timeOfDay ?? .5;
    RAIN = st.weather?.rain || 0;
    HAS_WATER = typeof Game.world?.isWater === 'function';
    WL = waterLevel();
    if (!seeded && st.running && Game.world && Game.world.spawnPoints) seedWorld();
    updateReflection((tod < .24 || tod > .76) && !st.interior, list);
    refreshEnvIntensity();
    syncIntensity(M.trim, 1.18);
    syncIntensity(M.glass, 1.35);
    const sub = max(1, Math.ceil(dt / .0167)), sdt = dt / sub, pp = st.player?.pos;
    _pv = st.player?.vehicle;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      v.crashCd -= dt;
      v.dentCd -= dt;
      if (v.driver === 'player') {
        if (v.spec.heli) readHeliInput(v, dt);
        else if (v.spec.air) readPlaneInput(v, dt);
        else readPlayerInput(v, dt);
      }
      else if (!v.driver && !v.dead) resetControl(v, .6);
    }
    for (let s = 0; s < sub; s++) {
      for (let i = 0; i < list.length; i++) step(list[i], sdt);
      collideVehicles(list);
      for (let i = 0; i < list.length; i++) collideWorld(list[i]);
    }
    for (let i = list.length - 1; i >= 0; i--) {
      const v = list[i];
      waterCheck(v, dt);
      v.engineOn = !v.dead && !(v.sinkT > 0) && !v.fallen;
      const d2 = pp ? distance2(v.pos, pp) : 0, near = d2 < 110 * 110;
      runOverPeds(v);
      fxUpdate(v, dt, near);
      visuals(v, dt, near, tod, d2);
      if ((v.dead && v.deadTime > 60 && d2 > 900) || (v.sunk && v.deadTime > 8)) {
        disposeVehicle(v);
        list.splice(i, 1);
      }
    }
    for (let i = 0; i < remoteVisuals.length; i++) syncRemote(remoteVisuals[i], dt);
    writeGlows(list);
    // keep player in sync with vehicle
    const player = st.player, pv = player?.vehicle;
    if (pv?.dead) player.vehicle = null;
    else if (pv) {
      player.pos?.copy(pv.pos);
      player.yaw = pv.yaw;
    }
    // player headlight spot
    if (spot) {
      const on = pv && !pv.dead && isDark(tod);
      spot.intensity = lerp(spot.intensity, on ? 180 : 0, min(1, dt * 8));
      if (pv) {
        const { x, y, z } = pv.pos, fx = sin(pv.yaw), fz = cos(pv.yaw);
        spot.position.set(x + fx * pv.length * .45, y + .8, z + fz * pv.length * .45);
        spotTarget.position.set(x + fx * 22, y, z + fz * 22);
      }
    }
    // particles / skids / debris
    if (Game.renderer && Game.camera) {
      const rh = Game.renderer.domElement?.height ?? 800;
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
  function syncRemote({ mesh, info }, dt) {
    syncBodyEnv(info);
    updateContactShadow(info, mesh.position);
    // Police aircraft move their mesh directly and never call vis.update.
    if (dt && info.gear && !info.gear.poseDriven) remoteJetGear(info, dt);
  }
  function remoteJetGear(info, dt, pose) {
    const { x, y, z } = info.group.position;
    const gear = info.gear;
    const ground = Number.isFinite(pose?.gY) ? pose.gY :
      Game.wq.world()?.groundHeight?.(x, z);
    // Smooth packet steps before estimating approach time. Ignore teleports.
    const dy = y - gear.lastY;
    const vy = dt > 0 && abs(dy) <= 120 * dt + 2 ? clamp(dy / dt, -120, 120) : 0;
    gear.lastY = y;
    gear.vy = lerp(gear.vy || 0, vy, min(1, dt * 6));
    updateJetGear(info, dt, Number.isFinite(ground) ? y - ground : 0, gear.vy);
  }

  function spinRotor(info, dt, speed) {
    if (!info.rotorG) return;
    info.rotorG.rotation[info.rotAxis] += dt * speed * (info.rotAxis === 'z' ? 48 : 34);
    if (info.tailG) info.tailG.rotation.x += dt * speed * 55;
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
        const speed = num(+pose?.speed), steer = num(+pose?.steer);
        if (!(dt > 0) || !Number.isFinite(dt)) dt = 0;
        if (s.jet) {
          info.gear.poseDriven = true;
          remoteJetGear(info, dt, pose);
        }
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
        } else if (s.heli || s.air) {
          const rotor = clamp(num(pose?.rotorSpeed, 1), 0, 1);
          if (s.air) {
            // The wire carries pAng and bank, opposite to body X and Z.
            bg.rotation.x = -clamp(num(pose?.pitch), -1, .8);
            bg.rotation.z = -clamp(num(pose?.bank, clamp(steer, -1, 1) * .7), -.95, .95);
          } else {
            // Helicopters do not send the local spring angles or lateral slip.
            const flying = rotor > .6 && (!Number.isFinite(pose?.gY) || info.group.position.y - pose.gY > .4);
            bg.rotation.x = flying ? clamp(speed * .0042, -.1, .2) : 0;
            bg.rotation.z = flying ? clamp(-steer * speed * .004, -.24, .24) : 0;
          }
          spinRotor(info, dt, rotor);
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
    if (s.jet) setLod(vis, 0);
    if (info.rider) info.rider.visible = true;
    refreshEnvIntensity();
    if (!M.night && Game.scene?.environment) clearEnv(info.bodyMat);
    syncRemote(vis);
    vis.setShadows(false);
    remoteVisuals.push(vis);
    return vis;
  }

  Game.vehicle = {
    spawn, createVisual, update, tryEnter, exit: () => exitVehicle(), damage, explode, honk,
    seatCount, repair, hpFraction, ignite: v => { if (v && !v.dead) startBurning(v); },
    isLowDetail: isLow, isHeli: type => !!SPECS[type]?.heli, isPlane: type => !!SPECS[type]?.air,
    isBoat, isBike, types: Object.keys(SPECS), specs: SPECS
  };
  Game.modules.vehicle = { init, update };
})();

