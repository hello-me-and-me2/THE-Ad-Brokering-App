'use strict';
// Real one-to-one messaging between accounts. A conversation starts as a request
// the other person must accept (so strangers can't flood anyone's inbox); after
// that, both sides can send text, offers, offer decisions and contract links.
const { tx } = require('./db');

const pairKey = (x, y) => [String(x).toLowerCase(), String(y).toLowerCase()].sort().join('|');
const str = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max) : '');
const num = (v) => (Number.isFinite(v) && v >= 0 && v <= 10000000 ? Math.round(v * 100) / 100 : null);

function cleanMessage(m) {
  if (!m || typeof m !== 'object') return null;
  if (m.type === undefined || m.type === 'text') {
    const text = str(m.text, 2000);
    return text ? { text } : null;
  }
  if (m.type === 'offer' || m.type === 'offer-decision') {
    const amount = num(m.amount); if (amount === null) return null;
    const out = { type: m.type, amount, videos: Number.isInteger(m.videos) && m.videos >= 0 && m.videos <= 1000 ? m.videos : 0, deliverables: str(m.deliverables, 300) || null, timeline: str(m.timeline, 80) || null };
    if (m.type === 'offer-decision') { if (m.decision !== 'accepted' && m.decision !== 'declined') return null; out.decision = m.decision; }
    return out;
  }
  if (m.type === 'contract') {
    const contractId = str(m.contractId, 80), contractName = str(m.contractName, 160);
    if (!contractId || !contractName || (m.action !== 'sent' && m.action !== 'revised')) return null;
    return { type: 'contract', contractId, contractName, action: m.action };
  }
  return null;
}

function createMessages({ db, limiter, readGlobal, isBlocked, getPrivacy }) {
  const typingAt = new Map(); // 'pair|user' -> time of their last keystroke (kept in memory only)
  const priv = (u) => Object.assign({ receipts: true, typing: true }, getPrivacy ? getPrivacy(u) : {});
  const account = (u) => db.prepare('SELECT username FROM accounts WHERE username = ?').get(u);
  const convo = (a, b) => db.prepare('SELECT * FROM convos WHERE pair = ?').get(pairKey(a, b));

  function suspended(u) { const m = readGlobal('tba_suspended'); return !!(m && typeof m === 'object' && !Array.isArray(m) && Object.keys(m).some((k) => k.toLowerCase() === String(u).toLowerCase() && m[k])); }

  function request(me, to, text) {
    if (!account(to)) return { status: 404, error: 'not-a-member' };
    if (String(to).toLowerCase() === me.toLowerCase()) return { status: 400, error: 'self' };
    const real = account(to).username;
    if (isBlocked(real, me) || isBlocked(me, real) || suspended(real)) return { status: 403, error: 'unavailable' }; // same answer for all three
    if (!limiter.hit('msgreq:' + me.toLowerCase(), 20, 3600000).ok) return { status: 429, error: 'rate-limited' };
    const note = str(text, 500);
    return tx(db, () => {
      const c = convo(me, real);
      const t = Date.now();
      if (c && c.state === 'declined') return { status: 403, error: 'unavailable' };
      if (c && c.state === 'active') return { status: 200, state: 'active' };
      if (c && c.state === 'pending') {
        if (c.requester.toLowerCase() !== me.toLowerCase()) { // they already asked us: asking back means yes
          db.prepare("UPDATE convos SET state = 'active' WHERE pair = ?").run(c.pair);
          return { status: 200, state: 'active' };
        }
        return { status: 200, state: 'pending' };
      }
      db.prepare('INSERT INTO convos (pair, a, b, state, requester, created_at) VALUES (?,?,?,?,?,?)').run(pairKey(me, real), me, real, 'pending', me, t);
      if (note) db.prepare('INSERT INTO messages (pair, sender, body, created_at) VALUES (?,?,?,?)').run(pairKey(me, real), me, JSON.stringify({ text: note }), t);
      return { status: 200, state: 'pending' };
    });
  }

  function respond(me, from, accept) {
    return tx(db, () => {
      const c = account(from) && convo(me, from);
      if (!c || c.state !== 'pending' || c.requester.toLowerCase() === me.toLowerCase()) return { status: 404, error: 'not-found' };
      db.prepare('UPDATE convos SET state = ? WHERE pair = ?').run(accept ? 'active' : 'declined', c.pair);
      return { status: 200, state: accept ? 'active' : 'declined' };
    });
  }

  function send(me, to, message, contractCheck, by) {
    if (!account(to)) return { status: 404, error: 'not-found' };
    const real = account(to).username;
    const body = cleanMessage(message);
    if (!body) return { status: 400, error: 'invalid-message' };
    const c = convo(me, real);
    if (!c || c.state !== 'active') return { status: 403, error: 'not-connected' };
    if (isBlocked(real, me) || isBlocked(me, real) || suspended(real)) return { status: 403, error: 'unavailable' };
    if (body.type === 'contract' && !contractCheck(body.contractId, real)) return { status: 400, error: 'invalid-contract' };
    if (by) body.by = String(by).slice(0, 60); // a teammate sent this on behalf of the account
    if (!limiter.hit('msgsend:' + me.toLowerCase(), 60, 60000).ok) return { status: 429, error: 'rate-limited' };
    const info = db.prepare('INSERT INTO messages (pair, sender, body, created_at) VALUES (?,?,?,?)').run(c.pair, me, JSON.stringify(body), Date.now());
    return { status: 200, id: Number(info.lastInsertRowid) };
  }

  // Marks everything up to `upTo` in a conversation as read by me.
  function markRead(me, other, upTo) {
    const o = account(other); const c = o && convo(me, o.username);
    if (!c || c.state !== 'active') return { status: 404, error: 'not-found' };
    const max = db.prepare('SELECT COALESCE(MAX(id),0) n FROM messages WHERE pair = ?').get(c.pair).n;
    const id = Math.min(Math.max(parseInt(upTo, 10) || 0, 0), max);
    db.prepare('INSERT INTO reads (pair, username, last_id) VALUES (?,?,?) ON CONFLICT(pair, username) DO UPDATE SET last_id = MAX(last_id, excluded.last_id)').run(c.pair, me, id);
    return { status: 200 };
  }

  // "Is typing..." — a short-lived signal, never stored.
  function typing(me, other) {
    const o = account(other); const c = o && convo(me, o.username);
    if (!c || c.state !== 'active') return { status: 404, error: 'not-found' };
    if (!priv(me).typing) return { status: 200 };
    if (!limiter.hit('typing:' + me.toLowerCase(), 40, 60000).ok) return { status: 429, error: 'rate-limited' };
    typingAt.set(c.pair + '|' + me.toLowerCase(), Date.now());
    return { status: 200 };
  }

  // Everything this person is part of; `since` returns only newer messages.
  function list(me, since) {
    const convos = db.prepare('SELECT * FROM convos WHERE a = ? OR b = ?').all(me, me);
    const out = { convos: [], messages: [], last: Number(since) || 0 };
    const pairs = [];
    for (const c of convos) {
      const other = c.a.toLowerCase() === me.toLowerCase() ? c.b : c.a;
      if (c.state === 'declined' && c.requester.toLowerCase() !== me.toLowerCase()) continue; // a decline is only shown to who declined
      const entry = { with: other, state: c.state === 'declined' ? 'pending' : c.state, requester: c.requester, since: c.created_at };
      if (c.state === 'active') {
        // Read receipts and typing only flow when BOTH people have them switched on.
        const both = priv(me).receipts && priv(other).receipts;
        const theirRead = db.prepare('SELECT last_id FROM reads WHERE pair = ? AND username = ?').get(c.pair, other);
        entry.peerRead = both && theirRead ? theirRead.last_id : 0;
        const t = typingAt.get(c.pair + '|' + other.toLowerCase());
        entry.typing = !!(t && Date.now() - t < 6000 && priv(me).typing && priv(other).typing);
      }
      out.convos.push(entry);
      if (c.state !== 'declined') pairs.push([c.pair, other]);
    }
    for (const [pair, other] of pairs) {
      const rows = db.prepare('SELECT id, sender, body, created_at FROM messages WHERE pair = ? AND id > ? ORDER BY id DESC LIMIT 500').all(pair, Number(since) || 0).reverse();
      for (const r of rows) { out.messages.push({ id: r.id, with: other, mine: r.sender.toLowerCase() === me.toLowerCase(), body: JSON.parse(r.body), at: r.created_at }); if (r.id > out.last) out.last = r.id; }
    }
    out.messages.sort((x, y) => x.id - y.id);
    return out;
  }

  function purgeUser(u) {
    const cs = db.prepare('SELECT pair FROM convos WHERE a = ? OR b = ?').all(u, u);
    for (const c of cs) { db.prepare('DELETE FROM reads WHERE pair = ?').run(c.pair); db.prepare('DELETE FROM messages WHERE pair = ?').run(c.pair); db.prepare('DELETE FROM convos WHERE pair = ?').run(c.pair); }
  }
  // How quickly and how reliably each member answers, from real conversations only.
  // Needs a few samples before it says anything, so one fast reply can't make someone look responsive.
  function responsiveness() {
    const out = {}; const deltas = {};
    for (const c of db.prepare("SELECT pair, a, b FROM convos WHERE state = 'active'").all()) {
      const waiting = {}; // user -> when the oldest message still waiting on their answer arrived
      for (const r of db.prepare('SELECT sender, created_at FROM messages WHERE pair = ? ORDER BY id').all(c.pair)) {
        const s = r.sender.toLowerCase(); const o = s === c.a.toLowerCase() ? c.b.toLowerCase() : c.a.toLowerCase();
        if (waiting[s] !== undefined) { (deltas[s] = deltas[s] || []).push(r.created_at - waiting[s]); delete waiting[s]; }
        if (waiting[o] === undefined) waiting[o] = r.created_at;
      }
    }
    for (const u of Object.keys(deltas)) {
      const d = deltas[u].sort((x, y) => x - y);
      if (d.length >= 3) out[u] = { replyHours: Math.round((d[Math.floor(d.length / 2)] / 3600000) * 10) / 10, samples: d.length };
    }
    return out;
  }
  return { request, respond, send, list, purgeUser, cleanMessage, markRead, typing, responsiveness };
}

module.exports = { createMessages, cleanMessage, pairKey };
