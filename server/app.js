'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadConfig } = require('./config');
const { openDb, tx } = require('./db');
const sec = require('./security');
const policy = require('./policy');
const { createMailer } = require('./mailer');
const { SEED_USERNAMES } = require('./seeds');
const { createMessages } = require('./messages');
const { createAdmin } = require('./admin');
const { createNetwork } = require('./network');
const { createExtras } = require('./extras');
const { createPush } = require('./push');
const { createPublic } = require('./publicpages');

const STATIC_EXT = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp', '.webmanifest': 'application/manifest+json' };
const PUBLIC_DIRS = new Set(['assets']);
const ADMIN_PAGE_RE = /^admin(-[a-z]+)?\.html$/;

function createApp(overrides = {}) {
  const config = loadConfig(overrides);
  const db = openDb(config);
  const mailer = createMailer(config);
  const limiter = new sec.RateLimiter();
  const L = config.limits;
  const cookieName = (config.secureCookies ? '__Host-' : '') + 'tba_sid';
  const adminCookieName = (config.secureCookies ? '__Host-' : '') + 'tba_admin';
  const origin = new URL(config.publicBaseUrl).origin;
  const now = () => Date.now();
  const log = (actor, action, detail) => { try { db.prepare('INSERT INTO audit (at, actor, action, detail) VALUES (?,?,?,?)').run(new Date().toISOString(), actor || null, action, detail ? String(detail).slice(0, 300) : null); } catch (e) { /* never break a request */ } };
  // A real hash to compare against when the account doesn't exist, so "no such user" and "wrong password" take the same time.
  let dummyHash = null;
  const getDummy = async () => dummyHash || (dummyHash = await sec.hashPassword('not-a-real-password', config.scrypt));

  const isBlocked = (owner, other) => {
    const r = db.prepare('SELECT value FROM kv_private WHERE username = ? AND key = ?').get(owner, 'tba_blocked_' + String(owner).toLowerCase());
    if (!r) return false;
    try { const list = JSON.parse(r.value); return Array.isArray(list) && list.some((u) => String(u).toLowerCase() === String(other).toLowerCase()); } catch (e) { return false; }
  };
  const getPrivacy = (u) => { const r = db.prepare('SELECT value FROM kv_private WHERE username = ? AND key = ?').get(u, 'tba_privacy_' + String(u).toLowerCase()); if (!r) return {}; try { const p = JSON.parse(r.value); return p && typeof p === 'object' ? { receipts: p.receipts !== false, typing: p.typing !== false } : {}; } catch (e) { return {}; } };
  const msgs = createMessages({ db, limiter, readGlobal: (k) => { const r = db.prepare('SELECT value FROM kv_global WHERE key = ?').get(k); if (!r) return null; try { return JSON.parse(r.value); } catch (e) { return null; } }, isBlocked, getPrivacy });

  const net = createNetwork({ db, limiter, isBlocked });

  // ---------- request helpers ----------
  function clientIp(req) {
    const fwd = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (config.trustProxy > 0 && fwd.length) return fwd[Math.max(0, fwd.length - config.trustProxy)] || req.socket.remoteAddress;
    return req.socket.remoteAddress || 'unknown';
  }
  function parseCookies(req) {
    const out = {};
    String(req.headers.cookie || '').split(';').forEach((p) => { const i = p.indexOf('='); if (i > 0) out[p.slice(0, i).trim()] = p.slice(i + 1).trim(); });
    return out;
  }
  function setCookie(res, name, value, maxAgeSec) {
    const parts = [name + '=' + value, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
    if (config.secureCookies) parts.push('Secure');
    parts.push('Max-Age=' + maxAgeSec);
    const prev = res.getHeader('Set-Cookie');
    const list = prev ? [].concat(prev) : [];
    list.push(parts.join('; '));
    res.setHeader('Set-Cookie', list);
  }
  const clearCookie = (res, name) => setCookie(res, name, '', 0);

  function securityHeaders(res, nonce) {
    const csp = ["default-src 'self'", "script-src 'self'" + (nonce ? " 'nonce-" + nonce + "'" : ''), "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", 'font-src https://fonts.gstatic.com', "img-src 'self' data: blob: https:", "media-src 'self' data: blob: https:", "frame-src https://www.youtube-nocookie.com https://www.tiktok.com", "connect-src 'self'", "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "object-src 'none'"].join('; ');
    res.setHeader('Content-Security-Policy', csp);
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(), payment=(), usb=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.removeHeader('X-Powered-By');
    if (config.secureCookies) res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  }

  function send(res, status, body, headers) {
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
    res.writeHead(status, Object.assign({ 'Content-Length': buf.length }, headers || {}));
    res.end(buf);
  }
  const sendJson = (res, status, obj) => send(res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  const fail = (res, status, error, extra) => sendJson(res, status, Object.assign({ ok: false, error }, extra || {}));

  function readBody(req, res, max) {
    return new Promise((resolve, reject) => {
      const ct = String(req.headers['content-type'] || '');
      if (!/^application\/json\b/i.test(ct)) return reject(Object.assign(new Error('unsupported'), { status: 415 }));
      const chunks = []; let size = 0;
      let over = false;
      req.on('data', (c) => { if (over) return; size += c.length; if (size > max) { over = true; chunks.length = 0; res.setHeader('Connection', 'close'); reject(Object.assign(new Error('too-large'), { status: 413 })); } else chunks.push(c); });
      req.on('end', () => {
        if (over) return;
        try {
          const text = Buffer.concat(chunks).toString('utf8') || '{}';
          const obj = JSON.parse(text);
          if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('shape');
          resolve(obj);
        } catch (e) { reject(Object.assign(new Error('bad-json'), { status: 400 })); }
      });
      req.on('error', reject);
    });
  }

  // ---------- sessions ----------
  function createSession(res, username, isAdmin, opts) {
    const id = sec.randomToken(32); const csrf = sec.randomToken(24); const t = now();
    db.prepare('INSERT INTO sessions (id_hash, username, is_admin, csrf, created_at, last_seen, ua, actor) VALUES (?,?,?,?,?,?,?,?)').run(sec.sha256(id), username || null, isAdmin ? 1 : 0, csrf, t, t, opts && opts.ua ? String(opts.ua).slice(0, 200) : null, opts && opts.actor ? opts.actor : null);
    const ttl = isAdmin ? config.adminSessionTtlMs : config.sessionTtlMs;
    setCookie(res, isAdmin ? adminCookieName : cookieName, id, Math.floor(ttl / 1000));
    return { csrf };
  }
  function getSession(req, admin) {
    const id = parseCookies(req)[admin ? adminCookieName : cookieName];
    if (!id || id.length > 100) return null;
    const row = db.prepare('SELECT * FROM sessions WHERE id_hash = ? AND is_admin = ?').get(sec.sha256(id), admin ? 1 : 0);
    if (!row) return null;
    const t = now(); const ttl = admin ? config.adminSessionTtlMs : config.sessionTtlMs; const idle = admin ? 30 * 60000 : config.sessionIdleMs;
    if (t - row.created_at > ttl || t - row.last_seen > idle) { db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(row.id_hash); return null; }
    if (t - row.last_seen > 60000) db.prepare('UPDATE sessions SET last_seen = ? WHERE id_hash = ?').run(t, row.id_hash);
    if (!admin) {
      const acct = db.prepare('SELECT username, role, email, email_verified, created_at, terms_version FROM accounts WHERE username = ?').get(row.username);
      if (!acct) return null;
      let actorName = null;
      if (row.actor) { const m = db.prepare("SELECT name FROM team_members WHERE id = ? AND account = ? AND state = 'active'").get(row.actor, acct.username); if (!m) { db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(row.id_hash); return null; } actorName = m.name; }
      return { idHash: row.id_hash, csrf: row.csrf, user: acct, username: acct.username, admin: false, actor: row.actor || null, actorName };
    }
    return { idHash: row.id_hash, csrf: row.csrf, admin: true, username: null };
  }
  const endSession = (req, admin) => { const id = parseCookies(req)[admin ? adminCookieName : cookieName]; if (id) db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(sec.sha256(id)); };
  const revokeAllFor = (username, exceptHash) => db.prepare('DELETE FROM sessions WHERE username = ? AND id_hash != ?').run(username, exceptHash || '');

  // ---------- CSRF / origin ----------
  function sameOriginOk(req) {
    const o = req.headers.origin;
    if (o) return o === origin;
    const site = req.headers['sec-fetch-site'];
    if (site) return site === 'same-origin' || site === 'none';
    return false; // a state-changing request with no origin evidence is refused
  }

  // ---------- data composition ----------
  const accountPublic = (a, withEmail) => { const o = { username: a.username, role: a.role, joinedAt: a.created_at }; if (withEmail) { o.email = a.email; o.emailVerified = !!a.email_verified; } return o; };
  function readGlobal(key) { const r = db.prepare('SELECT value FROM kv_global WHERE key = ?').get(key); if (!r) return null; try { return JSON.parse(r.value); } catch (e) { return null; } }

  // Public "how trustworthy does this member look" numbers, worked out from real activity and cached for a minute.
  let trustCache = { at: 0, json: '{}' };
  function trustValue() {
    if (Date.now() - trustCache.at < 60000) return trustCache.json;
    const resp = msgs.responsiveness(); const contracts = readGlobal('tba_contracts'); const map = {};
    const deals = {};
    (Array.isArray(contracts) ? contracts : []).forEach((c) => {
      if (!c || c.status !== 'agreed') return;
      [c.owner].concat(Array.isArray(c.participants) ? c.participants : []).forEach((u) => { if (typeof u === 'string') deals[u.toLowerCase()] = (deals[u.toLowerCase()] || 0) + 1; });
    });
    for (const a of db.prepare('SELECT username, created_at FROM accounts').all()) {
      const k = a.username.toLowerCase();
      map[a.username] = { since: a.created_at, deals: deals[k] || 0, replyHours: resp[k] ? resp[k].replyHours : null };
    }
    trustCache = { at: Date.now(), json: JSON.stringify(map) };
    return trustCache.json;
  }
  function accountsValue(admin) {
    const accounts = db.prepare('SELECT username, role, email, email_verified, created_at FROM accounts ORDER BY created_at').all();
    return JSON.stringify(accounts.map((a) => accountPublic(a, admin)));
  }
  function bootData(session, admin) {
    const data = {};
    const me = session && session.username;
    data.tba_local_accounts = accountsValue(admin);
    data.tba_trust = trustValue();
    for (const acc of db.prepare('SELECT username FROM accounts').all()) { const sp = extras.socialFor(acc.username, false); if (sp.length) data['tba_social_' + acc.username.toLowerCase()] = JSON.stringify(sp); }
    for (const r of db.prepare('SELECT username, key, value FROM kv_private').all()) {
      const base = policy.privateKeyFor(r.key, r.username);
      if (!base || policy.HIDDEN_BASES.has(base)) continue;
      if (admin || (me && r.username.toLowerCase() === me.toLowerCase()) || policy.PUBLIC_BASES.has(base)) data[r.key] = r.value;
    }
    for (const [key, rule] of Object.entries(policy.GLOBALS)) {
      if (key === 'tba_local_accounts' || rule.read === 'none') continue;
      const v = readGlobal(key);
      if (v === null) continue;
      if (rule.read === 'admin' && !admin) continue;
      if (rule.read === 'involved' && !admin) {
        if (!Array.isArray(v) || !me) continue;
        data[key] = JSON.stringify(v.filter((it) => policy.mentions(it, me)).map(policy.scrub));
      } else data[key] = JSON.stringify(Array.isArray(v) ? v.map(policy.scrub) : v);
      if (key === 'tba_contracts' && !config.features.signing && data[key]) data[key] = JSON.stringify(JSON.parse(data[key]).map(draftOnly));
      if (key === 'tba_announcements') data[key] = announcementsView(v);
    }
    for (const r of db.prepare("SELECT key, value FROM kv_global WHERE key LIKE 'tba_profile_views_%'").all()) data[r.key] = r.value;
    if (admin) { data.tba_admin_authed = '1'; }
    else if (me) {
      data.tba_authed = '1'; data.tba_username = session.user.username; data.tba_role = session.user.role;
      data['tba_email_' + me.toLowerCase()] = session.user.email;
      data['tba_email_verified_' + me.toLowerCase()] = session.user.email_verified ? '1' : '0';
      data['tba_plan_' + me.toLowerCase()] = JSON.stringify(config.plan);
      if (session.user.terms_version === config.termsVersion) data.tba_terms_accepted = '1';
      data['tba_my_social'] = JSON.stringify(extras.socialFor(me, true));
    }
    return data;
  }

  // With signing off, no stored contract can carry a signature or a "signed" status.
  function draftOnly(c) {
    if (!c || typeof c !== 'object') return c;
    const o = Object.assign({}, c);
    if (o.status === 'signed') o.status = 'agreed';
    if (o.signatures && typeof o.signatures === 'object') { const s = {}; Object.keys(o.signatures).forEach((k) => { s[k] = null; }); o.signatures = s; }
    return o;
  }
  // Announcements are images only, and only real PNG/JPEG/WebP/GIF data (never SVG or anything with script).
  const ANNOUNCE_IMG_RE = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;
  function cleanAnnouncements(list) {
    if (!Array.isArray(list) || list.length > 40) return null;
    const out = [];
    for (const a of list) {
      if (!a || typeof a !== 'object') return null;
      if (!a.image) { out.push({ id: String(a.id || '').slice(0, 40), title: String(a.title || '').slice(0, 80), body: String(a.body || '').slice(0, 600), audience: ['all', 'business', 'influencer'].includes(a.audience) ? a.audience : 'all', createdAt: String(a.createdAt || '').slice(0, 40) }); continue; } // an old text announcement, kept so it can be deleted
      if (typeof a.image !== 'string' || a.image.length > 1600000 || !ANNOUNCE_IMG_RE.test(a.image)) return null;
      if (!['all', 'business', 'influencer'].includes(a.audience)) return null;
      out.push({ id: String(a.id || '').slice(0, 40), image: a.image, alt: String(a.alt || '').slice(0, 120), audience: a.audience, createdAt: String(a.createdAt || new Date().toISOString()).slice(0, 40) });
    }
    return out;
  }
  // The browser gets a small link for each announcement picture, not the picture itself, so
  // every page load stays light and the image is cached after the first view.
  function announcementsView(list) {
    return JSON.stringify((Array.isArray(list) ? list : []).map((x) => (x && x.image && /^[A-Za-z0-9_]{1,40}$/.test(String(x.id)) ? Object.assign({}, x, { image: '/api/announcement-image/' + x.id }) : x)));
  }
  // Keys with a known shape are checked and trimmed on the way in, so nobody can store oversized or odd data in them.
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const clip = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, n);
  function normalizeKnown(base, val) {
    let v; try { v = JSON.parse(val); } catch (e) { return false; }
    if (base === 'tba_portfolio') {
      if (!Array.isArray(v) || v.length > 12) return false;
      return JSON.stringify(v.map((x) => ({ id: clip(x && x.id, 40) || sec.randomToken(5), title: clip(x && x.title, 90), brand: clip(x && x.brand, 60), result: clip(x && x.result, 200), year: clip(x && x.year, 4), link: /^https?:\/\//.test(String(x && x.link)) ? clip(x.link, 300) : '' })).filter((x) => x.title));
    }
    if (base === 'tba_availability') {
      const busy = v && Array.isArray(v.busy) ? v.busy : null;
      if (!busy || busy.length > 40) return false;
      return JSON.stringify({ busy: busy.filter((b) => b && DATE_RE.test(b.from) && DATE_RE.test(b.to) && b.from <= b.to).map((b) => ({ id: clip(b.id, 40) || sec.randomToken(5), from: b.from, to: b.to, note: clip(b.note, 80) })) });
    }
    if (base === 'tba_public_profile') return v && typeof v === 'object' ? JSON.stringify({ on: v.on === true }) : false;
    if (base === 'tba_saved_replies') {
      if (!Array.isArray(v) || v.length > 20) return false;
      return JSON.stringify(v.map((x) => ({ id: clip(x && x.id, 40) || sec.randomToken(5), title: clip(x && x.title, 40), text: clip(x && x.text, 1000) })).filter((x) => x.title && x.text));
    }
    return val;
  }
  function applyOps(session, admin, ops) {
    const me = session && session.username; const values = {}; const rejected = []; const alerts = [];
    if (!Array.isArray(ops) || ops.length > 200) throw Object.assign(new Error('bad-ops'), { status: 400 });
    tx(db, () => {
      for (const op of ops) {
        const key = op && typeof op.k === 'string' ? op.k : null; let val = op && (typeof op.v === 'string' || op.v === null) ? op.v : undefined;
        if (!key || key.length > 120 || val === undefined || !/^tba_[A-Za-z0-9_]+$/.test(key)) { rejected.push(String(key)); continue; }
        if (val !== null && Buffer.byteLength(val) > policy.MAX_VALUE_BYTES) { rejected.push(key); continue; }
        if (policy.LOCAL_ONLY.has(key)) continue;
        const rule = policy.GLOBALS[key];
        if (rule) {
          if (rule.kind === 'readonly' || (rule.kind === 'admin' && !admin) || (!admin && !me)) { rejected.push(key); values[key] = canonicalGlobal(key, session, admin); continue; }
          let parsed = null;
          if (val !== null) { try { parsed = JSON.parse(val); } catch (e) { rejected.push(key); continue; } if (parsed === null || typeof parsed !== 'object') { rejected.push(key); continue; } }
          if (key === 'tba_contracts' && parsed && !config.features.signing) parsed = parsed.map(draftOnly);
          if (key === 'tba_announcements' && parsed) { parsed = cleanAnnouncements(parsed); if (!parsed) { rejected.push(key); continue; } }
          const prevCur = readGlobal(key); const prevLen = Array.isArray(prevCur) ? prevCur.length : 0;
          let next;
          if (rule.kind === 'list' && !admin) {
            const cur = readGlobal(key) || [];
            try { next = policy.mergeList(Array.isArray(cur) ? cur : [], parsed === null ? [] : parsed, me, { ownerOnly: key === 'tba_contracts' }); } catch (e) { rejected.push(key); continue; }
          } else next = parsed;
          if (next === null) db.prepare('DELETE FROM kv_global WHERE key = ?').run(key);
          else {
            const text = JSON.stringify(next);
            if (Buffer.byteLength(text) > policy.MAX_GLOBAL_BYTES) { rejected.push(key); continue; }
            db.prepare('INSERT INTO kv_global (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, text);
          }
          if (!admin && (key === 'tba_support_requests' || key === 'tba_reports') && Array.isArray(next)) {
            if (next.length > prevLen) alerts.push({ key, count: next.length - prevLen, who: me });
          }
          values[key] = canonicalGlobal(key, session, admin);
          continue;
        }
        if (policy.OPEN_PREFIXES.some((p) => key.startsWith(p))) {
          if (!me && !admin) { rejected.push(key); continue; }
          if (val === null) db.prepare('DELETE FROM kv_global WHERE key = ?').run(key);
          else db.prepare('INSERT INTO kv_global (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, val);
          continue;
        }
        // per-account key
        let owner = null; let base = null;
        if (me) { base = policy.privateKeyFor(key, me); if (base) owner = me; }
        if (!owner && admin) {
          for (const a of db.prepare('SELECT username FROM accounts').all()) { const b = policy.privateKeyFor(key, a.username); if (b) { owner = a.username; base = b; break; } }
        }
        if (!owner) { rejected.push(key); continue; }
        if (!admin && (policy.HIDDEN_BASES.has(base) || ['tba_email', 'tba_plan', 'tba_email_verified', 'tba_network'].includes(base))) { rejected.push(key); values[key] = canonicalPrivate(owner, key); continue; }
        if (!admin && base === 'tba_verification_status' && val !== 'pending' && val !== null) { rejected.push(key); values[key] = canonicalPrivate(owner, key); continue; }
        if (val === null) { db.prepare('DELETE FROM kv_private WHERE username = ? AND key = ?').run(owner, key); continue; }
        if (!admin && ['tba_portfolio', 'tba_availability', 'tba_public_profile', 'tba_saved_replies'].includes(base)) { const norm = normalizeKnown(base, val); if (norm === false) { rejected.push(key); values[key] = canonicalPrivate(owner, key); continue; } val = norm; values[key] = norm; }
        const used = db.prepare('SELECT COALESCE(SUM(LENGTH(value)),0) AS n FROM kv_private WHERE username = ? AND key != ?').get(owner, key).n;
        if (used + Buffer.byteLength(val) > policy.MAX_USER_BYTES) { rejected.push(key); continue; }
        db.prepare('INSERT INTO kv_private (username, key, value) VALUES (?,?,?) ON CONFLICT(username, key) DO UPDATE SET value = excluded.value').run(owner, key, val);
      }
    });
    // Tell the people running the site when someone files a report or asks for help.
    const to = config.operator.contactEmail || config.adminEmail;
    if (to) alerts.forEach((al) => mailLater({ to, subject: (al.key === 'tba_reports' ? 'New report' : 'New support request') + ' — THE INTROductory', text: (al.count > 1 ? al.count + ' new items were' : 'A new item was') + ' filed by @' + al.who + '. Review it in Admin: ' + config.publicBaseUrl + '/admin-reports.html' }));
    return { values, rejected };
  }
  function canonicalPrivate(owner, key) { const r = db.prepare('SELECT value FROM kv_private WHERE username = ? AND key = ?').get(owner, key); return r ? r.value : null; }
  function canonicalGlobal(key, session, admin) {
    if (key === 'tba_local_accounts') return accountsValue(admin);
    if (key === 'tba_announcements') return announcementsView(readGlobal(key));
    if (policy.GLOBALS[key] && policy.GLOBALS[key].read === 'none') return null;
    const v = readGlobal(key); if (v === null) return null;
    const rule = policy.GLOBALS[key];
    if (!admin && rule.read === 'involved') return JSON.stringify((Array.isArray(v) ? v : []).filter((it) => policy.mentions(it, session.username)).map(policy.scrub));
    return JSON.stringify(Array.isArray(v) ? v.map(policy.scrub) : v);
  }

  // ---------- email flows ----------
  function issueToken(kind, username, ttlMs) {
    const raw = sec.randomToken(32);
    db.prepare('INSERT INTO tokens (hash, kind, username, expires_at) VALUES (?,?,?,?)').run(sec.sha256(raw), kind, username, now() + ttlMs);
    return raw;
  }
  function consumeToken(kind, raw) {
    if (typeof raw !== 'string' || raw.length > 100) return null;
    return tx(db, () => {
      const row = db.prepare('SELECT * FROM tokens WHERE hash = ? AND kind = ?').get(sec.sha256(raw), kind);
      if (!row || row.used || row.expires_at < now()) return null;
      db.prepare('UPDATE tokens SET used = 1 WHERE hash = ?').run(row.hash);
      return row;
    });
  }
  // Every link goes through PUBLIC_BASE_URL — never the Host header — so a forged Host can't poison a reset email.
  const mailLater = (m) => { mailer.send(m).catch((e) => log(null, 'mail-failed', e.message)); };
  function sendVerification(acct) {
    const t = issueToken('verify', acct.username, 24 * 3600000);
    mailLater({ to: acct.email, subject: 'Confirm your email — THE INTROductory', text: 'Hi ' + acct.username + ',\n\nConfirm your email address:\n' + config.publicBaseUrl + '/login.html?verify=' + t + '\n\nThis link works once and expires in 24 hours. If you didn\'t sign up, ignore this email.' });
  }

  const AUTH_FAIL = 'Incorrect username/email or password.';
  // Things only the person who owns the account may do (not a teammate signed in to it).
  const requireOwner = (req, res) => {
    const s = requireUser(req, res); if (!s) return null;
    if (s.actor) { fail(res, 403, 'owner-only'); return null; }
    return s;
  };
  const requireUser = (req, res, needVerified) => {
    const s = getSession(req, false);
    if (!s) { fail(res, 401, 'unauthenticated'); return null; }
    if (needVerified && !s.user.email_verified) { fail(res, 403, 'email-unverified'); return null; }
    return s;
  };

  function deleteAccount(username) {
    const acct = { username };
    net.purgeUser(username);
    tx(db, () => {
      db.prepare('DELETE FROM sessions WHERE username = ?').run(acct.username);
      db.prepare('DELETE FROM kv_private WHERE username = ?').run(acct.username);
      // Remove what they published (posts, briefs, reviews, applications...) — but never other people's items.
      const OWN = ['author', 'owner', 'from', 'reporter', 'sender', 'username', 'applicant', 'by', 'createdBy', 'authorUsername', 'fromUsername'];
      for (const [gk, rule] of Object.entries(policy.GLOBALS)) {
        if (rule.kind !== 'list') continue;
        const cur = readGlobal(gk); if (!Array.isArray(cur)) continue;
        const kept = cur.filter((it) => !(it && OWN.some((f) => typeof it[f] === 'string' && it[f].toLowerCase() === acct.username.toLowerCase())));
        if (kept.length !== cur.length) db.prepare('UPDATE kv_global SET value = ? WHERE key = ?').run(JSON.stringify(kept), gk);
      }
      db.prepare('DELETE FROM kv_global WHERE key = ?').run('tba_profile_views_' + acct.username.toLowerCase());
      msgs.purgeUser(acct.username);
      db.prepare('DELETE FROM tokens WHERE username = ?').run(acct.username);
      db.prepare('DELETE FROM esign_codes WHERE username = ?').run(acct.username);
      db.prepare('DELETE FROM accounts WHERE username = ?').run(acct.username);
    });
  }

  const push = createPush({ db, config, log });
  const extras = createExtras({ db, config, limiter, log, mailLater, issueToken, consumeToken, push });
  const trustFor = (u) => { try { const map = JSON.parse(trustValue()); const k = Object.keys(map).find((x) => x.toLowerCase() === String(u).toLowerCase()); return k ? map[k] : { deals: 0, replyHours: null }; } catch (e) { return { deals: 0, replyHours: null }; } };
  const pub = createPublic({ db, config, trustFor, socialFor: extras.socialFor });
  const prefAllows = (u, kind) => { const r = db.prepare('SELECT value FROM kv_private WHERE username = ? AND key = ?').get(u, 'tba_notif_prefs_' + String(u).toLowerCase()); if (!r) return true; try { const p = JSON.parse(r.value); return !(p && p[kind] === false); } catch (e) { return true; } };
  const notifyPush = (u, kind, payload) => { try { if (prefAllows(u, kind)) push.notify(u, payload); } catch (e) { /* never fail a request over a notification */ } };
  const admin = createAdmin({ db, config, msgs, readGlobal, issueToken, mailLater, deleteAccount, log });
  if (config.backupIntervalHours > 0) { const t = setInterval(() => { try { admin.createBackup(); } catch (e) { log(null, 'backup-failed', e.message); } }, config.backupIntervalHours * 3600000); t.unref(); }

  // Housekeeping promised in the privacy policy: security records are kept 12 months; expired sessions and links are cleared.
  function housekeeping() {
    try {
      db.prepare('DELETE FROM audit WHERE at < ?').run(new Date(Date.now() - 365 * 86400000).toISOString());
      db.prepare('DELETE FROM tokens WHERE expires_at < ? OR used = 1').run(now() - 86400000);
      db.prepare('DELETE FROM sessions WHERE (is_admin = 0 AND (created_at < ? OR last_seen < ?)) OR (is_admin = 1 AND created_at < ?)').run(now() - config.sessionTtlMs, now() - config.sessionIdleMs, now() - config.adminSessionTtlMs);
      db.prepare('DELETE FROM esign_codes WHERE expires_at < ? AND verified_until < ?').run(now() - 86400000, now());
    } catch (e) { /* never break the server over cleanup */ }
  }
  housekeeping();
  { const t = setInterval(housekeeping, 6 * 3600000); t.unref(); }

  // A long-lived random id per browser, so a sign-in from a browser we haven't seen can be flagged by email.
  const deviceCookieName = (config.secureCookies ? '__Host-' : '') + 'tba_dev';
  function rememberDevice(req, res, acct, quiet) {
    try {
      let id = parseCookies(req)[deviceCookieName];
      if (!id || !/^[A-Za-z0-9_-]{20,60}$/.test(id)) id = sec.randomToken(24);
      setCookie(res, deviceCookieName, id, 400 * 86400);
      const d = extras.noteDevice(acct.username, id);
      if (d.isNew && !d.first && !quiet) extras.newLoginEmail(acct, req.headers['user-agent']);
    } catch (e) { /* a failed device note must never block signing in */ }
  }

  // ---------- API ----------
  async function api(req, res, url) {
    const ip = clientIp(req);
    const method = req.method; const p = url.pathname;
    if (!limiter.hit('api:' + ip, L.apiPerIpPerMin, 60000).ok) return fail(res, 429, 'rate-limited');

    if (p.startsWith('/api/admin/') && !['/api/admin/login', '/api/admin/logout'].includes(p) && method === 'GET') {
      if (!getSession(req, true)) return fail(res, 401, 'unauthenticated');
      if (admin.handle(req, res, url, {}, { sendJson, fail }) !== false) return;
      return fail(res, 404, 'not-found');
    }
    if (method === 'GET') {
      if (p === '/api/boot') {
        const admin = getSession(req, true); const s = getSession(req, false);
        const adminMode = !!admin && /admin/.test(String(url.searchParams.get('scope') || ''));
        const sess = adminMode ? admin : s;
        return sendJson(res, 200, { ok: true, site: { termsVersion: config.termsVersion, pushKey: push.enabled ? config.vapid.publicKey : null, operator: config.operator.name || null, contactEmail: config.operator.contactEmail || null, address: config.operator.address || null, law: config.operator.law || null }, features: config.features, user: !adminMode && s ? { username: s.user.username, role: s.user.role, actorName: s.actorName || null } : null, admin: adminMode, csrf: sess ? sess.csrf : null, data: sess ? bootData(adminMode ? { username: null } : s, adminMode) : {}, messages: !adminMode && s ? Object.assign(msgs.list(s.username, 0), { network: net.list(s.username) }) : null });
      }
      if (p === '/api/messages') {
        const s = requireUser(req, res); if (!s) return;
        const out = msgs.list(s.username, url.searchParams.get('since'));
        out.contracts = canonicalGlobal('tba_contracts', s, false);
        out.network = net.list(s.username);
        out.networkValue = canonicalPrivate(s.username, 'tba_network_' + s.username.toLowerCase());
        return sendJson(res, 200, Object.assign({ ok: true }, out));
      }
      if (await extras.handle(p, 'GET', req, res, {}, { sendJson, fail, getSession, requireOwner, requireUser })) return;
      const imgm = /^\/api\/announcement-image\/([A-Za-z0-9_]{1,40})$/.exec(p);
      if (imgm) {
        const adm = getSession(req, true); const usr = getSession(req, false);
        if (!adm && !usr) return fail(res, 401, 'unauthenticated');
        const list = readGlobal('tba_announcements');
        const item = Array.isArray(list) ? list.find((x) => x && x.id === imgm[1] && x.image) : null;
        const mm = item && /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(item.image);
        if (!mm || (!adm && item.audience !== 'all' && item.audience !== usr.user.role)) return fail(res, 404, 'not-found');
        const buf = Buffer.from(mm[2], 'base64');
        res.writeHead(200, { 'Content-Type': 'image/' + mm[1], 'Content-Length': buf.length, 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" });
        return res.end(buf);
      }
      if (p === '/api/health') return sendJson(res, 200, { ok: true });
      if (p.startsWith('/api/invite/')) {
        const name = decodeURIComponent(p.slice(12));
        if (!sec.validUsername(name)) return fail(res, 404, 'not-found');
        const a = db.prepare('SELECT username, role FROM accounts WHERE username = ?').get(name);
        return a ? sendJson(res, 200, { ok: true, username: a.username, role: a.role }) : fail(res, 404, 'not-found');
      }
      if (p === '/api/account/export') {
        const s = requireOwner(req, res); if (!s) return;
        const rows = db.prepare('SELECT key, value FROM kv_private WHERE username = ?').all(s.username);
        const out = { account: { username: s.user.username, email: s.user.email, role: s.user.role, joinedAt: s.user.created_at }, data: {}, messages: msgs.list(s.username, 0).messages };
        rows.forEach((r) => { if (!policy.HIDDEN_BASES.has(policy.privateKeyFor(r.key, s.username))) out.data[r.key] = r.value; });
        out.shared = {};
        for (const [gk, rule] of Object.entries(policy.GLOBALS)) {
          if (rule.kind !== 'list') continue;
          const cur = readGlobal(gk); if (!Array.isArray(cur)) continue;
          const mine = cur.filter((it) => policy.mentions(it, s.username)).map(policy.scrub);
          if (mine.length) out.shared[gk] = mine;
        }
        out.connections = net.list(s.username);
        return sendJson(res, 200, out);
      }
      return fail(res, 404, 'not-found');
    }
    if (method !== 'POST') return fail(res, 405, 'method-not-allowed');

    // ---- state-changing requests: same-origin + JSON + custom header ----
    if (!sameOriginOk(req)) return fail(res, 403, 'bad-origin');
    if (req.headers['x-tba'] !== '1') return fail(res, 403, 'bad-request');
    let body;
    try { body = await readBody(req, res, p === '/api/kv' ? 5 * 1024 * 1024 : p === '/api/admin/announcements/create' ? 2.5 * 1024 * 1024 : 32 * 1024); } catch (e) { return fail(res, e.status || 400, e.message); }
    const needCsrf = !['/api/login', '/api/signup', '/api/forgot', '/api/reset', '/api/verify-email', '/api/team/accept', '/api/admin/login'].includes(p);
    if (needCsrf) {
      const s = getSession(req, p.startsWith('/api/admin/') || (p === '/api/kv' && body.scope === 'admin'));
      if (!s || !body || typeof req.headers['x-csrf-token'] !== 'string' || !sec.safeEqual(req.headers['x-csrf-token'], s.csrf)) return fail(res, 403, 'bad-csrf');
    }

    if (p === '/api/signup') {
      if (!limiter.hit('signup:' + ip, L.signupPerIpPerHour, 3600000).ok) return fail(res, 429, 'rate-limited');
      const { email, username, password, role } = body;
      if (!sec.validEmail(email)) return fail(res, 400, 'invalid-email');
      if (!sec.validUsername(username)) return fail(res, 400, 'invalid-username');
      if (!['influencer', 'business'].includes(role)) return fail(res, 400, 'invalid-role');
      if (body.termsAccepted !== true) return fail(res, 400, 'terms-required');
      const pw = sec.passwordProblem(password, { username, email });
      if (pw) return fail(res, 400, 'weak-password', { reason: pw });
      if (sec.RESERVED_USERNAMES.has(username.toLowerCase()) || SEED_USERNAMES.includes(username.toLowerCase())) return fail(res, 409, 'username-taken');
      const hash = await sec.hashPassword(password, config.scrypt);
      const result = tx(db, () => {
        if (db.prepare('SELECT 1 FROM accounts WHERE username = ?').get(username)) return 'username-taken';
        const byEmail = db.prepare('SELECT username, email_verified FROM accounts WHERE email = ?').get(email);
        if (byEmail && byEmail.email_verified) return 'email-taken';
        // An unverified claim never blocks the real owner (stops pre-hijacking): the new, verifiable sign-up wins.
        if (byEmail) { db.prepare('DELETE FROM sessions WHERE username = ?').run(byEmail.username); db.prepare('DELETE FROM kv_private WHERE username = ?').run(byEmail.username); db.prepare('DELETE FROM accounts WHERE username = ?').run(byEmail.username); }
        db.prepare('INSERT INTO accounts (username, display, email, pw_hash, role, created_at, terms_version, terms_at) VALUES (?,?,?,?,?,?,?,?)').run(username, username, email.toLowerCase(), hash, role, new Date().toISOString(), config.termsVersion, new Date().toISOString());
        return 'ok';
      });
      if (result === 'username-taken') return fail(res, 409, 'username-taken');
      if (result === 'email-taken') { return fail(res, 400, 'signup-failed'); }
      const acct = db.prepare('SELECT * FROM accounts WHERE username = ?').get(username);
      if (typeof body.invite === 'string' && sec.validUsername(body.invite)) { /* referral is recorded client-side through the open tba_referrals collection */ }
      sendVerification(acct);
      log(username, 'signup');
      endSession(req, false);
      const { csrf } = createSession(res, acct.username, false, { ua: req.headers['user-agent'] });
      rememberDevice(req, res, acct, true);
      return sendJson(res, 200, { ok: true, csrf, username: acct.username, role: acct.role });
    }

    if (p === '/api/login') {
      const ident = String(body.identifier || '').trim().toLowerCase(); const password = typeof body.password === 'string' ? body.password : '';
      if (!ident || ident.length > 254 || !password || password.length > 256) return fail(res, 400, 'bad-request');
      if (!limiter.hit('login-ip:' + ip, L.loginPerIpPer10Min, 600000).ok) return fail(res, 429, 'rate-limited');
      const lockKey = 'login-id:' + ident + ':' + ip;
      if (!limiter.peek(lockKey, L.loginFailsBeforeLock, L.lockMs)) return fail(res, 429, 'rate-limited');
      let acct = db.prepare('SELECT * FROM accounts WHERE username = ? OR email = ?').get(ident, ident);
      const member = acct ? null : db.prepare("SELECT * FROM team_members WHERE email = ? AND state = 'active'").get(ident);
      const ok = await sec.verifyPassword(password, acct ? acct.pw_hash : member ? member.pw_hash : await getDummy());
      if ((!acct && !member) || !ok) { limiter.hit(lockKey, L.loginFailsBeforeLock, L.lockMs); log(null, 'login-failed', ident.slice(0, 40)); return fail(res, 401, 'invalid-credentials', { message: AUTH_FAIL }); }
      if (member) acct = db.prepare('SELECT * FROM accounts WHERE username = ?').get(member.account);
      if (!acct) return fail(res, 401, 'invalid-credentials', { message: AUTH_FAIL });
      limiter.reset(lockKey);
      endSession(req, false); // new session id on every login (no fixation)
      const { csrf } = createSession(res, acct.username, false, { ua: req.headers['user-agent'], actor: member ? member.id : null });
      if (member) { db.prepare('UPDATE team_members SET last_login = ? WHERE id = ?').run(now(), member.id); log(acct.username, 'login', 'teammate ' + member.name); }
      else { log(acct.username, 'login'); rememberDevice(req, res, acct, false); }
      return sendJson(res, 200, { ok: true, csrf, username: acct.username, role: acct.role });
    }

    if (p === '/api/forgot') {
      const ident = String(body.identifier || '').trim().toLowerCase();
      const gen = () => sendJson(res, 200, { ok: true }); // identical whether or not the account exists
      if (!ident || ident.length > 254) return gen();
      if (!limiter.hit('forgot-ip:' + ip, L.forgotPerIpPerHour, 3600000).ok) return gen();
      if (!limiter.hit('forgot-id:' + ident, L.forgotPerIdPerHour, 3600000).ok) return gen();
      const acct = db.prepare('SELECT * FROM accounts WHERE username = ? OR email = ?').get(ident, ident);
      if (acct) {
        const t = issueToken('reset', acct.username, 3600000);
        mailLater({ to: acct.email, subject: 'Reset your password — THE INTROductory', text: 'Reset your password:\n' + config.publicBaseUrl + '/login.html?reset=' + t + '\n\nThis link works once and expires in 1 hour. If you didn\'t ask for this, ignore this email — your password hasn\'t changed.' });
      }
      return gen();
    }

    if (p === '/api/reset') {
      const pwErr = (a) => sec.passwordProblem(body.password, { username: a && a.username, email: a && a.email });
      const peek = db.prepare('SELECT username FROM tokens WHERE hash = ? AND kind = ?').get(sec.sha256(String(body.token || '')), 'reset');
      const acct0 = peek && db.prepare('SELECT * FROM accounts WHERE username = ?').get(peek.username);
      const pw = pwErr(acct0);
      if (pw) return fail(res, 400, 'weak-password', { reason: pw });
      const row = consumeToken('reset', body.token);
      if (!row) return fail(res, 400, 'invalid-token');
      const hash = await sec.hashPassword(body.password, config.scrypt);
      db.prepare('UPDATE accounts SET pw_hash = ?, failed_logins = 0, email_verified = 1 WHERE username = ?').run(hash, row.username);
      revokeAllFor(row.username); // a reset signs every device out
      log(row.username, 'password-reset');
      return sendJson(res, 200, { ok: true });
    }

    if (p === '/api/verify-email') {
      const row = consumeToken('verify', body.token);
      if (!row) return fail(res, 400, 'invalid-token');
      db.prepare('UPDATE accounts SET email_verified = 1 WHERE username = ?').run(row.username);
      return sendJson(res, 200, { ok: true });
    }

    if (p === '/api/admin/login') {
      if (!limiter.hit('admin-ip:' + ip, 8, 900000).ok) return fail(res, 429, 'rate-limited');
      const email = String(body.email || '').trim().toLowerCase(); const password = typeof body.password === 'string' ? body.password : '';
      let ok = false;
      const stored = config.adminPasswordHash || (config.adminPassword ? await sec.hashPassword(config.adminPassword, config.scrypt) : '');
      const passOk = await sec.verifyPassword(password, stored || await getDummy());
      ok = !!stored && !!config.adminEmail && sec.safeEqual(email, config.adminEmail) && passOk;
      if (!ok) { log(null, 'admin-login-failed'); return fail(res, 401, 'invalid-credentials', { message: 'Those credentials don\'t match.' }); }
      endSession(req, true);
      const { csrf } = createSession(res, null, true);
      log('admin', 'admin-login');
      return sendJson(res, 200, { ok: true, csrf });
    }
    if (p === '/api/admin/announcements/create' || p === '/api/admin/announcements/delete') {
      if (!getSession(req, true)) return fail(res, 401, 'unauthenticated');
      const result = tx(db, () => {
        const cur = readGlobal('tba_announcements'); const list = Array.isArray(cur) ? cur : [];
        if (p.endsWith('delete')) { const next = list.filter((x) => x && x.id !== body.id); db.prepare('INSERT INTO kv_global (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('tba_announcements', JSON.stringify(next)); return { list: next }; }
        if (list.length >= 40) return { error: 'too-many' };
        const clean = cleanAnnouncements([{ id: 'an_' + Date.now().toString(36) + sec.randomToken(4).replace(/[^A-Za-z0-9]/g, ''), image: body.image, alt: body.alt, audience: body.audience, createdAt: new Date().toISOString() }]);
        if (!clean || !clean[0].image) return { error: 'no-image' };
        const next = list.concat(clean);
        if (Buffer.byteLength(JSON.stringify(next)) > 40 * 1024 * 1024) return { error: 'too-many' };
        db.prepare('INSERT INTO kv_global (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('tba_announcements', JSON.stringify(next));
        return { list: next };
      });
      if (result.error) return fail(res, 400, result.error);
      log('admin', p.endsWith('delete') ? 'admin-announcement-delete' : 'admin-announcement-create', p.endsWith('delete') ? String(body.id).slice(0, 40) : body.audience);
      return sendJson(res, 200, { ok: true, announcements: announcementsView(result.list) });
    }
    if (p.startsWith('/api/admin/') && !['/api/admin/login', '/api/admin/logout'].includes(p)) {
      if (!getSession(req, true)) return fail(res, 401, 'unauthenticated');
      if (admin.handle(req, res, url, body, { sendJson, fail }) !== false) return;
      return fail(res, 404, 'not-found');
    }
    if (p === '/api/admin/logout') { endSession(req, true); clearCookie(res, adminCookieName); return sendJson(res, 200, { ok: true }); }

    if (p === '/api/messages/request' || p === '/api/messages/respond' || p === '/api/messages/send' || p === '/api/messages/read' || p === '/api/messages/typing') {
      const s = requireUser(req, res); if (!s) return;
      const toRaw = typeof body.to === 'string' ? body.to : body.with;
      const to = typeof toRaw === 'string' && sec.validUsername(toRaw) ? toRaw : null;
      if (!to) return fail(res, 400, 'bad-request');
      let r;
      if (p === '/api/messages/request') { r = msgs.request(s.username, to, body.text); if (!r.error && r.state === 'pending') notifyPush(to, 'messages', { title: 'New message request', body: '@' + s.username + ' would like to message you', url: '/messaging.html', tag: 'req-' + s.username }); }
      else if (p === '/api/messages/respond') r = msgs.respond(s.username, to, body.accept === true);
      else if (p === '/api/messages/read') r = msgs.markRead(s.username, to, body.upTo);
      else if (p === '/api/messages/typing') r = msgs.typing(s.username, to);
      else r = msgs.send(s.username, to, body.message, (id) => { const l = readGlobal('tba_contracts'); return Array.isArray(l) && l.some((c) => c && c.id === id && typeof c.owner === 'string' && c.owner.toLowerCase() === s.username.toLowerCase() && Array.isArray(c.participants) && c.participants.some((x) => String(x).toLowerCase() === to.toLowerCase())); }, s.actorName || null);
      if (p === '/api/messages/send' && !r.error) { const mt = body.message && body.message.type; notifyPush(to, 'messages', { title: mt === 'offer' ? 'New offer' : mt === 'contract' ? 'New contract draft' : 'New message', body: '@' + s.username + (mt === 'offer' ? ' sent you an offer' : mt === 'contract' ? ' shared a contract draft' : ' sent you a message'), url: '/messaging.html', tag: 'msg-' + s.username }); }
      return r.error ? fail(res, r.status, r.error) : sendJson(res, 200, Object.assign({ ok: true }, r));
    }
    if (p === '/api/network/request' || p === '/api/network/respond' || p === '/api/network/remove') {
      const s = requireUser(req, res); if (!s) return;
      const to = typeof body.to === 'string' && sec.validUsername(body.to) ? body.to : null;
      if (!to) return fail(res, 400, 'bad-request');
      const r = p.endsWith('request') ? net.request(s.username, to) : p.endsWith('respond') ? net.respond(s.username, to, body.accept === true) : net.remove(s.username, to);
      if (r.error) return fail(res, r.status, r.error);
      if (p.endsWith('request') && r.state === 'pending') notifyPush(to, 'messages', { title: 'New connection request', body: '@' + s.username + ' wants to connect with you', url: '/network.html', tag: 'net-' + s.username });
      return sendJson(res, 200, Object.assign({ ok: true, networkValue: canonicalPrivate(s.username, 'tba_network_' + s.username.toLowerCase()) }, r));
    }
    if (await extras.handle(p, 'POST', req, res, body, { sendJson, fail, getSession, requireOwner, requireUser })) return;
    if (p === '/api/assistant/miss') {
      const s = requireUser(req, res); if (!s) return;
      if (!limiter.hit('miss:' + s.username.toLowerCase(), 20, 3600000).ok) return sendJson(res, 200, { ok: true });
      const q = typeof body.q === 'string' ? body.q.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 120) : '';
      if (q) log(null, 'help-miss', q); // recorded without the person's name, so the help center can be improved
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/api/logout') { endSession(req, false); clearCookie(res, cookieName); return sendJson(res, 200, { ok: true }); }

    if (p === '/api/kv') {
      const admin = getSession(req, true); const s = getSession(req, false);
      const useAdmin = !!admin && body.scope === 'admin';
      const sess = useAdmin ? admin : s;
      if (!sess) return fail(res, 401, 'unauthenticated');
      if (!limiter.hit('kv:' + sess.idHash, L.kvOpsPerSessionPerMin, 60000).ok) return fail(res, 429, 'rate-limited');
      try { const r = applyOps(useAdmin ? { username: null } : s, useAdmin, body.ops); return sendJson(res, 200, { ok: true, values: r.values, rejected: r.rejected }); }
      catch (e) { return fail(res, e.status || 500, e.message); }
    }

    if (p === '/api/account/password') {
      const s = requireOwner(req, res); if (!s) return;
      const acct = db.prepare('SELECT * FROM accounts WHERE username = ?').get(s.username);
      if (!(await sec.verifyPassword(String(body.current || ''), acct.pw_hash))) return fail(res, 403, 'wrong-password');
      const pw = sec.passwordProblem(body.next, { username: acct.username, email: acct.email });
      if (pw) return fail(res, 400, 'weak-password', { reason: pw });
      db.prepare('UPDATE accounts SET pw_hash = ? WHERE username = ?').run(await sec.hashPassword(body.next, config.scrypt), acct.username);
      revokeAllFor(acct.username, s.idHash);
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/api/account/email') {
      const s = requireOwner(req, res); if (!s) return;
      const acct = db.prepare('SELECT * FROM accounts WHERE username = ?').get(s.username);
      if (!(await sec.verifyPassword(String(body.password || ''), acct.pw_hash))) return fail(res, 403, 'wrong-password');
      if (!sec.validEmail(body.email)) return fail(res, 400, 'invalid-email');
      try { db.prepare('UPDATE accounts SET email = ?, email_verified = 0 WHERE username = ?').run(body.email.toLowerCase(), acct.username); }
      catch (e) { return fail(res, 400, 'update-failed'); }
      sendVerification(db.prepare('SELECT * FROM accounts WHERE username = ?').get(acct.username));
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/api/account/resend-verification') {
      const s = requireUser(req, res); if (!s) return;
      if (!limiter.hit('resend:' + s.username, 3, 3600000).ok) return fail(res, 429, 'rate-limited');
      if (!s.user.email_verified) sendVerification(db.prepare('SELECT * FROM accounts WHERE username = ?').get(s.username));
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/api/account/delete') {
      const s = requireOwner(req, res); if (!s) return;
      const acct = db.prepare('SELECT * FROM accounts WHERE username = ?').get(s.username);
      if (!(await sec.verifyPassword(String(body.password || ''), acct.pw_hash))) return fail(res, 403, 'wrong-password');
      deleteAccount(acct.username);
      clearCookie(res, cookieName); log(acct.username, 'account-deleted');
      return sendJson(res, 200, { ok: true });
    }

    // e-signature code: generated and checked by the server, sent only to the account's own email.
    if ((p === '/api/esign/send' || p === '/api/esign/verify') && !config.features.signing) return fail(res, 404, 'feature-disabled');
    if (p === '/api/esign/send') {
      const s = requireUser(req, res, true); if (!s) return;
      if (!limiter.hit('esign:' + s.username, L.esignCodesPerHour, 3600000).ok) return fail(res, 429, 'rate-limited');
      const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
      db.prepare('INSERT INTO esign_codes (username, code_hash, expires_at, attempts, verified_until) VALUES (?,?,?,0,0) ON CONFLICT(username) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, verified_until = 0').run(s.username, sec.sha256(s.username.toLowerCase() + ':' + code), now() + 10 * 60000);
      mailLater({ to: s.user.email, subject: 'Your signing code — THE INTROductory', text: 'Your signing code is ' + code + '. It expires in 10 minutes. If you didn\'t request it, don\'t share it with anyone.' });
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/api/esign/verify') {
      const s = requireUser(req, res, true); if (!s) return;
      const row = db.prepare('SELECT * FROM esign_codes WHERE username = ?').get(s.username);
      if (!row || row.expires_at < now() || row.attempts >= 5) return fail(res, 400, 'invalid-code');
      db.prepare('UPDATE esign_codes SET attempts = attempts + 1 WHERE username = ?').run(s.username);
      if (!sec.safeEqual(sec.sha256(s.username.toLowerCase() + ':' + String(body.code || '')), row.code_hash)) return fail(res, 400, 'invalid-code');
      db.prepare('UPDATE esign_codes SET verified_until = ?, code_hash = ? WHERE username = ?').run(now() + 10 * 60000, sec.randomToken(8), s.username);
      return sendJson(res, 200, { ok: true });
    }
    return fail(res, 404, 'not-found');
  }

  // ---------- static pages ----------
  function resolveStatic(pathname) {
    let rel;
    try { rel = decodeURIComponent(pathname); } catch (e) { return null; }
    if (rel.includes('\0') || rel.includes('\\')) return null;
    if (rel === '/') rel = '/index.html';
    const parts = rel.split('/').filter(Boolean);
    if (parts.some((s) => s.startsWith('.') || s === '..')) return null; // .git, .env, traversal
    if (parts.length === 1) { /* root file */ } else if (!(parts.length >= 2 && PUBLIC_DIRS.has(parts[0]))) return null;
    const ext = path.extname(parts[parts.length - 1]).toLowerCase();
    if (!STATIC_EXT[ext]) return null;
    const full = path.resolve(config.staticRoot, ...parts);
    if (!full.startsWith(config.staticRoot + path.sep)) return null;
    return { full, ext, name: parts[parts.length - 1], parts };
  }

  function servePage(req, res, f) {
    const html = fs.readFileSync(f.full, 'utf8');
    const admin = getSession(req, true); const s = getSession(req, false);
    const isAdminPage = ADMIN_PAGE_RE.test(f.name) && f.name !== 'admin-signin.html';
    const needsAuth = !isAdminPage && /["']tba_authed["']\)\)\s*\{\s*location\.replace/.test(html);
    if (isAdminPage && !admin) { res.writeHead(302, { Location: '/admin-signin.html', 'Cache-Control': 'no-store' }); return res.end(); }
    if (needsAuth && !s) { res.writeHead(302, { Location: '/index.html', 'Cache-Control': 'no-store' }); return res.end(); }
    const nonce = crypto.randomBytes(16).toString('base64');
    securityHeaders(res, nonce);
    const scope = isAdminPage || f.name === 'admin-signin.html' ? '?scope=admin' : '';
    let out = html.split('{{BASE_URL}}').join(config.publicBaseUrl).replace(/<script(?![^>]*\bnonce=)/g, '<script nonce="' + nonce + '"');
    out = out.replace(/<head([^>]*)>/i, '<head$1><script nonce="' + nonce + '" src="assets/server-shim.js' + (scope ? '?scope=admin' : '') + '"></script>');
    send(res, 200, out, { 'Content-Type': STATIC_EXT['.html'], 'Cache-Control': 'no-store' });
  }

  function serveStatic(req, res, url) {
    const f = resolveStatic(url.pathname);
    let stat = null;
    if (f) { try { stat = fs.statSync(f.full); } catch (e) { stat = null; } }
    if (!f || !stat || !stat.isFile()) {
      securityHeaders(res, null);
      const nf = path.join(config.staticRoot, '404.html');
      if (fs.existsSync(nf)) return send(res, 404, fs.readFileSync(nf), { 'Content-Type': STATIC_EXT['.html'], 'Cache-Control': 'no-store' });
      return send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
    }
    if (f.ext === '.html') return servePage(req, res, f);
    securityHeaders(res, null);
    const noCache = f.name === 'sw.js' || f.name === 'server-shim.js';
    send(res, 200, req.method === 'HEAD' ? '' : fs.readFileSync(f.full), { 'Content-Type': STATIC_EXT[f.ext], 'Cache-Control': noCache ? 'no-cache' : 'public, max-age=300' });
  }

  // ---------- server ----------
  const server = http.createServer(async (req, res) => {
    try {
      securityHeaders(res, null);
      // Only the configured public host is accepted: stops host-header tricks (reset poisoning, cache poisoning).
      const host = String(req.headers.host || '').toLowerCase();
      if (host !== config.publicHost) return send(res, 421, 'Misdirected request', { 'Content-Type': 'text/plain' });
      if (req.url.length > 2048) return send(res, 414, 'URI too long', { 'Content-Type': 'text/plain' });
      const url = new URL(req.url, config.publicBaseUrl);
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', { 'Content-Type': 'text/plain', Allow: 'GET, HEAD' });
      if (pub.handle(req, res, url, send)) return;
      if (url.pathname === '/offline') { return send(res, 200, 'You appear to be offline.', { 'Content-Type': 'text/plain' }); }
      return serveStatic(req, res, url);
    } catch (e) {
      log(null, 'server-error', e && e.message);
      if (!res.headersSent) { try { sendJson(res, 500, { ok: false, error: 'server-error' }); } catch (_) { /* socket gone */ } }
    }
  });
  server.requestTimeout = 30000; server.headersTimeout = 15000; server.keepAliveTimeout = 5000; server.maxHeadersCount = 60;

  function close() { limiter.close(); return new Promise((r) => server.close(() => { try { db.close(); } catch (e) { /* ignore */ } r(); })); }
  return { server, config, db, mailer, close };
}

module.exports = { createApp };
