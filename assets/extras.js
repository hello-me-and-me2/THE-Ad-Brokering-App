// More everyday tools, loaded after features.js on signed-in pages:
// password helpers, review reminders, saved replies, deliverables, invoices,
// availability, past work, channel proofs, settings panels for devices / team /
// public profile / alerts, and the team-member notice.
(function () {
  'use strict';
  var W = window;
  var esc = W.tbaEsc;
  function me() { return localStorage.getItem('tba_username') || ''; }
  function onReady(fn) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn); else fn(); }
  function safe(fn, fb) { try { return fn(); } catch (e) { return fb; } }
  function readJson(key, fb) { return safe(function () { var v = JSON.parse(localStorage.getItem(key) || 'null'); return v == null ? fb : v; }, fb); }
  function uid(p) { return p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  var server = function () { return !!W.__TBA_SERVER; };

  // ======================================================== password helpers
  var COMMON = ['password', 'password1', 'password123', '12345678', '123456789', 'qwertyui', 'qwerty123', 'iloveyou', 'letmein1', 'welcome1', 'admin123', 'abc12345', 'changeme', 'p@ssw0rd', '11111111', 'sunshine', 'football', 'baseball', 'trustno1'];
  function strength(pw) {
    if (!pw) return { level: 0, text: '' };
    if (pw.length < 8) return { level: 1, text: 'Too short. Use at least 8 characters.' };
    if (COMMON.indexOf(pw.toLowerCase()) !== -1 || /^(.)\1+$/.test(pw)) return { level: 1, text: 'Too common. Pick something harder to guess.' };
    var classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter(function (r) { return r.test(pw); }).length;
    if (pw.length >= 14 || (pw.length >= 11 && classes >= 3)) return { level: 3, text: 'Strong.' };
    if (pw.length >= 10 || classes >= 3) return { level: 2, text: 'Okay. A longer password is safer.' };
    return { level: 2, text: 'Okay. Adding length or a mix of characters makes it stronger.' };
  }
  W.tbaPasswordStrength = strength;
  function enhancePassword(input) {
    if (input.getAttribute('data-tba-pw')) return;
    input.setAttribute('data-tba-pw', '1');
    var btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'tba-fbtn tba-showpw'; btn.textContent = 'Show'; btn.setAttribute('aria-pressed', 'false');
    btn.setAttribute('aria-label', 'Show password'); btn.style.cssText = 'margin:6px 0 0;padding:3px 12px;font-size:12px;';
    btn.addEventListener('click', function () {
      var shown = input.type === 'text'; input.type = shown ? 'password' : 'text';
      btn.textContent = shown ? 'Show' : 'Hide'; btn.setAttribute('aria-pressed', String(!shown)); btn.setAttribute('aria-label', shown ? 'Show password' : 'Hide password');
    });
    input.insertAdjacentElement('afterend', btn);
    if (input.getAttribute('autocomplete') === 'new-password') {
      var hint = document.createElement('div'); hint.className = 'tba-pwhint'; hint.setAttribute('aria-live', 'polite'); hint.style.cssText = 'font-size:12.5px;margin-top:4px;min-height:1.2em;opacity:.85;';
      btn.insertAdjacentElement('afterend', hint);
      input.addEventListener('input', function () {
        var s = strength(input.value); hint.textContent = s.text;
        hint.style.color = s.level === 1 ? '#d6604f' : s.level === 3 ? '#2f9e6b' : '';
      });
    }
  }
  W.tbaEnhancePasswordFields = function (root) { Array.prototype.forEach.call((root || document).querySelectorAll('input[type="password"]'), enhancePassword); };
  onReady(function () {
    W.tbaEnhancePasswordFields();
    if (W.MutationObserver) new MutationObserver(function (muts) { muts.forEach(function (m) { Array.prototype.forEach.call(m.addedNodes, function (n) { if (n.nodeType === 1) W.tbaEnhancePasswordFields(n.matches && n.matches('input[type="password"]') ? n.parentNode : n); }); }); }).observe(document.body, { childList: true, subtree: true });
  });

  // ========================================================== review reminders
  // A deal that has been agreed deserves a review from both sides, and a second nudge once it is paid.
  W.tbaGetReviewDue = function () {
    var meU = me(); if (!meU) return [];
    var out = [];
    tbaGetContracts().forEach(function (c) {
      if (c.status !== 'agreed') return;
      var targets = c.owner === meU ? c.participants : [c.owner];
      targets.forEach(function (peer) {
        if (!peer || peer.toLowerCase() === meU.toLowerCase()) return;
        if (tbaGetMyReviewForContract(c.id, peer)) return;
        var paid = c.owner === meU && safe(function () { return tbaGetContractPayment(c).status === 'paid'; }, false);
        out.push({ contractId: c.id, name: c.name, peer: peer, paid: paid });
      });
    });
    return out;
  };

  // ============================================================ saved replies
  function repliesKey() { return tbaAccountKey('tba_saved_replies'); }
  W.tbaGetSavedReplies = function () { var l = readJson(repliesKey(), []); return Array.isArray(l) ? l : []; };
  W.tbaSaveReply = function (title, text) {
    title = String(title || '').trim().slice(0, 40); text = String(text || '').trim().slice(0, 1000);
    if (!title || !text) return null;
    var l = tbaGetSavedReplies(); if (l.length >= 20) return null;
    var r = { id: uid('sr'), title: title, text: text }; l.push(r);
    localStorage.setItem(repliesKey(), JSON.stringify(l)); return r;
  };
  W.tbaDeleteReply = function (id) { localStorage.setItem(repliesKey(), JSON.stringify(tbaGetSavedReplies().filter(function (r) { return r.id !== id; }))); };
  // Puts a "Replies" button next to the chat box. Choosing one fills the box; you can also save what you've typed.
  W.tbaMountSavedReplies = function (anchorBtn, input) {
    var wrap = document.createElement('div'); wrap.className = 'tba-menu-wrap'; wrap.style.display = 'inline-block';
    var btn = document.createElement('button'); btn.type = 'button'; btn.className = 'tba-fbtn'; btn.textContent = 'Replies'; btn.setAttribute('aria-haspopup', 'true'); btn.setAttribute('aria-expanded', 'false');
    var menu = document.createElement('div'); menu.className = 'tba-menu'; menu.hidden = true; menu.style.cssText = 'bottom:calc(100% + 6px);top:auto;min-width:260px;max-width:min(340px,86vw);';
    wrap.appendChild(btn); wrap.appendChild(menu); anchorBtn.parentNode.insertBefore(wrap, anchorBtn);
    function render() {
      var list = tbaGetSavedReplies();
      menu.innerHTML = (list.length ? list.map(function (r) {
        return '<div style="display:flex;gap:4px;align-items:center;"><button type="button" class="tba-menu-item" data-use="' + esc(r.id) + '" title="' + esc(r.text.slice(0, 200)) + '"><b>' + esc(r.title) + '</b><br><span style="font-weight:400;opacity:.7;font-size:12px;">' + esc(r.text.slice(0, 60)) + (r.text.length > 60 ? '…' : '') + '</span></button><button type="button" class="tba-fbtn" data-del="' + esc(r.id) + '" aria-label="Delete saved reply ' + esc(r.title) + '" style="padding:2px 9px;">✕</button></div>';
      }).join('') : '<p style="margin:8px 10px;font-size:13px;opacity:.75;">No saved replies yet. Type a message you use often, then choose "Save what I typed".</p>') +
        '<button type="button" class="tba-menu-item" data-save="1">＋ Save what I typed</button>';
      menu.querySelectorAll('[data-use]').forEach(function (b) { b.addEventListener('click', function () { var r = tbaGetSavedReplies().find(function (x) { return x.id === b.getAttribute('data-use'); }); if (r) { input.value = r.text; input.focus(); } close(); }); });
      menu.querySelectorAll('[data-del]').forEach(function (b) { b.addEventListener('click', function () { var id = b.getAttribute('data-del'), gone = tbaGetSavedReplies().find(function (x) { return x.id === id; }); tbaUndoable({ message: 'Saved reply deleted', apply: function () { tbaDeleteReply(id); render(); }, undo: function () { if (gone) { var l = tbaGetSavedReplies(); l.push(gone); localStorage.setItem(repliesKey(), JSON.stringify(l)); render(); } } }); }); });
      menu.querySelector('[data-save]').addEventListener('click', function () {
        var text = input.value.trim(); if (!text) { tbaShowToast('Type a message first, then save it', 'error'); return; }
        var title = text.split(/\s+/).slice(0, 4).join(' ').slice(0, 40);
        var title2 = W.prompt ? W.prompt('Name this reply', title) : title;
        if (title2 === null) return;
        if (!tbaSaveReply(title2 || title, text)) { tbaShowToast('You can keep up to 20 saved replies', 'error'); return; }
        tbaShowToast('Saved', 'success'); render();
      });
    }
    function close() { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); }
    btn.addEventListener('click', function (e) { e.stopPropagation(); if (menu.hidden) render(); menu.hidden = !menu.hidden; btn.setAttribute('aria-expanded', String(!menu.hidden)); });
    document.addEventListener('click', function (e) { if (!wrap.contains(e.target)) close(); });
    menu.addEventListener('keydown', function (e) { if (e.key === 'Escape') { close(); btn.focus(); } });
  };

  // ============================================================== deliverables
  function allDeliverables() { var l = readJson('tba_deliverables', []); return Array.isArray(l) ? l : []; }
  function saveDeliverables(l) { localStorage.setItem('tba_deliverables', JSON.stringify(l)); }
  W.tbaGetDeliverables = function (contractId) { return allDeliverables().filter(function (d) { return d.contractId === contractId; }); };
  W.tbaAddDeliverable = function (contract, text) {
    text = String(text || '').trim().slice(0, 140);
    if (!text || contract.owner !== me()) return null;
    if (tbaGetDeliverables(contract.id).length >= 20) return null;
    var d = { id: uid('dl'), contractId: contract.id, owner: contract.owner, participants: contract.participants.slice(0, 8), text: text, status: 'todo', updatedBy: me(), updatedAt: new Date().toISOString() };
    var l = allDeliverables(); l.push(d); saveDeliverables(l); return d;
  };
  W.tbaSetDeliverableStatus = function (id, status) {
    if (['todo', 'delivered', 'approved'].indexOf(status) === -1) return;
    saveDeliverables(allDeliverables().map(function (d) { return d.id === id ? Object.assign({}, d, { status: status, updatedBy: me(), updatedAt: new Date().toISOString() }) : d; }));
  };
  W.tbaRemoveDeliverable = function (id) { saveDeliverables(allDeliverables().filter(function (d) { return d.id !== id; })); };
  // Returns the HTML for the checklist card of an agreed contract, and wires it. `onChange` re-renders the page.
  W.tbaDeliverablesHtml = function (contract) {
    var list = tbaGetDeliverables(contract.id), owner = contract.owner === me();
    var approved = list.filter(function (d) { return d.status === 'approved'; }).length;
    var label = { todo: 'To do', delivered: 'Delivered', approved: 'Approved' };
    return '<div class="tba-deliv" id="tba-deliv"><h3 style="margin:18px 0 6px;">Deliverables</h3>' +
      '<p style="margin:0 0 8px;font-size:13px;opacity:.75;">' + (list.length ? approved + ' of ' + list.length + ' approved. ' : '') + 'Whoever creates the work marks items delivered; the other side approves them.</p>' +
      (list.length ? '<ul style="list-style:none;padding:0;margin:0 0 10px;">' + list.map(function (d) {
        return '<li style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:8px 0;border-top:1px solid rgba(128,128,128,.2);"><span style="flex:1 1 200px;' + (d.status === 'approved' ? 'text-decoration:line-through;opacity:.65;' : '') + '">' + esc(d.text) + '</span>' +
          '<span class="tba-trust-chip' + (d.status === 'approved' ? ' good' : d.status === 'todo' ? ' muted' : '') + '">' + label[d.status] + '</span>' +
          (d.status === 'todo' ? '<button type="button" class="tba-fbtn" data-dl="delivered" data-id="' + esc(d.id) + '" style="padding:4px 12px;font-size:12px;">Mark delivered</button>' : '') +
          (d.status === 'delivered' ? '<button type="button" class="tba-fbtn primary" data-dl="approved" data-id="' + esc(d.id) + '" style="padding:4px 12px;font-size:12px;">Approve</button><button type="button" class="tba-fbtn" data-dl="todo" data-id="' + esc(d.id) + '" style="padding:4px 12px;font-size:12px;">Needs changes</button>' : '') +
          (d.status === 'approved' ? '<button type="button" class="tba-fbtn" data-dl="todo" data-id="' + esc(d.id) + '" style="padding:4px 12px;font-size:12px;">Reopen</button>' : '') +
          (owner ? '<button type="button" class="tba-fbtn" data-dl-del="' + esc(d.id) + '" aria-label="Remove ' + esc(d.text) + '" style="padding:2px 9px;">✕</button>' : '') + '</li>';
      }).join('') + '</ul>' : '<p style="font-size:13.5px;opacity:.75;">' + (owner ? 'No items yet. Add what you agreed to deliver, like "Script approved" or "Reel posted".' : 'The other side hasn\'t listed any deliverables yet.') + '</p>') +
      (owner ? '<form id="tba-deliv-form" style="display:flex;gap:8px;flex-wrap:wrap;"><input type="text" id="tba-deliv-text" maxlength="140" placeholder="Add a deliverable" aria-label="New deliverable" style="flex:1 1 220px;padding:9px 12px;border-radius:999px;border:1px solid rgba(128,128,128,.4);background:transparent;color:inherit;font:inherit;"><button type="submit" class="tba-fbtn primary">Add</button></form>' : '') + '</div>';
  };
  W.tbaWireDeliverables = function (contract, onChange) {
    var root = document.getElementById('tba-deliv'); if (!root) return;
    root.querySelectorAll('[data-dl]').forEach(function (b) { b.addEventListener('click', function () { tbaSetDeliverableStatus(b.getAttribute('data-id'), b.getAttribute('data-dl')); onChange(); }); });
    root.querySelectorAll('[data-dl-del]').forEach(function (b) { b.addEventListener('click', function () { var id = b.getAttribute('data-dl-del'), snap = allDeliverables().find(function (d) { return d.id === id; }); tbaUndoable({ message: 'Deliverable removed', apply: function () { tbaRemoveDeliverable(id); onChange(); }, undo: function () { if (snap) { var l = allDeliverables(); l.push(snap); saveDeliverables(l); onChange(); } } }); }); });
    var form = root.querySelector('#tba-deliv-form');
    if (form) form.addEventListener('submit', function (e) { e.preventDefault(); var inp = root.querySelector('#tba-deliv-text'); if (!tbaAddDeliverable(contract, inp.value)) { tbaShowToast(tbaGetDeliverables(contract.id).length >= 20 ? 'That\'s the limit of 20 items' : 'Write what is being delivered first', 'error'); return; } onChange(); });
  };

  // ================================================================== invoices
  function invoiceProfileKey() { return tbaAccountKey('tba_invoice_profile'); }
  function money(n) { return (Math.round(Number(n || 0) * 100) / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  W.tbaOpenInvoice = function (o) {
    var contract = o.contractId ? tbaGetContract(o.contractId) : null;
    var peer = o.peer || (contract && (contract.owner === me() ? contract.participants[0] : contract.owner)) || '';
    var offer = peer ? safe(function () { return tbaGetCurrentOffer(peer); }, null) : null;
    var meU = safe(function () { return tbaGetUserByUsername(me()); }, null), them = safe(function () { return tbaGetUserByUsername(peer); }, null);
    var saved = readJson(invoiceProfileKey(), {});
    var clean = function (n) { return String(n || '').replace(/^@/, ''); };
    var deliv = contract ? tbaGetDeliverables(contract.id) : [];
    var lines = [];
    if (offer && offer.amount) lines.push({ d: (contract ? contract.name + ': ' : '') + tbaOfferDeliverablesLabel(offer), a: offer.amount });
    if (!lines.length) lines.push({ d: contract ? contract.name : 'Services', a: 0 });
    var today = new Date().toISOString().slice(0, 10), num = 'INV-' + today.replace(/-/g, '') + '-1';
    var overlay = document.createElement('div'); overlay.className = 'tba-fx-overlay'; overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true'); overlay.setAttribute('aria-label', 'Invoice');
    overlay.innerHTML = '<div class="tba-fx-modal tba-sheet" style="width:min(760px,100%);"><h2>Invoice</h2>' +
      '<p class="sub">Fill in the details, then print it or save it as a PDF. Payment happens between you and the other party. THE INTROductory does not take or hold money.</p>' +
      '<div id="inv-form" style="display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));">' +
      '<label>Invoice number<input id="inv-num" type="text" maxlength="30" value="' + esc(num) + '"></label>' +
      '<label>Invoice date<input id="inv-date" type="date" value="' + today + '"></label>' +
      '<label>Payment due<select id="inv-due"><option value="0">On receipt</option><option value="7">In 7 days</option><option value="14" selected>In 14 days</option><option value="30">In 30 days</option></select></label>' +
      '<label>Currency symbol<input id="inv-cur" type="text" maxlength="3" value="' + esc(saved.cur || '$') + '"></label>' +
      '<label style="grid-column:1/-1;">From (your name or business, address, tax number if you have one)<textarea id="inv-from" maxlength="400" style="min-height:70px;">' + esc(saved.from || clean(meU ? meU.name : me())) + '</textarea></label>' +
      '<label style="grid-column:1/-1;">Bill to<textarea id="inv-to" maxlength="400" style="min-height:70px;">' + esc(clean(them ? them.name : peer)) + '</textarea></label>' +
      '</div><h3 style="margin:14px 0 6px;">Items</h3><div id="inv-lines"></div>' +
      '<button type="button" class="tba-fbtn" id="inv-add" style="margin-top:6px;">+ Add an item</button>' +
      '<label style="display:block;margin-top:12px;">How to pay you (bank details, payment link, or other instructions)<textarea id="inv-notes" maxlength="600" style="min-height:70px;">' + esc(saved.notes || '') + '</textarea></label>' +
      '<div class="tba-fx-actions"><button type="button" class="tba-fbtn" data-act="download">Download</button><button type="button" class="tba-fbtn primary" data-act="print">Print / Save as PDF</button><button type="button" class="tba-fbtn" data-act="close">Close</button></div></div>';
    document.body.appendChild(overlay);
    overlay.querySelectorAll('label').forEach(function (l) { l.style.cssText += 'display:flex;flex-direction:column;gap:4px;font-size:12.5px;font-weight:700;'; });
    overlay.querySelectorAll('input,select').forEach(function (i) { i.style.cssText += 'padding:9px 11px;border-radius:10px;border:1px solid rgba(128,128,128,.4);background:transparent;color:inherit;font:inherit;font-weight:400;'; });
    var linesEl = overlay.querySelector('#inv-lines');
    function drawLines() {
      linesEl.innerHTML = lines.map(function (l, i) {
        return '<div style="display:flex;gap:8px;margin:6px 0;"><input type="text" data-d="' + i + '" value="' + esc(l.d) + '" maxlength="140" aria-label="Item description" style="flex:1;padding:9px 11px;border-radius:10px;border:1px solid rgba(128,128,128,.4);background:transparent;color:inherit;font:inherit;"><input type="number" data-a="' + i + '" value="' + esc(l.a) + '" min="0" step="0.01" aria-label="Item amount" style="width:130px;padding:9px 11px;border-radius:10px;border:1px solid rgba(128,128,128,.4);background:transparent;color:inherit;font:inherit;"><button type="button" class="tba-fbtn" data-rm="' + i + '" aria-label="Remove item" style="padding:2px 10px;">✕</button></div>';
      }).join('');
      linesEl.querySelectorAll('[data-d]').forEach(function (e) { e.addEventListener('input', function () { lines[+e.getAttribute('data-d')].d = e.value; }); });
      linesEl.querySelectorAll('[data-a]').forEach(function (e) { e.addEventListener('input', function () { lines[+e.getAttribute('data-a')].a = e.value; }); });
      linesEl.querySelectorAll('[data-rm]').forEach(function (e) { e.addEventListener('click', function () { if (lines.length > 1) { lines.splice(+e.getAttribute('data-rm'), 1); drawLines(); } }); });
    }
    drawLines();
    if (deliv.length) lines[0].d = lines[0].d; // the agreed deliverables are listed on the sheet as a note, below
    overlay.querySelector('#inv-add').addEventListener('click', function () { if (lines.length < 12) { lines.push({ d: '', a: 0 }); drawLines(); } });
    var prev = document.activeElement;
    function close() { document.body.classList.remove('tba-printing-sheet'); document.removeEventListener('keydown', onKey, true); overlay.remove(); if (prev && prev.focus) safe(function () { prev.focus(); }); }
    function onKey(e) { if (e.key === 'Escape') { e.preventDefault(); close(); } }
    document.addEventListener('keydown', onKey, true);
    overlay.addEventListener('click', function (e) { if (e.target === overlay) close(); });
    function build() {
      var v = function (id) { return overlay.querySelector(id).value; };
      var cur = v('#inv-cur') || '$', date = v('#inv-date') || today, days = parseInt(v('#inv-due'), 10) || 0;
      var due = new Date(date + 'T12:00:00'); due.setDate(due.getDate() + days);
      var total = lines.reduce(function (s, l) { return s + (Number(l.a) || 0); }, 0);
      localStorage.setItem(invoiceProfileKey(), JSON.stringify({ from: v('#inv-from'), notes: v('#inv-notes'), cur: cur }));
      var fmt = function (d) { return new Date(d.getFullYear ? d : d + 'T12:00:00').toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }); };
      var rows = lines.filter(function (l) { return l.d || Number(l.a); }).map(function (l) { return '<tr><td>' + esc(l.d) + '</td><td style="text-align:right;">' + esc(cur) + money(l.a) + '</td></tr>'; }).join('');
      var doneNote = deliv.length ? '<p class="note"><b>Agreed deliverables:</b> ' + deliv.map(function (d) { return esc(d.text); }).join('; ') + '</p>' : '';
      return { title: 'Invoice ' + v('#inv-num'), html: '<h1>Invoice</h1><p class="meta">' + esc(v('#inv-num')) + ' &middot; ' + esc(fmt(date)) + ' &middot; ' + (days ? 'Due ' + esc(fmt(due)) : 'Due on receipt') + '</p>' +
        '<div class="two"><div><h3>From</h3><p style="white-space:pre-wrap">' + esc(v('#inv-from')) + '</p></div><div><h3>Bill to</h3><p style="white-space:pre-wrap">' + esc(v('#inv-to')) + '</p></div></div>' +
        '<table><thead><tr><th style="text-align:left;">Description</th><th style="text-align:right;">Amount</th></tr></thead><tbody>' + rows + '</tbody><tfoot><tr><td style="text-align:right;"><b>Total</b></td><td style="text-align:right;"><b>' + esc(cur) + money(total) + '</b></td></tr></tfoot></table>' + doneNote +
        (v('#inv-notes') ? '<h3>How to pay</h3><p style="white-space:pre-wrap">' + esc(v('#inv-notes')) + '</p>' : '') +
        '<p class="fine">Made with THE INTROductory. Payment is arranged between the two parties; the site does not process payments. This is not a tax document or legal advice.</p>' };
    }
    overlay.querySelector('[data-act="close"]').addEventListener('click', close);
    overlay.querySelector('[data-act="print"]').addEventListener('click', function () {
      var inv = build(); var host = document.createElement('div'); host.id = 'tba-inv-print'; host.className = 'tba-fx-overlay'; host.innerHTML = '<div class="tba-fx-modal tba-sheet tba-invoice">' + inv.html + '</div>';
      overlay.style.display = 'none'; document.body.appendChild(host); document.body.classList.add('tba-printing-sheet'); window.print();
      setTimeout(function () { host.remove(); overlay.style.display = ''; document.body.classList.remove('tba-printing-sheet'); }, 600);
    });
    overlay.querySelector('[data-act="download"]').addEventListener('click', function () {
      var inv = build();
      var html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>' + esc(inv.title) + '</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:720px;margin:40px auto;padding:0 20px;color:#1a1410}h1{margin:0}h3{margin:18px 0 4px;font-size:13px;text-transform:uppercase;letter-spacing:.06em;opacity:.7}.meta{opacity:.7;margin:4px 0 18px}.two{display:grid;grid-template-columns:1fr 1fr;gap:20px}table{width:100%;border-collapse:collapse;margin:18px 0}th,td{padding:9px 6px;border-bottom:1px solid #ddd}.fine{font-size:12px;opacity:.65;border-top:1px solid #ccc;padding-top:12px;margin-top:28px}.note{font-size:14px}</style></head><body>' + inv.html + '</body></html>';
      var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' })); a.download = 'invoice.html'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    });
    overlay.querySelector('#inv-num').focus();
  };

  // ======================================================= availability & work
  W.tbaGetAvailability = function (username) { var v = readJson(tbaAccountKey('tba_availability', username), { busy: [] }); return { busy: Array.isArray(v.busy) ? v.busy : [] }; };
  W.tbaSaveAvailability = function (a) { localStorage.setItem(tbaAccountKey('tba_availability'), JSON.stringify(a)); };
  W.tbaAvailabilityText = function (username) {
    var today = new Date().toISOString().slice(0, 10), busy = tbaGetAvailability(username).busy.filter(function (b) { return b.to >= today; }).sort(function (a, b) { return a.from < b.from ? -1 : 1; });
    if (!busy.length) return { open: true, text: 'Open for new work, no dates blocked.' };
    var cur = busy.find(function (b) { return b.from <= today && b.to >= today; });
    var fmt = function (d) { return new Date(d + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); };
    if (cur) return { open: false, text: 'Booked until ' + fmt(cur.to) + (cur.note ? ' (' + cur.note + ')' : '') + '.' };
    return { open: true, text: 'Free now. Next booked ' + fmt(busy[0].from) + ' to ' + fmt(busy[0].to) + (busy[0].note ? ' (' + busy[0].note + ')' : '') + '.' };
  };
  W.tbaGetPortfolio = function (username) { var v = readJson(tbaAccountKey('tba_portfolio', username), []); return Array.isArray(v) ? v : []; };
  W.tbaSavePortfolio = function (list) { localStorage.setItem(tbaAccountKey('tba_portfolio'), JSON.stringify(list.slice(0, 12))); };

  // =================================================================== channels
  var PLATFORM_NAMES = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', x: 'X', twitch: 'Twitch', linkedin: 'LinkedIn' };
  W.TBA_PLATFORM_NAMES = PLATFORM_NAMES;
  W.tbaGetConfirmedChannels = function (username) { return readJson('tba_social_' + String(username).toLowerCase(), []); };
  W.tbaGetMyChannelRequests = function () { return readJson('tba_my_social', []); };

  // ===================================================== team member notice
  onReady(function () {
    var u = W.__TBA_SERVER && W.__TBA_SERVER.user;
    if (!u || !u.actorName || /^(index|login|signup|influencers|businesses|terms|privacy|admin)/.test(location.pathname.split('/').pop() || 'index.html')) return;
    var bar = document.createElement('div'); bar.className = 'tba-banner'; bar.style.background = '#eaf3ff'; bar.style.color = '#10304f'; bar.style.borderColor = '#b9d4f0'; bar.setAttribute('role', 'status');
    bar.textContent = 'You are signed in as ' + u.actorName + ', a team member of @' + u.username + '. Messages you send show your name.';
    document.body.insertBefore(bar, document.body.firstChild);
  });

  // ================================================================== settings
  // Panels that only make sense with the live server. `host` is an element to add cards to.
  function card(title, innerHtml, id) { var s = document.createElement('section'); s.className = 'settings-card'; if (id) s.id = id; s.innerHTML = '<h2>' + esc(title) + '</h2>' + innerHtml; return s; }
  function ago(ms) { if (!ms) return 'never'; var m = Math.round((Date.now() - ms) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' days ago'; }

  W.tbaMountSettingsExtras = function (host) {
    if (!server()) return;
    var u = W.__TBA_SERVER.user || {}, isMember = !!u.actorName;
    var api = W.tbaApi, get = W.tbaApiGet;

    // ---- public profile
    var pubOn = readJson(tbaAccountKey('tba_public_profile'), { on: false }).on === true;
    var pub = card('Public profile', '<p class="settings-help">Turn this on to give your profile a page that anyone can open, even without an account, and that search engines can find. It shows your bio, niche, links, past work, availability and verified channels. It never shows your email or messages.</p>' +
      '<label class="settings-toggle"><input type="checkbox" id="pub-toggle"' + (pubOn ? ' checked' : '') + '><span>Make my profile public</span></label>' +
      '<p class="settings-help" id="pub-link" ' + (pubOn ? '' : 'hidden') + '>Your page: <a id="pub-url" href="/u/' + esc(me()) + '" target="_blank" rel="noopener">/u/' + esc(me()) + '</a> <button type="button" class="tba-fbtn" id="pub-copy" style="padding:3px 12px;font-size:12px;">Copy link</button></p>');
    host.appendChild(pub);
    pub.querySelector('#pub-toggle').addEventListener('change', function () {
      var on = this.checked; localStorage.setItem(tbaAccountKey('tba_public_profile'), JSON.stringify({ on: on })); pub.querySelector('#pub-link').hidden = !on; tbaShowToast(on ? 'Your profile is now public' : 'Your profile is private again', on ? 'success' : undefined);
    });
    pub.querySelector('#pub-copy').addEventListener('click', function () { var url = location.origin + '/u/' + me(); (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(function () { tbaShowToast('Link copied', 'success'); }).catch(function () { W.prompt('Copy your link', url); }); });

    // ---- alerts on this device (push)
    var key = W.__TBA_SITE && W.__TBA_SITE.pushKey;
    var supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    if (key && supported) {
      var pc = card('Alerts on this device', '<p class="settings-help">Get a pop-up when you receive a message request, a message, an offer or a connection request, even when the site is closed. Alerts never include the text of your messages.</p><label class="settings-toggle"><input type="checkbox" id="push-toggle"><span>Send me alerts on this device</span></label><p class="settings-help" id="push-msg" hidden></p>');
      host.appendChild(pc);
      var tg = pc.querySelector('#push-toggle'), pm = pc.querySelector('#push-msg');
      function note(t) { pm.textContent = t; pm.hidden = !t; }
      navigator.serviceWorker.ready.then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (s) { tg.checked = !!s && Notification.permission === 'granted'; }).catch(function () {});
      function b64uToUint8(s) { var p = '='.repeat((4 - s.length % 4) % 4), b = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(b, function (c) { return c.charCodeAt(0); }); }
      tg.addEventListener('change', function () {
        if (tg.checked) {
          note('');
          Notification.requestPermission().then(function (perm) {
            if (perm !== 'granted') { tg.checked = false; note('Your browser blocked alerts for this site. Allow notifications in the browser\'s site settings, then try again.'); return null; }
            return navigator.serviceWorker.ready.then(function (reg) { return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToUint8(key) }); }).then(function (sub) { return api('/api/push/subscribe', { subscription: sub.toJSON() }); }).then(function (r) {
              if (r && r.status !== 200) { tg.checked = false; note('Couldn\'t turn alerts on. Try again later.'); } else if (r) tbaShowToast('Alerts are on for this device', 'success');
            });
          }).catch(function () { tg.checked = false; note('Alerts aren\'t available in this browser.'); });
        } else {
          navigator.serviceWorker.ready.then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (s) { if (!s) return; var ep = s.endpoint; return s.unsubscribe().then(function () { return api('/api/push/unsubscribe', { endpoint: ep }); }); }).then(function () { tbaShowToast('Alerts are off for this device'); }).catch(function () {});
        }
      });
    }

    if (isMember) return; // teammates can't manage devices or the team

    // ---- where you're signed in
    var sc = card('Where you\'re signed in', '<div id="sess-list" class="settings-help">Loading…</div><div style="margin-top:10px;"><button type="button" class="tba-fbtn" id="sess-others">Sign out everywhere else</button></div>');
    host.appendChild(sc);
    function loadSessions() {
      get('/api/account/sessions').then(function (r) {
        if (r.status !== 200) { sc.querySelector('#sess-list').textContent = 'Couldn\'t load this list.'; return; }
        sc.querySelector('#sess-list').innerHTML = '<ul style="list-style:none;padding:0;margin:0;">' + r.json.sessions.map(function (s) {
          return '<li style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:8px 0;border-top:1px solid rgba(128,128,128,.2);"><span style="flex:1 1 220px;"><b>' + esc(s.device) + '</b>' + (s.current ? ' <span class="tba-trust-chip good">This device</span>' : '') + (s.by ? ' <span class="tba-trust-chip">' + esc(s.by) + '</span>' : '') + '<br><span style="font-size:12.5px;opacity:.7;">Last active ' + esc(ago(s.lastSeen)) + '</span></span>' +
            (s.current ? '' : '<button type="button" class="tba-fbtn" data-rev="' + esc(s.id) + '" style="padding:4px 12px;font-size:12px;">Sign out</button>') + '</li>';
        }).join('') + '</ul>';
        sc.querySelectorAll('[data-rev]').forEach(function (b) { b.addEventListener('click', function () { api('/api/account/sessions/revoke', { id: b.getAttribute('data-rev') }).then(function () { tbaShowToast('Signed out'); loadSessions(); }); }); });
      });
    }
    loadSessions();
    sc.querySelector('#sess-others').addEventListener('click', function () { api('/api/account/sessions/revoke-others', {}).then(function (r) { tbaShowToast(r.status === 200 ? 'Signed out everywhere else' : 'That didn\'t work', r.status === 200 ? 'success' : 'error'); loadSessions(); }); });

    // ---- team (business accounts)
    if (localStorage.getItem('tba_role') === 'business') {
      var tc = card('Team', '<p class="settings-help">Invite colleagues to help run this account. Each person signs in with their own email and password and acts as <b>@' + esc(me()) + '</b>. Messages they send show their name. They can\'t change your email or password, delete the account, or manage the team. You can remove anyone at any time.</p><div id="team-list" class="settings-help">Loading…</div>' +
        '<form id="team-form" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;"><input type="text" id="team-name" maxlength="60" placeholder="Their name" aria-label="Teammate name" autocomplete="off" style="flex:1 1 140px;padding:9px 12px;border-radius:999px;border:1px solid rgba(128,128,128,.4);background:transparent;color:inherit;font:inherit;"><input type="email" id="team-email" placeholder="Their email" aria-label="Teammate email" autocomplete="off" style="flex:2 1 200px;padding:9px 12px;border-radius:999px;border:1px solid rgba(128,128,128,.4);background:transparent;color:inherit;font:inherit;"><button type="submit" class="tba-fbtn primary">Send invite</button></form><p class="settings-msg" id="team-msg" hidden></p>', 'team-card');
      host.appendChild(tc);
      var tmsg = function (t, bad) { var m = tc.querySelector('#team-msg'); m.textContent = t; m.className = 'settings-msg ' + (bad ? 'bad' : 'ok'); m.hidden = !t; };
      function loadTeam() {
        get('/api/team').then(function (r) {
          if (r.status !== 200) { tc.querySelector('#team-list').textContent = ''; return; }
          var ms = r.json.members;
          tc.querySelector('#team-list').innerHTML = ms.length ? '<ul style="list-style:none;padding:0;margin:0;">' + ms.map(function (m) {
            return '<li style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:8px 0;border-top:1px solid rgba(128,128,128,.2);"><span style="flex:1 1 220px;"><b>' + esc(m.name) + '</b> <span class="tba-trust-chip ' + (m.state === 'active' ? 'good' : 'muted') + '">' + (m.state === 'active' ? 'Active' : 'Invited') + '</span><br><span style="font-size:12.5px;opacity:.7;">' + esc(m.email) + (m.lastLogin ? ' · last sign-in ' + esc(ago(m.lastLogin)) : '') + '</span></span><button type="button" class="tba-fbtn danger" data-rm="' + esc(m.id) + '" style="padding:4px 12px;font-size:12px;">Remove</button></li>';
          }).join('') + '</ul>' : 'No teammates yet (up to ' + r.json.max + ').';
          tc.querySelectorAll('[data-rm]').forEach(function (b) { b.addEventListener('click', function () { if (!W.confirm('Remove this person? They are signed out right away.')) return; api('/api/team/remove', { id: b.getAttribute('data-rm') }).then(function () { tbaShowToast('Removed'); loadTeam(); }); }); });
        });
      }
      loadTeam();
      tc.querySelector('#team-form').addEventListener('submit', function (e) {
        e.preventDefault(); tmsg('');
        api('/api/team/invite', { name: tc.querySelector('#team-name').value, email: tc.querySelector('#team-email').value }).then(function (r) {
          if (r.status === 200) { tc.querySelector('#team-name').value = ''; tc.querySelector('#team-email').value = ''; tmsg('Invite sent. If the address can be used, they\'ll get an email with a link that lasts 7 days.'); loadTeam(); }
          else tmsg(r.json && r.json.error === 'team-full' ? 'Your team is full.' : r.json && r.json.error === 'invalid-email' ? 'Enter a valid email address.' : r.json && r.json.error === 'name-required' ? 'Add their name.' : r.status === 429 ? 'Too many invites today.' : 'Couldn\'t send that invite.', true);
        });
      });
    }
  };

  // ============================================================== chat labels
  // A message sent by a teammate shows who wrote it.
  W.tbaByLabel = function (m) { return m && m.by ? '<div style="font-size:11px;opacity:.7;margin-top:2px;">— ' + esc(m.by) + '</div>' : ''; };
})();
