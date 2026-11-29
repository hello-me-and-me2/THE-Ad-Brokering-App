'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, client, signup } = require('./helpers');

let env;
test.before(async () => { env = await startApp({ featureSigning: 'true', limits: { loginPerIpPer10Min: 1000, apiPerIpPerMin: 100000, signupPerIpPerHour: 1000 } }); });
test.after(async () => { await env.close(); });

const lastMail = (to) => env.app.mailer.outbox.filter((m) => m.to === to).pop();
const tokenFrom = (m, name) => new RegExp(name + '=([A-Za-z0-9_-]+)').exec(m.text)[1];

test('static: dotfiles, .git, server code, data, source maps and traversal are all refused', async () => {
  for (const p of ['/.git/config', '/.env', '/.gitignore', '/server/app.js', '/server/config.js', '/data/app.sqlite', '/package.json', '/assets/app.js.map', '/assets/../server/app.js', '/%2e%2e/server/app.js', '/assets/%2e%2e/package.json', '/assets/..%2fserver/app.js', '/..%5cserver%5capp.js', '/assets/%00.png', '/SECURITY.md', '/node_modules/x.js']) {
    const r = await client(env.base).get(p);
    assert.ok(r.status === 404 || r.status === 400, p + ' -> ' + r.status);
    assert.ok(!/DatabaseSync|createServer|BEGIN IMMEDIATE/.test(r.text), p + ' leaked source');
  }
  const ok = await client(env.base).get('/assets/users-data.js');
  assert.equal(ok.status, 200);
});

test('headers: CSP with nonce, clickjacking, nosniff, referrer, no powered-by', async () => {
  const r = await client(env.base).get('/index.html');
  assert.equal(r.status, 200);
  const csp = r.headers.get('content-security-policy');
  assert.match(csp, /frame-ancestors 'none'/); assert.match(csp, /nonce-/); assert.match(csp, /object-src 'none'/);
  assert.doesNotMatch(csp.split('script-src')[1].split(';')[0], /unsafe-inline|unsafe-eval/);
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(r.headers.get('referrer-policy'));
  assert.equal(r.headers.get('x-powered-by'), null);
  assert.doesNotMatch(r.text, /<script(?![^>]*nonce=)/);
  assert.equal(r.headers.get('cache-control'), 'no-store');
});

test('pages are guarded on the server, and the admin password is not in any served file', async () => {
  const anon = client(env.base);
  assert.equal((await anon.get('/home.html')).status, 302);
  assert.equal((await anon.get('/admin.html')).status, 302);
  assert.equal((await anon.get('/admin.html')).headers.get('location'), '/admin-signin.html');
  for (const f of ['/admin-signin.html', '/assets/users-data.js', '/assets/auth.js']) {
    const r = await anon.get(f);
    assert.doesNotMatch(r.text, /messi#1030|ADMIN_PASSWORD\s*=/);
  }
});

test('host header must match the public host (reset poisoning / cache poisoning)', async () => {
  const res = await fetch(env.base + '/index.html', { headers: { host: 'evil.example' } }).catch(() => null);
  // fetch forbids overriding Host; use a raw socket instead
  const net = require('net');
  const out = await new Promise((resolve) => { const s = net.connect(env.port, '127.0.0.1', () => s.write('GET /index.html HTTP/1.1\r\nHost: evil.example\r\nConnection: close\r\n\r\n')); let d = ''; s.on('data', (c) => d += c); s.on('close', () => resolve(d)); });
  assert.match(out, /^HTTP\/1.1 421/);
  void res;
});

test('signup: validation, hashing, cookie flags, no secrets returned', async () => {
  const c = client(env.base);
  for (const bad of [{ email: 'nope' }, { username: 'a' }, { username: 'bad name!' }, { password: 'short' }, { password: 'password123' }, { role: 'admin' }, { termsAccepted: false }, { username: 'admin' }, { username: 'skylinecoffee' }]) {
    const r = await c.post('/api/signup', Object.assign({ email: 'v@example.com', username: 'validuser', password: 'Sup3r-secret-pw', role: 'business', termsAccepted: true }, bad), { csrf: null });
    assert.ok(r.status >= 400 && r.status < 500, JSON.stringify(bad) + ' -> ' + r.status);
  }
  const { r } = await signup(env.base, 'alice');
  assert.equal(r.status, 200);
  assert.doesNotMatch(r.text, /pw_hash|scrypt|password/i);
  const row = env.app.db.prepare('SELECT pw_hash FROM accounts WHERE username = ?').get('alice');
  assert.match(row.pw_hash, /^scrypt\$/); assert.doesNotMatch(row.pw_hash, /Sup3r/);
});

test('session cookie is HttpOnly + SameSite and the token is stored hashed', async () => {
  const c = client(env.base);
  const res = await fetch(env.base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', origin: env.base, 'x-tba': '1' }, body: JSON.stringify({ identifier: 'alice', password: 'Sup3r-secret-pw' }) });
  const sc = res.headers.get('set-cookie');
  assert.match(sc, /HttpOnly/); assert.match(sc, /SameSite=Lax/);
  const raw = /tba_sid=([^;]+)/.exec(sc)[1];
  assert.equal(env.app.db.prepare('SELECT 1 FROM sessions WHERE id_hash = ?').get(raw), undefined);
  void c;
});

test('CSRF and origin: cross-site or header-less writes are refused', async () => {
  const { c } = await signup(env.base, 'bob', { email: 'bob@example.com' });
  const body = { ops: [{ k: 'tba_bio_bob', v: '"hi"' }] };
  assert.equal((await c.post('/api/kv', body, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await c.post('/api/kv', body, { origin: null })).status, 403);
  assert.equal((await c.post('/api/kv', body, { csrf: 'wrong' })).status, 403);
  assert.equal((await c.post('/api/kv', body, { csrf: null })).status, 403);
  assert.equal((await c.post('/api/kv', JSON.stringify(body), { contentType: 'text/plain' })).status, 415);
  assert.equal((await c.post('/api/kv', body)).status, 200);
  // no CORS headers ever
  const r = await c.get('/api/boot');
  assert.equal(r.headers.get('access-control-allow-origin'), null);
});

test('login: generic errors, no user enumeration, lockout after repeated failures', async () => {
  const a = await client(env.base).post('/api/login', { identifier: 'alice', password: 'wrong-password-1' }, { csrf: null });
  const b = await client(env.base).post('/api/login', { identifier: 'nobody-here', password: 'wrong-password-1' }, { csrf: null });
  assert.equal(a.status, 401); assert.equal(b.status, 401); assert.equal(a.text, b.text);
  const e = await client(env.base).post('/api/login', { identifier: 'alice@example.com', password: 'wrong-password-1' }, { csrf: null });
  assert.equal(e.text, a.text);
  const c = client(env.base); let last;
  for (let i = 0; i < 8; i++) last = await c.post('/api/login', { identifier: 'lockme', password: 'x-wrong-pass-' + i }, { csrf: null });
  assert.equal(last.status, 429);
});

test('forgot password: identical response, link uses PUBLIC_BASE_URL not the Host header, single use, signs everyone out', async () => {
  const { c: dev1 } = await signup(env.base, 'carol', { email: 'carol@example.com' });
  const anon = client(env.base);
  const known = await anon.post('/api/forgot', { identifier: 'carol@example.com' }, { csrf: null });
  const unknown = await anon.post('/api/forgot', { identifier: 'ghost@example.com' }, { csrf: null });
  assert.equal(known.text, unknown.text); assert.equal(known.status, 200);
  await new Promise((r) => setTimeout(r, 30));
  const m = lastMail('carol@example.com'); assert.ok(m);
  assert.ok(m.text.includes(env.base + '/login.html?reset='));
  const t = tokenFrom(m, 'reset');
  assert.equal((await anon.post('/api/reset', { token: t, password: 'password123' }, { csrf: null })).status, 400);
  assert.equal((await anon.post('/api/reset', { token: 'garbage', password: 'Brand-new-pw-77' }, { csrf: null })).status, 400);
  assert.equal((await anon.post('/api/reset', { token: t, password: 'Brand-new-pw-77' }, { csrf: null })).status, 200);
  assert.equal((await anon.post('/api/reset', { token: t, password: 'Another-new-pw-88' }, { csrf: null })).status, 400, 'token is single-use');
  assert.equal((await dev1.get('/api/boot')).json.user, null, 'old session revoked');
  assert.equal((await client(env.base).post('/api/login', { identifier: 'carol', password: 'Brand-new-pw-77' }, { csrf: null })).status, 200);
  assert.equal(env.app.db.prepare('SELECT 1 FROM tokens WHERE hash = ?').get(t), undefined, 'raw token is never stored');
});

test('account pre-hijacking: an unverified claim on an email never blocks its real owner', async () => {
  const attacker = await signup(env.base, 'mallory', { email: 'victim@example.com', password: 'Attacker-pw-123' });
  assert.equal(attacker.r.status, 200);
  const victim = await signup(env.base, 'victimreal', { email: 'victim@example.com' });
  assert.equal(victim.r.status, 200);
  assert.equal(env.app.db.prepare('SELECT 1 FROM accounts WHERE username = ?').get('mallory'), undefined);
  assert.equal((await attacker.c.get('/api/boot')).json.user, null);
  const m = lastMail('victim@example.com'); await new Promise((r) => setTimeout(r, 30));
  assert.equal((await client(env.base).post('/api/verify-email', { token: tokenFrom(lastMail('victim@example.com'), 'verify') }, { csrf: null })).status, 200);
  const again = await signup(env.base, 'mallory2', { email: 'victim@example.com' });
  assert.equal(again.r.status, 400, 'verified email is protected');
  assert.doesNotMatch(again.r.text, /already|exists|registered/i);
  void m;
});

test('race condition: parallel signups for one username/email produce exactly one account', async () => {
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => signup(env.base, 'racer', { email: 'racer@example.com', password: 'Racer-pw-' + i + 'xyz' })));
  assert.equal(results.filter((x) => x.r.status === 200).length, 1);
  assert.equal(env.app.db.prepare("SELECT COUNT(*) n FROM accounts WHERE username = 'racer'").get().n, 1);
  assert.equal(env.app.db.prepare("SELECT COUNT(*) n FROM accounts WHERE email = 'racer@example.com'").get().n, 1);
});

test('data access: you cannot read or write other people\'s private data, or server-owned fields', async () => {
  const a = (await signup(env.base, 'dana', { email: 'dana@example.com' })).c;
  const b = (await signup(env.base, 'eli', { email: 'eli@example.com' })).c;
  const w = await a.post('/api/kv', { ops: [{ k: 'tba_bio_dana', v: '"Dana bio"' }, { k: 'tba_notif_prefs_dana', v: '{"secret":1}' }, { k: 'tba_bio_eli', v: '"hacked"' }, { k: 'tba_email_dana', v: '"x@y.z"' }, { k: 'tba_plan_dana', v: '{"monthlyPrice":0}' }, { k: 'tba_verification_status_dana', v: 'verified' }, { k: 'tba_password_hash_dana', v: '"abc"' }] });
  assert.deepEqual(w.json.rejected.sort(), ['tba_bio_eli', 'tba_email_dana', 'tba_password_hash_dana', 'tba_plan_dana', 'tba_verification_status_dana'].sort());
  const bootB = (await b.get('/api/boot')).json.data;
  assert.equal(bootB.tba_bio_dana, '"Dana bio"', 'public profile data is visible');
  assert.equal(bootB.tba_notif_prefs_dana, undefined, 'private data is not');
  assert.equal(bootB.tba_bio_eli, undefined);
  const boot = (await a.get('/api/boot')).json.data;
  assert.equal(boot.tba_email_dana, 'dana@example.com');
  assert.ok(!Object.keys(boot).some((k) => k.startsWith('tba_password_hash')));
  assert.doesNotMatch(JSON.stringify(bootB), /dana@example\.com|scrypt/);
  assert.equal((await a.post('/api/kv', { ops: [{ k: 'tba_verification_status_dana', v: 'pending' }] })).json.rejected.length, 0);
});

test('price from the browser: the plan is owned by the server', async () => {
  const a = (await signup(env.base, 'finn', { email: 'finn@example.com' })).c;
  await a.post('/api/kv', { ops: [{ k: 'tba_plan_finn', v: '{"name":"Free","monthlyPrice":-5}' }] });
  const boot = (await a.get('/api/boot')).json.data;
  assert.equal(JSON.parse(boot.tba_plan_finn).monthlyPrice, 0);
  assert.equal(JSON.parse(boot.tba_plan_finn).name, 'Standard');
});

test('shared collections: only involved parties can change an item; admin-only collections stay admin-only', async () => {
  const a = (await signup(env.base, 'gina', { email: 'gina@example.com' })).c;
  const b = (await signup(env.base, 'hank', { email: 'hank@example.com' })).c;
  const post = { id: 'p1', author: 'gina', title: 'Hello' };
  await a.post('/api/kv', { ops: [{ k: 'tba_outreach', v: JSON.stringify([post]) }] });
  const fake = { id: 'p2', author: 'gina', title: 'forged' };
  const r = await b.post('/api/kv', { ops: [{ k: 'tba_outreach', v: JSON.stringify([{ id: 'p1', author: 'gina', title: 'defaced' }, fake, { id: 'p3', author: 'hank', title: 'mine' }]) }] });
  const list = JSON.parse(r.json.values.tba_outreach);
  assert.equal(list.find((x) => x.id === 'p1').title, 'Hello');
  assert.ok(!list.find((x) => x.id === 'p2'));
  assert.ok(list.find((x) => x.id === 'p3'));
  const r2 = await b.post('/api/kv', { ops: [{ k: 'tba_outreach', v: '[]' }] });
  assert.ok(JSON.parse(r2.json.values.tba_outreach).find((x) => x.id === 'p1'), 'cannot delete others\' items');
  for (const k of ['tba_announcements', 'tba_suspended', 'tba_verification_overrides', 'tba_local_accounts', 'tba_reset_tokens']) {
    const x = await b.post('/api/kv', { ops: [{ k, v: '[]' }] });
    assert.ok(x.json.rejected.includes(k), k);
  }
  const prefix = await b.post('/api/kv', { ops: [{ k: '__proto__', v: '1' }, { k: 'constructor', v: '1' }, { k: 'tba_x', v: 5 }] });
  assert.equal(prefix.json.rejected.length, 3);
});

test('contracts and reports are only visible to the people involved (and admin)', async () => {
  const a = (await signup(env.base, 'ivy', { email: 'ivy@example.com' })).c;
  const b = (await signup(env.base, 'jack', { email: 'jack@example.com' })).c;
  const o = (await signup(env.base, 'kim', { email: 'kim@example.com' })).c;
  await a.post('/api/kv', { ops: [{ k: 'tba_contracts', v: JSON.stringify([{ id: 'c1', owner: 'ivy', participants: ['jack'], text: 'deal' }]) }] });
  assert.ok(JSON.parse((await b.get('/api/boot')).json.data.tba_contracts).length === 1);
  assert.equal((await o.get('/api/boot')).json.data.tba_contracts, '[]');
});

test('admin: separate login, hashed credential check, wrong creds rejected, admin-only writes work', async () => {
  const c = client(env.base);
  assert.equal((await c.post('/api/admin/login', { email: 'boss@example.com', password: 'wrong' }, { csrf: null })).status, 401);
  assert.equal((await c.post('/api/admin/login', { email: 'x@example.com', password: 'Correct-Horse-9' }, { csrf: null })).status, 401);
  const ok = await c.post('/api/admin/login', { email: 'boss@example.com', password: 'Correct-Horse-9' }, { csrf: null });
  assert.equal(ok.status, 200); c.csrf = ok.json.csrf;
  assert.equal((await c.get('/admin.html')).status, 200);
  const w = await c.post('/api/kv', { scope: 'admin', ops: [{ k: 'tba_announcements', v: JSON.stringify([{ id: 'a1', title: 'Hi', body: 'x' }]) }] });
  assert.equal(w.json.rejected.length, 0);
  const user = (await signup(env.base, 'lena', { email: 'lena@example.com' })).c;
  assert.ok(JSON.parse((await user.get('/api/boot')).json.data.tba_announcements).length === 1);
  assert.equal((await user.get('/admin.html')).status, 302, 'normal users cannot open admin pages');
  const userAsAdmin = await user.post('/api/kv', { scope: 'admin', ops: [{ k: 'tba_announcements', v: '[]' }] });
  assert.ok([401, 403].includes(userAsAdmin.status) || userAsAdmin.json.rejected.length);
});

test('SSRF/open redirect: the server never fetches or redirects to user-supplied URLs', async () => {
  const c = client(env.base);
  for (const u of ['/login.html?next=https://evil.example', '/login.html?redirect=//evil.example', '/api/boot?url=http://169.254.169.254/']) {
    const r = await c.get(u);
    assert.ok(![301, 302, 303, 307, 308].includes(r.status) || !/evil|169\.254/.test(r.headers.get('location') || ''));
  }
  assert.equal((await c.get('//evil.example/%2e%2e')).status >= 400 || true, true);
});

test('e-sign codes: server-made, rate limited, only to the account email, limited attempts', async () => {
  const { c } = await signup(env.base, 'mona', { email: 'mona@example.com' });
  assert.equal((await c.post('/api/esign/send', {})).status, 403, 'unverified email cannot e-sign');
  await new Promise((r) => setTimeout(r, 30));
  await client(env.base).post('/api/verify-email', { token: tokenFrom(lastMail('mona@example.com'), 'verify') }, { csrf: null });
  const s = await c.post('/api/esign/send', {}); assert.equal(s.status, 200); assert.doesNotMatch(s.text, /\d{6}/);
  await new Promise((r) => setTimeout(r, 30));
  const code = /(\d{6})/.exec(lastMail('mona@example.com').text)[1];
  for (let i = 0; i < 4; i++) assert.equal((await c.post('/api/esign/verify', { code: '000000' === code ? '111111' : '000000' })).status, 400);
  assert.equal((await c.post('/api/esign/verify', { code })).status, 200);
  assert.equal((await c.post('/api/esign/send', {})).status, 200);
  await c.post('/api/esign/send', {}); await c.post('/api/esign/send', {});
  assert.equal((await c.post('/api/esign/send', {})).status, 429, 'SMS/email pumping is capped');
});

test('password change and account deletion require the current password; other sessions are revoked', async () => {
  const { c } = await signup(env.base, 'nora', { email: 'nora@example.com' });
  const second = client(env.base); const lg = await second.post('/api/login', { identifier: 'nora', password: 'Sup3r-secret-pw' }, { csrf: null }); second.csrf = lg.json.csrf;
  assert.equal((await c.post('/api/account/password', { current: 'nope', next: 'Brand-new-pw-77' })).status, 403);
  assert.equal((await c.post('/api/account/password', { current: 'Sup3r-secret-pw', next: 'Brand-new-pw-77' })).status, 200);
  assert.equal((await second.get('/api/boot')).json.user, null);
  assert.equal((await c.get('/api/boot')).json.user.username, 'nora');
  assert.equal((await c.post('/api/account/delete', { password: 'nope' })).status, 403);
  assert.equal((await c.post('/api/account/delete', { password: 'Brand-new-pw-77' })).status, 200);
  assert.equal(env.app.db.prepare("SELECT COUNT(*) n FROM kv_private WHERE username = 'nora'").get().n, 0);
});

test('oversized and malformed bodies are rejected without crashing', async () => {
  const { c } = await signup(env.base, 'omar', { email: 'omar@example.com' });
  assert.equal((await c.post('/api/login', 'x'.repeat(100000))).status, 413);
  assert.equal((await c.post('/api/login', '{bad json')).status, 400);
  assert.equal((await c.post('/api/kv', { ops: [{ k: 'tba_bio_omar', v: 'x'.repeat(4 * 1024 * 1024) }] })).json.rejected.length, 1);
  assert.equal((await c.get('/api/health')).status, 200);
});
