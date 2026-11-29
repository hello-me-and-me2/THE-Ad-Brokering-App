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

function createMessages({ db, limiter, readGlobal, isBlocked }) {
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

  function send(me, to, message, contractCheck) {
    if (!account(to)) return { status: 404, error: 'not-found' };
    const real = account(to).username;
    const body = cleanMessage(message);
    if (!body) return { status: 400, error: 'invalid-message' };
    const c = convo(me, real);
    if (!c || c.state !== 'active') return { status: 403, error: 'not-connected' };
    if (isBlocked(real, me) || isBlocked(me, real) || suspended(real)) return { status: 403, error: 'unavailable' };
    if (body.type === 'contract' && !contractCheck(body.contractId, real)) return { status: 400, error: 'invalid-contract' };
    if (!limiter.hit('msgsend:' + me.toLowerCase(), 60, 60000).ok) return { status: 429, error: 'rate-limited' };
    const info = db.prepare('INSERT INTO messages (pair, sender, body, created_at) VALUES (?,?,?,?)').run(c.pair, me, JSON.stringify(body), Date.now());
    return { status: 200, id: Number(info.lastInsertRowid) };
  }

  // Everything this person is part of; `since` returns only newer messages.
  function list(me, since) {
    const convos = db.prepare('SELECT * FROM convos WHERE a = ? OR b = ?').all(me, me);
    const out = { convos: [], messages: [], last: Number(since) || 0 };
    const pairs = [];
    for (const c of convos) {
      const other = c.a.toLowerCase() === me.toLowerCase() ? c.b : c.a;
      if (c.state === 'declined' && c.requester.toLowerCase() !== me.toLowerCase()) continue; // a decline is only shown to who declined
      out.convos.push({ with: other, state: c.state === 'declined' ? 'pending' : c.state, requester: c.requester, since: c.created_at });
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
    for (const c of cs) { db.prepare('DELETE FROM messages WHERE pair = ?').run(c.pair); db.prepare('DELETE FROM convos WHERE pair = ?').run(c.pair); }
  }
  return { request, respond, send, list, purgeUser, cleanMessage };
}

module.exports = { createMessages, cleanMessage, pairKey };
