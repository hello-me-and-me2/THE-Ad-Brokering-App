# Security

## Run it

```
cp .env.example .env           # fill it in; never commit it
node server/hash-password.js   # makes ADMIN_PASSWORD_HASH
npm start                      # Node 22.13+, no dependencies
npm test                       # security test suite
```

In production the server **refuses to start** unless `PUBLIC_BASE_URL` is https, an admin password hash and a real mail provider are set.

## The 20 attacks from the checklist

| # | Attack | What this repo does | Still on you |
|---|---|---|---|
| 1 | Framework version header | No framework; `X-Powered-By` is never sent | — |
| 2 | Exposed `.git` | Static allowlist: no dotfiles, only root pages + `assets/`; tested | Deploy only what's needed; never point a web server at the repo root |
| 3 | Open storage bucket | No bucket; data is in server-side SQLite | If you add S3/Supabase storage later, keep it private |
| 4 | Price from the browser | Plan/price owned by the server; browser writes ignored | Do real billing via Stripe webhooks, never client calls |
| 5 | Credential stuffing | scrypt, per-IP + per-account throttling, generic errors | Add Cloudflare/WAF bot protection; consider 2FA |
| 6 | Open database | Local file, mode 0600, no network port, gitignored | Keep `DATA_DIR` outside the web root; back it up |
| 7 | Polyfill.io-style CDN scripts | No third-party scripts; CSP `script-src 'self'` + nonce | Don't add `<script src="https://…">` without SRI |
| 8 | SMS/email pumping | (Signing is off in the live site; if re-enabled) codes: 3/hour, 10-minute expiry, 5 tries, only to the account email | Cap spend at your email/SMS provider |
| 9 | Prompt injection | No LLM features | If you add one, treat model input/output as untrusted |
| 10 | Weak JWT secret | No JWTs: random 256-bit opaque session ids, stored hashed | — |
| 11 | Race conditions | Unique DB constraints + `BEGIN IMMEDIATE`; parallel-signup test | Several servers → use Postgres, not a SQLite file |
| 12 | Account pre-hijacking | Unverified email claims never block the real owner; reset signs out all devices | — |
| 13 | Subdomain takeover | — | Delete dangling DNS records; audit CNAMEs |
| 14 | SSRF | Server never fetches a user-supplied URL | Keep it that way |
| 15 | Path traversal | Decoded path checked against allowlist and root; encoded, `..`, backslash, NUL tested | — |
| 16 | Reset-link poisoning | Links built from `PUBLIC_BASE_URL`; wrong Host header gets 421 | Set `PUBLIC_BASE_URL` correctly |
| 17 | Source maps | `.map` never served, gitignored | Don't enable maps in a build step |
| 18 | Clickjacking | `frame-ancestors 'none'` + `X-Frame-Options: DENY` | — |
| 19 | Open redirect | Server redirects only to fixed paths | — |
| 20 | User enumeration | Identical login/forgot responses and timing; generic signup email conflict | — |

Also: CSRF (same-origin check + custom header + per-session token), HttpOnly/SameSite/`__Host-` cookies, strict CSP, HSTS, no CORS, body size limits, per-user quotas, server-side authorisation of every read and write, audit log.

## You must do these (can't be done from code)

1. **Rotate the old admin password everywhere.** It was hard-coded in `admin-signin.html`, so it is in git history and in earlier published preview versions. Treat it as public, and change it anywhere else you reused it.
2. **HTTPS** in front of the app (Caddy/nginx/Cloudflare); then set `PUBLIC_BASE_URL=https://…` and `TRUST_PROXY=1`. Make sure the proxy overwrites `X-Forwarded-For`.
3. **Email**: create a Resend (or similar) account, set `MAIL_API_KEY`, and publish **SPF, DKIM, DMARC** for your domain.
4. **Secrets**: use your host's secret store; never commit `.env`.
5. **Hosting**: non-root user, firewall all but 80/443, patch OS and Node, restrict `DATA_DIR`, schedule encrypted off-site backups.
6. **DNS hygiene**: remove records pointing at services you no longer use.
7. **Purge git history** of the old password if the repo is public or shared (`git filter-repo`), and unpublish old preview versions.
8. **Edge protection**: Cloudflare (or similar) for DDoS and bot rules; the in-process rate limiter is per server.
9. **Dependencies**: none today. If you add some, pin versions, run `npm audit`, enable Dependabot.
10. **GitHub**: secret scanning + push protection, branch protection, 2FA on every account.
11. **Before real money**: Stripe Checkout + webhooks. Not built here.

## Messaging

Real one-to-one messaging runs through the server (`server/messages.js`). A conversation starts as a request the other person must accept; declines are silent, blocked/suspended/unknown users all get the same "unavailable" answer, and requests (20/hour) and messages (60/minute) are rate limited. Messages are validated and length-capped, rendered as text only (never HTML), visible only to the two people in them (admins can't read them), and deleted with the account. A contract can only be linked by its owner, and the other person gets a read-only copy. Messages are not end-to-end encrypted.

## Chat signals, trust numbers and the help assistant

"Seen" marks and "is typing…" only flow when **both** people have them switched on (Settings → Chat privacy); typing is never stored and a read mark can only move forward, up to messages that really exist. Public trust numbers (member since, deals agreed, typical reply speed) are computed from real activity and need at least 3 replies before any reply speed is shown. The help assistant is a fixed library of answers with no AI and no access to accounts or messages; questions it can't answer are recorded (first 120 characters, no name) in the audit log as `help-miss` so the help centre can be improved.

## Accounts, teams, channels, public pages and push

- **Devices.** Sessions record browser type only (no IP). A random per-browser id (HttpOnly cookie) triggers a "new sign-in" email for browsers we haven't seen. Owners can sign out any or all other devices.
- **Teams (business accounts).** Up to 5 teammates, each with their own email and password, acting as the account. They can't change email/password, delete the account, manage the team, see the device list or export data. Their messages carry a server-set "sent by" label that can't be forged, and removal signs them out at once.
- **Channel proofs.** Creators submit a link to YouTube, TikTok, Instagram, X, Twitch or LinkedIn and get a code to place in their bio; an admin confirms by looking. The server never fetches those links. Confirmed proofs are server-written and can't be set from the browser.
- **Public profiles.** Opt-in, server-rendered, escaped, no scripts, no email, same "not found" for private and missing. `robots.txt`, `sitemap.xml` and `/.well-known/security.txt` are served.
- **Push.** Web Push with VAPID, encrypted per RFC 8291 (checked against the RFC's own test vector). The server only contacts known push services, never an address a user supplies, and alerts never contain message text.
- **Terms versions.** Everyone must accept the current `TERMS_VERSION` after it changes.

## Network, legal pages and data handling

Connections ("The Network") need both people to agree through the server, and each person's list is written only by the server. The Terms and Privacy Policy describe the real system; the operator name, contact email, postal address and governing law shown in them (and used for support/report alert emails) come from `OPERATOR_NAME`, `CONTACT_EMAIL`, `OPERATOR_ADDRESS` and `GOVERNING_LAW`. Production refuses to start without the first two. Security records are deleted after 12 months, expired sessions and links are cleaned up every 6 hours, and Settings → Download my data exports everything the server holds about the person. Have a lawyer review the Terms and Privacy Policy before launch.

## Admin → System

Admin-only (separate login, CSRF-protected, rate-limited). Health numbers, one-click and scheduled database snapshots (kept at mode 0600, pruned to `BACKUP_KEEP`), restore one person from a snapshot, user lookup with sign-out-everywhere / mark email confirmed / send reset email / download their data / delete (typed confirmation), and an audit log of logins, resets and every admin action. Private message contents are never shown or exported. Snapshots stay on the server's disk: copy them off-server (step 5 above).

## Known limits (honest)

- In server mode the built-in demo people, posts and history are switched off entirely; they only appear in the static preview.
- Contract counterpart signing, reviews and the "champion" flag are partly client-asserted. The server stops you altering other people's items but can't prove a counterpart clicked "sign". Real two-party signing needs a server-side contract workflow.
- The boot payload sends all public profile data to each signed-in user: fine for hundreds of users, not millions.
- SQLite and in-memory rate limits assume one server process.
- The static preview Artifact has no server: it runs in the old demo mode and has no admin sign-in.
