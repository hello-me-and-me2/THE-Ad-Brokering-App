'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, signup } = require('./helpers');

let env;
test.before(async () => { env = await startApp(); });
test.after(async () => { await env.close(); });

test('signing is off by default: the server advertises it and the e-sign endpoints do not exist', async () => {
  const { c } = await signup(env.base, 'drafty');
  const boot = (await c.get('/api/boot')).json;
  assert.equal(boot.features.signing, false);
  assert.equal((await c.post('/api/esign/send', {})).status, 404);
  assert.equal((await c.post('/api/esign/verify', { code: '123456' })).status, 404);
});

test('a contract can never be stored as signed or carry a signature', async () => {
  const { c } = await signup(env.base, 'drafty2', { email: 'd2@example.com' });
  const forged = { id: 'c1', owner: 'drafty2', status: 'signed', participants: ['x'], signatures: { me: { username: 'drafty2', signedAt: 'now' }, x: { username: 'x' } }, versions: [{ text: 'hi' }] };
  const r = await c.post('/api/kv', { ops: [{ k: 'tba_contracts', v: JSON.stringify([forged]) }] });
  const stored = JSON.parse(r.json.values.tba_contracts)[0];
  assert.equal(stored.status, 'agreed');
  assert.deepEqual(Object.values(stored.signatures), [null, null]);
  const boot = JSON.parse((await c.get('/api/boot')).json.data.tba_contracts)[0];
  assert.equal(boot.status, 'agreed');
});
