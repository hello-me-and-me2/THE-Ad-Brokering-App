// The changelog shown on whatsnew.html. Newest first. Keep entries short and true.
var TBA_CHANGELOG = [
  { date: '2026-12-02', title: 'Profiles, deals and accounts', items: [
    'Public profiles: choose to share a page anyone can open (Settings), and add your past work and the dates you are busy.',
    'Prove you own a channel: add a YouTube, TikTok, Instagram, X, Twitch or LinkedIn link and a short code, and the team confirms it.',
    'Deliverables checklist on agreed contracts, and a printable invoice maker.',
    'Review reminders after a deal is agreed and again after it is paid.',
    'Saved replies in chat, and notification alerts on your phone or computer if you turn them on.',
    'Team access for business accounts, a list of where you are signed in, and a warning email when a new browser signs in.'
  ] },
  { date: '2026-12-01', title: 'Easier everyday use', items: [
    'Unread counts on Messaging and The Network, typing and Seen marks (you can turn them off), and trust details on profiles.',
    'Undo for blocking, declining and deleting; one-tap block and report from any chat.',
    'Message starters, search inside your messages and contracts, and a deal summary you can print.',
    'Add deadlines to your calendar, and a help centre with an assistant.'
  ] },
  { date: '2026-11-30', title: 'Announcements are images', items: ['Team announcements are now a single image that covers your screen the next time you open Home.'] },
  { date: '2026-11-29', title: 'Real messaging', items: ['Message requests, live chat, offers and contract drafts between real accounts. Contracts are drafts: they can not be signed here and are not legally binding.'] }
];
(function () {
  var root = document.getElementById('changelog');
  if (root) {
    root.innerHTML = TBA_CHANGELOG.map(function (c) {
      var d = new Date(c.date + 'T12:00:00');
      return '<section><h2>' + tbaEsc2(c.title) + '</h2><p style="opacity:.7;margin:0 0 6px;">' + d.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' }) + '</p><ul class="legal-list">' +
        c.items.map(function (i) { return '<li>' + tbaEsc2(i) + '</li>'; }).join('') + '</ul></section>';
    }).join('');
  }
  function tbaEsc2(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  try { if (localStorage.getItem('tba_username')) localStorage.setItem(tbaAccountKey('tba_whatsnew_seen'), TBA_CHANGELOG[0].date); } catch (e) {}
})();
