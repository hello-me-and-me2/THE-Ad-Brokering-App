// Everyday-use features, shared by every signed-in page:
// undo toasts, unread badges, trust chips, calendar export, deal summary sheet,
// message starters, searching your own messages and contracts, the help centre
// and its assistant, and the email-confirmation banner.
//
// Loaded after users-data.js. Every button here is a real <button>, so it gets the
// same press animation as the rest of the app (see tbaEnsureButtonPressStyles).
(function () {
  'use strict';
  var W = window;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function me() { return localStorage.getItem('tba_username') || ''; }
  function real() { return !!W.TBA_REAL_MSG; }
  function onReady(fn) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn); else fn(); }
  function safe(fn, fallback) { try { return fn(); } catch (e) { return fallback; } }
  W.tbaEsc = esc;
  W.TBA_WHATSNEW_LATEST = '2026-12-02'; // date of the newest entry on whatsnew.html

  // ---------------------------------------------------------------- styles
  function ensureStyles() {
    if (document.getElementById('tba-features-styles')) return;
    var st = document.createElement('style');
    st.id = 'tba-features-styles';
    st.textContent =
      // Buttons made here share one look. Each lists `transform` in its transition so the app-wide press animation still plays.
      '.tba-fbtn{font:inherit;font-weight:700;font-size:13px;padding:9px 18px;border-radius:999px;cursor:pointer;border:1.5px solid color-mix(in srgb,currentColor 30%,transparent);background:transparent;color:inherit;transition:background-color .15s,border-color .15s,opacity .15s,transform .1s ease;}' +
      '.tba-fbtn:hover:not(:disabled){border-color:#c1652c;}' +
      '.tba-fbtn.primary{background:#c1652c;border-color:#c1652c;color:#fff;}' +
      '.tba-fbtn.danger{border-color:#d6604f;color:#d6604f;}' +
      '.tba-fbtn:disabled{opacity:.45;cursor:not-allowed;}' +
      '.tba-fbtn:focus-visible,.tba-chip:focus-visible,.tba-menu-item:focus-visible,.tba-fab:focus-visible{outline:3px solid #c1652c;outline-offset:2px;}' +
      '.tba-chip{font:inherit;font-weight:600;font-size:12.5px;padding:7px 13px;border-radius:999px;cursor:pointer;border:1.5px solid color-mix(in srgb,currentColor 25%,transparent);background:color-mix(in srgb,currentColor 5%,transparent);color:inherit;transition:background-color .15s,border-color .15s,transform .1s ease;}' +
      '.tba-chip:hover{border-color:#c1652c;}' +
      // badges
      '.tba-badge{display:inline-block;min-width:18px;height:18px;line-height:18px;padding:0 5px;margin-left:6px;border-radius:999px;background:#d6604f;color:#fff;font:700 11px/18px system-ui,sans-serif;text-align:center;vertical-align:middle;}' +
      '.tba-unread-dot{display:inline-block;min-width:18px;height:18px;line-height:18px;padding:0 5px;border-radius:999px;background:#c1652c;color:#fff;font:700 11px/18px system-ui,sans-serif;text-align:center;margin-left:8px;}' +
      // trust chips
      '.tba-trust{display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin:10px 0 4px;}' +
      '.tba-trust.compact{justify-content:flex-start;margin:4px 0 0;gap:6px;}' +
      '.tba-trust-chip{display:inline-flex;align-items:center;gap:5px;padding:5px 11px;border-radius:999px;font-size:12.5px;font-weight:600;border:1px solid color-mix(in srgb,currentColor 18%,transparent);background:color-mix(in srgb,currentColor 5%,transparent);}' +
      '.tba-trust.compact .tba-trust-chip{font-size:11.5px;padding:3px 9px;}' +
      '.tba-trust-chip[hidden],.tba-banner[hidden],.tba-fbtn[hidden]{display:none!important;}' +
      '.tba-trust-chip.good{border-color:rgba(52,201,138,.55);}' +
      '.tba-trust-chip.muted{opacity:.7;font-weight:500;}' +
      // menus
      '.tba-menu-wrap{position:relative;display:inline-block;}' +
      '.tba-menu{position:absolute;right:0;top:calc(100% + 6px);min-width:190px;z-index:50;padding:6px;border-radius:12px;border:1px solid color-mix(in srgb,currentColor 18%,transparent);background:var(--paper,#fff);color:var(--ink,#1a1410);box-shadow:0 10px 30px rgba(0,0,0,.25);}' +
      '.tba-menu[hidden]{display:none;}' +
      '.tba-menu-item{display:block;width:100%;text-align:left;font:inherit;font-size:13.5px;font-weight:600;padding:9px 12px;border:0;border-radius:8px;background:none;color:inherit;cursor:pointer;transition:background-color .12s,transform .1s ease;}' +
      '.tba-menu-item:hover{background:color-mix(in srgb,currentColor 8%,transparent);}' +
      '.tba-menu-item.danger{color:#d6604f;}' +
      // undo toast
      '.tba-toast-undo{margin-left:12px;font:inherit;font-weight:700;font-size:13px;padding:5px 12px;border-radius:999px;border:1.5px solid currentColor;background:transparent;color:inherit;cursor:pointer;transition:background-color .15s,transform .1s ease;}' +
      // modals and sheets
      '.tba-fx-overlay{position:fixed;inset:0;z-index:9000;background:rgba(10,8,6,.6);display:flex;align-items:center;justify-content:center;padding:16px;}' +
      '.tba-fx-modal{width:min(560px,100%);max-height:92vh;overflow:auto;border-radius:16px;padding:22px;background:var(--paper,#fff);color:var(--ink,#1a1410);box-shadow:0 20px 60px rgba(0,0,0,.4);}' +
      '.tba-fx-modal h2{margin:0 0 6px;font-size:19px;}' +
      '.tba-fx-modal p.sub{margin:0 0 14px;font-size:13.5px;opacity:.75;line-height:1.5;}' +
      '.tba-fx-modal textarea{width:100%;min-height:130px;box-sizing:border-box;padding:11px 13px;border-radius:10px;border:1px solid color-mix(in srgb,currentColor 25%,transparent);background:transparent;color:inherit;font:inherit;font-size:14.5px;line-height:1.5;resize:vertical;}' +
      '.tba-fx-actions{display:flex;flex-wrap:wrap;gap:10px;justify-content:flex-end;margin-top:14px;}' +
      '.tba-chips{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 12px;}' +
      '.tba-counter{font-size:12px;opacity:.65;margin-top:4px;text-align:right;}' +
      '.tba-sheet{width:min(720px,100%);}' +
      '.tba-sheet h1{font-size:22px;margin:0 0 4px;}' +
      '.tba-sheet dl{display:grid;grid-template-columns:max-content 1fr;gap:9px 18px;margin:16px 0;font-size:14.5px;}' +
      '.tba-sheet dt{font-weight:700;opacity:.7;}' +
      '.tba-sheet dd{margin:0;}' +
      '.tba-sheet .fine{font-size:12px;opacity:.7;line-height:1.5;border-top:1px solid color-mix(in srgb,currentColor 20%,transparent);padding-top:12px;margin-top:16px;}' +
      '@media print{body.tba-printing-sheet>*:not(.tba-fx-overlay){display:none!important;}body.tba-printing-sheet .tba-fx-overlay{position:static;background:none;padding:0;display:block;}body.tba-printing-sheet .tba-fx-modal{box-shadow:none;max-height:none;overflow:visible;width:100%;padding:0;color:#000;background:#fff;}body.tba-printing-sheet .tba-fx-actions{display:none!important;}}' +
      '.tba-invoice h1{font-size:26px;margin:0}.tba-invoice h3{margin:16px 0 4px;font-size:12.5px;text-transform:uppercase;letter-spacing:.06em;opacity:.7}.tba-invoice .meta{opacity:.7;margin:4px 0 16px}.tba-invoice .two{display:grid;grid-template-columns:1fr 1fr;gap:20px}.tba-invoice table{width:100%;border-collapse:collapse;margin:16px 0}.tba-invoice th,.tba-invoice td{padding:8px 6px;border-bottom:1px solid #ccc}.tba-invoice .fine{font-size:12px;opacity:.65;border-top:1px solid #ccc;padding-top:10px;margin-top:22px}.tba-invoice .note{font-size:14px}' +
      // email banner
      '.tba-banner{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:center;padding:9px 16px;font-size:13.5px;background:#fff4e6;color:#4a2a10;border-bottom:1px solid #f0cfa6;}' +
      '.tba-banner .tba-fbtn{padding:5px 14px;font-size:12.5px;}' +
      // help assistant
      '.tba-fab{position:fixed;right:16px;bottom:max(16px,env(safe-area-inset-bottom));z-index:8000;width:54px;height:54px;border-radius:50%;border:0;background:#c1652c;color:#fff;font-size:24px;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.35);transition:background-color .15s,transform .1s ease;}' +
      '.tba-bot{position:fixed;right:16px;bottom:max(80px,calc(env(safe-area-inset-bottom) + 72px));z-index:8000;width:min(370px,calc(100vw - 32px));height:min(520px,calc(100vh - 110px));display:flex;flex-direction:column;border-radius:16px;overflow:hidden;background:var(--paper,#fff);color:var(--ink,#1a1410);box-shadow:0 16px 50px rgba(0,0,0,.4);border:1px solid color-mix(in srgb,currentColor 15%,transparent);}' +
      '.tba-bot[hidden]{display:none;}' +
      '.tba-bot-head{display:flex;align-items:center;justify-content:space-between;padding:12px 14px;background:#c1652c;color:#fff;font-weight:700;}' +
      '.tba-bot-head button{background:none;border:0;color:#fff;font-size:20px;cursor:pointer;padding:2px 8px;border-radius:8px;transition:transform .1s ease;}' +
      '.tba-bot-log{flex:1;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:10px;font-size:14px;line-height:1.5;}' +
      '.tba-bot-msg{max-width:88%;padding:9px 12px;border-radius:14px;}' +
      '.tba-bot-msg.bot{align-self:flex-start;background:color-mix(in srgb,currentColor 8%,transparent);}' +
      '.tba-bot-msg.me{align-self:flex-end;background:#c1652c;color:#fff;}' +
      '.tba-bot-msg a{color:inherit;text-decoration:underline;}' +
      '.tba-bot-form{display:flex;gap:8px;padding:10px;border-top:1px solid color-mix(in srgb,currentColor 15%,transparent);}' +
      '.tba-bot-form input{flex:1;min-width:0;padding:10px 12px;border-radius:999px;border:1px solid color-mix(in srgb,currentColor 25%,transparent);background:transparent;color:inherit;font:inherit;font-size:14px;}' +
      '@media print{.tba-fab,.tba-bot,.tba-banner{display:none!important;}}';
    document.head.appendChild(st);
  }
  ensureStyles();

  // ----------------------------------------------------------------- undo
  // Do the thing now, offer to take it back for a few seconds, then make it permanent.
  // If the person leaves the page first, it is made permanent right away.
  W.tbaUndoable = function (o) {
    if (o.apply) o.apply();
    safe(function () { tbaEnsureToastStyles(); });
    var container = document.getElementById('tba-toast-container');
    if (!container) { container = document.createElement('div'); container.id = 'tba-toast-container'; container.className = 'tba-toast-container'; document.body.appendChild(container); }
    var toast = document.createElement('div');
    toast.className = 'tba-toast';
    toast.setAttribute('role', 'status');
    var icon = document.createElement('span'); icon.className = 'tba-toast-icon'; icon.textContent = '↩️';
    var text = document.createElement('span'); text.textContent = o.message;
    var btn = document.createElement('button'); btn.type = 'button'; btn.className = 'tba-toast-undo'; btn.textContent = 'Undo';
    toast.appendChild(icon); toast.appendChild(text); toast.appendChild(btn); container.appendChild(toast);
    requestAnimationFrame(function () { toast.classList.add('show'); });
    var done = false, timer;
    function hide() { toast.classList.remove('show'); setTimeout(function () { toast.remove(); }, 300); }
    function commit() { if (done) return; done = true; clearTimeout(timer); window.removeEventListener('pagehide', commit); hide(); if (o.commit) o.commit(); }
    btn.addEventListener('click', function () {
      if (done) return; done = true; clearTimeout(timer); window.removeEventListener('pagehide', commit); hide();
      if (o.undo) o.undo();
    });
    timer = setTimeout(commit, o.ms || 7000);
    window.addEventListener('pagehide', commit);
    return { commitNow: commit };
  };

  // --------------------------------------------------------------- unread
  function seenKey() { return tbaAccountKey('tba_msg_seen'); }
  function getSeen() { return safe(function () { return JSON.parse(localStorage.getItem(seenKey()) || '{}') || {}; }, {}); }
  W.tbaGetUnreadFor = function (peer) {
    if (!real() || !peer) return 0;
    var seen = getSeen()[String(peer).toLowerCase()] || 0;
    return tbaGetMyThreadMessages(peer).filter(function (m) { return m.from === 'them' && typeof m.id === 'number' && m.id > seen; }).length;
  };
  W.tbaGetTotalUnread = function () {
    if (!real()) return 0;
    var n = 0;
    tbaGetMyThreads().forEach(function (t) { n += tbaGetUnreadFor(t.username); });
    return n + tbaGetIncomingMessageRequests().length;
  };
  W.tbaMarkThreadSeen = function (peer) {
    if (!real() || !peer) return;
    var max = 0;
    tbaGetMyThreadMessages(peer).forEach(function (m) { if (typeof m.id === 'number' && m.id > max) max = m.id; });
    var seen = getSeen(), key = String(peer).toLowerCase();
    if ((seen[key] || 0) >= max) return;
    seen[key] = max;
    localStorage.setItem(seenKey(), JSON.stringify(seen));
    W.tbaApi('/api/messages/read', { with: peer, upTo: max }).catch(function () {});
    refreshBadges();
  };
  var baseTitle = null;
  function badgeFor(link, n, label) {
    if (!link) return;
    var b = link.querySelector('.tba-badge');
    if (!n) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement('span'); b.className = 'tba-badge'; link.appendChild(b); }
    b.textContent = n > 99 ? '99+' : String(n);
    b.setAttribute('aria-label', n + ' ' + label);
  }
  function refreshBadges() {
    if (!real()) return;
    var msgN = tbaGetTotalUnread();
    badgeFor(document.querySelector('.main-nav a[href="messaging.html"]'), msgN, 'unread');
    badgeFor(document.querySelector('.main-nav a[href="network.html"]'), tbaGetIncomingNetworkRequests().length, 'connection requests');
    if (baseTitle === null) baseTitle = document.title.replace(/^\(\d+\+?\)\s*/, '');
    document.title = (msgN ? '(' + (msgN > 99 ? '99+' : msgN) + ') ' : '') + baseTitle;
  }
  W.tbaRefreshBadges = refreshBadges;
  onReady(function () {
    refreshBadges();
    W.addEventListener('tba-messages', refreshBadges);
    W.addEventListener('tba-network', refreshBadges);
    W.addEventListener('focus', refreshBadges);
  });

  // ---------------------------------------------------------------- trust
  function trustMap() { return safe(function () { return JSON.parse(localStorage.getItem('tba_trust') || '{}') || {}; }, {}); }
  W.tbaGetTrust = function (username) {
    var map = trustMap(), key = Object.keys(map).find(function (k) { return k.toLowerCase() === String(username).toLowerCase(); });
    var t = key ? map[key] : null, user = safe(function () { return tbaGetUserByUsername(username); }, null);
    return {
      replyHours: t ? t.replyHours : null,
      deals: t ? t.deals : safe(function () { return tbaGetDealsClosedCountFor(username); }, 0),
      since: (t && t.since) || (user && user.joinedAt) || null,
      verified: !!(user && user.verified),
      rating: safe(function () { return tbaGetRatingSummary(username); }, { avg: null, count: 0 })
    };
  };
  function replyLabel(h) {
    if (h == null) return null;
    if (h <= 1) return 'Usually replies within an hour';
    if (h <= 6) return 'Usually replies within a few hours';
    if (h <= 24) return 'Usually replies within a day';
    if (h <= 72) return 'Usually replies within a few days';
    return 'Can take a while to reply';
  }
  W.tbaTrustChipsHtml = function (username, compact) {
    var t = tbaGetTrust(username), chips = [];
    if (t.verified) chips.push('<span class="tba-trust-chip good" title="Verified by the team">✓ Verified</span>');
    var rl = replyLabel(t.replyHours);
    if (rl) chips.push('<span class="tba-trust-chip' + (t.replyHours <= 24 ? ' good' : '') + '" title="Based on their real conversations">⚡ ' + esc(rl) + '</span>');
    chips.push(t.deals > 0
      ? '<span class="tba-trust-chip good">🤝 ' + t.deals + ' deal' + (t.deals === 1 ? '' : 's') + ' agreed</span>'
      : '<span class="tba-trust-chip muted">No deals agreed yet</span>');
    if (t.rating && t.rating.count > 0 && t.rating.avg != null) chips.push('<span class="tba-trust-chip">★ ' + (Math.round(t.rating.avg * 10) / 10) + ' (' + t.rating.count + ')</span>');
    if (t.since && !isNaN(new Date(t.since))) chips.push('<span class="tba-trust-chip muted">Member since ' + esc(new Date(t.since).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })) + '</span>');
    return '<div class="tba-trust' + (compact ? ' compact' : '') + '">' + chips.join('') + '</div>';
  };

  // ------------------------------------------------------------- calendar
  function icsText(t) { return String(t == null ? '' : t).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
  function fold(line) {
    // Calendar files may not have lines over 75 bytes; continue on the next line with a space.
    var enc = new TextEncoder(), out = [], cur = '', curBytes = 0, limit = 75;
    Array.from(line).forEach(function (ch) {
      var b = enc.encode(ch).length;
      if (curBytes + b > limit) { out.push(cur); cur = ' '; curBytes = 1; limit = 75; }
      cur += ch; curBytes += b;
    });
    out.push(cur);
    return out.join('\r\n');
  }
  function compactDate(key) { return String(key).replace(/-/g, ''); }
  function nextDay(key) { var d = new Date(key + 'T00:00:00'); d.setDate(d.getDate() + 1); return tbaDateKey(d).replace(/-/g, ''); }
  function hash(s) { var h = 5381; for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
  // events: [{ date: 'YYYY-MM-DD', title, description?, url? }] -> text of an .ics file (all-day events, each with a reminder the day before)
  W.tbaBuildIcs = function (events, calName) {
    var stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    var lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//THE INTROductory//Deadlines//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:' + icsText(calName || 'THE INTROductory')];
    events.forEach(function (e) {
      if (!e || !/^\d{4}-\d{2}-\d{2}$/.test(e.date || '')) return;
      lines.push('BEGIN:VEVENT', 'UID:' + hash(e.title + '|' + e.date) + '-' + compactDate(e.date) + '@theintroductory', 'DTSTAMP:' + stamp,
        'DTSTART;VALUE=DATE:' + compactDate(e.date), 'DTEND;VALUE=DATE:' + nextDay(e.date), 'SUMMARY:' + icsText(e.title));
      if (e.description) lines.push('DESCRIPTION:' + icsText(e.description));
      if (e.url && /^https?:\/\//.test(e.url)) lines.push('URL:' + e.url);
      lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsText(e.title), 'TRIGGER:-P1D', 'END:VALARM', 'END:VEVENT');
    });
    lines.push('END:VCALENDAR');
    return lines.map(fold).join('\r\n') + '\r\n';
  };
  function saveBlob(blob, filename) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = filename; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
  }
  W.tbaDownloadIcs = function (events, filename) {
    var list = (events || []).filter(function (e) { return e && e.date; });
    if (!list.length) { tbaShowToast('Nothing with a date to add yet', 'error'); return; }
    saveBlob(new Blob([tbaBuildIcs(list)], { type: 'text/calendar;charset=utf-8' }), filename || 'introductory-deadlines.ics');
    tbaShowToast('Calendar file downloaded — open it to add ' + (list.length === 1 ? 'the date' : list.length + ' dates'), 'success');
  };
  W.tbaGoogleCalendarUrl = function (e) {
    return 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent(e.title) + '&dates=' + compactDate(e.date) + '/' + nextDay(e.date) + (e.description ? '&details=' + encodeURIComponent(e.description) : '');
  };
  // The calendar entry for a contract's deliverable date.
  W.tbaContractCalendarEvent = function (contract) {
    var due = tbaGetContractDueDate(contract);
    if (!due) return null;
    return { date: tbaDateKey(due), title: contract.name + ' — deliverable due', description: 'From your agreed contract "' + contract.name + '" on THE INTROductory.' };
  };

  // ---------------------------------------------------------- deal summary
  function money(n) { return '$' + Number(n || 0).toLocaleString(); }
  function summaryData(o) {
    var contract = o.contractId ? tbaGetContract(o.contractId) : null;
    var peer = o.peer || (contract && contract.participants && contract.participants[0]) || null;
    var offer = peer ? safe(function () { return tbaGetCurrentOffer(peer); }, null) : null;
    var meUser = safe(function () { return tbaGetUserByUsername(me()); }, null);
    var parties = contract ? (contract.owner === me() ? contract.participants : [contract.owner]) : (peer ? [peer] : []);
    var names = parties.map(function (u) { var x = safe(function () { return tbaGetUserByUsername(u); }, null); return (x ? x.name : u) + ' (@' + u + ')'; });
    var due = contract ? safe(function () { return tbaGetContractDueDate(contract); }, null) : null;
    var rows = [];
    rows.push(['Deal', contract ? contract.name : 'Conversation with ' + (names[0] || 'the other party')]);
    rows.push(['You', (meUser ? meUser.name : me()) + ' (@' + me() + ')']);
    rows.push([names.length > 1 ? 'Other parties' : 'Other party', names.join(', ') || '—']);
    if (offer && offer.amount) {
      rows.push(['Price', money(offer.amount)]);
      rows.push(['Deliverables', tbaOfferDeliverablesLabel(offer)]);
      if (offer.timeline) rows.push(['Timeline', offer.timeline]);
    } else rows.push(['Price', 'No offer made yet']);
    rows.push(['Status', contract ? (contract.status === 'agreed' ? 'Agreed' : contract.status === 'draft' ? 'Draft' : contract.status === 'revised' ? 'Revised draft' : 'Draft shared') : 'Being negotiated']);
    if (contract && contract.agreedAt) rows.push(['Marked agreed on', tbaFormatDateLong(contract.agreedAt)]);
    if (due) rows.push(['Deliverables due', tbaFormatDateLong(due)]);
    rows.push(['Summary made on', tbaFormatDateLong(new Date().toISOString())]);
    return { rows: rows, title: contract ? contract.name : 'Deal summary', contract: contract, due: due };
  }
  var FINE = 'This summary records what was discussed on THE INTROductory. It is not a signed or legally binding agreement and it is not legal advice. Have a lawyer review any agreement before you rely on it.';
  W.tbaOpenDealSummary = function (o) {
    var d = summaryData(o || {});
    var overlay = document.createElement('div'); overlay.className = 'tba-fx-overlay';
    overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true'); overlay.setAttribute('aria-label', 'Deal summary');
    overlay.innerHTML =
      '<div class="tba-fx-modal tba-sheet"><h1>Deal summary</h1><div style="opacity:.7;font-size:13px;">THE INTROductory</div>' +
      '<dl>' + d.rows.map(function (r) { return '<dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd>'; }).join('') + '</dl>' +
      '<p class="fine">' + esc(FINE) + '</p>' +
      '<div class="tba-fx-actions">' +
      (d.due ? '<button type="button" class="tba-fbtn" data-act="cal">Add due date to calendar</button>' : '') +
      '<button type="button" class="tba-fbtn" data-act="download">Download</button>' +
      '<button type="button" class="tba-fbtn primary" data-act="print">Print / Save as PDF</button>' +
      '<button type="button" class="tba-fbtn" data-act="close">Close</button></div></div>';
    document.body.appendChild(overlay);
    var prevFocus = document.activeElement;
    function close() { document.body.classList.remove('tba-printing-sheet'); document.removeEventListener('keydown', onKey, true); overlay.remove(); if (prevFocus && prevFocus.focus) safe(function () { prevFocus.focus(); }); }
    function onKey(e) { if (e.key === 'Escape') { e.preventDefault(); close(); } }
    document.addEventListener('keydown', onKey, true);
    overlay.addEventListener('click', function (e) { if (e.target === overlay) close(); });
    overlay.querySelector('[data-act="close"]').addEventListener('click', close);
    overlay.querySelector('[data-act="print"]').addEventListener('click', function () { document.body.classList.add('tba-printing-sheet'); window.print(); setTimeout(function () { document.body.classList.remove('tba-printing-sheet'); }, 500); });
    overlay.querySelector('[data-act="download"]').addEventListener('click', function () {
      var html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>' + esc(d.title) + ' — deal summary</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:680px;margin:40px auto;padding:0 20px;color:#1a1410}dl{display:grid;grid-template-columns:max-content 1fr;gap:9px 18px}dt{font-weight:700;opacity:.7}dd{margin:0}.fine{font-size:12px;opacity:.7;border-top:1px solid #ccc;padding-top:12px;margin-top:24px}</style></head><body><h1>Deal summary</h1><p>THE INTROductory</p><dl>' +
        d.rows.map(function (r) { return '<dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd>'; }).join('') + '</dl><p class="fine">' + esc(FINE) + '</p></body></html>';
      saveBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), 'deal-summary.html');
    });
    var calBtn = overlay.querySelector('[data-act="cal"]');
    if (calBtn) calBtn.addEventListener('click', function () { var ev = tbaContractCalendarEvent(d.contract); if (ev) tbaDownloadIcs([ev], 'deadline.ics'); });
    var first = overlay.querySelector('[data-act="print"]'); if (first) first.focus();
  };

  // ------------------------------------------------------- message starters
  function cleanName(n) { return String(n || '').replace(/^@/, '').trim(); }
  function firstName(n) { return cleanName(n).split(/\s+/)[0] || 'there'; }
  function templatesFor(targetUsername) {
    var meU = safe(function () { return tbaGetUserByUsername(me()); }, null) || {};
    var them = safe(function () { return tbaGetUserByUsername(targetUsername); }, null) || {};
    var myName = cleanName(meU.name || me());
    var company = cleanName(safe(function () { var b = tbaGetBrandProfile(me()); return (b && b.company && b.company.legalName) || ''; }, '') || myName);
    var niche = meU.niche || '', theirNiche = them.niche ? 'your ' + String(them.niche).toLowerCase() + ' content' : 'your content';
    var iAm = company && company !== myName ? myName + ' from ' + company : myName;
    var nicheWord = niche ? String(niche).toLowerCase() + ' ' : '';
    var meRole = localStorage.getItem('tba_role'), name = firstName(them.name || targetUsername);
    if (meRole === 'business' && them.role !== 'business') {
      return [
        { label: 'Sponsored post', text: 'Hi ' + name + ', I\'m ' + iAm + '. We love ' + theirNiche + ' and think you\'d be a great fit for a paid sponsored post. Are you open to talking about it?' },
        { label: 'Ongoing partnership', text: 'Hi ' + name + ', ' + company + ' is looking for a creator to partner with over several months, and ' + theirNiche + ' is exactly the kind we want. Could we chat about rates and what you\'d be comfortable with?' },
        { label: 'Quick intro', text: 'Hi ' + name + ', I\'m ' + iAm + '. I came across your profile and wanted to say hello. Would you be open to connecting?' }
      ];
    }
    if (meRole === 'influencer' && them.role === 'business') {
      return [
        { label: 'Pitch myself', text: 'Hi ' + name + ', I\'m ' + myName + ', a ' + nicheWord + 'creator. I think my audience would be a great match for ' + (cleanName(them.name) || 'your brand') + '. I\'d love to talk about a sponsored collaboration. Can I send over my rates?' },
        { label: 'About your outreach', text: 'Hi ' + name + ', I saw your post on THE INTROductory and I\'m interested. I make ' + nicheWord + 'content and would love to hear more about what you\'re looking for.' },
        { label: 'Quick intro', text: 'Hi ' + name + ', I\'m ' + myName + '. I\'d love to connect and see if there\'s a way we could work together.' }
      ];
    }
    return [
      { label: 'Say hello', text: 'Hi ' + name + ', I\'m ' + myName + '. I liked your profile and would love to connect.' },
      { label: 'Collaborate', text: 'Hi ' + name + ', I\'m ' + myName + (niche ? ' and I make ' + nicheWord + 'content' : '') + '. I think we could do something good together. Interested in chatting?' },
      { label: 'Networking', text: 'Hi ' + name + ', I\'m building my network on THE INTROductory and would love to swap notes and keep in touch.' }
    ];
  }
  W.tbaFirstMessageIdeas = function (peer) {
    var them = safe(function () { return tbaGetUserByUsername(peer); }, null) || {};
    var n = firstName(them.name || peer);
    return ['Hi ' + n + '! Thanks for accepting — happy to talk.', 'What does your timeline look like?', 'Could you share your rates?', 'Want to jump on a quick call?'];
  };
  W.tbaOpenMessageStarter = function (username, onSent) {
    var them = safe(function () { return tbaGetUserByUsername(username); }, null) || {};
    var tpl = templatesFor(username);
    var overlay = document.createElement('div'); overlay.className = 'tba-fx-overlay';
    overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true'); overlay.setAttribute('aria-label', 'Say hello');
    overlay.innerHTML =
      '<div class="tba-fx-modal"><h2>Say hello to ' + esc(them.name || username) + '</h2>' +
      '<p class="sub">They\'ll see this with your request. A short, specific message gets answered far more often than a blank request.</p>' +
      '<div class="tba-chips" role="group" aria-label="Starting points">' + tpl.map(function (t, i) { return '<button type="button" class="tba-chip" data-i="' + i + '">' + esc(t.label) + '</button>'; }).join('') + '</div>' +
      '<textarea id="tba-starter-text" maxlength="500" aria-label="Your message" placeholder="Write a short message, or pick a starting point above"></textarea>' +
      '<div class="tba-counter" id="tba-starter-count">0 / 500</div>' +
      '<div class="tba-fx-actions"><button type="button" class="tba-fbtn" data-act="cancel">Cancel</button><button type="button" class="tba-fbtn primary" data-act="send">Send request</button></div></div>';
    document.body.appendChild(overlay);
    var ta = overlay.querySelector('#tba-starter-text'), count = overlay.querySelector('#tba-starter-count'), prev = document.activeElement;
    function upd() { count.textContent = ta.value.length + ' / 500'; }
    ta.addEventListener('input', upd);
    overlay.querySelectorAll('.tba-chip').forEach(function (c) { c.addEventListener('click', function () { ta.value = tpl[+c.getAttribute('data-i')].text.slice(0, 500); upd(); ta.focus(); }); });
    function close() { document.removeEventListener('keydown', onKey, true); overlay.remove(); if (prev && prev.focus) safe(function () { prev.focus(); }); }
    function onKey(e) { if (e.key === 'Escape') { e.preventDefault(); close(); } }
    document.addEventListener('keydown', onKey, true);
    overlay.addEventListener('click', function (e) { if (e.target === overlay) close(); });
    overlay.querySelector('[data-act="cancel"]').addEventListener('click', close);
    overlay.querySelector('[data-act="send"]').addEventListener('click', function () {
      tbaAddSentRequest(username, ta.value.trim());
      close();
      tbaShowToast('Request sent to ' + (them.name || username), 'success');
      if (onSent) onSent();
    });
    ta.focus();
  };
  // The one entry point pages use: with the real server, ask for a short note first.
  W.tbaRequestToMessage = function (username, after) {
    if (real()) { tbaOpenMessageStarter(username, after); return; }
    tbaAddSentRequest(username);
    if (after) after();
  };

  // ---------------------------------------------- search your own stuff
  function snippet(text, terms) {
    var t = String(text || ''), low = t.toLowerCase(), at = -1;
    for (var i = 0; i < terms.length && at < 0; i++) at = low.indexOf(terms[i]);
    var start = Math.max(0, at - 30), s = t.slice(start, start + 110);
    return (start > 0 ? '…' : '') + s + (start + 110 < t.length ? '…' : '');
  }
  function messageText(m) {
    if (m.type === 'offer') return 'Offer: $' + m.amount + ' for ' + (m.deliverables || '') + ' ' + (m.timeline || '');
    if (m.type === 'offer-decision') return (m.decision === 'accepted' ? 'Accepted' : 'Declined') + ' the offer $' + m.amount + ' ' + (m.deliverables || '');
    if (m.type === 'contract') return 'Contract: ' + (m.contractName || '');
    return m.text || '';
  }
  W.tbaSearchMyStuff = function (q) {
    var terms = String(q || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
    if (!terms.length) return [];
    function hits(text) { var l = String(text || '').toLowerCase(); return terms.every(function (t) { return l.indexOf(t) !== -1; }); }
    var out = [];
    tbaGetMyThreads().forEach(function (t) {
      tbaGetMyThreadMessages(t.username).forEach(function (m, i) {
        var txt = messageText(m);
        if (hits(txt + ' ' + t.displayName)) out.push({ type: 'message', peer: t.username, name: t.displayName, index: i, text: snippet(txt, terms), at: m.createdAt || null });
      });
    });
    tbaGetContracts().forEach(function (c) {
      var body = (c.versions || []).map(function (v) { return v.text; }).join(' ');
      if (hits(c.name + ' ' + body)) out.push({ type: 'contract', id: c.id, name: c.name, text: snippet(hits(c.name) ? c.name + ' — ' + body : body, terms), at: c.createdAt || null });
    });
    out.sort(function (a, b) { return String(b.at || '').localeCompare(String(a.at || '')); });
    return out.slice(0, 40);
  };

  // ------------------------------------------------- directory memory
  W.tbaGetDirPrefs = function () { return safe(function () { return JSON.parse(localStorage.getItem(tbaAccountKey('tba_dir_prefs')) || 'null'); }, null); };
  W.tbaSaveDirPrefs = function (p) { localStorage.setItem(tbaAccountKey('tba_dir_prefs'), JSON.stringify(p)); };
  W.tbaGetDirVisit = function () { return localStorage.getItem(tbaAccountKey('tba_dir_visit')) || null; };
  W.tbaMarkDirVisit = function () { localStorage.setItem(tbaAccountKey('tba_dir_visit'), new Date().toISOString()); };

  // ------------------------------------------------------- email banner
  onReady(function () {
    if (!W.__TBA_SERVER || !me() || /^(index|login|signup|influencers|businesses|terms|privacy|admin)/.test((location.pathname.split('/').pop() || 'index.html'))) return;
    if (localStorage.getItem('tba_email_verified_' + me().toLowerCase()) !== '0') return;
    if (safe(function () { return sessionStorage.getItem('tba_banner_off'); }, null)) return;
    var bar = document.createElement('div'); bar.className = 'tba-banner'; bar.setAttribute('role', 'status');
    bar.innerHTML = '<span>Please confirm your email address so you can reset your password if you ever need to. We sent you a link.</span><button type="button" class="tba-fbtn" data-act="resend">Resend email</button><button type="button" class="tba-fbtn" data-act="hide" aria-label="Hide this message">Hide</button>';
    document.body.insertBefore(bar, document.body.firstChild);
    bar.querySelector('[data-act="hide"]').addEventListener('click', function () { safe(function () { sessionStorage.setItem('tba_banner_off', '1'); }); bar.remove(); });
    bar.querySelector('[data-act="resend"]').addEventListener('click', function () {
      var b = this; b.disabled = true;
      W.tbaApi('/api/account/resend-verification', {}).then(function (r) { tbaShowToast(r.status === 200 ? 'Email sent — check your inbox' : r.status === 429 ? 'Please wait a bit before asking again' : 'Couldn\'t send it right now', r.status === 200 ? 'success' : 'error'); setTimeout(function () { b.disabled = false; }, 4000); });
    });
  });

  // ================================================= help centre + assistant
  // One library of answers feeds both the Help page and the assistant bubble.
  // `a` is plain text with [text](url) links (internal pages only).
  var FAQ = [
    { cat: 'Getting started', q: 'How do deals work here?', k: 'deal process steps how it works negotiate', a: 'Find someone in [The Network](network.html) or [Outreach](videos.html), send a request to message, and once they accept, talk in [Messaging](messaging.html). Send offers and counter-offers, accept one, then draft a contract from the agreed terms. When you both settle the terms, mark the contract as agreed.' },
    { cat: 'Getting started', q: 'How do I finish setting up my profile?', k: 'profile setup photo bio niche links media kit checklist', a: 'Open your [Profile](profile.html). Add a photo, bio, niche and links. Creators can add follower numbers, videos and a media kit; businesses can add company details. The checklist on your [Home](home.html) page shows what is left.' },
    { cat: 'Getting started', q: 'Does it cost anything?', k: 'price cost free plan pay subscription money fee', a: 'THE INTROductory is free right now. If paid plans are ever added, you will be told in advance and you will not be charged unless you choose one.' },
    { cat: 'Getting started', q: 'Who can use the site?', k: 'age 18 eligible who minimum', a: 'You need to be at least 18. See the [Terms of Service](terms.html).' },
    { cat: 'Getting started', q: 'Can I install it like an app on my phone?', k: 'install app phone home screen pwa mobile', a: 'Yes. Open [Settings](settings.html) and use Install the app, or use your browser menu and choose Add to Home Screen.' },
    { cat: 'Messaging', q: 'How do I start a conversation with someone?', k: 'message request start chat contact talk dm', a: 'Open their profile and choose Request to Message. Add a short note, because a specific message gets answered more often. They can accept or decline. Until they accept, neither of you can send more messages.' },
    { cat: 'Messaging', q: 'Why can\'t I message someone?', k: 'cannot cant message blocked declined pending unavailable', a: 'Messaging only opens after the other person accepts your request. If they declined, blocked you, or their account is unavailable, you will not be able to message them, and the site does not say which of those it is.' },
    { cat: 'Messaging', q: 'Can anyone else read my messages?', k: 'private privacy read admin security messages', a: 'Only you and the person you are talking to can read a conversation. Admins cannot read message contents. Messages are not end-to-end encrypted, so do not share passwords or card numbers in them.' },
    { cat: 'Messaging', q: 'What do "typing…" and "Seen" mean, and can I turn them off?', k: 'typing seen read receipts privacy turn off hide', a: 'They show when the other person is writing and when they have read your last message. You can switch both off in [Settings](settings.html) under Chat privacy. They only work when both people have them on.' },
    { cat: 'Messaging', q: 'How do I find an old message or contract?', k: 'search find old message contract history', a: 'Use the search box at the top of the conversation list in [Messaging](messaging.html). It searches your messages, offers and contracts.' },
    { cat: 'Deals and contracts', q: 'How do offers work?', k: 'offer counter accept decline price amount deliverables timeline', a: 'In a conversation choose $ Offer, enter an amount, what will be delivered and the timeline. The other person can accept, decline, or reply with their own offer. When an offer is accepted, you can start a contract from it.' },
    { cat: 'Deals and contracts', q: 'Are contracts here legally binding? Can I sign them?', k: 'sign signature legal binding contract lawyer esign', a: 'No. Contracts here are drafts to help you write down terms. They cannot be signed in this app and are not legally binding or legal advice. Download a draft, have a lawyer review it, and sign outside the app. See the [Terms](terms.html).' },
    { cat: 'Deals and contracts', q: 'What does "Mark as Agreed" mean?', k: 'agreed mark agree complete done settled', a: 'It is a personal record that you and the other person settled the terms. It is not a signature. Marking a contract as agreed unlocks the payment record and reviews.' },
    { cat: 'Deals and contracts', q: 'Does the site handle payments?', k: 'payment pay paid money stripe invoice', a: 'No. Payment happens between you and the other person. You can record on an agreed contract when it has been paid, just as your own note. No money passes through the site.' },
    { cat: 'Deals and contracts', q: 'Can I get a printable summary of a deal?', k: 'summary print pdf download sheet deal', a: 'Yes. Open the contract and choose Deal summary, or use the button on the deal panel in a conversation. You can print it, save it as a PDF, or download it.' },
    { cat: 'Deals and contracts', q: 'How do I add a deadline to my calendar?', k: 'calendar deadline ics google apple outlook reminder due', a: 'On [Calendar](calendar.html), use Add all to my calendar to download a file that Google, Apple and Outlook calendars can open, or add a single date. Each contract with a due date also has an Add due date to calendar button in its deal summary.' },
    { cat: 'People and network', q: 'What is The Network?', k: 'network connect connection add friends contacts', a: 'It is your list of connections. Send a connection request from [The Network](network.html) or a profile. Both people have to agree before you are connected.' },
    { cat: 'People and network', q: 'How do I find the right people?', k: 'search filter find niche followers sort saved search', a: 'Use the filters and sort options on [The Network](network.html): niche, followers, open to work, and sort by newest, deals, rating or followers. Your last filters are remembered. Save a search to see how many new people match it since you last looked.' },
    { cat: 'People and network', q: 'What do the badges on profiles mean?', k: 'badge verified trust reply deals rating member since', a: 'A check mark means the team verified the account. "Usually replies within…" is worked out from real conversations once someone has enough of them. Deals agreed counts contracts marked as agreed, and ratings come from reviews.' },
    { cat: 'People and network', q: 'How do I get verified?', k: 'verify verified verification badge apply', a: 'Apply from your [Profile](profile.html) with a short reason. The team reviews it and you get a notification with the decision.' },
    { cat: 'People and network', q: 'What is the difference between Outreach and Briefs?', k: 'outreach brief campaign post opportunity', a: 'Outreach posts are open invitations such as sponsorship calls, events and networking. Campaign briefs describe a job that creators can apply to. Both live under [Outreach](videos.html).' },
    { cat: 'Safety', q: 'How do I block or report someone?', k: 'block report abuse spam harass safety', a: 'In a conversation, open the ⋯ menu at the top and choose Report or Block. You can also do it from their profile. Block takes effect right away and you get a few seconds to undo it. Reports go to the team.' },
    { cat: 'Safety', q: 'Someone is asking me for money or acting suspicious. What should I do?', k: 'scam fraud suspicious money safety fake', a: 'Do not send money or personal details. Report them from their profile or the conversation menu, and block them. The site never asks for your password or payment details by message or email.' },
    { cat: 'Account', q: 'I forgot my password', k: 'password forgot reset lost login', a: 'Go to the [log in page](login.html), choose Forgot password, and enter your username or email. If an account matches, we email a link that works once and lasts an hour.' },
    { cat: 'Account', q: 'I never got my confirmation or reset email', k: 'email confirm verification resend not received spam', a: 'Check your spam folder first. From any page you can use Resend email in the banner at the top, or in [Settings](settings.html). Reset emails only go to the address on your account.' },
    { cat: 'Account', q: 'How do I change my email or password?', k: 'change email password update settings', a: 'Both are in [Settings](settings.html). You will need your current password. Changing your password signs you out on your other devices.' },
    { cat: 'Account', q: 'How do I delete my account or download my data?', k: 'delete account download export data privacy remove', a: 'Both are in [Settings](settings.html). Deleting removes your account, stored data, conversations and what you posted. See the [Privacy Policy](privacy.html) for details.' },
    { cat: 'Account', q: 'How do notifications work?', k: 'notifications bell alerts unread badge announcements', a: 'The bell shows what is new. A red number on Messaging and The Network shows unread messages and waiting requests. Choose which kinds you want in [Settings](settings.html).' },
    { cat: 'Account', q: 'I deleted or declined something by mistake', k: 'undo mistake deleted declined restore', a: 'Many actions, such as blocking, removing a connection, declining a request, or deleting a saved search or post, show an Undo button for a few seconds. After that it is permanent.' },
    { cat: 'Account', q: 'How do I contact a person at the site?', k: 'contact support help email human team', a: 'Use the form at the bottom of this [Help](help.html#contact) page, or the email address shown there. We reply by email.' }
  ];
  W.TBA_FAQ = FAQ;

  var STOP = { a: 1, an: 1, the: 1, i: 1, my: 1, me: 1, is: 1, are: 1, do: 1, does: 1, how: 1, what: 1, can: 1, to: 1, of: 1, in: 1, on: 1, it: 1, and: 1, or: 1, for: 1, with: 1, you: 1, your: 1, this: 1, that: 1, we: 1, there: 1, be: 1, get: 1, if: 1, so: 1, at: 1, im: 1, when: 1, where: 1, why: 1, who: 1, would: 1, could: 1, should: 1 };
  var SYN = { pay: 'payment', paying: 'payment', paid: 'payment', cost: 'price', costs: 'price', cheap: 'price', charge: 'price', subscribe: 'subscription', signing: 'sign', signed: 'sign', signature: 'sign', esign: 'sign', pdf: 'print', msg: 'message', messages: 'message', dm: 'message', chat: 'message', chatting: 'message', contact: 'message', talk: 'message', reach: 'message', quit: 'delete', cancel: 'delete', remove: 'delete', erase: 'delete', pass: 'password', passcode: 'password', login: 'password', verified: 'verify', verification: 'verify', badge: 'verify', ban: 'block', stop: 'block', flag: 'report', abuse: 'report', scammer: 'scam', fraud: 'scam', fake: 'scam', phone: 'install', mobile: 'install', download: 'export', contracts: 'contract', offers: 'offer', deals: 'deal', connections: 'connect', connection: 'connect', friends: 'connect', friend: 'connect', schedule: 'calendar', deadline: 'calendar', deadlines: 'calendar', reminders: 'calendar', typing: 'typing', seen: 'seen', read: 'seen' };
  function tokens(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(function (w) { return w && !STOP[w]; }).map(function (w) {
      w = SYN[w] || w;
      if (w.length > 4 && /(ing|ed)$/.test(w)) w = w.replace(/(ing|ed)$/, '');
      else if (w.length > 3 && /s$/.test(w)) w = w.slice(0, -1);
      return SYN[w] || w;
    });
  }
  FAQ.forEach(function (f) { f._q = tokens(f.q); f._k = tokens(f.k); f._a = tokens(f.a.replace(/\]\([^)]*\)/g, ' ')); });
  // Returns FAQ entries best-first with a score; empty when nothing is a real match.
  W.tbaFaqSearch = function (query) {
    var qt = tokens(query);
    if (!qt.length) return [];
    var scored = FAQ.map(function (f) {
      var s = 0, distinct = 0, inTitle = false;
      qt.forEach(function (w) {
        var hit = false;
        if (f._q.indexOf(w) !== -1) { s += 4; hit = true; inTitle = true; }
        if (f._k.indexOf(w) !== -1) { s += 3; hit = true; }
        if (f._a.indexOf(w) !== -1) { s += 1; hit = true; }
        else if (w.length > 4 && (f.a.toLowerCase().indexOf(w) !== -1 || f.q.toLowerCase().indexOf(w) !== -1)) { s += 1; hit = true; }
        if (hit) distinct++;
      });
      return { f: f, score: s, distinct: distinct, inTitle: inTitle };
    }).filter(function (x) { return x.score > 0; }).sort(function (a, b) { return b.score - a.score; });
    return scored;
  };
  // Turns "[text](page.html)" into safe links; everything else is escaped.
  W.tbaFaqHtml = function (a) {
    return esc(a).replace(/\[([^\]]+)\]\(([A-Za-z0-9._#\-]+\.html(?:#[A-Za-z0-9_-]+)?)\)/g, '<a href="$2">$1</a>');
  };

  // The assistant bubble
  function mountBot() {
    if (document.getElementById('tba-bot') || !me()) return;
    var page = (location.pathname.split('/').pop() || 'index.html');
    if (/^(index|login|signup|influencers|businesses|terms|privacy|404|admin)/.test(page)) return;
    var fab = document.createElement('button'); fab.type = 'button'; fab.className = 'tba-fab'; fab.setAttribute('aria-label', 'Open the help assistant'); fab.setAttribute('aria-expanded', 'false'); fab.textContent = '💬';
    var bot = document.createElement('section'); bot.id = 'tba-bot'; bot.className = 'tba-bot'; bot.hidden = true; bot.setAttribute('aria-label', 'Help assistant');
    bot.innerHTML =
      '<div class="tba-bot-head"><span>Help assistant</span><button type="button" aria-label="Close the help assistant">✕</button></div>' +
      '<div class="tba-bot-log" id="tba-bot-log" role="log" aria-live="polite"></div>' +
      '<form class="tba-bot-form" id="tba-bot-form"><input type="text" id="tba-bot-input" maxlength="200" placeholder="Ask how something works…" aria-label="Your question" autocomplete="off"><button type="submit" class="tba-fbtn primary">Ask</button></form>';
    document.body.appendChild(bot); document.body.appendChild(fab);
    var log = bot.querySelector('#tba-bot-log'), input = bot.querySelector('#tba-bot-input'), started = false;

    function add(cls, html) { var d = document.createElement('div'); d.className = 'tba-bot-msg ' + cls; d.innerHTML = html; log.appendChild(d); log.scrollTop = log.scrollHeight; return d; }
    function chips(list) {
      var wrap = document.createElement('div'); wrap.className = 'tba-chips';
      list.forEach(function (f) {
        var b = document.createElement('button'); b.type = 'button'; b.className = 'tba-chip'; b.textContent = f.q;
        b.addEventListener('click', function () { ask(f.q); });
        wrap.appendChild(b);
      });
      log.appendChild(wrap); log.scrollTop = log.scrollHeight;
    }
    function popular() { return ['How do deals work here?', 'How do I start a conversation with someone?', 'Are contracts here legally binding? Can I sign them?', 'I forgot my password'].map(function (q) { return FAQ.find(function (f) { return f.q === q; }); }).filter(Boolean); }
    function ask(q) {
      q = String(q || '').trim(); if (!q) return;
      add('me', esc(q));
      var res = tbaFaqSearch(q);
      var best = res[0];
      // Only answer when it is a real match: a word from the question's title, or two different words matching.
      if (best && best.score >= 4 && (best.inTitle || best.distinct >= 2)) {
        add('bot', '<strong>' + esc(best.f.q) + '</strong><br>' + tbaFaqHtml(best.f.a));
        var more = res.slice(1, 4).filter(function (x) { return x.score >= 3; }).map(function (x) { return x.f; });
        if (more.length) { add('bot', 'You might also want:'); chips(more); }
      } else {
        add('bot', 'I\'m not sure about that one. I can only answer questions about how THE INTROductory works. You can browse the <a href="help.html">Help page</a> or send a message to the team from the form at the bottom of it.');
        chips(popular());
        if (W.__TBA_SERVER) W.tbaApi('/api/assistant/miss', { q: q }).catch(function () {});
      }
    }
    function open() {
      bot.hidden = false; fab.setAttribute('aria-expanded', 'true'); fab.setAttribute('aria-label', 'Close the help assistant');
      if (!started) { started = true; add('bot', 'Hi! I\'m the help assistant. I can answer questions about how the site works. I\'m not a person, and I can\'t see your account or messages.'); chips(popular()); }
      input.focus();
    }
    function close() { bot.hidden = true; fab.setAttribute('aria-expanded', 'false'); fab.setAttribute('aria-label', 'Open the help assistant'); fab.focus(); }
    fab.addEventListener('click', function () { bot.hidden ? open() : close(); });
    bot.querySelector('.tba-bot-head button').addEventListener('click', close);
    bot.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
    bot.querySelector('#tba-bot-form').addEventListener('submit', function (e) { e.preventDefault(); var v = input.value; input.value = ''; ask(v); });
  }
  onReady(mountBot);
})();
