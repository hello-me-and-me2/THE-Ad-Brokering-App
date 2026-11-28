'use strict';
const crypto = require('crypto');

// ---------- passwords ----------
// scrypt with a per-password random salt. A small semaphore caps how many
// hashes run at once, so a burst of login attempts can't exhaust memory.
let active = 0;
const waiters = [];
function acquire() {
  if (active < 4) { active++; return Promise.resolve(); }
  return new Promise((resolve) => waiters.push(resolve));
}
function release() {
  const next = waiters.shift();
  if (next) next(); else active--;
}

function scryptAsync(password, salt, N, r, p) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, { N, r, p, maxmem: 256 * 1024 * 1024 }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

async function hashPassword(password, params) {
  const { N, r, p } = params;
  const salt = crypto.randomBytes(16);
  await acquire();
  try {
    const key = await scryptAsync(password.normalize('NFKC'), salt, N, r, p);
    return ['scrypt', N, r, p, salt.toString('base64'), key.toString('base64')].join('$');
  } finally { release(); }
}

async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]), r = Number(parts[2]), p = Number(parts[3]);
  if (!(N >= 1024 && N <= 1048576 && r >= 1 && r <= 32 && p >= 1 && p <= 8)) return false;
  const salt = Buffer.from(parts[4], 'base64');
  const expected = Buffer.from(parts[5], 'base64');
  await acquire();
  try {
    const key = await scryptAsync(String(password).normalize('NFKC'), salt, N, r, p);
    return key.length === expected.length && crypto.timingSafeEqual(key, expected);
  } finally { release(); }
}

// ---------- tokens ----------
const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
// Constant-time string comparison (via digests, so length can't leak either).
function safeEqual(a, b) {
  return crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest());
}

// ---------- validation ----------
const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
const EMAIL_RE = /^[^\s@<>"',;:()\[\]\\]+@[^\s@<>"',;:()\[\]\\]+\.[^\s@<>"',;:()\[\]\\]{2,}$/;
const RESERVED_USERNAMES = new Set(['admin', 'administrator', 'support', 'help', 'root', 'system', 'staff', 'moderator', 'security', 'official', 'introductory', 'theintroductory', 'api', 'null', 'undefined']);

const validUsername = (u) => typeof u === 'string' && USERNAME_RE.test(u);
const validEmail = (e) => typeof e === 'string' && e.length <= 254 && EMAIL_RE.test(e);

const COMMON_PASSWORDS = new Set(('password,password1,password12,password123,passw0rd,12345678,123456789,1234567890,11111111,00000000,qwertyui,qwerty123,qwertyuiop,1q2w3e4r,1qaz2wsx,iloveyou,letmein1,welcome1,welcome123,admin123,abc12345,monkey123,dragon123,football,baseball,sunshine,princess,trustno1,superman,whatever,changeme,changeme123,password!,p@ssw0rd,p@ssword1,zaq12wsx,starwars,computer,michael1,jennifer,charlie1,master123,shadow12,hello123,freedom1,access14,login123,passpass,asdfghjk,asdf1234,zxcvbnm1').split(','));

// Returns an error code, or null when the password is acceptable.
function passwordProblem(password, ctx = {}) {
  if (typeof password !== 'string') return 'invalid';
  if (password.length < 8) return 'too-short';
  if (password.length > 128) return 'too-long';
  const lower = password.toLowerCase();
  if (COMMON_PASSWORDS.has(lower)) return 'too-common';
  if (ctx.username && lower === String(ctx.username).toLowerCase()) return 'same-as-username';
  if (ctx.email && lower === String(ctx.email).toLowerCase()) return 'same-as-email';
  if (/^(.)\1+$/.test(password)) return 'too-simple';
  return null;
}

// ---------- rate limiting ----------
// Sliding-window counters in memory. Fine for one server process; behind
// several, move this to a shared store (see SECURITY.md).
class RateLimiter {
  constructor() {
    this.hits = new Map();
    this.timer = setInterval(() => this.sweep(), 60000);
    this.timer.unref();
  }
  sweep() {
    const now = Date.now();
    for (const [k, v] of this.hits) {
      if (!v.length || now - v[v.length - 1] > 3600000) this.hits.delete(k);
    }
  }
  // Records a hit and says whether it's within `limit` per `windowMs`.
  hit(key, limit, windowMs) {
    const now = Date.now();
    const arr = (this.hits.get(key) || []).filter((t) => now - t < windowMs);
    arr.push(now);
    this.hits.set(key, arr);
    return { ok: arr.length <= limit, retryAfter: Math.ceil((arr[0] + windowMs - now) / 1000) };
  }
  // Checks without recording.
  peek(key, limit, windowMs) {
    const now = Date.now();
    const arr = (this.hits.get(key) || []).filter((t) => now - t < windowMs);
    return arr.length < limit;
  }
  reset(key) { this.hits.delete(key); }
  close() { clearInterval(this.timer); }
}

module.exports = {
  hashPassword, verifyPassword, randomToken, sha256, safeEqual,
  validUsername, validEmail, passwordProblem, RESERVED_USERNAMES, USERNAME_RE, RateLimiter
};
