'use strict';
const net = require('net');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { createApp } = require('../app');

function freePort() { return new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); }); }

async function startApp(extra = {}) {
  const port = await freePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tba-test-'));
  const app = createApp(Object.assign({ port, host: '127.0.0.1', publicBaseUrl: 'http://127.0.0.1:' + port, dataDir, adminEmail: 'boss@example.com', adminPassword: 'Correct-Horse-9', scryptN: 1024, mailProvider: 'memory' }, extra));
  await new Promise((r) => app.server.listen(port, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + port;
  return { app, base, port, close: async () => { await app.close(); fs.rmSync(dataDir, { recursive: true, force: true }); } };
}

// A tiny cookie-keeping client.
function client(base) {
  const jar = {};
  const c = { csrf: null, jar };
  c.req = async (method, url, body, opts = {}) => {
    const headers = Object.assign({}, opts.headers);
    const cookie = Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ');
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers['content-type'] = opts.contentType || 'application/json';
    if (method === 'POST') { if (opts.origin !== null) headers.origin = opts.origin || base; headers['x-tba'] = '1'; if (opts.csrf !== null && (opts.csrf || c.csrf)) headers['x-csrf-token'] = opts.csrf || c.csrf; }
    const res = await fetch(base + url, { method, headers, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)), redirect: 'manual' });
    (res.headers.getSetCookie ? res.headers.getSetCookie() : []).forEach((sc) => { const [kv] = sc.split(';'); const i = kv.indexOf('='); const k = kv.slice(0, i); const v = kv.slice(i + 1); if (/Max-Age=0/i.test(sc) || v === '') delete jar[k]; else jar[k] = v; });
    const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch (e) { /* not json */ }
    return { status: res.status, headers: res.headers, text, json };
  };
  c.post = (u, b, o) => c.req('POST', u, b, o);
  c.get = (u, o) => c.req('GET', u, undefined, o);
  return c;
}

async function signup(base, username, extra = {}) {
  const c = client(base);
  const r = await c.post('/api/signup', Object.assign({ email: username + '@example.com', username, password: 'Sup3r-secret-pw', role: 'influencer', termsAccepted: true }, extra), { csrf: null });
  if (r.json && r.json.csrf) c.csrf = r.json.csrf;
  return { c, r };
}
module.exports = { startApp, client, signup };
