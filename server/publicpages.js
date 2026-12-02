'use strict';
// Pages anyone can open without signing in: robots.txt, sitemap.xml, security.txt, and the
// public profile pages people can choose to turn on. Everything is built on the server,
// escaped, and carries no scripts.
const { deviceLabel } = require('./extras'); void deviceLabel;

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const IMG_RE = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/;
const PUBLIC_PAGES = ['index.html', 'influencers.html', 'businesses.html', 'terms.html', 'privacy.html', 'abuse.html', 'whatsnew.html', 'login.html'];
const PLATFORM_NAMES = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', x: 'X', twitch: 'Twitch', linkedin: 'LinkedIn' };

function createPublic({ db, config, trustFor, socialFor }) {
  const kv = (user, base) => { const r = db.prepare('SELECT value FROM kv_private WHERE username = ? AND key = ?').get(user, base + '_' + String(user).toLowerCase()); return r ? r.value : null; };
  const json = (user, base, fallback) => { const v = kv(user, base); if (v == null) return fallback; try { return JSON.parse(v); } catch (e) { return fallback; } };
  const isPublic = (user) => { const f = json(user, 'tba_public_profile', null); return !!(f && f.on === true); };
  const safeUrl = (u) => { try { const x = new URL(String(u)); return (x.protocol === 'https:' || x.protocol === 'http:') && !x.username && !x.password ? x.toString() : null; } catch (e) { return null; } };

  function account(name) {
    if (!/^[A-Za-z0-9_]{3,20}$/.test(name)) return null;
    const a = db.prepare('SELECT username, role, created_at FROM accounts WHERE username = ?').get(name);
    return a && isPublic(a.username) ? a : null;
  }

  function profileHtml(a) {
    const base = config.publicBaseUrl, u = a.username;
    const bio = String(kv(u, 'tba_bio') || '').slice(0, 1500), niche = String(kv(u, 'tba_niche') || '').slice(0, 60);
    const followers = parseInt(kv(u, 'tba_followers'), 10) || 0;
    const links = (json(u, 'tba_links', []) || []).slice(0, 6).map((l) => (typeof l === 'string' ? { url: l } : l)).map((l) => ({ url: safeUrl(l && l.url), label: String((l && (l.label || l.title)) || '').slice(0, 60) })).filter((l) => l.url);
    const portfolio = (json(u, 'tba_portfolio', []) || []).slice(0, 12).filter((x) => x && typeof x === 'object');
    const avail = json(u, 'tba_availability', { busy: [] }) || { busy: [] };
    const social = socialFor(u, false);
    const trust = trustFor(u);
    const hasPhoto = IMG_RE.test(kv(u, 'tba_profile_pic') || '');
    const roleWord = a.role === 'business' ? 'Business' : 'Creator';
    const title = u + ' (' + roleWord + ') — THE INTROductory';
    const desc = (bio || (roleWord + ' on THE INTROductory, where brands and creators meet and work out deals.')).replace(/\s+/g, ' ').slice(0, 160);
    const photoUrl = hasPhoto ? base + '/u/' + encodeURIComponent(u) + '/photo' : base + '/assets/og-image.png';
    const nextBusy = (avail.busy || []).filter((b) => b && /^\d{4}-\d{2}-\d{2}$/.test(b.to || '') && b.to >= new Date().toISOString().slice(0, 10)).sort((x, y) => (x.from < y.from ? -1 : 1))[0];
    const chips = [];
    if (trust.deals > 0) chips.push('🤝 ' + trust.deals + ' deal' + (trust.deals === 1 ? '' : 's') + ' agreed');
    if (trust.replyHours != null) chips.push('⚡ Replies in about ' + (trust.replyHours <= 1 ? 'an hour' : trust.replyHours <= 24 ? Math.round(trust.replyHours) + ' hours' : Math.round(trust.replyHours / 24) + ' days'));
    chips.push('Member since ' + new Date(a.created_at).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }));
    social.forEach((s) => chips.push('✓ ' + esc(PLATFORM_NAMES[s.platform] || s.platform) + ' channel verified'));
    return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
      '<title>' + esc(title) + '</title><meta name="description" content="' + esc(desc) + '"><link rel="canonical" href="' + esc(base + '/u/' + u) + '">' +
      '<meta property="og:type" content="profile"><meta property="og:title" content="' + esc(title) + '"><meta property="og:description" content="' + esc(desc) + '"><meta property="og:url" content="' + esc(base + '/u/' + u) + '"><meta property="og:image" content="' + esc(photoUrl) + '"><meta name="twitter:card" content="summary"><meta name="theme-color" content="#c1652c"><link rel="icon" href="/favicon.ico">' +
      '<style>:root{color-scheme:light dark;--bg:#fbf6ee;--ink:#2e2417;--soft:#7a6d5a;--card:#fff;--line:#e6dccb;--acc:#c1652c}@media(prefers-color-scheme:dark){:root{--bg:#14110d;--ink:#f3ebdd;--soft:#b3a58f;--card:#1d1812;--line:#33291d}}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,-apple-system,Segoe UI,sans-serif}main{max-width:680px;margin:0 auto;padding:28px 18px 60px}.card{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:24px;margin-bottom:16px}.top{display:flex;gap:18px;align-items:center;flex-wrap:wrap}.avatar{width:92px;height:92px;border-radius:50%;object-fit:cover;background:var(--line);display:flex;align-items:center;justify-content:center;font-size:36px;font-weight:700;color:var(--soft)}h1{margin:0;font-size:26px}h2{font-size:15px;text-transform:uppercase;letter-spacing:.06em;color:var(--soft);margin:0 0 10px}.tag{display:inline-block;margin-top:4px;padding:2px 12px;border-radius:999px;background:var(--acc);color:#fff;font-size:12.5px;font-weight:700}.chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}.chip{padding:4px 12px;border-radius:999px;border:1px solid var(--line);font-size:13px}a{color:var(--acc)}.cta{display:inline-block;margin-top:6px;padding:12px 24px;border-radius:999px;background:var(--acc);color:#fff;font-weight:700;text-decoration:none}li{margin:6px 0}.fine{font-size:12.5px;color:var(--soft);text-align:center}</style></head><body><main>' +
      '<div class="card"><div class="top">' + (hasPhoto ? '<img class="avatar" src="/u/' + esc(encodeURIComponent(u)) + '/photo" alt="' + esc(u) + '">' : '<div class="avatar" aria-hidden="true">' + esc(u[0].toUpperCase()) + '</div>') +
      '<div><h1>@' + esc(u) + '</h1><span class="tag">' + roleWord + '</span>' + (niche ? ' <span class="chip">' + esc(niche) + '</span>' : '') + (a.role === 'influencer' && followers ? ' <span class="chip">' + followers.toLocaleString('en-US') + ' followers</span>' : '') + '</div></div>' +
      '<div class="chips">' + chips.map((c) => '<span class="chip">' + esc(c) + '</span>').join('') + '</div></div>' +
      (bio ? '<div class="card"><h2>About</h2><p style="white-space:pre-wrap;margin:0">' + esc(bio) + '</p></div>' : '') +
      (nextBusy ? '<div class="card"><h2>Availability</h2><p style="margin:0">Booked ' + esc(nextBusy.from) + ' to ' + esc(nextBusy.to) + (nextBusy.note ? ' (' + esc(String(nextBusy.note).slice(0, 80)) + ')' : '') + '. Free outside those dates.</p></div>' : '') +
      (portfolio.length ? '<div class="card"><h2>Past work</h2><ul style="padding-left:18px;margin:0">' + portfolio.map((p) => { const lk = safeUrl(p.link); return '<li><strong>' + esc(String(p.title || '').slice(0, 90)) + '</strong>' + (p.brand ? ' for ' + esc(String(p.brand).slice(0, 60)) : '') + (p.year ? ' (' + esc(String(p.year).slice(0, 4)) + ')' : '') + (p.result ? '<br><span style="color:var(--soft)">' + esc(String(p.result).slice(0, 200)) + '</span>' : '') + (lk ? ' <a href="' + esc(lk) + '" rel="nofollow noopener noreferrer ugc" target="_blank">View</a>' : '') + '</li>'; }).join('') + '</ul></div>' : '') +
      (links.length ? '<div class="card"><h2>Links</h2><ul style="padding-left:18px;margin:0">' + links.map((l) => '<li><a href="' + esc(l.url) + '" rel="nofollow noopener noreferrer ugc" target="_blank">' + esc(l.label || new URL(l.url).hostname) + '</a></li>').join('') + '</ul></div>' : '') +
      '<div class="card" style="text-align:center"><p style="margin:0 0 8px">Want to work with @' + esc(u) + '?</p><a class="cta" href="/' + (a.role === 'business' ? 'influencers' : 'businesses') + '.html?invite=' + esc(encodeURIComponent(u)) + '">Join THE INTROductory to connect</a></div>' +
      '<p class="fine">This profile is shown because @' + esc(u) + ' chose to make it public. <a href="/abuse.html">Report a problem</a> · <a href="/terms.html">Terms</a> · <a href="/privacy.html">Privacy</a></p></main></body></html>';
  }

  // Returns true if it handled the request.
  function handle(req, res, url, send, headers) {
    const p = url.pathname, base = config.publicBaseUrl;
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    if (p === '/robots.txt') {
      send(res, 200, 'User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /admin\nDisallow: /home.html\nDisallow: /messaging.html\nDisallow: /network.html\nDisallow: /profile.html\nDisallow: /search.html\nDisallow: /settings.html\nDisallow: /videos.html\nDisallow: /calendar.html\nDisallow: /announcements.html\nDisallow: /help.html\nDisallow: /about.html\n\nSitemap: ' + base + '/sitemap.xml\n', { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
      return true;
    }
    if (p === '/sitemap.xml') {
      const urls = PUBLIC_PAGES.map((x) => base + '/' + (x === 'index.html' ? '' : x));
      for (const r of db.prepare("SELECT username FROM kv_private WHERE key LIKE 'tba_public_profile_%' LIMIT 2000").all()) if (isPublic(r.username)) urls.push(base + '/u/' + r.username);
      send(res, 200, '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls.map((x) => '  <url><loc>' + esc(x) + '</loc></url>').join('\n') + '\n</urlset>\n', { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
      return true;
    }
    if (p === '/.well-known/security.txt') {
      const exp = new Date(Date.now() + 330 * 86400000).toISOString();
      const contact = config.operator.contactEmail || config.adminEmail;
      send(res, 200, (contact ? 'Contact: mailto:' + contact + '\n' : '') + 'Expires: ' + exp + '\nPreferred-Languages: en\nCanonical: ' + base + '/.well-known/security.txt\nPolicy: ' + base + '/abuse.html#security\n', { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=86400' });
      return true;
    }
    let m = /^\/u\/([A-Za-z0-9_]{3,20})\/photo$/.exec(p);
    if (m) {
      const a = account(m[1]); const mm = a && IMG_RE.exec(kv(a.username, 'tba_profile_pic') || '');
      if (!mm) { send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' }); return true; }
      const buf = Buffer.from(mm[2], 'base64');
      res.writeHead(200, Object.assign({ 'Content-Type': 'image/' + mm[1], 'Content-Length': buf.length, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" }, {}));
      res.end(req.method === 'HEAD' ? undefined : buf);
      return true;
    }
    m = /^\/u\/([A-Za-z0-9_]{3,20})\/?$/.exec(p);
    if (m) {
      const a = account(m[1]);
      // Private, switched-off and non-existent profiles all look identical.
      if (!a) { send(res, 404, '<!doctype html><meta charset="utf-8"><title>Not found</title><p>There is no public profile here.</p><p><a href="/">THE INTROductory</a></p>', Object.assign({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }, {})); return true; }
      send(res, 200, req.method === 'HEAD' ? '' : profileHtml(a), { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }); // always re-checked, so switching a profile off takes effect at once
      return true;
    }
    return false;
  }
  return { handle, isPublic };
}
module.exports = { createPublic };
