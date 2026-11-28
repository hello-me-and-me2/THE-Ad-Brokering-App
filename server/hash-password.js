'use strict';
// Prints an ADMIN_PASSWORD_HASH for your environment:  node server/hash-password.js
const readline = require('readline');
const { hashPassword, passwordProblem } = require('./security');
const { loadConfig } = require('./config');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
// Note: typed characters are visible. Run it in a private terminal and clear your scrollback.
rl.question('Choose an admin password (12+ characters recommended): ', async (pw) => {
  rl.close();
  const problem = passwordProblem(pw);
  if (problem || pw.length < 12) {
    console.error('That password is too weak (' + (problem || 'under 12 characters') + ').');
    process.exit(1);
  }
  const cfg = loadConfig({ nodeEnv: 'development' });
  console.log('\nADMIN_PASSWORD_HASH=' + (await hashPassword(pw, cfg.scrypt)));
});
