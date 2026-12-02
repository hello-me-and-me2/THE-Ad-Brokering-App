'use strict';
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

function openDb(config) {
  fs.mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  const file = config.dataDir === ':memory:' ? ':memory:' : path.join(config.dataDir, 'app.sqlite');
  const db = new DatabaseSync(file);
  try { fs.chmodSync(file, 0o600); } catch (e) { /* best effort */ }
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS accounts (
      username TEXT PRIMARY KEY COLLATE NOCASE,
      display TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      pw_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('influencer','business')),
      created_at TEXT NOT NULL,
      email_verified INTEGER NOT NULL DEFAULT 0,
      failed_logins INTEGER NOT NULL DEFAULT 0,
      locked_until INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id_hash TEXT PRIMARY KEY,
      username TEXT,
      is_admin INTEGER NOT NULL DEFAULT 0,
      csrf TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      last_seen INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_user ON sessions(username);
    CREATE TABLE IF NOT EXISTS tokens (
      hash TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      username TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      used INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS kv_private (
      username TEXT NOT NULL COLLATE NOCASE,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      PRIMARY KEY (username, key)
    );
    CREATE TABLE IF NOT EXISTS kv_global (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS esign_codes (
      username TEXT PRIMARY KEY COLLATE NOCASE,
      code_hash TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      verified_until INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS convos (
      pair TEXT PRIMARY KEY,
      a TEXT NOT NULL COLLATE NOCASE,
      b TEXT NOT NULL COLLATE NOCASE,
      state TEXT NOT NULL CHECK (state IN ('pending','active','declined')),
      requester TEXT NOT NULL COLLATE NOCASE,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS convos_a ON convos(a);
    CREATE INDEX IF NOT EXISTS convos_b ON convos(b);
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pair TEXT NOT NULL,
      sender TEXT NOT NULL COLLATE NOCASE,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS messages_pair ON messages(pair, id);
    CREATE TABLE IF NOT EXISTS devices (
      username TEXT NOT NULL COLLATE NOCASE,
      hash TEXT NOT NULL,
      first_seen INTEGER NOT NULL,
      last_seen INTEGER NOT NULL,
      PRIMARY KEY (username, hash)
    );
    CREATE TABLE IF NOT EXISTS team_members (
      id TEXT PRIMARY KEY,
      account TEXT NOT NULL COLLATE NOCASE,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name TEXT NOT NULL,
      pw_hash TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL CHECK (state IN ('invited','active')),
      created_at TEXT NOT NULL,
      last_login INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS team_account ON team_members(account);
    CREATE TABLE IF NOT EXISTS social_proofs (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL COLLATE NOCASE,
      platform TEXT NOT NULL,
      url TEXT NOT NULL,
      code TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending','confirmed','rejected')),
      created_at INTEGER NOT NULL,
      decided_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS social_user ON social_proofs(username);
    CREATE TABLE IF NOT EXISTS push_subs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL COLLATE NOCASE,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS push_user ON push_subs(username);
    CREATE TABLE IF NOT EXISTS reads (
      pair TEXT NOT NULL,
      username TEXT NOT NULL COLLATE NOCASE,
      last_id INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (pair, username)
    );
    CREATE TABLE IF NOT EXISTS net (
      pair TEXT PRIMARY KEY,
      a TEXT NOT NULL COLLATE NOCASE,
      b TEXT NOT NULL COLLATE NOCASE,
      state TEXT NOT NULL CHECK (state IN ('pending','connected','declined')),
      requester TEXT NOT NULL COLLATE NOCASE,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS net_a ON net(a);
    CREATE INDEX IF NOT EXISTS net_b ON net(b);
    CREATE TABLE IF NOT EXISTS audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at TEXT NOT NULL,
      actor TEXT,
      action TEXT NOT NULL,
      detail TEXT
    );
  `);
  // Columns added after first release: add them to existing databases too.
  for (const sql of [
    'ALTER TABLE sessions ADD COLUMN ua TEXT',
    'ALTER TABLE sessions ADD COLUMN actor TEXT',
    'ALTER TABLE accounts ADD COLUMN terms_version TEXT',
    'ALTER TABLE accounts ADD COLUMN terms_at TEXT'
  ]) { try { db.exec(sql); } catch (e) { /* already there */ } }
  return db;
}

// Run fn inside a write transaction (BEGIN IMMEDIATE serialises writers, so
// two requests can't both pass a check and then both write — no races).
function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch (_) { /* ignore */ } throw e; }
}

module.exports = { openDb, tx };
