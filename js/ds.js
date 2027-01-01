/* Booth Homelab Design System: runtime helpers (no dependencies).
   Put <script src="/static/ds/js/ds.js"></script> in <head> so theme and mode apply before first paint.

   Config (optional, set before this script):
     window.DS_BASE  = '/static/ds'   where ds-sync put the system (default: worked out from this script's URL)
     window.DS_APPS  = [...]           app list override (default: fetched from DS_BASE/apps.json)

   Theme:    dsTheme.get() / .set('light'|'dark') / .toggle() / .reset()   (follows the device by default)
   Mode:     dsMode.get() / .set('tv'|'wall'|null)   also ?mode=tv or ?mode=wall in the URL (remembered)
   Toasts:   dsToast('Saved', 'ok' | 'info' | 'warn' | 'bad')
   Copy:     dsCopy(text, 'Link copied')  copies and shows the toast. Use it for every Copy button: navigator.clipboard doesn't
             exist on http:// addresses, which is most apps at home. Resolves true or false; pass false for no toast.
   Icons:    dsIcon('search', 'lg')  -> <svg> string
   Switcher: <div data-ds-switcher></div> in the top bar; mark this app with <html data-app="bookhound">.
   Top bar:  every app ends the same way: the app's own buttons, then the app switcher, then light/dark, hard right.
             ds.js enforces it: a switcher inside a wrapper is lifted out, a missing spacer or theme button is added.
   Version:  the app's version (ds/APP_VERSION, written by ds-sync) shows at the bottom of the sidebar,
             or the bottom of the page on phones. Nothing to add to the page.
             Single-page apps that render the top bar after load call dsSwitchers() once it's in the DOM.
   Settings: <div data-ds-settings> with a <section data-section="alerts"> per topic gets its index by itself (end of this file).
             dsSettings.open('alerts') opens one; so does any [data-section-go="alerts"], or ?section=alerts in the address. */
(function () {
  var root = document.documentElement;
  var me = document.currentScript && document.currentScript.src;
  var BASE = (window.DS_BASE || (me ? me.replace(/\/js\/ds\.js(\?.*)?$/, '') : '/static/ds')).replace(/\/$/, '');
  var ICONS = window.DS_ICONS !== undefined ? window.DS_ICONS : BASE + '/glyphs/icons.svg';

  function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function put(k, v) { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) {} }

  /* ---------- Theme ---------- */
  var savedTheme = get('ds-theme');
  if (savedTheme === 'light' || savedTheme === 'dark') root.setAttribute('data-theme', savedTheme);
  function currentTheme() {
    return root.getAttribute('data-theme') ||
      (window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  }
  window.dsTheme = {
    get: currentTheme,
    set: function (t) { root.setAttribute('data-theme', t); put('ds-theme', t); },
    toggle: function () { this.set(currentTheme() === 'dark' ? 'light' : 'dark'); return currentTheme(); },
    reset: function () { root.removeAttribute('data-theme'); put('ds-theme', null); }
  };

  /* ---------- Mode: tv / wall (big type, big touch targets, no hover reliance) ---------- */
  var urlMode = null;
  try { urlMode = new URLSearchParams(location.search).get('mode'); } catch (e) {}
  if (urlMode === 'tv' || urlMode === 'wall') put('ds-mode', urlMode);
  if (urlMode === 'normal') put('ds-mode', null);
  var savedMode = get('ds-mode');
  if (!root.hasAttribute('data-mode') && (savedMode === 'tv' || savedMode === 'wall')) root.setAttribute('data-mode', savedMode);
  window.dsMode = {
    get: function () { return root.getAttribute('data-mode'); },
    set: function (m) { m ? root.setAttribute('data-mode', m) : root.removeAttribute('data-mode'); put('ds-mode', m); }
  };

  /* ---------- Icons ---------- */
  window.dsIcon = function (name, cls) {
    return '<svg class="icon ' + (cls || '') + '" aria-hidden="true"><use href="' + ICONS + '#' + name + '"/></svg>';
  };

  /* ---------- Toasts ---------- */
  var GLYPH = { ok: 'check-circle', info: 'info', warn: 'alert', bad: 'x-circle' };
  window.dsToast = function (msg, kind, ms) {
    kind = kind || 'info';
    var box = document.querySelector('.toasts');
    if (!box) { box = document.createElement('div'); box.className = 'toasts'; box.setAttribute('aria-live', 'polite'); document.body.appendChild(box); }
    var t = document.createElement('div');
    t.className = 'toast ' + kind;
    t.innerHTML = dsIcon(GLYPH[kind] || 'info') + '<div></div>';
    t.lastChild.textContent = msg;
    box.appendChild(t);
    setTimeout(function () { t.style.transition = 'opacity 150ms'; t.style.opacity = '0'; setTimeout(function () { t.remove(); }, 160); }, ms || 3500);
  };

  /* ---------- Copy ---------- */
  function copyOldWay(text) {   // works on http:// too
    var was = document.activeElement, sel = window.getSelection(), kept = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
    var open = document.querySelectorAll('dialog[open]');   // everything outside an open dialog can't be selected
    var host = (was && was.closest && was.closest('dialog[open]')) || open[open.length - 1] || document.body;
    var t = document.createElement('textarea'), ok = false;
    t.value = text;
    t.setAttribute('readonly', ''); t.setAttribute('aria-hidden', 'true');
    t.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;padding:0;border:0;opacity:0;font-size:16px';
    host.appendChild(t);
    t.focus({ preventScroll: true }); t.select(); t.setSelectionRange(0, text.length);
    try { ok = document.execCommand('copy'); } catch (e) {}
    t.remove();
    if (kept) { sel.removeAllRanges(); sel.addRange(kept); }
    if (was && was.focus) was.focus({ preventScroll: true });
    return ok;
  }
  window.dsCopy = function (text, msg) {
    text = String(text == null ? '' : text);
    var modern = window.isSecureContext && navigator.clipboard && navigator.clipboard.writeText;
    var done = modern ? navigator.clipboard.writeText(text).then(function () { return true; }, function () { return copyOldWay(text); })
      : Promise.resolve(copyOldWay(text));
    return done.then(function (ok) {
      if (msg !== false) dsToast(ok ? msg || 'Copied' : "Couldn't copy. Select the text and copy it yourself.", ok ? 'ok' : 'bad');
      return ok;
    });
  };

  /* ---------- App switcher ---------- */
  function esc(s) { var d = document.createElement('div'); d.textContent = s == null ? '' : s; return d.innerHTML; }

  function renderSwitcher(host, data) {
    var here = root.getAttribute('data-app');
    var cats = data.categories || [];
    var apps = data.apps || [];
    var id = 'ds-switcher-' + Math.random().toString(36).slice(2, 7);
    var groups = cats.map(function (c) {
      var list = apps.filter(function (a) { return a.category === c.id; });
      if (!list.length) return '';
      return '<div class="switcher-group"><div class="switcher-cat" style="--c:var(--cat-' + c.id + ')">' + esc(c.name) + '</div>' +
        '<div class="switcher-apps">' + list.map(function (a) {
          return '<a class="switcher-app" href="' + esc(a.url) + '"' + (a.id === here ? ' aria-current="page"' : '') +
            ' style="--c:var(--cat-' + a.category + ')"><span class="switcher-glyph">' + dsIcon(a.icon || 'grid') + '</span>' +
            '<span>' + esc(a.name) + '</span></a>';
        }).join('') + '</div></div>';
    }).join('');
    host.classList.add('switcher');
    host.innerHTML =
      '<button class="btn btn-ghost btn-icon" type="button" aria-label="All apps" aria-expanded="false" aria-controls="' + id + '">' + dsIcon('grid') + '</button>' +
      '<div class="switcher-panel" id="' + id + '" hidden><div class="switcher-head"><strong>Apps</strong>' +
      '<button class="btn btn-ghost btn-sm btn-icon" type="button" aria-label="Close">' + dsIcon('x', 'sm') + '</button></div>' +
      '<div class="switcher-body">' + groups + '</div></div>';
    var btn = host.firstChild, panel = host.lastChild;
    function open(v) { panel.hidden = !v; btn.setAttribute('aria-expanded', v); }
    btn.addEventListener('click', function (e) { e.stopPropagation(); open(panel.hidden); });
    panel.querySelector('.switcher-head button').addEventListener('click', function () { open(false); btn.focus(); });
    document.addEventListener('click', function (e) { if (!host.contains(e.target)) open(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !panel.hidden) { open(false); btn.focus(); } });
  }

  // ---------- Shared layout (set in the Design studio, stored as --ds-* in tokens.css) ----------
  // Moves the common controls (app switcher, Settings) to the same place in every app.
  // Safe to run again (the studio preview does): everything is put back first.
  var LAYOUT = { switcher: ['top-right', 'top-left', 'sidebar', 'off'], settings: ['menu', 'sidebar-bottom'],
    'settings-mobile': ['bottom-bar', 'top-right'], 'theme-toggle': ['show', 'hide'], 'nav-labels': ['show', 'hide'],
    nav: ['sidebar', 'rail', 'tabs'], width: ['full', 'centred'], panel: ['right', 'left', 'below'] };
  var appsData = null;
  function layoutValue(k) {
    var v = getComputedStyle(root).getPropertyValue('--ds-' + k).trim().replace(/["']/g, '');
    return LAYOUT[k].indexOf(v) >= 0 ? v : LAYOUT[k][0];
  }
  function isSettings(a) { return /settings/i.test(a.getAttribute('href') || '') || a.getAttribute('data-nav') === 'settings'; }
  function move(el, parent, before) {
    if (!el.__dsHome) el.__dsHome = { p: el.parentNode, n: el.nextSibling };
    el.setAttribute('data-ds-moved', ''); parent.insertBefore(el, before || null);
  }
  // The top bar's right-hand end is the same in every app: switcher, then light/dark (components.css sets the order).
  var TOGGLE = '[data-ds-theme-toggle], [aria-label="Switch theme"], [onclick*="dsTheme"]';
  function finishTopbar(top, host, cfg) {
    var toggle = top.querySelector(TOGGLE);
    if (toggle && toggle.parentNode !== top) move(toggle, top);
    if (!toggle) {
      toggle = document.createElement('button'); toggle.type = 'button';
      toggle.className = 'btn btn-ghost btn-icon ds-clone'; toggle.setAttribute('data-ds-theme-toggle', '');
      toggle.setAttribute('aria-label', 'Switch theme'); toggle.innerHTML = dsIcon('moon');
      toggle.addEventListener('click', function () { dsTheme.toggle(); });
      top.appendChild(toggle);
    }
    var kids = [].slice.call(top.children);
    if (!kids.some(function (el) { return el.classList.contains('spacer'); })) {
      // straight after the title (and the switcher, if that's on the left): everything else goes right
      var title = kids.filter(function (el) { return el !== host || cfg.switcher !== 'top-left'; })[0];
      var sp = document.createElement('div'); sp.className = 'spacer ds-clone';
      top.insertBefore(sp, title ? title.nextSibling : null);
    }
  }
  function readLayout() {
    var cfg = {};
    Object.keys(LAYOUT).forEach(function (k) { cfg[k] = layoutValue(k); });
    if (cfg.nav === 'tabs' && cfg.switcher === 'sidebar') cfg.switcher = 'top-right';   // no bottom of the sidebar to sit in
    Object.keys(cfg).forEach(function (k) { root.setAttribute('data-layout-' + k, cfg[k]); });
    return cfg;
  }
  // Rail: the words are hidden, so each link's name becomes its tooltip (put back if the layout changes)
  function railTips(side, on) {
    if (!side) return;
    side.querySelectorAll('.nav-link').forEach(function (a) {
      if (on && !a.title) { a.title = a.textContent.replace(/\s+/g, ' ').trim(); a.setAttribute('data-ds-tip', ''); }
      else if (!on && a.hasAttribute('data-ds-tip')) { a.removeAttribute('title'); a.removeAttribute('data-ds-tip'); }
    });
  }
  function applyLayout() {
    var cfg = readLayout();
    railTips(document.querySelector('.sidebar'), cfg.nav === 'rail');
    document.querySelectorAll('[data-ds-moved]').forEach(function (el) {
      var h = el.__dsHome; el.removeAttribute('data-ds-moved');
      if (h && h.p) h.p.insertBefore(el, h.n && h.n.parentNode === h.p ? h.n : null);
    });
    document.querySelectorAll('.ds-clone').forEach(function (el) { el.remove(); });
    var side = document.querySelector('.sidebar'), top = document.querySelector('.topbar');
    var foot = null;
    function footer() {
      if (!foot && side) { foot = document.createElement('div'); foot.className = 'sidebar-foot ds-clone'; side.appendChild(foot); }
      return foot;
    }
    if (side && cfg.settings === 'sidebar-bottom') {
      var link = [].filter.call(side.querySelectorAll('a.nav-link'), isSettings)[0];
      if (link) move(link, footer());
    }
    var host = top && top.querySelector('[data-ds-switcher]:not(.ds-clone)');
    if (host && cfg.switcher === 'top-left') move(host, top, top.firstChild);
    else if (host && host.parentNode !== top) move(host, top);
    if (top) finishTopbar(top, host, cfg);
    if (host && cfg.switcher === 'sidebar' && side) {
      var c = document.createElement('div'); c.setAttribute('data-ds-switcher', ''); c.className = 'ds-clone ds-side-switcher';
      footer().appendChild(c); if (appsData) renderSwitcher(c, appsData);
    }
    var bl = [].filter.call(document.querySelectorAll('.bottom-nav a'), isSettings)[0];
    if (bl) bl.classList.add('ds-settings-link');
    if (top && bl && cfg['settings-mobile'] === 'top-right') {
      var g = document.createElement('a'); g.href = bl.getAttribute('href'); g.className = 'btn btn-ghost btn-icon ds-clone ds-gear';
      g.setAttribute('aria-label', 'Settings'); if (bl.getAttribute('data-nav')) g.setAttribute('data-nav', bl.getAttribute('data-nav'));
      if (bl.getAttribute('onclick')) g.setAttribute('onclick', bl.getAttribute('onclick'));
      g.innerHTML = dsIcon('settings'); top.appendChild(g);
    }
  }
  window.dsLayout = applyLayout;

  /* ---------- Design studio drafts: try unpublished changes in this app, in this tab only ----------
     The studio opens the app with #ds-draft=<base64url JSON {v: {name: value}, l: {name: value}}>; v = everything, l = light mode.
     Only design tokens with plain values are accepted. Kept for the tab until "Stop" or the tab closes. */
  function readDraft() {
    var m = /[#&]ds-draft=([\w-]+)/.exec(location.hash), raw = null;
    try {
      if (m) {
        raw = atob(m[1].replace(/-/g, '+').replace(/_/g, '/'));
        history.replaceState(history.state, '', location.pathname + location.search);
        sessionStorage.setItem('ds-draft', raw);
      } else raw = sessionStorage.getItem('ds-draft');
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function draftVars(o) {
    return Object.keys(o || {}).filter(function (k) {
      return /^[a-z][a-z0-9-]{0,30}$/.test(k) && /^[#\w\s.,%()\/"*-]{1,200}$/.test(o[k]) && !/url|expression|\/\*/i.test(o[k]);
    }).map(function (k) { return '--' + k + ':' + o[k]; }).join(';');
  }
  var draft = readDraft();
  if (draft) {
    var ds = document.createElement('style'); ds.id = 'ds-draft';
    var light = draftVars(draft.l);
    ds.textContent = ':root:root:root:root{' + draftVars(draft.v) + '}' +
      (light ? ':root:root:root:root[data-theme="light"]{' + light + '}@media (prefers-color-scheme: light){:root:root:root:root:not([data-theme="dark"]){' + light + '}}' : '');
    (document.head || root).appendChild(ds);
  }
  function draftBar() {
    if (!draft || document.querySelector('.ds-draft-bar')) return;
    var b = document.createElement('div'); b.className = 'ds-draft-bar'; b.setAttribute('role', 'status');
    b.innerHTML = '<span>Design draft preview, in this tab only</span><button class="btn btn-sm" type="button">Stop</button>';
    b.lastChild.addEventListener('click', function () { try { sessionStorage.removeItem('ds-draft'); } catch (e) {} location.reload(); });
    document.body.appendChild(b);
  }
  // Set the layout before the page is drawn, so an icon rail doesn't flash up as a full sidebar first
  try { readLayout(); } catch (e) {}

  /* ---------- App version (ds/APP_VERSION from ds-sync): foot of the sidebar, foot of the page on phones ---------- */
  var verData = null, verAsked = false;
  function verDate(s) {
    var d = new Date(s + 'T12:00:00');
    return isNaN(d) ? s : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function renderVersion() {
    document.querySelectorAll('.ds-version').forEach(function (el) { el.remove(); });
    if (!verData || !verData.date) return;
    var v = verData.version || verData.build;
    var label = (v ? 'v' + v + ' · ' : 'Updated ') + verDate(verData.date);
    var tip = [verData.build && 'Build ' + verData.build + (verData.commit ? ' (' + verData.commit + ')' : ''), verData.ds && 'Design system ' + verData.ds].filter(Boolean).join(' · ');
    function make(where) {
      var el = document.createElement('div'); el.className = 'ds-version ds-version-' + where;
      el.textContent = label; if (tip) el.title = tip; return el;
    }
    var side = document.querySelector('.sidebar');
    if (side) { var foot = side.querySelector('.sidebar-foot'); (foot || side).appendChild(make(foot ? 'foot' : 'side')); }
    var page = document.querySelector('.content') || document.querySelector('main') || document.body;
    page.appendChild(make(side ? 'page' : 'page always'));
  }
  function initVersion() {
    if (verAsked) return renderVersion();
    verAsked = true;
    fetch(BASE + '/APP_VERSION?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) { verData = d; renderVersion(); }).catch(function () {});
  }

  function initSwitchers() {
    var hosts = document.querySelectorAll('[data-ds-switcher]');
    if (!hosts.length) return;
    var go = function (data) { appsData = data; hosts.forEach(function (h) { renderSwitcher(h, data); }); };
    if (window.DS_APPS) return go(Array.isArray(window.DS_APPS) ? { categories: [], apps: window.DS_APPS } : window.DS_APPS);
    fetch(BASE + '/apps.json', { cache: 'no-cache' }).then(function (r) { return r.json(); }).then(go)
      .catch(function () { hosts.forEach(function (h) { h.hidden = true; }); });
  }
  function boot() { try { applyLayout(); draftBar(); } catch (e) {} initSwitchers(); try { initVersion(); } catch (e) {} }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
  // Apps that draw the top bar themselves (React, Vue) call this after mounting it.
  window.dsSwitchers = boot;

  window.DS_BASE = BASE;
})();

/* ---------- Settings page: an index of sections, one open at a time (spec 6a) ----------
   <div data-ds-settings>
     <section data-section="alerts"> … </section>                                       the usual ones name themselves
     <section data-section="plex" data-title="Plex" data-icon="film" data-sub="Address and token"> … </section>
   </div>
   data-flag="Not set up" on a section puts that word beside it in the index. A hidden section leaves the index.
   Pages drawn or redrawn later need no call: the open section is remembered. */
(function () {
  var USUAL = {
    alerts: ['Alerts', 'bell', 'Notifications sent to your phone'],
    ai: ['AI keys', 'star', 'Keys used to call Claude'],
    connections: ['Connections', 'network', 'Services this app uses'],
    people: ['People', 'users', 'Who can sign in'],
    account: ['Account', 'user', 'Password and sign-out'],
    api: ['API', 'key', 'Access for your other apps']
  };
  var NARROW = 700, cur = null, store = 'ds-section:' + (document.documentElement.getAttribute('data-app') || '');
  try { cur = new URLSearchParams(location.search).get('section') || sessionStorage.getItem(store); } catch (e) {}
  var asked = false;   // someone chose a section on purpose: on a phone, only then is one opened
  try { asked = !!new URLSearchParams(location.search).get('section'); } catch (e) {}

  function info(s) {
    var u = USUAL[s.getAttribute('data-section')] || [];
    return { key: s.getAttribute('data-section'), title: s.getAttribute('data-title') || u[0] || s.getAttribute('data-section'),
      icon: s.getAttribute('data-icon') || u[1] || 'settings', sub: s.getAttribute('data-sub') || u[2] || '', flag: s.getAttribute('data-flag') };
  }
  function sections(box) { return [].filter.call(box.children, function (el) { return el.hasAttribute('data-section'); }); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; }
  function put(e, name, on) { if (e.hasAttribute(name) !== on) { if (on) e.setAttribute(name, ''); else e.removeAttribute(name); } }

  function draw(box) {
    var all = sections(box).filter(function (s) { return !s.hidden; }), ui = box.__dsSet;
    if (!all.length) return;
    var open = all.filter(function (s) { return s.getAttribute('data-section') === cur; })[0];
    put(document.documentElement, 'data-in-settings', [].some.call(document.querySelectorAll('[data-ds-settings]'), function (b) { return b.clientWidth > 0; }));
    put(box, 'data-narrow', box.clientWidth > 0 && box.clientWidth < NARROW);
    put(box, 'data-open', !!(open && asked));
    open = open || all[0];
    sections(box).forEach(function (s) { s.classList.toggle('is-open', s === open); });
    var sig = JSON.stringify(all.map(info)) + '|' + open.getAttribute('data-section');
    if (ui.sig === sig) return;
    ui.sig = sig;
    var was = document.activeElement && ui.nav.contains(document.activeElement) && document.activeElement.getAttribute('data-section-go');
    ui.nav.textContent = '';
    all.forEach(function (s) {
      var i = info(s), b = el('button'), t = el('span', 'grow', i.title);
      b.type = 'button'; b.setAttribute('data-section-go', i.key);
      if (s === open) b.setAttribute('aria-current', 'true');
      b.innerHTML = dsIcon(i.icon);
      if (i.sub) t.appendChild(el('span', 'sub', i.sub));
      b.appendChild(t);
      if (i.flag) b.appendChild(el('span', 'badge warn', i.flag));
      b.insertAdjacentHTML('beforeend', dsIcon('chevron-right', 'sm go'));
      ui.nav.appendChild(b);
      if (was === i.key) b.focus({ preventScroll: true });
    });
    var o = info(open);
    ui.title.textContent = o.title; ui.sub.textContent = o.sub; ui.sub.hidden = !o.sub;
  }
  function mount(box) {
    if (box.__dsSet) return;
    var ui = box.__dsSet = { nav: el('nav', 'settings-index'), head: el('div', 'settings-head'), title: el('h2'), sub: el('p') };
    ui.nav.setAttribute('aria-label', 'Settings sections'); ui.title.tabIndex = -1;
    var back = el('button', 'btn btn-ghost btn-icon'); back.type = 'button'; back.setAttribute('aria-label', 'All settings'); back.innerHTML = dsIcon('chevron-left');
    back.addEventListener('click', function () {
      if (history.state && history.state.dsSection) return history.back();
      asked = false; all(true);
    });
    var words = el('div'); words.appendChild(ui.title); words.appendChild(ui.sub);
    ui.head.appendChild(back); ui.head.appendChild(words);
    box.insertBefore(ui.head, box.firstChild); box.insertBefore(ui.nav, ui.head);
    // a link to something inside a section (#about) opens that section
    var h = /^#[\w-]+$/.test(location.hash) && location.hash.slice(1), at = h && document.getElementById(h);
    var hit = sections(box).filter(function (s) { return s.getAttribute('data-section') === h || (at && s.contains(at)); })[0];
    if (hit) { cur = hit.getAttribute('data-section'); asked = true; }
    draw(box);
    new MutationObserver(function () { draw(box); }).observe(box, { childList: true, attributes: true, subtree: true, attributeFilter: ['hidden', 'data-flag', 'data-title', 'data-sub'] });
    if (window.ResizeObserver) new ResizeObserver(function () { draw(box); }).observe(box);
  }
  function all(scroll) {
    [].forEach.call(document.querySelectorAll('[data-ds-settings]'), function (box) {
      if (!box.__dsSet) return;
      draw(box);
      if (scroll && box.getBoundingClientRect().top < 0) box.scrollIntoView();
    });
  }
  function open(key) {
    var box = document.querySelector('[data-ds-settings]'), inside = asked && history.state && history.state.dsSection;
    cur = key; asked = true;
    try { sessionStorage.setItem(store, key); } catch (e) {}
    if (box && box.hasAttribute('data-narrow') && !inside) {   // so the phone's own Back returns to the list
      var st = {}, k; for (k in history.state || {}) st[k] = history.state[k];
      st.dsSection = key; history.pushState(st, '');
    }
    all(true);
    if (box && box.__dsSet && box.hasAttribute('data-narrow')) box.__dsSet.title.focus({ preventScroll: true });
  }
  window.dsSettings = { open: open, current: function () { return cur; } };
  document.addEventListener('click', function (e) {
    var go = e.target.closest && e.target.closest('[data-section-go]');
    if (go) { e.preventDefault(); return open(go.getAttribute('data-section-go')); }
    var a = e.target.closest && e.target.closest('a[href*="settings"], [data-nav="settings"], .ds-gear');   // the menu's own Settings link: back to the list
    if (a && !a.closest('[data-ds-settings]')) { asked = false; all(); }
  }, true);
  window.addEventListener('popstate', function (e) {
    var k = e.state && e.state.dsSection;
    asked = !!k; if (k) cur = k;
    all(true);
  });
  function scan(n) {
    if (n.nodeType !== 1) return;
    if (n.hasAttribute('data-ds-settings')) mount(n);
    [].forEach.call(n.querySelectorAll('[data-ds-settings]'), mount);
  }
  function boot() {
    scan(document.body);
    new MutationObserver(function (ms) { ms.forEach(function (m) { [].forEach.call(m.addedNodes, scan); }); }).observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
