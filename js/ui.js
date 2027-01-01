/* js/ui.js — integrated with guo11223344 GTA-SWARM 09d9afc (v8.10) */
(function () {
  'use strict';
  const Game = window.Game;

  let MAP = 180, MAP_R = 90, MS = 0.9; // MS: minimap px per metre (animated zoom)
  let root, G;
  const el = {};
  let fpsOn = false, fpsAcc = 0, fpsFrames = 0, fpsVal = 0;
  let lastMoney = null, bannerT = 0, inited = false;
  let started = false, loadDone = false, pendingStart = false, loadT = 0;
  let best = 0, bestDirty = false, bestSaveT = 0;
  let lastHp = null, hurtAt = 0, lastRadio = null, lastDistrict = '';
  let mapHeld = false, FM = 900, clockStr = '08:00';
  const H = { fx: 0, fz: -1, theta: 0, bearing: 0 };
  let mission = { idx: 0, pos: null, beam: null, active: false, done: 0, t: 0, n: 0, type: 'delivery', stage: 0,
    state: 'wait', wait: 1.5, markers: [], targets: [], veh: null, vcol: '', acc: 0, tries: 0 };
  const FALLBACK_WP = [{ x: 120, z: 40 }, { x: -140, z: 150 }, { x: 60, z: -170 }, { x: -180, z: -90 }];
  // v4 key summary (ARCHITECTURE.md)
  const KEYS = [['W A S D', '移動 / 開車'], ['SHIFT', '奔跑'], ['空白鍵', '跳躍 / 手煞車'], ['滑鼠', '轉動視角'],
    ['左鍵 / E', '開槍'], ['右鍵', '瞄準'], ['1-4 / 滾輪', '切換武器'], ['按住 Q', '武器輪盤（慢動作）'], ['R', '換彈'],
    ['F', '上車 / 下車 / 進出室內'], ['G', '互動（商店、安全屋存檔、搶劫）'], ['C', '切換角色'], ['Z', '進出掩體（靠近矮牆／車輛）'], ['↑', '手機'],
    ['N', '切換電台'], ['M', '音樂靜音'], ['T', '快轉時間（單人）'], ['TAB', '按住：看地圖'], ['ESC / P', '暫停'],
    ['F3', '效能數據'], ['F4', '畫質切換'], ['H', '按喇叭'], ['Q / Z', '方向燈（駕駛時）'],
    ['Y', '互動（路人、販賣機、提款機）'], ['I', '背包'], ['X / V', '店門口購買醫療包 / 防彈衣'], ['空白鍵 × 2', '跳過過場'], ['ENTER', '聊天（連線時）'], ['B', '按住：計分板（連線時）']];
  let storyOn = false, selfEmit = false;
  const FF = ',"Microsoft JhengHei","PingFang TC","Noto Sans TC",sans-serif';
  const WPN_ZH = { fists: '拳頭', fist: '拳頭', pistol: '手槍', smg: '衝鋒槍', shotgun: '霰彈槍', vehicle: '撞擊', explosion: '爆炸' };
  const VEH_ZH = { sedan: '轎車', sports: '跑車', suv: '休旅車', truck: '卡車', police: '警車', muscle: '肌肉車', van: '廂型車', bike: '重機', motorcycle: '重機', boat: '快艇', convertible: '敞篷車', taxi: '計程車', bus: '巴士', pickup: '皮卡', limo: '加長禮車', ambulance: '救護車', supercar: '超跑', monster: '怪獸卡車', atv: '沙灘車', jetski: '水上摩托車', icecream: '冰淇淋車', helicopter: '直升機' };
  const { clamp, pick } = Game.u;
  const { makeCanvas } = Game.gfx;
  const { zoneAt } = Game.wq;
  const ctx = {};
  const rendered = new WeakMap();
  // Compare inputs before touching the DOM. Browsers normalize styles and HTML on assignment.
  function changed(node, key, next) {
    let values = rendered.get(node);
    if (!values) {
      values = Object.create(null);
      rendered.set(node, values);
    }
    if (values[key] === next) return false;
    values[key] = next;
    return true;
  }
  function text(node, value) {
    if (changed(node, 'text', value)) node.textContent = value;
  }
  function html(node, value) {
    if (changed(node, 'html', value)) node.innerHTML = value;
  }
  function style(node, key, value) {
    if (changed(node, key, value)) node.style[key] = value;
  }
  function toggle(node, name, on) {
    if (changed(node, name, !!on)) node.classList.toggle(name, !!on);
  }
  const display = (node, on) => style(node, 'display', on ? 'block' : 'none');
  const active = (node, on) => toggle(node, 'on', on);
  const living = o => o?.pos && o.alive !== false && o.state !== 'dead';
  const refPos = p => p.vehicle?.pos || p.pos;
  const metres = d => Math.round(d) + ' m';
  const S = () => Game.state;
  const P = () => S().player;
  const storyActive = () => !!S().story?.activeMission;
  const wpnZh = w => WPN_ZH[String(w?.id || '').toLowerCase()] || w?.name || w?.id || '';
  const zoneZh = z => z?.nameZh || z?.name || z?.id || '';
  const fmt = n => Math.floor(n || 0).toLocaleString('en-US');
  const nowMs = () => window.performance?.now?.() ?? Date.now();
  const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
  function esc(value) {
    const str = String(value ?? '');
    return /[&<>"]/.test(str) ? str.replace(/[&<>"]/g, c => escapes[c]) : str;
  }
  function replay(node, name = 'on') {
    node.classList.remove(name);
    void node.offsetWidth;
    node.classList.add(name);
  }

  function append(parent, cls, content, tag = 'div') {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (content != null) node.innerHTML = content;
    return parent.appendChild(node);
  }
  function replayMessage(node, label, duration, panel = node) {
    text(node, label);
    replay(panel);
    clearTimeout(panel.hideTimer);
    panel.hideTimer = setTimeout(() => panel.classList.remove('on'), duration);
  }
  function hexCol(c, def) {
    if (typeof c === 'number') return '#' + ('000000' + c.toString(16)).slice(-6);
    return (typeof c === 'string' && c) ? c : def;
  }
  function hashStr(s) {
    s = String(s || '');
    var h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return Math.abs(h);
  }
  function initials(n) {
    var p = String(n || '?').replace(/[^A-Za-z0-9一-鿿 ]/g, '').trim().split(/\s+/);
    return ((p[0] || '?')[0] + (p[1] ? p[1][0] : '')).toUpperCase();
  }
  const avatarCol = n => 'hsl(' + (hashStr(n) % 360) + ',72%,52%)';

  // districts / zones
  const DIST = [
    ['Sunset Beach', '日落海灘', 240, 0], ['Dockside Industrial', '碼頭工業區', 0, -220],
    ['Highland Park', '高地公園', 0, 220], ['Old Town', '舊城區', -220, 0],
    ['Downtown', '市中心', 0, 0], ['Eastside Heights', '東城高地', 150, 0], ['Riverside', '河畔區', -130, 0]
  ].map(([name, nameZh, x, z]) => ({ name, nameZh, x, z }));
  const Z_WATER = { name: 'Open Water', nameZh: '開放水域' }, Z_NONE = { name: 'Solara', nameZh: '索拉拉州' };
  const worldHalf = () => (G.world?.size || 600) / 2;
  function districtAt(x, z) {
    var h = worldHalf(), k = h / 300; // legacy layout scaled to the world size
    if (x >= 215 * k) return DIST[0];
    if (z <= -130 * k) return DIST[1];
    if (z >= 130 * k) return DIST[2];
    if (x <= -130 * k) return DIST[3];
    if (Math.abs(x) < 80 * k && Math.abs(z) < 80 * k) return DIST[4];
    return x > 0 ? DIST[5] : DIST[6];
  }
  function rawZone(x, z) {
    const zones = G.world?.zones;
    if (typeof G.world?.zoneAt !== 'function') {
      return zones?.find(q => q && x >= q.minX && x <= q.maxX && z >= q.minZ && z <= q.maxZ);
    }
    const zone = zoneAt(x, z);
    return typeof zone === 'string' ? zones?.find(q => q && (q.id === zone || q.name === zone)) : zone;
  }
  // The map calls the world's (x, z) API, even if the implementation ignores z.
  function isWaterAt(x, z) {
    if (typeof G.world?.isWater !== 'function') return x > worldHalf() * 0.967;
    try { return !!G.world.isWater(x, z); } catch { return false; }
  }
  function zoneInfo(x, z) {
    const zone = rawZone(x, z);
    if (zone?.name || zone?.id) return zone;
    if (G.world?.zones?.length) return isWaterAt(x, z) ? Z_WATER : Z_NONE;
    return districtAt(x, z);
  }
  const AVE = ['棕櫚', '海洋', '日落', '寬廣', '中央', '宏偉', '港灣', '榆樹', '雪松', '公園'];
  const STR = ['藤蔓', '林肯', '墨瑟', '碼頭', '中心', '聯合', '海灣', '山丘', '果園', '磨坊'];
  function streetAt(x, z) {
    var gx = Math.round(x / 75), gz = Math.round(z / 75);
    var dx = Math.abs(x - gx * 75), dz = Math.abs(z - gz * 75);
    if (dx < dz) return AVE[((gx % 10) + 10) % 10] + '大道';
    return STR[((gz % 10) + 10) % 10] + '街';
  }

  // persistence
  const loadBest = () => { best = parseInt(lsGet('gtaswarm.best'), 10) || 0; };
  function saveBest() {
    lsSet('gtaswarm.best', String(best));
    bestDirty = false;
  }
  const hasSave = () => !!(tryOr(() => G.story?.hasSave?.()) ?? lsGet('gtaswarm.save'));

  // start-screen art
  function drawSky(c, seed, color, win, minH, maxH) {
    const W = 1600, Hh = 300;
    let r = seed;
    function rnd() {
      r = (r * 16807) % 2147483647;
      return r / 2147483647;
    }
    var x = 0, blds = [];
    while (x < W) {
      var w = 40 + rnd() * 80, h = minH + rnd() * (maxH - minH);
      blds.push([x, w, h, rnd() < 0.3]);
      x += w + 2 + rnd() * 6;
    }
    for (var rep = 0; rep < 2; rep++) {
      var ox = rep * W;
      for (var i = 0; i < blds.length; i++) {
        var b = blds[i], bx = ox + b[0], by = Hh - b[2];
        c.fillStyle = color;
        c.fillRect(bx, by, b[1], b[2]);
        if (b[3]) { c.fillRect(bx + b[1] / 2 - 1, by - 24, 2, 24); }
        if (win) {
          c.fillStyle = win;
          for (var wy = by + 8; wy < Hh - 6; wy += 11) for (var wx = bx + 6; wx < bx + b[1] - 6; wx += 9) {
            var q = ((wx * 31 + wy * 17 + seed) % 7);
            if (q < 2) c.fillRect(wx, wy, 4, 5);
          }
        }
      }
    }
  }
  // palm tree silhouette as SVG path data (base bx,by; height h; lean dx)
  function palmPath(bx, by, h, lean, fr) {
    var tx = bx + lean, ty = by - h, cx = bx + lean * 0.15, cy = by - h * 0.55, d = '', i, N = 12, L = [], R = [];
    for (i = 0; i <= N; i++) {
      var t = i / N, it = 1 - t;
      var x = it * it * bx + 2 * it * t * cx + t * t * tx, y = it * it * by + 2 * it * t * cy + t * t * ty;
      var wdt = (h * 0.035) * (1 - t * 0.55);
      L.push((x - wdt).toFixed(1) + ' ' + y.toFixed(1));
      R.unshift((x + wdt).toFixed(1) + ' ' + y.toFixed(1));
    }
    d += 'M' + L.join(' L') + ' L' + R.join(' L') + 'Z';
    var n = fr || 9;
    for (i = 0; i < n; i++) {
      var a = -Math.PI + (i / (n - 1)) * Math.PI + (i % 2 ? 0.12 : -0.08), len = h * (0.33 + ((i * 37) % 10) / 70);
      var ex = tx + Math.cos(a) * len, ey = ty + Math.sin(a) * len * 0.45 + len * 0.42;
      var c1x = tx + Math.cos(a) * len * 0.55, c1y = ty + Math.sin(a) * len * 0.55 - len * 0.12;
      var c2x = tx + Math.cos(a) * len * 0.5, c2y = ty + Math.sin(a) * len * 0.5 + len * 0.06;
      d += 'M' + tx.toFixed(1) + ' ' + ty.toFixed(1) + ' Q' + c1x.toFixed(1) + ' ' + c1y.toFixed(1) + ' ' + ex.toFixed(1) + ' ' + ey.toFixed(1) +
        ' Q' + c2x.toFixed(1) + ' ' + c2y.toFixed(1) + ' ' + tx.toFixed(1) + ' ' + ty.toFixed(1) + 'Z';
    }
    return d;
  }
  function palmsSVG() {
    var d = palmPath(70, 620, 520, 70) + palmPath(215, 620, 380, -40, 8) + palmPath(1420, 620, 470, -60) + palmPath(1545, 620, 560, 30) + palmPath(1300, 620, 300, 25, 8);
    return '<svg viewBox="0 0 1600 600" preserveAspectRatio="xMidYMax slice"><path d="M0 560 Q400 535 800 552 T1600 548 L1600 600 L0 600Z" fill="#0b0313"/>' +
      '<path d="' + d + '" fill="#0d0316"/></svg>';
  }
  function duoSVG() {
    return '<svg viewBox="0 0 400 600" preserveAspectRatio="xMidYMax meet">' +
      '<defs><linearGradient id="uiDuoG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a0c3c"/><stop offset="1" stop-color="#07020c"/></linearGradient></defs>' +
      // Jace
      '<g class="j" fill="url(#uiDuoG)" stroke="#19d3c5" stroke-width="2.2" stroke-linejoin="round">' +
      '<path d="M222 338 L212 598 L246 598 L254 382 L258 382 L266 598 L300 598 L290 338 Z"/>' +
      '<path d="M195 168 Q173 232 178 332 L198 334 Q200 252 212 202 Z"/><path d="M315 168 Q340 236 332 332 L312 334 Q310 252 298 202 Z"/>' +
      '<path d="M193 166 Q255 148 317 166 L322 300 Q302 330 292 342 L220 342 Q206 330 188 300 Z"/>' +
      '<rect x="243" y="138" width="24" height="26"/><circle cx="255" cy="116" r="28"/>' +
      '<path d="M226 108 Q228 84 255 84 Q284 84 285 108 Q270 96 255 98 Q238 98 226 108Z" fill="#05010a"/></g>' +
      // Luna
      '<g class="l" fill="url(#uiDuoG)" stroke="#ff4fa3" stroke-width="2.2" stroke-linejoin="round">' +
      '<path d="M116 126 Q112 92 150 90 Q188 92 184 126 Q194 178 180 210 L120 210 Q106 178 116 126 Z" fill="#05010a"/>' +
      '<path d="M118 343 L122 598 L148 598 L150 397 L152 397 L156 598 L182 598 L184 343 Z"/>' +
      '<path d="M108 178 Q86 230 100 268 Q115 292 130 282 L124 268 Q110 254 120 214 Z"/><path d="M192 178 Q208 246 202 322 L188 324 Q188 252 180 210 Z"/>' +
      '<path d="M108 175 Q150 164 192 175 L186 255 Q178 275 172 285 Q190 320 186 347 L114 347 Q110 320 128 285 Q122 275 114 255 Z"/>' +
      '<rect x="141" y="148" width="18" height="20"/><circle cx="150" cy="130" r="24"/></g></svg>';
  }

  // DOM
  let menuSel = 0, panels;
  const uiRoot = () => document.getElementById('ui-root') || document.body.appendChild(
    Object.assign(document.createElement('div'), { id: 'ui-root' })
  );
  function buildDOM() {
    root = uiRoot();
    const slots = (...ids) => ids.map(id => `<div id="ui-${id}"></div>`).join('');
    const button = (cls, name, label) =>
      `<button class="ui-${cls}" data-ref="${name}Btn">${label}</button>`;
    const roomButton = (action, label, extra = '', ref = 'mp' + action) =>
      `<button id="ui-mp-${action.toLowerCase()}" class="ui-mbtn mp-btn${extra}" data-ref="${ref}">${label}</button>`;
    const icon = (letter, color, label) => `<div><b style="background:${color}">${letter}</b>${label}</div>`;
    const keys = KEYS.map(([key, action]) => `<div><b>${key}</b>${action}</div>`).join('');
    const apps = APPS.map(({ id, name, bg }) => `
      <div class="ph-app">
        <div class="ph-ic" style="background:${bg}">${ICON[id]}${id === 'swarmgram' ? '<span class="ph-badge" data-ref="phBadge"></span>' : ''}</div>
        <div class="ph-lbl">${name}</div>
      </div>`).join('');
    root.innerHTML = `
      <div id="ui-start">
        <div class="stars"></div>
        <div class="sun"></div>
        <canvas class="ui-sky l1" data-ref="sky" width="3200" height="300"></canvas>
        <div class="sea"></div>
        <div class="ui-palms">${palmsSVG()}</div>
        <div class="ui-duo">${duoSVG()}<div class="nm l">露娜</div><div class="nm j">傑斯</div></div>
        <div class="ui-scol">
          <div id="ui-logo">
            <div class="t1">GTA&middot;SWARM</div>
            <div class="vi">VI</div>
            <h1 id="ui-title">SOLARA</h1>
          </div>
          <div id="ui-sub">歡迎來到索拉拉</div>
          <div id="ui-menu" class="wait">
            ${button('mbtn', 'cont', '繼續遊戲')}
            ${button('mbtn', 'new', '新遊戲')}
            ${button('mbtn', 'mp', '多人連線')}
            ${button('mbtn ghost', 'ctl', '操作說明')}
          </div>
          <div id="ui-mp" data-ref="mpPanel">
            <div class="mp-title">多人連線</div>
            <div id="ui-mp-main" class="mp-view" data-ref="mpMain">
              <label class="mp-lbl">你的名字</label>
              <input id="ui-mp-name" class="mp-in" data-ref="mpName" type="text" maxlength="16" autocomplete="off" spellcheck="false">
              <div class="mp-row">
                ${roomButton('Host', '建立房間', ' big')}
                ${roomButton('JoinBtn', '加入房間', ' big alt')}
              </div>
              <div id="ui-mp-joinbox" class="mp-joinbox" data-ref="mpJoinBox" style="display:none">
                <label class="mp-lbl">輸入朋友給你的 5 碼房號</label>
                <input id="ui-mp-codein" class="mp-in mp-codein" data-ref="mpCodeIn" type="text" maxlength="5" autocomplete="off" spellcheck="false" placeholder="K7QX2" autocapitalize="characters">
                <div class="mp-row">
                  ${roomButton('JoinGo', '加入')}
                  ${roomButton('JoinNo', '返回', ' ghost')}
                </div>
              </div>
              <details id="ui-mp-adv" class="mp-adv" data-ref="mpAdv">
                <summary>進階：連到伺服器</summary>
                <div class="mp-hint">給有自己架設 server.js 的玩家使用，一般情況請直接建立或加入房間。</div>
                <label class="mp-lbl">伺服器位址</label>
                <input id="ui-mp-server" class="mp-in" data-ref="mpSrv" type="text" maxlength="200" autocomplete="off" spellcheck="false">
                ${roomButton('Connect', '連線', '', 'mpGo')}
              </details>
              ${roomButton('Back', '返回', ' ghost mp-cancel')}
            </div>
            <div id="ui-mp-hosted" class="mp-view" data-ref="mpHosted" style="display:none">
              <label class="mp-lbl">你的房號</label>
              <div id="ui-mp-code" class="mp-code" data-ref="mpCodeBig">-----</div>
              ${roomButton('Copy', '複製房號')}
              <div class="mp-note">請把房號傳給朋友；房主請讓這個分頁保持在前景（不要縮小或切到別的分頁）</div>
              <div class="mp-count" data-ref="mpCount"></div>
              <div class="mp-row">
                ${roomButton('Start', '開始遊戲', ' big')}
                ${roomButton('Close', '關閉房間', ' ghost')}
              </div>
            </div>
            <div id="ui-mp-stat" class="mp-stat" data-ref="mpStat"></div>
            <div id="ui-mp-err" class="mp-err" data-ref="mpErr" style="display:none"></div>
          </div>
          <div id="ui-best"></div>
          <div id="ui-load"><div id="ui-loadfill" data-ref="loadFill"></div></div>
          <div id="ui-loadtxt" data-ref="loadTxt">載入索拉拉中…</div>
          <div id="ui-enter">按 Enter 開始</div>
        </div>
        <div id="ui-controls" data-ref="ctl">
          <div class="cap">操作說明 <small>（點一下關閉）</small></div>
          ${keys}
        </div>
      </div>
      <div id="ui-hud">
        <div id="ui-vignette" data-ref="vig"></div>
        <div id="ui-tl" class="ui-panel">
          <div id="ui-money">$0</div>
          <div id="ui-done">已完成支線 0</div>
          <div id="ui-mission" data-ref="mPanel">
            <div id="ui-mission-title" data-ref="mTitle">支線任務</div>
            <div id="ui-steps"></div>
            <div id="ui-mission-text" data-ref="mText">準備任務中…</div>
            <div id="ui-mission-dist" data-ref="mDist"></div>
            <div id="ui-mission-time" data-ref="mTime"></div>
          </div>
        </div>
        <div id="ui-deltas" class="ui-shadow"></div>
        <div id="ui-tr" class="ui-panel">
          <div id="ui-minimap-wrap">
            <canvas id="ui-minimap" data-ref="map" width="${MAP}" height="${MAP}"></canvas>
            <div id="ui-north" style="transform-origin:8px 92px">北</div>
          </div>
          <div id="ui-stars">${'<span>★</span>'.repeat(5)}</div>
          <div id="ui-evade">
            <span class="ev-lbl">脫離視線中</span>
            <div class="ev-bar"><i id="ui-evade-fill" data-ref="evadeFill"></i></div>
          </div>
          <div id="ui-cues">
            <span data-ref="cueHeli">直升機</span>
            <span data-ref="cueRoad">路障</span>
          </div>
          <div id="ui-clock">08:00</div>
        </div>
        <div id="ui-chars"></div>
        <canvas id="ui-ring" width="78" height="78"></canvas>
        <div id="ui-district" class="ui-shadow"></div>
        <div id="ui-dtoast"></div>
        <canvas id="ui-compass" width="300" height="28"></canvas>
        <div id="ui-hint" class="ui-panel">
          <div><kbd>WASD</kbd> 移動/開車 &middot; <kbd>Shift</kbd> 奔跑 &middot; <kbd>空白</kbd> 跳/煞車</div>
          <div><kbd>F</kbd> 上下車或進出室內 &middot; <kbd>左鍵</kbd>/<kbd>E</kbd> 開槍 &middot; <kbd>右鍵</kbd> 瞄準 &middot; <kbd>R</kbd> 換彈</div>
          <div><kbd>1-4</kbd> 武器 &middot; <kbd>按住Q</kbd> 輪盤 &middot; <kbd>G</kbd> 任務 &middot; <kbd>Y</kbd> 互動 &middot; <kbd>I</kbd> 背包</div>
          <div><kbd>C</kbd> 換角色 &middot; <kbd>&uarr;</kbd> 手機 &middot; <kbd>N</kbd> 電台 &middot; <kbd>M</kbd> 靜音</div>
          <div><kbd>Tab</kbd> 地圖 &middot; <span id="ui-hintT"><kbd>T</kbd> 快轉 &middot; </span><kbd>H</kbd> 喇叭 &middot; <kbd>Esc</kbd> 暫停</div>
          <div class="ui-hintnet"><kbd>Enter</kbd> 聊天 &middot; <kbd>B</kbd> 計分板</div>
        </div>
        <div id="ui-chat">
          <div class="cl" data-ref="chatLog"></div>
          <div class="cr" data-ref="chatRow">
            <input id="ui-chatin" data-ref="chatIn" type="text" maxlength="120" autocomplete="off" spellcheck="false" placeholder="按 Enter 輸入訊息…">
          </div>
        </div>
        <div id="ui-tags"></div>
        <div id="ui-score">
          <div class="sh">計分板</div>
          <div class="sb" data-ref="scoreBody"></div>
        </div>
        <div id="ui-netbadge" data-ref="badge">
          <span class="dot"></span>
          <span class="tx" data-ref="badgeTxt"></span>
        </div>
        <div id="ui-weapon" class="ui-panel ui-shadow" data-ref="wpanel">
          <canvas id="ui-wicon" width="120" height="56"></canvas>
          <div id="ui-wname">手槍</div>
          <div id="ui-ammo">12<small> / 12</small></div>
        </div>
        <div id="ui-speedp" class="ui-panel ui-shadow" data-ref="spanel"><div id="ui-speed">0<small>km/h</small></div></div>
        <div id="ui-arrow"><svg viewBox="0 0 44 44"><path d="M22 3 L38 38 L22 30 L6 38 Z" fill="#ffd14f" stroke="#fff3c0" stroke-width="2" stroke-linejoin="round"/></svg></div>
        ${slots('adist', 'cross', 'hit')}
        <div id="ui-prompt">按 <b>F</b> 上車</div>
        <div id="ui-iprompt"></div>
        <div id="ui-rob">
          <div class="lbl" data-ref="robLbl">搶劫</div>
          <div class="bar"><div class="fill" data-ref="robFill"></div></div>
        </div>
        ${slots('subs', 'banner', 'radio', 'feed', 'toasts', 'fps')}
        <div id="ui-wheel">
          <div class="slo">子彈時間</div>
          <canvas data-ref="wheelCv" width="460" height="460"></canvas>
          <div class="tip">移動滑鼠選擇 &middot; 放開 Q 確定</div>
        </div>
      </div>
      <div id="ui-wasted"><span>陣亡</span></div>
      <div id="ui-busted"><span>被逮捕</span></div>
      <div id="ui-mfail"><div class="t">任務失敗</div><div class="r" data-ref="mfailR"></div></div>
      <div id="ui-wipe">
        <div class="bar b1"></div><div class="bar b2"></div><div class="bar b3"></div>
        <div class="nm" data-ref="wipeName"></div>
        <div class="sb" data-ref="wipeSub"></div>
      </div>
      <div id="ui-fullmap" data-ref="fm">
        <canvas id="ui-fullmapcv" data-ref="fmCv" width="${FM}" height="${FM}"></canvas>
        <div class="cap">索拉拉州 &nbsp;·&nbsp; 放開 TAB 關閉</div>
        <div class="ui-legend">
          <h4>圖例</h4>
          <div><i class="pl"></i>你的位置</div>
          <div><i style="background:#ffd23c"></i>目標</div>
          ${icon('L', SAFE_C.lucia, '露娜的任務')}
          ${icon('J', SAFE_C.jason, '傑斯的任務')}
          ${icon(...shopBlip.convenience, '商店')}
          ${icon(...shopBlip.gun, '槍械行')}
          ${icon(...shopBlip.clothes, '服飾店')}
          ${icon('H', '#fff', '安全屋')}
          <div><i style="background:#ff2a2a"></i>警察</div>
          <div><i class="srch"></i>警方搜索區</div>
        </div>
      </div>
      <div id="ui-pause">
        <div class="ui-pbox">
          <h2>暫停</h2>
          ${button('pbtn', 'resume', '繼續遊戲')}
          ${button('pbtn alt', 'gfx', '畫質：高')}
          ${button('pbtn alt', 'cut', '過場動畫：開')}
          <div class="ui-pnote" data-ref="pnote">暫停只影響你自己（連線中）</div>
          <div id="ui-proom" class="ui-proom" data-ref="pRoom">
            <span class="pr-l">房號</span>
            <b id="ui-proom-code" class="pr-c" data-ref="pRoomCode"></b>
            <button class="pr-b" data-ref="pCopy">複製房號</button>
            <div class="pr-n" data-ref="pRoomNote"></div>
          </div>
          ${button('pbtn alt', 'disc', '中斷連線')}
          ${button('pbtn red', 'restart', '重新開始')}
          <div class="ui-phead">操作說明</div>
          <div class="ui-keylist">${keys}</div>
        </div>
      </div>
      <div id="ui-phone">
        <div class="ph-frame">
          <div class="ph-screen">
            <div class="ph-island"></div>
            <div class="ph-status">
              <span class="tm" data-ref="phTime">12:00</span>
              <span class="ph-icons"><i class="sig"><b></b><b></b><b></b><b></b></i>5G<i class="bat"><b></b></i></span>
            </div>
            <div class="ph-home">
              <div class="ph-widget">
                <div class="ph-wclock" data-ref="phWClock">12:00</div>
                <div class="ph-wdate" data-ref="phWDate"></div>
                <div class="ph-wloc" data-ref="phWLoc"></div>
              </div>
              <div class="ph-grid">${apps}</div>
              <div class="ph-help">&larr; &rarr; &darr; 選擇 &middot; Enter 開啟 &middot; &uarr;/Esc 關閉</div>
            </div>
            <div class="ph-appview" data-ref="phApp">
              <div class="ph-head">
                <div class="ph-back" data-ref="phBack">&#8249;</div>
                <div class="ph-title" data-ref="phTitle"></div>
              </div>
              <div class="ph-body" data-ref="phBody"></div>
            </div>
            <div class="ph-call" data-ref="phCall"></div>
            <div class="ph-flash" data-ref="phFlash"></div>
            <div class="ph-lock" data-ref="phLock">
              <div class="ph-lclock" data-ref="phLClock">12:00</div>
              <div class="ph-ldate" data-ref="phLDate"></div>
              <div class="ph-lnote" data-ref="phLNote"></div>
              <div class="ph-swipe">向上滑動以開啟</div>
            </div>
            <div class="ph-homebar" data-ref="phHomebar"></div>
          </div>
        </div>
      </div>`.replace(/\n\s*/g, '');
    panels = [...root.children];
    for (const node of root.querySelectorAll('[id^="ui-"], [data-ref]')) {
      const key = node.dataset.ref || node.id.slice(3);
      el[key] = node;
      if (node.tagName === 'CANVAS') ctx[key] = node.getContext('2d');
    }
    ctx.phone = makeCanvas(268, 380).ctx;
    ctx.phone.canvas.className = 'ph-map';
    el.menuBtns = [...el.menu.children];
    el.starEls = [...el.stars.children];
    drawSky(ctx.sky, 1234, '#2a0d3e', 'rgba(255,140,210,.55)', 30, 150);
    bindChoices(el.menuBtns, i => {
      menuSel = i;
      syncMenu();
    }, menuAct);
    const clicks = {
      ctl: () => el.ctl.classList.remove('on'), resumeBtn: resume, gfxBtn: toggleQuality, cutBtn: toggleCutscenes,
      restartBtn: () => location.reload(), pCopy: () => copyRoomCode(el.pCopy, '複製房號'),
      discBtn: () => {
        netDisconnect();
        resume();
      },
      mpHost: mpHostRoom, mpJoinGo: mpJoinRoom, mpGo: mpConnect, mpBack,
      mpStart: startOnline, mpClose: mpCloseRoom, mpCopy: () => copyRoomCode(el.mpCopy, '複製房號'),
      phBack: phHome, phLock: unlockPhone, phHomebar: () => PH.unlocked ? phHome() : unlockPhone()
    };
    for (const [key, click] of Object.entries(clicks)) el[key].addEventListener('click', click);
    bindPhone();
    bindMultiplayer();
    refreshMenu();
    refreshBest();
  }

  function $(tag, id, cls, parent, html) {
    var e = document.createElement(tag);
    if (id) e.id = id;
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    if (parent) parent.appendChild(e);
    return e;
  }
  var CUT_KEY = 'gta_swarm_cutscenes';
  function cutsceneOn() { return !(G.settings && G.settings.cutscenes === false); }
  function loadCutscenePref() {
    try { if (G.settings && window.localStorage && window.localStorage.getItem(CUT_KEY) === '0') G.settings.cutscenes = false; } catch (e) { }
  }
  function toggleCutscenes() {
    if (!G.settings) return;
    G.settings.cutscenes = !cutsceneOn();
    try { window.localStorage.setItem(CUT_KEY, G.settings.cutscenes ? '1' : '0'); } catch (e) { }
    syncCut();
    if (G.emit) G.emit('settingsChanged', G.settings);
  }
  function syncCut() { if (el.cutBtn) el.cutBtn.textContent = '過場動畫：' + (cutsceneOn() ? '開' : '關'); }
  function toggleQuality() {
    const q = G.settings?.quality === 'high' ? 'low' : 'high';
    if (G.cycleQuality) G.cycleQuality();
    else if (G.setQuality) G.setQuality(q);
    else if (G.settings) G.settings.quality = q;
    syncGfx();
  }
  function syncGfx() {
    const q = G.settings?.quality || 'high';
    if (el.gfxBtn) text(el.gfxBtn, '畫質：' + (G.qualityNames?.[q] || (q === 'high' ? '高' : '低')));
  }
  function tryOr(fn, fallback) {
    try { return fn(); }
    catch { return fallback; }
  }
  const lockPointer = () => tryOr(() => G.renderer?.domElement?.requestPointerLock?.());
  function resume() {
    G.pause?.(false);
    lockPointer();
  }
  function showPause(on) {
    active(el.pause, on);
    if (!on) return;
    syncGfx();
    syncNetPause();
  }
  const refreshBest = () => text(el.best, best > 0 ? '最高現金：$' + fmt(best) : '尚無紀錄，快來創一個吧！');
  function refreshMenu() {
    const saved = hasSave() || G.player?.hasArmsProgress?.();
    toggle(el.contBtn, 'hide', !saved);
    if (!saved && !menuSel) menuSel = 1;
    syncMenu();
  }
  const highlight = (items, current) => items.forEach((item, i) => toggle(item, 'sel', i === current));
  const syncMenu = () => highlight(el.menuBtns, menuSel);
  function menuAct(i) {
    if (started) return;
    if (i === 3) return el.ctl.classList.toggle('on');
    if (i === 2) return openMp();
    if (i === 1) { // 新遊戲
      if ((hasSave() || G.player?.hasArmsProgress?.()) &&
          !window.confirm('確定開始新遊戲？劇情、武器、彈藥與服裝將重設，永久武器附件會保留。')) return;
      if (!tryOr(() => G.story.reset(), false)) {
        window.alert('無法安全重設存檔，請重新載入或檢查儲存空間。');
        return;
      }
      var p = P();
      if (p && hasSaveLoaded) {
        p.money = 0;
        lastMoney = null;
      }
    }
    doStart();
  }
  let hasSaveLoaded = false;

  function doStart() {
    if (started) return;
    if (!loadDone) {
      pendingStart = true;
      return;
    }
    started = true;
    if (G.start) G.start();
    else hideStart();
  }
  function setLoaded() {
    loadDone = true;
    style(el.loadFill, 'width', '100%');
    text(el.loadTxt, '準備完成');
    el.menu.classList.remove('wait');
    el.enter.classList.add('on');
    refreshMenu();
    if (pendingStart) doStart();
  }

  function hideStart() {
    el.start.classList.add('is-hidden');
    display(el.start, false);
    active(el.hud, true);
  }

  function banner(title, sub, secs, cls, color) {
    html(el.banner, esc(title) + (sub ? '<small>' + esc(sub) + '</small>' : ''));
    el.banner.className = (cls || '');
    style(el.banner, 'color', color || '');
    void el.banner.offsetWidth;
    el.banner.classList.add('on');
    bannerT = secs || 3;
  }

  // heading
  function computeHeading() {
    const yaw = P()?.yaw || 0;
    if (G.camera?.getWorldDirection && window.THREE) {
      const v = computeHeading.direction ||= new THREE.Vector3();
      G.camera.getWorldDirection(v);
      const length = Math.sqrt(v.x * v.x + v.z * v.z);
      H.fx = length > 0.001 ? v.x / length : 0;
      H.fz = length > 0.001 ? v.z / length : -1;
    } else {
      H.fx = -Math.sin(yaw);
      H.fz = -Math.cos(yaw);
    }
    H.theta = -Math.PI / 2 - Math.atan2(H.fz, H.fx);
    const bearing = Math.atan2(H.fx, -H.fz) * 180 / Math.PI;
    H.bearing = bearing < 0 ? bearing + 360 : bearing;
  }

  // Side jobs (v2 missions)
  function pickWaypoint() {
    const pos = P()?.pos;
    let point;
    for (let i = 0; i < 12; i++) {
      point = G.world?.randomRoadPoint ? G.world.randomRoadPoint() : pick(FALLBACK_WP);
      if (!point) continue;
      if (!pos) break;
      const d = distanceSq(point, pos);
      if (d > 100 ** 2 && d < 420 ** 2) break;
    }
    const { x, z } = point || FALLBACK_WP[mission.n % FALLBACK_WP.length];
    return { x, z };
  }

  let arrowGeo = null;
  function addMarker(obj, color, h = 3.2) {
    const marker = { obj, g: null };
    mission.markers.push(marker);
    if (!window.THREE || !G.scene) return;
    arrowGeo ||= new THREE.ConeGeometry(0.7, 1.6, 4);
    const cone = new THREE.Mesh(arrowGeo, new THREE.MeshBasicMaterial({ color, fog: false }));
    cone.rotation.x = Math.PI;
    marker.h = h;
    marker.g = new THREE.Group().add(cone);
    G.scene.add(marker.g);
  }
  function clearMarkers() {
    for (const { g } of mission.markers) {
      if (!g) continue;
      G.scene?.remove(g);
      g.children[0].material.dispose();
    }
    mission.markers.length = 0;
    if (mission.beam) mission.beam.visible = false;
  }
  const carHues = [[70, '黃色'], [160, '綠色'], [200, '青綠色'], [255, '藍色'], [300, '紫色']];
  function colorName(v) {
    let col;
    tryOr(() => v.mesh?.traverse(o => {
      if (col || !o.isMesh) return;
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      if (!m?.color || m.transparent) return;
      const hsl = { h: 0, s: 0, l: 0 };
      m.color.getHSL(hsl);
      if (hsl.l > 0.12 && !(hsl.l < 0.3 && hsl.s < 0.1)) col = hsl;
    }));
    if (!col) return '';
    if (col.s < 0.15) return col.l > 0.75 ? '白色' : '銀色';
    const h = col.h * 360;
    if (h < 15 || h >= 340) return '紅色';
    if (h < 45) return col.l < 0.4 ? '棕色' : '橘色';
    return carHues.find(([limit]) => h < limit)?.[1] || '粉紅色';
  }

  const CIRC = '①②③④⑤⑥⑦⑧⑨⑩';
  function renderChips(steps, current, story = false) {
    const start = story ? Math.max(0, Math.min(current - 1, steps.length - 4)) : 0;
    let chips = '';
    for (let i = start; i < Math.min(steps.length, start + 4); i++) {
      const done = story ? steps[i]?.done : i < current;
      const last = !story && steps.length > 1 && i === steps.length - 1;
      const cls = done ? ' ok' : i !== current ? '' : last ? ' on drop' : ' on';
      const number = story && done ? '✓' : CIRC[i] || (i + 1);
      const label = story ? steps[i]?.label || '' : steps[i];
      chips += `<span class="ui-step${cls}">${number} ${esc(label)}</span>`;
    }
    html(el.steps, chips);
  }
  const distanceSq = (a, b) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
  const dist2D = (a, b) => Math.sqrt(distanceSq(a, b));
  const addPar = (from, to) => { mission.par += dist2D(from, to) / 10 + 15; };
  function setObj(label, dist = '') {
    text(el.mText, label);
    text(el.mDist, dist);
  }
  function missionTime(label, late) {
    const cls = 'ui-mission-time' + (late ? ' late' : '');
    if (changed(el.mTime, 'class', cls)) el.mTime.className = cls;
    text(el.mTime, label);
  }
  function waypoint(from, color) {
    mission.pos = pickWaypoint();
    const beam = mission.beam ||= G.gfx.missionBeacon(0xffd23c, true);
    if (beam) {
      beam.position.set(mission.pos.x, 0, mission.pos.z);
      beam.visible = true;
      for (const m of beam.userData.mats) m.color.setHex(color);
    }
    addPar(from || mission.pos, mission.pos);
  }
  const jobs = {
    delivery: {
      name: '送貨', base: 400, labels: ['取貨', '送貨'],
      start(pos) {
        waypoint(pos, 0xffd23c);
        banner('新支線任務', '去取貨', 3);
      },
      update(p, ref) {
        const d = dist2D(ref, mission.pos);
        setObj(mission.stage ? '送貨：前往紅色送貨點' : '取貨：前往黃色標記', metres(d));
        if (d >= 8) return;
        if (mission.stage) return complete();
        mission.stage = 1;
        waypoint(mission.pos, 0xff4455);
        banner('已取得包裹', '送到紅色送貨點', 3);
      }
    },
    steal: {
      name: '偷車', base: 600, labels: ['偷車', '送車'],
      start(pos) {
        const candidates = (S().vehicles || []).filter(v => {
          if (!v?.pos || v.dead || v.isCop || v.driver === 'player' || ['police', 'boat', 'jetski', 'helicopter'].includes(v.type)) return false;
          const d = distanceSq(v.pos, pos || { x: 0, z: 0 });
          return d > 25 ** 2 && d < 220 ** 2;
        });
        const car = pick(candidates);
        if (!car) return beginMission('delivery');
        mission.veh = car;
        mission.vcol = colorName(car) + (VEH_ZH[car.type] || '車輛');
        addPar(pos || car.pos, car.pos);
        addMarker(car, 0xffd23c, 3.6);
        banner('偷車', mission.vcol, 3.5);
      },
      update(p, ref) {
        const car = mission.veh, driving = p.vehicle === car;
        if (!car || car.dead) return fail('車輛被摧毀了');
        if (mission.stage) {
          const d = dist2D(ref, mission.pos);
          setObj('把那輛' + mission.vcol + '送到目的地' + (driving ? '' : '，快回到車上！'), metres(d));
          if (d < 9 && driving) complete();
          return;
        }
        setObj('偷走那輛' + mission.vcol, metres(dist2D(ref, car.pos)));
        if (!driving) return;
        mission.stage = 1;
        waypoint(car.pos, 0xff4455);
        banner('得手了', '把車開到標記處', 3);
      }
    },
    elim: {
      name: '殲滅', base: 700,
      get labels() { return ['擊殺 ' + mission.kills + '/' + mission.need]; },
      start(pos) {
        const pool = (S().peds || []).filter(o => living(o) && o.role !== 'clerk' && pos && distanceSq(o.pos, pos) < 140 ** 2);
        for (let i = pool.length - 1; i > 0; i--) {
          const j = Math.floor(Game.u.rand(0, 1) * (i + 1));
          [pool[i], pool[j]] = [pool[j], pool[i]];
        }
        if (!pool.length) return beginMission('delivery');
        mission.targets = pool.slice(0, 3);
        mission.need = mission.targets.length;
        mission.par = 90;
        for (const target of mission.targets) addMarker(target, 0xff3b3b, 3);
        banner('殲滅', '擊殺 ' + mission.need + ' 名標記目標', 3.5);
      },
      update(p, ref, dt) {
        if ((mission.acc += dt) > 0.3) {
          mission.acc = mission.kills = 0;
          const peds = S().peds || [], targets = mission.targets;
          targets.forEach((target, i) => {
            if (!living(target) || target.hp <= 0) {
              mission.kills++;
            } else if (!peds.includes(target)) {
              const next = peds.find(o => living(o) && !targets.includes(o) && dist2D(o.pos, p.pos) < 120);
              if (next) targets[i] = mission.markers[i].obj = next;
            }
          });
        }
        let near = Infinity;
        for (const t of mission.targets) if (living(t)) near = Math.min(near, dist2D(ref, t.pos));
        setObj('殲滅標記目標  ' + mission.kills + '/' + mission.need, near < 1e8 ? metres(near) : '');
        if (mission.kills >= mission.need) complete();
      }
    },
    getaway: {
      name: '逃亡', base: 900, labels: ['逃脫'],
      start() {
        if (!G.setWanted) return beginMission('delivery');
        G.setWanted(3);
        mission.par = 75;
        banner('逃亡', '甩掉警察', 3.5);
      },
      update(p, ref, dt) {
        const level = p.wanted | 0;
        if (mission.stage) {
          setObj('甩掉警察，通緝等級 ' + level, level > 0 ? '脫離警察視線' : '');
          if (!level) complete();
          return;
        }
        mission.acc += dt;
        setObj('準備中…');
        if (level >= 3) mission.stage = 1;
        else if (mission.acc > 0.5) {
          mission.acc = 0;
          mission.tries++;
          G.setWanted?.(3);
          if (mission.tries > 6) beginMission('delivery');
        }
      }
    }
  };
  const TYPES = Object.keys(jobs);
  function beginMission(type) {
    clearMarkers();
    Object.assign(mission, {
      type, stage: 0, state: 'active', active: true, targets: [], veh: null, acc: 0,
      tries: 0, t: 0, par: 0, kills: 0, need: 0
    });
    jobs[type].start(P()?.pos);
  }
  function waitForJob(wait) {
    clearMarkers();
    Object.assign(mission, { active: false, state: 'wait', wait });
  }
  function showHUD() {
    hideStart();
    if (!mission.active || mission.state !== 'active') waitForJob(1.5);
  }
  function complete() {
    const job = jobs[mission.type], base = job.base * (1 + 0.15 * Math.min(mission.done, 8));
    const reward = Math.round(base / 10) * 10, bonus = mission.t <= mission.par ? Math.round(reward / 40) * 10 : 0;
    mission.done++;
    text(el.done, '已完成支線 ' + mission.done);
    tagMoney('支線酬勞');
    G.addMoney?.(reward + bonus);
    selfEmit = true;
    G.emit('missionComplete', { reward: reward + bonus, side: true });
    selfEmit = false;
    banner('支線完成', '+$' + fmt(reward + bonus) + (bonus ? '（準時獎金 +$' + fmt(bonus) + '）' : ''), 4, 'passed');
    renderChips(job.labels, 99);
    waitForJob(5);
    setObj('支線完成');
    text(el.mTime, '');
  }
  function fail(why) {
    if (!mission.active) return;
    banner('支線失敗', why || '', 3.5, 'failed');
    waitForJob(7);
    mission.n++;
    setObj('支線失敗');
    text(el.mTime, '');
    renderChips(jobs[mission.type].labels, -1);
  }
  function updateMission(dt) {
    const p = P();
    if (!p?.pos) return;
    if (mission.state === 'wait') {
      if ((mission.wait -= dt) <= 0 && p.alive !== false) beginMission(TYPES[++mission.n % TYPES.length]);
      return;
    }
    if (!mission.active) return;
    if (p.alive === false) return fail('你陣亡了');
    mission.t += dt;
    const ref = refPos(p), type = mission.type;
    if (mission.beam && mission.beam.visible) {
      var u = mission.beam.userData, sc = 1 + Math.sin(mission.t * 4) * 0.12;
      u.ring.scale.set(sc, sc, sc);
      u.beam.material.opacity = 0.3 + Math.sin(mission.t * 3) * 0.08;
      mission.beam.rotation.y += dt;
    }
    mission.markers.forEach(({ obj, g, h }, i) => {
      if (!g) return;
      const dead = !obj || obj.dead || obj.alive === false || obj.state === 'dead';
      g.visible = !dead && !(type === 'steal' && p.vehicle === obj);
      if (obj?.pos) g.position.set(obj.pos.x, (obj.pos.y || 0) + (h || 3) + Math.sin(mission.t * 4 + i) * 0.35, obj.pos.z);
      g.rotation.y += dt * 2.5;
    });

    jobs[type].update(p, ref, dt);
    if (!mission.active) return;
    const labels = jobs[mission.type].labels, late = mission.t > mission.par;
    renderChips(labels, labels.length > 1 ? mission.stage : 0);
    const bonus = late ? '已超時，無時間加成' : '準時完成有加成（' + Math.ceil(mission.par - mission.t) + ' 秒內）';
    missionTime('用時 ' + Math.floor(mission.t) + ' 秒　' + bonus, late);
  }

  // Story mode: pause side jobs, render Game.state.mission
  function switchObjective(story) {
    storyOn = story;
    toggle(el.mPanel, 'story', story);
    waitForJob(story ? 1e9 : 6);
    if (story) {
      if (objOwned && S().objective === objRef) S().objective = null;
      objOwned = false;
      return;
    }
    text(el.mTitle, '支線任務');
    style(el.mTitle, 'color', '');
    setObj('下一個支線即將開始…');
    text(el.mTime, '');
    html(el.steps, '');
  }
  function renderStoryPanel() {
    const { mission: m, objective, player } = S(), steps = m?.steps || [], cur = m?.current | 0;
    text(el.mTitle, '主線 · ' + (m?.title || '主線任務'));
    renderChips(steps, cur, true);
    const dist = objective?.pos && player?.pos ? metres(dist2D(refPos(player), objective.pos)) : '';
    setObj(m?.info || steps[cur]?.label || objective?.label || '', dist);
    const time = m?.timer ?? m?.timeLeft, timed = typeof time === 'number';
    missionTime(timed ? '剩餘 ' + Math.max(0, Math.ceil(time)) + ' 秒' : '', timed && time < 15);
  }

  let objRef, objOwned = false;
  function syncObjective() {
    const pos = mission.active && sideObjective();
    if (pos) {
      if (!objRef) objRef = { pos: window.THREE ? new THREE.Vector3() : {} };
      Object.assign(objRef.pos, { x: pos.x, y: 0, z: pos.z });
      objRef.label = el.mText.textContent;
      objRef.type = mission.type;
      S().objective = objRef;
      objOwned = true;
    } else if (objOwned) {
      S().objective = null;
      objOwned = false;
    }
  }
  function updateArrow() {
    const p = P(), pos = S().objective?.pos;
    const ref = p?.pos && refPos(p), d = pos && ref ? dist2D(ref, pos) : 0;
    const visible = d >= 15 && p.alive !== false && !PH.open;
    display(el.arrow, visible);
    display(el.adist, visible);
    if (!visible) return;
    const dx = pos.x - ref.x, dz = pos.z - ref.z;
    const angle = Math.atan2(H.fx * dz - H.fz * dx, dx * H.fx + dz * H.fz) * 180 / Math.PI;
    style(el.arrow, 'transform', 'rotate(' + angle.toFixed(1) + 'deg)');
    text(el.adist, metres(d));
  }

  function sideObjective() {
    if (mission.type === 'steal' && !mission.stage && mission.veh?.pos) return mission.veh.pos;
    if (mission.type === 'elim') {
      let best = null, nearest = 1e9;
      for (const t of mission.targets) {
        if (!living(t)) continue;
        const distance = dist2D(t.pos, P().pos);
        if (distance >= nearest) continue;
        nearest = distance;
        best = t.pos;
      }
      return best;
    }
    if (mission.type === 'getaway') return null;
    return mission.pos;
  }

  // Terrain cache (zones / water / buildings / roads)
  const TER = { cv: null, ext: 0, size: -1, tries: 0, half: 300 };
  const ZCOL = { city: [52, 58, 72], beach: [205, 182, 124], marina: [58, 74, 92], swamp: [42, 70, 40], industrial: [66, 60, 52],
    suburb: [44, 72, 50], highway: [58, 58, 64] };
  const C_LAND = [40, 58, 46], C_OUT = [20, 32, 24], C_WATER = [27, 86, 146], C_SHALLOW = [44, 122, 176], C_SAND = [196, 176, 120];
  function buildTerrain() {
    var w = G.world;
    if (!w) return false;
    var half = worldHalf(), ext = Math.ceil(half * 1.12), N = 256, TC = 1536, step = 2 * ext / N;
    const { canvas: small, ctx: sc } = makeCanvas(N, N), img = sc.createImageData(N, N), d = img.data;
    var water = new Uint8Array(N * N), ztype = new Array(N * N), hasZones = !!(w.zones && w.zones.length);
    const coord = i => -ext + (i + 0.5) * step;
    for (let index = 0; index < water.length; index++) {
      const x = coord(index % N), z = coord(Math.floor(index / N));
      water[index] = isWaterAt(x, z);
      const zone = !water[index] && hasZones && rawZone(x, z);
      if (zone) ztype[index] = zone.type || 'city';
    }
    for (let idx = 0; idx < water.length; idx++) {
      const i = idx % N, j = Math.floor(idx / N), x = coord(i), z = coord(j);
      let col;
      var nearW = false, nearL = false;
      for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
        var ii = i + dx, jj = j + dy;
        if (ii < 0 || jj < 0 || ii >= N || jj >= N) continue;
        if (water[jj * N + ii]) nearW = true;
        else nearL = true;
      }
      if (water[idx]) col = nearL ? C_SHALLOW : C_WATER;
      else {
        var t = ztype[idx];
        if (t && ZCOL[t]) col = ZCOL[t];
        else if (Math.abs(x) > half || Math.abs(z) > half) col = C_OUT;
        else if (!hasZones && typeof w.isWater !== 'function' && x > half * 0.867) col = C_SAND; // legacy beach strip
        else col = C_LAND;
        if (nearW && t !== 'city' && t !== 'industrial' && t !== 'marina' && t !== 'highway') col = C_SAND;
      }
      d.set(col, idx * 4);
      d[idx * 4 + 3] = 255;
    }
    sc.putImageData(img, 0, 0);
    const { canvas: big, ctx: c } = makeCanvas(TC, TC);
    c.imageSmoothingEnabled = true;
    c.drawImage(small, 0, 0, TC, TC);
    var k = TC / (2 * ext);
    c.setTransform(k, 0, 0, k, ext * k, ext * k);
    c.fillStyle = '#585e70';
    for (const b of w.colliders || empty) {
      if (!b || b.kind === 'wall') continue;
      const width = b.maxX - b.minX, height = b.maxZ - b.minZ;
      if (width <= 120 && height <= 120) c.fillRect(b.minX, b.minZ, width, height);
    }
    function paintRect(r, color, inset = 0) {
      c.fillStyle = color;
      c.fillRect(r.x0 + inset, r.z0 + inset, r.x1 - r.x0 - 2 * inset, r.z1 - r.z0 - 2 * inset);
    }
    // Repaint narrow piers at atlas resolution (the water samples are ~4 m apart).
    for (const deck of w.decks || empty) if (deck.k === 'pier') paintRect(deck, '#d9bb87');
    if (w.airport) {
      const { runway, apron } = w.airport;
      paintRect(apron, '#85858b');
      paintRect(runway, '#d9d2b8');
      paintRect(runway, '#575762', 1);
      c.fillStyle = '#eee';
      for (let z = runway.z0 + 14; z < runway.z1 - 20; z += 14) c.fillRect(runway.cx - .5, z, 1, 7);
    }
    c.lineJoin = c.lineCap = 'round';
    if (w.roadSurfaces) {
      for (const r of w.roadSurfaces) paintRect(r, '#d9d2b8');
      for (const r of w.roadSurfaces) paintRect(r, r.kind === 'dirt' ? '#917551' : '#707078', 1);
    } else for (const [color, width] of [['#d9d2b8', 11], ['#707078', 8]]) {
      c.strokeStyle = color;
      c.lineWidth = width;
      for (const road of w.roads || empty) {
        if (!road || road.length < 2) continue;
        c.beginPath();
        c.moveTo(road[0].x, road[0].z);
        for (let i = 1; i < road.length; i++) c.lineTo(road[i].x, road[i].z);
        if (road.closed !== false) c.closePath();
        c.stroke();
      }
    }
    Object.assign(TER, { cv: big, ext, half, world: w, size: w.size || 600 });
    return true;
  }
  function terrain() {
    var w = G.world;
    if (!w) return null;
    if (TER.cv && TER.world === w && TER.size === (w.size || 600)) return TER.cv;
    if (TER.world !== w || TER.size !== (w.size || 600)) {
      Object.assign(TER, { cv: null, world: w, size: w.size || 600, tries: 0, failAt: 0 });
    }
    if (!w.roadSurfaces && !w.roads && TER.tries++ < 120) return null;
    if (TER.failAt && nowMs() - TER.failAt < 5000) return null;
    try { buildTerrain(); } catch (e) {
      TER.failAt = nowMs();
      if (!TER.warned) {
        TER.warned = 1;
        console.warn('[ui] terrain cache failed', e);
      }
    }
    return TER.cv;
  }

  // Blips
  const shopBlip = {
    convenience: ['S', '#4be3a0'], gas: ['S', '#ffb347'], gun: ['A', '#ff5a5a'],
    clothes: ['C', '#c77dff'], bank: ['$', '#5ad1ff']
  };
  const SAFE_C = { lucia: '#ff4fa3', jason: '#4fa3ff', both: '#ffffff' };
  const hasPlace = b => b?.type === 'shop' || b?.type === 'safehouse';
  function visitBlips(visit) {
    const list = S().blips || empty;
    if (!list.some(hasPlace)) {
      for (const b of G.world?.shops || empty) {
        const pos = b?.door || b?.counter;
        if (pos) visit(pos.x, pos.z, ...(shopBlip[b.type] || shopBlip.convenience), false);
      }
      for (const b of G.world?.safehouses || empty) {
        if (b?.door) visit(b.door.x, b.door.z, 'H', SAFE_C[b.owner] || '#fff', false);
      }
    }
    for (const b of list) {
      if (!b || b.type === 'objective') continue;
      const x = b.x ?? b.pos?.x, z = b.z ?? b.pos?.z;
      if (x == null || z == null) continue;
      const label = b.type === 'enemy' ? '' : String(b.label ?? b.letter ?? '').slice(0, 2);
      visit(x, z, label, hexCol(b.color, '#ffd14f'), b.type === 'story');
    }
  }
  function drawBlips(c, ax, az, cx, cy, k, cs, sn, rad, big) {
    const t = nowMs(), size = big ? 9 : 6.5;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = '900 ' + (big ? 11 : 8.5) + 'px Arial' + FF;
    visitBlips((x, z, label, color, important) => {
      const r = label ? size : size / 2, dx = (x - ax) * k, dz = (z - az) * k;
      let sx = dx * cs - dz * sn, sy = dx * sn + dz * cs;
      if (rad) {
        const d = Math.sqrt(sx * sx + sy * sy);
        if (d > rad - r) {
          if (!important) return;
          sx *= (rad - r) / d;
          sy *= (rad - r) / d;
        }
      }
      sx += cx;
      sy += cy;
      if (important) {
        const pulse = (t / 900) % 1;
        c.globalAlpha = 1 - pulse;
        circle(c, sx, sy, r + pulse * r * 1.4, null, color, 2, 6.283);
        c.globalAlpha = 1;
      }
      circle(c, sx, sy, r, color, 'rgba(0,0,0,.85)', 1.5, 6.283);
      if (!label) return;
      c.fillStyle = color === '#ffffff' || color === '#fff' ? '#111' : '#0b0b14';
      c.fillText(label, sx, sy + 0.5);
    });
  }
  function drawSearch(c, lw) {
    var sr = S().search;
    if (!sr || !(sr.r > 0)) return;
    var ph = ((nowMs() / 350) | 0) % 2, pulse = 1 + Math.sin(nowMs() / 180) * 0.03;
    circle(c, sr.x, sr.z, sr.r * pulse, ph ? 'rgba(255,40,60,.20)' : 'rgba(40,90,255,.20)',
      ph ? 'rgba(255,70,90,.95)' : 'rgba(70,130,255,.95)', lw, 6.283);
  }

  // One terrain texture for the radar, Tab map and phone. World symbols rotate with
  // the terrain, text and edge markers stay upright in screen space.
  const TAU = 2 * Math.PI;
  function circle(c, x, y, r, fill, stroke, width, end = TAU) {
    c.beginPath();
    c.arc(x, y, r, 0, end);
    if (fill) {
      c.fillStyle = fill;
      c.fill();
    }
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = width;
      c.stroke();
    }
  }
  function clipRadar(c) {
    c.beginPath();
    c.arc(MAP_R, MAP_R, MAP_R, 0, TAU);
    c.clip();
  }
  function arrow(c, x, y, angle, path, fill = '#fff') {
    c.save();
    c.translate(x, y);
    c.rotate(angle);
    c.fillStyle = fill;
    c.strokeStyle = '#000';
    c.lineWidth = 1.5;
    const shape = pathFor(path);
    c.fill(shape);
    c.stroke(shape);
    c.restore();
  }
  const arrowPaths = {
    mini: 'M0 -8L6 7L0 3L-6 7Z', full: 'M0 -12L9 10L0 5L-9 10Z',
    phone: 'M0 -9L7 8L0 4L-7 8Z', edge: 'M7 0L-5 6L-5 -6Z'
  };
  // Story rebuilds blip objects every tick. Cache by fixed marker coordinates,
  // excluding actors, objectives and proximity-only pickups.
  const zoneLayout = { pins: [], labels: [] };
  function zoneLabels(c, ext, k) {
    const zones = G.world?.zones, named = zones?.length, scale = worldHalf() / 300;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineWidth = 4;
    c.strokeStyle = 'rgba(0,0,0,.6)';
    c.font = '900 ' + (named ? 20 : 18) + 'px "Microsoft JhengHei","PingFang TC","Noto Sans TC",Arial';
    c.fillStyle = named ? 'rgba(255,255,255,.92)' : 'rgba(255,255,255,.85)';
    const { pins, labels } = zoneLayout;
    const { width, height } = c.canvas;
    let count = 0, dirty = zoneLayout.zones !== zones || zoneLayout.ext !== ext ||
      zoneLayout.k !== k || zoneLayout.width !== width || zoneLayout.height !== height;
    function pin(pos, radius) {
      if (!pos || pos.x == null || pos.z == null) return;
      const x = (pos.x + ext) * k, y = (pos.z + ext) * k;
      const prev = pins[count];
      if (!prev || prev.x !== x || prev.y !== y || prev.w !== radius) {
        pins[count] = { x, y, w: radius, h: radius };
        dirty = true;
      }
      count++;
    }
    const list = S().blips || empty;
    if (!list.some(hasPlace)) {
      for (const b of G.world?.shops || empty) pin(b?.door || b?.counter, 12);
      for (const b of G.world?.safehouses || empty) pin(b?.door, 12);
    }
    for (const b of list) {
      if (hasPlace(b) || b?.type === 'story') pin(b.x == null ? b.pos : b, b.type === 'story' ? 24 : 12);
    }
    if (dirty || pins.length !== count) {
      pins.length = count;
      labels.length = 0;
      Object.assign(zoneLayout, { zones, ext, k, width, height });
      const occupied = pins.slice();
      for (const z of named ? zones : DIST) {
        if (!z || (named && z.minX == null)) continue;
        const label = zoneZh(z);
        const w = c.measureText(label).width / 2 + 4, h = 15;
        const cx = ((named ? (z.minX + z.maxX) / 2 : z.x * scale) + ext) * k;
        const cy = ((named ? (z.minZ + z.maxZ) / 2 : z.z * scale) + ext) * k;
        // The closest free rectangle touches either an obstacle or an anchor axis.
        const xs = [Math.max(w, Math.min(width - w, cx))];
        const ys = [Math.max(h, Math.min(height - h, cy))];
        for (const p of occupied) {
          xs.push(p.x - p.w - w, p.x + p.w + w);
          ys.push(p.y - p.h - h, p.y + p.h + h);
        }
        const box = { label, w, h, x: xs[0], y: ys[0] };
        let best = Infinity;
        for (const x of xs) {
          if (x < w || x > width - w || (x - cx) ** 2 >= best) continue;
          for (const y of ys) {
            const d = (x - cx) ** 2 + (y - cy) ** 2;
            if (y < h || y > height - h || d >= best) continue;
            if (occupied.some(p => Math.abs(x - p.x) < w + p.w - 1e-6 && Math.abs(y - p.y) < h + p.h - 1e-6)) continue;
            best = d;
            box.x = x;
            box.y = y;
          }
        }
        labels.push(box);
        occupied.push(box);
      }
    }
    for (const { label, x, y } of labels) {
      if (named) c.strokeText(label, x, y);
      c.fillText(label, x, y);
    }
  }

  // Track exact coordinates so subpixel movement and police flashes are visible immediately.
  const radarLayers = [
    { list: 'vehicles', size: 1.1, color: '#58a6ff', show: (v, p) => !v.dead && !v.isCop && v !== p.vehicle },
    { list: 'peds', size: 0.7, color: '#cfcfcf', show: living },
    { list: 'cops', size: 1, show: living },
    { list: 'vehicles', size: 1.4, show: v => !v.dead && v.isCop },
    { list: 'helis', size: 1.8 }
  ];
  let radarState = [];
  function radarChanged(p, base, op, flash, targets) {
    const s = S(), limit = (MAP_R + 6) / MS;
    const frame = [base, worldHalf(), p.pos.x, p.pos.z, H.theta, MS, op?.x, op?.z];
    let dirty = s.search?.r > 0;
    for (const layer of radarLayers) {
      const points = layer.points ||= [];
      let count = 0;
      for (const o of s[layer.list] || empty) {
        const q = o?.pos;
        if (!q || Math.abs(q.x - p.pos.x) > limit || Math.abs(q.z - p.pos.z) > limit) continue;
        if (layer.show && !layer.show(o, p)) continue;
        if (points[count] !== q.x || points[count + 1] !== q.z) dirty = true;
        points[count++] = q.x;
        points[count++] = q.z;
      }
      if (points.length !== count) dirty = true;
      points.length = count;
      if (count && !layer.color) frame.push(flash);
    }
    for (const t of targets) if (living(t)) frame.push(t.pos.x, t.pos.z);
    frame.push(s.blips?.length);
    visitBlips((x, z, label, color, important) => {
      frame.push(x, z, label, color, important);
      if (important) dirty = true;
    });
    if (netOnline()) eachRemote((q, id, dead) => frame.push(id, q.pos.x, q.pos.z, q.name, dead));
    // A pulse or search must also redraw the first frame after it disappears.
    if (s.search?.r > 0) frame.push(true);
    if (!dirty && frame.length === radarState.length && frame.every((v, i) => v === radarState[i])) return false;
    radarState = frame;
    return true;
  }
  function radarDots(c, k, police, heli, targets) {
    for (const t of targets) if (living(t)) circle(c, t.pos.x, t.pos.z, 5 / k, null, '#ff3b3b', 2 / k);
    for (const { points, size, color, list } of radarLayers) {
      if (!points.length) continue;
      const r = 3 / k * size;
      c.fillStyle = color || (list === 'helis' ? heli : police);
      c.beginPath();
      for (let i = 0; i < points.length; i += 2) {
        c.moveTo(points[i] + r, points[i + 1]);
        c.arc(points[i], points[i + 1], r, 0, TAU);
      }
      c.fill();
    }
  }
  function fullDots(c, k, police) {
    const s = S(), size = 2 / k * 1.6;
    for (const cop of [false, true]) {
      c.fillStyle = cop ? police : '#58a6ff';
      const r = cop ? size * 1.5 : size;
      for (const v of s.vehicles || []) {
        if (v?.pos && !v.dead && !!v.isCop === cop) c.fillRect(v.pos.x - r, v.pos.z - r, 2 * r, 2 * r);
      }
    }
    for (const o of s.cops || []) if (o?.pos && o.alive !== false) {
      circle(c, o.pos.x, o.pos.z, size * 1.1, police, null, 0, 6.3);
    }
  }
  const empty = [];
  function drawMap(mode, c, dt) {
    const p = P(), mini = mode === 'mini', full = mode === 'full';
    if (!c || !p?.pos) return;
    const base = terrain(), ext = base ? TER.ext : Math.ceil(worldHalf() * 1.12);
    const op = storyOn || objOwned ? S().objective?.pos : null;
    const theta = mini ? H.theta : 0, flash = (nowMs() / 220 | 0) % 2;
    const targets = !storyOn && mission.active && mission.type === 'elim' ? mission.targets : empty;
    if (mini) {
      const zoom = p.vehicle ? Math.max(0.42, 0.85 - Math.abs(p.vehicle.speed || 0) * 0.012) : 0.9;
      MS += (zoom - MS) * Math.min(1, dt * 2.5);
      if (!radarChanged(p, base, op, flash, targets)) return;
      style(el.north, 'transform', 'rotate(' + theta * 180 / Math.PI + 'deg)');
    }
    const w = c.canvas.width, h = c.canvas.height, cx = w / 2, cy = h / 2;
    const k = mini ? MS : full ? FM / (2 * ext) : h / ((base ? ext : worldHalf() * 1.12) * 1.2);
    const { x, z } = p.pos, cs = Math.cos(theta), sn = Math.sin(theta);
    const police = flash ? '#ff2a2a' : '#2a6bff', heli = flash ? '#2a6bff' : '#ff2a2a';
    c.save();
    if (mini) {
      c.clearRect(0, 0, w, h);
      clipRadar(c);
    }
    c.fillStyle = '#1b5692';
    c.fillRect(0, 0, w, h);
    if (full) {
      if (base) c.drawImage(base, 0, 0, w, h);
      zoneLabels(c, ext, k);
      c.setTransform(k, 0, 0, k, ext * k, ext * k);
    } else {
      c.translate(cx, cy);
      c.rotate(theta);
      c.scale(k, k);
      c.translate(-x, -z);
      if (base) c.drawImage(base, -ext, -ext, ext * 2, ext * 2);
      else if (mini) {
        const half = worldHalf();
        c.fillStyle = '#28392e';
        c.fillRect(-half, -half, 2 * half, 2 * half);
      }
    }
    drawSearch(c, (full ? 2.5 : 2) / k);
    if (full) fullDots(c, k, police);
    const edge = mini && op && dist2D(op, p.pos) > (MAP_R - 10) / k;
    if (op && !edge) {
      const r = full ? 8 / k * (1 + Math.sin(nowMs() / 200) * 0.25) : (mini ? 5 : 6) / k;
      circle(c, op.x, op.z, r, '#ffd23c', '#000', 1.5 / k, mini ? TAU : 6.3);
    }
    if (mini) radarDots(c, k, police, heli, targets);
    c.restore();
    c.save();
    if (mini) clipRadar(c);
    drawBlips(c, full ? -ext : x, full ? -ext : z, full ? 0 : cx, full ? 0 : cy, k, cs, sn, mini ? MAP_R - 2 : 0, full);
    c.restore();
    if (edge) {
      const dx = op.x - x, dz = op.z - z, angle = Math.atan2(dx * sn + dz * cs, dx * cs - dz * sn);
      arrow(c, cx + Math.cos(angle) * (MAP_R - 9), cy + Math.sin(angle) * (MAP_R - 9), angle, arrowPaths.edge, '#ffd23c');
    }
    if (mini || full) drawPlayers(c, full, ext, k, x, z, cs, sn);
    arrow(c, full ? (x + ext) * k : cx, full ? (z + ext) * k : cy, mini ? 0 : H.bearing * Math.PI / 180, arrowPaths[mode]);
  }
  function drawFullMap() {
    const side = Math.floor(Math.min(window.innerWidth * 0.72, window.innerHeight * 0.88)) + 'px';
    style(el.fmCv, 'width', side);
    style(el.fmCv, 'height', side);
    drawMap('full', ctx.fmCv);
  }
  function showMap(on) {
    if (mapHeld === on) return;
    mapHeld = on;
    el.fm.classList.toggle('on', on);
  }

  // Rings / compass / weapon icons
  const ring = {};
  function drawRing(hp, mx, armor, amax) {
    if (ring.hp === hp && ring.mx === mx && ring.armor === armor && ring.amax === amax) return;
    Object.assign(ring, { hp, mx, armor, amax });
    const c = ctx.ring, pct = clamp(hp / mx, 0, 1);
    c.clearRect(0, 0, 78, 78);
    circle(c, 39, 39, 30, 'rgba(0,0,0,.55)', null, 0, 6.3);
    function gauge(r, width, bg, color, fraction) {
      circle(c, 39, 39, r, null, bg, width, 6.3);
      c.strokeStyle = color;
      c.beginPath();
      c.arc(39, 39, r, -Math.PI / 2, -Math.PI / 2 + fraction * TAU);
      c.stroke();
    }
    gauge(33, 7, 'rgba(255,255,255,.18)', pct < 0.25 ? '#ff4040' : pct < 0.5 ? '#ffb53c' : '#4dff6a', pct);
    if (armor != null) gauge(26.5, 4, 'rgba(255,255,255,.15)', '#59a8ff', clamp(armor / (amax || 100), 0, 1));
    Object.assign(c, { fillStyle: '#fff', font: '700 17px Arial' + FF, textAlign: 'center', textBaseline: 'middle' });
    c.fillText(String(Math.ceil(hp)), 39, 40);
  }

  function drawCompass() {
    if (!changed(el.compass, 'bearing', H.bearing)) return;
    const c = ctx.compass, W = 300, Hh = 28, ppd = 2.5, b = H.bearing;
    c.clearRect(0, 0, W, Hh);
    c.fillStyle = 'rgba(0,0,0,.4)';
    c.fillRect(0, 4, W, 20);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = '700 12px Arial' + FF;
    var labels = { 0: '北', 45: '東北', 90: '東', 135: '東南', 180: '南', 225: '西南', 270: '西', 315: '西北' };
    var start = Math.floor((b - 60) / 15) * 15;
    for (var d = start; d <= b + 60; d += 15) {
      var x = W / 2 + (d - b) * ppd, dd = ((d % 360) + 360) % 360;
      var edge = 1 - Math.min(1, Math.abs(x - W / 2) / (W / 2));
      c.globalAlpha = 0.25 + edge * 0.75;
      if (labels[dd]) {
        c.fillStyle = dd === 0 ? '#ff5252' : '#fff';
        c.fillText(labels[dd], x, 14);
      }
      else {
        c.fillStyle = '#ddd';
        c.fillRect(x - 0.5, 10, 1, 8);
      }
    }
    c.globalAlpha = 1;
    c.fillStyle = '#ffd23c';
    c.fill(pathFor('M145 0H155L150 6Z'));
  }

  // Canvas and the wheel share the same SVG paths in 120 x 56 coordinates.
  const gunPaths = [
    [/fist|melee|^1$/i, 'M34 18H84Q98 18 98 30V40Q98 50 86 50H40Q30 50 30 38Z', 'M48 18V32M62 18V32M76 18V32', null, '#555'],
    [/smg|uzi|rifle/i, 'M14 22H82V30H110V36H82L76 38H58L54 52H44L46 38H30V46H22V32L14 30Z', 'M60 38H70V52H60Z', '#f2f2f2', '#000'],
    [/shot/i, 'M4 30L40 24H100L116 26V31L100 33L60 34L40 36L28 46H14L8 38Z', 'M54 33H82L80 40H56Z', '#b97a3c', '#000'],
    [/.*/, 'M26 18H92L96 22V30H66L62 34V52H48V34L44 30H26Z', null, '#222']
  ];
  const paths = new Map();
  function pathFor(d) {
    if (!paths.has(d)) paths.set(d, new Path2D(d));
    return paths.get(d);
  }
  function drawGunShape(c, id) {
    const [, main, detail, fill, stroke] = gunPaths.find(([pattern]) => pattern.test(id));
    Object.assign(c, { lineWidth: 1.5, lineJoin: 'round', fillStyle: '#f2f2f2', strokeStyle: '#000' });
    c.fill(pathFor(main));
    c.stroke(pathFor(main));
    if (fill) {
      c.fillStyle = fill;
      if (detail) c.fill(pathFor(detail));
      else c.fillRect(70, 20, 22, 3);
    }
    if (stroke) {
      c.strokeStyle = stroke;
      c.stroke(pathFor(detail));
    }
  }
  function drawWeaponIcon(id) {
    const c = ctx.wicon;
    c.clearRect(0, 0, 120, 56);
    drawGunShape(c, id);
  }

  // Weapon wheel
  let wheelOpen = false;
  const DEF_WEAPONS = [{ id: 'fists', name: '拳頭', clip: 0, max: 0 }, { id: 'pistol', name: '手槍', clip: 12, max: 12 },
    { id: 'smg', name: '衝鋒槍', clip: 30, max: 30 }, { id: 'shotgun', name: '霰彈槍', clip: 6, max: 6 }];
  const ammoStr = w => !w ? '' : w.melee || !w.max ? '∞' : (w.clip | 0) + ' / ' + (w.max | 0);
  function updateWheel() {
    if (wheelMode()) { v8Wheel(); wheelOpen = V8U.wheel.on; return; }
    const wheel = S().weaponWheel, open = !!wheel?.open && !PH.open;
    const opening = open && !wheelOpen;
    if (wheelOpen !== open) active(el.wheel, open);
    wheelOpen = open;
    if (!open) return;
    const ws = G.player?.weapons?.length ? G.player.weapons : DEF_WEAPONS;
    const hover = typeof wheel.hover === 'number' ? wheel.hover : -1, cur = G.player?.weapon?.id || '';
    const key = hover + '|' + cur + '|' + ws.map(w => w.clip | 0).join('|');
    if (changed(el.wheel, 'weapons', key) || opening) drawWheel(ws, hover, cur);
  }
  // segment i is centred at angle -90deg + i*360/n (clockwise, 0 = top)
  function drawWheel(ws, hov, curId) {
    var c = ctx.wheelCv, C = 230, R1 = 206, R0 = 84, n = Math.min(ws.length, 8), seg = Math.PI * 2 / n;
    c.clearRect(0, 0, 460, 460);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (var i = 0; i < n; i++) {
      var a = -Math.PI / 2 + i * seg, a0 = a - seg / 2 + 0.025, a1 = a + seg / 2 - 0.025, on = i === hov, ro = on ? R1 + 10 : R1;
      c.beginPath();
      c.arc(C, C, ro, a0, a1);
      c.arc(C, C, R0, a1, a0, true);
      c.closePath();
      if (on) {
        var g = c.createRadialGradient(C, C, R0, C, C, ro);
        g.addColorStop(0, 'rgba(255,79,154,.55)');
        g.addColorStop(1, 'rgba(255,180,90,.92)');
        c.fillStyle = g;
      }
      else c.fillStyle = 'rgba(12,12,28,.78)';
      c.fill();
      c.lineWidth = on ? 3 : 1.5;
      c.strokeStyle = on ? '#fff' : 'rgba(255,255,255,.28)';
      c.stroke();
      var mr = (R0 + R1) / 2 + (on ? 6 : 0), mx = C + Math.cos(a) * mr, my = C + Math.sin(a) * mr, w = ws[i], sc = on ? 0.95 : 0.78;
      c.save();
      c.globalAlpha = on ? 1 : 0.8;
      c.translate(mx - 60 * sc, my - 40 * sc);
      c.scale(sc, sc);
      drawGunShape(c, w.id);
      c.restore();
      c.fillStyle = on ? '#fff' : 'rgba(255,255,255,.75)';
      c.font = '800 13px Arial' + FF;
      c.fillText(ammoStr(w), mx, my + 26);
      if (w.id === curId) circle(c, C + Math.cos(a) * (ro - 12), C + Math.sin(a) * (ro - 12), 4, '#8dff9a', null, 0, 6.283);
    }
    circle(c, C, C, R0 - 8, 'rgba(5,5,15,.88)', 'rgba(255,255,255,.3)', 1.5, 6.283);
    var hw = ws[hov] || null;
    c.fillStyle = '#fff';
    c.font = '900 17px Arial' + FF;
    c.fillText(hw ? String(wpnZh(hw)) : '選擇武器', C, C - 8);
    c.font = '700 12px Arial' + FF;
    c.fillStyle = '#ffb36b';
    c.fillText(hw ? ammoStr(hw) : '移動滑鼠', C, C + 13);
  }

  // Characters (chips + switch wipe)
  const CHAR = { lucia: { name: 'Luna', zh: '露娜', col: '#ff4fa3' }, jason: { name: 'Jace', zh: '傑斯', col: '#19d3c5' } };
  let chipEls;
  function drawPortrait(c, id, col) {
    const W = 104, R = W / 2, jace = id === 'jason', hair = jace ? '#3a2416' : '#1d0f0a';
    function ellipse(color, y, rx, ry) {
      c.fillStyle = color;
      c.beginPath();
      c.ellipse(28, y, rx, ry, 0, 0, 6.283);
      c.fill();
    }
    c.save();
    c.beginPath();
    c.arc(R, R, R - 1, 0, 6.283);
    c.clip();
    const gradient = c.createLinearGradient(0, 0, 0, W);
    gradient.addColorStop(0, col);
    gradient.addColorStop(1, '#14081f');
    c.fillStyle = gradient;
    c.fillRect(0, 0, W, W);
    c.scale(W / 56, W / 56);
    if (!jace && id !== 'lucia') {
      ellipse('rgba(0,0,0,.35)', 58, 22, 12);
      circle(c, 28, 26, 10, 'rgba(0,0,0,.35)', null, 0, 6.283);
    } else {
      c.fillStyle = hair;
      if (!jace) c.fill(pathFor('M14 30Q12 9 28 9Q44 9 42 30Q47 46 40 54H16Q9 46 14 30'));
      ellipse(jace ? '#e8e2d0' : '#2a1a3a', 59, 22, 13);
      c.fillStyle = jace ? '#c98f68' : '#b97856';
      c.fillRect(24, 35, 8, 11);
      ellipse(c.fillStyle, 27, 9.5, 11.5);
      c.fillStyle = hair;
      if (jace) {
        c.fill(pathFor('M18.5 25Q18 13 28 13Q38 13 37.5 25Q35 18 28 18.5Q21 18 18.5 25'));
        c.globalAlpha = 0.55;
        c.fill(pathFor('M19 28Q20 40 28 40Q36 40 37 28Q34 35 28 35.5Q22 35 19 28'));
        c.globalAlpha = 1;
      } else {
        c.fill(pathFor('M18 29Q17 14 28 14Q39 14 38 29Q35 19 27 19Q22 21 18 29'));
        circle(c, 18.6, 32, 1.4, '#ffd14f', null, 0, 6.283);
        c.fillStyle = '#c0395a';
        c.fillRect(25.5, 32.6, 5, 1.3);
      }
      c.fillStyle = '#120a08';
      c.fillRect(23.4, 26, 2.4, 1.6);
      c.fillRect(30.2, 26, 2.4, 1.6);
    }
    c.restore();
    circle(c, R, R, R - 1.5, null, col, 2, 6.283);
  }
  function charDef(id, name) {
    return CHAR[id] || { name: name || String(id), zh: '', col: avatarCol(id) };
  }
  function updateChars() {
    const list = G.player?.characters;
    style(el.chars, 'display', list?.length ? '' : 'none');
    if (!list?.length) return;
    if (!chipEls) {
      chipEls = list.map(({ id, name }) => {
        const d = charDef(id, name), portrait = makeCanvas(104, 104);
        const chip = append(el.chars, 'ui-chip');
        chip.style.setProperty('--cc', d.col);
        chip.appendChild(portrait.canvas);
        drawPortrait(portrait.ctx, id, d.col);
        append(chip, 'nm', esc(d.zh || name || d.name));
        return { id, chip };
      });
      append(el.chars, 'ui-chipkey', '<kbd>C</kbd> 切換');
    }
    for (const { chip, id } of chipEls) active(chip, id === G.player.current);
    toggle(el.chars, 'locked', !!S().story?.lockSwitch || (P()?.wanted | 0) > 0);
  }
  function playWipe(id) {
    const nm = G.player?.characters?.find(ch => ch.id === id)?.name;
    var d = charDef(id, nm);
    el.wipe.className = '';
    el.wipe.style.setProperty('--c1', d.col);
    text(el.wipeName, d.zh || String(nm || d.name));
    text(el.wipeSub, '切換角色');
    void el.wipe.offsetWidth;
    el.wipe.className = 'on';
    clearTimeout(playWipe._t);
    playWipe._t = setTimeout(function () { el.wipe.className = ''; }, 1500);
  }

  // Subtitles / interact / robbery / mission failed
  const SUB = { t: 0, key: '', at: 0, obj: null, txt: '' };
  const SPK = { lucia: '#ff6fb5', luna: '#ff6fb5', '露娜': '#ff6fb5', jason: '#3fe0d0', jace: '#3fe0d0', '傑斯': '#3fe0d0' };
  function showSub(d) {
    if (!d) return;
    if (d.clear || !(d.text || d.line)) {
      SUB.t = 0;
      el.subs.classList.remove('on');
      return;
    }
    var spId = d.speaker || d.name || '', sp = d.speakerName || spId, tx = d.text || d.line, key = sp + '|' + tx;
    if (key === SUB.key && nowMs() - SUB.at < 1500) return;
    SUB.key = key;
    SUB.at = nowMs();
    var col = d.color != null ? hexCol(d.color, '#ffd14f') : (SPK[String(spId).toLowerCase()] || SPK[String(sp).toLowerCase()] || '#ffd14f');
    html(el.subs, (sp ? '<b style="color:' + esc(col) + '">' + esc(sp) + '：</b> ' : '') + esc(tx));
    el.subs.classList.add('on');
    SUB.t = d.duration || (d.until && S().time != null ? Math.max(1, d.until - S().time) : 0) || Math.max(2.6, 1.2 + String(tx).length * 0.055);
  }
  function updateSubs(rdt) {
    const sd = S().storyDialogue;
    if (sd !== SUB.obj || sd?.text !== SUB.txt) {
      Object.assign(SUB, { obj: sd, txt: sd?.text });
      if (sd) showSub(sd);
    }
    if (SUB.t > 0 && (SUB.t -= rdt) <= 0) el.subs.classList.remove('on');
  }
  function updateInteract() {
    const ip = S().interactPrompt, key = ip?.key || 'G';
    let txt = typeof ip === 'string' ? ip : ip?.text || ip?.label;
    if (PH.open || MD.name || P()?.alive === false) txt = null;
    if (!changed(el.iprompt, 'prompt', txt ? key + '|' + txt : '')) return;
    if (!txt) {
      el.iprompt.classList.remove('on');
      return;
    }
    var m = /^\s*([A-Z])\s{1,}(.*)$/.exec(txt), hasKey = true;
    if (m && m[1] === key) txt = m[2];
    else if (!/^[A-Z]\b/.test(txt) && typeof ip === 'string') hasKey = false; // status text without key ("Keep aiming...")
    var parts = esc(txt).split('  |  ');
    html(el.iprompt, (hasKey ? '<span class="kc">' + esc(key) + '</span>' : '<span class="kc dot"></span>') + '<span class="tx">' + parts.join('<i></i>') + '</span>');
    replay(el.iprompt);
  }
  function updateRobbery() {
    const r = S().robbery;
    display(el.rob, r && r.active !== false);
    if (!r || r.active === false) return;
    let prog = r.progress ?? (r.duration ? (r.t || 0) / r.duration : 0);
    const aiming = r.phase && r.phase !== 'bag';
    if (aiming && r.aim != null && r.progress === 0) prog = r.aim;
    prog = clamp(prog || 0, 0, 1);
    style(el.robFill, 'width', (prog * 100).toFixed(1) + '%');
    toggle(el.rob, 'aim', aiming);
    const lbl = (r.label || (aiming ? '威嚇店員' : '裝錢中')) + (r.shop ? '  —  ' + shopZh(r.shop) : '');
    text(el.robLbl, lbl);
  }
  function shopZh(nm) {
    const name = String(nm ?? '');
    const shop = G.world?.shops?.find(s => s?.nameZh && (name === s.id || (s.name && name.startsWith(s.name))));
    return shop?.nameZh || name;
  }
  // Phone
  const PH = { open: false, view: 'home', sel: 0, isel: 0, lockT: 0, unlocked: false, feed: [], unread: 0, tx: [], refT: 0,
    musicMuted: false, calling: false, hintHidden: false };
  var ICON = {
    map: '<svg viewBox="0 0 24 24"><path d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 9.6A2.6 2.6 0 1 1 12 6.4a2.6 2.6 0 0 1 0 5.2z" fill="#fff"/></svg>',
    contacts: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4.2" fill="#fff"/><path d="M3.5 21.5c0-4.6 3.8-7.4 8.5-7.4s8.5 2.8 8.5 7.4z" fill="#fff"/></svg>',
    swarmgram: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="5.5" fill="none" stroke="#fff" stroke-width="2.2"/><circle cx="12" cy="12" r="4.2" fill="none" stroke="#fff" stroke-width="2.2"/><circle cx="17.4" cy="6.6" r="1.3" fill="#fff"/></svg>',
    bank: '<svg viewBox="0 0 24 24"><path d="M12 2 2 7.2V9h20V7.2zM4 10.5h3v7.5H4zm6.5 0h3v7.5h-3zm6.5 0h3v7.5h-3zM2 19.5h20V22H2z" fill="#fff"/></svg>',
    stats: '<svg viewBox="0 0 24 24"><rect x="3.5" y="12" width="4" height="9" rx="1.2" fill="#fff"/><rect x="10" y="7" width="4" height="14" rx="1.2" fill="#fff"/><rect x="16.5" y="3" width="4" height="18" rx="1.2" fill="#fff"/></svg>',
    activities: '<svg viewBox="0 0 24 24"><path d="M5 21V3h2v2h11l-2.2 4L18 13H7v8z" fill="#fff"/></svg>',
    settings: '<svg viewBox="0 0 24 24"><path d="M12 1.8v3M12 19.2v3M1.8 12h3M19.2 12h3M4.8 4.8l2.1 2.1M17.1 17.1l2.1 2.1M4.8 19.2l2.1-2.1M17.1 6.9l2.1-2.1" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/><circle cx="12" cy="12" r="6.4" fill="none" stroke="#fff" stroke-width="2.4"/><circle cx="12" cy="12" r="2.4" fill="#fff"/></svg>'
  };
  var APPS = [
    { id: 'map', name: '地圖', bg: 'linear-gradient(145deg,#3ddc84,#0c7d61)' },
    { id: 'contacts', name: '聯絡人', bg: 'linear-gradient(145deg,#ffb347,#ff5f3d)' },
    { id: 'swarmgram', name: 'Swarmgram', bg: 'radial-gradient(circle at 30% 110%,#feda75 0,#fa7e1e 25%,#d62976 50%,#962fbf 75%,#4f5bd5 100%)' },
    { id: 'bank', name: '銀行', bg: 'linear-gradient(145deg,#4fa3ff,#1a36a8)' },
    { id: 'stats', name: '統計', bg: 'linear-gradient(145deg,#b58cff,#5321c9)' },
    { id: 'activities', name: '活動', bg: 'linear-gradient(145deg,#ff6a88,#ff2d55)' },
    { id: 'settings', name: '設定', bg: 'linear-gradient(145deg,#a3abbd,#454c5c)' }
  ];
  var DAYS = ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'];
  var IMG_G = ['linear-gradient(170deg,#ff6a88,#ff99ac 45%,#fcb69f)', 'linear-gradient(170deg,#2b5876,#4e4376)', 'linear-gradient(170deg,#f7971e,#ffd200)',
    'linear-gradient(170deg,#0f2027,#2c5364)', 'linear-gradient(170deg,#7a2bff,#ff3cac 60%,#ffb36b)', 'linear-gradient(170deg,#11998e,#38ef7d)'];

  function bindChoices(items, select, activate) {
    items.forEach((item, i) => {
      item.addEventListener('mouseenter', () => select(i));
      item.addEventListener('click', () => activate(i));
    });
  }
  function bindPhone() {
    el.phApps = [...el.phone.querySelectorAll('.ph-app')];
    const select = i => {
      PH.sel = i;
      phSel();
    };
    bindChoices(el.phApps, select, i => {
      select(i);
      openApp(APPS[i].id);
    });
    el.phBody.addEventListener('click', e => {
      const item = e.target.closest('.ph-item');
      if (!item) return;
      PH.isel = [...el.phBody.querySelectorAll('.ph-item')].indexOf(item);
      phItemSel();
      phActivate();
    });
    seedPosts();
  }

  function canOpenPhone() {
    var s = S(), p = s.player;
    return s.running && !s.paused && !s.chatOpen && !s.uiModal && !s.cutscene && (!p || p.alive !== false) && !(s.weaponWheel && s.weaponWheel.open) && !mapHeld;
  }
  function openPhone() {
    if (PH.open) return;
    releaseFlightUp();
    Object.assign(PH, { open: true, unlocked: false, lockT: 0.8 });
    S().phoneOpen = true;
    el.phLock.classList.remove('up');
    phHome();
    hangUp();
    var n = PH.feed[0];
    html(el.phLNote, PH.unread && n ? '<b>Swarmgram</b> · ' + PH.unread + ' 則新貼文<br><span>' + esc(n.author) + ': ' + esc(String(n.text).slice(0, 60)) + '</span>' : '');
    el.phLNote.style.display = PH.unread ? '' : 'none';
    phSel();
    phClock(true);
    el.phone.classList.add('on');
    tryOr(() => document.exitPointerLock?.());
    G.emit?.('phone', { open: true });
  }
  function closePhone(noLock) {
    if (!PH.open) return;
    v8Leave();
    hangUp();
    PH.open = false;
    S().phoneOpen = false;
    el.phone.classList.remove('on');
    G.emit?.('phone', { open: false });
    var s = S();
    if (!noLock && s.running && !s.paused) lockPointer();
  }
  function unlockPhone() {
    PH.unlocked = true;
    PH.lockT = 0;
    el.phLock.classList.add('up');
  }
  function phSel() {
    highlight(el.phApps, PH.sel);
    el.phApps[PH.sel]?.scrollIntoView?.({ block: 'nearest' });
  }
  function phHome() {
    v8Leave();
    PH.view = 'home';
    el.phApp.classList.remove('on');
  }
  function openApp(id) {
    const a = APPS.find(app => app.id === id);
    if (!a) return;
    if (!PH.unlocked) unlockPhone();
    PH.view = id;
    PH.isel = 0;
    html(el.phTitle, id === 'swarmgram' ? '<span class="sg">Swarmgram</span>' : a.name);
    el.phApp.className = 'ph-appview on app-' + id;
    if (id === 'swarmgram') {
      PH.unread = 0;
      syncBadge();
    }
    renderApp(true);
    el.phBody.scrollTop = 0;
  }
  const phFlash = message => replayMessage(el.phFlash, message, 2200);
  function syncBadge() {
    if (!el.phBadge) return;
    text(el.phBadge, PH.unread > 9 ? '9+' : String(PH.unread));
    el.phBadge.classList.toggle('on', PH.unread > 0);
  }
  const gameDay = () => Math.floor(((S().time || 0) / 240)) ;
  function phClock(force) {
    if (!changed(el.phTime, 'clock', clockStr) && !force) return;
    for (const node of [el.phTime, el.phWClock, el.phLClock]) text(node, clockStr);
    const day = gameDay(), date = DAYS[(day + 4) % 7] + ' · 第 ' + (day + 1) + ' 天';
    text(el.phWDate, date);
    text(el.phLDate, date);
    const pos = P()?.pos;
    if (pos) text(el.phWLoc, zoneZh(zoneInfo(pos.x, pos.z)) + ' · 索拉拉州');
  }
  // ---- app content ----
  function ago(t) {
    var s = (nowMs() - t) / 1000;
    if (s < 60) return '剛剛';
    var m = s / 60;
    if (m < 60) return Math.floor(m) + ' 分鐘前';
    var h = m / 60;
    if (h < 24) return Math.floor(h) + ' 小時前';
    return Math.floor(h / 24) + ' 天前';
  }
  function kfmt(n) {
    n = n || 0;
    if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
    return String(n | 0);
  }
  function avatar(name, size) {
    return '<span class="ph-av" style="background:' + avatarCol(name) + (size ? ';width:' + size + 'px;height:' + size + 'px;line-height:' + size + 'px;font-size:' + Math.round(size * 0.38) + 'px' : '') + '">' + esc(initials(name)) + '</span>';
  }
  function richText(t) {
    return esc(t).replace(/(^|\s)(#[A-Za-z0-9_À-￿]+)/g, '$1<span class="ph-tag">$2</span>').replace(/(^|\s)(@[A-Za-z0-9_.]+)/g, '$1<span class="ph-tag">$2</span>');
  }
  function getContacts() {
    const st = G.story;
    let list = tryOr(() => st?.getContacts?.()) || (Array.isArray(st?.contacts) && st.contacts);
    if (!list?.length) list = [{ name: '露娜', handle: '@lucia' }, { name: '傑斯', handle: '@jason' }, { name: '媽媽' }];
    return list.filter(Boolean).map(c => ({
      name: c.name || c.id || '?', handle: c.handle || '', desc: c.desc || '', available: c.available !== false,
      mid: (c.missionId ?? (typeof c.mission === 'string' ? c.mission : c.mission?.id)) || null,
      title: c.missionTitle || c.mission?.title || ''
    }));
  }
  function missionCount() {
    const list = tryOr(() => G.story?.missionList?.());
    return list ? list.filter(m => m.done).length + ' / ' + list.length : null;
  }
  function musicMuted() {
    const a = G.audio;
    const muted = tryOr(() => a?.isMusicMuted?.()) ?? a?.musicMuted;
    if (typeof muted === 'boolean') return muted;
    return typeof a?.muted === 'boolean' ? a.muted : PH.musicMuted;
  }
  function prettyKey(k) {
    var s = String(k).replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  function fmtTime(sec) {
    sec = Math.max(0, sec | 0);
    var h = (sec / 3600) | 0, m = ((sec % 3600) / 60) | 0, s = sec % 60;
    return (h ? h + ' 小時 ' : '') + m + ' 分 ' + (s < 10 ? '0' : '') + s + ' 秒';
  }
  var STAT_ZH = { stunts: '特技跳躍次數', shards: '霓虹碎片', jobsDone: '完成活動數', racesWon: '賽車獲勝', hijacks: '劫車次數', styleEarned: '花式駕駛獎金', bountiesDone: '完成懸賞數', kills: '擊殺數', missionsDone: '完成任務數', robberies: '搶劫次數', timePlayed: '遊玩時間', distanceDriven: '駕駛距離', wantedMax: '最高通緝等級', deaths: '死亡次數', busted: '被逮捕次數' };
  function statName(k) { return STAT_ZH[k] || prettyKey(k); }
  function fmtStat(k, v) {
    if (typeof v !== 'number') return esc(v);
    if (k === 'shards') return v + ' / 20';
    if (/dist|meter|metre/i.test(k)) return v >= 1000 ? (v / 1000).toFixed(1) + ' 公里' : Math.round(v) + ' 公尺';
    if (/time|secs|seconds|played/i.test(k)) return fmtTime(v);
    if (/money|cash|earn|spent|loot/i.test(k)) return '$' + fmt(v);
    if (/wanted/i.test(k)) return v + ' ★';
    return v % 1 === 0 ? fmt(v) : v.toFixed(1);
  }
  function appHtml(id) {
    var h = '', i, s = S(), p = s.player || {};
    if (V8APP[id]) return V8APP[id].html();
    if (id === 'bank') return bankHtml(p);
    if (id === 'map') {
      return '<div class="ph-maploc"></div>';
    } else if (id === 'contacts') {
      var cs = getContacts(), busy = storyActive();
      h += '<div class="ph-sec">' + (busy ? '任務進行中' : '我的最愛') + '</div>';
      for (i = 0; i < cs.length; i++) {
        var c = cs[i], stt = busy ? '<em class="busy">忙線中</em>' : (c.mid && c.available ? '<em class="call">任務</em>' : (c.mid ? '<em class="wait">稍後</em>' : '<em>撥打</em>'));
        h += '<div class="ph-item ph-contact">' + avatar(c.name, 40) + '<div class="ci"><b>' + esc(c.name) + '</b><small>' +
          esc(c.title ? '任務：' + c.title : (c.desc || c.handle || '手機')) + '</small></div>' + stt + '</div>';
      }
      var mc = missionCount(); if (mc) h += '<div class="ph-foot">主線進度 ' + mc + '</div>';
      h += v8ContactsHtml();
      return h;
    } else if (id === 'swarmgram') {
      h += '<div class="ph-stories">';
      var seen = {}, n = 0;
      for (i = 0; i < PH.feed.length && n < 6; i++) { var a = PH.feed[i].author; if (seen[a]) continue; seen[a] = 1; n++; h += '<span class="st">' + avatar(a, 44) + '<small>' + esc(String(a).split(' ')[0]) + '</small></span>'; }
      h += '</div>';
      for (i = 0; i < PH.feed.length; i++) {
        var q = PH.feed[i];
        h += '<div class="ph-item ph-post"><div class="hd">' + avatar(q.author, 32) + '<div><b>' + esc(q.author) + '</b>' + (q.verified ? '<span class="vf">✓</span>' : '') +
          '<small>' + esc(q.handle) + ' · ' + ago(q.t) + '</small></div></div>' +
          (q.img != null ? '<div class="img" style="background:' + IMG_G[q.img % IMG_G.length] + '"><svg viewBox="0 0 300 160" preserveAspectRatio="xMidYMax slice"><path d="' + q.palm + '" fill="rgba(10,3,20,.75)"/></svg></div>' : '') +
          '<div class="tx">' + richText(q.text) + (q.tag && String(q.text).indexOf('#' + q.tag) < 0 ? ' <span class="ph-tag">#' + esc(q.tag) + '</span>' : '') + '</div>' +
          '<div class="ac"><span class="lk' + (q.liked ? ' on' : '') + '">♥ ' + kfmt(q.likes + (q.liked ? 1 : 0)) + '</span><span>◯ ' + kfmt(q.cm) + '</span><span>➦</span></div></div>';
      }
      return h;
    } else if (id === 'stats') {
      var st = s.stats || {}, rows = [];
      for (var k in st) if (Object.prototype.hasOwnProperty.call(st, k) && (typeof st[k] === 'number' || typeof st[k] === 'string')) rows.push([statName(k), fmtStat(k, st[k])]);
      rows.push(['已完成支線', fmt(mission.done)]);
      var svr = v8s(); if (svr) rows.unshift(['聲望', esc(svr.repTitle()) + '（' + svr.rep() + '）']);
      rows.push(['最高現金', '$' + fmt(best)]);
      if (!st.timePlayed && s.time != null) rows.push(['本次遊玩時間', fmtTime(s.time)]);
      var mcs = missionCount(); if (mcs) rows.unshift(['主線任務', mcs]);
      h += '<div class="ph-sec">生涯</div>';
      for (i = 0; i < rows.length; i++) h += '<div class="ph-item ph-row"><span>' + esc(rows[i][0]) + '</span><b>' + rows[i][1] + '</b></div>';
      return h;
    } else if (id === 'activities') {
      var info = (G.story && G.story.getActivities) ? G.story.getActivities() : null;
      if (!info) return '<div class="ph-empty">目前無法取得活動資料</div>';
      h += '<div class="ph-sec">' + (info.current ? '進行中：' + esc(info.current.title) : '街頭活動（Enter 開始）') + '</div>';
      for (i = 0; i < info.activities.length; i++) {
        var ac = info.activities[i];
        h += '<div class="ph-item ph-contact">' + avatar(ac.title, 40) + '<div class="ci"><b>' + esc(ac.title) + '</b><small>' +
          esc(ac.active ? '進行中・點選放棄' : (ac.available ? ac.desc + '・' + ac.reward : ac.why + '・' + ac.desc)) + '</small></div>' +
          (ac.active ? '<em class="busy">放棄</em>' : ac.available ? '<em class="call">開始</em>' : '<em class="wait">不可</em>') + '</div>';
      }
      h += '<div class="ph-sec">每日懸賞</div>';
      for (i = 0; i < info.bounties.length; i++) {
        var bo = info.bounties[i];
        h += '<div class="ph-item ph-row"><span>' + esc(bo.text) + '（' + bo.progress + '/' + bo.target + '）</span><b>' + (bo.done ? '✓ 已領取' : '$' + fmt(bo.reward)) + '</b></div>';
      }
      h += '<div class="ph-sec">收集與成就</div>';
      h += '<div class="ph-item ph-row"><span>霓虹碎片</span><b>' + info.shards.got + ' / ' + info.shards.total + '</b></div>';
      h += '<div class="ph-item ph-row"><span>特技跳躍</span><b>' + fmt(info.stats.stunts) + '</b></div>';
      h += '<div class="ph-item ph-row"><span>賽車獲勝</span><b>' + fmt(info.stats.racesWon) + '</b></div>';
      h += '<div class="ph-foot">提示：賽車、載客需先坐進車內；碎片散落在城市各處</div>';
      return h;
    } else if (id === 'settings') {
      var q2 = (G.settings && G.settings.quality) || 'high', mm = musicMuted();
      h += '<div class="ph-sec">顯示</div>';
      h += '<div class="ph-item ph-set" data-k="q"><span>畫質</span><em class="tg ' + (q2 === 'low' ? '' : 'on') + '">' + esc(G.qualityNames?.[q2] || (q2 === 'high' ? '高' : '低')) + '</em></div>';
      h += '<div class="ph-item ph-set" data-k="h"><span>操作提示</span><em class="tg ' + (PH.hintHidden ? '' : 'on') + '">' + (PH.hintHidden ? '關' : '開') + '</em></div>';
      h += '<div class="ph-item ph-set" data-k="c"><span>過場動畫</span><em class="tg ' + (cutsceneOn() ? 'on' : '') + '">' + (cutsceneOn() ? '開' : '關') + '</em></div>';
      h += '<div class="ph-sec">音訊</div>';
      h += '<div class="ph-item ph-set" data-k="m"><span>音樂</span><em class="tg ' + (mm ? '' : 'on') + '">' + (mm ? '靜音' : '開') + '</em></div>';
      h += '<div class="ph-sec">遊戲</div>';
      h += '<div class="ph-item ph-set red" data-k="r"><span>重新開始</span><em>↻</em></div>';
      h += '<div class="ph-foot">GTA-SWARM VI · 索拉拉版</div>';
      return h;
    }
    return '';
  }
  function renderApp(force) {
    if (PH.view === 'home') return;
    const h = appHtml(PH.view);
    if (!changed(el.phBody, 'content', h) && !force) return;
    var sc = el.phBody.scrollTop;
    el.phBody.innerHTML = h;
    if (!force) el.phBody.scrollTop = sc;
    if (PH.view === 'map') el.phBody.prepend(ctx.phone.canvas);
    el.phLocation = el.phBody.querySelector('.ph-maploc');
    phItemSel(true);
    V8APP[PH.view]?.after?.(el.phBody);
  }
  function phItemSel(noScroll) {
    const items = el.phBody.querySelectorAll('.ph-item');
    PH.isel = clamp(PH.isel, 0, Math.max(0, items.length - 1));
    highlight(items, PH.isel);
    if (!noScroll) tryOr(() => items[PH.isel]?.scrollIntoView?.({ block: 'nearest' }));
  }
  function phActivate() {
    var items = el.phBody.querySelectorAll('.ph-item'), it = items[PH.isel];
    if (!it) return;
    if (V8APP[PH.view] && V8APP[PH.view].act) { V8APP[PH.view].act(PH.isel, it); return; }
    if (PH.view === 'bank') { if (BANK_ACTS[PH.isel]) { phFlash(BANK_ACTS[PH.isel][1]()); renderApp(); } return; }
    if (PH.view === 'contacts') { var cs = getContacts(); if (cs[PH.isel]) callContact(cs[PH.isel]); else v8ContactAct(PH.isel - cs.length); }
    else if (PH.view === 'activities') {
      var inf = G.story && G.story.getActivities ? G.story.getActivities() : null, ai = inf && inf.activities[PH.isel];
      if (ai) {
        if (!ai.active && !ai.available) { phFlash(ai.why || '目前不可進行'); return; }
        var okA = G.story.startActivity(ai.id);
        if (okA && !ai.active) { closePhone(); return; }
        renderApp(true);
      }
    }
    else if (PH.view === 'swarmgram') { var q = PH.feed[PH.isel]; if (q) { q.liked = !q.liked; renderApp(); } }
    else if (PH.view === 'settings') {
      var k = it.getAttribute('data-k');
      if (k === 'q') toggleQuality();
      else if (k === 'c') toggleCutscenes();
      else if (k === 'm') { var m = !musicMuted(); PH.musicMuted = m; if (G.audio && typeof G.audio.setMusicMuted === 'function') { try { G.audio.setMusicMuted(m); } catch (e) { } } }
      else if (k === 'h') { PH.hintHidden = !PH.hintHidden; el.hint.style.display = PH.hintHidden ? 'none' : ''; }
      else if (k === 'r') { location.reload(); return; }
      renderApp();
    }
  }
  function hangUp() {
    clearTimeout(PH.dialTimer);
    clearTimeout(PH.hangTimer);
    PH.calling = false;
    el.phCall.classList.remove('on');
  }
  function callContact(c) {
    if (PH.calling) return;
    if (storyActive()) return phFlash('忙線中，請先完成目前的任務');
    clearTimeout(PH.hangTimer);
    PH.calling = true;
    el.phCall.innerHTML = avatar(c.name, 92) + '<b>' + esc(c.name) + '</b><small>撥號中…</small><span class="hang">✕</span>';
    el.phCall.classList.add('on');
    el.phCall.querySelector('.hang').addEventListener('click', e => {
      e.stopPropagation();
      hangUp();
    });
    PH.dialTimer = setTimeout(function () {
      if (!PH.calling) return;
      PH.calling = false;
      if (c.mid && typeof G.story?.startMission === 'function') {
        closePhone(true);
        if (tryOr(() => G.story.startMission(c.mid) !== false)) {
          lockPointer();
          return;
        }
        openPhone();
        openApp('contacts');
        phFlash((P() && P().wanted > 0) ? '先甩掉警察再說' : c.name + '暫時沒有任務給你');
      } else {
        el.phCall.querySelector('small').textContent = c.mid ? '無人接聽' : '語音信箱';
        phFlash(c.title ? c.name + '：「現在不行。」' : c.name + '沒有接電話');
      }
      PH.hangTimer = setTimeout(hangUp, 900);
    }, 1300);
  }
  function drawPhoneMap() {
    const pos = P()?.pos;
    if (!ctx.phone || !pos) return;
    drawMap('phone', ctx.phone);
    text(el.phLocation, zoneZh(zoneInfo(pos.x, pos.z)) + ' — ' + streetAt(pos.x, pos.z));
  }
  const appMove = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: 3 };
  function phKey(code) {
    if (!PH.unlocked) {
      unlockPhone();
      if (isEnter(code)) return;
    }
    if (PH.calling) {
      if (code === 'Backspace') hangUp();
      return;
    }
    const home = PH.view === 'home';
    if (code === 'Backspace') return home ? closePhone() : phHome();
    if (home) {
      if (isEnter(code)) return openApp(APPS[PH.sel].id);
      PH.sel = (PH.sel + appMove[code] + APPS.length) % APPS.length;
      return phSel();
    }
    if (code === 'ArrowLeft' && !PH.isel) return phHome();
    const count = el.phBody.querySelectorAll('.ph-item').length;
    if (!count) {
      if (code === 'ArrowDown') el.phBody.scrollTop += 60;
      return;
    }
    if (isEnter(code)) return phActivate();
    PH.isel = clamp(PH.isel + Math.sign(appMove[code]), 0, count - 1);
    phItemSel();
  }

  // ---- social feed + toasts ----
  function addPost(d, agoMin) {
    if (!d) return;
    var author = d.author || d.name || '匿名網友', hs = hashStr(author + d.text), h = d.handle || ('@' + (String(author).toLowerCase().replace(/[^a-z0-9]+/g, '') || ('user' + (hs % 9000 + 1000))));
    if (h.charAt(0) !== '@') h = '@' + h;
    var q = { author: author, handle: h, text: d.text || '', likes: d.likes != null ? d.likes | 0 : 20 + hs % 4000, tag: d.tag || '',
      t: nowMs() - (agoMin || 0) * 60000, liked: false, cm: (hs >> 3) % 300, verified: /news|live|pd|swarmgram|daily|weather|新聞|日報|氣象|警|官方/i.test(author + h),
      img: (d.img || (hs % 5 < 2)) ? hs % IMG_G.length : null };
    if (q.img != null) q.palm = palmPath(60 + hs % 180, 175, 120 + hs % 30, (hs % 50) - 25, 7);
    PH.feed.unshift(q);
    if (PH.feed.length > 50) PH.feed.length = 50;
    if (agoMin != null) return;
    if (PH.open && PH.view === 'swarmgram') {
      PH.isel++;
      return renderApp();
    }
    PH.unread++;
    syncBadge();
    if (!PH.open) toast(q);
  }
  function seedPosts() {
    var seeds = [
      [{ author: 'Swarmgram', handle: 'swarmgram', text: '歡迎來到索拉拉！快來分享你最精彩的時刻 #GTASwarmVI', likes: 120400 }, 240],
      [{ author: '露娜', handle: 'lucia.unbothered', text: '重新開始，還是同一座城市。 #家人 #霓虹灣', likes: 880, img: 1 }, 150],
      [{ author: '索拉拉氣象', handle: 'leowx', text: '今晚日落時間 7:58，濕度：爆表。 #霓虹灣 #索拉拉', likes: 9100 }, 95],
      [{ author: '瑪莉索', handle: 'dockqueen_mari', text: '到底是誰把快艇停在高速公路上，它到現在還在那裡耶 #索拉拉', likes: 5300, img: 1 }, 41],
      [{ author: '阿肯', handle: 'kennyp_flips', text: '買了一台水上摩托車，現在放在我家客廳，請不要再問了 #船生活', likes: 1203, img: 1 }, 18],
      [{ author: '霓虹海灘日報', handle: 'neonbeachdaily', text: '海洋大道某飯店泳池又出現鱷魚，經理表示牠「有付房錢」。 #只有索拉拉才有', likes: 48200 }, 4]
    ];
    for (const [post, age] of seeds) addPost(post, age);
  }
  function toast(q) {
    while (el.toasts.childNodes.length >= 3) el.toasts.removeChild(el.toasts.firstChild);
    var t = append(el.toasts, 'ui-toast',
      '<div class="ti"><span class="sgi">' + ICON.swarmgram + '</span><b>SWARMGRAM</b><small>剛剛</small></div>' +
      '<div class="tb">' + avatar(q.author, 30) + '<p><b>' + esc(q.author) + '</b> ' + esc(String(q.text).slice(0, 90)) + (String(q.text).length > 90 ? '…' : '') + '</p></div>');
    setTimeout(function () { t.classList.add('out'); }, 4300);
    setTimeout(() => t.remove(), 4900);
  }

  // ---- bank transactions ----
  const lastTag = { l: '', t: -1e9 };
  const tagMoney = l => Object.assign(lastTag, { l, t: nowMs() });
  function bankOwner() {
    var cur = G.player && G.player.current, d = cur && CHAR[cur];
    return d?.zh ? d.zh + '的帳戶' : '聯名帳戶';
  }
  function pushTx(a) {
    var l = (nowMs() - lastTag.t < 1500 && lastTag.l) ? lastTag.l : null;
    if (!l) {
      var r = S().robbery;
      if (a > 0 && r) l = '商店搶劫' + (r.shop ? ' — ' + shopZh(r.shop) : '');
      else l = a > 0 ? (a <= 60 ? '拾取現金' : '存款') : (a >= -12 ? '零食' : '刷卡消費');
    }
    PH.tx.unshift({ a: a, l: l, t: nowMs() });
    if (PH.tx.length > 30) PH.tx.length = 30;
  }

  // HUD update
  function addDelta(n) {
    var d = append(el.deltas, 'ui-delta ' + (n > 0 ? 'p' : 'n'), (n > 0 ? '+$' : '-$') + fmt(Math.abs(n)));
    setTimeout(() => d.remove(), 1900);
  }
  function hurtFlash() {
    var t = nowMs();
    if (t - hurtAt < 120) return;
    hurtAt = t;
    replay(el.vig, 'hurt');
  }
  function toastDistrict(name, zh) {
    html(el.dtoast, esc(zh || name) + '<small>索拉拉州</small>');
    replay(el.dtoast);
  }
  function feedLine() {
    const line = append(el.feed, 'ui-feedline ui-shadow');
    while (el.feed.childNodes.length > 5) el.feed.firstChild.remove();
    setTimeout(() => line.remove(), 4600);
    return line;
  }
  function addFeed(message) { feedLine().textContent = message; }
  function policeSearching(s, p) {
    if (s.wantedSeen !== undefined) return s.wantedSeen === false || !!s.search;
    if (s.search !== undefined) return !!s.search;
    const near = o => o?.pos && !o.dead && o.alive !== false && distanceSq(p.pos, o.pos) < 45 ** 2;
    return !s.cops?.some(near) && !s.vehicles?.some(v => v?.isCop && near(v));
  }
  function wantedHUD(s, p, alive) {
    const level = p.wanted | 0, wanted = alive && level > 0;
    if (changed(el.stars, 'level', level)) el.starEls.forEach((star, i) => active(star, i < level));
    toggle(el.stars, 'flash', wanted && policeSearching(s, p));
    const progress = clamp(s.evadeProgress || 0, 0, 1);
    const evading = wanted && (progress > 0 || (s.wantedSeen === false && !!s.search));
    active(el.evade, evading);
    if (evading) style(el.evadeFill, 'width', Math.round(progress * 100) + '%');
    active(el.cueHeli, level >= 4 || !!s.helis?.length);
    active(el.cueRoad, level >= 5);
  }
  function updateLocation(s, { x, z }) {
    const hrs = (((s.timeOfDay ?? 0.35) % 1) + 1) % 1 * 24;
    const hour = Math.floor(hrs), minute = Math.floor((hrs - hour) * 60);
    if (changed(el.clock, 'minute', hour * 60 + minute)) {
      clockStr = String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
      text(el.clock, clockStr);
    }
    const zone = zoneInfo(x, z), name = zone.name || zone.id || '', street = streetAt(x, z);
    if (name !== lastDistrict) {
      if (lastDistrict) toastDistrict(name, zoneZh(zone));
      lastDistrict = name;
    }
    const label = zoneZh(zone);
    html(el.district, esc(label) + '<small>' + esc(street) + '</small>');
  }
  function equipmentHUD(vehicle) {
    display(el.spanel, !!vehicle);
    display(el.wpanel, !vehicle);
    if (vehicle) {
      display(el.speed, true);
      const speed = Math.round(Math.abs(vehicle.speed || 0) * 3.6);
      const boost = vehicle.spec && !vehicle.isRider && !vehicle.spec.air && !vehicle.spec.heli
        ? ' · Shift 氮氣 ' + Math.round((vehicle.nitro ?? 1) * 100) + '%' : '';
      html(el.speed, speed + '<small>' + (vehicle.type === 'boat' ? '節' : 'km/h') + boost + '</small>');
      return;
    }
    const wp = G.player?.weapon, ammo = G.player?.ammo, id = wp ? wp.id : 'pistol';
    if (changed(el.wicon, 'weapon', id)) drawWeaponIcon(id);
    text(el.wname, wpnZh(wp) || String(id));
    const entry = wp?.clip == null && wheelMode() && weaponList().find(w => w.id === id);
    const melee = /fist/i.test(id) || wp?.melee || wp?.max === 0 || entry?._slot === 'melee';
    const clip = wp?.clip ?? entry?.ammo ?? ammo?.clip ?? 0, max = wp?.max ?? entry?.mag ?? ammo?.max ?? 0;
    html(el.ammo, melee ? '&infin;' : esc(clip) + '<small> / ' + esc(max) + '</small>');
    toggle(el.ammo, 'low', !melee && clip <= 2);
  }
  function updateHUD(dt) {
    const s = S(), p = s.player;
    if (!p?.pos) return;
    const alive = p.alive !== false, hp = Math.max(0, p.hp), mx = p.maxHp || 100;
    v7Hud(p);
    drawRing(hp, mx, p.armor ?? null, p.maxArmor);
    if (lastHp !== null && hp < lastHp - 0.5) hurtFlash();
    lastHp = hp;
    toggle(el.vig, 'low', hp / mx < 0.3 && alive);
    if (p.money !== lastMoney) {
      text(el.money, '$' + fmt(p.money));
      if (lastMoney !== null) {
        const delta = Math.round((p.money || 0) - lastMoney);
        if (delta) {
          addDelta(delta);
          pushTx(delta);
        }
        replay(el.money, 'pop');
      }
      lastMoney = p.money;
      if (p.money > best) {
        best = Math.floor(p.money);
        bestDirty = true;
      }
    }
    if (bestDirty && (bestSaveT -= dt) <= 0) {
      saveBest();
      bestSaveT = 3;
    }
    wantedHUD(s, p, alive);
    updateLocation(s, p.pos);
    if (s.radio && s.radio.name !== lastRadio) {
      if (lastRadio !== null && s.radio.name) {
        text(el.radio, '♪ ' + s.radio.name);
        replay(el.radio);
      }
      lastRadio = s.radio.name;
    }
    equipmentHUD(p.vehicle);
    const onFoot = !p.vehicle && alive && !PH.open && !MD.name;
    active(el.cross, onFoot && !wheelOpen && !p.scoped);
    active(el.prompt, onFoot && !s.interior && s.interactPrompt?.key !== 'F' && s.vehicles?.some(v => v?.pos && !v.dead && distanceSq(v.pos, p.pos) < 16));
    if (bannerT > 0 && (bannerT -= dt) <= 0) el.banner.classList.remove('on');
  }
  function updateFps(dt) {
    fpsAcc += dt;
    fpsFrames++;
    if (fpsAcc >= 0.5) {
      fpsVal = Math.round(fpsFrames / fpsAcc);
      fpsAcc = 0;
      fpsFrames = 0;
    }
    if (!fpsOn) return;
    const s = S(), info = G.renderer?.info?.render;
    const job = storyOn ? '主線進行中，已暫停' : jobs[mission.type]?.name || mission.type;
    text(el.fps, '幀率：' + fpsVal + '\n行人：' + (s.peds?.length || 0) + '  警察：' + (s.cops?.length || 0) +
      '\n車輛：' + (s.vehicles?.length || 0) + (info ? '\n繪製呼叫：' + info.calls + '  三角面：' + info.triangles : '') +
      '\n支線：' + mission.done + '（' + job + '）');
  }

  // v5 MULTIPLAYER UI
  const NT = { ever: false, w: 1280, h: 720, tv: null, pool: [], tagN: 0, scoreOn: false, scoreList: null, scoreT: 0,
    badgeT: 0, fadeT: 0, badgeKey: '' };
  const mp = { open: false, busy: false, view: 'main', mode: '', token: 0, key: '' };

  function stopKeys(inp) { ['keydown', 'keyup', 'keypress'].forEach(function (ev) { inp.addEventListener(ev, function (e) { e.stopPropagation(); }); }); }
  const isTextTarget = t => ['INPUT', 'TEXTAREA', 'SELECT'].includes(t?.tagName);
  const netState = () => S().net || null;
  const netOnline = () => netState()?.status === 'online';
  const netPlayers = () => typeof G.net?.players === 'object' ? G.net.players : null;
  const myId = () => netState()?.id ?? null;
  function playerColor(id) {
    var h = (typeof id === 'number' ? id : hashStr(id));
    return 'hsl(' + ((h * 67) % 360) + ',80%,60%)';
  }
  const lsGet = k => tryOr(() => localStorage.getItem(k), null);
  const lsSet = (k, v) => tryOr(() => localStorage.setItem(k, v));
  const chatAllowed = () => !!(S().running && !S().paused && !S().chatOpen && !PH.open && !mapHeld && netOnline() && el.chatIn);
  const cleanCode = v => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
  const netErrText = e => String((typeof e === 'string' ? e : e?.message || e?.error) || netState()?.error || '連線失敗');
  function roomCode() {
    const code = netState()?.room?.code || tryOr(() => G.net?.roomCode?.());
    return code ? String(code) : null;
  }
  const isHostNow = () => tryOr(() => G.net?.isHost?.()) ?? netState()?.room?.role === 'host';
  function copyText(value, done) {
    const finish = ok => tryOr(() => done?.(ok));
    function fallback() {
      const prev = document.activeElement, ta = document.createElement('textarea');
      const ok = tryOr(() => {
        Object.assign(ta, { value, readOnly: true });
        Object.assign(ta.style, { position: 'fixed', left: '-1000px', top: '0', opacity: '0' });
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        tryOr(() => ta.setSelectionRange(0, value.length));
        return !!document.execCommand?.('copy');
      }, false);
      tryOr(() => ta.remove());
      tryOr(() => prev?.focus());
      finish(ok);
    }
    if (!tryOr(() => navigator.clipboard.writeText(value).then(() => finish(true), fallback))) fallback();
  }
  function copyRoomCode(btn, normal) {
    var c = roomCode();
    if (!c) return;
    copyText(c, ok => {
      if (btn) {
        btn.textContent = ok ? '已複製！' : '複製失敗，請手動輸入';
        clearTimeout(btn._ft);
        btn._ft = setTimeout(function () { btn.textContent = normal; }, 1600);
      }
    });
  }
  const isEnter = code => code === 'Enter' || code === 'NumpadEnter';
  function bindMultiplayer() {
    const stop = e => e.stopPropagation();
    for (const input of [el.mpName, el.mpCodeIn, el.mpSrv, el.chatIn]) {
      input.addEventListener('keyup', stop);
      input.addEventListener('keypress', stop);
      input.addEventListener('keydown', e => {
        e.stopPropagation();
        if (e.isComposing || e.keyCode === 229) return;
        const enter = isEnter(e.code);
        if (!enter && e.code !== 'Escape') return;
        e.preventDefault();
        if (input === el.chatIn) closeChat(enter);
        else if (!enter) mpEscape();
        else if (input === el.mpSrv) mpConnect();
        else if (input === el.mpCodeIn || el.mpJoinBox.style.display !== 'none') mpJoinRoom();
      });
    }
    el.mpCodeIn.addEventListener('input', () => {
      var c = cleanCode(el.mpCodeIn.value);
      if (el.mpCodeIn.value !== c) el.mpCodeIn.value = c;
    });
    el.mpCodeIn.addEventListener('paste', e => {
      const t = tryOr(() => (e.clipboardData || window.clipboardData).getData('text'));
      if (!t) return; // let the browser paste, the input handler cleans it
      e.preventDefault();
      el.mpCodeIn.value = cleanCode(t);
    });
    el.mpJoinBtn.addEventListener('click', () => {
      if (mp.busy) return;
      if (el.mpJoinBox.style.display === 'none') {
        el.mpJoinBox.style.display = 'block';
        try { el.mpCodeIn.focus(); } catch {}
      }
      else mpJoinRoom();
    });
    el.mpJoinNo.addEventListener('click', hideJoin);
    el.badge.addEventListener('click', () => {
      const code = roomCode();
      if (code) copyText(code, ok => {
        text(el.badgeTxt, ok ? '已複製房號！' : '複製失敗');
        setTimeout(() => { NT.badgeKey = ''; }, 1400);
      });
    });
  }
  const defaultName = () => lsGet('gtaswarm.name')?.trim().slice(0, 16) || '玩家' + Math.floor(1000 + Game.u.rand(0, 1) * 9000);
  function defaultServer() {
    const url = lsGet('gtaswarm.server')?.trim() || tryOr(() => G.net?.defaultUrl?.());
    if (url) return String(url);
    return /^https?:$/.test(window.location?.protocol) && location.host || 'localhost:8080';
  }
  function setMpView(v) {
    mp.view = v;
    style(el.mpMain, 'display', v === 'main' ? '' : 'none');
    style(el.mpHosted, 'display', v === 'host' ? '' : 'none');
  }
  function setMpErr(message) {
    text(el.mpErr, message || '');
    display(el.mpErr, !!message);
  }
  function setMpStat(cls, message) {
    if (changed(el.mpStat, 'status', cls)) el.mpStat.className = 'mp-stat ' + cls;
    text(el.mpStat, message);
  }
  function setBusy(busy) {
    mp.busy = !!busy;
    for (const button of [el.mpHost, el.mpJoinBtn, el.mpJoinGo, el.mpGo]) toggle(button, 'dis', busy);
    text(el.mpBack, busy ? '取消' : '返回');
  }
  const netLeave = () => tryOr(() => typeof G.net?.leaveRoom === 'function' ? G.net.leaveRoom() : G.net?.disconnect?.());
  function openMp() {
    if (started) return;
    Object.assign(mp, { open: true, key: '', mode: '' });
    mp.token++;
    el.mpName.value = defaultName();
    el.mpSrv.value = defaultServer();
    el.mpCodeIn.value = '';
    hideJoin();
    setBusy(false);
    setMpStat('', '');
    setMpView('main');
    el.mpPanel.style.display = 'block';
    el.menu.style.display = 'none';
    mpSync();
    tryOr(() => el.mpName.focus());
    tryOr(() => el.mpName.select?.());
  }
  function closeMp(cancel) {
    if (!mp.open) return;
    if (cancel && (mp.view === 'host' || mp.busy || ['connecting', 'error'].includes(netState()?.status))) netLeave();
    mp.open = false;
    mp.token++;
    mp.mode = '';
    setBusy(false);
    el.mpPanel.style.display = 'none';
    el.menu.style.display = '';
    for (const input of [el.mpName, el.mpSrv, el.mpCodeIn]) tryOr(() => input.blur());
  }
  function cancelConnection() {
    mp.token++;
    mp.mode = '';
    netLeave();
    resetConnection('');
  }
  const mpBack = () => mp.busy ? cancelConnection() : closeMp(true);
  function mpCloseRoom() {
    cancelConnection();
    setMpView('main');
  }
  function hideJoin() {
    el.mpJoinBox.style.display = 'none';
    setMpErr('');
  }
  function mpEscape() {
    if (mp.view === 'host') mpCloseRoom();
    else if (el.mpJoinBox.style.display !== 'none') hideJoin();
    else mpBack();
  }
  function mpNameVal() {
    var name = (el.mpName.value || '').trim().slice(0, 16) || defaultName();
    el.mpName.value = name;
    lsSet('gtaswarm.name', name);
    return name;
  }
  function startOnline() {
    closeMp(false);
    doStart();
  }
  function showHosted(code) {
    if (!mp.open || !code) return;
    setBusy(false);
    mp.mode = 'host';
    text(el.mpCodeBig, code);
    setMpErr('');
    setMpStat('ok', '房間已建立，把房號傳給朋友吧！');
    setMpView('host');
    mp.key = '';
    mpSync();
  }
  function resetConnection(error) {
    setBusy(false);
    mp.mode = '';
    setMpStat('', '');
    setMpErr(error);
  }
  function failMp(e, tk) {
    if (tk !== mp.token) return;
    resetConnection(netErrText(e));
    if (netState()?.status === 'connecting') netLeave();
  }
  const mpHostRoom = () => connectRoom('host');
  const mpJoinRoom = () => connectRoom('join');
  const mpConnect = () => connectRoom('server');
  const connections = {
    host: ['hostRoom', '這個版本無法建立房間', '正在建立房間…'],
    join: ['joinRoom', '這個版本無法加入房間', '正在加入房間…'],
    server: ['connect', '多人連線功能無法使用', '連線中…']
  };
  function connectRoom(mode) {
    if (!mp.open || started || mp.busy) return;
    const server = mode === 'server', join = mode === 'join';
    if (server && ['connecting', 'online'].includes(netState()?.status)) return;
    const [method, unavailable, message] = connections[mode], name = mpNameVal();
    let value;
    if (join) {
      value = el.mpCodeIn.value = cleanCode(el.mpCodeIn.value);
      if (value.length !== 5) return setMpErr('房號格式不正確（請輸入 5 碼英數字）');
    } else if (server) {
      value = el.mpSrv.value = el.mpSrv.value.trim() || defaultServer();
      lsSet('gtaswarm.server', value);
    }
    if (typeof G.net?.[method] !== 'function') return setMpErr(unavailable);
    const token = ++mp.token;
    mp.mode = mode;
    setMpErr('');
    setBusy(true);
    setMpStat('wait', join ? '正在加入房間 ' + value + '…' : message);
    let result;
    try {
      if (server) return G.net.connect(value, name);
      result = join ? G.net.joinRoom(value, name) : G.net.hostRoom(name);
    } catch (err) {
      if (server) return resetConnection('連線失敗：' + netErrText(err));
      result = Promise.reject(err);
    }
    Promise.resolve(result).then(room => {
      if (token !== mp.token) return;
      if (join) {
        setBusy(false);
        setMpStat('ok', '已加入房間！');
        return startOnline();
      }
      const code = room?.code || roomCode();
      if (code) showHosted(String(code));
      else failMp('建立房間失敗', token);
    }, err => failMp(err, token));
  }
  function mpSync() {
    if (!mp.open) return;
    var n = netState() || { status: 'offline' };
    var key = n.status + '|' + (n.error || '') + '|' + (n.room ? n.room.code + ':' + n.room.count : '') + '|' + (n.count || 0) + '|' + mp.view + '|' + mp.mode;
    if (key === mp.key) return;
    mp.key = key;
    if (n.status === 'online' && !started) {
      if (mp.mode === 'host' || (n.room && n.room.role === 'host' && mp.mode !== 'join')) {
        var code = roomCode();
        if (mp.view !== 'host') return code && showHosted(code);
        if (code) text(el.mpCodeBig, code);
        text(el.mpCount, '目前房間人數：' + (n.room?.count || n.count || 1) + ' 人');
      } else if (mp.mode) startOnline();
      return;
    }
    if (n.status === 'connecting' && mp.mode) setMpStat('wait', connections[mp.mode][2]);
    else if (n.status === 'error' && mp.mode) {
      if (mp.view === 'host') setMpView('main');
      resetConnection(n.error || '連線失敗');
    }
    else if (n.status === 'offline' && mp.view === 'host' && mp.mode === 'host' && !mp.busy) {
      mp.mode = '';
      setMpView('main');
      setMpStat('', '');
    }
  }
  // in-game online HUD: chat, scoreboard, nametags, badge
  function addChatLine(name, message, color, sys) {
    if (!el.chatLog) return;
    const line = append(el.chatLog, sys ? 'ln sys' : 'ln');
    if (sys) line.textContent = message ?? '';
    else {
      const sender = append(line, 'n', null, 'span');
      sender.textContent = (name ?? '?') + ': ';
      if (color) sender.style.color = color;
      append(line, 't', null, 'span').textContent = message ?? '';
    }
    line._t = nowMs();
    while (el.chatLog.childNodes.length > 8) el.chatLog.firstChild.remove();
  }
  function openChat() {
    S().chatOpen = true;
    if (G.input) Object.assign(G.input, { keys: {}, mouseDown: false, rightDown: false });
    tryOr(() => document.exitPointerLock?.());
    el.chat.classList.add('open');
    el.chatIn.value = '';
    try { el.chatIn.focus(); } catch {}
  }
  function closeChat(send) {
    const s = S();
    if (!s.chatOpen) return;
    const txt = (el.chatIn.value || '').trim().slice(0, 120);
    s.chatOpen = false;
    el.chatIn.value = '';
    try { el.chatIn.blur(); } catch {}
    el.chat.classList.remove('open');
    if (G.input) Object.assign(G.input, { keys: {}, mouseDown: false });
    if (send && txt && netOnline()) tryOr(() => G.net?.sendChat?.(txt));
    if (!s.paused && s.running) lockPointer();
  }
  function showScore(on) {
    on = !!on && netOnline() && !S().paused && !S().chatOpen;
    if (on === NT.scoreOn) return;
    NT.scoreOn = on;
    if (el.score) el.score.classList.toggle('on', on);
    if (on) {
      NT.scoreT = 0;
      renderScore();
    }
  }
  function scoreRows() {
    const scores = tryOr(() => G.net?.getScores?.());
    if (scores?.length) return scores;
    if (NT.scoreList?.length) return NT.scoreList;
    const rows = [], players = netPlayers(), n = netState();
    if (n?.id != null) rows.push({ ...n, name: n.name || '我', k: 0, d: 0 });
    for (const id in players) {
      const q = players[id];
      if (q) rows.push({ id: q.id ?? id, name: q.name, k: q.k, d: q.d, ping: q.ping });
    }
    return rows;
  }
  function renderScore() {
    const me = myId(), n = netState() || {}, hostRows = !!(n.room || roomCode());
    let rows = '<div class="r hd"><span>玩家</span><span>擊殺</span><span>死亡</span><span>延遲</span></div>';
    for (const r of scoreRows().slice(0, 12)) {
      if (!r) continue;
      const mine = me != null && r.id === me, ping = r.ping ?? (mine ? n.ping : null);
      const host = hostRows && (r.id === 1 || (mine && isHostNow())) ? '<em class="hosttag">房主</em>' : '';
      rows += `<div class="r${mine ? ' me' : ''}"><span class="nm"><i style="background:${playerColor(r.id)}"></i>` +
        `<span>${esc(r.name ?? '?')}</span>${host}</span><span>${r.k | 0}</span><span>${r.d | 0}</span>` +
        `<span>${ping == null ? '-' : Math.round(ping) + ' ms'}</span></div>`;
    }
    html(el.scoreBody, rows);
  }
  function killName(id, name) { return name != null && name !== '' ? String(name) : ('#' + id); }
  function addNetFeed(parts, border) {
    if (!el.feed) return;
    const line = feedLine();
    for (const [label, color] of parts) {
      if (line.firstChild) line.append(' ');
      const span = line.appendChild(document.createElement('span'));
      span.textContent = label;
      if (color) span.style.color = color;
    }
    if (border) line.style.borderRightColor = border;
  }
  function netDisconnect() {
    netLeave();
    NT.ever = false;
    closeChat(false);
    showScore(false);
    el.chatLog?.replaceChildren();
    hideTags(0);
  }
  function syncNetPause() {
    const on = netOnline(), code = on && roomCode();
    display(el.pnote, on);
    display(el.discBtn, on || (NT.ever && netState()?.status === 'error'));
    text(el.discBtn, code ? '離開房間' : '中斷連線');
    display(el.pRoom, !!code);
    text(el.pRoomCode, code || '');
    text(el.pRoomNote, isHostNow() ? '你是房主：離開房間會關閉整個房間' : '');
  }
  function netInit() {
    if (!G.on) return;
    G.on('netStatus', d => {
      var st = (d?.status) || (netState() || {}).status;
      if (st === 'online') {
        NT.ever = true;
        if (started || S().running) addChatLine('', roomCode() ? '已連線，房號 ' + roomCode() : '已連線', null, true);
      }
      else if (st === 'offline') NT.ever = false;
      else if (st === 'error' && NT.ever && d?.error) addFeed(d.error);
      mpSync();
      syncNetPause();
    });
    G.on('netRoom', () => {
      mpSync();
      syncNetPause();
      NT.badgeKey = '';
    });
    G.on('netChat', d => {
      if (!d) return;
      addChatLine(d.name, d.text, d.id && playerColor(d.id), !d.id);
    });
    function memberNotice(player, joining) {
      if (!player || (joining && myId() != null && player.id === myId())) return;
      const name = [killName(player.id, player.name), playerColor(player.id)];
      const action = joining ? ['加入了遊戲', '#9be8a6'] : ['離開了遊戲', '#bbb'];
      addNetFeed([name, action], joining ? '#4be3a0' : '#888');
    }
    G.on('netJoin', d => memberNotice(d?.player, true));
    G.on('netLeave', d => memberNotice(d?.player, false));
    G.on('netKill', d => {
      if (!d) return;
      var me = myId(), vn = killName(d.victim, d.vn), w = WPN_ZH[String(d.wp || '').toLowerCase()] || (d.wp ? String(d.wp) : '');
      const border = d.victim !== me && d.killer === me ? '#ffd23c' : '#ff5252';
      if (!d.killer || d.killer === d.victim) addNetFeed([[vn, playerColor(d.victim)], ['陣亡了', '#ddd']], border);
      else addNetFeed([[killName(d.killer, d.kn), playerColor(d.killer)], ['[' + w + ']', '#ffd23c'], [vn, playerColor(d.victim)]], border);
    });
    G.on('netScore', d => {
      if (!d?.list) return;
      NT.scoreList = d.list;
      if (NT.scoreOn) NT.scoreT = 0;
    });
  }

  // nametags
  function mkTag() {
    const node = append(el.tags, 'ui-tag', '<span class="nm"></span><div class="hp"><i></i></div>');
    return { node, name: node.firstChild, fill: node.querySelector('i') };
  }
  function showTag(tag, visible) {
    display(tag.node, visible);
    toggle(tag.node, 'is-visible', visible);
  }
  function hideTags(from) {
    for (let i = from; i < NT.tagN; i++) showTag(NT.pool[i], false);
    NT.tagN = from;
  }
  function eachRemote(visit) {
    const players = netPlayers(), me = myId();
    for (const id in players) {
      const q = players[id];
      if (!q?.pos || (me != null && q.id === me)) continue;
      visit(q, q.id ?? id, q.an === 5 || (q.hp != null && q.hp <= 0));
    }
  }
  function updateTags() {
    const players = netPlayers(), camera = G.camera, p = P();
    if (!players || !camera || !p?.pos || mapHeld || PH.open || S().paused || !window.THREE) return hideTags(0);
    if (!NT.tv) NT.tv = new THREE.Vector3();
    const v = NT.tv;
    let i = 0;
    camera.updateMatrixWorld?.();
    eachRemote((q, id, dead) => {
      const tag = NT.pool[i] || (NT.pool[i] = mkTag());
      i++;
      const d = Math.sqrt(distanceSq(q.pos, p.pos) + (q.pos.y - (p.pos.y || 0)) ** 2);
      let visible = d <= 120 && !dead;
      if (visible) {
        v.set(q.pos.x, q.pos.y + (q.veh ? 2.7 : 2.15), q.pos.z).project(camera);
        visible = Math.abs(v.z) < 1 && Math.abs(v.x) < 1.15 && Math.abs(v.y) < 1.15;
      }
      showTag(tag, visible);
      if (!visible) return;
      const hp = clamp(q.hp ?? 100, 0, 100) | 0;
      const x = Math.round((v.x * 0.5 + 0.5) * NT.w * 2) / 2, y = Math.round((-v.y * 0.5 + 0.5) * NT.h * 2) / 2;
      text(tag.name, String(q.name ?? '?'));
      style(tag.name, 'color', playerColor(id));
      style(tag.fill, 'width', hp + '%');
      style(tag.fill, 'background', hp < 30 ? '#ff4040' : hp < 60 ? '#ffb53c' : '#4dff6a');
      style(tag.node, 'transform', `translate3d(${x}px,${y}px,0) translate(-50%,-100%)`);
      style(tag.node, 'opacity', Math.round(clamp(1 - (d - 45) / 90, 0.3, 1) * 20) / 20);
    });
    hideTags(i);
  }
  // minimap / Tab map dots
  const shortName = (n, m) => String(n ?? '?').slice(0, m);
  function drawPlayers(c, full, ext, k, px, pz, cs, sn) {
    if (!netOnline() || !netPlayers()) return;
    const limit = MAP_R - 7;
    c.save();
    if (full) c.lineJoin = 'round';
    else clipRadar(c);
    c.font = (full ? '900 13px Arial' : '700 9px Arial') + FF;
    c.textAlign = 'center';
    c.textBaseline = full ? 'bottom' : 'top';
    eachRemote((q, id, dead) => {
      const color = playerColor(id);
      let x = (q.pos.x + ext) * k, y = (q.pos.z + ext) * k, edge = false;
      if (!full) {
        const dx = q.pos.x - px, dz = q.pos.z - pz;
        const sx = (dx * cs - dz * sn) * k, sy = (dx * sn + dz * cs) * k, d = Math.sqrt(sx * sx + sy * sy);
        edge = d > limit;
        x = MAP_R + (edge ? sx / d * limit : sx);
        y = MAP_R + (edge ? sy / d * limit : sy);
        c.globalAlpha = dead ? 0.45 : 1;
      }
      circle(c, x, y, full ? 6 : edge ? 3 : 4.2, color, '#000', full ? 2 : 1.5);
      if (edge) return;
      c.lineWidth = full ? 4 : 2.5;
      c.strokeStyle = full ? 'rgba(0,0,0,.8)' : 'rgba(0,0,0,.85)';
      const label = shortName(q.name, full ? 12 : 6);
      y += full ? -8 : 6;
      c.strokeText(label, x, y);
      c.fillText(label, x, y);
    });
    c.restore();
  }

  function updateNet(dt) {
    const n = netState(), on = netOnline();
    if (changed(el.hint, 'net', on)) {
      style(el.hintT, 'display', on ? 'none' : '');
      toggle(el.hint, 'online', on);
      active(el.chat, on);
      if (!on) {
        closeChat(false);
        showScore(false);
      }
    }
    if ((NT.badgeT -= dt) <= 0) {
      NT.badgeT = 0.5;
      const show = on || (NT.ever && n && n.status !== 'offline');
      if (show) {
        const code = on && roomCode(), ping = n.ping == null ? '--' : Math.round(n.ping);
        const count = n.count || n.room?.count || 1;
        const label = on ? (code ? '房號 ' + code : '伺服器') + ' · ' + count + ' 人 · ' + ping + 'ms' :
          '連線中斷' + (n.error ? '：' + n.error : '');
        if (label !== NT.badgeKey) {
          NT.badgeKey = label;
          text(el.badgeTxt, label);
          toggle(el.badge, 'bad', !on);
          toggle(el.badge, 'room', !!code);
          if (changed(el.badge, 'title', !!code)) el.badge.title = code ? '點擊複製房號' : '';
        }
      } else NT.badgeKey = '';
      active(el.badge, show);
    }
    if (!on) return hideTags(0);
    // chat fade (throttled)
    NT.fadeT -= dt;
    if (NT.fadeT <= 0) {
      NT.fadeT = 0.3;
      const cutoff = nowMs() - 8000;
      for (const line of el.chatLog.children) toggle(line, 'old', line._t < cutoff);
    }
    if (NT.scoreOn && (NT.scoreT -= dt) <= 0) {
      NT.scoreT = 0.5;
      renderScore();
    }
    updateTags();
  }

  // module
  function buildV7Hud(hud) {
    el.v7arm = $('div', 'v7-armor', '', hud, '防彈衣<div class="bar"><i></i></div>');
    el.v7armFill = el.v7arm.querySelector('i');
    el.v7regen = $('div', 'v7-regen', '', hud, '回復中 +3/秒');
    el.v7pops = $('div', 'v7-pops', '', hud);
  }
  function v7Place() {
    // sit directly above the health ring wherever style.css puts it
    var r = el.ring, hud = el.hud; if (!r || !hud) return;
    var key = r.offsetLeft + '/' + r.offsetTop + '/' + r.offsetWidth + '/' + hud.clientHeight;
    if (key === v7Place.k) return; v7Place.k = key;
    var b = (hud.clientHeight - r.offsetTop + 4) + 'px';
    el.v7arm.style.left = r.offsetLeft + 'px'; el.v7arm.style.bottom = b; el.v7arm.style.width = Math.max(78, r.offsetWidth) + 'px';
    el.v7regen.style.left = r.offsetLeft + 'px'; el.v7regen.style.bottom = (hud.clientHeight - r.offsetTop + 28) + 'px';
  }
  function v7Hud(p) {
    v7Place();
    var a = p.armor || 0, on = a > 0.5;
    if (el.v7arm.classList.contains('on') !== on) el.v7arm.classList.toggle('on', on);
    if (on) { var w = Math.max(0, Math.min(100, a / (p.maxArmor || 100) * 100)).toFixed(0) + '%'; if (el.v7armFill.style.width !== w) el.v7armFill.style.width = w; }
    var rg = !!(p.regen && p.alive !== false && p.hp < (p.maxHp || 100));
    if (el.v7regen.classList.contains('on') !== rg) el.v7regen.classList.toggle('on', rg);
  }
  function v7Pop(d) {
    if (!d || !el.v7pops) return;
    var e = $('div', null, 'v7-pop' + (d.final ? ' fin' : ''), el.v7pops);
    e.textContent = (d.text || '') + (d.amount ? '  +$' + fmt(d.amount) : '') + (!d.final && d.combo > 1 ? '  x' + d.combo : '');
    while (el.v7pops.childNodes.length > 5) el.v7pops.removeChild(el.v7pops.firstChild);
    setTimeout(function () { if (e.parentNode) e.parentNode.removeChild(e); }, 1950);
  }

  /* ================================================================== v8 (Systems): modals, shops, try-on, inventory, casino, interaction, weapons UI, phone apps */
  var V8U = { shots: null, repT: 0, lastRep: null, ni: null, niT: 0, prop: null, props: null, propsT: 0, bubbleT: 0, wheel: { on: false, cx: 0, cy: 0, hov: -1, items: [], cells: [], key: '' }, scope: null };
  const FFX = 'var(--f-sans)';
  function addMoneyU(n) { if (G.addMoney) G.addMoney(n); else { var p = P(); p.money = Math.max(0, (p.money || 0) + n); } }
  function v8s() { return (G.story && G.story.v8) || null; }
  function moneyNow() { var p = P(); return p ? (p.money || 0) : 0; }
  function adjU(n) { var v = v8s(); return v ? v.adj(n) : n; }
  function lsJ(k, d) { try { var r = localStorage.getItem(k); return r ? JSON.parse(r) : d; } catch (e) { return d; } }
  function lsS(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } }

  /* ---------------- generic modal (freezes game input, restores on close) ---------------- */
  var MD = { name: null, wrap: null, onKey: null, onClose: null, tick: null };
  function clearModalInput() {
    const input = G.input;
    if (!input) return;
    for (const key in input.keys) input.keys[key] = false;
    input.mouseDown = input.rightDown = false;
    input.mouseDX = input.mouseDY = 0;
  }
  function mdOpen(name, build, onKey, onClose, tick) {
    if (MD.name) mdClose();
    var s = S(); if (!s.running || s.paused || s.cutscene || s.chatOpen || (P() && P().alive === false)) return false;
    if (PH.open) closePhone(true);
    MD.name = name; MD.onKey = onKey || null; MD.onClose = onClose || null; MD.tick = tick || null;
    MD.wrap = $('div', null, 'v8-modal', root);
    try { build(MD.wrap); }
    catch (error) { mdClose(); throw error; }
    s.uiModal = name;
    clearModalInput();
    if (document.exitPointerLock) { try { document.exitPointerLock(); } catch (e) { } }
    return true;
  }
  function mdClose() {
    if (!MD.name) return;
    var cb = MD.onClose, wrap = MD.wrap; MD.name = null; MD.onKey = null; MD.onClose = null; MD.tick = null; MD.wrap = null;
    S().uiModal = null;
    if (cb) { try { cb(); } catch (e) { } }
    if (wrap && wrap.parentNode) wrap.parentNode.removeChild(wrap);
    clearModalInput();
    if (!S().paused && !S().cutscene && P()?.alive !== false) lockPointer();
  }
  function mdKey(e) {
    if (!MD.name) return false;
    if (e.code === 'F3' || e.code === 'F4') return false;
    var t = e.target;
    if (isTextTarget(t) && e.code !== 'Escape') { e.stopPropagation(); return true; }
    e.stopImmediatePropagation(); e.preventDefault();
    if (e.type === 'keydown') {
      if (e.code === 'Escape') { mdClose(); return true; }
      if (MD.onKey) { try { MD.onKey(e.code, e); } catch (er) { if (window.console) console.error('[ui v8]', er); } }
    }
    return true;
  }
  function mkBtn(parent, txt, cls, fn) { var b = $('div', null, 'v8-btn ' + (cls || ''), parent, txt); b.addEventListener('click', function (e) { e.stopPropagation(); fn(); }); return b; }
  function scrollSel(list, idx) { var r = list.children[idx]; if (r && r.scrollIntoView) { try { r.scrollIntoView({ block: 'nearest' }); } catch (e) { } } }

  /* ---------------- 試衣間 ---------------- */
  var STUB_OUT = [['街頭連帽外套', 120, '#7a2bff'], ['白色運動套裝', 150, '#f2f2f2'], ['皮夾克', 260, '#2a2a2a'], ['夏威夷襯衫', 90, '#ff7a45'], ['西裝筆挺', 380, '#1c2a44'],
    ['霓虹風潮服', 200, '#35f4ff'], ['工裝背心', 110, '#6b7a3a'], ['復古牛仔', 140, '#3d6db3'], ['粉紅洋裝', 170, '#ff9ac4'], ['黑色風衣', 300, '#111111'], ['海灘度假裝', 80, '#ffd23c'], ['軍綠夾克', 160, '#4a5a32']];
  function catalogFor(ch) {
    var pl = G.player, list = null;
    if (pl && typeof pl.outfitCatalog === 'function') { try { list = pl.outfitCatalog(ch); } catch (e) { list = null; } }
    if (list && list.length) return { list: list, stub: false };
    return { list: STUB_OUT.map(function (o, i) { return { id: 'stub' + i, name: o[0], price: o[1], tags: [], col: o[2] }; }), stub: true };
  }
  function outfitCol(o, i) {
    const color = o.col || o.color;
    return color && window.CSS?.supports('color', color) ? esc(color) : 'hsl(' + ((i * 47) % 360) + ',60%,55%)';
  }
  function openTryOn(shop, opts) {
    opts = opts || {};
    var sv = v8s(), pl = G.player, ch = (pl && pl.current) || 'lucia', cat = catalogFor(ch), list = cat.list, idx = 0, rowsEl, listEl, priceEl, msgEl, buyBtn, moneyEl;
    var yaw0 = pl ? pl.camYaw : 0, pitch0 = pl ? pl.pitch : 0, rot = 0;
    var cur = null; try { cur = pl?.currentOutfit?.(ch) ?? pl?.getOutfits?.()[ch]; } catch (e) { }
    function owned(o) { return sv ? sv.outfitOwned(ch, o.id) : false; }
    if (opts.ownedOnly) {
      list = list.filter(function (o) { return owned(o) || o.id === cur; });
      if (!list.length) { addFeed('衣櫃是空的，先去服飾店買衣服'); return false; }
    }
    for (var q = 0; q < list.length; q++) if (list[q].id === cur) idx = q;
    function preview(i) {
      var o = list[i]; if (!o) return;
      if (pl && typeof pl.previewOutfit === 'function') { try { pl.previewOutfit(ch, o.id); } catch (e) { } }
    }
    function render() {
      for (var i = 0; i < rowsEl.length; i++) rowsEl[i].classList.toggle('sel', i === idx);
      var o = list[idx], own = owned(o), price = sv ? sv.adj(o.price) : o.price;
      priceEl.innerHTML = own ? '<span class="v8-badge">已擁有</span> 可免費換上' : '價格 <b style="color:#ffd23c;font-size:20px">$' + fmt(price) + '</b>' + (sv && sv.priceMul() !== 1 ? ' <small style="opacity:.6">（聲望' + (sv.priceMul() < 1 ? '折扣' : '加價') + '）</small>' : '');
      buyBtn.textContent = own ? '穿上' : '購買並穿上';
      text(moneyEl, '$' + fmt(moneyNow()));
      scrollSel(listEl, idx);
    }
    function select(i) { idx = (i + list.length) % list.length; msgEl.textContent = ''; msgEl.className = 'v8-msg'; preview(idx); render(); }
    function buy() {
      var o = list[idx]; if (!o) return;
      if (!owned(o) && moneyNow() < (sv ? sv.adj(o.price) : o.price)) { msgEl.textContent = '金額不足'; msgEl.className = 'v8-msg bad'; return; }
      if (!sv) { msgEl.textContent = '系統忙碌中'; msgEl.className = 'v8-msg bad'; return; }
      var r = sv.buyOutfit(ch, o.id, o.price);
      if (r && r.ok) { msgEl.textContent = r.free ? '已換上' : r.msg; msgEl.className = 'v8-msg ok'; if (pl && pl.previewOutfit) { try { pl.previewOutfit(ch, o.id); } catch (e) { } } for (var i = 0; i < rowsEl.length; i++) refreshRow(i); }
      else { msgEl.textContent = (r && r.msg) || '金額不足'; msgEl.className = 'v8-msg bad'; }
      render();
    }
    function refreshRow(i) { var o = list[i], b = rowsEl[i].querySelector('.pr'); b.innerHTML = owned(o) ? '<span class="v8-badge">已擁有</span>' : '$' + fmt(sv ? sv.adj(o.price) : o.price); }
    function rotate(d) { rot += d; }
    var ok = mdOpen('tryon', function (wrap) {
      var pn = $('div', null, 'v8-panel', wrap); pn.style.cssText = 'left:22px;top:56%;transform:translateY(-50%);width:340px;max-height:80vh;';
      moneyEl = $('span', null, 'v8-money', pn, ''); $('h2', null, '', pn, opts.wardrobe ? '衣櫃' : '試衣間');
      $('div', null, 'sub', pn, esc((shop && (shop.nameZh || shop.name)) || (opts.wardrobe ? '安全屋' : '服飾店')) + ' · ' + esc(ch === 'jason' ? '傑斯' : '露娜') + (cat.stub ? ' · 預覽載入中' : '') + (opts.wardrobe ? ' · 只列出已購買的衣服' : ' · 試穿免費，只有按「購買」才會扣款'));
      listEl = $('div', null, 'v8-list', pn); rowsEl = [];
      list.forEach(function (o, i) {
        var r = $('div', null, 'v8-row', listEl, '<span class="v8-sw" style="background:' + outfitCol(o, i) + '"></span><span class="nm">' + esc(o.name) + '</span><span class="pr"></span>');
        r.addEventListener('mouseenter', function () { if (idx !== i) select(i); });
        r.addEventListener('click', function () { select(i); });
        rowsEl.push(r); refreshRow(i);
      });
      priceEl = $('div', null, '', pn, ''); priceEl.style.cssText = 'font:700 14px ' + FFX + ';margin-top:6px;';
      msgEl = $('div', null, 'v8-msg', pn, '');
      var rb = $('div', null, 'v8-rot', pn);
      mkBtn(rb, '⟲ 左轉', '', function () { rotate(-0.5); }); mkBtn(rb, '右轉 ⟳', '', function () { rotate(0.5); });
      var bt = $('div', null, 'v8-btns', pn);
      buyBtn = mkBtn(bt, '購買並穿上', 'go', buy);
      mkBtn(bt, '試穿結束', '', function () { mdClose(); });
      $('div', null, 'v8-hint', pn, '↑↓ ←→ 瀏覽 · Q/E 旋轉視角 · Enter 購買 · Esc 結束（不扣款，還原原本的衣服）');
    }, function (code) {
      if (code === 'ArrowUp' || code === 'ArrowLeft') select(idx - 1);
      else if (code === 'ArrowDown' || code === 'ArrowRight') select(idx + 1);
      else if (code === 'KeyQ') rotate(-0.35); else if (code === 'KeyE') rotate(0.35);
      else if (code === 'Enter' || code === 'NumpadEnter') buy();
    }, function () {
      // close: revert preview (no charge) and restore camera
      if (pl && typeof pl.previewOutfit === 'function') { try { pl.previewOutfit(ch, null); } catch (e) { } }
      if (pl) { pl.camYaw = yaw0; pl.pitch = pitch0; }
    }, function () {
      var st = P();
      if (pl && st) { var target = (st.yaw || 0) + Math.PI + rot; var d = target - pl.camYaw; while (d > Math.PI) d -= 6.2832; while (d < -Math.PI) d += 6.2832; pl.camYaw += d * 0.12; pl.pitch = -0.05; }
      if (moneyEl) text(moneyEl, '$' + fmt(moneyNow()));
    });
    if (ok) { select(idx); return true; }
    return false;
  }

  /* ---------------- 商店（零食/裝備） ---------------- */
  function openStore(shop) {
    var sv = v8s(); if (!sv) return false;
    var type = (shop && shop.type) || 'convenience', ids = sv.storeStock[type] || sv.storeStock.convenience, idx = 0, rows = [], listEl, msgEl, moneyEl;
    function render() {
      for (var i = 0; i < rows.length; i++) { rows[i].classList.toggle('sel', i === idx); var it = sv.items[ids[i]]; rows[i].querySelector('.pr').textContent = '$' + fmt(sv.adj(it.price)); rows[i].querySelector('small').textContent = it.desc + ' · 持有 ' + sv.invCount(ids[i]); }
      text(moneyEl, '$' + fmt(moneyNow())); scrollSel(listEl, idx);
    }
    function buy(use) {
      var r = sv.buyItem(ids[idx], 1, use); msgEl.textContent = r.msg; msgEl.className = 'v8-msg ' + (r.ok ? 'ok' : 'bad'); render();
    }
    return mdOpen('store', function (wrap) {
      var pn = $('div', null, 'v8-panel', wrap); pn.style.cssText = 'left:50%;top:50%;transform:translate(-50%,-50%);width:min(430px,94vw);';
      moneyEl = $('span', null, 'v8-money', pn, ''); $('h2', null, '', pn, esc((shop && (shop.nameZh || shop.name)) || '商店'));
      var pm = sv.priceMul();
      $('div', null, 'sub', pn, '聲望：' + sv.repTitle() + '（' + sv.rep() + '）' + (pm < 1 ? ' · 享折扣' : pm > 1 ? ' · 店家加價' : ''));
      listEl = $('div', null, 'v8-list', pn);
      ids.forEach(function (id, i) {
        var it = sv.items[id], r = $('div', null, 'v8-row', listEl, '<span style="font-size:22px">' + it.ic + '</span><span class="nm">' + esc(it.name) + '<small></small></span><span class="pr"></span>');
        r.addEventListener('mouseenter', function () { idx = i; render(); }); r.addEventListener('click', function () { idx = i; render(); buy(false); }); rows.push(r);
      });
      msgEl = $('div', null, 'v8-msg', pn, '');
      var bt = $('div', null, 'v8-btns', pn); mkBtn(bt, '購買', 'go', function () { buy(false); }); mkBtn(bt, '買了就用', '', function () { buy(true); }); mkBtn(bt, '離開', '', mdClose);
      $('div', null, 'v8-hint', pn, '↑↓ 選擇 · Enter 購買 · U 買了就用 · Esc 離開');
    }, function (code) {
      if (code === 'ArrowUp') { idx = (idx + ids.length - 1) % ids.length; render(); } else if (code === 'ArrowDown') { idx = (idx + 1) % ids.length; render(); }
      else if (code === 'Enter' || code === 'NumpadEnter') buy(false); else if (code === 'KeyU') buy(true);
    }, null, function () { text(moneyEl, '$' + fmt(moneyNow())); }) && (render(), true);
  }

  /* ---------------- 槍械商店 ---------------- */
  var SLOT_ZH = ['近戰', '手槍', '衝鋒槍', '步槍', '重武器', '投擲物'], SLOT_KEYS = ['melee', 'pistol', 'smg', 'rifle', 'heavy', 'throw'];
  function slotOf(w, zeroBased) {
    var s = w.slot;
    if (typeof s === 'number') { var i = zeroBased ? s : s - 1; return SLOT_KEYS[Math.max(0, Math.min(5, i))]; }
    s = String(s || w.type || '').toLowerCase();
    var id = String(w.id || '').toLowerCase(), all = s + ' ' + id;
    if (/throw|grenade$|molotov|smoke|flash|gadget|syringe|medic/.test(all) && !/launcher/.test(all)) return 'throw';
    if (/heavy|launcher|rocket|rpg|flame/.test(all)) return 'heavy';
    if (/melee|fist|knife|bat|machete|crowbar|blade/.test(all)) return 'melee';
    if (/smg|submachine|uzi/.test(all)) return 'smg';
    if (/pistol|handgun|sidearm|revolver/.test(all)) return 'pistol';
    if (/rifle|assault|sniper|shotgun|carbine|long/.test(all)) return 'rifle';
    return SLOT_KEYS.indexOf(s) >= 0 ? s : 'rifle';
  }
  var WL_STUB = [{ id: 'fists', name: '拳頭', slot: 'melee', price: 0, owned: true }, { id: 'pistol', name: '手槍', slot: 'pistol', price: 250 }, { id: 'smg', name: '衝鋒槍', slot: 'smg', price: 900 }, { id: 'shotgun', name: '霰彈槍', slot: 'rifle', price: 1100 }];
  function weaponList() {
    var pl = G.player, l = null;
    if (pl && typeof pl.weaponList === 'function') { try { l = pl.weaponList(); } catch (e) { l = null; } }
    if (l && l.length) { var zb = false; for (var i = 0; i < l.length; i++) if (l[i].slot === 0) zb = true; return l.map(function (w) { var c = {}; for (var k in w) c[k] = w[k]; c._slot = slotOf(w, zb); return c; }); }
    var ws = pl && pl.weapons || DEF_WEAPONS;
    return ws.map(function (w) { var st = WL_STUB.filter(function (x) { return x.id === w.id || (/^fist/.test(w.id) && x.id === 'fists'); })[0] || { slot: 'rifle', price: 500 };
      return { id: w.id, name: w.name, slot: st.slot, _slot: slotOf(st), price: st.price || 0, owned: true, ammo: w.clip, mag: w.max, melee: !!w.melee }; });
  }
  function ammoOf(w) { if (w._slot === 'melee' || w.type === 'melee') return '∞'; var a = w.ammo; return a == null ? '' : String(a); }
  function openGunShop(shop) {
    var sv = v8s(), pl = G.player; if (!sv) return false;
    var rows = [], listEl, msgEl, moneyEl, idx = 0, items = [], confirm = null;
    function build() {
      items = [];
      var wl = weaponList(), g;
      SLOT_KEYS.forEach(function (sk, si) {
        var grp = wl.filter(function (w) { return w._slot === sk && (w.price > 0 || !w.owned); });
        if (!grp.length) return;
        items.push({ sec: SLOT_ZH[si] });
        grp.forEach(function (w) { items.push({ w: w }); });
      });
      var attSec = false;
      wl.forEach(function (w) {
        if (!w.owned || !w.canAttach || !pl || typeof pl.attachmentList !== 'function') return;
        if (!attSec) { items.push({ sec: '武器附件（買了永久裝上）' }); attSec = true; }
        pl.attachmentList(w.id).forEach(function (a) { items.push({ att: { wid: w.id, wname: w.name, type: a.type, name: a.name, desc: a.desc, price: a.price, owned: a.owned } }); });
      });
      items.push({ sec: '彈藥與裝備' });
      items.push({ ammoAll: true });
      ['armor', 'lockpick'].forEach(function (id) { items.push({ item: id }); });
    }
    function rowHtml(it) {
      if (it.sec) return '<span class="v8-sec" style="margin:0">' + it.sec + '</span>';
      if (it.att) { var at = it.att; return '<span class="nm">' + esc(at.wname) + '　' + esc(at.name) + '<small>' + esc(at.desc) + (at.owned ? ' · 已裝上' : '') + '</small></span><span class="pr">' + (at.owned ? '已擁有' : '$' + fmt(sv.adj(at.price))) + '</span>'; }
      if (it.ammoAll) return '<span class="nm">補滿全部彈藥<small>所有持有的武器</small></span><span class="pr">$' + fmt(sv.adj(200)) + '</span>';
      if (it.item) { var m = sv.items[it.item]; return '<span style="font-size:20px">' + m.ic + '</span><span class="nm">' + esc(m.name) + '<small>' + esc(m.desc) + ' · 持有 ' + sv.invCount(it.item) + '</small></span><span class="pr">$' + fmt(sv.adj(m.price)) + '</span>'; }
      var w = it.w, own = !!w.owned, price = own ? Math.max(20, Math.round((w.price || 100) * 0.15)) : (w.price || 0);
      return '<span class="nm">' + esc(w.name) + '<small>' + (own ? '已擁有 · 彈藥 ' + esc(ammoOf(w)) + ' · 點此補彈' : '未擁有') + '</small></span><span class="pr">' + (own ? '補彈 ' : '') + '$' + fmt(sv.adj(price)) + '</span>';
    }
    function render(keep) {
      if (!keep) build();
      listEl.innerHTML = ''; rows = [];
      items.forEach(function (it, i) {
        var r = $('div', null, it.sec ? 'v8-sec' : 'v8-row', listEl, rowHtml(it));
        if (!it.sec) { r.addEventListener('mouseenter', function () { idx = i; mark(); }); r.addEventListener('click', function () { idx = i; mark(); ask(); }); }
        rows.push(r);
      });
      text(moneyEl, '$' + fmt(moneyNow())); mark();
    }
    function mark() { for (var i = 0; i < rows.length; i++) rows[i].classList.toggle('sel', i === idx && !items[i].sec); if (rows[idx]) scrollSel(listEl, idx); }
    function move(d) { var n = items.length, i = idx; for (var k = 0; k < n; k++) { i = (i + d + n) % n; if (!items[i].sec) break; } idx = i; mark(); }
    function priceOf(it) {
      if (it.att) return sv.adj(it.att.price);
      if (it.ammoAll) return sv.adj(200); if (it.item) return sv.adj(sv.items[it.item].price);
      var w = it.w, own = !!w.owned; return sv.adj(own ? Math.max(20, Math.round((w.price || 100) * 0.15)) : (w.price || 0));
    }
    function nameOf(it) { if (it.att) return it.att.wname + ' ' + it.att.name; return it.ammoAll ? '補滿全部彈藥' : it.item ? sv.items[it.item].name : (it.w.owned ? it.w.name + ' 彈藥' : it.w.name); }
    function ask() { var it = items[idx]; if (!it || it.sec) return; if (it.att && it.att.owned) { msgEl.textContent = '已經裝上了'; msgEl.className = 'v8-msg bad'; return; } confirm = it; showConfirm(); }
    var cfEl;
    function showConfirm() {
      if (!cfEl) return;
      if (!confirm) { cfEl.style.display = 'none'; return; }
      cfEl.style.display = 'block';
      cfEl.querySelector('.q').textContent = '確定購買「' + nameOf(confirm) + '」？ $' + fmt(priceOf(confirm));
    }
    function doBuy() {
      var it = confirm; confirm = null; showConfirm(); if (!it) return;
      var cost = priceOf(it);
      if (it.att && pl && pl.hasAttachment && pl.hasAttachment(it.att.wid, it.att.type)) { msgEl.textContent = '已經裝上了'; msgEl.className = 'v8-msg bad'; render(false); return; }
      if (moneyNow() < cost) { msgEl.textContent = '金額不足'; msgEl.className = 'v8-msg bad'; return; }
      var ok = false, msg = '';
      if (it.att) {
        if (pl && typeof pl.giveAttachment === 'function') {
          ok = sv.spend(cost, 'weapon', () => pl.giveAttachment(it.att.wid, it.att.type));
          msg = ok ? '已裝上：' + it.att.wname + ' ' + it.att.name + '  -$' + cost : '無法安裝，未扣款';
        } else msg = '附件系統尚未就緒';
      }
      else if (it.ammoAll) { ok = sv.refillAmmo(200); msg = ok ? '彈藥已補滿' : ''; }
      else if (it.item) { var r = sv.buyItem(it.item, 1, false); ok = r.ok; msg = r.msg; }
      else {
        var w = it.w;
        if (pl && typeof pl.giveWeapon === 'function') {
          ok = sv.spend(cost, 'weapon', () => pl.giveWeapon(w.id, (w.mag || 12) * (w.owned ? 2 : 3)));
          msg = ok ? (w.owned ? '補充彈藥：' : '購買：') + w.name + '  -$' + cost : '購買失敗，未扣款';
        } else { msg = '武器系統尚未就緒'; }
      }
      msgEl.textContent = msg || '金額不足'; msgEl.className = 'v8-msg ' + (ok ? 'ok' : 'bad'); render(false);
    }
    return mdOpen('gunshop', function (wrap) {
      var pn = $('div', null, 'v8-panel', wrap); pn.style.cssText = 'left:50%;top:50%;transform:translate(-50%,-50%);width:min(480px,94vw);';
      moneyEl = $('span', null, 'v8-money', pn, ''); $('h2', null, '', pn, esc((shop && (shop.nameZh || shop.name)) || '槍械行'));
      $('div', null, 'sub', pn, '依類別瀏覽 · 聲望：' + sv.repTitle() + '（' + sv.rep() + '）');
      listEl = $('div', null, 'v8-list', pn);
      msgEl = $('div', null, 'v8-msg', pn, '');
      cfEl = $('div', null, '', pn, '<div class="q" style="font:800 15px ' + FFX + ';color:#ffd23c;margin-bottom:6px"></div>'); cfEl.style.cssText = 'display:none;padding:10px;border-radius:12px;background:rgba(255,210,60,.12);border:1px solid #ffd23c;margin-top:6px;';
      var cb = $('div', null, 'v8-btns', cfEl); mkBtn(cb, '確定購買', 'go', doBuy); mkBtn(cb, '取消', '', function () { confirm = null; showConfirm(); });
      var bt = $('div', null, 'v8-btns', pn); mkBtn(bt, '購買', 'go', ask); mkBtn(bt, '離開', '', mdClose);
      $('div', null, 'v8-hint', pn, '↑↓ 選擇 · Enter 購買（會再確認一次）· Esc 離開');
      render(false);
    }, function (code) {
      if (confirm) { if (code === 'Enter' || code === 'NumpadEnter') doBuy(); else if (code === 'Backspace' || code === 'KeyN') { confirm = null; showConfirm(); } return; }
      if (code === 'ArrowUp') move(-1); else if (code === 'ArrowDown') move(1); else if (code === 'Enter' || code === 'NumpadEnter') ask();
    }, null, function () { text(moneyEl, '$' + fmt(moneyNow())); }) && (idx = 0, move(1), true);
  }

  /* ---------------- 背包 ---------------- */
  function openInventory() {
    var sv = v8s(); if (!sv) return false;
    var idx = 0, listEl, msgEl, list = [];
    function render() {
      list = sv.invList(); listEl.innerHTML = '';
      if (!list.length) $('div', null, 'v8-hint', listEl, '背包是空的。到超商或槍械行購買道具。');
      list.forEach(function (it, i) {
        var r = $('div', null, 'v8-row' + (i === idx ? ' sel' : ''), listEl, '<span style="font-size:22px">' + it.ic + '</span><span class="nm">' + esc(it.name) + '<small>' + esc(it.desc) + '</small></span><span class="pr">×' + it.count + '</span>');
        r.addEventListener('mouseenter', function () { idx = i; render(); }); r.addEventListener('click', function () { idx = i; use(); });
      });
    }
    function use() { var it = list[idx]; if (!it) return; var r = sv.useItem(it.id); msgEl.textContent = r.msg || ''; msgEl.className = 'v8-msg ' + (r.ok ? 'ok' : 'bad'); render(); if (idx >= list.length) idx = Math.max(0, list.length - 1); }
    return mdOpen('inventory', function (wrap) {
      var pn = $('div', null, 'v8-panel', wrap); pn.style.cssText = 'left:50%;top:50%;transform:translate(-50%,-50%);width:min(420px,94vw);';
      $('h2', null, '', pn, '背包'); $('div', null, 'sub', pn, '聲望：' + sv.repTitle() + '（' + sv.rep() + '）');
      listEl = $('div', null, 'v8-list', pn); msgEl = $('div', null, 'v8-msg', pn, '');
      var bt = $('div', null, 'v8-btns', pn); mkBtn(bt, '使用', 'go', use); mkBtn(bt, '關閉', '', mdClose);
      $('div', null, 'v8-hint', pn, '↑↓ 選擇 · Enter 使用 · I / Esc 關閉');
      render();
    }, function (code) {
      if (code === 'KeyI') { mdClose(); return; }
      if (code === 'ArrowUp') { idx = Math.max(0, idx - 1); render(); } else if (code === 'ArrowDown') { idx = Math.min(list.length - 1, idx + 1); render(); } else if (code === 'Enter' || code === 'NumpadEnter') use();
    });
  }

  /* ---------------- 賭場（虛構籌碼：21 點、輪盤） ---------------- */
  var SUITS = ['♠', '♥', '♦', '♣'], RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  function cardV(c) { return c.r === 0 ? 11 : Math.min(10, c.r + 1); }
  function handV(h) { var t = 0, a = 0; h.forEach(function (c) { t += cardV(c); if (c.r === 0) a++; }); while (t > 21 && a > 0) { t -= 10; a--; } return t; }
  function cardHtml(c, hide) { if (hide) return '<span class="v8-card back">?</span>'; return '<span class="v8-card' + (c.s === 1 || c.s === 2 ? ' red' : '') + '">' + SUITS[c.s] + RANKS[c.r] + '</span>'; }
  function openCasino() {
    var sv = v8s(); if (!sv) return false;
    var tab = 'bj', bet = 100, msg = '', bodyEl, chipEl, deck = [], pl = [], dl = [], phase = 'bet', rl = { spinning: false, res: null, pick: 'red', num: 7 };
    function chips() { return sv.chips; }
    function draw() { if (deck.length < 12) { deck = []; for (var s = 0; s < 4; s++) for (var r = 0; r < 13; r++) deck.push({ s: s, r: r }); for (var i = deck.length - 1; i > 0; i--) { var j = (Game.u.rand(0, 1) * (i + 1)) | 0, t = deck[i]; deck[i] = deck[j]; deck[j] = t; } } return deck.pop(); }
    function setMsg(t) { msg = t; }
    function addChips(n) { sv.chips = chips() + n; }
    function render() {
      chipEl.textContent = '籌碼 ' + fmt(chips());
      var h = '<div class="v8-tabs"><div class="v8-tab' + (tab === 'bj' ? ' on' : '') + '" data-t="bj">21 點</div><div class="v8-tab' + (tab === 'rl' ? ' on' : '') + '" data-t="rl">輪盤</div></div>';
      h += '<div style="margin:6px 0">下注：' + [50, 100, 500, 1000].map(function (b) { return '<span class="v8-tab' + (bet === b ? ' on' : '') + '" data-b="' + b + '" style="display:inline-block;margin:0 3px;padding:5px 12px">' + b + '</span>'; }).join('') + '</div>';
      if (tab === 'bj') {
        h += '<div>莊家 ' + (phase === 'play' ? '' : '(' + handV(dl) + ')') + '</div><div>' + dl.map(function (c, i) { return cardHtml(c, phase === 'play' && i === 1); }).join('') + '</div>';
        h += '<div style="margin-top:6px">你 ' + (pl.length ? '(' + handV(pl) + ')' : '') + '</div><div>' + pl.map(function (c) { return cardHtml(c); }).join('') + '</div>';
        h += '<div class="v8-btns">' + (phase === 'play' ? '<div class="v8-btn go" data-a="hit">要牌</div><div class="v8-btn" data-a="stand">停牌</div>' + (pl.length === 2 && chips() >= bet * 2 ? '<div class="v8-btn" data-a="dbl">雙倍</div>' : '') : '<div class="v8-btn go" data-a="deal">發牌</div>') + '</div>';
      } else {
        h += '<div style="margin:6px 0">押注：' + [['red', '紅'], ['black', '黑'], ['odd', '單'], ['even', '雙'], ['low', '1-18'], ['high', '19-36'], ['num', '號碼']].map(function (p) { return '<span class="v8-tab' + (rl.pick === p[0] ? ' on' : '') + '" data-p="' + p[0] + '" style="display:inline-block;margin:2px;padding:5px 10px">' + p[1] + '</span>'; }).join('') + '</div>';
        if (rl.pick === 'num') h += '<div>號碼 <span class="v8-tab" data-n="-1" style="display:inline-block;padding:3px 10px">－</span> <b style="font-size:18px">' + rl.num + '</b> <span class="v8-tab" data-n="1" style="display:inline-block;padding:3px 10px">＋</span>（中獎 35 倍）</div>';
        h += '<div style="font:900 56px ' + FFX + ';text-align:center;margin:8px 0;color:' + (rl.res == null ? '#fff' : (rl.res === 0 ? '#2fbf71' : RED.indexOf(rl.res) >= 0 ? '#ff5a5a' : '#ddd')) + '">' + (rl.res == null ? '—' : rl.res) + '</div>';
        h += '<div class="v8-btns"><div class="v8-btn go' + (rl.spinning ? ' dis' : '') + '" data-a="spin">轉動輪盤</div></div>';
      }
      h += '<div class="v8-msg ' + (/贏|獲勝|二十一點/.test(msg) ? 'ok' : /輸|爆牌|沒中/.test(msg) ? 'bad' : '') + '">' + esc(msg) + '</div>';
      if (chips() < 50) h += '<div class="v8-btns"><div class="v8-btn" data-a="dole">領取救濟籌碼 +500</div></div>';
      bodyEl.innerHTML = h;
    }
    var RED = [1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36];
    function act(a) {
      if (a === 'dole') { if (chips() < 50) { addChips(500); setMsg('收下救濟籌碼 +500'); } }
      else if (tab === 'bj') {
        if (a === 'deal' && phase !== 'play') {
          if (chips() < bet) { setMsg('籌碼不足'); render(); return; }
          addChips(-bet); pl = [draw(), draw()]; dl = [draw(), draw()]; phase = 'play'; setMsg('');
          if (handV(pl) === 21) { finish(true); }
        } else if (phase === 'play') {
          if (a === 'hit') { pl.push(draw()); if (handV(pl) > 21) finish(false); else if (handV(pl) === 21) act('stand'); }
          else if (a === 'dbl' && chips() >= bet) { addChips(-bet); bet *= 2; pl.push(draw()); var bb = bet; if (handV(pl) > 21) finish(false); else finish(); bet = bb / 2; }
          else if (a === 'stand') finish();
        }
      } else if (tab === 'rl' && a === 'spin' && !rl.spinning) {
        if (chips() < bet) { setMsg('籌碼不足'); render(); return; }
        addChips(-bet); rl.spinning = true; setMsg(''); var t0 = 0, iv = setInterval(function () { rl.res = (Game.u.rand(0, 1) * 37) | 0; t0++; if (!MD.name) { clearInterval(iv); return; } if (t0 > 14) { clearInterval(iv); rl.spinning = false; settleRl(); } render(); }, 90);
      }
      render();
    }
    function finish(bjNatural) {
      phase = 'bet';
      var pv = handV(pl);
      if (pv > 21) { setMsg('爆牌，你輸了 ' + bet); return; }
      while (handV(dl) < 17) dl.push(draw());
      var dv = handV(dl);
      if (bjNatural && pv === 21 && pl.length === 2) { var win = Math.round(bet * 2.5); addChips(win); setMsg('二十一點！贏得 ' + (win - bet)); return; }
      if (dv > 21 || pv > dv) { addChips(bet * 2); setMsg('你贏了 ' + bet); } else if (pv === dv) { addChips(bet); setMsg('平手，退還下注'); } else setMsg('莊家獲勝，你輸了 ' + bet);
    }
    function settleRl() {
      var r = rl.res, win = 0, p = rl.pick;
      if (p === 'red') win = RED.indexOf(r) >= 0 ? 2 : 0; else if (p === 'black') win = (r > 0 && RED.indexOf(r) < 0) ? 2 : 0;
      else if (p === 'odd') win = (r > 0 && r % 2 === 1) ? 2 : 0; else if (p === 'even') win = (r > 0 && r % 2 === 0) ? 2 : 0;
      else if (p === 'low') win = (r >= 1 && r <= 18) ? 2 : 0; else if (p === 'high') win = r >= 19 ? 2 : 0; else if (p === 'num') win = r === rl.num ? 36 : 0;
      if (win) { addChips(bet * win); setMsg('開出 ' + r + '，你贏了 ' + (bet * win - bet)); } else setMsg('開出 ' + r + '，沒中，輸了 ' + bet);
    }
    return mdOpen('casino', function (wrap) {
      var pn = $('div', null, 'v8-panel v8-center', wrap);
      chipEl = $('span', null, 'v8-money', pn, ''); $('h2', null, '', pn, '霓虹賭場'); $('div', null, 'sub', pn, '遊戲內虛構籌碼，與現金無關');
      bodyEl = $('div', null, '', pn); $('div', null, 'v8-hint', pn, 'Enter 發牌/轉盤 · Esc 離開');
      bodyEl.addEventListener('click', function (e) {
        var t = e.target; while (t && t !== bodyEl && !(t.dataset && (t.dataset.t || t.dataset.b || t.dataset.a || t.dataset.p || t.dataset.n))) t = t.parentNode;
        if (!t || t === bodyEl) return; var d = t.dataset;
        if (d.t) tab = d.t; else if (d.b) { if (phase !== 'play') bet = +d.b; } else if (d.p) rl.pick = d.p; else if (d.n) rl.num = (rl.num + (+d.n) + 37) % 37; else if (d.a) { act(d.a); return; }
        render();
      });
      var bt = $('div', null, 'v8-btns', pn); mkBtn(bt, '離開賭場', '', mdClose);
      render();
    }, function (code) { if (code === 'Enter' || code === 'NumpadEnter') act(tab === 'bj' ? (phase === 'play' ? 'hit' : 'deal') : 'spin'); },
    function () { if (G.story && G.story.save) { try { G.story.save(true); } catch (e) { } } });
  }

  /* ---------------- 照片（相機 / 相簿） ---------------- */
  var PHOTO_KEY = 'gtaswarm.v8.photos', PHOTO_MAX = 12;
  function photos() {
    const list = lsJ(PHOTO_KEY, []);
    return Array.isArray(list) ? list.filter(p => typeof p?.d === 'string' && /^data:image\/jpeg;base64,[a-z0-9+/=]+$/i.test(p.d)) : [];
  }
  function takePhoto(reason) {
    var r = G.renderer, cv = r && r.domElement; if (!cv) return null;
    try { if (G.scene && G.camera) r.render(G.scene, G.camera); } catch (e) { }
    var d = null;
    try {
      var c = document.createElement('canvas'); c.width = 240; c.height = 135;
      c.getContext('2d').drawImage(cv, 0, 0, 240, 135); d = c.toDataURL('image/jpeg', 0.6);
    } catch (e) { return null; }
    var p = P(), z = p && p.pos ? zoneInfo(p.pos.x, p.pos.z) : null, list = photos();
    list.unshift({ t: Date.now(), d: d, loc: z ? zoneZh(z) : '', why: reason || '' });
    while (list.length > PHOTO_MAX) list.pop();
    lsS(PHOTO_KEY, list);
    if (!V8U.flashEl) V8U.flashEl = $('div', 'v8-flash', '', root);
    V8U.flashEl.style.transition = 'none'; V8U.flashEl.style.opacity = '.85'; void V8U.flashEl.offsetWidth; V8U.flashEl.style.transition = 'opacity .35s'; V8U.flashEl.style.opacity = '0';
    addFeed('照片已存入相簿（' + list.length + '/' + PHOTO_MAX + '）');
    if (G.audio && G.audio.playDing) { try { G.audio.playDing(); } catch (e) { } }
    return d;
  }

  /* ---------------- 對話泡泡 / 聲望提示 / 互動提示 ---------------- */
  function showBubble(name, text) {
    if (!V8U.bubble) V8U.bubble = $('div', 'v8-bubble', '', root);
    V8U.bubble.innerHTML = '<b>' + esc(name || '') + '</b>' + esc(text || ''); V8U.bubble.classList.add('on'); V8U.bubbleT = 4;
  }
  function repHint(d) {
    if (!V8U.repEl) V8U.repEl = $('div', 'v8-rep', '', root);
    var sv = v8s(), dl = d.delta || 0;
    V8U.repEl.textContent = '聲望 ' + (dl > 0 ? '+' : '') + dl + (sv ? '（' + sv.repTitle() + '）' : '');
    V8U.repEl.className = 'on ' + (dl > 0 ? 'up' : 'dn'); V8U.repT = 2.6;
  }
  function openMenu(title, sub, actions, after) {
    var idx = 0, rows = [], msgEl;
    function run() {
      var a = actions[idx]; if (!a) return;
      if (a.cost && moneyNow() < a.cost) { msgEl.textContent = '金額不足'; msgEl.className = 'v8-msg bad'; return; }
      var r = null; try { r = a.run(); } catch (e) { if (window.console) console.error(e); }
      var m = r && (r.message || r.msg), who = title;
      mdClose(); if (m) showBubble(who, m); if (after) after(r);
    }
    function mark() { for (var i = 0; i < rows.length; i++) rows[i].classList.toggle('sel', i === idx); }
    return mdOpen('menu', function (wrap) {
      var pn = $('div', null, 'v8-panel', wrap); pn.style.cssText = 'left:50%;bottom:90px;transform:translateX(-50%);width:min(380px,94vw);';
      $('h2', null, '', pn, esc(title)); if (sub) $('div', null, 'sub', pn, esc(sub));
      var ls = $('div', null, 'v8-list', pn);
      actions.forEach(function (a, i) {
        var r = $('div', null, 'v8-row', ls, '<span class="nm">' + esc(a.label) + '</span>' + (a.cost ? '<span class="pr">$' + fmt(a.cost) + '</span>' : ''));
        r.addEventListener('mouseenter', function () { idx = i; mark(); }); r.addEventListener('click', function () { idx = i; run(); }); rows.push(r);
      });
      msgEl = $('div', null, 'v8-msg', pn, '');
      var bt = $('div', null, 'v8-btns', pn); mkBtn(bt, '離開', '', mdClose);
      $('div', null, 'v8-hint', pn, '↑↓ 選擇 · Enter 確認 · Esc 離開');
      mark();
    }, function (code) {
      if (code === 'ArrowUp') { idx = (idx + actions.length - 1) % actions.length; mark(); } else if (code === 'ArrowDown') { idx = (idx + 1) % actions.length; mark(); }
      else if (code === 'Enter' || code === 'NumpadEnter' || code === 'KeyY') run();
    });
  }
  function openInteract(t) {
    var acts = (t.actions || []).map(function (a) { return { label: a.label, cost: a.cost || 0, run: function () { return G.ai.interact(t.id, a.id); } }; });
    if (!acts.length) return false;
    return openMenu(t.name || '路人', '想做什麼？', acts);
  }

  /* ---------------- 世界小物：販賣機 / 提款機（自行放置） ---------------- */
  function buildProps() {
    if (V8U.props || !window.THREE || !G.scene || !G.story || !G.story.shops || !G.story.shops.length) return;
    var T = THREE, shops = G.story.shops, list = [], w = G.world;
    var gBox = new T.BoxGeometry(1, 1, 1), mats = {
      vend: new T.MeshLambertMaterial({ color: 0xc92b3a }), atm: new T.MeshLambertMaterial({ color: 0x6b7280 }),
      scrV: new T.MeshBasicMaterial({ color: 0x9be8ff, fog: false }), scrA: new T.MeshBasicMaterial({ color: 0x4bff9a, fog: false }) };
    function spot(d) {
      for (var r = 2.6; r <= 4.4; r += 0.9) for (var k = 0; k < 8; k++) {
        var a = k * 0.785 + 0.4, x = d.x + Math.sin(a) * r, z = d.z + Math.cos(a) * r, bad = false;
        try { if (w && w.isWater && w.isWater(x, z)) bad = true; if (!bad && w && w.collide && w.collide(x, z, 0.7)) bad = true; } catch (e) { }
        if (!bad) return { x: x, z: z };
      }
      return null;
    }
    shops.forEach(function (s) {
      var kind = s.type === 'bank' ? 'atm' : (s.type === 'convenience' || s.type === 'gas') ? 'vend' : null; if (!kind || !s.door) return;
      var sp = spot(s.door); if (!sp) return;
      var g = new T.Group(), body = new T.Mesh(gBox, kind === 'vend' ? mats.vend : mats.atm), scr = new T.Mesh(gBox, kind === 'vend' ? mats.scrV : mats.scrA);
      if (kind === 'vend') { body.scale.set(0.95, 1.9, 0.8); body.position.y = 0.95; scr.scale.set(0.7, 1.0, 0.04); scr.position.set(0, 1.05, 0.42); }
      else { body.scale.set(0.75, 1.5, 0.55); body.position.y = 0.75; scr.scale.set(0.5, 0.4, 0.04); scr.position.set(0, 1.1, 0.29); }
      g.add(body); g.add(scr);
      var gy = 0; try { gy = w.groundHeight ? w.groundHeight(sp.x, sp.z) || 0 : 0; } catch (e) { }
      g.position.set(sp.x, gy, sp.z); g.rotation.y = Math.atan2(s.door.x - sp.x, s.door.z - sp.z); G.scene.add(g);
      list.push({ kind: kind, x: sp.x, z: sp.z, label: kind === 'vend' ? '使用販賣機' : '使用提款機', name: kind === 'vend' ? '販賣機' : '提款機' });
    });
    V8U.props = list;
  }
  function nearestProp(r) {
    var l = V8U.props, p = P(); if (!l || !p || !p.pos) return null;
    var best = null, bd = r * r;
    for (var i = 0; i < l.length; i++) { var dx = l[i].x - p.pos.x, dz = l[i].z - p.pos.z, d = dx * dx + dz * dz; if (d < bd) { bd = d; best = l[i]; } }
    return best;
  }
  function openProp(pr) {
    var sv = v8s(); if (!sv) return false;
    if (pr.kind === 'vend') {
      return openMenu('販賣機', '投幣購買（聲望會影響價格）', [
        { label: '能量飲料（立即飲用）', cost: sv.adj(sv.items.drink.price), run: function () { var r = sv.buyItem('drink', 1, true); return { message: r.ok ? r.msg : '金額不足' }; } },
        { label: '零食（立即食用）', cost: sv.adj(sv.items.snack.price), run: function () { var r = sv.buyItem('snack', 1, true); return { message: r.ok ? r.msg : '金額不足' }; } },
        { label: '能量飲料 ×3（放進背包）', cost: sv.adj(sv.items.drink.price) * 3, run: function () { var r = sv.buyItem('drink', 3, false); return { message: r.ok ? r.msg : '金額不足' }; } }
      ]);
    }
    var b = bankData();
    return openMenu('提款機', '存款 $' + fmt(b.saving) + (b.loan ? ' · 貸款 $' + fmt(b.loan) : ''), [
      { label: '提款 $200', run: function () { return { message: bankWithdraw(200) }; } },
      { label: '提款 $1000', run: function () { return { message: bankWithdraw(1000) }; } },
      { label: '存款 $500', run: function () { return { message: bankDeposit(500) }; } },
      { label: '全部存入', run: function () { return { message: bankDeposit(moneyNow()) }; } }
    ]);
  }

  /* ---------------- 武器輪盤（依類別分組）、瞄準鏡 ---------------- */
  function wheelMode() { return !!(G.player && typeof G.player.weaponList === 'function'); }
  function v8Wheel(rdt) {
    var ww = S().weaponWheel, W = V8U.wheel, open = !!(ww && ww.open) && !PH.open && !MD.name;
    if (!V8U.w8) { V8U.w8 = $('div', 'v8-w8', '', root); V8U.w8in = $('div', null, 'in', V8U.w8); V8U.w8cur = $('div', null, 'cur-dot', V8U.w8in); }
    if (open && !W.on) {
      W.on = true; W.cx = 0; W.cy = 0; W.hov = -1; W.key = ''; V8U.w8.classList.add('on'); buildW8();
      var r = V8U.w8in.getBoundingClientRect(); W.cx = r.width / 2; W.cy = r.height / 2;
    } else if (!open && W.on) {
      W.on = false; V8U.w8.classList.remove('on');
      var it = W.items[W.hov];
      if (it && G.player && G.player.setWeapon && !(G.player.weapon && G.player.weapon.id === it.id)) { try { G.player.setWeapon(it.id); } catch (e) { } }
      return;
    }
    if (!W.on) return;
    var cells = V8U.w8in.querySelectorAll('.cell'), rr = V8U.w8in.getBoundingClientRect(), hov = -1;
    for (var i = 0; i < cells.length; i++) {
      var c = cells[i].getBoundingClientRect(), x = W.cx + rr.left, y = W.cy + rr.top;
      if (x >= c.left && x <= c.right && y >= c.top && y <= c.bottom) hov = i;
    }
    if (hov !== W.hov) { W.hov = hov; for (i = 0; i < cells.length; i++) cells[i].classList.toggle('hov', i === hov); var t = V8U.w8in.querySelector('.tt'); if (t) t.textContent = hov >= 0 ? (W.items[hov].name + ' · ' + (ammoOf(W.items[hov]) || '')) : '移動滑鼠選擇武器，放開 Q 確定'; }
    style(V8U.w8cur, 'left', W.cx + 'px');
    style(V8U.w8cur, 'top', W.cy + 'px');
  }
  function buildW8() {
    var W = V8U.wheel, wl = weaponList().filter(function (w) { return w.owned !== false; }), inn = V8U.w8in, curId = G.player && G.player.weapon ? G.player.weapon.id : '';
    inn.innerHTML = ''; W.items = [];
    SLOT_KEYS.forEach(function (sk, si) {
      var g = wl.filter(function (w) { return w._slot === sk; }); if (!g.length) return;
      var col = $('div', null, 'col', inn); $('div', null, 'gt', col, SLOT_ZH[si]);
      g.forEach(function (w) {
        W.items.push(w);
        var cell = $('div', null, 'cell' + (w.id === curId ? ' cur' : ''), col), cv = $('canvas', null, '', cell); cv.width = 120; cv.height = 56;
        try { drawGunShape(cv.getContext('2d'), w.id); } catch (e) { }
        $('div', null, '', cell, esc(w.name || w.id)); $('div', null, '', cell, '<span style="color:#ffb36b">' + esc(ammoOf(w)) + '</span>' + (w.attTxt ? ' <span style="color:#7fe0ff;font-size:11px" title="附件">[' + esc(w.attTxt) + ']</span>' : ''));
      });
    });
    W.cells = inn.querySelectorAll('.cell');
    V8U.w8cur = $('div', null, 'cur-dot', inn); $('div', null, 'tt', inn, '移動滑鼠選擇武器，放開 Q 確定');
  }
  function v8Scope(on) {
    if (!V8U.scope) { V8U.scope = $('div', 'v8-scope', '', root, '<i class="h"></i><i class="v"></i><i class="dot"></i>'); }
    V8U.scope.classList.toggle('on', !!on);
  }

  /* ---------------- 每幀 ---------------- */
  function v8Frame(rdt) { try { v8FrameInner(rdt); } catch (e) { if (!V8U.err) { V8U.err = 1; if (window.console) console.error('[ui v8]', e); } } }
  function v8FrameInner(rdt) {
    var p = P(); if (!p) return;
    if (MD.name && MD.tick) { try { MD.tick(rdt); } catch (e) { } }
    buildProps();
    // rep hint
    var r = typeof p.rep === 'number' ? p.rep : 0;
    if (V8U.lastRep === null) V8U.lastRep = r;
    else if (r !== V8U.lastRep) { var d = r - V8U.lastRep; V8U.lastRep = r; repHint({ delta: d, rep: r }); }
    if (V8U.repT > 0) { V8U.repT -= rdt; if (V8U.repT <= 0 && V8U.repEl) V8U.repEl.className = ''; }
    if (V8U.bubbleT > 0) { V8U.bubbleT -= rdt; if (V8U.bubbleT <= 0 && V8U.bubble) V8U.bubble.classList.remove('on'); }
    // scope
    if (!V8U.cvr) { V8U.cvr = $('div', 'v8-cover', '', root, '🛡 掩體 <small style="opacity:.7">Z 離開</small>'); V8U.cvr.style.cssText = 'position:absolute;left:50%;bottom:21%;transform:translateX(-50%);display:none;padding:4px 12px;border-radius:16px;background:rgba(10,8,24,.82);border:1px solid #7fe0ff;color:#7fe0ff;font:800 14px ' + FFX + ';z-index:20;pointer-events:none;'; }
    var cvOn = !!p.inCover && p.alive !== false && !p.vehicle; if (cvOn !== V8U.cvrOn) { V8U.cvrOn = cvOn; V8U.cvr.style.display = cvOn ? 'block' : 'none'; }
    var sc = !!p.scoped && p.alive !== false && !p.vehicle; v8Scope(sc);
    // interaction scan
    V8U.niT -= rdt;
    if (V8U.niT <= 0) {
      V8U.niT = 0.12; var ni = null, pr = null;
      var INZ = null; try { var INT2 = G.story && G.story.interior; INZ = INT2 && INT2.current && INT2.current() ? INT2.zone() : null; } catch (e) { INZ = null; }
      if (!MD.name && !PH.open && !p.vehicle && p.alive !== false && !S().paused && !S().chatOpen && !(INZ && INZ.y)) {
        if (G.ai && typeof G.ai.nearestInteractable === 'function') { try { ni = G.ai.nearestInteractable(3.6) || null; } catch (e) { ni = null; } }
        if (!ni) pr = nearestProp(2.7);
      }
      V8U.ni = ni; V8U.prop = pr;
      if (!V8U.prm) V8U.prm = $('div', 'v8-prompt', '', root);
      var txt = ni ? '與 ' + esc(ni.name || '路人') + ' 互動' : pr ? esc(pr.label) : '';
      var k2 = txt; if (k2 !== V8U.prmKey) { V8U.prmKey = k2; V8U.prm.innerHTML = txt ? '<span class="kc">Y</span><span>' + txt + '</span>' : ''; V8U.prm.classList.toggle('on', !!txt); }
    }
    stocksTick(rdt);
    bankTick();
    heistHud(rdt);
  }
  // v8.6 搶銀行 HUD：錢袋金額／逃離提示 + 警報紅閃
  var HEI = { el: null, fl: null, t: 0, key: '' };
  function heistHud(rdt) {
    var h = S().bankHeist;
    if (!HEI.el) {
      HEI.el = $('div', 'v86-heist', '', root); HEI.el.style.cssText = 'position:absolute;left:50%;top:15%;transform:translateX(-50%);display:none;padding:6px 16px;border-radius:18px;background:rgba(14,8,10,.86);border:1px solid #ffd23c;color:#ffd23c;font:800 15px ' + FFX + ';z-index:21;pointer-events:none;white-space:nowrap;';
      HEI.fl = $('div', 'v86-alarm', '', root); HEI.fl.style.cssText = 'position:absolute;inset:0;display:none;pointer-events:none;z-index:19;box-shadow:inset 0 0 120px 24px rgba(255,30,60,.55);';
    }
    if (!h) { if (HEI.key) { HEI.key = ''; HEI.el.style.display = 'none'; HEI.fl.style.display = 'none'; } return; }
    HEI.t += rdt;
    var inside = !!h.inside, txt = h.bag > 0 ? '錢袋 $' + h.bag + ' — ' + (inside ? '快逃出銀行！' : '甩掉通緝才能入帳') : (inside ? '銀行搶案進行中 — 金庫在後方，按 Y 撬開' : '逃離警方，甩掉通緝！');
    if (txt !== HEI.key) { HEI.key = txt; HEI.el.textContent = txt; HEI.el.style.display = 'block'; }
    var on = inside && Math.sin(HEI.t * 7) > 0; var d = on ? 'block' : 'none'; if (HEI.fl.style.display !== d) HEI.fl.style.display = d;
  }
  function v8Keys() {
    window.addEventListener('keydown', function (e) {
      var s = S();
      if (e.repeat || isTextTarget(e.target) || !s.running || s.paused || s.cutscene || s.chatOpen || MD.name || PH.open || (P() && P().alive === false)) return;
      if (e.code === 'KeyY') {
        var INT = G.story && G.story.interior;
        if (INT && INT.current && INT.current() && INT.use()) { e.preventDefault(); return; }
        if (V8U.ni) { e.preventDefault(); openInteract(V8U.ni); }
        else if (V8U.prop) { e.preventDefault(); openProp(V8U.prop); }
      } else if (e.code === 'KeyI') { e.preventDefault(); openInventory(); }
    });
    ['keydown', 'keyup', 'keypress'].forEach(function (ev) { window.addEventListener(ev, mdKey, true); });
    window.addEventListener('mousemove', function (e) {
      var W = V8U.wheel; if (!W.on) return;
      var r = V8U.w8in.getBoundingClientRect();
      W.cx = Math.max(0, Math.min(r.width, W.cx + (e.movementX || 0))); W.cy = Math.max(0, Math.min(r.height, W.cy + (e.movementY || 0)));
    });
    if (G.on) {
      G.on('photoRequest', function (d) { takePhoto((d && d.reason) || 'event'); });
      G.on('shopOpen', function (d) {
        d = d || {}; var t = d.type || (d.shop && d.shop.type), sh = d.shop, iid = d.interior && (d.interior.id || d.interior), itd = null;
        var wl = G.world && G.world.interiors || [];
        if (iid) { for (var wi = 0; wi < wl.length; wi++) if (wl[wi].id === iid) itd = wl[wi]; if (!t) t = d.kind || (itd && itd.kind); if (!sh && itd) sh = { type: t, id: itd.id, nameZh: itd.nameZh, name: itd.nameZh || itd.name }; }
        else if (d.shopId && !d.cart && G.world && G.world.enterInterior && !S().interior) { for (var wj = 0; wj < wl.length; wj++) if (wl[wj].id === d.shopId) { addFeed('請先走進店內（按 F 進入）'); return; } }
        if (t === 'safehouse') return;
        t = t || 'convenience'; sh = sh || { type: t };
        if (t === 'clothes') openTryOn(sh); else if (t === 'gun') openGunShop(sh); else openStore(sh);
      });
      G.on('playerDied', mdClose);
      G.on('busted', mdClose);
      G.on('gameReset', mdClose);
      G.on('pause', function (d) { if (d && d.paused) mdClose(); });
    }
  }

  /* ================================================================== v8 phone apps ================================================================== */
  var V8APP = {};
  var AICON = {
    camera: '<svg viewBox="0 0 24 24"><path d="M9 4 7.6 6H4.5A2.5 2.5 0 0 0 2 8.5v9A2.5 2.5 0 0 0 4.5 20h15a2.5 2.5 0 0 0 2.5-2.5v-9A2.5 2.5 0 0 0 19.5 6h-3.1L15 4z" fill="#fff"/><circle cx="12" cy="13" r="3.8" fill="#222"/></svg>',
    album: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3" fill="none" stroke="#fff" stroke-width="2"/><path d="M5 17l4.5-5 3.5 3.5 2.5-2.5L19 17z" fill="#fff"/><circle cx="16" cy="9" r="1.6" fill="#fff"/></svg>',
    radio: '<svg viewBox="0 0 24 24"><rect x="3" y="8" width="18" height="12" rx="3" fill="#fff"/><path d="M6 8 17 3" stroke="#fff" stroke-width="2" stroke-linecap="round"/><circle cx="16.5" cy="14" r="3" fill="#222"/><rect x="5.5" y="11" width="6" height="1.8" fill="#222"/><rect x="5.5" y="14.5" width="6" height="1.8" fill="#222"/></svg>',
    weather: '<svg viewBox="0 0 24 24"><circle cx="8.5" cy="8.5" r="3.6" fill="#ffe27a"/><path d="M7 19a4 4 0 0 1 .4-8 5.5 5.5 0 0 1 10.6 1.4A3.3 3.3 0 0 1 17.5 19z" fill="#fff"/></svg>',
    calc: '<svg viewBox="0 0 24 24"><rect x="4" y="2.5" width="16" height="19" rx="3" fill="#fff"/><rect x="6.5" y="5" width="11" height="4" rx="1" fill="#222"/><g fill="#222"><circle cx="8.5" cy="13" r="1.3"/><circle cx="12" cy="13" r="1.3"/><circle cx="15.5" cy="13" r="1.3"/><circle cx="8.5" cy="17.5" r="1.3"/><circle cx="12" cy="17.5" r="1.3"/><circle cx="15.5" cy="17.5" r="1.3"/></g></svg>',
    notes: '<svg viewBox="0 0 24 24"><rect x="4.5" y="3" width="15" height="18" rx="2.5" fill="#fff"/><path d="M8 8h8M8 12h8M8 16h5" stroke="#d99a00" stroke-width="1.8" stroke-linecap="round"/></svg>',
    ride: '<svg viewBox="0 0 24 24"><path d="M5 11l1.6-4.2A2 2 0 0 1 8.5 5.5h7a2 2 0 0 1 1.9 1.3L19 11h1a1.5 1.5 0 0 1 1.5 1.5V17h-2.2a2.3 2.3 0 0 1-4.6 0H9.3a2.3 2.3 0 0 1-4.6 0H2.5v-4.5A1.5 1.5 0 0 1 4 11z" fill="#fff"/></svg>',
    stocks: '<svg viewBox="0 0 24 24"><path d="M3 18 9 11l4 4 8-9" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M15 6h6v6" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/></svg>',
    games: '<svg viewBox="0 0 24 24"><path d="M7 7h10a5 5 0 0 1 4.9 6l-.8 4a2.6 2.6 0 0 1-4.5 1.2L15 16H9l-1.6 2.2A2.6 2.6 0 0 1 2.9 17l-.8-4A5 5 0 0 1 7 7z" fill="#fff"/><path d="M8 10v3M6.5 11.5h3" stroke="#222" stroke-width="1.6"/><circle cx="15.5" cy="10.5" r="1.1" fill="#222"/><circle cx="17.8" cy="12.5" r="1.1" fill="#222"/></svg>',
    pack: '<svg viewBox="0 0 24 24"><path d="M8 7V5.5A2.5 2.5 0 0 1 10.5 3h3A2.5 2.5 0 0 1 16 5.5V7h1.5A2.5 2.5 0 0 1 20 9.5v8A2.5 2.5 0 0 1 17.5 20h-11A2.5 2.5 0 0 1 4 17.5v-8A2.5 2.5 0 0 1 6.5 7zm2 0h4V5.5a.5.5 0 0 0-.5-.5h-3a.5.5 0 0 0-.5.5z" fill="#fff"/><rect x="8" y="12" width="8" height="2" rx="1" fill="#222"/></svg>'
  };
  for (var ik in AICON) ICON[ik] = AICON[ik];
  var NEWAPPS = {
    camera: { id: 'camera', name: '相機', bg: 'linear-gradient(145deg,#6b7280,#1f2937)' },
    album: { id: 'album', name: '相簿', bg: 'linear-gradient(145deg,#ffd86b,#ff8a3d)' },
    radio: { id: 'radio', name: '電台', bg: 'linear-gradient(145deg,#ff6a88,#b4207a)' },
    weather: { id: 'weather', name: '天氣', bg: 'linear-gradient(145deg,#4fa3ff,#1c5fd1)' },
    calc: { id: 'calc', name: '計算機', bg: 'linear-gradient(145deg,#ffa63d,#d4640a)' },
    notes: { id: 'notes', name: '備忘錄', bg: 'linear-gradient(145deg,#ffe27a,#e0a800)' },
    ride: { id: 'ride', name: '叫車外送', bg: 'linear-gradient(145deg,#2fe0a0,#0a8a63)' },
    stocks: { id: 'stocks', name: '股票幣', bg: 'linear-gradient(145deg,#2f3a55,#0b0f1d)' },
    games: { id: 'games', name: '小遊戲', bg: 'linear-gradient(145deg,#a074ff,#5a2fd4)' },
    pack: { id: 'pack', name: '背包', bg: 'linear-gradient(145deg,#9a7b4f,#4a3720)' }
  };
  (function () {
    var byId = {}; APPS.forEach(function (a) { byId[a.id] = a; }); for (var k in NEWAPPS) byId[k] = NEWAPPS[k];
    var order = ['map', 'contacts', 'swarmgram', 'camera', 'album', 'bank', 'stocks', 'activities', 'ride', 'radio', 'weather', 'calc', 'notes', 'games', 'pack', 'stats', 'settings'];
    APPS.length = 0; order.forEach(function (id) { if (byId[id]) APPS.push(byId[id]); });
  })();
  function pit(title, sub, em, emCls) { return '<div class="ph-item ph-contact">' + avatar(title, 36) + '<div class="ci"><b>' + esc(title) + '</b><small>' + esc(sub || '') + '</small></div>' + (em ? '<em class="' + (emCls || 'call') + '">' + esc(em) + '</em>' : '') + '</div>'; }
  function prow(a, b) { return '<div style="display:flex;justify-content:space-between;padding:6px 8px;font-size:13px"><span style="opacity:.7">' + esc(a) + '</span><b>' + b + '</b></div>'; }
  function rerender() { renderApp(); }
  function gameDayNum() { return Math.floor((S().time || 0) / 240); }

  /* ---- 相機 / 相簿 ---- */
  V8APP.camera = {
    html: function () { var n = photos().length; return '<div class="v8-cam">' + (n >= PHOTO_MAX ? '相簿已滿，拍新照片會刪除最舊的' : '對準畫面，按下快門') + '</div>' + pit('拍照', '相簿 ' + n + '/' + PHOTO_MAX, '快門') + pit('開啟相簿', '檢視已拍的照片', '開啟', 'wait'); },
    act: function (i) { if (i === 0) { takePhoto('phone'); phFlash('已儲存照片'); rerender(); } else openApp('album'); }
  };
  V8APP.album = {
    html: function () {
      var l = photos(), h = '';
      if (V8U.albumView != null && l[V8U.albumView]) {
        var p = l[V8U.albumView];
        return '<div class="v8-ph"><img src="' + p.d + '" alt=""></div><div class="ph-sec">' + esc(new Date(p.t).toLocaleString('zh-TW')) + (p.loc ? ' · ' + esc(p.loc) : '') + '</div>' + pit('返回相簿', '', '返回', 'wait') + pit('刪除這張照片', '', '刪除', 'busy');
      }
      if (!l.length) return '<div class="ph-empty">相簿是空的，用「相機」拍幾張吧</div>';
      h += '<div class="ph-sec">相簿 ' + l.length + '/' + PHOTO_MAX + '</div>';
      l.forEach(function (p) { h += '<div class="ph-item ph-contact"><img class="v8-thumb" src="' + p.d + '" alt=""><div class="ci"><b>' + esc(p.loc || '照片') + '</b><small>' + esc(new Date(p.t).toLocaleString('zh-TW')) + '</small></div><em class="call">檢視</em></div>'; });
      return h;
    },
    act: function (i) {
      var l = photos();
      if (V8U.albumView != null) { if (i === 1) { l.splice(V8U.albumView, 1); lsS(PHOTO_KEY, l); } V8U.albumView = null; PH.isel = 0; rerender(); return; }
      if (l[i]) { V8U.albumView = i; PH.isel = 0; rerender(); }
    },
    key: function (code) { if (code === 'Backspace' && V8U.albumView != null) { V8U.albumView = null; PH.isel = 0; rerender(); return true; } return false; }
  };

  /* ---- 電台 ---- */
  var STATION_ZH = ['蜂群電台', '棕櫚灣嘻哈', '熱浪迪斯可', '談話 99', '索拉拉拉丁'];
  V8APP.radio = {
    html: function () {
      var a = G.audio, n = a && a.stationCount ? a.stationCount() : 0, cur = a && a.getStation ? a.getStation().station : -1, mm = musicMuted(), h = '';
      h += pit('音樂', mm ? '目前靜音' : '播放中', mm ? '開啟' : '靜音', mm ? 'wait' : 'busy');
      h += '<div class="ph-sec">電台（上車後音量最大）</div>';
      if (!n) return h + '<div class="ph-empty">收音機尚未就緒</div>';
      for (var i = 0; i < n; i++) h += pit(STATION_ZH[i] || ('電台 ' + (i + 1)), 'FM ' + (88 + i * 3.7).toFixed(1), i === cur ? '播放中' : '點播', i === cur ? 'busy' : 'call');
      return h;
    },
    act: function (i) {
      var a = G.audio; if (!a) return;
      if (i === 0) { var m = !musicMuted(); PH.musicMuted = m; if (a.setMusicMuted) a.setMusicMuted(m); }
      else if (a.setStation) a.setStation(i - 1);
      rerender();
    }
  };

  /* ---- 天氣 ---- */
  V8APP.weather = {
    html: function () {
      var s = S(), rain = (s.weather && s.weather.rain) || 0, tod = s.timeOfDay == null ? 0.35 : s.timeOfDay, hrs = ((tod % 1) + 1) % 1 * 24;
      var cond = rain > 0.6 ? '大雨' : rain > 0.25 ? '小雨' : rain > 0.05 ? '陰天有雲' : (hrs > 6 && hrs < 18 ? '晴朗' : '晴朗夜空');
      var temp = Math.round(25 + 6 * Math.sin((tod - 0.3) * 6.283) - rain * 4), h = '';
      h += '<div class="ph-card" style="background:linear-gradient(135deg,#1c5fd1,#4fa3ff 60%,#9be8ff)"><small>索拉拉州 · 現在</small><div class="bal">' + temp + '°C</div><small>' + cond + '</small></div>';
      h += prow('降雨強度', Math.round(rain * 100) + '%') + prow('時間', clockStr) + prow('體感', (temp + (rain > 0.3 ? -2 : 1)) + '°C') + prow('能見度', rain > 0.6 ? '差' : rain > 0.25 ? '普通' : '良好');
      h += '<div class="ph-sec">未來預報</div>';
      var seed = gameDayNum() * 7 + 3, names = ['晴時多雲', '午後雷陣雨', '晴朗', '陰天', '短暫陣雨', '晴朗炎熱'];
      for (var i = 1; i <= 3; i++) { var k = (seed + i * 5 + (rain > 0.3 ? 1 : 0)) % names.length; h += prow('第 ' + (gameDayNum() + 1 + i) + ' 天', names[k] + ' ' + (26 + ((seed * i) % 5)) + '°C'); }
      return h;
    }
  };

  /* ---- 計算機 ---- */
  var CALC = { d: '0', acc: null, op: null, fresh: true };
  var CALC_KEYS = ['C', '±', '%', '÷', '7', '8', '9', '×', '4', '5', '6', '−', '1', '2', '3', '+', '0', '.', '='];
  function calcPress(k) {
    var C = CALC;
    if (/^[0-9]$/.test(k)) { C.d = (C.fresh || C.d === '0') ? k : (C.d.length < 12 ? C.d + k : C.d); C.fresh = false; }
    else if (k === '.') { if (C.fresh) { C.d = '0.'; C.fresh = false; } else if (C.d.indexOf('.') < 0) C.d += '.'; }
    else if (k === 'C') { C.d = '0'; C.acc = null; C.op = null; C.fresh = true; }
    else if (k === '±') { if (C.d !== '0') C.d = C.d.charAt(0) === '-' ? C.d.slice(1) : '-' + C.d; }
    else if (k === '%') { C.d = String(+C.d / 100); C.fresh = true; }
    else { // operator or equals
      var cur = +C.d;
      if (C.op && !C.fresh) {
        var r = C.op === '+' ? C.acc + cur : C.op === '−' ? C.acc - cur : C.op === '×' ? C.acc * cur : (cur === 0 ? NaN : C.acc / cur);
        C.d = isFinite(r) ? String(+r.toPrecision(10)) : '錯誤'; if (!isFinite(r)) { C.acc = null; C.op = null; C.fresh = true; return; } cur = +C.d;
      }
      C.acc = cur; C.op = k === '=' ? null : k; C.fresh = true;
    }
  }
  V8APP.calc = {
    html: function () {
      var h = '<div class="v8-disp">' + esc(CALC.d.length > 12 ? (+CALC.d).toPrecision(8) : CALC.d) + '</div><div class="v8-calc">';
      CALC_KEYS.forEach(function (k) { h += '<div class="ph-item' + (/[÷×−+=]/.test(k) ? ' op' : '') + (k === '0' ? ' w2' : '') + '">' + k + '</div>'; });
      return h + '</div>';
    },
    act: function (i) { calcPress(CALC_KEYS[i]); rerender(); },
    key: function (code) {
      var m = { Digit: 1, Numpad: 1 }, k = null, mm = /^(?:Digit|Numpad)([0-9])$/.exec(code);
      if (mm) k = mm[1]; else if (code === 'Period' || code === 'NumpadDecimal') k = '.'; else if (code === 'NumpadAdd') k = '+'; else if (code === 'Minus' || code === 'NumpadSubtract') k = '−';
      else if (code === 'NumpadMultiply') k = '×'; else if (code === 'NumpadDivide' || code === 'Slash') k = '÷'; else if (code === 'Equal') k = '=';
      else if (code === 'KeyC') k = 'C';
      if (k == null) return false; calcPress(k); rerender(); return true;
    }
  };

  /* ---- 備忘錄 ---- */
  var NOTE_KEY = 'gtaswarm.v8.notes';
  function notes() {
    const list = lsJ(NOTE_KEY, []);
    return Array.isArray(list) ? list.filter(n => typeof n?.t === 'string' && Number.isFinite(n.at)) : [];
  }
  V8APP.notes = {
    html: function () {
      var h = '<input class="v8-in" id="v8-note-in" maxlength="80" placeholder="輸入備忘內容後按 Enter 新增">' + pit('新增備忘', '', '＋');
      var s = S(), obj = s.objective && s.objective.label, nm = null; try { var ml = G.story && G.story.missionList ? G.story.missionList() : []; for (var i = 0; i < ml.length; i++) if (ml[i].next) nm = ml[i]; } catch (e) { }
      h += '<div class="ph-sec">任務紀錄</div>';
      h += prow('目前目標', esc(obj || '無'));
      h += prow('下一個主線', esc(nm ? nm.title : '全部完成'));
      if (s.activity) h += prow('進行中活動', esc(s.activity.title));
      var l = notes();
      h += '<div class="ph-sec">我的備忘（' + l.length + '）</div>';
      if (!l.length) h += '<div class="ph-empty">還沒有備忘</div>';
      l.forEach(function (t) { h += pit(t.t, new Date(t.at).toLocaleDateString('zh-TW'), '刪除', 'busy'); });
      return h;
    },
    act: function (i) {
      var inp = document.getElementById('v8-note-in'), l = notes();
      if (i === 0) { var t = inp ? inp.value.trim() : ''; if (t) { l.unshift({ t: t.slice(0, 80), at: Date.now() }); lsS(NOTE_KEY, l.slice(0, 40)); PH.isel = 0; rerender(); } else if (inp) inp.focus(); return; }
      var k = i - 1; if (l[k]) { l.splice(k, 1); lsS(NOTE_KEY, l); rerender(); }
    },
    after: function (body) {
      var inp = body.querySelector('#v8-note-in'); if (!inp) return; stopKeys(inp);
      inp.addEventListener('keydown', function (e) { if (e.code === 'Enter' || e.code === 'NumpadEnter') { V8APP.notes.act(0); } else if (e.code === 'Escape') inp.blur(); });
    }
  };

  /* ---- 叫車 / 外送 ---- */
  var RIDES = [['計程車', 'taxi', 60], ['跑車', 'sports', 300], ['休旅車', 'suv', 180], ['機車', 'motorbike', 90], ['卡車', 'truck', 150], ['皮卡', 'pickup', 140], ['加長禮車', 'limo', 400], ['超跑', 'supercar', 900], ['怪獸卡車', 'monster', 700], ['沙灘車', 'atv', 120]];
  var FOODS = [['零食組（零食 ×2）', 'snack', 2, 25], ['飲料組（能量飲料 ×2）', 'drink', 2, 14], ['急救包外送', 'medkit', 1, 70]];
  function clearSpotNear(p, yaw) {
    var w = G.world;
    for (var r = 8; r <= 16; r += 4) for (var k = 0; k < 10; k++) {
      var a = yaw + Math.PI + (k % 2 ? 1 : -1) * Math.floor(k / 2) * 0.5 + (r > 8 ? 0.3 : 0), x = p.x + Math.sin(a) * r, z = p.z + Math.cos(a) * r, bad = false;
      try { if (w && w.isWater && w.isWater(x, z)) bad = true; if (!bad && w && w.collide && w.collide(x, z, 2.4)) bad = true; } catch (e) { }
      if (!bad) return { x: x, z: z, yaw: Math.atan2(p.x - x, p.z - z) };
    }
    return { x: p.x + Math.sin(yaw + Math.PI) * 8, z: p.z + Math.cos(yaw + Math.PI) * 8, yaw: yaw };
  }
  function callRide(type, cost, label) {
    var p = P(), sv = v8s(); if (!p || p.vehicle) { phFlash('請先下車再叫車'); return false; }
    var c = sv ? sv.adj(cost) : cost;
    if (moneyNow() < c) { phFlash('金額不足'); return false; }
    if (!G.vehicle || !G.vehicle.spawn) { phFlash('目前無法叫車'); return false; }
    addMoneyU(-c); tagMoney('叫車'); phFlash(label + ' 已出發，約 3 秒後抵達  -$' + c);
    setTimeout(function () {
      var q = P(); if (!q || !S().running || q.alive === false) return;
      var sp = clearSpotNear(q.pos, q.yaw || 0), v = null;
      try { v = G.vehicle.spawn(type, sp.x, sp.z, sp.yaw); } catch (e) { }
      addFeed(v ? label + ' 抵達了，按 F 上車' : '叫車失敗，已退款'); if (!v) addMoneyU(c);
    }, 3000);
    return true;
  }
  function orderFood(f) {
    var sv = v8s(), c = sv ? sv.adj(f[3]) : f[3];
    if (moneyNow() < c) { phFlash('金額不足'); return; }
    addMoneyU(-c); tagMoney('外送'); phFlash('已下單，15 秒後送達  -$' + c);
    setTimeout(function () { if (sv && S().running) { sv.addItem(f[1], f[2]); addFeed('外送員送達：' + f[0]); } }, 15000);
  }
  V8APP.ride = {
    html: function () {
      var sv = v8s(), h = '<div class="ph-sec">叫車到我這裡（先下車）</div>';
      RIDES.forEach(function (r) { h += pit(r[0], '約 3 秒抵達 · $' + (sv ? sv.adj(r[2]) : r[2]), '呼叫'); });
      h += '<div class="ph-sec">外送到背包</div>';
      FOODS.forEach(function (f) { h += pit(f[0], '15 秒送達 · $' + (sv ? sv.adj(f[3]) : f[3]), '下單', 'wait'); });
      return h;
    },
    act: function (i) { if (i < RIDES.length) callRide(RIDES[i][1], RIDES[i][2], RIDES[i][0]); else if (FOODS[i - RIDES.length]) orderFood(FOODS[i - RIDES.length]); }
  };

  /* ---- 股票 / 加密幣（全部虛構） ---- */
  var STK_KEY = 'gtaswarm.v8.stocks';
  var ASSETS = [{ s: 'SWRM', n: '蜂群科技', p: 120, v: 0.012 }, { s: 'SLRA', n: '索拉拉能源', p: 64, v: 0.009 }, { s: 'NEOB', n: '霓虹生技', p: 38, v: 0.02 },
    { s: 'SWC', n: '蜂群幣（虛構加密幣）', p: 1500, v: 0.035 }, { s: 'MOON', n: '月球幣（虛構加密幣）', p: 3.2, v: 0.07 }];
  var STK = null, stkAcc = 0, stkSave = 0;
  function stkInit() {
    if (STK) return STK;
    var d = lsJ(STK_KEY, null); STK = { px: {}, hist: {}, hold: {}, cost: {} };
    ASSETS.forEach(function (a) {
      const history = d?.hist?.[a.s], px = d?.px?.[a.s];
      STK.px[a.s] = Number.isFinite(px) && px > 0 ? px : a.p;
      STK.hist[a.s] = Array.isArray(history) && history.length && history.every(p => Number.isFinite(p) && p > 0)
        ? history.slice(-40) : [STK.px[a.s]];
      const hold = d?.hold?.[a.s], cost = d?.cost?.[a.s];
      STK.hold[a.s] = Number.isSafeInteger(hold) && hold > 0 ? hold : 0;
      STK.cost[a.s] = Number.isFinite(cost) && cost > 0 ? cost : 0;
    });
    return STK;
  }
  function gauss() { return (Game.u.rand(0, 1) + Game.u.rand(0, 1) + Game.u.rand(0, 1) - 1.5) / 0.7; }
  function stocksTick(rdt) {
    stkInit(); stkAcc += rdt;
    if (stkAcc < 2.5) return; stkAcc = 0;
    ASSETS.forEach(function (a) {
      var p = STK.px[a.s], drift = (a.p - p) / a.p * 0.01;
      p = Math.max(a.p * 0.08, p * Math.exp(a.v * gauss() + drift)); STK.px[a.s] = p;
      STK.hist[a.s].push(p); if (STK.hist[a.s].length > 40) STK.hist[a.s].shift();
    });
    stkSave++; if (stkSave >= 4) { stkSave = 0; lsS(STK_KEY, STK); }
    if (PH.open && PH.view === 'stocks') renderApp();
  }
  function stkFmt(p) { return p >= 100 ? p.toFixed(1) : p >= 10 ? p.toFixed(2) : p.toFixed(3); }
  function spark(h) {
    var mn = Math.min.apply(null, h), mx = Math.max.apply(null, h), r = (mx - mn) || 1, pts = h.map(function (v, i) { return (i / Math.max(1, h.length - 1) * 200).toFixed(1) + ',' + (32 - (v - mn) / r * 30).toFixed(1); }).join(' ');
    var up = h[h.length - 1] >= h[0];
    return '<svg class="v8-spark" viewBox="0 0 200 34" preserveAspectRatio="none"><polyline points="' + pts + '" fill="none" stroke="' + (up ? '#8dff9a' : '#ff7a7a') + '" stroke-width="2"/></svg>';
  }
  function stkTrade(sym, qty) { // qty>0 buy, <0 sell
    stkInit(); var px = STK.px[sym];
    if (qty > 0) {
      var cost = Math.ceil(px * qty);
      if (moneyNow() < cost) { phFlash('金額不足'); return; }
      addMoneyU(-cost); tagMoney('買進 ' + sym); STK.hold[sym] += qty; STK.cost[sym] += cost; phFlash('買進 ' + qty + ' 單位 ' + sym + '  -$' + fmt(cost));
    } else {
      var q = Math.min(-qty, STK.hold[sym]); if (q <= 0) { phFlash('沒有持有'); return; }
      var gain = Math.floor(px * q), avg = STK.cost[sym] / STK.hold[sym]; addMoneyU(gain); tagMoney('賣出 ' + sym);
      STK.cost[sym] = Math.max(0, STK.cost[sym] - avg * q); STK.hold[sym] -= q; phFlash('賣出 ' + q + ' 單位 ' + sym + '  +$' + fmt(gain));
    }
    lsS(STK_KEY, STK);
  }
  V8APP.stocks = {
    html: function () {
      stkInit(); var h = '';
      if (V8U.stk) {
        var a = ASSETS.filter(function (x) { return x.s === V8U.stk; })[0], px = STK.px[a.s], hist = STK.hist[a.s], chg = (px / hist[0] - 1) * 100, hold = STK.hold[a.s], pl = hold ? px * hold - STK.cost[a.s] : 0;
        h += '<div class="ph-card" style="background:linear-gradient(135deg,#1a1f3a,#3a2a7a)"><small>' + esc(a.s) + ' · ' + esc(a.n) + '</small><div class="bal">$' + stkFmt(px) + '</div><small class="' + (chg >= 0 ? 'v8-up' : 'v8-dn') + '">' + (chg >= 0 ? '▲' : '▼') + ' ' + Math.abs(chg).toFixed(2) + '%</small>' + spark(hist) + '</div>';
        h += prow('持有', hold + ' 單位') + prow('持倉損益', '<span class="' + (pl >= 0 ? 'v8-up' : 'v8-dn') + '">' + (pl >= 0 ? '+' : '−') + '$' + fmt(Math.abs(pl)) + '</span>');
        h += pit('買進 1', '$' + stkFmt(px), '買進') + pit('買進 10', '$' + stkFmt(px * 10), '買進') + pit('賣出 1', '', '賣出', 'busy') + pit('全部賣出', '', '賣出', 'busy') + pit('返回', '', '返回', 'wait');
        return h + '<div class="ph-foot">所有價格皆為虛構，與現實無關</div>';
      }
      h += '<div class="ph-sec">虛構市場（隨遊戲時間波動）</div>';
      ASSETS.forEach(function (a) {
        var px = STK.px[a.s], hist = STK.hist[a.s], chg = (px / hist[0] - 1) * 100, hold = STK.hold[a.s];
        h += '<div class="ph-item ph-contact">' + avatar(a.s, 36) + '<div class="ci"><b>' + esc(a.n) + '</b><small>' + a.s + ' · 持有 ' + hold + '</small></div><div style="text-align:right;font-weight:800;font-size:13px">$' + stkFmt(px) + '<div class="' + (chg >= 0 ? 'v8-up' : 'v8-dn') + '" style="font-size:11px">' + (chg >= 0 ? '▲' : '▼') + Math.abs(chg).toFixed(1) + '%</div></div></div>';
      });
      return h + '<div class="ph-foot">所有價格皆為虛構，買賣只影響遊戲內現金</div>';
    },
    act: function (i) {
      if (!V8U.stk) { if (ASSETS[i]) { V8U.stk = ASSETS[i].s; PH.isel = 0; rerender(); } return; }
      var s = V8U.stk;
      if (i === 0) stkTrade(s, 1); else if (i === 1) stkTrade(s, 10); else if (i === 2) stkTrade(s, -1); else if (i === 3) stkTrade(s, -1e9); else { V8U.stk = null; PH.isel = 0; }
      rerender();
    },
    key: function (code) { if (code === 'Backspace' && V8U.stk) { V8U.stk = null; PH.isel = 0; rerender(); return true; } return false; }
  };

  /* ---- 銀行（虛構：存款 / 轉帳 / 貸款） ---- */
  var BANK_KEY = 'gtaswarm.v8.bank';
  function bankData() { var b = lsJ(BANK_KEY, null) || { saving: 0, loan: 0, day: gameDayNum() }; if (typeof b.saving !== 'number') b.saving = 0; if (typeof b.loan !== 'number') b.loan = 0; return b; }
  function bankSave(b) { lsS(BANK_KEY, b); }
  function bankTick() {
    var d = gameDayNum(), b = bankData(); if (b.day === d) return;
    var n = Math.max(0, Math.min(20, d - b.day)); b.day = d;
    for (var i = 0; i < n; i++) { b.saving = Math.floor(b.saving * 1.01); b.loan = Math.ceil(b.loan * 1.03); }
    bankSave(b);
  }
  function bankDeposit(n) { n = Math.floor(n); if (n <= 0) return '沒有可存入的現金'; if (moneyNow() < n) return '現金不足'; var b = bankData(); addMoneyU(-n); b.saving += n; bankSave(b); tagMoney('存款'); return '已存入 $' + fmt(n); }
  function bankWithdraw(n) { var b = bankData(); n = Math.min(Math.floor(n), b.saving); if (n <= 0) return '存款不足'; b.saving -= n; bankSave(b); addMoneyU(n); tagMoney('提款'); return '已提領 $' + fmt(n); }
  function bankLoan() { var b = bankData(); if (b.loan > 0) return '請先還清現有貸款'; b.loan = 2000; bankSave(b); addMoneyU(2000); tagMoney('貸款'); return '貸款 $2,000 已入帳（日利 3%）'; }
  function bankRepay() { var b = bankData(); if (b.loan <= 0) return '目前沒有貸款'; var n = Math.min(b.loan, moneyNow()); if (n <= 0) return '現金不足'; b.loan -= n; addMoneyU(-n); bankSave(b); tagMoney('還款'); return b.loan > 0 ? '已還款 $' + fmt(n) + '，尚欠 $' + fmt(b.loan) : '貸款已還清'; }
  function bankTransfer(who, n, repGain) {
    if (moneyNow() < n) return '現金不足'; addMoneyU(-n); tagMoney('轉帳 — ' + who);
    var sv = v8s(); if (repGain && sv) sv.addRep(repGain, '捐款'); return '已轉帳 $' + fmt(n) + ' 給' + who + (repGain ? '（聲望 +' + repGain + '）' : '');
  }
  var BANK_ACTS = [
    ['存入 $500', function () { return bankDeposit(500); }], ['存入全部現金', function () { return bankDeposit(moneyNow()); }],
    ['提領 $500', function () { return bankWithdraw(500); }], ['提領全部存款', function () { return bankWithdraw(1e12); }],
    ['轉帳：慈善基金 $200', function () { return bankTransfer('慈善基金', 200, 2); }], ['轉帳：朋友小莉 $100', function () { return bankTransfer('小莉', 100, 0); }],
    ['貸款 $2,000（日利 3%）', bankLoan], ['還款', bankRepay]];

  /* ---- 小遊戲（貪食蛇 / 記憶翻牌） ---- */
  var SN = null, MEM = null, HS_KEY = 'gtaswarm.v8.hs';
  function highScores() {
    const scores = lsJ(HS_KEY, {});
    return { snake: scores?.snake >>> 0, mem: scores?.mem >>> 0 };
  }
  function snakeStop() { if (SN && SN.iv) { clearInterval(SN.iv); SN.iv = null; } }
  function snakeStart() {
    snakeStop(); SN = { g: 12, s: [{ x: 5, y: 6 }, { x: 4, y: 6 }, { x: 3, y: 6 }], d: { x: 1, y: 0 }, nd: { x: 1, y: 0 }, f: null, score: 0, over: false, iv: null, paid: false };
    snakeFood(); SN.iv = setInterval(snakeTick, 150); snakeDraw();
  }
  function snakeFood() { for (var k = 0; k < 80; k++) { var f = { x: (Game.u.rand(0, 1) * SN.g) | 0, y: (Game.u.rand(0, 1) * SN.g) | 0 }; if (!SN.s.some(function (c) { return c.x === f.x && c.y === f.y; })) { SN.f = f; return; } } }
  function snakeTick() {
    if (!SN || !PH.open || PH.view !== 'games' || V8U.game !== 'snake') { snakeStop(); return; }
    if (SN.over) return;
    SN.d = SN.nd; var h = { x: SN.s[0].x + SN.d.x, y: SN.s[0].y + SN.d.y };
    if (h.x < 0 || h.y < 0 || h.x >= SN.g || h.y >= SN.g || SN.s.some(function (c) { return c.x === h.x && c.y === h.y; })) { SN.over = true; snakePay(); snakeDraw(); return; }
    SN.s.unshift(h); if (h.x === SN.f.x && h.y === SN.f.y) { SN.score++; snakeFood(); } else SN.s.pop();
    snakeDraw();
  }
  function snakePay() {
    var hs = highScores(); if (SN.score > (hs.snake || 0)) { hs.snake = SN.score; lsS(HS_KEY, hs); }
    var pay = Math.min(150, SN.score * 5); if (pay > 0 && !SN.paid) { SN.paid = true; addMoneyU(pay); tagMoney('小遊戲'); phFlash('貪食蛇獎金 +$' + pay); }
  }
  function snakeDraw() {
    var cv = document.getElementById('v8-snake'); if (!cv || !SN) return;
    var c = cv.getContext('2d'), u = cv.width / SN.g;
    c.fillStyle = '#0a1a10'; c.fillRect(0, 0, cv.width, cv.height);
    c.fillStyle = '#ff4f6a'; c.beginPath(); c.arc((SN.f.x + .5) * u, (SN.f.y + .5) * u, u * .38, 0, 6.283); c.fill();
    SN.s.forEach(function (s, i) { c.fillStyle = i ? '#2fbf71' : '#8dff9a'; c.fillRect(s.x * u + 1, s.y * u + 1, u - 2, u - 2); });
    if (SN.over) { c.fillStyle = 'rgba(0,0,0,.6)'; c.fillRect(0, 0, cv.width, cv.height); c.fillStyle = '#fff'; c.font = '800 20px ' + FFX; c.textAlign = 'center'; c.fillText('遊戲結束', cv.width / 2, cv.height / 2 - 6); c.font = '600 13px ' + FFX; c.fillText('按 Enter 重玩 · Backspace 返回', cv.width / 2, cv.height / 2 + 18); }
    var sc = document.getElementById('v8-snake-sc'); if (sc) sc.textContent = '分數 ' + SN.score;
  }
  function memStart() {
    var sy = ['🍎', '🍋', '🍇', '🍓', '🍒', '🥝', '🍑', '🍍'], d = sy.concat(sy);
    for (var i = d.length - 1; i > 0; i--) { var j = (Game.u.rand(0, 1) * (i + 1)) | 0, t = d[i]; d[i] = d[j]; d[j] = t; }
    MEM = { c: d.map(function (s) { return { s: s, up: false, done: false }; }), first: -1, lock: false, moves: 0, paid: false };
  }
  V8APP.games = {
    html: function () {
      var hs = highScores(), h = '';
      if (V8U.game === 'snake') {
        return '<div style="text-align:center;font:800 13px ' + FFX + '"><span id="v8-snake-sc">分數 ' + (SN ? SN.score : 0) + '</span> · 最高 ' + (hs.snake || 0) + '</div><canvas id="v8-snake" class="v8-snake" width="240" height="240"></canvas><div class="ph-foot">方向鍵控制 · Enter 重玩 · Backspace 返回 · 每分 $5（最多 $150）</div>';
      }
      if (V8U.game === 'mem') {
        if (!MEM) memStart();
        h += '<div style="text-align:center;font:800 13px ' + FFX + ';margin:4px">步數 ' + MEM.moves + ' · 最少 ' + (hs.mem || '—') + '</div><div class="v8-mem">';
        MEM.c.forEach(function (c) { h += '<div class="ph-item' + (c.up || c.done ? ' up' : '') + (c.done ? ' done' : '') + '">' + (c.up || c.done ? c.s : '?') + '</div>'; });
        h += '</div>';
        if (MEM.c.every(function (c) { return c.done; })) h += pit('再玩一次', '全部配對成功！', '重玩');
        return h + '<div class="ph-foot">Backspace 返回</div>';
      }
      return pit('貪食蛇', '最高分 ' + (hs.snake || 0), '開始') + pit('記憶翻牌', '最少步數 ' + (hs.mem || '—'), '開始') + '<div class="ph-foot">小遊戲會給少量獎金</div>';
    },
    act: function (i) {
      if (V8U.game === 'snake') { snakeStart(); return; }
      if (V8U.game === 'mem') {
        if (MEM.c.every(function (c) { return c.done; })) { memStart(); rerender(); return; }
        var c = MEM.c[i]; if (!c || c.up || c.done || MEM.lock) return;
        c.up = true;
        if (MEM.first < 0) MEM.first = i;
        else {
          MEM.moves++; var a = MEM.c[MEM.first], b = c, fi = MEM.first; MEM.first = -1;
          if (a.s === b.s) {
            a.done = b.done = true; a.up = b.up = false;
            if (MEM.c.every(function (x) { return x.done; }) && !MEM.paid) { MEM.paid = true; var pay = Math.max(20, 160 - MEM.moves * 6), hs = highScores(); if (!hs.mem || MEM.moves < hs.mem) { hs.mem = MEM.moves; lsS(HS_KEY, hs); } addMoneyU(pay); tagMoney('小遊戲'); phFlash('全部配對！獎金 +$' + pay); }
          } else { MEM.lock = true; setTimeout(function () { a.up = false; b.up = false; MEM.lock = false; if (PH.open && PH.view === 'games') rerender(); }, 650); }
        }
        rerender(); return;
      }
      V8U.game = i === 0 ? 'snake' : 'mem'; PH.isel = 0; if (V8U.game === 'snake') snakeStart(); else memStart(); rerender();
    },
    after: function () { if (V8U.game === 'snake') { if (!SN || !SN.iv && !SN.over) snakeStart(); else snakeDraw(); } },
    key: function (code) {
      if (V8U.game === 'snake' && SN) {
        var m = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1], KeyA: [-1, 0], KeyD: [1, 0], KeyW: [0, -1], KeyS: [0, 1] }[code];
        if (m) { if (!(m[0] === -SN.d.x && m[1] === -SN.d.y)) SN.nd = { x: m[0], y: m[1] }; return true; }
        if (code === 'Enter' || code === 'NumpadEnter') { snakeStart(); return true; }
      }
      if ((V8U.game === 'snake' || V8U.game === 'mem') && code === 'Backspace') { snakeStop(); V8U.game = null; PH.isel = 0; rerender(); return true; }
      return false;
    }
  };

  /* ---- 背包 ---- */
  V8APP.pack = {
    html: function () {
      var sv = v8s(), h = ''; if (!sv) return '<div class="ph-empty">背包尚未就緒</div>';
      h += prow('聲望', esc(sv.repTitle()) + '（' + sv.rep() + '）');
      var l = sv.invList(); h += '<div class="ph-sec">道具（Enter 使用）</div>';
      if (!l.length) h += '<div class="ph-empty">背包是空的</div>';
      l.forEach(function (it) { h += pit(it.ic + ' ' + it.name, it.desc + ' · ×' + it.count, '使用'); });
      return h;
    },
    act: function (i) { var sv = v8s(), l = sv ? sv.invList() : [], it = l[i]; if (!it) return; var r = sv.useItem(it.id); phFlash(r.msg || ''); rerender(); }
  };

  /* ---- 聯絡人：非主線人脈 ---- */
  var V8CONTACTS = [
    ['阿武', '軍火商・快遞一把武器（價格 ×1.2）'], ['老K', '接案人・隨機給你一個委託'], ['小莉', '計程車司機・叫計程車（$60）'],
    ['林醫師', '遠距診療 $80，生命回滿'], ['眼鏡', '情報販子・在地圖標記最近的槍械行']];
  function v8ContactsHtml() { var h = '<div class="ph-sec">人脈</div>'; V8CONTACTS.forEach(function (c) { h += pit(c[0], c[1], '撥打'); }); return h; }
  function v8ContactAct(i) {
    var sv = v8s(), c = V8CONTACTS[i]; if (!c || !sv) return;
    if (i === 0) {
      var wl = weaponList().filter(function (w) { return !w.owned && w.price > 0 && w.price * 1.2 <= moneyNow(); });
      if (!wl.length) { phFlash('阿武：「你的錢不夠，或是你已經什麼都有了。」'); return; }
      var w = wl[(Game.u.rand(0, 1) * wl.length) | 0], cost = sv.adj(Math.round(w.price * 1.2));
      if (!G.player || !G.player.giveWeapon) { phFlash('阿武：「貨還沒到。」'); return; }
      if (!sv.spend(cost, 'weapon', () => G.player.giveWeapon(w.id, (w.mag || 12) * 2)))
        return phFlash('配送失敗，未扣款');
      phFlash('阿武送來了 ' + w.name + '  -$' + cost); tagMoney('武器快遞');
    } else if (i === 1) {
      var ids = ['courier', 'jog', 'garbage', 'drone', 'bodyguard', 'fishing'].filter(function (id) { var inf = G.story.getActivities().activities.filter(function (a) { return a.id === id; })[0]; return inf && inf.available; });
      if (!ids.length) { phFlash('老K：「現在沒案子。」'); return; }
      var pk = ids[(Game.u.rand(0, 1) * ids.length) | 0]; phFlash('老K：「這件交給你。」'); if (G.story.startActivity(pk)) closePhone();
    } else if (i === 2) callRide('sedan', 60, '計程車');
    else if (i === 3) { var p = P(); if (p.hp >= (p.maxHp || 100)) { phFlash('林醫師：「你很健康。」'); return; } if (!sv.spend(sv.adj(80), 'doctor')) return; G.story.healPlayer(999); phFlash('林醫師：「好多了。」  -$' + sv.adj(80)); tagMoney('診療'); }
    else if (i === 4) {
      var shops = G.story.shops || [], pp = P().pos, best = null, bd = 1e12;
      shops.forEach(function (s) { if (s.type !== 'gun') return; var d = (s.door.x - pp.x) * (s.door.x - pp.x) + (s.door.z - pp.z) * (s.door.z - pp.z); if (d < bd) { bd = d; best = s; } });
      if (best) { sv.setWaypoint(best.door.x, best.door.z, best.nameZh || '槍械行'); phFlash('眼鏡：「地圖上標好了。」'); } else phFlash('眼鏡：「查不到。」');
    }
  }
  function v8Active() { return !!(V8APP[PH.view]); }
  function v8Leave() { snakeStop(); V8U.albumView = null; V8U.game = null; V8U.stk = null; }

  function bankHtml(p) {
    var b = bankData(), h = '';
    h += '<div class="ph-card"><small>索拉拉聯邦銀行 · 虛構帳戶</small><div class="bal">$' + fmt(p.money) + '</div><small>現金 · 存款 $' + fmt(b.saving) + (b.loan ? ' · 貸款 $' + fmt(b.loan) : '') + ' · ' + esc(bankOwner()) + '</small></div>';
    h += '<div class="ph-sec">存款 / 轉帳 / 貸款（存款日利 1%）</div>';
    BANK_ACTS.forEach(function (a) { h += pit(a[0], '', '執行'); });
    h += '<div class="ph-sec">近期交易</div>';
    if (!PH.tx.length) h += '<div class="ph-empty">目前沒有交易紀錄</div>';
    for (var i = 0; i < PH.tx.length; i++) {
      var t = PH.tx[i];
      h += '<div class="ph-row2" style="display:flex;align-items:center;gap:10px;padding:7px 8px;font-size:13px"><span class="ic ' + (t.a > 0 ? 'p' : 'n') + '">' + (t.a > 0 ? '+' : '−') + '</span><div class="ci" style="flex:1"><b>' + esc(t.l) + '</b><small style="display:block;opacity:.55">' + ago(t.t) + '</small></div><em class="' + (t.a > 0 ? 'p' : 'n') + '">' + (t.a > 0 ? '+$' : '−$') + fmt(Math.abs(t.a)) + '</em></div>';
    }
    return h;
  }

  function startHUD() {
    started = true;
    showHUD();
  }
  function releaseFlightUp() {
    if (G.input?.keys) G.input.keys.ArrowUp = false;
  }

  function init(game) {
    if (inited) {
      // Reattach the live panels if the host replaced or cleared the UI root.
      // Retain their contexts, in-progress interactions and event subscriptions.
      root = uiRoot();
      if (panels.some(panel => panel.parentNode !== root)) root.replaceChildren(...panels);
      return;
    }
    G = game || Game;
    loadBest();
    buildDOM();
    buildV7Hud(el.hud);
    loadCutscenePref();
    syncCut();
    v8Keys();
    inited = true;
    syncGfx();
    hasSaveLoaded = hasSave();
    if (S().phoneOpen === undefined) S().phoneOpen = false;
    // safety net in case update() is not ticking before start
    setTimeout(function () { if (!loadDone) setLoaded(); }, 2300);

    G.on?.('vehicleExited', releaseFlightUp);
    G.on?.('vehicleEntered', releaseFlightUp);
    // capture phase: phone / start-menu keys run before main.js (Esc must not pause while the phone is open)
    window.addEventListener('keydown', e => {
      var s = S();
      if (s.cutscene || MD.name || isTextTarget(e.target) || mp.open || s.chatOpen) return; // typing: never steal keys
      if (!s.running && !started) {
        if (e.code === 'ArrowUp' || e.code === 'ArrowDown') {
          e.preventDefault();
          const visible = el.menuBtns.map((btn, i) => btn.classList.contains('hide') ? -1 : i).filter(i => i >= 0);
          const next = visible.indexOf(menuSel) + (e.code === 'ArrowDown' ? 1 : -1);
          menuSel = visible[(next + visible.length) % visible.length];
          syncMenu();
        } else if (e.code === 'Escape' && el.ctl.classList.contains('on')) el.ctl.classList.remove('on');
        return;
      }
      if (PH.open && PH.unlocked && V8APP[PH.view]?.key?.(e.code, e)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (e.code === 'ArrowUp') {
        e.preventDefault();
        const v = s.player?.vehicle;
        // Let main.js maintain the held key. A repeat must never restart input after a reset.
        if (!PH.open && v?.driver === 'player' && !v.dead && canOpenPhone() &&
            (G.vehicle?.isPlane?.(v.type) || G.vehicle?.isHeli?.(v.type)) &&
            (!e.repeat || G.input?.keys?.ArrowUp)) return;
        if (PH.open && PH.view === 'home' && PH.sel >= 3) {
          PH.sel -= 3;
          phSel();
          return;
        }
        e.stopPropagation();
        if (e.repeat) return;
        if (PH.open) closePhone();
        else if (canOpenPhone()) openPhone();
        return;
      }
      if (!PH.open) return;
      if (!['Escape', 'ArrowLeft', 'ArrowRight', 'ArrowDown', 'Enter', 'NumpadEnter', 'Backspace'].includes(e.code)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') closePhone();
      else phKey(e.code);
    }, true);

    window.addEventListener('keydown', e => {
      if (e.code === 'F3') {
        e.preventDefault();
        Game.ui.toggleStats();
      } else if (e.code === 'Escape' && mp.open && !S().running) {
        mpEscape();
      } else if (isEnter(e.code)) {
        if (S().running) {
          if (e.repeat || isTextTarget(e.target) || !chatAllowed()) return;
          e.preventDefault();
          openChat();
        } else if (!mp.open) {
          if (el.ctl.classList.contains('on')) el.ctl.classList.remove('on');
          else menuAct(menuSel);
        }
      } else if (e.code === 'KeyB' && S().running && !isTextTarget(e.target)) {
        if (netOnline() && !S().chatOpen) showScore(true);
      } else if (e.code === 'Tab') {
        e.preventDefault();
        if (S().running && !S().paused && !PH.open) showMap(true);
      }
    });
    window.addEventListener('keyup', e => {
      if (e.code === 'Tab') {
        e.preventDefault();
        showMap(false);
      }
      else if (e.code === 'KeyB') showScore(false);
    });
    window.addEventListener('blur', () => {
      showMap(false);
      showScore(false);
    });
    window.addEventListener('mousedown', e => { if (S().chatOpen && e.target !== el.chatIn) closeChat(false); }, true);
    window.addEventListener('resize', () => {
      NT.w = window.innerWidth;
      NT.h = window.innerHeight;
    });
    NT.w = window.innerWidth || 1280;
    NT.h = window.innerHeight || 720;
    netInit();

    if (G.on) {
      G.on('start', startHUD);
      function interruptMission(arrest) {
        closePhone(true);
        replay(arrest ? el.busted : el.wasted);
        if (arrest) setTimeout(() => el.busted.classList.remove('on'), 3800);
        else if (best > 0) saveBest();
        tagMoney(arrest ? '罰款' : '醫療費');
        fail(arrest ? '被警察逮捕了' : '你陣亡了');
      }
      G.on('playerDied', () => interruptMission(false));
      G.on('busted', () => interruptMission(true));
      G.on('playerRespawn', () => {
        el.wasted.classList.remove('on');
        el.busted.classList.remove('on');
        lastHp = null;
        tagMoney('醫療費');
      });
      G.on('playerHurt', hurtFlash);
      G.on('hit', d => {
        var t = d?.target, k = t && (t.hp <= 0 || t.alive === false);
        el.hit.classList.toggle('kill', !!k);
        replay(el.hit);
      });
      G.on('killFeed', d => { if (d?.text) addFeed(d.text); });
      G.on('pause', d => {
        showPause(d?.paused);
        if (d?.paused) {
          showMap(false);
          closePhone(true);
          closeChat(false);
          showScore(false);
        }
      });
      G.on('settingsChanged', () => {
        syncGfx();
        if (PH.open && PH.view === 'settings') renderApp();
      });
      G.on('copKilled', () => tagMoney('賞金'));
      G.on('shopPurchase', d => tagMoney('購物' + (d?.item ? ' — ' + d.item : '')));
      G.on('missionComplete', d => {
        if (selfEmit) return;
        tagMoney('任務酬勞' + (d?.title ? ' — ' + d.title : ''));
      });
      G.on('missionFailed', d => replayMessage(el.mfailR, d?.reason || d?.text || '', 3800, el.mfail));
      G.on('storyBanner', d => {
        if (!d || !d.title) return;
        if (/^(MISSION FAILED|任務失敗)/i.test(d.title)) return; // full-screen failed screen handles it
        var passed = /PASSED|COMPLETE|任務完成|完成|成功/i.test(d.title);
        banner(d.title, d.text || '', passed ? 4.5 : 3.2, passed ? 'passed' : '', passed ? '' : hexCol(d.color, ''));
      });
      G.on('storyDialogue', showSub);
      G.on('socialPost', d => addPost(d));
      G.on('characterSwitched', d => playWipe(d?.id || G.player?.current));
      G.on('stylePopup', v7Pop);
      G.on('activityPayout', d => tagMoney('活動 — ' + (d?.title || '')));
      G.on('interiorEnter', d => {
        const room = G.world?.interiors?.find(r => r.id === d?.id);
        banner(room?.nameZh || room?.name || '室內', '', 2.6);
      });
      G.on('gameReset', () => {
        closePhone(true);
        showMap(false);
        refreshMenu();
      });
    }
    if (S().running) startHUD();
  }

  let menuCheckT = 0;
  function update(dt) {
    if (!inited) return;
    var s = S(), rdt = s.rawDt || dt;
    updateFps(rdt);
    if (!started && !s.running) {
      loadT += rdt;
      var f = Math.min(1, loadT / 1.8), e = 1 - Math.pow(1 - f, 2);
      style(el.loadFill, 'width', (e * 100).toFixed(0) + '%');
      if (f >= 1 && !loadDone) setLoaded();
      else if (!loadDone) text(el.loadTxt, f < 0.4 ? '載入索拉拉中…' : f < 0.75 ? '生成車流中…' : '引擎暖機中…');
      menuCheckT -= rdt;
      if (menuCheckT <= 0) {
        menuCheckT = 1;
        refreshMenu();
      }
    }
    if (mp.open) mpSync();
    if (!s.running) return;
    if (!el.hud.classList.contains('on')) showHUD();
    if (el.pause.classList.contains('on') !== !!s.paused) showPause(s.paused);
    if (PH.open && (s.paused || (s.player && s.player.alive === false))) closePhone(true);
    computeHeading();

    // story missions own the objective: pause side jobs
    if (storyOn !== (storyActive() || !!s.activity)) switchObjective(!storyOn);
    if (!storyOn) {
      if (!s.paused && !s.cutscene) updateMission(dt);
      syncObjective();
    } else if (s.activity && !storyActive()) {
      const a = s.activity, target = s.objective?.pos;
      text(el.mTitle, '活動 · ' + a.title);
      html(el.steps, a.progress ? '<span class="ui-step on">' + esc(a.progress) + '</span>' : '');
      setObj(a.text || '', target && P()?.pos ? metres(dist2D(refPos(P()), target)) : '');
      const timed = typeof a.timer === 'number';
      missionTime(timed ? '剩餘 ' + Math.max(0, Math.ceil(a.timer)) + ' 秒' : '', timed && a.timer < 15);
    } else renderStoryPanel();

    updateHUD(dt);
    updateArrow();
    drawMap('mini', ctx.map, rdt);
    drawCompass();
    updateChars();
    updateWheel();
    if (!s.paused && !s.cutscene) updateSubs(rdt);
    updateInteract();
    updateRobbery();
    if (!s.paused && !s.cutscene) v8Frame(rdt);
    if (mapHeld) drawFullMap();
    updateNet(rdt);

    // phone
    if (PH.open) {
      if (!PH.unlocked) {
        PH.lockT -= rdt;
        if (PH.lockT <= 0) unlockPhone();
      }
      phClock(false);
      if (PH.view === 'map') drawPhoneMap();
      PH.refT -= rdt;
      if (PH.refT <= 0) {
        PH.refT = 0.5;
        if (PH.view === 'bank' || PH.view === 'stats' || PH.view === 'contacts' || PH.view === 'swarmgram' || ['activities', 'weather', 'radio', 'pack'].includes(PH.view)) renderApp();
      }
    }
  }
  var FADE = { el: null };
  function fade(mid, done) {
    if (!FADE.el) { var f = document.createElement('div'); f.style.cssText = 'position:fixed;left:0;top:0;right:0;bottom:0;background:#000;opacity:0;pointer-events:none;z-index:9500;transition:opacity .22s'; (root || document.body).appendChild(f); FADE.el = f; }
    var o = FADE.el; o.style.transition = 'opacity .22s'; o.style.opacity = '1';
    setTimeout(function () {
      try { if (mid) mid(); } catch (e) { if (window.console) console.error('[ui fade]', e); }
      setTimeout(function () {
        o.style.transition = 'opacity .35s'; o.style.opacity = '0';
        setTimeout(function () { if (done) { try { done(); } catch (e) { } } }, 360);
      }, 140);
    }, 240);
  }
  Game.ui = {
    fade: fade,
    openWardrobe: function (shop) { return openTryOn(shop, { ownedOnly: true, wardrobe: true }); },
    openTryOn: openTryOn, openGunShop: openGunShop, openStore: openStore, openCasino: openCasino, openInventory: openInventory, openMenu: openMenu,
    takePhoto: takePhoto, props: function () { return V8U.props; }, showBubble: showBubble, isModalOpen: function () { return !!MD.name; }, closeModal: mdClose,
    banner, mission,
    killFeed: addFeed,
    toggleStats: () => {
      fpsOn = !fpsOn;
      if (el.fps) el.fps.classList.toggle('on', fpsOn);
    },
    openPhone: () => { if (canOpenPhone()) openPhone(); },
    closePhone: () => closePhone(),
    isPhoneOpen: () => PH.open,
    addPost: d => addPost(d),
    invalidateMap() {
      Object.assign(TER, { cv: null, tries: 0, failAt: 0 });
      radarState.length = 0;
    }
  };
  Game.modules.ui = { init, update };
})();
