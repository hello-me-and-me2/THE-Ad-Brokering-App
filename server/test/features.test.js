'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, signup } = require('./helpers');

let env;
test.before(async () => { env = await startApp({ limits: { signupPerIpPerHour: 1000, apiPerIpPerMin: 100000 } }); });
test.after(async () => { await env.close(); });
const mk = async (u) => (await signup(env.base, u, { email: u + '@example.com' })).c;
async function connect(a, b, an, bn) { await a.post('/api/messages/request', { to: bn }); await b.post('/api/messages/respond', { to: an, accept: true }); }
const poll = async (c) => (await c.get('/api/messages')).json;

test('read receipts: shown only to a connected pair, only up to what was really read, and switchable off', async () => {
  const a = await mk('rra'), b = await mk('rrb'), c = await mk('rrc');
  await connect(a, b, 'rra', 'rrb');
  const s1 = (await a.post('/api/messages/send', { to: 'rrb', message: { text: 'one' } })).json.id;
  const s2 = (await a.post('/api/messages/send', { to: 'rrb', message: { text: 'two' } })).json.id;
  assert.equal((await poll(a)).convos[0].peerRead, 0, 'not read yet');
  await b.post('/api/messages/read', { with: 'rra', upTo: s1 });
  assert.equal((await poll(a)).convos[0].peerRead, s1);
  await b.post('/api/messages/read', { with: 'rra', upTo: 99999999 });
  assert.equal((await poll(a)).convos[0].peerRead, s2, 'cannot claim to have read messages that do not exist yet');
  await b.post('/api/messages/read', { with: 'rra', upTo: 1 });
  assert.equal((await poll(a)).convos[0].peerRead, s2, 'never goes backwards');
  assert.equal((await c.post('/api/messages/read', { with: 'rra', upTo: 5 })).status, 404, 'strangers cannot mark anything');
  await b.post('/api/kv', { ops: [{ k: 'tba_privacy_rrb', v: '{"receipts":false,"typing":true}' }] });
  assert.equal((await poll(a)).convos[0].peerRead, 0, 'turning receipts off hides them from the other side too');
  assert.equal((await poll(b)).convos[0].peerRead, 0, 'and hides theirs from you (it is mutual)');
});

test('typing indicator: short-lived, only for the pair, rate limited, and can be switched off', async () => {
  const a = await mk('tya'), b = await mk('tyb'), c = await mk('tyc');
  await connect(a, b, 'tya', 'tyb');
  assert.equal((await poll(b)).convos[0].typing, false);
  assert.equal((await a.post('/api/messages/typing', { to: 'tyb' })).status, 200);
  assert.equal((await poll(b)).convos[0].typing, true);
  assert.equal((await poll(a)).convos[0].typing, false, 'you never see your own');
  assert.equal((await c.post('/api/messages/typing', { to: 'tya' })).status, 404);
  await b.post('/api/kv', { ops: [{ k: 'tba_privacy_tyb', v: '{"receipts":true,"typing":false}' }] });
  assert.equal((await poll(b)).convos[0].typing, false);
  let last; for (let i = 0; i < 45; i++) last = await a.post('/api/messages/typing', { to: 'tyb' });
  assert.equal(last.status, 429);
});

test('trust numbers are public, computed from real activity, and need enough samples', async () => {
  const a = await mk('tra'), b = await mk('trb');
  await connect(a, b, 'tra', 'trb');
  const boot0 = JSON.parse((await b.get('/api/boot')).json.data.tba_trust);
  assert.equal(boot0.trb.replyHours, null); assert.ok(boot0.tra.since); assert.equal(boot0.tra.deals, 0);
  assert.equal(JSON.stringify(boot0).includes('@example.com'), false, 'no personal details in the public numbers');
});

test('the help assistant records questions it could not answer, without a name', async () => {
  const a = await mk('hma');
  assert.equal((await a.post('/api/assistant/miss', { q: 'how do I pay with bitcoin?' })).status, 200);
  const row = env.app.db.prepare("SELECT actor, detail FROM audit WHERE action = 'help-miss'").get();
  assert.equal(row.actor, null); assert.equal(row.detail, 'how do I pay with bitcoin?');
  await a.post('/api/assistant/miss', { q: 'x'.repeat(500) });
  assert.equal(env.app.db.prepare("SELECT detail FROM audit WHERE action = 'help-miss' ORDER BY id DESC").get().detail.length, 120);
  const { client } = require('./helpers');
  assert.ok([401, 403].includes((await client(env.base).post('/api/assistant/miss', { q: 'hi' })).status));
});
