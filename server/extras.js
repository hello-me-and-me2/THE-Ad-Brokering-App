'use strict';
// Account extras: signed-in devices, terms acceptance, team members on a business account,
// channel-ownership proofs, and push-notification subscriptions.
const sec = require('./security');
const { endpointAllowed } = require('./push');

const PLATFORMS = {
  youtube: ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'],
  tiktok: ['tiktok.com', 'www.tiktok.com'],
  instagram: ['instagram.com', 'www.instagram.com'],
  x: ['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'],
  twitch: ['twitch.tv', 'www.twitch.tv'],
  linkedin: ['linkedin.com', 'www.linkedin.com']
};
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function deviceLabel(ua) {
  const s = String(ua || '');
  const browser = /Edg\//.test(s) ? 'Edge' : /OPR\//.test(s) ? 'Opera' : /Firefox\//.test(s) ? 'Firefox' : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : 'A browser';
  const os = /iPhone|iPad/.test(s) ? 'iOS' : /Android/.test(s) ? 'Android' : /Windows/.test(s) ? 'Windows' : /Mac OS X|Macintosh/.test(s) ? 'macOS' : /Linux/.test(s) ? 'Linux' : '';
  return browser + (os ? ' on ' + os : '');
}

function createExtras({ db, config, limiter, log, mailLater, issueToken, consumeToken, push }) {
  const code = () => Array.from({ length: 6 }, () => CODE_CHARS[require('crypto').randomInt(CODE_CHARS.length)]).join('');
  const newId = () => sec.randomToken(9).replace(/[^A-Za-z0-9]/g, 'x');

  // ---- devices: remember which browsers have signed in, so a new one can be flagged by email ----
  function noteDevice(username, deviceId) {
    const h = sec.sha256(deviceId);
    const row = db.prepare('SELECT 1 FROM devices WHERE username = ? AND hash = ?').get(username, h);
    const any = db.prepare('SELECT COUNT(*) n FROM devices WHERE username = ?').get(username).n;
    const t = Date.now();
    if (row) { db.prepare('UPDATE devices SET last_seen = ? WHERE username = ? AND hash = ?').run(t, username, h); return { isNew: false, first: false }; }
    db.prepare('INSERT INTO devices (username, hash, first_seen, last_seen) VALUES (?,?,?,?)').run(username, h, t, t);
    // keep the list from growing without limit
    db.prepare('DELETE FROM devices WHERE username = ? AND hash NOT IN (SELECT hash FROM devices WHERE username = ? ORDER BY last_seen DESC LIMIT 30)').run(username, username);
    return { isNew: true, first: any === 0 };
  }
  function newLoginEmail(acct, ua) {
    mailLater({ to: acct.email, subject: 'New sign-in to your account — THE INTROductory', text: 'Hi ' + acct.username + ',\n\nYour account was just signed in to from a browser we haven\'t seen before:\n\n  ' + deviceLabel(ua) + '\n  ' + new Date().toUTCString() + '\n\nIf this was you, nothing else to do. If it wasn\'t, reset your password right away: ' + config.publicBaseUrl + '/login.html (choose Forgot password). Resetting signs every device out.' });
  }

  // ---- handlers ----
  // Returns true when it handled the request.
  async function handle(p, method, req, res, body, h) {
    const { sendJson, fail, getSession, requireOwner, requireUser } = h;

    // ----- signed-in devices -----
    if (p === '/api/account/sessions' && method === 'GET') {
      const s = requireOwner(req, res); if (!s) return true;
      const rows = db.prepare('SELECT id_hash, created_at, last_seen, ua, actor FROM sessions WHERE username = ? AND is_admin = 0 ORDER BY last_seen DESC').all(s.username);
      const members = {}; db.prepare('SELECT id, name FROM team_members WHERE account = ?').all(s.username).forEach((m) => { members[m.id] = m.name; });
      sendJson(res, 200, { ok: true, sessions: rows.map((r) => ({ id: r.id_hash.slice(0, 12), current: r.id_hash === s.idHash, device: deviceLabel(r.ua), createdAt: r.created_at, lastSeen: r.last_seen, by: r.actor ? (members[r.actor] || 'Team member') : null })) });
      return true;
    }
    if (p === '/api/account/sessions/revoke' && method === 'POST') {
      const s = requireOwner(req, res); if (!s) return true;
      const id = typeof body.id === 'string' && /^[0-9a-f]{12}$/.test(body.id) ? body.id : null;
      if (!id) { fail(res, 400, 'bad-request'); return true; }
      const r = db.prepare("DELETE FROM sessions WHERE username = ? AND is_admin = 0 AND substr(id_hash, 1, 12) = ? AND id_hash != ?").run(s.username, id, s.idHash);
      sendJson(res, 200, { ok: true, removed: Number(r.changes) });
      return true;
    }
    if (p === '/api/account/sessions/revoke-others' && method === 'POST') {
      const s = requireOwner(req, res); if (!s) return true;
      const r = db.prepare('DELETE FROM sessions WHERE username = ? AND is_admin = 0 AND id_hash != ?').run(s.username, s.idHash);
      log(s.username, 'sessions-revoked', String(r.changes));
      sendJson(res, 200, { ok: true, removed: Number(r.changes) });
      return true;
    }

    // ----- terms -----
    if (p === '/api/account/accept-terms' && method === 'POST') {
      const s = requireUser(req, res); if (!s) return true;
      if (!s.actor) db.prepare('UPDATE accounts SET terms_version = ?, terms_at = ? WHERE username = ?').run(config.termsVersion, new Date().toISOString(), s.username);
      else db.prepare('UPDATE accounts SET terms_version = ?, terms_at = ? WHERE username = ?').run(config.termsVersion, new Date().toISOString(), s.username); // a teammate accepting on behalf of the account's own use of the site
      log(s.username, 'terms-accepted', config.termsVersion);
      sendJson(res, 200, { ok: true });
      return true;
    }

    // ----- team members (business accounts) -----
    if (p === '/api/team' && method === 'GET') {
      const s = requireOwner(req, res); if (!s) return true;
      const rows = db.prepare('SELECT id, name, email, state, created_at, last_login FROM team_members WHERE account = ? ORDER BY created_at').all(s.username);
      sendJson(res, 200, { ok: true, max: config.teamMax, members: rows.map((m) => ({ id: m.id, name: m.name, email: m.email, state: m.state, createdAt: m.created_at, lastLogin: m.last_login || null })) });
      return true;
    }
    if (p === '/api/team/invite' && method === 'POST') {
      const s = requireOwner(req, res); if (!s) return true;
      if (s.user.role !== 'business') { fail(res, 403, 'business-only'); return true; }
      if (!limiter.hit('teaminvite:' + s.username.toLowerCase(), 10, 86400000).ok) { fail(res, 429, 'rate-limited'); return true; }
      const email = String(body.email || '').trim().toLowerCase(), name = String(body.name || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60);
      if (!sec.validEmail(email)) { fail(res, 400, 'invalid-email'); return true; }
      if (!name) { fail(res, 400, 'name-required'); return true; }
      if (db.prepare('SELECT COUNT(*) n FROM team_members WHERE account = ?').get(s.username).n >= config.teamMax) { fail(res, 400, 'team-full'); return true; }
      // The same answer whether or not the address is already in use, so this can't be used to find out who has an account.
      const taken = db.prepare('SELECT 1 FROM accounts WHERE email = ?').get(email) || db.prepare('SELECT 1 FROM team_members WHERE email = ?').get(email);
      if (!taken) {
        const id = newId();
        db.prepare("INSERT INTO team_members (id, account, email, name, state, created_at) VALUES (?,?,?,?, 'invited', ?)").run(id, s.username, email, name, new Date().toISOString());
        const t = issueToken('team', id, 7 * 86400000);
        mailLater({ to: email, subject: 'You\'ve been invited to ' + s.username + ' on THE INTROductory', text: 'Hi ' + name + ',\n\n' + s.username + ' invited you to help run their business account on THE INTROductory.\n\nChoose a password to join:\n' + config.publicBaseUrl + '/login.html?team=' + t + '\n\nThe link works once and expires in 7 days. If you weren\'t expecting this, ignore this email.' });
        log(s.username, 'team-invite', name);
      }
      sendJson(res, 200, { ok: true });
      return true;
    }
    if (p === '/api/team/accept' && method === 'POST') {
      const peek = db.prepare('SELECT username FROM tokens WHERE hash = ? AND kind = ?').get(sec.sha256(String(body.token || '')), 'team');
      const m0 = peek && db.prepare("SELECT * FROM team_members WHERE id = ? AND state = 'invited'").get(peek.username);
      const pw = sec.passwordProblem(body.password, { email: m0 && m0.email });
      if (pw) { fail(res, 400, 'weak-password', { reason: pw }); return true; }
      const row = consumeToken('team', body.token);
      if (!row) { fail(res, 400, 'invalid-token'); return true; }
      const name = String(body.name || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60);
      const hash = await sec.hashPassword(body.password, config.scrypt);
      db.prepare("UPDATE team_members SET pw_hash = ?, state = 'active', name = COALESCE(NULLIF(?, ''), name) WHERE id = ?").run(hash, name, row.username);
      const m = db.prepare('SELECT account, email FROM team_members WHERE id = ?').get(row.username);
      log(m.account, 'team-joined', m.email);
      sendJson(res, 200, { ok: true, email: m.email });
      return true;
    }
    if (p === '/api/team/remove' && method === 'POST') {
      const s = requireOwner(req, res); if (!s) return true;
      const id = typeof body.id === 'string' && /^[A-Za-z0-9]{1,24}$/.test(body.id) ? body.id : null;
      const m = id && db.prepare('SELECT id, name FROM team_members WHERE id = ? AND account = ?').get(id, s.username);
      if (!m) { fail(res, 404, 'not-found'); return true; }
      db.prepare('DELETE FROM sessions WHERE actor = ?').run(m.id);
      db.prepare('DELETE FROM tokens WHERE kind = ? AND username = ?').run('team', m.id);
      db.prepare('DELETE FROM team_members WHERE id = ?').run(m.id);
      log(s.username, 'team-removed', m.name);
      sendJson(res, 200, { ok: true });
      return true;
    }

    // ----- channel ownership proofs -----
    if (p === '/api/social/request' && method === 'POST') {
      const s = requireUser(req, res); if (!s) return true;
      const platform = String(body.platform || ''); let url;
      try { url = new URL(String(body.url || '').trim()); } catch (e) { fail(res, 400, 'invalid-url'); return true; }
      if (!PLATFORMS[platform] || url.protocol !== 'https:' || url.username || url.password || url.port || !PLATFORMS[platform].includes(url.hostname.toLowerCase()) || url.pathname.length < 2 || String(body.url).length > 200) { fail(res, 400, 'invalid-url'); return true; }
      url.hash = '';
      const cur = db.prepare('SELECT * FROM social_proofs WHERE username = ?').all(s.username);
      if (cur.some((r) => r.platform === platform && r.status !== 'rejected')) { fail(res, 409, 'already-requested'); return true; }
      if (cur.length >= 8) { fail(res, 400, 'too-many'); return true; }
      if (!limiter.hit('social:' + s.username.toLowerCase(), 10, 3600000).ok) { fail(res, 429, 'rate-limited'); return true; }
      db.prepare("DELETE FROM social_proofs WHERE username = ? AND platform = ? AND status = 'rejected'").run(s.username, platform);
      const id = newId(), c = 'INTRO-' + code();
      db.prepare("INSERT INTO social_proofs (id, username, platform, url, code, status, created_at) VALUES (?,?,?,?,?, 'pending', ?)").run(id, s.username, platform, url.toString(), c, Date.now());
      sendJson(res, 200, { ok: true, id, code: c });
      return true;
    }
    if (p === '/api/social/remove' && method === 'POST') {
      const s = requireUser(req, res); if (!s) return true;
      const r = db.prepare('DELETE FROM social_proofs WHERE id = ? AND username = ?').run(String(body.id || ''), s.username);
      sendJson(res, r.changes ? 200 : 404, r.changes ? { ok: true } : { ok: false, error: 'not-found' });
      return true;
    }

    // ----- push -----
    if (p === '/api/push/subscribe' && method === 'POST') {
      const s = requireUser(req, res); if (!s) return true;
      if (!push.enabled) { fail(res, 404, 'push-disabled'); return true; }
      if (!limiter.hit('pushsub:' + s.username.toLowerCase(), 20, 3600000).ok) { fail(res, 429, 'rate-limited'); return true; }
      const sub = body.subscription || {}, keys = sub.keys || {};
      if (typeof sub.endpoint !== 'string' || sub.endpoint.length > 600 || !endpointAllowed(sub.endpoint, config.vapid.allowAnyHost) || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string' || keys.p256dh.length > 120 || keys.auth.length > 60) { fail(res, 400, 'invalid-subscription'); return true; }
      try { require('./push').encryptPayload('x', keys.p256dh, keys.auth); } catch (e) { fail(res, 400, 'invalid-subscription'); return true; }
      if ((db.prepare('SELECT COUNT(*) n FROM push_subs WHERE username = ?').get(s.username).n) >= 10) db.prepare('DELETE FROM push_subs WHERE id = (SELECT MIN(id) FROM push_subs WHERE username = ?)').run(s.username);
      db.prepare('INSERT INTO push_subs (username, endpoint, p256dh, auth, created_at) VALUES (?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET username = excluded.username, p256dh = excluded.p256dh, auth = excluded.auth').run(s.username, sub.endpoint, keys.p256dh, keys.auth, Date.now());
      sendJson(res, 200, { ok: true });
      return true;
    }
    if (p === '/api/push/unsubscribe' && method === 'POST') {
      const s = requireUser(req, res); if (!s) return true;
      db.prepare('DELETE FROM push_subs WHERE endpoint = ? AND username = ?').run(String(body.endpoint || '').slice(0, 600), s.username);
      sendJson(res, 200, { ok: true });
      return true;
    }
    return false;
  }

  function socialFor(username, includePending) {
    return db.prepare('SELECT id, platform, url, code, status, decided_at FROM social_proofs WHERE username = ? ORDER BY created_at').all(username)
      .filter((r) => r.status === 'confirmed' || includePending)
      .map((r) => (includePending ? { id: r.id, platform: r.platform, url: r.url, code: r.status === 'pending' ? r.code : undefined, status: r.status } : { platform: r.platform, url: r.url, status: 'confirmed' }));
  }

  return { handle, noteDevice, newLoginEmail, deviceLabel, socialFor, PLATFORMS };
}
module.exports = { createExtras, deviceLabel };
