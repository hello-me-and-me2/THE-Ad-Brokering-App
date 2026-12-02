'use strict';
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { tx } = require('./db');
const sec = require('./security');

const BACKUP_RE = /^app-\d{8}-\d{6}\.sqlite$/;
const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, '').replace('T', '-');

function createAdmin({ db, config, msgs, readGlobal, issueToken, mailLater, deleteAccount, log }) {
  const backupDir = path.join(config.dataDir, 'backups');
  const dbFile = path.join(config.dataDir, 'app.sqlite');

  function listBackups() {
    try {
      return fs.readdirSync(backupDir).filter((f) => BACKUP_RE.test(f)).map((f) => { const st = fs.statSync(path.join(backupDir, f)); return { name: f, bytes: st.size, at: st.mtime.toISOString() }; }).sort((a, b) => b.name.localeCompare(a.name));
    } catch (e) { return []; }
  }

  // A consistent snapshot, safe to take while the app is running.
  function createBackup() {
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    // Names sort by time, and a new backup must always sort after the newest one (pruning keeps the highest names).
    const newest = (listBackups()[0] || { name: '' }).name;
    let name = 'app-' + stamp() + '.sqlite';
    for (let i = 1; name <= newest; i++) name = 'app-' + stamp(new Date(Date.now() + i * 1000)) + '.sqlite';
    const file = path.join(backupDir, name);
    db.exec("VACUUM INTO '" + file.replace(/'/g, "''") + "'"); // file name is generated here, never user input
    try { fs.chmodSync(file, 0o600); } catch (e) { /* best effort */ }
    const keep = config.backupKeep;
    listBackups().slice(keep).forEach((b) => { try { fs.unlinkSync(path.join(backupDir, b.name)); } catch (e) { /* ignore */ } });
    return { name, bytes: fs.statSync(file).size };
  }

  function overview() {
    const one = (sql, ...a) => db.prepare(sql).get(...a);
    const day = new Date(Date.now() - 86400000).toISOString();
    const week = new Date(Date.now() - 7 * 86400000).toISOString();
    let dbBytes = 0; try { dbBytes = fs.statSync(dbFile).size; } catch (e) { /* in-memory */ }
    const backups = listBackups();
    return {
      accounts: one('SELECT COUNT(*) n FROM accounts').n,
      unverified: one('SELECT COUNT(*) n FROM accounts WHERE email_verified = 0').n,
      signupsWeek: one('SELECT COUNT(*) n FROM accounts WHERE created_at > ?', week).n,
      sessions: one('SELECT COUNT(*) n FROM sessions WHERE is_admin = 0').n,
      conversations: one("SELECT COUNT(*) n FROM convos WHERE state = 'active'").n,
      pendingRequests: one("SELECT COUNT(*) n FROM convos WHERE state = 'pending'").n,
      messages: one('SELECT COUNT(*) n FROM messages').n,
      storedValues: one('SELECT COUNT(*) n FROM kv_private').n,
      dbBytes,
      diskFreeNote: null,
      failedLogins24h: one("SELECT COUNT(*) n FROM audit WHERE action = 'login-failed' AND at > ?", day).n,
      adminFailures24h: one("SELECT COUNT(*) n FROM audit WHERE action = 'admin-login-failed' AND at > ?", day).n,
      failedEmails24h: one("SELECT COUNT(*) n FROM audit WHERE action = 'mail-failed' AND at > ?", day).n,
      lastBackup: backups[0] || null,
      backupCount: backups.length,
      backupIntervalHours: config.backupIntervalHours,
      backupWarning: !backups[0] ? 'No backup has been made yet.' : (Date.now() - new Date(backups[0].at).getTime() > 36 * 3600000 ? 'The newest backup is over 36 hours old.' : null),
      mailProvider: config.mail.provider || 'none',
      signing: !!config.features.signing
    };
  }

  function userDetail(username) {
    const a = db.prepare('SELECT username, role, email, email_verified, created_at FROM accounts WHERE username = ?').get(username);
    if (!a) return null;
    const kv = db.prepare('SELECT COUNT(*) n, COALESCE(SUM(LENGTH(value)),0) b FROM kv_private WHERE username = ?').get(username);
    const lastLogin = db.prepare("SELECT at FROM audit WHERE actor = ? AND action = 'login' ORDER BY id DESC LIMIT 1").get(username);
    const sus = readGlobal('tba_suspended');
    return {
      username: a.username, role: a.role, email: a.email, emailVerified: !!a.email_verified, joinedAt: a.created_at,
      lastLogin: lastLogin ? lastLogin.at : null,
      sessions: db.prepare('SELECT COUNT(*) n FROM sessions WHERE username = ?').get(username).n,
      storedValues: kv.n, storedBytes: kv.b,
      conversations: db.prepare('SELECT COUNT(*) n FROM convos WHERE a = ? OR b = ?').get(username, username).n,
      suspended: !!(sus && !Array.isArray(sus) && Object.keys(sus).some((k) => k.toLowerCase() === a.username.toLowerCase() && sus[k]))
    };
  }

  function auditList(q) {
    const limit = Math.min(Math.max(parseInt(q.get('limit'), 10) || 100, 1), 500);
    const before = parseInt(q.get('before'), 10) || 0;
    const where = []; const args = [];
    if (before) { where.push('id < ?'); args.push(before); }
    const action = q.get('action'); if (action && /^[a-z-]{1,40}$/.test(action)) { where.push('action = ?'); args.push(action); }
    const actor = q.get('actor'); if (actor && sec.validUsername(actor)) { where.push('actor = ?'); args.push(actor); }
    const rows = db.prepare('SELECT id, at, actor, action, detail FROM audit' + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY id DESC LIMIT ?').all(...args, limit);
    const actions = db.prepare('SELECT DISTINCT action FROM audit ORDER BY action').all().map((r) => r.action);
    return { rows, actions };
  }

  // Put one person's stored data back from a snapshot (account row too if it was deleted).
  function restoreUser(backupName, username) {
    if (!BACKUP_RE.test(String(backupName)) || !sec.validUsername(username)) return { status: 400, error: 'bad-request' };
    const file = path.join(backupDir, backupName);
    if (!fs.existsSync(file)) return { status: 404, error: 'no-such-backup' };
    const old = new DatabaseSync(file, { readOnly: true });
    try {
      const acct = old.prepare('SELECT * FROM accounts WHERE username = ?').get(username);
      if (!acct) return { status: 404, error: 'user-not-in-backup' };
      const rows = old.prepare('SELECT key, value FROM kv_private WHERE username = ?').all(username);
      let recreated = false;
      const result = tx(db, () => {
        if (!db.prepare('SELECT 1 FROM accounts WHERE username = ?').get(username)) {
          if (db.prepare('SELECT 1 FROM accounts WHERE email = ?').get(acct.email)) return { status: 409, error: 'email-in-use' };
          db.prepare('INSERT INTO accounts (username, display, email, pw_hash, role, created_at, email_verified) VALUES (?,?,?,?,?,?,?)').run(acct.username, acct.display, acct.email, acct.pw_hash, acct.role, acct.created_at, acct.email_verified);
          recreated = true;
        }
        db.prepare('DELETE FROM kv_private WHERE username = ?').run(acct.username);
        const ins = db.prepare('INSERT INTO kv_private (username, key, value) VALUES (?,?,?)');
        rows.forEach((r) => ins.run(acct.username, r.key, r.value));
        return null;
      });
      if (result) return result;
      return { status: 200, restoredValues: rows.length, recreatedAccount: recreated };
    } finally { old.close(); }
  }

  const needUser = (u) => (sec.validUsername(u) ? db.prepare('SELECT * FROM accounts WHERE username = ?').get(u) : null);

  // Returns true when it handled the request.
  function handle(req, res, url, body, helpers) {
    const { sendJson, fail } = helpers; const p = url.pathname; const m = req.method;
    const reply = (status, o) => (o && o.error ? fail(res, status, o.error) : sendJson(res, status, Object.assign({ ok: true }, o)));
    if (m === 'GET') {
      if (p === '/api/admin/overview') return reply(200, overview()), true;
      if (p === '/api/admin/audit') return reply(200, auditList(url.searchParams)), true;
      if (p === '/api/admin/backups') return reply(200, { backups: listBackups(), keep: config.backupKeep }), true;
      if (p === '/api/admin/social') {
        const rows = db.prepare("SELECT id, username, platform, url, code, status, created_at FROM social_proofs WHERE status = 'pending' ORDER BY created_at LIMIT 200").all();
        return reply(200, { requests: rows.map((r) => ({ id: r.id, username: r.username, platform: r.platform, url: r.url, code: r.code, createdAt: r.created_at })) }), true;
      }
      let mm = /^\/api\/admin\/user\/([A-Za-z0-9_]+)$/.exec(p);
      if (mm) { const d = userDetail(mm[1]); return d ? reply(200, d) : fail(res, 404, 'not-found'), true; }
      mm = /^\/api\/admin\/user\/([A-Za-z0-9_]+)\/export$/.exec(p);
      if (mm) {
        const a = needUser(mm[1]); if (!a) return fail(res, 404, 'not-found'), true;
        const data = {}; db.prepare('SELECT key, value FROM kv_private WHERE username = ?').all(a.username).forEach((r) => { if (!/^tba_password_hash/.test(r.key)) data[r.key] = r.value; });
        log('admin', 'admin-export-user', a.username);
        return reply(200, { account: { username: a.username, email: a.email, role: a.role, joinedAt: a.created_at, emailVerified: !!a.email_verified }, data, messageCount: db.prepare('SELECT COUNT(*) n FROM messages WHERE sender = ?').get(a.username).n, note: 'Message contents are private and not included.' }), true;
      }
      return false;
    }
    if (p === '/api/admin/social/decide') {
      const row = db.prepare("SELECT * FROM social_proofs WHERE id = ? AND status = 'pending'").get(String(body.id || ''));
      if (!row) return fail(res, 404, 'not-found'), true;
      db.prepare('UPDATE social_proofs SET status = ?, decided_at = ? WHERE id = ?').run(body.confirm === true ? 'confirmed' : 'rejected', Date.now(), row.id);
      log('admin', body.confirm === true ? 'admin-social-confirm' : 'admin-social-reject', row.username + ' ' + row.platform);
      return reply(200, {}), true;
    }
    if (p === '/api/admin/backup') { const b = createBackup(); log('admin', 'admin-backup', b.name); return reply(200, b), true; }
    if (p === '/api/admin/restore-user') { const r = restoreUser(body.backup, body.username); log('admin', 'admin-restore-user', body.username + ' from ' + body.backup + ' → ' + (r.error || 'ok')); return reply(r.status, r.error ? r : { restoredValues: r.restoredValues, recreatedAccount: r.recreatedAccount }), true; }
    const mm = /^\/api\/admin\/user\/(signout|send-reset|verify-email|delete)$/.exec(p);
    if (mm) {
      const a = needUser(body.username); if (!a) return fail(res, 404, 'not-found'), true;
      if (mm[1] === 'signout') { db.prepare('DELETE FROM sessions WHERE username = ?').run(a.username); }
      else if (mm[1] === 'verify-email') { db.prepare('UPDATE accounts SET email_verified = 1 WHERE username = ?').run(a.username); }
      else if (mm[1] === 'send-reset') {
        const t = issueToken('reset', a.username, 3600000);
        mailLater({ to: a.email, subject: 'Reset your password — THE INTROductory', text: 'The team started a password reset for your account:\n' + config.publicBaseUrl + '/login.html?reset=' + t + '\n\nThis link works once and expires in 1 hour. If you didn\'t expect this, contact support.' });
      } else if (mm[1] === 'delete') { if (body.confirm !== a.username) return fail(res, 400, 'confirm-required'), true; deleteAccount(a.username); }
      log('admin', 'admin-user-' + mm[1], a.username);
      return reply(200, {}), true;
    }
    return false;
  }

  return { handle, createBackup, listBackups, overview, restoreUser };
}
module.exports = { createAdmin, BACKUP_RE };
