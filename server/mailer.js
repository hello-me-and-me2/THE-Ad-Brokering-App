'use strict';
// Outgoing email. Every message is also kept in memory (capped) so tests
// can read it; production must use a real provider — the in-memory and
// file transports are refused by config.js when NODE_ENV=production.
const fs = require('fs');
const path = require('path');

function createMailer(config) {
  const outbox = [];
  const provider = config.mail.provider;

  async function send({ to, subject, text }) {
    outbox.push({ to, subject, text, at: Date.now() });
    if (outbox.length > 200) outbox.shift();

    if (provider === 'resend') {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + config.mail.apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: config.mail.from, to: [to], subject, text })
      });
      if (!res.ok) throw new Error('Mail provider rejected the message (' + res.status + ')');
    } else if (provider === 'file') {
      fs.appendFileSync(path.join(config.dataDir, 'outbox.jsonl'), JSON.stringify({ to, subject, text, at: new Date().toISOString() }) + '\n', { mode: 0o600 });
    }
    // 'memory' keeps it in the outbox only.
  }
  return { send, outbox };
}

module.exports = { createMailer };
