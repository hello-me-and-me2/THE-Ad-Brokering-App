'use strict';
try { require('fs').readFileSync(require('path').join(__dirname, '..', '.env'), 'utf8').split('\n').forEach((l) => { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^"(.*)"$/, '$1'); }); } catch (e) { /* no .env file */ }
const { createApp } = require('./app');
const app = createApp();
app.server.listen(app.config.port, app.config.host, () => console.log('THE INTROductory listening on ' + app.config.host + ':' + app.config.port + ' (' + app.config.publicBaseUrl + ')'));
process.on('SIGTERM', () => app.close().then(() => process.exit(0)));
