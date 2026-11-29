'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, signup, client } = require('./helpers');
const { loadConfig } = require('../config');

let env;
test.before(async () => { env = await startApp({ operatorName: 'Test Co', contactEmail: 'help@test.example', limits: { signupPerIpPerHour: 1000, apiPerIpPerMin: 100000 } }); });
test.after(async () => { await env.close(); });
const mk = async (u) => (await signup(env.base, u, { email: u + '@example.com' })).c;

test('operator details come from settings, and production refuses to start without them', async () => {
  const boot = (await client(env.base).get('/api/boot')).json;
  assert.equal(boot.site.operator, 'Test Co'); assert.equal(boot.site.contactEmail, 'help@test.example');
  const base = { nodeEnv: 'production', publicBaseUrl: 'https://x.example', adminEmail: 'a@x.example', adminPasswordHash: 'scrypt$1$1$1$a$b', mailProvider: 'resend', mailApiKey: 'k' };
  assert.throws(() => loadConfig(base), /OPERATOR_NAME/);
  assert.throws(() => loadConfig(Object.assign({}, base, { operatorName: 'Co' })), /CONTACT_EMAIL/);
  assert.doesNotThrow(() => loadConfig(Object.assign({}, base, { operatorName: 'Co', contactEmail: 'h@x.example' })));
});

test('support requests and reports email the site operator', async () => {
  const u = await mk('helper1');
  await u.post('/api/kv', { ops: [{ k: 'tba_support_requests', v: JSON.stringify([{ id: 's1', from: 'helper1', topic: 'account', message: 'help' }]) }] });
  await new Promise((r) => setTimeout(r, 40));
  const m = env.app.mailer.outbox.filter((x) => x.to === 'help@test.example');
  assert.equal(m.length, 1); assert.match(m[0].subject, /support request/i); assert.doesNotMatch(m[0].text, /help$/);
});

test('network: connections need both sides to agree, and lists are server-owned', async () => {
  const a = await mk('neta'), b = await mk('netb'), c = await mk('netc');
  assert.equal((await a.post('/api/network/request', { to: 'netb' })).json.state, 'pending');
  assert.equal((await a.post('/api/network/respond', { to: 'netb', accept: true })).status, 404, 'requester cannot accept for the other side');
  assert.equal(JSON.parse((await a.get('/api/boot')).json.data.tba_network_neta || '[]').length, 0);
  const incoming = (await b.get('/api/messages')).json.network; assert.equal(incoming[0].requester, 'neta');
  assert.equal((await b.post('/api/network/respond', { to: 'neta', accept: true })).json.state, 'connected');
  const bootA = (await a.get('/api/boot')).json.data; assert.deepEqual(JSON.parse(bootA.tba_network_neta), ['netb']);
  assert.deepEqual(JSON.parse((await c.get('/api/boot')).json.data.tba_network_netb), ['neta'], 'connections are public on profiles');
  const forge = await c.post('/api/kv', { ops: [{ k: 'tba_network_netc', v: '["neta","netb"]' }, { k: 'tba_network_neta', v: '["netc"]' }] });
  assert.equal(forge.json.rejected.length, 2, 'nobody can write a connection list');
  assert.equal((await b.post('/api/network/remove', { to: 'neta' })).status, 200);
  assert.equal((await a.get('/api/boot')).json.data.tba_network_neta, undefined);
  await a.post('/api/network/request', { to: 'netc' }); await c.post('/api/network/respond', { to: 'neta', accept: false });
  assert.equal((await a.post('/api/network/request', { to: 'netc' })).status, 403, 'decline sticks');
  assert.equal((await a.post('/api/network/request', { to: 'ghost_user' })).status, 404);
});

test('deleting an account removes its connections from other people', async () => {
  const a = await mk('dela'), b = await mk('delb');
  await a.post('/api/network/request', { to: 'delb' }); await b.post('/api/network/respond', { to: 'dela', accept: true });
  assert.ok((await b.get('/api/boot')).json.data.tba_network_delb);
  await a.post('/api/account/delete', { password: 'Sup3r-secret-pw' });
  assert.equal((await b.get('/api/boot')).json.data.tba_network_delb, undefined);
});

test('account export includes shared items, connections and messages; old security records are pruned', async () => {
  const a = await mk('exp1'), b = await mk('exp2');
  await a.post('/api/messages/request', { to: 'exp2', text: 'hello' });
  await a.post('/api/kv', { ops: [{ k: 'tba_outreach', v: JSON.stringify([{ id: 'o1', author: 'exp1', title: 'T' }]) }] });
  const ex = (await a.get('/api/account/export')).json;
  assert.equal(ex.messages.length, 1); assert.equal(ex.shared.tba_outreach[0].id, 'o1'); assert.ok(Array.isArray(ex.connections));
  assert.doesNotMatch(JSON.stringify(ex), /scrypt|pw_hash/);
  env.app.db.prepare("INSERT INTO audit (at, actor, action) VALUES ('2020-01-01T00:00:00.000Z', 'old', 'login')").run();
  const fresh = await startApp({ dataDir: env.app.config.dataDir });
  // a second server on the same data runs housekeeping at startup
  assert.equal(env.app.db.prepare("SELECT COUNT(*) n FROM audit WHERE actor = 'old'").get().n, 0);
  await fresh.app.close(); void b;
});

test('the member list can never be overwritten from the browser, and the server answers with the real list', async () => {
  const a = await mk('reg1'); await mk('reg2');
  const r = await a.post('/api/kv', { ops: [{ k: 'tba_local_accounts', v: '[]' }, { k: 'tba_reset_tokens', v: '{"x":1}' }] });
  assert.equal(r.json.rejected.length, 2);
  assert.ok(JSON.parse(r.json.values.tba_local_accounts).some((x) => x.username === 'reg2'));
  assert.equal(r.json.values.tba_reset_tokens, null);
});
