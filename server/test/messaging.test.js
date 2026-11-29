'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, signup } = require('./helpers');

let env;
test.before(async () => { env = await startApp({ limits: { signupPerIpPerHour: 1000, apiPerIpPerMin: 100000 } }); });
test.after(async () => { await env.close(); });
const mk = async (u) => (await signup(env.base, u, { email: u + '@example.com' })).c;

test('request → accept → chat, both sides see the same conversation in order', async () => {
  const a = await mk('amy'), b = await mk('ben');
  assert.equal((await a.post('/api/messages/send', { to: 'ben', message: { text: 'hi' } })).status, 403, 'cannot message before being accepted');
  assert.equal((await a.post('/api/messages/request', { to: 'ben', text: 'Hello Ben, loved your channel' })).status, 200);
  let bl = (await b.get('/api/messages')).json;
  assert.equal(bl.convos[0].state, 'pending'); assert.equal(bl.convos[0].requester, 'amy'); assert.equal(bl.messages[0].mine, false);
  assert.equal((await b.post('/api/messages/send', { to: 'amy', message: { text: 'yo' } })).status, 403);
  assert.equal((await a.post('/api/messages/respond', { to: 'ben', accept: true })).status, 404, 'requester cannot accept their own request');
  assert.equal((await b.post('/api/messages/respond', { to: 'amy', accept: true })).status, 200);
  assert.equal((await b.post('/api/messages/send', { to: 'amy', message: { text: 'Thanks!' } })).status, 200);
  assert.equal((await a.post('/api/messages/send', { to: 'ben', message: { type: 'offer', amount: 1500, videos: 2, deliverables: '2 reels', timeline: '3 weeks' } })).status, 200);
  const al = (await a.get('/api/messages')).json;
  assert.deepEqual(al.messages.map((m) => m.mine), [true, false, true]);
  assert.equal(al.messages[2].body.amount, 1500);
  const since = (await b.get('/api/messages?since=' + al.messages[1].id)).json;
  assert.equal(since.messages.length, 1);
});

test('outsiders see nothing; conversations are private to the two people', async () => {
  const c = await mk('cat');
  const l = (await c.get('/api/messages')).json;
  assert.deepEqual(l.convos, []); assert.deepEqual(l.messages, []);
  const boot = (await c.get('/api/boot')).json;
  assert.deepEqual(boot.messages.messages, []);
  assert.equal((await c.post('/api/messages/send', { to: 'amy', message: { text: 'spy' } })).status, 403);
});

test('decline is silent to the requester and blocks further requests; blocked users are unreachable', async () => {
  const d = await mk('dan'), e = await mk('eve');
  await d.post('/api/messages/request', { to: 'eve', text: 'hey' });
  assert.equal((await e.post('/api/messages/respond', { to: 'dan', accept: false })).status, 200);
  const dl = (await d.get('/api/messages')).json; assert.equal(dl.convos[0].state, 'pending', 'requester just sees pending');
  assert.equal((await d.post('/api/messages/request', { to: 'eve', text: 'again' })).status, 403);
  const f = await mk('fay'), g = await mk('gus');
  await g.post('/api/kv', { ops: [{ k: 'tba_blocked_gus', v: '["fay"]' }] });
  const r = await f.post('/api/messages/request', { to: 'gus', text: 'hi' });
  const none = await f.post('/api/messages/request', { to: 'does_not_exist', text: 'hi' });
  assert.equal(r.status, 403); assert.equal(none.status, 404);
});

test('message validation, size limits, forged contract links and rate limits', async () => {
  const h = await mk('hal'), i = await mk('ivo');
  await h.post('/api/messages/request', { to: 'ivo' }); await i.post('/api/messages/respond', { to: 'hal', accept: true });
  const bad = [{ text: '' }, { text: 5 }, { type: 'offer', amount: -1 }, { type: 'offer', amount: 'lots' }, { type: 'offer-decision', amount: 5, decision: 'maybe' }, { type: 'script', text: 'x' }, { type: 'contract', contractId: 'x', contractName: 'n', action: 'sent' }, null, 'str'];
  for (const m of bad) assert.equal((await h.post('/api/messages/send', { to: 'ivo', message: m })).status, 400, JSON.stringify(m));
  const long = await h.post('/api/messages/send', { to: 'ivo', message: { text: '<img src=x onerror=alert(1)>' + 'a'.repeat(5000) } });
  assert.equal(long.status, 200);
  const got = (await i.get('/api/messages')).json.messages.pop();
  assert.equal(got.body.text.length, 2000);
  // contract link must be a real contract you own, with that person as participant
  await h.post('/api/kv', { ops: [{ k: 'tba_contracts', v: JSON.stringify([{ id: 'k1', name: 'N', owner: 'hal', status: 'sent', participants: ['ivo'], versions: [{ text: 't' }], signatures: {} }]) }] });
  assert.equal((await h.post('/api/messages/send', { to: 'ivo', message: { type: 'contract', contractId: 'k1', contractName: 'N', action: 'sent' } })).status, 200);
  assert.equal((await i.post('/api/messages/send', { to: 'hal', message: { type: 'contract', contractId: 'k1', contractName: 'N', action: 'sent' } })).status, 400, 'cannot link to a contract you do not own');
  // recipient can see the contract but not change it
  const seen = JSON.parse((await i.get('/api/boot')).json.data.tba_contracts);
  assert.equal(seen.length, 1);
  const tamper = await i.post('/api/kv', { ops: [{ k: 'tba_contracts', v: JSON.stringify([Object.assign({}, seen[0], { status: 'agreed', name: 'HACKED' })]) }] });
  assert.equal(JSON.parse(tamper.json.values.tba_contracts)[0].name, 'N');
  let last; for (let n = 0; n < 70; n++) last = await h.post('/api/messages/send', { to: 'ivo', message: { text: 'spam ' + n } });
  assert.equal(last.status, 429);
});

test('request spam is capped and deleting an account removes its conversations', async () => {
  const j = await mk('jay'); let last;
  for (let n = 0; n < 22; n++) { await mk('target' + n); last = await j.post('/api/messages/request', { to: 'target' + n, text: 'hi' }); }
  assert.equal(last.status, 429);
  const k = await mk('kai'), l = await mk('lou');
  await k.post('/api/messages/request', { to: 'lou' });
  assert.equal((await k.post('/api/account/delete', { password: 'Sup3r-secret-pw' })).status, 200);
  assert.deepEqual((await l.get('/api/messages')).json.convos, []);
});
