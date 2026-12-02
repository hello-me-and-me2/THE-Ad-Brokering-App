'use strict';
// Which data each person may read and write. The browser can ask for anything;
// this file decides. Everything here is deny-by-default.

// Per-account keys are stored as "<base>_<username>".
// Readable by every signed-in user (shown on public profiles / directory).
const PUBLIC_BASES = new Set(['bio', 'links', 'profile_pic', 'niche', 'followers', 'mediakit', 'brand', 'videos', 'open_to_work', 'champion', 'verification_status', 'verification_reason', 'plan', 'egg_keeper_best', 'network', 'portfolio', 'availability', 'public_profile'].map((b) => 'tba_' + b));
// Server-owned: the owner can read them, but never write them directly.
const SERVER_OWNED_BASES = new Set(['tba_network', 'tba_email', 'tba_password_hash', 'tba_plan', 'tba_verification_status', 'tba_verification_reason', 'tba_verification_submitted_at', 'tba_champion'].map((b) => b));
// Never sent to the browser at all.
const HIDDEN_BASES = new Set(['tba_password_hash', 'tba_social']); // never stored by the browser: the server builds tba_social_* from its own table
const PRIVATE_BASE_RE = /^tba_[a-z0-9_]{1,60}$/;

const MAX_VALUE_BYTES = 3 * 1024 * 1024;   // one value (e.g. a profile picture)
const MAX_USER_BYTES = 12 * 1024 * 1024;   // everything one account stores
const MAX_GLOBAL_BYTES = 6 * 1024 * 1024;  // one shared collection

// Shared collections. kind: 'list' items are merged by id and need an "involved" field;
// 'admin' only the admin may write; 'open' any signed-in user may write (low-risk counters);
// 'readonly' nobody writes through the sync API (the server owns it).
const GLOBALS = {
  tba_outreach: { kind: 'list', read: 'all' },
  tba_outreach_interest: { kind: 'open', read: 'all' },
  tba_outreach_interest_log: { kind: 'open', read: 'all' },
  tba_outreach_removed: { kind: 'open', read: 'all' },
  tba_briefs: { kind: 'list', read: 'all' },
  tba_briefs_removed: { kind: 'open', read: 'all' },
  tba_brief_applications: { kind: 'list', read: 'involved' },
  tba_reviews: { kind: 'list', read: 'all' },
  tba_reports: { kind: 'list', read: 'involved' },
  tba_support_requests: { kind: 'list', read: 'involved' },
  tba_contracts: { kind: 'list', read: 'involved' },
  tba_deliverables: { kind: 'list', read: 'involved' },
  tba_announcements: { kind: 'admin', read: 'all' },
  tba_suspended: { kind: 'admin', read: 'all' },
  tba_verification_overrides: { kind: 'admin', read: 'all' },
  tba_verification_log: { kind: 'admin', read: 'admin' },
  tba_referrals: { kind: 'open', read: 'all' },
  tba_video_views: { kind: 'open', read: 'all' },
  tba_local_accounts: { kind: 'readonly', read: 'all' },
  tba_reset_tokens: { kind: 'readonly', read: 'none' }
};
const INVOLVED_FIELDS = ['author', 'from', 'to', 'owner', 'user', 'username', 'reporter', 'reported', 'target', 'sender', 'recipient', 'applicant', 'brand', 'business', 'influencer', 'creator', 'by', 'createdBy', 'authorUsername', 'partyA', 'partyB', 'parties', 'participants', 'fromUsername', 'toUsername'];
// Profile view counters are per-profile open keys.
const OPEN_PREFIXES = ['tba_profile_views_'];
const LOCAL_ONLY = new Set(['tba_authed', 'tba_username', 'tba_role', 'tba_admin_authed', 'tba_terms_accepted', 'tba_terms_accepted_at']);

function splitPrivateKey(key) {
  // "tba_bio_alice" -> { base: 'tba_bio', user: 'alice' } — longest known base first isn't needed:
  // the username is the final segment (usernames contain no spaces; may contain underscores, so we
  // match against the caller's own username instead).
  return key;
}

function privateKeyFor(key, me) {
  const suffix = '_' + String(me).toLowerCase();
  if (!key.toLowerCase().endsWith(suffix)) return null;
  const base = key.slice(0, key.length - suffix.length);
  return PRIVATE_BASE_RE.test(base) ? base : null;
}

function mentions(item, me) {
  const lower = String(me).toLowerCase();
  const hit = (v) => (typeof v === 'string' && v.toLowerCase() === lower) || (Array.isArray(v) && v.some(hit));
  if (!item || typeof item !== 'object') return false;
  return INVOLVED_FIELDS.some((f) => hit(item[f]));
}

const SECRET_FIELDS = ['email', 'password', 'passwordHash', 'password_hash', 'token'];
function scrub(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
  const c = {};
  for (const k of Object.keys(item)) if (!SECRET_FIELDS.includes(k)) c[k] = item[k];
  return c;
}

const idOf = (item, i) => (item && typeof item === 'object' && item.id !== undefined ? 'id:' + item.id : 'json:' + JSON.stringify(item));

// Validates a proposed new list against the stored one for a normal user, and
// returns the merged result: they can only add/change/remove items they are
// involved in; everyone else's items are kept exactly as stored.
function mergeList(oldList, newList, me, opts) {
  const ownerOnly = !!(opts && opts.ownerOnly);
  const mine = (it) => (ownerOnly ? !!it && typeof it.owner === 'string' && it.owner.toLowerCase() === String(me).toLowerCase() : mentions(it, me));
  if (!Array.isArray(newList)) throw new Error('bad-shape');
  const oldMap = new Map();
  oldList.forEach((it, i) => oldMap.set(idOf(it, i), it));
  const newMap = new Map();
  newList.forEach((it, i) => {
    if (!it || typeof it !== 'object' || Array.isArray(it)) throw new Error('bad-item');
    newMap.set(idOf(it, i), it);
  });
  const out = [];
  const seen = new Set();
  for (const [k, it] of oldMap) {
    seen.add(k);
    if (!newMap.has(k)) { // removal
      out.push(mine(it) ? null : it);
    } else if (JSON.stringify(newMap.get(k)) === JSON.stringify(it)) {
      out.push(it);
    } else { // change
      out.push(mine(it) && mine(newMap.get(k)) ? newMap.get(k) : it);
    }
  }
  const result = out.filter((x) => x !== null);
  for (const [k, it] of newMap) {
    if (seen.has(k)) continue;
    if (mine(it)) result.push(it); // additions must involve the author
  }
  return result;
}

module.exports = { PUBLIC_BASES, SERVER_OWNED_BASES, HIDDEN_BASES, GLOBALS, OPEN_PREFIXES, LOCAL_ONLY, MAX_VALUE_BYTES, MAX_USER_BYTES, MAX_GLOBAL_BYTES, privateKeyFor, mentions, scrub, mergeList, splitPrivateKey };
