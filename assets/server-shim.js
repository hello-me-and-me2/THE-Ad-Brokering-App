// Server mode. When the site is served by the Node backend, this script (injected
// into every page by the server, before any other script) replaces the browser's
// localStorage with a view of what the server says you may see, and sends your
// changes back to the server, which decides what is allowed. When there is no
// backend (a plain static host), the boot request fails and nothing here changes.
(function () {
  'use strict';
  var scope = '';
  try { var cs = document.currentScript; if (cs && /[?&]scope=admin/.test(cs.src)) scope = 'admin'; } catch (e) {}
  var boot = null;
  try {
    var x = new XMLHttpRequest();
    x.open('GET', '/api/boot' + (scope ? '?scope=admin' : ''), false);
    x.setRequestHeader('Accept', 'application/json');
    x.send();
    if (x.status === 200 && /json/.test(x.getResponseHeader('Content-Type') || '')) boot = JSON.parse(x.responseText);
  } catch (e) { boot = null; }
  if (!boot || !boot.ok) return; // legacy (static) mode

  var realLS = window.localStorage;
  var store = {};
  Object.keys(boot.data || {}).forEach(function (k) { store[k] = boot.data[k]; });
  var csrf = boot.csrf || null;
  var pending = {};
  var timer = null;
  var LOCAL = { tba_authed: 1, tba_username: 1, tba_role: 1, tba_admin_authed: 1, tba_terms_accepted: 1, tba_terms_accepted_at: 1 };
  var isTba = function (k) { return typeof k === 'string' && k.indexOf('tba_') === 0; };

  function headers() {
    var h = { 'Content-Type': 'application/json', 'X-TBA': '1' };
    if (csrf) h['X-CSRF-Token'] = csrf;
    return h;
  }
  function applyResult(res) {
    if (!res || !res.values) return;
    Object.keys(res.values).forEach(function (k) {
      if (Object.prototype.hasOwnProperty.call(pending, k)) return; // newer local edit wins until it's sent
      if (res.values[k] === null) delete store[k]; else store[k] = res.values[k];
    });
  }
  function takePending() {
    var ops = Object.keys(pending).map(function (k) { return { k: k, v: pending[k] }; });
    pending = {};
    return ops;
  }
  function flush(sync) {
    timer = null;
    var ops = takePending();
    if (!ops.length) return;
    var payload = JSON.stringify({ scope: scope, ops: ops });
    if (sync) {
      try { var r = new XMLHttpRequest(); r.open('POST', '/api/kv', false); var h = headers(); Object.keys(h).forEach(function (n) { r.setRequestHeader(n, h[n]); }); r.send(payload); } catch (e) {}
      return;
    }
    fetch('/api/kv', { method: 'POST', headers: headers(), body: payload, credentials: 'same-origin' })
      .then(function (r) { return r.json(); }).then(applyResult).catch(function () {});
  }
  function queue(k, v) {
    pending[k] = v;
    if (!timer) timer = setTimeout(function () { flush(false); }, 0);
  }
  window.addEventListener('beforeunload', function () { if (Object.keys(pending).length) flush(true); });
  window.addEventListener('pagehide', function () { if (Object.keys(pending).length) flush(true); });

  function post(path, body, sync) {
    return fetch(path, { method: 'POST', headers: headers(), body: JSON.stringify(body || {}), credentials: 'same-origin' })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, json: j }; }); });
  }
  function syncPost(path) {
    try { var r = new XMLHttpRequest(); r.open('POST', path, false); var h = headers(); Object.keys(h).forEach(function (n) { r.setRequestHeader(n, h[n]); }); r.send('{}'); } catch (e) {}
  }

  var api = {
    getItem: function (k) { k = String(k); if (!isTba(k)) return realLS.getItem(k); return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem: function (k, v) {
      k = String(k); v = String(v);
      if (!isTba(k)) return realLS.setItem(k, v);
      store[k] = v;
      if (!LOCAL[k]) queue(k, v);
    },
    removeItem: function (k) {
      k = String(k);
      if (!isTba(k)) return realLS.removeItem(k);
      if (k === 'tba_authed') { flush(true); syncPost('/api/logout'); }
      if (k === 'tba_admin_authed') { syncPost('/api/admin/logout'); }
      delete store[k];
      if (!LOCAL[k]) queue(k, null);
    },
    clear: function () { Object.keys(store).forEach(function (k) { api.removeItem(k); }); },
    key: function (i) { return Object.keys(store)[i] || null; }
  };
  var proxy = new Proxy(api, {
    get: function (t, p) {
      if (p === 'length') return Object.keys(store).length;
      if (typeof p === 'string' && Object.prototype.hasOwnProperty.call(api, p)) return api[p];
      return typeof p === 'string' && Object.prototype.hasOwnProperty.call(store, p) ? store[p] : undefined;
    },
    set: function (t, p, v) { api.setItem(p, v); return true; },
    deleteProperty: function (t, p) { api.removeItem(p); return true; },
    has: function (t, p) { return Object.prototype.hasOwnProperty.call(store, p); },
    ownKeys: function () { return Object.keys(store); },
    getOwnPropertyDescriptor: function (t, p) {
      if (Object.prototype.hasOwnProperty.call(store, p)) return { value: store[p], enumerable: true, configurable: true, writable: true };
      return undefined;
    }
  });
  try { Object.defineProperty(window, 'localStorage', { configurable: true, get: function () { return proxy; } }); }
  catch (e) { try { Storage.prototype.getItem = api.getItem; Storage.prototype.setItem = api.setItem; Storage.prototype.removeItem = api.removeItem; } catch (e2) {} }

  window.__TBA_FEATURES = boot.features || {};
  // Fill in who runs the site (Terms, Privacy Policy, footers) from the server's settings.
  var site = boot.site || {};
  window.__TBA_SITE = site;
  document.addEventListener('DOMContentLoaded', function () {
    document.querySelectorAll('[data-op="name"]').forEach(function (el) { if (site.operator) el.textContent = site.operator; });
    document.querySelectorAll('[data-op="terms-version"]').forEach(function (el) { if (site.termsVersion) el.textContent = site.termsVersion; });
    document.querySelectorAll('[data-op="law"]').forEach(function (el) { if (site.law) el.textContent = site.law; });
    document.querySelectorAll('[data-op="email-link"]').forEach(function (el) { if (site.contactEmail) { el.textContent = site.contactEmail; el.setAttribute('href', 'mailto:' + site.contactEmail); } });
    document.querySelectorAll('[data-op="address"]').forEach(function (el) { if (site.address) { el.textContent = site.address; var box = el.closest('[data-op-show]'); if (box) box.hidden = false; } });
  });
  window.__TBA_MSG = boot.messages || null;
  window.tbaServerMerge = function (vals) { Object.keys(vals).forEach(function (k) { if (Object.prototype.hasOwnProperty.call(pending, k)) return; if (vals[k] === null) delete store[k]; else store[k] = vals[k]; }); };
  window.__TBA_SERVER = { user: boot.user, admin: !!boot.admin };
  // For the sign-in / account pages: a small wrapper that adds the headers the server requires.
  window.tbaApi = function (path, body) { return post(path, body); };
  window.tbaApiGet = function (path) { return fetch(path, { credentials: 'same-origin' }).then(function (r) { return r.json().then(function (j) { return { status: r.status, json: j }; }); }); };
  window.tbaServerSetCsrf = function (t) { csrf = t; };
  window.tbaFlush = function () { flush(true); };
})();
