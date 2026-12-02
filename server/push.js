'use strict';
// Web Push (RFC 8030 + 8291 encryption + 8292 VAPID), with no packages.
// Browsers hand us a subscription (an address on their vendor's push service plus two keys);
// we encrypt a tiny payload for it and POST it there. We only ever contact the well-known
// push services listed below, so a made-up "subscription" can't make the server call arbitrary addresses.
const crypto = require('crypto');

const b64u = (b) => Buffer.from(b).toString('base64url');
const fromB64u = (s) => Buffer.from(String(s), 'base64url');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
// HKDF with SHA-256 (extract + one-block expand, which is all these uses need)
const hkdf = (salt, ikm, info, len) => hmac(hmac(salt, ikm), Buffer.concat([info, Buffer.from([1])])).subarray(0, len);

const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/];
function endpointAllowed(endpoint, allowAny) {
  try {
    const u = new URL(endpoint);
    if (allowAny) return u.protocol === 'https:' || u.protocol === 'http:'; // tests only
    return u.protocol === 'https:' && !u.port && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch (e) { return false; }
}

function ecdhKeyFromPrivateB64u(privB64u, pubB64u) {
  const pub = fromB64u(pubB64u);
  return crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: privB64u, x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) }, format: 'jwk' });
}

// Encrypts `payload` for one subscription. Returns the full request body (aes128gcm content coding).
function encryptPayload(payload, uaPublicB64u, authB64u, opts = {}) {
  const uaPublic = fromB64u(uaPublicB64u), authSecret = fromB64u(authB64u);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4 || authSecret.length < 16) throw new Error('bad subscription keys');
  let asPublic, ecdhSecret;
  if (opts.asPrivate) { // fixed key, only used to check the algorithm against the RFC's test vector
    asPublic = fromB64u(opts.asPublic);
    const priv = ecdhKeyFromPrivateB64u(opts.asPrivate, opts.asPublic);
    const uaKey = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(uaPublic.subarray(1, 33)), y: b64u(uaPublic.subarray(33, 65)) }, format: 'jwk' });
    ecdhSecret = crypto.diffieHellman({ privateKey: priv, publicKey: uaKey });
  } else {
    const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
    asPublic = ecdh.getPublicKey(); ecdhSecret = ecdh.computeSecret(uaPublic);
  }
  const salt = opts.salt ? fromB64u(opts.salt) : crypto.randomBytes(16);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = hkdf(authSecret, ecdhSecret, keyInfo, 32);
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const plain = Buffer.concat([Buffer.from(payload), Buffer.from([2])]); // 0x02 marks the last (only) record
  if (plain.length > 4096 - 17) throw new Error('payload too large');
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.concat([salt, Buffer.from([0, 0, 0x10, 0]), Buffer.from([asPublic.length]), asPublic]); // record size 4096
  return Buffer.concat([header, body]);
}

function vapidAuthorization(endpoint, vapid, subject, now = Date.now()) {
  const aud = new URL(endpoint).origin;
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64u(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject }));
  const key = ecdhKeyFromPrivateB64u(vapid.privateKey, vapid.publicKey);
  const sig = crypto.sign('sha256', Buffer.from(head + '.' + claims), { key, dsaEncoding: 'ieee-p1363' });
  return 'vapid t=' + head + '.' + claims + '.' + b64u(sig) + ', k=' + vapid.publicKey;
}

function createPush({ db, config, log }) {
  const enabled = !!(config.vapid.publicKey && config.vapid.privateKey);
  const subject = 'mailto:' + (config.operator.contactEmail || config.adminEmail || 'admin@example.com');
  const sent = new Map(); // username -> recent send times, so nobody is buzzed more than a few times a minute

  async function sendOne(sub, payload) {
    const body = encryptPayload(JSON.stringify(payload), sub.p256dh, sub.auth);
    const res = await fetch(sub.endpoint, {
      method: 'POST',
      headers: { Authorization: vapidAuthorization(sub.endpoint, config.vapid, subject), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'normal' },
      body, signal: AbortSignal.timeout(8000)
    });
    if (res.status === 404 || res.status === 410) db.prepare('DELETE FROM push_subs WHERE endpoint = ?').run(sub.endpoint); // the browser unsubscribed
    return res.status;
  }

  // payload: { title, body, url (a path on this site), tag }
  function notify(username, payload) {
    if (!enabled) return;
    const now = Date.now(); const k = String(username).toLowerCase();
    const recent = (sent.get(k) || []).filter((t) => now - t < 60000);
    if (recent.length >= 5) return;
    recent.push(now); sent.set(k, recent);
    const safe = { title: String(payload.title || 'THE INTROductory').slice(0, 80), body: String(payload.body || '').slice(0, 140), url: /^\/[A-Za-z0-9_.\-?=&#%/]*$/.test(payload.url || '') ? payload.url : '/home.html', tag: String(payload.tag || 'tba').slice(0, 40) };
    for (const sub of db.prepare('SELECT * FROM push_subs WHERE username = ?').all(username)) {
      sendOne(sub, safe).catch((e) => log(null, 'push-failed', e.message));
    }
  }
  return { enabled, notify, sendOne };
}

module.exports = { encryptPayload, vapidAuthorization, endpointAllowed, createPush, b64u, fromB64u };
