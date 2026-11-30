'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, client, signup } = require('./helpers');

let env, adm;
test.before(async () => {
  env = await startApp({ backupKeep: 2, limits: { signupPerIpPerHour: 1000, apiPerIpPerMin: 100000 } });
  adm = client(env.base);
  const r = await adm.post('/api/admin/login', { email: 'boss@example.com', password: 'Correct-Horse-9' }, { csrf: null });
  adm.csrf = r.json.csrf;
});
test.after(async () => { await env.close(); });

test('every admin endpoint refuses visitors and ordinary users', async () => {
  const user = (await signup(env.base, 'normie', { email: 'normie@example.com' })).c;
  for (const who of [client(env.base), user]) {
    for (const p of ['/api/admin/overview', '/api/admin/audit', '/api/admin/backups', '/api/admin/user/normie', '/api/admin/user/normie/export']) assert.equal((await who.get(p)).status, 401, p);
    for (const p of ['/api/admin/backup', '/api/admin/restore-user', '/api/admin/user/delete', '/api/admin/user/signout', '/api/admin/user/send-reset', '/api/admin/user/verify-email']) {
      const r = await who.post(p, { username: 'normie', confirm: 'normie' });
      assert.ok([401, 403].includes(r.status), p + ' -> ' + r.status);
    }
  }
  assert.equal((await adm.post('/api/admin/backup', {}, { csrf: 'nope' })).status, 403, 'admin writes need the CSRF token too');
  assert.equal((await adm.post('/api/admin/backup', {}, { origin: 'https://evil.example' })).status, 403);
});

test('overview and audit log report what has happened', async () => {
  await signup(env.base, 'ov1', { email: 'ov1@example.com' });
  await client(env.base).post('/api/login', { identifier: 'ov1', password: 'wrong-pass-1' }, { csrf: null });
  const o = (await adm.get('/api/admin/overview')).json;
  assert.ok(o.accounts >= 1 && o.unverified >= 1 && o.failedLogins24h >= 1); assert.ok(o.backupWarning);
  const a = (await adm.get('/api/admin/audit?action=login-failed')).json;
  assert.ok(a.rows.length && a.rows.every((r) => r.action === 'login-failed')); assert.ok(a.actions.includes('signup'));
  assert.doesNotMatch(JSON.stringify(a), /pw_hash|scrypt\$/);
  assert.equal((await adm.get('/api/admin/audit?action=' + encodeURIComponent("x' OR 1=1 --"))).status, 200);
});

test('backups: snapshot, list, prune to the keep limit, and restore one person from it', async () => {
  const u = (await signup(env.base, 'resto', { email: 'resto@example.com' })).c;
  await u.post('/api/kv', { ops: [{ k: 'tba_bio_resto', v: '"my precious bio"' }, { k: 'tba_notif_prefs_resto', v: '{"a":1}' }] });
  const b1 = (await adm.post('/api/admin/backup', {})).json; assert.match(b1.name, /^app-\d{8}-\d{6}\.sqlite$/);
  await u.post('/api/kv', { ops: [{ k: 'tba_bio_resto', v: '"vandalised"' }, { k: 'tba_notif_prefs_resto', v: null }] });
  const r = (await adm.post('/api/admin/restore-user', { backup: b1.name, username: 'resto' })).json;
  assert.equal(r.restoredValues >= 2, true);
  const boot = (await u.get('/api/boot')).json.data;
  assert.equal(boot.tba_bio_resto, '"my precious bio"'); assert.equal(boot.tba_notif_prefs_resto, '{"a":1}');
  for (const bad of ['../../etc/passwd', 'app-1.sqlite', '/tmp/x', 'app-20200101-000000.sqlite']) assert.ok([400, 404].includes((await adm.post('/api/admin/restore-user', { backup: bad, username: 'resto' })).status), bad);
  await adm.post('/api/admin/backup', {}); await adm.post('/api/admin/backup', {});
  const list = (await adm.get('/api/admin/backups')).json.backups;
  assert.equal(list.length, 2, 'older backups are pruned');
  const fs = require('fs'); const path = require('path');
  assert.equal((fs.statSync(path.join(env.app.config.dataDir, 'backups', list[0].name)).mode & 0o777), 0o600);
});

test('a deleted account can be brought back from a backup', async () => {
  const u = (await signup(env.base, 'gone', { email: 'gone@example.com' })).c;
  await u.post('/api/kv', { ops: [{ k: 'tba_bio_gone', v: '"still here"' }] });
  const bb = await adm.post('/api/admin/backup', {}); const b = bb.json; assert.ok(b && b.name, bb.status + ' ' + bb.text);
  assert.equal((await u.post('/api/account/delete', { password: 'Sup3r-secret-pw' })).status, 200);
  assert.equal((await adm.get('/api/admin/user/gone')).status, 404);
  const rr = await adm.post('/api/admin/restore-user', { backup: b.name, username: 'gone' }); assert.equal(rr.status, 200, rr.text + ' ' + b.name);
  const back = client(env.base);
  assert.equal((await back.post('/api/login', { identifier: 'gone', password: 'Sup3r-secret-pw' }, { csrf: null })).status, 200);
});

test('user tools: details, sign out everywhere, verify email, send reset, export, guarded delete', async () => {
  const u = (await signup(env.base, 'tooly', { email: 'tooly@example.com' })).c;
  const d = (await adm.get('/api/admin/user/tooly')).json; assert.equal(d.emailVerified, false); assert.equal(d.sessions, 1);
  assert.doesNotMatch(JSON.stringify(d), /pw_hash|scrypt/);
  assert.equal((await adm.post('/api/admin/user/verify-email', { username: 'tooly' })).status, 200);
  assert.equal((await adm.get('/api/admin/user/tooly')).json.emailVerified, true);
  await adm.post('/api/admin/user/send-reset', { username: 'tooly' }); await new Promise((r) => setTimeout(r, 30));
  assert.ok(env.app.mailer.outbox.filter((m) => m.to === 'tooly@example.com').pop().text.includes(env.base + '/login.html?reset='));
  assert.equal((await adm.post('/api/admin/user/signout', { username: 'tooly' })).status, 200);
  assert.equal((await u.get('/api/boot')).json.user, null);
  const ex = (await adm.get('/api/admin/user/tooly/export')).json; assert.equal(ex.account.username, 'tooly'); assert.doesNotMatch(JSON.stringify(ex), /scrypt|password_hash/);
  assert.equal((await adm.post('/api/admin/user/delete', { username: 'tooly' })).status, 400, 'needs typed confirmation');
  assert.equal((await adm.post('/api/admin/user/delete', { username: 'tooly', confirm: 'tooly' })).status, 200);
  assert.equal((await adm.get('/api/admin/user/tooly')).status, 404);
  assert.equal((await adm.post('/api/admin/user/delete', { username: '../x', confirm: '../x' })).status, 404);
  const log = (await adm.get('/api/admin/audit?action=admin-user-delete')).json.rows; assert.ok(log.length);
});

test('announcements are images only: SVG, scripts and oversized data are refused', async () => {
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const post = (list) => adm.post('/api/kv', { scope: 'admin', ops: [{ k: 'tba_announcements', v: JSON.stringify(list) }] });
  assert.equal((await post([{ id: 'a1', image: png, alt: 'x', audience: 'all', createdAt: new Date().toISOString() }])).json.rejected.length, 0);
  for (const bad of ['data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+', 'data:text/html;base64,PHNjcmlwdD4=', 'javascript:alert(1)', 'https://evil.example/x.png', png + '"><script>', 'data:image/png;base64,' + 'A'.repeat(1700000)]) {
    assert.ok((await post([{ id: 'b', image: bad, audience: 'all' }])).json.rejected.includes('tba_announcements'), bad.slice(0, 30));
  }
  assert.ok((await post([{ id: 'c', image: png, audience: 'everyone' }])).json.rejected.length === 1, 'bad audience');
  const user = (await signup(env.base, 'seesann', { email: 'seesann@example.com' })).c;
  const boot = JSON.parse((await user.get('/api/boot')).json.data.tba_announcements);
  assert.equal(boot.length, 1); assert.equal(boot[0].image, '/api/announcement-image/a1', 'pages get a link, not the picture');
  const img = await fetch(env.base + '/api/announcement-image/a1', { headers: { cookie: Object.entries(user.jar).map(([k, v]) => k + '=' + v).join('; ') } });
  assert.equal(img.status, 200); assert.equal(img.headers.get('content-type'), 'image/png'); assert.match(img.headers.get('content-security-policy'), /sandbox/);
  assert.equal((await fetch(env.base + '/api/announcement-image/a1')).status, 401, 'signed-out visitors cannot fetch it');
  assert.equal((await user.post('/api/kv', { ops: [{ k: 'tba_announcements', v: '[]' }] })).json.rejected.length, 1, 'users cannot post announcements');
});

test('posting an announcement through the admin endpoint: validated, listed, served, deletable', async () => {
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const big = 'data:image/jpeg;base64,' + 'A'.repeat(1400000);
  const r = await adm.post('/api/admin/announcements/create', { image: big, alt: 'big one', audience: 'business' });
  assert.equal(r.status, 200, r.text.slice(0, 100));
  const list = JSON.parse(r.json.announcements); const mine = list.find((x) => x.alt === 'big one');
  assert.match(mine.image, /^\/api\/announcement-image\/an_/);
  const creator = (await signup(env.base, 'creatorann', { email: 'creatorann@example.com' })).c;
  const jar = (c) => Object.entries(c.jar).map(([k, v]) => k + '=' + v).join('; ');
  assert.equal((await fetch(env.base + mine.image, { headers: { cookie: jar(creator) } })).status, 404, 'a creator cannot fetch a business-only image');
  assert.equal((await fetch(env.base + mine.image, { headers: { cookie: jar(adm) } })).status, 200, 'admin can');
  for (const bad of [{ image: 'data:image/svg+xml;base64,PHN2Zz4=', audience: 'all' }, { image: png, audience: 'nobody' }, { image: 'nope', audience: 'all' }, {}]) assert.equal((await adm.post('/api/admin/announcements/create', bad)).status, 400, JSON.stringify(bad).slice(0, 40));
  assert.ok([401, 403].includes((await creator.post('/api/admin/announcements/create', { image: png, audience: 'all' })).status));
  assert.ok([401, 403].includes((await client(env.base).post('/api/admin/announcements/create', { image: png, audience: 'all' })).status));
  const del = await adm.post('/api/admin/announcements/delete', { id: mine.image.split('/').pop() });
  assert.equal(JSON.parse(del.json.announcements).some((x) => x.alt === 'big one'), false);
  assert.equal((await fetch(env.base + mine.image, { headers: { cookie: jar(adm) } })).status, 404);
});
