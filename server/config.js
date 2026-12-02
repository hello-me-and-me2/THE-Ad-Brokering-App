'use strict';
const path = require('path');

// Everything configurable lives here, read from the environment. Overrides
// exist so tests can build an isolated server without touching process.env.
function loadConfig(overrides = {}) {
  const env = process.env;
  const pick = (key, envKey, fallback) => (overrides[key] !== undefined ? overrides[key] : env[envKey] !== undefined ? env[envKey] : fallback);

  const nodeEnv = pick('nodeEnv', 'NODE_ENV', 'development');
  const prod = nodeEnv === 'production';
  const port = Number(pick('port', 'PORT', 3000));
  const publicBaseUrl = String(pick('publicBaseUrl', 'PUBLIC_BASE_URL', 'http://localhost:' + port)).replace(/\/+$/, '');
  const secure = publicBaseUrl.startsWith('https://');

  const cfg = {
    nodeEnv,
    prod,
    port,
    host: pick('host', 'HOST', '127.0.0.1'),
    publicBaseUrl,
    publicHost: new URL(publicBaseUrl).host.toLowerCase(),
    secureCookies: secure,
    trustProxy: Number(pick('trustProxy', 'TRUST_PROXY', 0)),
    dataDir: path.resolve(pick('dataDir', 'DATA_DIR', path.join(__dirname, '..', 'data'))),
    staticRoot: path.resolve(pick('staticRoot', 'STATIC_ROOT', path.join(__dirname, '..'))),
    sessionTtlMs: Number(pick('sessionTtlDays', 'SESSION_TTL_DAYS', 30)) * 86400000,
    sessionIdleMs: 7 * 86400000,
    adminSessionTtlMs: 8 * 3600000,
    adminEmail: String(pick('adminEmail', 'ADMIN_EMAIL', '')).trim().toLowerCase(),
    adminPasswordHash: pick('adminPasswordHash', 'ADMIN_PASSWORD_HASH', ''),
    adminPassword: pick('adminPassword', 'ADMIN_PASSWORD', ''),
    mail: {
      provider: pick('mailProvider', 'MAIL_PROVIDER', prod ? '' : 'memory'),
      apiKey: pick('mailApiKey', 'MAIL_API_KEY', ''),
      from: pick('mailFrom', 'MAIL_FROM', 'THE INTROductory <no-reply@localhost>')
    },
    backupKeep: Number(pick('backupKeep', 'BACKUP_KEEP', 14)),
    backupIntervalHours: Number(pick('backupIntervalHours', 'BACKUP_INTERVAL_HOURS', 6)),
    scrypt: { N: Number(pick('scryptN', 'SCRYPT_N', 65536)), r: 8, p: 1 },
    // Shown on the Terms, Privacy Policy and footer; support and report alerts go to contactEmail.
    operator: { name: String(pick('operatorName', 'OPERATOR_NAME', '')), contactEmail: String(pick('contactEmail', 'CONTACT_EMAIL', '')), address: String(pick('operatorAddress', 'OPERATOR_ADDRESS', '')), law: String(pick('governingLaw', 'GOVERNING_LAW', '')) },
    termsVersion: String(pick('termsVersion', 'TERMS_VERSION', '2026-11-29')),
    vapid: { publicKey: String(pick('vapidPublicKey', 'VAPID_PUBLIC_KEY', '')), privateKey: String(pick('vapidPrivateKey', 'VAPID_PRIVATE_KEY', '')), allowAnyHost: !!overrides.pushAllowAnyHost },
    teamMax: 5,
    plan: { name: 'Standard', monthlyPrice: 0 },
    // Contract signing is OFF in the live site. The earlier version that had it is kept in git (tag archive/with-signing).
    features: { signing: String(pick('featureSigning', 'FEATURE_SIGNING', 'false')) === 'true' },
    // Tests lower these; production keeps the defaults.
    limits: Object.assign({
      loginPerIpPer10Min: 20,
      loginFailsBeforeLock: 5,
      lockMs: 15 * 60000,
      signupPerIpPerHour: 10,
      forgotPerIpPerHour: 8,
      forgotPerIdPerHour: 3,
      apiPerIpPerMin: 900,
      kvOpsPerSessionPerMin: 600,
      esignCodesPerHour: 3
    }, overrides.limits || {})
  };

  if (prod) {
    const problems = [];
    if (!secure) problems.push('PUBLIC_BASE_URL must be an https:// address in production');
    if (!cfg.adminEmail) problems.push('ADMIN_EMAIL is required');
    if (!cfg.adminPasswordHash) problems.push('ADMIN_PASSWORD_HASH is required (generate one with: node server/hash-password.js)');
    if (!cfg.operator.name) problems.push('OPERATOR_NAME is required (your legal or business name, shown in the Terms and Privacy Policy)');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cfg.operator.contactEmail)) problems.push('CONTACT_EMAIL is required (shown in the Terms and Privacy Policy; support alerts go here)');
    if (cfg.adminPassword) problems.push('ADMIN_PASSWORD (plain text) must not be used in production — use ADMIN_PASSWORD_HASH');
    if (!cfg.mail.provider || cfg.mail.provider === 'memory' || cfg.mail.provider === 'file') problems.push('MAIL_PROVIDER must be a real provider (e.g. resend) in production');
    if (cfg.mail.provider === 'resend' && !cfg.mail.apiKey) problems.push('MAIL_API_KEY is required for the resend provider');
    if (problems.length) {
      throw new Error('Refusing to start in production:\n - ' + problems.join('\n - '));
    }
  }
  return cfg;
}

module.exports = { loadConfig };
