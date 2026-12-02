'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { encryptPayload, vapidAuthorization, endpointAllowed, b64u, fromB64u } = require('../push');

test('encryption matches the published example in RFC 8291 section 5', () => {
  const body = encryptPayload('When I grow up, I want to be a watermelon',
    'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg',
    { salt: 'DGv6ra1nlYgDCS1FRnbzlw', asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8' });
  assert.equal(b64u(body), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('a browser holding the right keys can decrypt what we send (random keys)', () => {
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys(); const auth = crypto.randomBytes(16);
  const body = encryptPayload('{"title":"hi"}', b64u(ua.getPublicKey()), b64u(auth));
  const salt = body.subarray(0, 16), idlen = body[20], asPub = body.subarray(21, 21 + idlen), ct = body.subarray(21 + idlen);
  const secret = ua.computeSecret(asPub);
  const hm = (k, d) => crypto.createHmac('sha256', k).update(d).digest(); const hk = (s, i, info, n) => hm(hm(s, i), Buffer.concat([info, Buffer.from([1])])).subarray(0, n);
  const ikm = hk(auth, secret, Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPub]), 32);
  const cek = hk(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16), nonce = hk(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(ct.subarray(ct.length - 16));
  const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  assert.equal(plain.subarray(0, plain.length - 1).toString(), '{"title":"hi"}'); assert.equal(plain[plain.length - 1], 2);
  assert.throws(() => encryptPayload('x', 'AAAA', b64u(auth)), /bad subscription/);
  assert.throws(() => encryptPayload('x'.repeat(5000), b64u(ua.getPublicKey()), b64u(auth)), /too large/);
});

test('the VAPID signature verifies, and only real push services are ever contacted', () => {
  const e = crypto.createECDH('prime256v1'); e.generateKeys(); const pub = b64u(e.getPublicKey());
  const hdr = vapidAuthorization('https://fcm.googleapis.com/fcm/send/abc', { publicKey: pub, privateKey: b64u(e.getPrivateKey()) }, 'mailto:a@b.example');
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(hdr); assert.ok(m); assert.equal(m[4], pub);
  assert.equal(JSON.parse(fromB64u(m[2])).aud, 'https://fcm.googleapis.com');
  const key = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(e.getPublicKey().subarray(1, 33)), y: b64u(e.getPublicKey().subarray(33, 65)) }, format: 'jwk' });
  assert.ok(crypto.verify('sha256', Buffer.from(m[1] + '.' + m[2]), { key, dsaEncoding: 'ieee-p1363' }, fromB64u(m[3])));
  for (const ok of ['https://fcm.googleapis.com/fcm/send/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/x', 'https://wns2-par02p.notify.windows.com/x']) assert.equal(endpointAllowed(ok), true, ok);
  for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.example/x', 'https://fcm.googleapis.com.evil.example/x', 'https://169.254.169.254/', 'https://localhost/x', 'https://fcm.googleapis.com:8443/x', 'file:///etc/passwd', 'nope']) assert.equal(endpointAllowed(bad), false, bad);
});
