'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const http = require('http');
const { startApp, client, signup } = require('./helpers');
const { b64u, fromB64u } = require('../push');

const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
const vapid = crypto.createECDH('prime256v1'); vapid.generateKeys();
const authSecret = crypto.randomBytes(16);
let env, pushHits, pushServer, pushUrl;

test.before(async () => {
  pushHits = [];
  pushServer = http.createServer((req, res) => { const ch = []; req.on('data', (c) => ch.push(c)); req.on('end', () => { pushHits.push({ headers: req.headers, body: Buffer.concat(ch) }); res.writeHead(201); res.end(); }); });
  await new Promise((r) => pushServer.listen(0, '127.0.0.1', r));
  pushUrl = 'http://127.0.0.1:' + pushServer.address().port + '/push/abc';
  env = await startApp({ pushAllowAnyHost: true, vapidPublicKey: b64u(vapid.getPublicKey()), vapidPrivateKey: b64u(vapid.getPrivateKey()), operatorName: 'Test Co', contactEmail: 'help@test.example', limits: { signupPerIpPerHour: 1000, apiPerIpPerMin: 100000 } });
});
test.after(async () => { await env.close(); pushServer.close(); });
const mk = async (u, extra) => (await signup(env.base, u, Object.assign({ email: u + '@example.com' }, extra))).c;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const mails = (to) => env.app.mailer.outbox.filter((m) => m.to === to);
const asBusiness = async (u) => (await signup(env.base, u, { email: u + '@example.com', role: 'business' })).c;
async function adminClient() { const c = client(env.base); const r = await c.post('/api/admin/login', { email: 'boss@example.com', password: 'Correct-Horse-9' }, { csrf: null }); c.csrf = r.json.csrf; return c; }

test('signed-in devices: listed, revocable one at a time or all others, never someone else\'s', async () => {
  const a = await mk('sess1'); const other = await mk('sess2');
  const second = client(env.base); const l = await second.post('/api/login', { identifier: 'sess1', password: 'Sup3r-secret-pw' }, { csrf: null }); second.csrf = l.json.csrf;
  const list = (await a.get('/api/account/sessions')).json.sessions;
  assert.equal(list.length, 2); assert.equal(list.filter((s) => s.current).length, 1);
  assert.doesNotMatch(JSON.stringify(list), /id_hash|csrf/);
  const theirs = (await other.get('/api/account/sessions')).json.sessions[0].id;
  assert.equal((await a.post('/api/account/sessions/revoke', { id: theirs })).json.removed, 0, 'cannot revoke another account\'s session');
  assert.equal((await a.post('/api/account/sessions/revoke', { id: list.find((s) => s.current).id })).json.removed, 0, 'the current session is not revoked this way');
  const o = list.find((s) => !s.current);
  assert.equal((await a.post('/api/account/sessions/revoke', { id: o.id })).json.removed, 1);
  assert.equal((await second.get('/api/boot')).json.user, null, 'the other device is signed out');
  const third = client(env.base); await third.post('/api/login', { identifier: 'sess1', password: 'Sup3r-secret-pw' }, { csrf: null });
  assert.equal((await a.post('/api/account/sessions/revoke-others', {})).json.removed, 1);
  assert.equal((await a.post('/api/account/sessions/revoke', { id: 'not-hex' })).status, 400);
  assert.equal((await client(env.base).get('/api/account/sessions')).status, 401);
});

test('a sign-in from a browser we haven\'t seen sends an email; the same browser again does not', async () => {
  await mk('dev1'); await wait(30);
  const before = mails('dev1@example.com').length;
  const fresh = client(env.base); await fresh.post('/api/login', { identifier: 'dev1', password: 'Sup3r-secret-pw' }, { csrf: null }); await wait(40);
  const after1 = mails('dev1@example.com');
  assert.equal(after1.length, before + 1); assert.match(after1[after1.length - 1].subject, /New sign-in/); assert.doesNotMatch(after1[after1.length - 1].text.replace(/https?:\/\/\S+/g, ''), /\d+\.\d+\.\d+\.\d+/, 'no IP address in the email');
  await fresh.post('/api/login', { identifier: 'dev1', password: 'Sup3r-secret-pw' }, { csrf: null }); await wait(40);
  assert.equal(mails('dev1@example.com').length, before + 1, 'known browser: no new email');
});

test('terms versions: a stale acceptance blocks the app until the person accepts the current terms', async () => {
  const a = await mk('terms1');
  assert.equal((await a.get('/api/boot')).json.data.tba_terms_accepted, '1');
  assert.equal((await a.get('/api/boot')).json.site.termsVersion, env.app.config.termsVersion);
  env.app.db.prepare("UPDATE accounts SET terms_version = '2020-01-01' WHERE username = 'terms1'").run();
  assert.equal((await a.get('/api/boot')).json.data.tba_terms_accepted, undefined);
  assert.equal((await a.post('/api/account/accept-terms', {})).status, 200);
  assert.equal((await a.get('/api/boot')).json.data.tba_terms_accepted, '1');
  assert.equal((await client(env.base).post('/api/account/accept-terms', {}, { csrf: null })).status, 403);
});

test('team accounts: invite, join, act as the business, but never change the account itself', async () => {
  const owner = await asBusiness('bizteam');
  const peer = await mk('peerteam');
  assert.equal((await (await mk('creatorteam')).post('/api/team/invite', { email: 'x@example.com', name: 'X' })).status, 403, 'only business accounts have teams');
  assert.equal((await owner.post('/api/team/invite', { email: 'bad', name: 'A' })).status, 400);
  assert.equal((await owner.post('/api/team/invite', { email: 'alex@example.com', name: 'Alex' })).status, 200); await wait(40);
  const inv = mails('alex@example.com')[0]; assert.ok(inv); const token = /team=([A-Za-z0-9_-]+)/.exec(inv.text)[1];
  assert.equal((await owner.post('/api/team/invite', { email: 'bizteam@example.com', name: 'Dup' })).status, 200, 'same answer for an address already in use');
  await wait(40); assert.equal(mails('bizteam@example.com').filter((m) => /invited/.test(m.subject)).length, 0, 'but no invite is sent');
  const anon = client(env.base);
  assert.equal((await anon.post('/api/team/accept', { token, name: 'Alex', password: 'password123' }, { csrf: null })).status, 400, 'weak password');
  assert.equal((await anon.post('/api/team/accept', { token: 'junk', name: 'Alex', password: 'Correct-team-pw-1' }, { csrf: null })).status, 400);
  assert.equal((await anon.post('/api/login', { identifier: 'alex@example.com', password: 'Correct-team-pw-1' }, { csrf: null })).status, 401, 'cannot sign in before accepting');
  assert.equal((await anon.post('/api/team/accept', { token, name: 'Alex Rivera', password: 'Correct-team-pw-1' }, { csrf: null })).status, 200);
  assert.equal((await anon.post('/api/team/accept', { token, name: 'Alex', password: 'Another-team-pw-2' }, { csrf: null })).status, 400, 'single use');
  const t = client(env.base); const lg = await t.post('/api/login', { identifier: 'Alex@Example.com', password: 'Correct-team-pw-1' }, { csrf: null });
  assert.equal(lg.status, 200); assert.equal(lg.json.username, 'bizteam'); t.csrf = lg.json.csrf;
  const boot = (await t.get('/api/boot')).json; assert.equal(boot.user.username, 'bizteam'); assert.equal(boot.user.actorName, 'Alex Rivera');
  for (const [path, b] of [['/api/account/password', { current: 'x', next: 'Whatever-new-1' }], ['/api/account/email', { email: 'z@example.com', password: 'x' }], ['/api/account/delete', { password: 'x' }], ['/api/team/invite', { email: 'q@example.com', name: 'Q' }], ['/api/team/remove', { id: 'x' }], ['/api/account/sessions/revoke-others', {}]]) assert.equal((await t.post(path, b)).status, 403, path);
  assert.equal((await t.get('/api/account/export')).status, 403); assert.equal((await t.get('/api/team')).status, 403); assert.equal((await t.get('/api/account/sessions')).status, 403);
  // acts as the business: messages go out as the business, marked with who wrote them
  await peer.post('/api/messages/request', { to: 'bizteam' }); assert.equal((await t.post('/api/messages/respond', { to: 'peerteam', accept: true })).status, 200);
  await t.post('/api/messages/send', { to: 'peerteam', message: { text: 'Hello from the team' } });
  const got = (await peer.get('/api/messages')).json.messages.pop(); assert.equal(got.body.text, 'Hello from the team'); assert.equal(got.body.by, 'Alex Rivera');
  const own = await owner.post('/api/messages/send', { to: 'peerteam', message: { text: 'Owner here' } }); assert.equal(own.status, 200);
  assert.equal((await peer.get('/api/messages')).json.messages.pop().body.by, undefined, 'the owner\'s own messages carry no teammate label');
  const spoof = await t.post('/api/messages/send', { to: 'peerteam', message: { text: 'sneaky', by: 'The CEO' } });
  assert.equal((await peer.get('/api/messages')).json.messages.pop().body.by, 'Alex Rivera', 'the label cannot be forged');
  // owner view + removal
  const team = (await owner.get('/api/team')).json; assert.equal(team.members.length, 1); assert.equal(team.members[0].state, 'active'); assert.doesNotMatch(JSON.stringify(team), /pw_hash|scrypt/);
  assert.equal((await owner.get('/api/account/sessions')).json.sessions.find((s) => s.by).by, 'Alex Rivera');
  assert.equal((await owner.post('/api/team/remove', { id: team.members[0].id })).status, 200);
  assert.equal((await t.get('/api/boot')).json.user, null, 'removal signs the teammate out immediately');
  assert.equal((await client(env.base).post('/api/login', { identifier: 'alex@example.com', password: 'Correct-team-pw-1' }, { csrf: null })).status, 401);
  void spoof;
});

test('team size is limited', async () => {
  const owner = await asBusiness('bigteam');
  for (let i = 0; i < 5; i++) assert.equal((await owner.post('/api/team/invite', { email: 'm' + i + '@bigteam.example', name: 'M' + i })).status, 200);
  assert.equal((await owner.post('/api/team/invite', { email: 'm9@bigteam.example', name: 'M9' })).status, 400);
});

test('channel proofs: only real channel addresses, a code to place in your bio, confirmed by an admin, shown publicly only once confirmed', async () => {
  const a = await mk('soc1'); const b = await mk('soc2'); const adm = await adminClient();
  for (const bad of ['http://youtube.com/@x', 'https://evil.example/@x', 'https://youtube.com.evil.example/@x', 'https://user:pw@youtube.com/@x', 'https://youtube.com:8443/@x', 'javascript:alert(1)', 'nope', 'https://youtube.com/']) assert.equal((await a.post('/api/social/request', { platform: 'youtube', url: bad })).status, 400, bad);
  assert.equal((await a.post('/api/social/request', { platform: 'myspace', url: 'https://youtube.com/@x' })).status, 400);
  const r = await a.post('/api/social/request', { platform: 'youtube', url: 'https://www.youtube.com/@soc1channel#frag' }); assert.equal(r.status, 200); assert.match(r.json.code, /^INTRO-[A-Z2-9]{6}$/);
  assert.equal((await a.post('/api/social/request', { platform: 'youtube', url: 'https://www.youtube.com/@other' })).status, 409);
  let boot = (await a.get('/api/boot')).json.data; const mine = JSON.parse(boot.tba_my_social); assert.equal(mine[0].status, 'pending'); assert.equal(mine[0].code, r.json.code);
  assert.equal((await b.get('/api/boot')).json.data.tba_social_soc1, undefined, 'pending proofs are not public');
  assert.equal((await a.post('/api/kv', { ops: [{ k: 'tba_social_soc1', v: '[{"platform":"youtube","status":"confirmed"}]' }] })).json.rejected.length, 1, 'cannot write your own confirmation');
  assert.equal((await a.post('/api/social/request', { platform: 'x', url: 'https://x.com/soc1' })).status, 200);
  const queue = (await adm.get('/api/admin/social')).json.requests; assert.equal(queue.filter((q) => q.username === 'soc1').length, 2); assert.equal(queue.find((q) => q.platform === 'youtube' && q.username === 'soc1').code, r.json.code);
  assert.ok([401, 403].includes((await a.post('/api/admin/social/decide', { id: r.json.id, confirm: true })).status), 'users cannot confirm their own');
  assert.equal((await adm.post('/api/admin/social/decide', { id: r.json.id, confirm: true })).status, 200);
  const pub = JSON.parse((await b.get('/api/boot')).json.data.tba_social_soc1); assert.equal(pub.length, 1); assert.equal(pub[0].platform, 'youtube'); assert.equal(pub[0].code, undefined);
  const xid = queue.find((q) => q.platform === 'x' && q.username === 'soc1').id;
  await adm.post('/api/admin/social/decide', { id: xid, confirm: false });
  assert.equal(JSON.parse((await a.get('/api/boot')).json.data.tba_my_social).find((s) => s.platform === 'x').status, 'rejected');
  assert.equal((await a.post('/api/social/request', { platform: 'x', url: 'https://x.com/soc1b' })).status, 200, 'a rejected request can be tried again');
});

test('push: only real subscriptions, only from the owner, encrypted for the browser, and it respects notification preferences', async () => {
  const a = await mk('push1'); const b = await mk('push2');
  const sub = { endpoint: pushUrl, keys: { p256dh: b64u(ua.getPublicKey()), auth: b64u(authSecret) } };
  assert.equal((await a.post('/api/push/subscribe', { subscription: { endpoint: 'https://x', keys: {} } })).status, 400);
  assert.equal((await a.post('/api/push/subscribe', { subscription: { endpoint: 'ftp://x/y', keys: sub.keys } })).status, 400);
  assert.equal((await a.post('/api/push/subscribe', { subscription: { endpoint: pushUrl, keys: { p256dh: 'AAAA', auth: 'AAAA' } } })).status, 400, 'junk keys');
  assert.equal((await a.post('/api/push/subscribe', { subscription: sub })).status, 200);
  assert.equal((await client(env.base).post('/api/push/subscribe', { subscription: sub }, { csrf: null })).status, 403);
  assert.equal((await a.get('/api/boot')).json.site.pushKey, b64u(vapid.getPublicKey()));
  pushHits.length = 0;
  await b.post('/api/messages/request', { to: 'push1', text: 'hello' }); await wait(300);
  assert.equal(pushHits.length, 1, 'a message request buzzes the person');
  const hit = pushHits[0]; assert.match(hit.headers.authorization, /^vapid t=.+, k=/); assert.equal(hit.headers['content-encoding'], 'aes128gcm'); assert.equal(hit.headers.ttl, '86400');
  // decrypt as the browser would
  const body = hit.body, salt = body.subarray(0, 16), idlen = body[20], asPub = body.subarray(21, 21 + idlen), ct = body.subarray(21 + idlen);
  const secret = ua.computeSecret(asPub); const hm = (k, d) => crypto.createHmac('sha256', k).update(d).digest(); const hk = (s, i, info, n) => hm(hm(s, i), Buffer.concat([info, Buffer.from([1])])).subarray(0, n);
  const ikm = hk(authSecret, secret, Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPub]), 32);
  const d = crypto.createDecipheriv('aes-128-gcm', hk(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16), hk(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12)); d.setAuthTag(ct.subarray(ct.length - 16));
  const payload = JSON.parse(Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]).toString().replace(/\x02$/, ''));
  assert.equal(payload.title, 'New message request'); assert.match(payload.body, /@push2/); assert.doesNotMatch(JSON.stringify(payload), /hello/, 'message text never goes through the push service'); assert.equal(payload.url, '/messaging.html');
  await a.post('/api/messages/respond', { to: 'push2', accept: true });
  await a.post('/api/kv', { ops: [{ k: 'tba_notif_prefs_push1', v: '{"messages":false}' }] });
  pushHits.length = 0; await b.post('/api/messages/send', { to: 'push1', message: { text: 'ping' } }); await wait(300);
  assert.equal(pushHits.length, 0, 'switched off in notification settings');
  assert.equal((await a.post('/api/push/unsubscribe', { endpoint: pushUrl })).status, 200);
  assert.equal(env.app.db.prepare('SELECT COUNT(*) n FROM push_subs').get().n, 0);
});

test('public profiles: opt-in only, escaped, no private details, and identical "not found" otherwise', async () => {
  const a = await mk('pubby'); const c = await mk('hidden1');
  await a.post('/api/kv', { ops: [{ k: 'tba_bio_pubby', v: 'Hi <script>alert(1)</script> & welcome' }, { k: 'tba_niche_pubby', v: 'Food "&" Drink' }, { k: 'tba_links_pubby', v: JSON.stringify([{ label: '<b>site</b>', url: 'https://example.com/x' }, { url: 'javascript:alert(1)' }]) }, { k: 'tba_portfolio_pubby', v: JSON.stringify([{ title: 'Reel <i>1</i>', brand: 'Acme', result: '1M views', year: '2026', link: 'https://example.com/r' }]) }] });
  const get = async (p) => fetch(env.base + p);
  assert.equal((await get('/u/pubby')).status, 404, 'off by default');
  const off = await (await get('/u/hidden1')).text(), none = await (await get('/u/doesnotexist')).text(); assert.equal(off, none, 'private looks exactly like missing');
  assert.equal((await a.post('/api/kv', { ops: [{ k: 'tba_public_profile_pubby', v: '{"on":true,"evil":1}' }] })).json.rejected.length, 0);
  const r = await get('/u/pubby'); const html = await r.text();
  assert.equal(r.status, 200); assert.doesNotMatch(html, /<script>alert|javascript:alert|pubby@example\.com|scrypt|<b>site<\/b>|<i>1<\/i>/);
  assert.match(html, /&lt;script&gt;/); assert.match(html, /Reel &lt;i&gt;1&lt;\/i&gt;/); assert.match(html, /rel="nofollow noopener noreferrer ugc"/); assert.match(html, /og:title/); assert.doesNotMatch(html, /<script/);
  assert.equal(JSON.parse((await a.get('/api/boot')).json.data.tba_public_profile_pubby).evil, undefined, 'stored in a fixed shape');
  const sm = await (await get('/sitemap.xml')).text(); assert.match(sm, new RegExp(env.base + '/u/pubby')); assert.doesNotMatch(sm, /hidden1/);
  const rb = await (await get('/robots.txt')).text(); assert.match(rb, /Disallow: \/api\//); assert.match(rb, new RegExp('Sitemap: ' + env.base));
  const st = await (await get('/.well-known/security.txt')).text(); assert.match(st, /Contact: mailto:help@test\.example/); assert.match(st, /Expires: /);
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  await a.post('/api/kv', { ops: [{ k: 'tba_profile_pic_pubby', v: png }] });
  const ph = await get('/u/pubby/photo'); assert.equal(ph.status, 200); assert.equal(ph.headers.get('content-type'), 'image/png');
  assert.equal((await get('/u/hidden1/photo')).status, 404);
  await a.post('/api/kv', { ops: [{ k: 'tba_public_profile_pubby', v: '{"on":false}' }] }); assert.equal((await get('/u/pubby')).status, 404, 'turning it off removes it at once');
});

test('portfolio, availability and saved replies are shape-checked; deliverables and reviews work for the people involved', async () => {
  const a = await mk('shape1'); const b = await mk('shape2'); const c = await mk('shape3');
  const big = await a.post('/api/kv', { ops: [{ k: 'tba_portfolio_shape1', v: JSON.stringify(Array.from({ length: 30 }, (_, i) => ({ title: 'T' + i }))) }, { k: 'tba_availability_shape1', v: JSON.stringify({ busy: [{ from: '2026-13-99', to: 'x' }] }) }, { k: 'tba_saved_replies_shape1', v: '"not a list"' }] });
  assert.equal(big.json.rejected.length, 2, 'too many portfolio items and a non-list of replies are refused');
  const ok = await a.post('/api/kv', { ops: [{ k: 'tba_availability_shape1', v: JSON.stringify({ busy: [{ from: '2026-12-01', to: '2026-12-10', note: 'Trip' }, { from: 'bad', to: 'bad' }] }) }] });
  assert.equal(JSON.parse(ok.json.values.tba_availability_shape1).busy.length, 1, 'bad dates dropped');
  assert.equal(JSON.parse((await c.get('/api/boot')).json.data.tba_availability_shape1).busy[0].note, 'Trip', 'availability is public');
  // deliverables: either person in a deal can update its status; a third person cannot
  const item = { id: 'd1', contractId: 'k1', owner: 'shape1', participants: ['shape2'], text: 'Script', status: 'todo' };
  await a.post('/api/kv', { ops: [{ k: 'tba_deliverables', v: JSON.stringify([item]) }] });
  assert.equal(JSON.parse((await b.get('/api/boot')).json.data.tba_deliverables)[0].text, 'Script');
  const upd = await b.post('/api/kv', { ops: [{ k: 'tba_deliverables', v: JSON.stringify([Object.assign({}, item, { status: 'delivered' })]) }] });
  assert.equal(JSON.parse(upd.json.values.tba_deliverables)[0].status, 'delivered', 'the other person can mark it delivered');
  assert.equal((await c.get('/api/boot')).json.data.tba_deliverables, '[]', 'outsiders see nothing');
  const bad = await c.post('/api/kv', { ops: [{ k: 'tba_deliverables', v: JSON.stringify([Object.assign({}, item, { status: 'approved' })]) }] });
  assert.equal(JSON.parse(bad.json.values.tba_deliverables).length, 0);
  // reviews use fromUsername / toUsername — make sure they are accepted for the people involved
  const rv = { id: 'rv1', contractId: 'k1', fromUsername: 'shape2', toUsername: 'shape1', rating: 5, text: 'Great', createdAt: new Date().toISOString() };
  const r1 = await b.post('/api/kv', { ops: [{ k: 'tba_reviews', v: JSON.stringify([rv]) }] }); assert.equal(JSON.parse(r1.json.values.tba_reviews).length, 1, 'a review can be saved');
  const r2 = await c.post('/api/kv', { ops: [{ k: 'tba_reviews', v: JSON.stringify([rv, Object.assign({}, rv, { id: 'rv2', fromUsername: 'shape2', toUsername: 'shape1', text: 'forged' })]) }] });
  assert.equal(JSON.parse(r2.json.values.tba_reviews).length, 1, 'cannot add a review as someone else');
});

test('the page token for the site address is filled in on served pages', async () => {
  await fetch(env.base + '/index.html').then((r) => r.text()).then((t) => assert.doesNotMatch(t, /\{\{BASE_URL\}\}/));
});
