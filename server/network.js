'use strict';
// "The Network": mutual connections. One person asks, the other accepts. Each
// person's connection list is stored by the server (people can't write it), and
// is publicly visible on their profile.
const { tx } = require('./db');
const { pairKey } = require('./messages');

function createNetwork({ db, limiter, isBlocked }) {
  const account = (u) => db.prepare('SELECT username FROM accounts WHERE username = ?').get(u);
  const row = (a, b) => db.prepare('SELECT * FROM net WHERE pair = ?').get(pairKey(a, b));

  // Rewrites both people's stored lists from the table (the single source of truth).
  function syncLists(...users) {
    for (const u of users) {
      const list = db.prepare("SELECT a, b FROM net WHERE state = 'connected' AND (a = ? OR b = ?)").all(u, u)
        .map((r) => (r.a.toLowerCase() === u.toLowerCase() ? r.b : r.a));
      const key = 'tba_network_' + u.toLowerCase();
      if (list.length) db.prepare('INSERT INTO kv_private (username, key, value) VALUES (?,?,?) ON CONFLICT(username, key) DO UPDATE SET value = excluded.value').run(u, key, JSON.stringify(list));
      else db.prepare('DELETE FROM kv_private WHERE username = ? AND key = ?').run(u, key);
    }
  }

  function request(me, to) {
    const other = account(to);
    if (!other || other.username.toLowerCase() === me.toLowerCase()) return { status: 404, error: 'not-found' };
    if (isBlocked(other.username, me) || isBlocked(me, other.username)) return { status: 403, error: 'unavailable' };
    if (!limiter.hit('netreq:' + me.toLowerCase(), 30, 3600000).ok) return { status: 429, error: 'rate-limited' };
    return tx(db, () => {
      const r = row(me, other.username);
      if (r && r.state === 'declined') return { status: 403, error: 'unavailable' };
      if (r && r.state === 'connected') return { status: 200, state: 'connected' };
      if (r && r.state === 'pending') {
        if (r.requester.toLowerCase() !== me.toLowerCase()) { db.prepare("UPDATE net SET state = 'connected' WHERE pair = ?").run(r.pair); syncLists(me, other.username); return { status: 200, state: 'connected' }; }
        return { status: 200, state: 'pending' };
      }
      db.prepare('INSERT INTO net (pair, a, b, state, requester, created_at) VALUES (?,?,?,?,?,?)').run(pairKey(me, other.username), me, other.username, 'pending', me, Date.now());
      return { status: 200, state: 'pending' };
    });
  }

  function respond(me, from, accept) {
    return tx(db, () => {
      const o = account(from); const r = o && row(me, o.username);
      if (!r || r.state !== 'pending' || r.requester.toLowerCase() === me.toLowerCase()) return { status: 404, error: 'not-found' };
      db.prepare('UPDATE net SET state = ? WHERE pair = ?').run(accept ? 'connected' : 'declined', r.pair);
      if (accept) syncLists(me, o.username);
      return { status: 200, state: accept ? 'connected' : 'declined' };
    });
  }

  function remove(me, other) {
    return tx(db, () => {
      const o = account(other); const r = o && row(me, o.username);
      if (!r || r.state !== 'connected') return { status: 404, error: 'not-found' };
      db.prepare('DELETE FROM net WHERE pair = ?').run(r.pair);
      syncLists(me, o.username);
      return { status: 200 };
    });
  }

  function list(me) {
    const out = [];
    for (const r of db.prepare('SELECT * FROM net WHERE a = ? OR b = ?').all(me, me)) {
      const other = r.a.toLowerCase() === me.toLowerCase() ? r.b : r.a;
      if (r.state === 'declined' && r.requester.toLowerCase() !== me.toLowerCase()) continue;
      out.push({ with: other, state: r.state === 'declined' ? 'pending' : r.state, requester: r.requester });
    }
    return out;
  }

  function purgeUser(u) {
    const rows = db.prepare('SELECT a, b FROM net WHERE a = ? OR b = ?').all(u, u);
    db.prepare('DELETE FROM net WHERE a = ? OR b = ?').run(u, u);
    rows.forEach((r) => { const o = r.a.toLowerCase() === u.toLowerCase() ? r.b : r.a; if (account(o)) syncLists(o); });
  }
  return { request, respond, remove, list, purgeUser };
}
module.exports = { createNetwork };
