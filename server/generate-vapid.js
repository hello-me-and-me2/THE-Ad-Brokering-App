'use strict';
// Makes the key pair that lets your server send push notifications.  node server/generate-vapid.js
const crypto = require('crypto');
const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
console.log('VAPID_PUBLIC_KEY=' + ecdh.getPublicKey().toString('base64url'));
console.log('VAPID_PRIVATE_KEY=' + ecdh.getPrivateKey().toString('base64url'));
console.log('\nAdd both to your environment settings. Keep the private key secret and never change it once people have subscribed.');
