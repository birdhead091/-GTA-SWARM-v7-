
window.Game = {
  modules: {}, state: {}, _h: {},
  on: function (e, f) { (this._h[e] = this._h[e] || []).push(f); },
  emit: function (e, d) { (this._h[e] || []).forEach(function (f) { try { f(d); } catch (err) { console.error('[event ' + e + ']', err); } }); }
};
