/* js/core.js */
(function (root) {
  'use strict';

  var DEBUG_KEY = 'gtaswarm.debug';
  var MAX_ERRORS = 50;
  var OVERLAY_ID = 'gtaswarm-debug-errors';

  function detectDebug() {
    try {
      if (typeof location !== 'undefined' && location && typeof location.search === 'string') {
        if (/(?:^|[?&])debug=1(?:&|$)/.test(location.search)) return true;
      }
    } catch (e) {}
    try {
      if (typeof localStorage !== 'undefined' && localStorage && localStorage.getItem(DEBUG_KEY) === '1') return true;
    } catch (e) {}
    return false;
  }

  function normalizeError(source, err, recoveryNote) {
    var msg, stack = '';
    if (err && typeof err === 'object' && ('message' in err || 'stack' in err)) {
      msg = err.message != null ? String(err.message) : String(err);
      if (err.stack) stack = String(err.stack);
    } else {
      msg = String(err);
    }
    return {
      ts: Date.now(),
      source: String(source || 'unknown'),
      message: msg,
      stack: stack,
      recovery: recoveryNote ? String(recoveryNote) : ''
    };
  }

  var overlayEl = null, overlayList = null, overlayTitle = null, overlayTimer = null;

  function ensureOverlay() {
    if (typeof document === 'undefined' || !document || !document.body) return null;
    if (overlayEl && overlayEl.parentNode) return overlayEl;
    overlayEl = document.getElementById(OVERLAY_ID);
    if (overlayEl) {
      overlayTitle = overlayEl.querySelector('[data-role="title"]');
      overlayList = overlayEl.querySelector('[data-role="list"]');
      return overlayEl;
    }
    var box = document.createElement('div');
    box.id = OVERLAY_ID;
    box.setAttribute('style',
      'position:fixed;right:12px;bottom:12px;max-width:460px;max-height:42vh;overflow:hidden;' +
      'z-index:99990;pointer-events:none;font:12px/1.4 monospace;color:#ffd7d7;' +
      'background:rgba(20,8,12,0.88);border:1px solid rgba(255,90,90,0.65);border-radius:6px;' +
      'padding:8px 10px;box-shadow:0 4px 18px rgba(0,0,0,0.45);display:none;');

    var head = document.createElement('div');
    head.setAttribute('style', 'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;');

    var title = document.createElement('span');
    title.setAttribute('data-role', 'title');
    title.setAttribute('style', 'font-weight:bold;color:#ff8a8a;');

    var actions = document.createElement('span');
    actions.setAttribute('style', 'display:inline-flex;gap:6px;');

    var btnStyle = 'pointer-events:auto;cursor:pointer;background:rgba(255,255,255,0.12);color:#fff;' +
      'border:1px solid rgba(255,255,255,0.28);border-radius:3px;padding:1px 6px;font:11px monospace;';

    var clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.textContent = 'Clear';
    clearBtn.setAttribute('style', btnStyle);
    clearBtn.onclick = function () { Game.errors.length = 0; renderOverlay(true); };

    var dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.textContent = 'Dismiss';
    dismissBtn.setAttribute('style', btnStyle);
    dismissBtn.onclick = function () { Game.setDebug(false); };

    actions.appendChild(clearBtn);
    actions.appendChild(dismissBtn);
    head.appendChild(title);
    head.appendChild(actions);

    var list = document.createElement('div');
    list.setAttribute('data-role', 'list');
    list.setAttribute('style', 'white-space:pre-wrap;word-break:break-word;max-height:32vh;overflow:hidden;');

    box.appendChild(head);
    box.appendChild(list);
    document.body.appendChild(box);
    overlayEl = box;
    overlayTitle = title;
    overlayList = list;
    return overlayEl;
  }

  function flushOverlay() {
    overlayTimer = null;
    if (!Game.debug) {
      if (overlayEl) overlayEl.style.display = 'none';
      return;
    }
    var box = ensureOverlay();
    if (!box) return;
    var errs = Game.errors;
    box.style.display = 'block';
    if (overlayTitle) overlayTitle.textContent = 'DEBUG ERRORS (' + errs.length + ') [F9]';
    if (overlayList) {
      var start = Math.max(0, errs.length - 6);
      var lines = [];
      for (var i = errs.length - 1; i >= start; i--) {
        var it = errs[i];
        var line = '[' + it.source + '] ' + it.message;
        if (it.recovery) line += ' -> ' + it.recovery;
        lines.push(line);
      }
      overlayList.textContent = lines.length ? lines.join('\n') : '(no errors)';
    }
  }

  function renderOverlay(immediate) {
    if (!Game.debug) {
      if (overlayTimer) { clearTimeout(overlayTimer); overlayTimer = null; }
      if (overlayEl) overlayEl.style.display = 'none';
      return;
    }
    if (typeof document === 'undefined' || !document || !document.body) return;
    if (immediate) {
      if (overlayTimer) { clearTimeout(overlayTimer); overlayTimer = null; }
      flushOverlay();
      return;
    }
    if (!overlayTimer) {
      overlayTimer = setTimeout(flushOverlay, 150);
    }
  }

  var Game = {
    modules: {},
    state: {},
    _h: {},
    errors: [],
    debug: detectDebug(),

    on: function (e, f) {
      if (typeof f !== 'function') return function () {};
      var list = this._h[e] || (this._h[e] = []);
      if (list.indexOf(f) === -1) list.push(f);
      var self = this;
      return function () { self.off(e, f); };
    },

    off: function (e, f) {
      var list = this._h[e];
      if (!list) return;
      if (arguments.length < 2 || f == null) {
        delete this._h[e];
        return;
      }
      var next = [];
      for (var i = 0; i < list.length; i++) {
        var h = list[i];
        if (h !== f && (!h || h._orig !== f)) next.push(h);
      }
      if (next.length) this._h[e] = next;
      else delete this._h[e];
    },

    once: function (e, f) {
      if (typeof f !== 'function') return function () {};
      var self = this;
      var fired = false;
      var w = function (d) {
        if (fired) return;
        fired = true;
        self.off(e, w);
        f(d);
      };
      w._orig = f;
      return this.on(e, w);
    },

    listenerCount: function (e) {
      if (arguments.length >= 1 && e != null) {
        return this._h[e] ? this._h[e].length : 0;
      }
      var total = 0;
      for (var k in this._h) {
        if (Object.prototype.hasOwnProperty.call(this._h, k) && this._h[k]) {
          total += this._h[k].length;
        }
      }
      return total;
    },

    emit: function (e, d) {
      var list = this._h[e];
      if (!list || !list.length) return;
      var snap = list.slice();
      for (var i = 0; i < snap.length; i++) {
        try {
          snap[i](d);
        } catch (err) {
          this.reportError('event:' + e, err);
        }
      }
    },

    setDebug: function (flag) {
      this.debug = !!flag;
      try {
        if (typeof localStorage !== 'undefined' && localStorage) {
          localStorage.setItem(DEBUG_KEY, this.debug ? '1' : '0');
        }
      } catch (e) {}
      renderOverlay(true);
      return this.debug;
    },

    reportError: function (source, err, recoveryNote) {
      var src = String(source || 'unknown');
      if (typeof console !== 'undefined' && console.error) {
        console.error('[GTA-SWARM][' + src + ']', err);
      }
      var entry = normalizeError(src, err, recoveryNote);
      this.errors.push(entry);
      if (this.errors.length > MAX_ERRORS) {
        this.errors.splice(0, this.errors.length - MAX_ERRORS);
      }
      if (this.debug) renderOverlay(false);
      return entry;
    }
  };

  root.Game = Game;
})(typeof window !== 'undefined' ? window : globalThis);
