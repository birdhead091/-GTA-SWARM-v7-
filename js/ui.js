/* js/ui.js */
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
    ['F', '上車 / 下車'], ['G', '互動（商店、安全屋存檔、搶劫）'], ['C', '切換角色'], ['↑', '手機'],
    ['N', '切換電台'], ['M', '音樂靜音'], ['T', '快轉時間（單人）'], ['TAB', '按住：看地圖'], ['ESC / P', '暫停'],
    ['F3', '效能數據'], ['F4', '畫質切換'], ['H', '按喇叭'], ['Q / Z', '方向燈（駕駛時）'],
    ['ENTER', '聊天（連線時）'], ['B', '按住：計分板（連線時）']];
  let storyOn = false, selfEmit = false;
  const FF = ',"Microsoft JhengHei","PingFang TC","Noto Sans TC",sans-serif';
  const WPN_ZH = { fists: '拳頭', fist: '拳頭', pistol: '手槍', smg: '衝鋒槍', shotgun: '霰彈槍', vehicle: '撞擊', explosion: '爆炸' };
  const VEH_ZH = { sedan: '轎車', sports: '跑車', suv: '休旅車', truck: '卡車', police: '警車', muscle: '肌肉車', van: '廂型車', bike: '重機', motorcycle: '重機', boat: '快艇', convertible: '敞篷車' };
  const { clamp, pick } = Game.u;
  const { makeCanvas, makeBeacon } = Game.gfx;
  const { zoneAt, isWater } = Game.wq;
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
  const esc = t => String(t ?? '').replace(/[&<>"]/g, c => escapes[c]);
  function replay(node, name = 'on') {
    node.classList.remove(name);
    void node.offsetWidth;
    node.classList.add(name);
  }

  function $(tag, id, cls, parent, html) {
    var e = document.createElement(tag);
    if (id) e.id = id;
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    if (parent) parent.appendChild(e);
    return e;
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
    { n: 'Sunset Beach', x: 240, z: 0 }, { n: 'Dockside Industrial', x: 0, z: -220 }, { n: 'Highland Park', x: 0, z: 220 },
    { n: 'Old Town', x: -220, z: 0 }, { n: 'Downtown', x: 0, z: 0 }, { n: 'Eastside Heights', x: 150, z: 0 }, { n: 'Riverside', x: -130, z: 0 }
  ];
  const DIST_CN = { 'Sunset Beach': '日落海灘', 'Dockside Industrial': '碼頭工業區', 'Highland Park': '高地公園', 'Old Town': '舊城區',
    'Downtown': '市中心', 'Eastside Heights': '東城高地', 'Riverside': '河畔區' };
  const FALLZ = {};
  DIST.forEach(d => { FALLZ[d.n] = { name: d.n, nameZh: DIST_CN[d.n] }; });
  const Z_WATER = { name: 'Open Water', nameZh: '開放水域' }, Z_NONE = { name: 'Solara', nameZh: '索拉拉州' };
  const worldHalf = () => (G.world?.size || 600) / 2;
  function districtAt(x, z) {
    var h = worldHalf(), k = h / 300; // legacy layout scaled to the world size
    if (x >= 215 * k) return DIST[0].n;
    if (z <= -130 * k) return DIST[1].n;
    if (z >= 130 * k) return DIST[2].n;
    if (x <= -130 * k) return DIST[3].n;
    if (Math.abs(x) < 80 * k && Math.abs(z) < 80 * k) return DIST[4].n;
    return x > 0 ? DIST[5].n : DIST[6].n;
  }
  function rawZone(x, z) {
    const zones = G.world?.zones;
    if (typeof G.world?.zoneAt !== 'function') {
      return zones?.find(q => q && x >= q.minX && x <= q.maxX && z >= q.minZ && z <= q.maxZ);
    }
    const zone = zoneAt(x, z);
    return typeof zone === 'string' ? zones?.find(q => q && (q.id === zone || q.name === zone)) : zone;
  }
  const isWaterAt = (x, z) => G.world?.isWater ? isWater(x, z) : x > worldHalf() * 0.967;
  function zoneInfo(x, z) {
    const zone = rawZone(x, z);
    if (zone?.name || zone?.id) return zone;
    if (G.world?.zones?.length) return isWaterAt(x, z) ? Z_WATER : Z_NONE;
    return FALLZ[districtAt(x, z)];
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
  function hasSave() {
    try { return !!(G.story?.hasSave?.() ?? lsGet('gtaswarm.save')); }
    catch { return !!lsGet('gtaswarm.save'); }
  }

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
            <button class="ui-mbtn" data-ref="contBtn">繼續遊戲</button>
            <button class="ui-mbtn" data-ref="newBtn">新遊戲</button>
            <button class="ui-mbtn" data-ref="mpBtn">多人連線</button>
            <button class="ui-mbtn ghost" data-ref="ctlBtn">操作說明</button>
          </div>
          <div id="ui-mp" data-ref="mpPanel">
            <div class="mp-title">多人連線</div>
            <div id="ui-mp-main" class="mp-view" data-ref="mpMain">
              <label class="mp-lbl">你的名字</label>
              <input id="ui-mp-name" class="mp-in" data-ref="mpName" type="text" maxlength="16" autocomplete="off" spellcheck="false">
              <div class="mp-row">
                <button id="ui-mp-host" class="ui-mbtn mp-btn big" data-ref="mpHost">建立房間</button>
                <button id="ui-mp-joinbtn" class="ui-mbtn mp-btn big alt" data-ref="mpJoinBtn">加入房間</button>
              </div>
              <div id="ui-mp-joinbox" class="mp-joinbox" data-ref="mpJoinBox" style="display:none">
                <label class="mp-lbl">輸入朋友給你的 5 碼房號</label>
                <input id="ui-mp-codein" class="mp-in mp-codein" data-ref="mpCodeIn" type="text" maxlength="5" autocomplete="off" spellcheck="false" placeholder="K7QX2" autocapitalize="characters">
                <div class="mp-row">
                  <button id="ui-mp-joingo" class="ui-mbtn mp-btn" data-ref="mpJoinGo">加入</button>
                  <button id="ui-mp-joinno" class="ui-mbtn mp-btn ghost" data-ref="mpJoinNo">返回</button>
                </div>
              </div>
              <details id="ui-mp-adv" class="mp-adv" data-ref="mpAdv">
                <summary>進階：連到伺服器</summary>
                <div class="mp-hint">給有自己架設 server.js 的玩家使用，一般情況請直接建立或加入房間。</div>
                <label class="mp-lbl">伺服器位址</label>
                <input id="ui-mp-server" class="mp-in" data-ref="mpSrv" type="text" maxlength="200" autocomplete="off" spellcheck="false">
                <button id="ui-mp-connect" class="ui-mbtn mp-btn" data-ref="mpGo">連線</button>
              </details>
              <button id="ui-mp-back" class="ui-mbtn mp-btn ghost mp-cancel" data-ref="mpBack">返回</button>
            </div>
            <div id="ui-mp-hosted" class="mp-view" data-ref="mpHosted" style="display:none">
              <label class="mp-lbl">你的房號</label>
              <div id="ui-mp-code" class="mp-code" data-ref="mpCodeBig">-----</div>
              <button id="ui-mp-copy" class="ui-mbtn mp-btn" data-ref="mpCopy">複製房號</button>
              <div class="mp-note">請把房號傳給朋友；房主請讓這個分頁保持在前景（不要縮小或切到別的分頁）</div>
              <div class="mp-count" data-ref="mpCount"></div>
              <div class="mp-row">
                <button id="ui-mp-start" class="ui-mbtn mp-btn big" data-ref="mpStart">開始遊戲</button>
                <button id="ui-mp-close" class="ui-mbtn mp-btn ghost" data-ref="mpClose">關閉房間</button>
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
          <div><kbd>F</kbd> 上/下車 &middot; <kbd>左鍵</kbd>/<kbd>E</kbd> 開槍 &middot; <kbd>右鍵</kbd> 瞄準 &middot; <kbd>R</kbd> 換彈</div>
          <div><kbd>1-4</kbd> 武器 &middot; <kbd>按住Q</kbd> 輪盤 &middot; <kbd>G</kbd> 互動</div>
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
        <div id="ui-adist"></div>
        <div id="ui-cross"></div>
        <div id="ui-hit"></div>
        <div id="ui-prompt">按 <b>F</b> 上車</div>
        <div id="ui-iprompt"></div>
        <div id="ui-rob">
          <div class="lbl" data-ref="robLbl">搶劫</div>
          <div class="bar"><div class="fill" data-ref="robFill"></div></div>
        </div>
        <div id="ui-subs"></div>
        <div id="ui-banner"></div>
        <div id="ui-radio"></div>
        <div id="ui-feed"></div>
        <div id="ui-toasts"></div>
        <div id="ui-fps"></div>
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
          <div><b style="background:#ff4fa3">L</b>露娜的任務</div>
          <div><b style="background:#4fa3ff">J</b>傑斯的任務</div>
          <div><b style="background:#4be3a0">S</b>商店</div>
          <div><b style="background:#ff5a5a">A</b>槍械行</div>
          <div><b style="background:#c77dff">C</b>服飾店</div>
          <div><b style="background:#fff">H</b>安全屋</div>
          <div><i style="background:#ff2a2a"></i>警察</div>
          <div><i class="srch"></i>警方搜索區</div>
        </div>
      </div>
      <div id="ui-pause">
        <div class="ui-pbox">
          <h2>暫停</h2>
          <button class="ui-pbtn" data-ref="resumeBtn">繼續遊戲</button>
          <button class="ui-pbtn alt" data-ref="gfxBtn">畫質：高</button>
          <div class="ui-pnote" data-ref="pnote">暫停只影響你自己（連線中）</div>
          <div id="ui-proom" class="ui-proom" data-ref="pRoom">
            <span class="pr-l">房號</span>
            <b id="ui-proom-code" class="pr-c" data-ref="pRoomCode"></b>
            <button class="pr-b" data-ref="pCopy">複製房號</button>
            <div class="pr-n" data-ref="pRoomNote"></div>
          </div>
          <button class="ui-pbtn alt" data-ref="discBtn">中斷連線</button>
          <button class="ui-pbtn red" data-ref="restartBtn">重新開始</button>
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
    el.menuBtns.forEach((button, i) => {
      button.addEventListener('click', () => menuAct(i));
      button.addEventListener('mouseenter', () => {
        menuSel = i;
        syncMenu();
      });
    });
    const clicks = {
      ctl: () => el.ctl.classList.remove('on'), resumeBtn: resume, gfxBtn: toggleQuality,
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

  function toggleQuality() {
    var q = (G.settings && G.settings.quality === 'high') ? 'low' : 'high';
    if (G.setQuality) G.setQuality(q);
    else if (G.settings) G.settings.quality = q;
    syncGfx();
  }
  function syncGfx() {
    var q = (G.settings && G.settings.quality) || 'high';
    if (el.gfxBtn) text(el.gfxBtn, '畫質：' + (q === 'high' ? '高' : '低'));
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
    var sv = hasSave();
    toggle(el.contBtn, 'hide', !sv);
    if (!sv && menuSel === 0) menuSel = 1;
    syncMenu();
  }
  const syncMenu = () => el.menuBtns.forEach((button, i) => toggle(button, 'sel', i === menuSel));
  function menuAct(i) {
    if (started) return;
    if (i === 3) {
      el.ctl.classList.toggle('on');
      return;
    }
    if (i === 2) {
      openMp();
      return;
    }
    if (i === 1) { // 新遊戲
      var st = G.story;
      if (st && typeof st.reset === 'function') { try { st.reset(); } catch {} }
      var p = P();
      if (p && hasSaveLoaded) {
        p.money = 0;
        lastMoney = null;
      }
      try { localStorage.removeItem('gtaswarm.save'); } catch {}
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
    if (el.start) {
      el.start.classList.add('is-hidden');
      el.start.style.display = 'none';
    }
    if (el.hud) el.hud.classList.add('on');
  }

  function banner(title, sub, secs, cls, color) {
    html(el.banner, title + (sub ? '<small>' + sub + '</small>' : ''));
    el.banner.className = (cls || '');
    style(el.banner, 'color', color || '');
    void el.banner.offsetWidth;
    el.banner.classList.add('on');
    bannerT = secs || 3;
  }

  // heading
  function computeHeading() {
    var p = P(), cam = G.camera, fx = 0, fz = -1;
    if (cam?.getWorldDirection && window.THREE) {
      var v = computeHeading._v || (computeHeading._v = new THREE.Vector3());
      cam.getWorldDirection(v);
      var l = Math.sqrt(v.x * v.x + v.z * v.z);
      if (l > 0.001) {
        fx = v.x / l;
        fz = v.z / l;
      }
    } else if (p) {
      fx = -Math.sin(p.yaw || 0);
      fz = -Math.cos(p.yaw || 0);
    }
    H.fx = fx;
    H.fz = fz;
    H.theta = -Math.PI / 2 - Math.atan2(fz, fx);
    var b = Math.atan2(fx, -fz) * 180 / Math.PI;
    if (b < 0) b += 360;
    H.bearing = b;
  }

  // Side jobs (v2 missions)
  function pickWaypoint() {
    var p = P(), ppos = p?.pos, pt = null, tries = 0;
    while (tries++ < 12) {
      if (G.world && G.world.randomRoadPoint) pt = G.world.randomRoadPoint();
      else pt = FALLBACK_WP[(Math.random() * FALLBACK_WP.length) | 0];
      if (!pt) continue;
      if (!ppos) break;
      var dx = pt.x - ppos.x, dz = pt.z - ppos.z;
      if (dx * dx + dz * dz > 100 * 100 && dx * dx + dz * dz < 420 * 420) break;
    }
    if (!pt) pt = FALLBACK_WP[mission.n % FALLBACK_WP.length];
    return { x: pt.x, z: pt.z };
  }

  function createSideBeacon() {
    if (!window.THREE || !G.scene) return null;
    const group = makeBeacon(0xffd23c, 90, 2.2);
    // Side jobs have a wider landing ring and a different cylinder tessellation.
    const { beam, core, ring } = group.userData;
    beam.geometry.dispose();
    beam.geometry = new THREE.CylinderGeometry(2.2, 2.2, 90, 20, 1, true);
    core.geometry.dispose();
    core.geometry = new THREE.CylinderGeometry(0.5, 0.5, 90, 8, 1, true);
    ring.geometry.dispose();
    ring.geometry = new THREE.RingGeometry(6, 8, 40);
    ring.position.y = 0.2;
    beam.material.opacity = 0.35;
    core.material.opacity = ring.material.opacity = 0.6;
    G.scene.add(group);
    return group;
  }

  let arrowGeo = null;
  function addMarker(obj, color, height) {
    if (!window.THREE || !G.scene) {
      mission.markers.push({ obj: obj, g: null });
      return;
    }
    if (!arrowGeo) arrowGeo = new THREE.ConeGeometry(0.7, 1.6, 4);
    var cone = new THREE.Mesh(arrowGeo, new THREE.MeshBasicMaterial({ color: color, fog: false }));
    cone.rotation.x = Math.PI;
    var g = new THREE.Group();
    g.add(cone);
    G.scene.add(g);
    mission.markers.push({ obj: obj, g: g, h: height || 3.2 });
  }
  function clearMarkers() {
    for (var i = 0; i < mission.markers.length; i++) {
      var m = mission.markers[i];
      if (m.g) {
        if (G.scene) G.scene.remove(m.g);
        m.g.children[0].material.dispose();
      }
    }
    mission.markers.length = 0;
  }
  function beamColor(hex) {
    var b = mission.beam;
    if (!b) return;
    var ms = b.userData.mats;
    for (var i = 0; i < ms.length; i++) ms[i].color.setHex(hex);
  }
  function showBeam(on) { if (mission.beam) mission.beam.visible = !!on; }
  function placeBeam() {
    if (!mission.beam) mission.beam = createSideBeacon();
    if (mission.beam) {
      mission.beam.position.set(mission.pos.x, 0, mission.pos.z);
      mission.beam.visible = true;
    }
  }

  function colorName(v) {
    var col = null;
    try {
      if (v.mesh && v.mesh.traverse) v.mesh.traverse(o => {
        if (col || !o.isMesh) return;
        var m = Array.isArray(o.material) ? o.material[0] : o.material;
        if (m?.color && !m.transparent) {
          var hsl = { h: 0, s: 0, l: 0 };
          m.color.getHSL(hsl);
          if (hsl.l > 0.12 && !(hsl.l < 0.3 && hsl.s < 0.1)) col = hsl;
        }
      });
    } catch {}
    if (!col) return '';
    if (col.s < 0.15) return col.l > 0.75 ? '白色' : '銀色';
    var h = col.h * 360;
    if (h < 15 || h >= 340) return '紅色';
    if (h < 45) return col.l < 0.4 ? '棕色' : '橘色';
    if (h < 70) return '黃色';
    if (h < 160) return '綠色';
    if (h < 200) return '青綠色';
    if (h < 255) return '藍色';
    if (h < 300) return '紫色';
    return '粉紅色';
  }

  let CIRC = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩'], chipKey = '';
  function renderChips(labels, idx) {
    var key = labels.join('|') + '#' + idx;
    if (key === chipKey) return;
    chipKey = key;
    var h = '';
    for (var i = 0; i < labels.length; i++) {
      var c = 'ui-step' + (i < idx ? ' ok' : (i === idx ? ' on' + (labels.length > 1 && i === labels.length - 1 ? ' drop' : '') : ''));
      h += '<span class="' + c + '">' + (CIRC[i] || '') + ' ' + labels[i] + '</span>';
    }
    html(el.steps, h);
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
    placeBeam();
    beamColor(color);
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
          if (!v?.pos || v.dead || v.isCop || v.driver === 'player' || v.type === 'police' || v.type === 'boat') return false;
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
          const j = Math.floor(Math.random() * (i + 1));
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
    showBeam(false);
    Object.assign(mission, {
      type, stage: 0, state: 'active', active: true, targets: [], veh: null, acc: 0,
      tries: 0, t: 0, par: 0, kills: 0, need: 0
    });
    jobs[type].start(P()?.pos);
  }
  function waitForJob(wait) {
    clearMarkers();
    showBeam(false);
    Object.assign(mission, { active: false, state: 'wait', wait });
  }
  function startMission() {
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
    for (var i = 0; i < mission.markers.length; i++) {
      var mk = mission.markers[i], o = mk.obj;
      if (!mk.g) continue;
      var dead = !o || o.dead || o.alive === false || o.state === 'dead';
      mk.g.visible = !dead && !(type === 'steal' && p.vehicle === o);
      if (o?.pos) mk.g.position.set(o.pos.x, (o.pos.y || 0) + (mk.h || 3) + Math.sin(mission.t * 4 + i) * 0.35, o.pos.z);
      mk.g.rotation.y += dt * 2.5;
    }

    jobs[type].update(p, ref, dt);
    if (!mission.active) return;
    const labels = jobs[mission.type].labels, late = mission.t > mission.par;
    renderChips(labels, labels.length > 1 ? mission.stage : 0);
    const bonus = late ? '已超時，無時間加成' : '準時完成有加成（' + Math.ceil(mission.par - mission.t) + ' 秒內）';
    missionTime('用時 ' + Math.floor(mission.t) + ' 秒　' + bonus, late);
  }

  // Story mode: pause side jobs, render Game.state.mission
  function suspendSide() {
    waitForJob(1e9);
    if (objOwned && S().objective === objRef) S().objective = null;
    objOwned = false;
    chipKey = storyKey = '';
    toggle(el.mPanel, 'story', true);
  }
  function resumeSide() {
    waitForJob(6);
    chipKey = storyKey = '';
    text(el.mTitle, '支線任務');
    style(el.mTitle, 'color', '');
    toggle(el.mPanel, 'story', false);
    setObj('下一個支線即將開始…');
    text(el.mTime, '');
    html(el.steps, '');
  }
  let storyKey = '';
  function renderStoryPanel() {
    const { mission: m, objective, player } = S(), steps = m?.steps || [], cur = m?.current | 0;
    const title = m?.title || '主線任務';
    let key = title + '#' + cur;
    for (const step of steps) key += '|' + (step?.done ? '1' : '0') + step?.label;
    if (key !== storyKey) {
      storyKey = key;
      text(el.mTitle, '主線 · ' + title);
      const from = Math.max(0, Math.min(cur - 1, steps.length - 4));
      let chips = '';
      for (let i = from; i < Math.min(steps.length, from + 4); i++) {
        const step = steps[i] || {}, cls = step.done ? ' ok' : i === cur ? ' on' : '';
        const number = step.done ? '✓' : CIRC[i] || (i + 1);
        chips += `<span class="ui-step${cls}">${number} ${esc(step.label || '')}</span>`;
      }
      html(el.steps, chips);
    }
    const dist = objective?.pos && player?.pos ? metres(dist2D(refPos(player), objective.pos)) : '';
    setObj(m?.info || steps[cur]?.label || objective?.label || '', dist);
    const time = m?.timer ?? m?.timeLeft, timed = typeof time === 'number';
    missionTime(timed ? '剩餘 ' + Math.max(0, Math.ceil(time)) + ' 秒' : '', timed && time < 15);
  }

  let objRef, objOwned = false;
  function syncObjective() {
    const pos = mission.active && objectivePos();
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

  function objectivePos() {
    if (storyOn) return S().objective?.pos || null;
    if (!mission.active) return null;
    if (mission.type === 'steal' && mission.stage === 0 && mission.veh && mission.veh.pos) return mission.veh.pos;
    if (mission.type === 'elim') {
      var p = P(), best = null, bd = 1e9;
      for (var i = 0; i < mission.targets.length; i++) {
        var t = mission.targets[i];
        if (!t || !t.pos || t.alive === false || t.state === 'dead') continue;
        var d = dist2D(t.pos, p.pos);
        if (d < bd) {
          bd = d;
          best = t.pos;
        }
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
    var i, j, idx, x, z, col;
    for (j = 0; j < N; j++) {
      z = -ext + (j + 0.5) * step;
      for (i = 0; i < N; i++) {
        x = -ext + (i + 0.5) * step;
        idx = j * N + i;
        var wt = isWaterAt(x, z);
        water[idx] = wt ? 1 : 0;
        if (!wt) {
          var zn = hasZones ? rawZone(x, z) : null;
          ztype[idx] = zn ? (zn.type || 'city') : null;
        }
      }
    }
    for (j = 0; j < N; j++) for (i = 0; i < N; i++) {
      idx = j * N + i;
      x = -ext + (i + 0.5) * step;
      z = -ext + (j + 0.5) * step;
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
      d[idx * 4] = col[0];
      d[idx * 4 + 1] = col[1];
      d[idx * 4 + 2] = col[2];
      d[idx * 4 + 3] = 255;
    }
    sc.putImageData(img, 0, 0);
    const { canvas: big, ctx: c } = makeCanvas(TC, TC);
    c.imageSmoothingEnabled = true;
    c.drawImage(small, 0, 0, TC, TC);
    var k = TC / (2 * ext);
    c.setTransform(k, 0, 0, k, ext * k, ext * k);
    if (w.colliders) {
      c.fillStyle = '#585e70';
      for (i = 0; i < w.colliders.length; i++) {
        var b = w.colliders[i];
        if (!b) continue;
        var bw = b.maxX - b.minX, bh = b.maxZ - b.minZ;
        if (bw > 120 || bh > 120) continue; // skip invisible world-bound walls
        c.fillRect(b.minX, b.minZ, bw, bh);
      }
    }
    if (w.roads) {
      c.lineJoin = 'round';
      c.lineCap = 'round';
      var st = [['#d9d2b8', 11], ['#707078', 8]];
      for (var s = 0; s < 2; s++) {
        c.strokeStyle = st[s][0];
        c.lineWidth = st[s][1];
        for (var r = 0; r < w.roads.length; r++) {
          var rd = w.roads[r];
          if (!rd || rd.length < 2) continue;
          c.beginPath();
          c.moveTo(rd[0].x, rd[0].z);
          for (var q = 1; q < rd.length; q++) c.lineTo(rd[q].x, rd[q].z);
          if (rd.closed !== false) c.closePath();
          c.stroke();
        }
      }
    }
    Object.assign(TER, { cv: big, ext, half, world: w, size: w.size || 600 });
    return true;
  }
  function terrain() {
    var w = G.world;
    if (!w) return null;
    if (TER.cv && TER.world === w && TER.size === (w.size || 600)) return TER.cv;
    if (!w.roads && TER.tries++ < 120) return null;
    if (TER.failAt && nowMs() - TER.failAt < 5000) return TER.cv;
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
  const SHOP_L = { convenience: 'S', gas: 'S', gun: 'A', clothes: 'C', bank: '$' };
  const SHOP_C = { convenience: '#4be3a0', gas: '#ffb347', gun: '#ff5a5a', clothes: '#c77dff', bank: '#5ad1ff' };
  const SAFE_C = { lucia: '#ff4fa3', jason: '#4fa3ff', both: '#ffffff' };
  const hasPlace = b => b?.type === 'shop' || b?.type === 'safehouse';
  function visitBlips(visit) {
    const list = S().blips || empty;
    if (!list.some(hasPlace)) {
      for (const b of G.world?.shops || empty) {
        const pos = b?.door || b?.counter;
        if (pos) visit(pos.x, pos.z, SHOP_L[b.type] || 'S', SHOP_C[b.type] || '#4be3a0', false);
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
    c.fill(pathFor(path));
    c.stroke(pathFor(path));
    c.restore();
  }
  const arrowPaths = {
    mini: 'M0 -8L6 7L0 3L-6 7Z', full: 'M0 -12L9 10L0 5L-9 10Z',
    phone: 'M0 -9L7 8L0 4L-7 8Z', edge: 'M7 0L-5 6L-5 -6Z'
  };
  function zoneLabels(c, ext, k) {
    const zones = G.world?.zones, named = zones?.length, scale = worldHalf() / 300;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineWidth = 4;
    c.strokeStyle = 'rgba(0,0,0,.6)';
    c.font = '900 ' + (named ? 20 : 18) + 'px "Microsoft JhengHei","PingFang TC","Noto Sans TC",Arial';
    c.fillStyle = named ? 'rgba(255,255,255,.92)' : 'rgba(255,255,255,.85)';
    for (const z of named ? zones : DIST) {
      if (!z || (named && z.minX == null)) continue;
      const x = ((named ? (z.minX + z.maxX) / 2 : z.x * scale) + ext) * k;
      const y = ((named ? (z.minZ + z.maxZ) / 2 : z.z * scale) + ext) * k;
      const label = named ? zoneZh(z) : DIST_CN[z.n];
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
  const radarState = [];
  function radarChanged(p, base, op, flash, targets) {
    const s = S(), limit = (MAP_R + 6) / MS;
    let index = 0, dirty = false;
    function track(value) {
      if (radarState[index] !== value) dirty = true;
      radarState[index++] = value;
    }
    track(base);
    track(worldHalf());
    track(p.pos.x);
    track(p.pos.z);
    track(H.theta);
    track(MS);
    track(op?.x);
    track(op?.z);
    for (const layer of radarLayers) {
      const points = layer.points || (layer.points = []);
      let count = 0;
      for (const o of s[layer.list] || []) {
        const q = o?.pos;
        if (!q || Math.abs(q.x - p.pos.x) > limit || Math.abs(q.z - p.pos.z) > limit) continue;
        if (layer.show && !layer.show(o, p)) continue;
        if (points[count] !== q.x || points[count + 1] !== q.z) dirty = true;
        points[count++] = q.x;
        points[count++] = q.z;
      }
      if (points.length !== count) dirty = true;
      points.length = count;
      if (count && !layer.color) track(flash);
    }
    for (const t of targets) if (living(t)) {
      track(t.pos.x);
      track(t.pos.z);
    }
    track(s.blips?.length);
    visitBlips((x, z, label, color, important) => {
      track(x);
      track(z);
      track(label);
      track(color);
      track(important);
      if (important) dirty = true;
    });
    // Include disappearing overlays so the last frame is cleared as well.
    track(s.search?.r > 0);
    if (netOnline()) {
      const players = netPlayers(), me = myId();
      for (const id in players) {
        const q = players[id];
        if (!q?.pos || (me != null && q.id === me)) continue;
        track(q.id ?? id);
        track(q.pos.x);
        track(q.pos.z);
        track(q.name);
        track(q.an === 5 || (q.hp != null && q.hp <= 0));
      }
    }
    if (index !== radarState.length) dirty = true;
    radarState.length = index;
    return dirty || s.search?.r > 0;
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
    const theta = mini ? H.theta : 0, op = objectivePos(), flash = (nowMs() / 220 | 0) % 2;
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
    c.lineWidth = 1.5;
    c.lineJoin = 'round';
    c.fillStyle = '#f2f2f2';
    c.strokeStyle = '#000';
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
  const WW = { open: false, key: '' };
  const DEF_WEAPONS = [{ id: 'fists', name: '拳頭', clip: 0, max: 0 }, { id: 'pistol', name: '手槍', clip: 12, max: 12 },
    { id: 'smg', name: '衝鋒槍', clip: 30, max: 30 }, { id: 'shotgun', name: '霰彈槍', clip: 6, max: 6 }];
  const ammoStr = w => !w ? '' : w.melee || !w.max ? '∞' : (w.clip | 0) + ' / ' + (w.max | 0);
  function updateWheel() {
    var ww = S().weaponWheel, open = !!(ww?.open) && !PH.open;
    if (open !== WW.open) {
      WW.open = open;
      el.wheel.classList.toggle('on', open);
      WW.key = '';
    }
    if (!open) return;
    var ws = (G.player && G.player.weapons && G.player.weapons.length) ? G.player.weapons : DEF_WEAPONS;
    var hov = typeof ww.hover === 'number' ? ww.hover : -1, cur = G.player && G.player.weapon ? G.player.weapon.id : '';
    var key = hov + '|' + cur + '|' + ws.length;
    for (var i = 0; i < ws.length; i++) key += '|' + (ws[i].clip | 0);
    if (key === WW.key) return;
    WW.key = key;
    drawWheel(ws, hov, cur);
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
  let chipEls = null, chipCur = null;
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
    var pl = G.player, list = pl?.characters;
    style(el.chars, 'display', list?.length ? '' : 'none');
    if (!list?.length) return;
    if (!chipEls) {
      chipEls = {};
      el.chars.innerHTML = '';
      for (var i = 0; i < list.length; i++) {
        var ch = list[i], d = charDef(ch.id, ch.name);
        var chip = $('div', null, 'ui-chip', el.chars);
        const portrait = makeCanvas(104, 104);
        chip.appendChild(portrait.canvas);
        drawPortrait(portrait.ctx, ch.id, d.col);
        $('div', null, 'nm', chip, esc(d.zh || ch.name || d.name));
        chip.style.setProperty('--cc', d.col);
        chipEls[ch.id] = chip;
      }
      $('div', null, 'ui-chipkey', el.chars, '<kbd>C</kbd> 切換');
    }
    var cur = pl.current;
    if (cur !== chipCur) {
      chipCur = cur;
      for (var k in chipEls) chipEls[k].classList.toggle('on', k === cur);
    }
    var lock = S().story && S().story.lockSwitch, wl = P() && (P().wanted | 0);
    toggle(el.chars, 'locked', !!lock || wl > 0);
  }
  function playWipe(id) {
    var pl = G.player, nm = '';
    if (pl?.characters) for (var i = 0; i < pl.characters.length; i++) if (pl.characters[i].id === id) nm = pl.characters[i].name;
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
    html(el.subs, (sp ? '<b style="color:' + col + '">' + esc(sp) + '：</b> ' : '') + esc(tx));
    el.subs.classList.add('on');
    SUB.t = d.duration || (d.until && S().time != null ? Math.max(1, d.until - S().time) : 0) || Math.max(2.6, 1.2 + String(tx).length * 0.055);
  }
  function updateSubs(rdt) {
    var sd = S().storyDialogue;
    if (sd && (sd !== SUB.obj || sd.text !== SUB.txt)) {
      SUB.obj = sd;
      SUB.txt = sd.text;
      showSub(sd);
    }
    else if (!sd && SUB.obj) {
      SUB.obj = null;
      SUB.txt = '';
    }
    if (SUB.t > 0) {
      SUB.t -= rdt;
      if (SUB.t <= 0) el.subs.classList.remove('on');
    }
  }
  let ipKey = null;
  function updateInteract() {
    var s = S(), ip = s.interactPrompt, txt = null, key = 'G';
    if (typeof ip === 'string') txt = ip;
    else if (ip && typeof ip === 'object') {
      txt = ip.text || ip.label || null;
      if (ip.key) key = ip.key;
    }
    if (PH.open || (P() && P().alive === false)) txt = null;
    var k = txt ? key + '|' + txt : '';
    if (k === ipKey) return;
    ipKey = k;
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
    var r = S().robbery;
    display(el.rob, r && r.active !== false);
    if (!r || r.active === false) return;
    var prog = r.progress != null ? r.progress : (r.duration ? (r.t || 0) / r.duration : 0);
    var aiming = r.phase && r.phase !== 'bag';
    if (aiming && r.aim != null && r.progress === 0) prog = Math.max(0, Math.min(1, 1 - r.aim / 3));
    prog = Math.max(0, Math.min(1, prog || 0));
    style(el.robFill, 'width', (prog * 100).toFixed(1) + '%');
    toggle(el.rob, 'aim', aiming);
    var lbl = (aiming ? '威嚇店員' : '裝錢中') + (r.shop ? '  —  ' + shopZh(r.shop) : '');
    text(el.robLbl, lbl);
  }
  function shopZh(nm) {
    var t = String(nm == null ? '' : nm), w = G.world, L = (w?.shops) || [];
    for (var i = 0; i < L.length; i++) {
      var sh = L[i];
      if (sh?.nameZh && (t === sh.id || (sh.name && t.indexOf(sh.name) === 0))) return sh.nameZh;
    }
    return t;
  }
  function showMissionFailed(reason) {
    text(el.mfailR, reason || '');
    replay(el.mfail);
    clearTimeout(showMissionFailed._t);
    showMissionFailed._t = setTimeout(function () { el.mfail.classList.remove('on'); }, 3800);
  }

  // Phone
  const PH = { open: false, view: 'home', sel: 0, isel: 0, lockT: 0, unlocked: false, feed: [], unread: 0, tx: [], refT: 0,
    musicMuted: false, lastHtml: '', calling: false, hintHidden: false };
  const ICON = {
    map: '<svg viewBox="0 0 24 24"><path d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 9.6A2.6 2.6 0 1 1 12 6.4a2.6 2.6 0 0 1 0 5.2z" fill="#fff"/></svg>',
    contacts: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4.2" fill="#fff"/><path d="M3.5 21.5c0-4.6 3.8-7.4 8.5-7.4s8.5 2.8 8.5 7.4z" fill="#fff"/></svg>',
    swarmgram: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="5.5" fill="none" stroke="#fff" stroke-width="2.2"/><circle cx="12" cy="12" r="4.2" fill="none" stroke="#fff" stroke-width="2.2"/><circle cx="17.4" cy="6.6" r="1.3" fill="#fff"/></svg>',
    bank: '<svg viewBox="0 0 24 24"><path d="M12 2 2 7.2V9h20V7.2zM4 10.5h3v7.5H4zm6.5 0h3v7.5h-3zm6.5 0h3v7.5h-3zM2 19.5h20V22H2z" fill="#fff"/></svg>',
    stats: '<svg viewBox="0 0 24 24"><rect x="3.5" y="12" width="4" height="9" rx="1.2" fill="#fff"/><rect x="10" y="7" width="4" height="14" rx="1.2" fill="#fff"/><rect x="16.5" y="3" width="4" height="18" rx="1.2" fill="#fff"/></svg>',
    settings: '<svg viewBox="0 0 24 24"><path d="M12 1.8v3M12 19.2v3M1.8 12h3M19.2 12h3M4.8 4.8l2.1 2.1M17.1 17.1l2.1 2.1M4.8 19.2l2.1-2.1M17.1 6.9l2.1-2.1" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/><circle cx="12" cy="12" r="6.4" fill="none" stroke="#fff" stroke-width="2.4"/><circle cx="12" cy="12" r="2.4" fill="#fff"/></svg>'
  };
  const APPS = [
    { id: 'map', name: '地圖', bg: 'linear-gradient(145deg,#3ddc84,#0c7d61)' },
    { id: 'contacts', name: '聯絡人', bg: 'linear-gradient(145deg,#ffb347,#ff5f3d)' },
    { id: 'swarmgram', name: 'Swarmgram', bg: 'radial-gradient(circle at 30% 110%,#feda75 0,#fa7e1e 25%,#d62976 50%,#962fbf 75%,#4f5bd5 100%)' },
    { id: 'bank', name: '銀行', bg: 'linear-gradient(145deg,#4fa3ff,#1a36a8)' },
    { id: 'stats', name: '統計', bg: 'linear-gradient(145deg,#b58cff,#5321c9)' },
    { id: 'settings', name: '設定', bg: 'linear-gradient(145deg,#a3abbd,#454c5c)' }
  ];
  const DAYS = ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'];
  const IMG_G = ['linear-gradient(170deg,#ff6a88,#ff99ac 45%,#fcb69f)', 'linear-gradient(170deg,#2b5876,#4e4376)', 'linear-gradient(170deg,#f7971e,#ffd200)',
    'linear-gradient(170deg,#0f2027,#2c5364)', 'linear-gradient(170deg,#7a2bff,#ff3cac 60%,#ffb36b)', 'linear-gradient(170deg,#11998e,#38ef7d)'];

  function bindPhone() {
    el.phApps = [...el.phone.querySelectorAll('.ph-app')];
    el.phApps.forEach((tile, i) => {
      const select = () => {
        PH.sel = i;
        phSel();
      };
      tile.addEventListener('mouseenter', select);
      tile.addEventListener('click', () => {
        select();
        openApp(APPS[i].id);
      });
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
    return s.running && !s.paused && !s.chatOpen && (!p || p.alive !== false) && !(s.weaponWheel && s.weaponWheel.open) && !mapHeld;
  }
  function openPhone() {
    if (PH.open) return;
    PH.open = true;
    S().phoneOpen = true;
    PH.unlocked = false;
    PH.lockT = 0.8;
    el.phLock.classList.remove('up');
    el.phApp.classList.remove('on');
    PH.view = 'home';
    el.phCall.classList.remove('on');
    PH.calling = false;
    var n = PH.feed[0];
    html(el.phLNote, PH.unread && n ? '<b>Swarmgram</b> · ' + PH.unread + ' 則新貼文<br><span>' + esc(n.author) + ': ' + esc(String(n.text).slice(0, 60)) + '</span>' : '');
    el.phLNote.style.display = PH.unread ? '' : 'none';
    phSel();
    phClock(true);
    el.phone.classList.add('on');
    tryOr(() => document.exitPointerLock?.());
    if (G.emit) G.emit('phone', { open: true });
  }
  function closePhone(noLock) {
    if (!PH.open) return;
    PH.open = false;
    S().phoneOpen = false;
    el.phone.classList.remove('on');
    if (G.emit) G.emit('phone', { open: false });
    var s = S();
    if (!noLock && s.running && !s.paused) lockPointer();
  }
  function unlockPhone() {
    PH.unlocked = true;
    PH.lockT = 0;
    el.phLock.classList.add('up');
  }
  const phSel = () => el.phApps.forEach((tile, i) => toggle(tile, 'sel', i === PH.sel));
  function phHome() {
    PH.view = 'home';
    el.phApp.classList.remove('on');
  }
  function openApp(id) {
    const a = APPS.find(app => app.id === id);
    if (!a) return;
    if (!PH.unlocked) unlockPhone();
    PH.view = id;
    PH.isel = 0;
    PH.lastHtml = '';
    html(el.phTitle, id === 'swarmgram' ? '<span class="sg">Swarmgram</span>' : a.name);
    el.phApp.className = 'ph-appview on app-' + id;
    if (id === 'swarmgram') {
      PH.unread = 0;
      syncBadge();
    }
    renderApp(true);
    el.phBody.scrollTop = 0;
  }
  function phFlash(msg) {
    text(el.phFlash, msg);
    replay(el.phFlash);
    clearTimeout(phFlash._t);
    phFlash._t = setTimeout(function () { el.phFlash.classList.remove('on'); }, 2200);
  }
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
  const STAT_ZH = { kills: '擊殺數', missionsDone: '完成任務數', robberies: '搶劫次數', timePlayed: '遊玩時間', distanceDriven: '駕駛距離', wantedMax: '最高通緝等級', deaths: '死亡次數', busted: '被逮捕次數' };
  const statName = k => STAT_ZH[k] || prettyKey(k);
  function fmtStat(k, v) {
    if (typeof v !== 'number') return esc(v);
    if (/dist|meter|metre/i.test(k)) return v >= 1000 ? (v / 1000).toFixed(1) + ' 公里' : Math.round(v) + ' 公尺';
    if (/time|secs|seconds|played/i.test(k)) return fmtTime(v);
    if (/money|cash|earn|spent|loot/i.test(k)) return '$' + fmt(v);
    if (/wanted/i.test(k)) return v + ' ★';
    return v % 1 === 0 ? fmt(v) : v.toFixed(1);
  }
  const section = label => `<div class="ph-sec">${label}</div>`;
  const setting = (id, label, on, yes = '開', no = '關') =>
    `<div class="ph-item ph-set" data-k="${id}"><span>${label}</span><em class="tg ${on ? 'on' : ''}">${on ? yes : no}</em></div>`;
  const appHtml = {
    map: () => '<div class="ph-maploc"></div>',
    contacts() {
      const busy = storyActive(), progress = missionCount();
      let h = section(busy ? '任務進行中' : '我的最愛');
      for (const c of getContacts()) {
        const status = busy ? '<em class="busy">忙線中</em>' : !c.mid ? '<em>撥打</em>' :
          c.available ? '<em class="call">任務</em>' : '<em class="wait">稍後</em>';
        const subtitle = c.title ? '任務：' + c.title : c.desc || c.handle || '手機';
        h += `<div class="ph-item ph-contact">${avatar(c.name, 40)}<div class="ci"><b>${esc(c.name)}</b><small>${esc(subtitle)}</small></div>${status}</div>`;
      }
      return h + (progress ? `<div class="ph-foot">主線進度 ${progress}</div>` : '');
    },
    swarmgram() {
      let h = '<div class="ph-stories">';
      const authors = new Set(PH.feed.map(q => q.author));
      for (const a of [...authors].slice(0, 6)) {
        h += `<span class="st">${avatar(a, 44)}<small>${esc(String(a).split(' ')[0])}</small></span>`;
      }
      h += '</div>';
      for (const q of PH.feed) {
        h += '<div class="ph-item ph-post"><div class="hd">' + avatar(q.author, 32) + '<div><b>' + esc(q.author) + '</b>' + (q.verified ? '<span class="vf">✓</span>' : '') +
          '<small>' + esc(q.handle) + ' · ' + ago(q.t) + '</small></div></div>' +
          (q.img != null ? '<div class="img" style="background:' + IMG_G[q.img % IMG_G.length] + '"><svg viewBox="0 0 300 160" preserveAspectRatio="xMidYMax slice"><path d="' + q.palm + '" fill="rgba(10,3,20,.75)"/></svg></div>' : '') +
          '<div class="tx">' + richText(q.text) + (q.tag && String(q.text).indexOf('#' + q.tag) < 0 ? ' <span class="ph-tag">#' + esc(q.tag) + '</span>' : '') + '</div>' +
          '<div class="ac"><span class="lk' + (q.liked ? ' on' : '') + '">♥ ' + kfmt(q.likes + (q.liked ? 1 : 0)) + '</span><span>◯ ' + kfmt(q.cm) + '</span><span>➦</span></div></div>';
      }
      return h;
    },
    bank() {
      let h = `<div class="ph-card"><small>索拉拉聯邦銀行 · 活期帳戶</small><div class="bal">$${fmt(P()?.money)}</div><small>•••• 2026 &nbsp; ${esc(bankOwner())}</small></div>`;
      h += section('近期交易');
      if (!PH.tx.length) h += '<div class="ph-empty">目前沒有交易紀錄</div>';
      for (const t of PH.tx) {
        const cls = t.a > 0 ? 'p' : 'n', sign = t.a > 0 ? '+' : '−';
        h += `<div class="ph-item ph-tx"><span class="ic ${cls}">${sign}</span><div class="ci"><b>${esc(t.l)}</b><small>${ago(t.t)}</small></div>` +
          `<em class="${cls}">${sign}$${fmt(Math.abs(t.a))}</em></div>`;
      }
      return h;
    },
    stats() {
      const s = S(), stats = s.stats || {}, rows = [], count = missionCount();
      if (count) rows.push(['主線任務', count]);
      for (const [key, value] of Object.entries(stats)) {
        if (['number', 'string'].includes(typeof value)) rows.push([statName(key), fmtStat(key, value)]);
      }
      rows.push(['已完成支線', fmt(mission.done)], ['最高現金', '$' + fmt(best)]);
      if (!stats.timePlayed && s.time != null) rows.push(['本次遊玩時間', fmtTime(s.time)]);
      return section('生涯') + rows.map(([k, v]) => `<div class="ph-item ph-row"><span>${esc(k)}</span><b>${v}</b></div>`).join('');
    },
    settings() {
      return section('顯示') + setting('q', '畫質', (G.settings?.quality || 'high') === 'high', '高', '低') +
        setting('h', '操作提示', !PH.hintHidden) + section('音訊') + setting('m', '音樂', !musicMuted(), '開', '靜音') +
        section('遊戲') + '<div class="ph-item ph-set red" data-k="r"><span>重新開始</span><em>↻</em></div>' +
        '<div class="ph-foot">GTA-SWARM VI · 索拉拉版 v6</div>';
    }
  };
  function renderApp(force) {
    if (PH.view === 'home') return;
    const h = appHtml[PH.view]();
    if (!force && h === PH.lastHtml) return;
    PH.lastHtml = h;
    var sc = el.phBody.scrollTop;
    el.phBody.innerHTML = h;
    if (!force) el.phBody.scrollTop = sc;
    if (PH.view === 'map') el.phBody.prepend(ctx.phone.canvas);
    el.phLocation = el.phBody.querySelector('.ph-maploc');
    phItemSel(true);
  }
  function phItemSel(noScroll) {
    var items = el.phBody.querySelectorAll('.ph-item');
    if (PH.isel >= items.length) PH.isel = Math.max(0, items.length - 1);
    for (var i = 0; i < items.length; i++) items[i].classList.toggle('sel', i === PH.isel);
    if (!noScroll && items[PH.isel] && items[PH.isel].scrollIntoView) { try { items[PH.isel].scrollIntoView({ block: 'nearest' }); } catch {} }
  }
  const settingActions = {
    q: toggleQuality,
    m() {
      PH.musicMuted = !musicMuted();
      tryOr(() => G.audio?.setMusicMuted?.(PH.musicMuted));
    },
    h() {
      PH.hintHidden = !PH.hintHidden;
      el.hint.style.display = PH.hintHidden ? 'none' : '';
    },
    r: () => location.reload()
  };
  function phActivate() {
    const item = el.phBody.querySelectorAll('.ph-item')[PH.isel];
    if (!item) return;
    if (PH.view === 'contacts') {
      const contact = getContacts()[PH.isel];
      if (contact) callContact(contact);
    } else if (PH.view === 'swarmgram') {
      const post = PH.feed[PH.isel];
      if (!post) return;
      post.liked = !post.liked;
      renderApp();
    } else if (PH.view === 'settings') {
      const key = item.dataset.k;
      settingActions[key]?.();
      if (key !== 'r') renderApp();
    }
  }
  function callContact(c) {
    if (PH.calling) return;
    if (storyActive()) {
      phFlash('忙線中，請先完成目前的任務');
      return;
    }
    PH.calling = true;
    el.phCall.innerHTML = avatar(c.name, 92) + '<b>' + esc(c.name) + '</b><small>撥號中…</small><span class="hang">✕</span>';
    el.phCall.classList.add('on');
    el.phCall.querySelector('.hang').addEventListener('click', e => {
      e.stopPropagation();
      PH.calling = false;
      el.phCall.classList.remove('on');
    });
    setTimeout(function () {
      if (!PH.calling) return;
      PH.calling = false;
      var st = G.story, ok = false;
      if (c.mid && st && typeof st.startMission === 'function') {
        try { ok = st.startMission(c.mid) !== false; } catch (e) { ok = false; }
        if (ok) {
          el.phCall.classList.remove('on');
          closePhone();
          return;
        }
        el.phCall.querySelector('small').textContent = '現在不方便通話';
        phFlash((P() && P().wanted > 0) ? '先甩掉警察再說' : c.name + '暫時沒有任務給你');
      } else {
        el.phCall.querySelector('small').textContent = c.mid ? '無人接聽' : '語音信箱';
        phFlash(c.title ? c.name + '：「現在不行。」' : c.name + '沒有接電話');
      }
      setTimeout(function () { el.phCall.classList.remove('on'); }, 900);
    }, 1300);
  }
  function drawPhoneMap() {
    const pos = P()?.pos;
    if (!ctx.phone || !pos) return;
    drawMap('phone', ctx.phone);
    text(el.phLocation, zoneZh(zoneInfo(pos.x, pos.z)) + ' — ' + streetAt(pos.x, pos.z));
  }
  function phKey(code) {
    if (!PH.unlocked) {
      unlockPhone();
      if (code === 'Enter' || code === 'NumpadEnter') return;
    }
    if (PH.calling) {
      if (code === 'Backspace') {
        PH.calling = false;
        el.phCall.classList.remove('on');
      }
      return;
    }
    var n = APPS.length;
    if (PH.view === 'home') {
      if (code === 'ArrowLeft') PH.sel = (PH.sel - 1 + n) % n;
      else if (code === 'ArrowRight') PH.sel = (PH.sel + 1) % n;
      else if (code === 'ArrowDown') PH.sel = (PH.sel + 3) % n;
      else if (code === 'Enter' || code === 'NumpadEnter') {
        openApp(APPS[PH.sel].id);
        return;
      }
      else if (code === 'Backspace') {
        closePhone();
        return;
      }
      phSel();
      return;
    }
    var cnt = el.phBody.querySelectorAll('.ph-item').length;
    if (code === 'Backspace' || (code === 'ArrowLeft' && PH.isel <= 0)) {
      phHome();
      return;
    }
    if (!cnt) {
      if (code === 'ArrowDown') el.phBody.scrollTop += 60;
      return;
    }
    if (code === 'ArrowDown' || code === 'ArrowRight') PH.isel = Math.min(cnt - 1, PH.isel + 1);
    else if (code === 'ArrowLeft') PH.isel = Math.max(0, PH.isel - 1);
    else if (code === 'Enter' || code === 'NumpadEnter') {
      phActivate();
      return;
    }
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
    if (agoMin == null) {
      if (!(PH.open && PH.view === 'swarmgram')) {
        PH.unread++;
        syncBadge();
      }
      if (!PH.open) toast(q);
      else if (PH.view === 'swarmgram') {
        PH.isel++;
        renderApp();
      }
    }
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
    for (var i = 0; i < seeds.length; i++) addPost(seeds[i][0], seeds[i][1]);
  }
  function toast(q) {
    while (el.toasts.childNodes.length >= 3) el.toasts.removeChild(el.toasts.firstChild);
    var t = $('div', null, 'ui-toast', el.toasts,
      '<div class="ti"><span class="sgi">' + ICON.swarmgram + '</span><b>SWARMGRAM</b><small>剛剛</small></div>' +
      '<div class="tb">' + avatar(q.author, 30) + '<p><b>' + esc(q.author) + '</b> ' + esc(String(q.text).slice(0, 90)) + (String(q.text).length > 90 ? '…' : '') + '</p></div>');
    setTimeout(function () { t.classList.add('out'); }, 4300);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 4900);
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
    var d = $('div', null, 'ui-delta ' + (n > 0 ? 'p' : 'n'), el.deltas, (n > 0 ? '+$' : '-$') + fmt(Math.abs(n)));
    setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 1900);
  }
  function hurtFlash() {
    var t = nowMs();
    if (t - hurtAt < 120) return;
    hurtAt = t;
    replay(el.vig, 'hurt');
  }
  function toastDistrict(name, zh) {
    html(el.dtoast, esc(zh || DIST_CN[name] || name) + '<small>索拉拉州</small>');
    replay(el.dtoast);
  }
  function addFeed(text) {
    var l = $('div', null, 'ui-feedline ui-shadow', el.feed);
    l.textContent = text;
    while (el.feed.childNodes.length > 5) el.feed.removeChild(el.feed.firstChild);
    setTimeout(function () { if (l.parentNode) l.parentNode.removeChild(l); }, 4600);
  }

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
    if (changed(el.district, 'location', label + '|' + street)) {
      html(el.district, esc(label) + '<small>' + esc(street) + '</small>');
    }
  }
  const speedUnits = { boat: '節' };
  function equipmentHUD(vehicle) {
    display(el.spanel, !!vehicle);
    display(el.wpanel, !vehicle);
    if (vehicle) {
      display(el.speed, true);
      const speed = Math.round(Math.abs(vehicle.speed || 0) * 3.6);
      html(el.speed, speed + '<small>' + (speedUnits[vehicle.type] || 'km/h') + '</small>');
      return;
    }
    const wp = G.player?.weapon, ammo = G.player?.ammo, id = wp ? wp.id : 'pistol';
    if (changed(el.wicon, 'weapon', id)) drawWeaponIcon(id);
    text(el.wname, wpnZh(wp) || String(id));
    const melee = /fist/i.test(id) || wp?.max === 0;
    const clip = wp?.clip ?? (ammo ? ammo.clip : 0), max = wp?.max ?? (ammo ? ammo.max : 0);
    html(el.ammo, melee ? '&infin;' : clip + '<small> / ' + max + '</small>');
    toggle(el.ammo, 'low', !melee && clip <= 2);
  }
  const radioFields = [['name', '♪ ', 'radio']];
  function updateHUD(dt) {
    const s = S(), p = s.player;
    if (!p?.pos) return;
    const alive = p.alive !== false, hp = Math.max(0, p.hp), mx = p.maxHp || 100;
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
      for (const [field, prefix, key] of radioFields) {
        if (lastRadio === null || !s.radio[field]) continue;
        text(el[key], prefix + s.radio[field]);
        replay(el[key]);
      }
      lastRadio = s.radio.name;
    }
    equipmentHUD(p.vehicle);
    const onFoot = !p.vehicle && alive && !PH.open;
    active(el.cross, onFoot && !WW.open);
    active(el.prompt, onFoot && s.vehicles?.some(v => v?.pos && !v.dead && distanceSq(v.pos, p.pos) < 16));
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
    badgeT: 0, fadeT: 0, badgeKey: '', hintOnline: null,  };
  const mp = { open: false, busy: false, view: 'main', mode: '', token: 0, key: '' };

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
  function stopKeys(inp) {
    ['keydown', 'keyup', 'keypress'].forEach(ev => { inp.addEventListener(ev, e => e.stopPropagation()); });
  }

  function bindMultiplayer() {
    [el.mpName, el.mpCodeIn, el.mpSrv].forEach(inp => {
      stopKeys(inp);
      inp.addEventListener('keydown', e => {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.code === 'Enter' || e.code === 'NumpadEnter') {
          e.preventDefault();
          if (inp === el.mpSrv) mpConnect();
          else if (inp === el.mpCodeIn) mpJoinRoom();
          else if (el.mpJoinBox.style.display !== 'none') mpJoinRoom();
        } else if (e.code === 'Escape') {
          e.preventDefault();
          mpEscape();
        }
      });
    });
    el.mpCodeIn.addEventListener('input', () => {
      var c = cleanCode(el.mpCodeIn.value);
      if (el.mpCodeIn.value !== c) el.mpCodeIn.value = c;
    });
    el.mpCodeIn.addEventListener('paste', e => {
      var t = '';
      try { t = (e.clipboardData || window.clipboardData).getData('text'); } catch (x) { t = ''; }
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
    el.mpJoinNo.addEventListener('click', () => {
      el.mpJoinBox.style.display = 'none';
      setMpErr('');
    });
    stopKeys(el.chatIn);
    el.chatIn.addEventListener('keydown', e => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.code === 'Enter' || e.code === 'NumpadEnter') {
        e.preventDefault();
        closeChat(true);
      }
      else if (e.code === 'Escape') {
        e.preventDefault();
        closeChat(false);
      }
    });
    el.badge.addEventListener('click', () => {
      const code = roomCode();
      if (code) copyText(code, ok => {
        text(el.badgeTxt, ok ? '已複製房號！' : '複製失敗');
        setTimeout(() => { NT.badgeKey = ''; }, 1400);
      });
    });
  }
  const defaultName = () => lsGet('gtaswarm.name')?.trim().slice(0, 16) || '玩家' + Math.floor(1000 + Math.random() * 9000);
  function defaultServer() {
    const url = lsGet('gtaswarm.server')?.trim() || tryOr(() => G.net?.defaultUrl?.());
    if (url) return String(url);
    return /^https?:$/.test(window.location?.protocol) && location.host || 'localhost:8080';
  }
  function setMpView(v) {
    mp.view = v;
    el.mpMain.style.display = v === 'main' ? '' : 'none';
    el.mpHosted.style.display = v === 'host' ? '' : 'none';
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
    mp.open = true;
    mp.key = '';
    mp.mode = '';
    mp.token++;
    el.mpName.value = defaultName();
    el.mpSrv.value = defaultServer();
    el.mpCodeIn.value = '';
    el.mpJoinBox.style.display = 'none';
    setBusy(false);
    setMpErr('');
    setMpStat('', '');
    setMpView('main');
    el.mpPanel.style.display = 'block';
    el.menu.style.display = 'none';
    mpSync();
    try {
      el.mpName.focus();
      if (el.mpName.select) el.mpName.select();
    } catch {}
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
    try {
      el.mpName.blur();
      el.mpSrv.blur();
      el.mpCodeIn.blur();
    } catch {}
  }
  function cancelConnection() {
    mp.token++;
    mp.mode = '';
    netLeave();
    setBusy(false);
    setMpStat('', '');
    setMpErr('');
  }
  const mpBack = () => mp.busy ? cancelConnection() : closeMp(true);
  function mpCloseRoom() {
    cancelConnection();
    setMpView('main');
  }
  function mpEscape() {
    if (mp.view === 'host') mpCloseRoom();
    else if (el.mpJoinBox.style.display !== 'none') {
      el.mpJoinBox.style.display = 'none';
      setMpErr('');
    }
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
  function failMp(e, tk) {
    if (tk !== mp.token) return;
    setBusy(false);
    mp.mode = '';
    setMpStat('', '');
    setMpErr(netErrText(e));
    var n = netState();
    if (n?.status === 'connecting') netLeave();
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
      if (server) {
        setBusy(false);
        mp.mode = '';
        setMpStat('', '');
        return setMpErr('連線失敗：' + netErrText(err));
      }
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
        if (mp.view !== 'host') { if (code) showHosted(code); }
        else {
          if (code) text(el.mpCodeBig, code);
          text(el.mpCount, '目前房間人數：' + (n.room?.count || n.count || 1) + ' 人');
        }
        return;
      }
      if (mp.mode) { startOnline(); }
      return;
    }
    if (n.status === 'connecting' && mp.mode) setMpStat('wait', connections[mp.mode][2]);
    else if (n.status === 'error' && mp.mode) {
      setBusy(false);
      mp.mode = '';
      if (mp.view === 'host') setMpView('main');
      setMpStat('', '');
      setMpErr(n.error || '連線失敗');
    }
    else if (n.status === 'offline' && mp.view === 'host' && mp.mode === 'host' && !mp.busy) {
      mp.mode = '';
      setMpView('main');
      setMpStat('', '');
    }
  }
  // in-game online HUD: chat, scoreboard, nametags, badge
  function addChatLine(name, text, color, sys) {
    if (!el.chatLog) return;
    var l = $('div', null, 'ln' + (sys ? ' sys' : ''), el.chatLog);
    if (sys) l.textContent = String(text == null ? '' : text);
    else {
      var a = $('span', null, 'n', l);
      a.textContent = String(name == null ? '?' : name) + ': ';
      if (color) a.style.color = color;
      var b = $('span', null, 't', l);
      b.textContent = String(text == null ? '' : text);
    }
    l._t = nowMs();
    while (el.chatLog.childNodes.length > 8) el.chatLog.removeChild(el.chatLog.firstChild);
  }
  function openChat() {
    if (!chatAllowed()) return;
    var s = S();
    s.chatOpen = true;
    if (G.input) {
      G.input.keys = {};
      G.input.mouseDown = false;
      G.input.rightDown = false;
    }
    try { if (document.exitPointerLock) document.exitPointerLock(); } catch {}
    el.chat.classList.add('open');
    el.chatIn.value = '';
    try { el.chatIn.focus(); } catch {}
  }
  function closeChat(send) {
    var s = S();
    if (!s.chatOpen) return;
    var txt = (el.chatIn.value || '').trim().slice(0, 120);
    s.chatOpen = false;
    el.chatIn.value = '';
    try { el.chatIn.blur(); } catch {}
    el.chat.classList.remove('open');
    if (G.input) {
      G.input.keys = {};
      G.input.mouseDown = false;
    }
    if (send && txt && netOnline() && G.net && typeof G.net.sendChat === 'function') { try { G.net.sendChat(txt); } catch {} }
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
    var l = $('div', null, 'ui-feedline ui-shadow', el.feed);
    for (var i = 0; i < parts.length; i++) {
      var sp = document.createElement('span');
      sp.textContent = parts[i][0];
      if (parts[i][1]) sp.style.color = parts[i][1];
      l.appendChild(sp);
      if (i < parts.length - 1) l.appendChild(document.createTextNode(' '));
    }
    if (border) l.style.borderRightColor = border;
    while (el.feed.childNodes.length > 5) el.feed.removeChild(el.feed.firstChild);
    setTimeout(function () { if (l.parentNode) l.parentNode.removeChild(l); }, 4600);
  }
  function netDisconnect() {
    netLeave();
    NT.ever = false;
    closeChat(false);
    showScore(false);
    if (el.chatLog) while (el.chatLog.firstChild) el.chatLog.removeChild(el.chatLog.firstChild);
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
      if (!d.id) addChatLine('', d.text, null, true);
      else addChatLine(d.name, d.text, playerColor(d.id), false);
    });
    G.on('netJoin', d => {
      var p = d?.player;
      if (!p || (myId() != null && p.id === myId())) return;
      addNetFeed([[killName(p.id, p.name), playerColor(p.id)], ['加入了遊戲', '#9be8a6']], '#4be3a0');
    });
    G.on('netLeave', d => {
      var p = d?.player;
      if (!p) return;
      addNetFeed([[killName(p.id, p.name), playerColor(p.id)], ['離開了遊戲', '#bbb']], '#888');
    });
    G.on('netKill', d => {
      if (!d) return;
      var me = myId(), vn = killName(d.victim, d.vn), w = WPN_ZH[String(d.wp || '').toLowerCase()] || (d.wp ? String(d.wp) : '');
      var border = d.victim === me ? '#ff5252' : (d.killer === me ? '#ffd23c' : '#ff5252');
      if (!d.killer || d.killer === d.victim) addNetFeed([[vn, playerColor(d.victim)], ['陣亡了', '#ddd']], border);
      else addNetFeed([[killName(d.killer, d.kn), playerColor(d.killer)], ['[' + w + ']', '#ffd23c'], [vn, playerColor(d.victim)]], border);
    });
    G.on('netScore', d => { if (d?.list) {
      NT.scoreList = d.list;
      if (NT.scoreOn) NT.scoreT = 0;
    } });
  }

  // nametags
  function mkTag() {
    const node = $('div', null, 'ui-tag', el.tags, '<span class="nm"></span><div class="hp"><i></i></div>');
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
  function updateTags() {
    const players = netPlayers(), camera = G.camera, p = P();
    if (!players || !camera || !p?.pos || mapHeld || PH.open || S().paused || !window.THREE) return hideTags(0);
    if (!NT.tv) NT.tv = new THREE.Vector3();
    const v = NT.tv, me = myId();
    let i = 0;
    camera.updateMatrixWorld?.();
    for (const id in players) {
      const q = players[id];
      if (!q?.pos || (me != null && q.id === me)) continue;
      const tag = NT.pool[i] || (NT.pool[i] = mkTag());
      i++;
      const d = Math.sqrt(distanceSq(q.pos, p.pos) + (q.pos.y - (p.pos.y || 0)) ** 2);
      let visible = d <= 120 && q.an !== 5 && (q.hp == null || q.hp > 0);
      if (visible) {
        v.set(q.pos.x, q.pos.y + (q.veh ? 2.7 : 2.15), q.pos.z).project(camera);
        visible = Math.abs(v.z) < 1 && Math.abs(v.x) < 1.15 && Math.abs(v.y) < 1.15;
      }
      showTag(tag, visible);
      if (!visible) continue;
      const hp = clamp(q.hp ?? 100, 0, 100) | 0;
      const x = Math.round((v.x * 0.5 + 0.5) * NT.w * 2) / 2, y = Math.round((-v.y * 0.5 + 0.5) * NT.h * 2) / 2;
      text(tag.name, String(q.name ?? '?'));
      style(tag.name, 'color', playerColor(q.id ?? id));
      style(tag.fill, 'width', hp + '%');
      style(tag.fill, 'background', hp < 30 ? '#ff4040' : hp < 60 ? '#ffb53c' : '#4dff6a');
      style(tag.node, 'transform', `translate3d(${x}px,${y}px,0) translate(-50%,-100%)`);
      style(tag.node, 'opacity', Math.round(clamp(1 - (d - 45) / 90, 0.3, 1) * 20) / 20);
    }
    hideTags(i);
  }
  // minimap / Tab map dots
  const shortName = (n, m) => String(n ?? '?').slice(0, m);
  function drawPlayers(c, full, ext, k, px, pz, cs, sn) {
    const players = netPlayers(), me = myId(), limit = MAP_R - 7;
    if (!players || !netOnline()) return;
    c.save();
    if (full) c.lineJoin = 'round';
    else clipRadar(c);
    c.font = (full ? '900 13px Arial' : '700 9px Arial') + FF;
    c.textAlign = 'center';
    c.textBaseline = full ? 'bottom' : 'top';
    for (const id in players) {
      const q = players[id];
      if (!q?.pos || (me != null && q.id === me)) continue;
      const color = playerColor(q.id ?? id);
      let x = (q.pos.x + ext) * k, y = (q.pos.z + ext) * k, edge = false;
      if (!full) {
        const dx = q.pos.x - px, dz = q.pos.z - pz;
        const sx = (dx * cs - dz * sn) * k, sy = (dx * sn + dz * cs) * k, d = Math.sqrt(sx * sx + sy * sy);
        edge = d > limit;
        x = MAP_R + (edge ? sx / d * limit : sx);
        y = MAP_R + (edge ? sy / d * limit : sy);
        c.globalAlpha = q.an === 5 || (q.hp != null && q.hp <= 0) ? 0.45 : 1;
      }
      circle(c, x, y, full ? 6 : edge ? 3 : 4.2, color, '#000', full ? 2 : 1.5);
      if (edge) continue;
      c.lineWidth = full ? 4 : 2.5;
      c.strokeStyle = full ? 'rgba(0,0,0,.8)' : 'rgba(0,0,0,.85)';
      const label = shortName(q.name, full ? 12 : 6);
      y += full ? -8 : 6;
      c.strokeText(label, x, y);
      c.fillText(label, x, y);
    }
    c.restore();
  }

  function updateNet(dt) {
    const n = netState(), on = netOnline();
    if (on !== NT.hintOnline) {
      NT.hintOnline = on;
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
      active(el.badge, show);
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
    }
    if (!on) return hideTags(0);
    // chat fade (throttled)
    NT.fadeT -= dt;
    if (NT.fadeT <= 0) {
      NT.fadeT = 0.3;
      var t = nowMs(), L = el.chatLog.childNodes;
      for (var i = 0; i < L.length; i++) {
        var old = (t - L[i]._t) > 8000;
        if (old !== !!L[i]._old) {
          L[i]._old = old;
          L[i].classList.toggle('old', old);
        }
      }
    }
    if (NT.scoreOn) {
      NT.scoreT -= dt;
      if (NT.scoreT <= 0) {
        NT.scoreT = 0.5;
        renderScore();
      }
    }
    updateTags();
  }

  // module
  function startHUD() {
    started = true;
    hideStart();
    startMission();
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
    inited = true;
    syncGfx();
    hasSaveLoaded = hasSave();
    if (S().phoneOpen === undefined) S().phoneOpen = false;
    // safety net in case update() is not ticking before start
    setTimeout(function () { if (!loadDone) setLoaded(); }, 2300);

    // capture phase: phone / start-menu keys run before main.js (Esc must not pause while the phone is open)
    window.addEventListener('keydown', e => {
      var s = S();
      if (isTextTarget(e.target) || mp.open || s.chatOpen) return; // typing: never steal keys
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
      if (e.code === 'ArrowUp') {
        e.preventDefault();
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
        fpsOn = !fpsOn;
        el.fps.classList.toggle('on', fpsOn);
      } else if (e.code === 'Escape' && mp.open && !S().running) {
        mpEscape();
      } else if ((e.code === 'Enter' || e.code === 'NumpadEnter') && S().running) {
        if (!e.repeat && !isTextTarget(e.target) && netOnline() && chatAllowed()) {
          e.preventDefault();
          openChat();
        }
      } else if (e.code === 'KeyB' && S().running) {
        if (!isTextTarget(e.target) && netOnline() && !S().chatOpen) showScore(true);
      } else if ((e.code === 'Enter' || e.code === 'NumpadEnter') && !S().running) {
        if (mp.open) return;
        if (el.ctl.classList.contains('on')) {
          el.ctl.classList.remove('on');
          return;
        }
        menuAct(menuSel);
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
      G.on('playerDied', () => {
        closePhone(true);
        replay(el.wasted);
        if (best > 0) saveBest();
        tagMoney('醫療費');
        fail('你陣亡了');
      });
      G.on('busted', () => {
        closePhone(true);
        replay(el.busted);
        setTimeout(function () { el.busted.classList.remove('on'); }, 3800);
        tagMoney('罰款');
        fail('被警察逮捕了');
      });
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
      G.on('moneyChanged', () => { /* HUD polls state; ledger built from deltas */ });
      G.on('wantedChanged', () => { });
      G.on('copKilled', () => tagMoney('賞金'));
      G.on('shopPurchase', d => tagMoney('購物' + (d?.item ? ' — ' + d.item : '')));
      G.on('missionComplete', d => {
        if (selfEmit) return;
        tagMoney('任務酬勞' + (d?.title ? ' — ' + d.title : ''));
        storyKey = '';
      });
      G.on('missionFailed', d => {
        showMissionFailed((d && (d.reason || d.text)) || '');
        storyKey = '';
      });
      G.on('storyBanner', d => {
        if (!d || !d.title) return;
        if (/^(MISSION FAILED|任務失敗)/i.test(d.title)) return; // full-screen failed screen handles it
        var passed = /PASSED|COMPLETE|任務完成|完成|成功/i.test(d.title);
        banner(esc(d.title), esc(d.text || ''), passed ? 4.5 : 3.2, passed ? 'passed' : '', passed ? '' : hexCol(d.color, ''));
      });
      G.on('storyDialogue', showSub);
      G.on('socialPost', d => addPost(d));
      G.on('characterSwitched', d => {
        playWipe((d?.id) || (G.player && G.player.current));
        chipCur = null;
      });
      G.on('gameReset', refreshMenu);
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
    if (el.hud && !el.hud.classList.contains('on')) {
      hideStart();
      startMission();
    }
    if (el.pause && el.pause.classList.contains('on') !== !!s.paused) showPause(s.paused);
    if (PH.open && (s.paused || (s.player && s.player.alive === false))) closePhone(true);
    computeHeading();

    // story missions own the objective: pause side jobs
    if (storyOn !== storyActive()) {
      storyOn = !storyOn;
      if (storyOn) suspendSide();
      else resumeSide();
    }
    if (!storyOn) {
      if (!s.paused) updateMission(dt);
      syncObjective();
    } else renderStoryPanel();

    updateHUD(dt);
    updateArrow();
    drawMap('mini', ctx.map, rdt);
    drawCompass();
    updateChars();
    updateWheel();
    updateSubs(rdt);
    updateInteract();
    updateRobbery();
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
        if (PH.view === 'bank' || PH.view === 'stats' || PH.view === 'contacts' || PH.view === 'swarmgram') renderApp();
      }
    }
  }

  Game.ui = {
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
