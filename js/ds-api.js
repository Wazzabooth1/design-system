/* Booth Homelab Design System: the shared "API" settings section (app-to-app keys and connections).
   Every app's Settings page has one:

     <section data-ds-api></section>
     <script src="/static/ds/js/ds-api.js" defer></script>      (after ds.js)

   It talks to the app's /api/ds/* endpoints (server/ds_api.py or server/ds-api.cjs in the design-system repo).
   If the app's API lives under a prefix, give it: <section data-ds-api="/myapp"></section>.
   Single-page apps that draw Settings later need nothing extra: a new [data-ds-api] element mounts itself
   (or call dsApiSettings(element) by hand). */
(function () {
  var BASE = (window.DS_BASE || '/static/ds').replace(/\/$/, '');
  var appsCache = null;
  function esc(s) { var d = document.createElement('div'); d.textContent = s == null ? '' : s; return d.innerHTML; }
  function icon(n, c) { return window.dsIcon ? dsIcon(n, c) : ''; }
  function toast(m, k) { if (window.dsToast) dsToast(m, k); }
  function ago(t) {
    if (!t) return 'never';
    var s = Math.max(0, Date.now() / 1000 - t);
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + ' min ago';
    if (s < 86400) return Math.floor(s / 3600) + ' h ago';
    if (s < 86400 * 30) return Math.floor(s / 86400) + ' days ago';
    return new Date(t * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function apps() {
    if (appsCache) return Promise.resolve(appsCache);
    return fetch(BASE + '/apps.json', { cache: 'no-cache' }).then(function (r) { return r.json(); })
      .then(function (d) { appsCache = d.apps || []; return appsCache; }).catch(function () { return []; });
  }

  function mount(host) {
    if (host.__dsApi) return host.__dsApi.load();
    var prefix = (host.getAttribute('data-ds-api') || '').replace(/\/$/, '');
    var here = document.documentElement.getAttribute('data-app') || '';
    var st = { keys: [], conns: [], info: null, apps: [], showRevoked: false };

    function api(method, path, body) {
      return fetch(prefix + '/api/ds' + path, {
        method: method, credentials: 'same-origin',
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok) throw new Error(j.error || ('Failed (' + r.status + ')'));
          return j;
        });
      });
    }
    function appName(id) { var a = st.apps.filter(function (x) { return x.id === id; })[0]; return a ? a.name : id; }
    function appUrl(id) { var a = st.apps.filter(function (x) { return x.id === id; })[0]; return a ? (a.api || a.url || '') : ''; }
    // ---- app picker: type a few letters to narrow the list, arrows and Enter (or a tap) to choose
    function pickerHtml(label) {
      var id = 'ds-pick-' + Math.random().toString(36).slice(2, 8);
      return '<div class="field"><label for="' + id + '">' + label + '</label><div class="combo search" data-pick>' + icon('search') +
        '<input class="input" id="' + id + '" type="text" role="combobox" aria-expanded="false" aria-autocomplete="list" aria-controls="' + id + '-l" ' +
        'autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="Type to find an app">' +
        '<input type="hidden" name="app"><div class="combo-list" id="' + id + '-l" role="listbox" hidden></div></div></div>';
    }
    // 0 = best: start of the name, start of a word, initials (mf = Media finder), anywhere in it; -1 = no match
    function rank(a, q) {
      var n = a.name.toLowerCase(), words = n.split(/[^a-z0-9]+/);
      if (!q) return 0;
      if (n.indexOf(q) === 0) return 0;
      if (words.some(function (w) { return w.indexOf(q) === 0; })) return 1;
      if (words.map(function (w) { return w.charAt(0); }).join('').indexOf(q) === 0) return 2;
      var tight = q.replace(/[^a-z0-9]/g, '');
      return n.indexOf(q) >= 0 || (tight && (words.join('').indexOf(tight) >= 0 || a.id.indexOf(tight) >= 0)) ? 3 : -1;
    }
    function picker(slot, onpick) {
      var box = slot.querySelector('[data-pick]'), inp = box.querySelector('[role=combobox]'), val = box.querySelector('[name=app]');
      var list = box.querySelector('[role=listbox]'), shown = [], at = -1, chosen = '';
      // apps that have the API first (plus Home Assistant, which calls them), then the rest; A to Z in each
      var able = function (a) { return a.api || a.id === 'homeassistant' ? 0 : 1; };
      var all = st.apps.filter(function (a) { return a.id !== here; })
        .sort(function (a, b) { return able(a) - able(b) || a.name.localeCompare(b.name); });
      function mark(i) {
        at = i;
        Array.prototype.forEach.call(list.querySelectorAll('[role=option]'), function (o, k) {
          o.setAttribute('aria-selected', k === i ? 'true' : 'false');
          if (k === i) {
            inp.setAttribute('aria-activedescendant', o.id);
            if (o.offsetTop < list.scrollTop) list.scrollTop = o.offsetTop;
            else if (o.offsetTop + o.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = o.offsetTop + o.offsetHeight - list.clientHeight;
          }
        });
        if (i < 0) inp.removeAttribute('aria-activedescendant');
      }
      function open(q) {
        q = (q || '').trim().toLowerCase();
        shown = all.map(function (a, i) { return { a: a, r: rank(a, q), i: i }; }).filter(function (x) { return x.r >= 0; })
          .sort(function (x, y) { return x.r - y.r || x.i - y.i; }).map(function (x) { return x.a; });
        list.innerHTML = shown.map(function (a, i) {
          return '<div class="combo-item" role="option" id="' + list.id + i + '" data-i="' + i + '"><span class="grow">' + esc(a.name) + '</span>' +
            (able(a) ? '<span class="combo-note">No API</span>' : '') + '</div>';
        }).join('') + (shown.length ? '' : '<div class="combo-note combo-none">No matching app</div>') +
          '<div class="combo-item combo-other" role="option" id="' + list.id + shown.length + '" data-i="' + shown.length + '"><span class="grow">Something else…</span></div>';
        list.hidden = false; inp.setAttribute('aria-expanded', 'true');
        mark(q ? 0 : -1); if (!q) list.scrollTop = 0;
      }
      function close() { list.hidden = true; inp.setAttribute('aria-expanded', 'false'); mark(-1); }
      function pick(i) {
        var a = shown[i], typed = inp.value.trim();
        chosen = a ? a.name : 'Something else';
        val.value = a ? a.id : 'other'; inp.value = chosen; close();
        onpick(val.value, a ? '' : typed);
      }
      inp.addEventListener('focus', function () { inp.select(); open(''); });
      inp.addEventListener('click', function () { if (list.hidden) open(''); });
      inp.addEventListener('input', function () { val.value = ''; chosen = ''; open(inp.value); });
      inp.addEventListener('keydown', function (e) {
        var k = e.key, n = shown.length + 1;
        if (k === 'ArrowDown' || k === 'ArrowUp') {
          e.preventDefault(); if (list.hidden) { open(''); return; }
          mark(k === 'ArrowDown' ? (at + 1) % n : (at <= 0 ? n : at) - 1);
        } else if (k === 'Enter') { e.preventDefault(); if (!list.hidden && at >= 0) pick(at); }
        else if (k === 'Escape' && !list.hidden) { e.preventDefault(); e.stopPropagation(); close(); }
      });
      inp.addEventListener('blur', function () {      // left without choosing: take the only match, else put it back as it was
        if (list.hidden) return;
        if (inp.value.trim() && !val.value && shown.length === 1) { pick(0); return; }
        close(); if (!val.value) inp.value = chosen;
      });
      list.addEventListener('mousedown', function (e) { e.preventDefault(); });   // keep the cursor in the box while tapping
      list.addEventListener('click', function (e) { var o = e.target.closest('[data-i]'); if (o) pick(+o.getAttribute('data-i')); });
      inp.focus();
    }

    function keyRow(k) {
      var badge = k.revoked ? '<span class="badge bad">Revoked</span>' :
        (k.scope === 'read' ? '<span class="badge info">Read only</span>' : '<span class="badge accent">Full access</span>');
      var sub = k.revoked ? 'Revoked ' + ago(k.revoked) + ' · ends …' + esc(k.hint) :
        'Last used ' + ago(k.last_used) + (k.last_ip ? ' from ' + esc(k.last_ip) : '') + ' · ' + (k.uses || 0) + ' calls · created ' + ago(k.created) + ' · ends …' + esc(k.hint);
      var btn = k.revoked
        ? '<button class="btn btn-ghost btn-sm" data-act="purge" data-id="' + esc(k.id) + '">' + icon('trash', 'sm') + 'Delete</button>'
        : '<button class="btn btn-danger btn-sm" data-act="revoke" data-id="' + esc(k.id) + '">Revoke</button>';
      return '<div class="list-item' + (k.revoked ? ' ds-api-dim' : '') + '">' + icon('key') +
        '<div class="grow"><div class="title">' + esc(k.name) + '</div><div class="sub">' + sub + '</div></div>' + badge + btn + '</div>';
    }
    function connRow(c) {
      var badge = c.last_error ? '<span class="badge bad">Failing</span>' : (c.last_ok ? '<span class="badge ok">Connected</span>' : '<span class="badge info">Not checked</span>');
      var sub = esc(c.url) + ' · ' + (c.last_error ? esc(c.last_error) : 'checked ' + ago(c.last_check)) +
        (c.remote && c.remote.scope === 'read' ? ' · read only' : '');
      return '<div class="list-item">' + icon('network') +
        '<div class="grow"><div class="title">' + esc(c.name || appName(c.app_id)) + '</div><div class="sub">' + sub + '</div></div>' + badge +
        '<button class="btn btn-ghost btn-sm" data-act="test" data-id="' + esc(c.id) + '">' + icon('refresh', 'sm') + 'Test</button>' +
        '<button class="btn btn-ghost btn-sm" data-act="remove" data-id="' + esc(c.id) + '">Remove</button></div>';
    }

    function render() {
      var name = (st.info && st.info.name) || 'this app';
      var live = st.keys.filter(function (k) { return !k.revoked; });
      var revoked = st.keys.filter(function (k) { return k.revoked; });
      var eps = (st.info && st.info.endpoints) || [];
      host.className = (host.className.replace(/\bds-api\b/, '') + ' ds-api stack').trim();
      host.innerHTML =
        '<div class="card">' +
          '<div class="card-header"><div><div class="card-title">' + icon('key') + ' API keys</div>' +
          '<div class="muted ds-api-lede">Keys that let other apps use ' + esc(name) + '. Revoking a key takes effect immediately.</div></div>' +
          '<button class="btn btn-sm" data-act="newkey">' + icon('plus', 'sm') + 'New key</button></div>' +
          '<div data-slot="newkey"></div>' +
          (live.length ? '<div class="list">' + live.map(keyRow).join('') + '</div>' :
            '<div class="empty ds-api-empty">' + icon('key') + '<h3>No keys yet</h3><p>Create one for each app that needs access to ' + esc(name) + '.</p></div>') +
          (revoked.length ? '<button class="btn btn-ghost btn-sm ds-api-more" data-act="togglerevoked">' + icon(st.showRevoked ? 'chevron-down' : 'chevron-right', 'sm') +
            revoked.length + ' revoked</button>' + (st.showRevoked ? '<div class="list">' + revoked.map(keyRow).join('') + '</div>' : '') : '') +
        '</div>' +
        '<div class="card">' +
          '<div class="card-header"><div><div class="card-title">' + icon('network') + ' Connected apps</div>' +
          '<div class="muted ds-api-lede">Apps ' + esc(name) + ' uses, each with a key created in that app.</div></div>' +
          '<button class="btn btn-sm" data-act="newconn">' + icon('plus', 'sm') + 'Connect an app</button></div>' +
          '<div data-slot="newconn"></div>' +
          (st.conns.length ? '<div class="list">' + st.conns.map(connRow).join('') + '</div>' :
            '<div class="empty ds-api-empty">' + icon('network') + '<h3>No connected apps</h3><p>Create a key in the other app under Settings, API, then connect it here.</p></div>') +
        '</div>' +
        '<details class="card ds-api-ref"><summary class="card-title">How to call ' + esc(name) + '</summary>' +
          '<p class="muted">Send the key with every request. Read-only keys accept GET requests only.</p>' +
          '<pre class="ds-api-code">curl -H "Authorization: Bearer bk_…" ' + esc(location.origin + prefix) + '/api/ds/info</pre>' +
          (eps.length ? '<div class="field"><label>' + eps.length + ' endpoints</label><div class="ds-api-eps">' + eps.map(function (e) {
            return '<div><span class="badge plain">' + esc(e.method) + '</span> <code>' + esc(e.path) + '</code></div>'; }).join('') + '</div></div>' : '') +
        '</details>';
    }

    function newKeyForm(slot) {
      slot.innerHTML = '<div class="ds-api-form">' +
        pickerHtml('App that will use the key') +
        '<div class="field"><label>Name</label><input class="input" name="name" placeholder="e.g. Media finder"></div>' +
        '<div class="field"><label>Access</label><select class="select input" name="scope"><option value="full">Full access</option><option value="read">Read only (GET)</option></select>' +
        '<span class="hint">Choose read only if the app only needs to look things up.</span></div>' +
        '<div class="row"><button class="btn btn-sm btn-primary" data-act="createkey">Create key</button><button class="btn btn-ghost btn-sm" data-act="cancel">Cancel</button></div></div>';
      var nm = slot.querySelector('[name=name]');
      picker(slot, function (id, typed) { if (id === 'other') { nm.value = typed; nm.focus(); } else nm.value = appName(id); });
    }
    function showToken(slot, tok, kname) {
      slot.innerHTML = '<div class="banner ok">' + icon('check-circle') + '<div class="grow stack ds-api-tight">' +
        '<div><strong>Key created for ' + esc(kname) + '.</strong> Copy it now. It is only shown once.</div>' +
        '<div class="row"><code class="ds-api-token">' + esc(tok) + '</code>' +
        '<button class="btn btn-sm" data-act="copy">Copy</button><button class="btn btn-ghost btn-sm" data-act="cancel">Done</button></div>' +
        '<div class="muted">Paste it into ' + esc(kname) + ': Settings, API, Connect an app.</div></div></div>';
      slot.querySelector('[data-act=copy]').onclick = function () {
        (navigator.clipboard ? navigator.clipboard.writeText(tok) : Promise.reject()).then(function () { toast('Key copied', 'ok'); },
          function () { var r = document.createRange(); r.selectNode(slot.querySelector('code')); getSelection().removeAllRanges(); getSelection().addRange(r); toast('Press Ctrl+C to copy', 'info'); });
      };
    }
    function newConnForm(slot) {
      slot.innerHTML = '<div class="ds-api-form">' +
        pickerHtml('App') +
        '<div class="field ds-api-hide" data-f="other"><label>App ID</label><input class="input" name="appid" placeholder="e.g. homeassistant"></div>' +
        '<div class="field"><label>Address</label><input class="input" name="url" placeholder="http://192.168.1.140:3000"><span class="hint">The app\'s address on the home network.</span></div>' +
        '<div class="field"><label>Key</label><input class="input" name="key" placeholder="bk_…" autocomplete="off" spellcheck="false">' +
        '<span class="hint">Create it in the other app under Settings, API, New key, for ' + esc((st.info && st.info.name) || 'this app') + '.</span></div>' +
        '<div class="row"><button class="btn btn-sm btn-primary" data-act="connect">Connect</button><button class="btn btn-ghost btn-sm" data-act="cancel">Cancel</button></div></div>';
      picker(slot, function (id, typed) {
        var other = slot.querySelector('[data-f=other]');
        other.classList.toggle('ds-api-hide', id !== 'other');
        if (id !== 'other') { slot.querySelector('[name=url]').value = appUrl(id); slot.querySelector('[name=key]').focus(); }
        else { slot.querySelector('[name=appid]').value = typed; slot.querySelector('[name=appid]').focus(); }
      });
    }

    function busy(btn, on) { if (btn) { btn.disabled = on; btn.classList.toggle('ds-api-busy', on); } }
    host.addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]'); if (!b || !host.contains(b)) return;
      var act = b.getAttribute('data-act'), id = b.getAttribute('data-id');
      var slotK = host.querySelector('[data-slot=newkey]'), slotC = host.querySelector('[data-slot=newconn]');
      if (act === 'newkey') { newKeyForm(slotK); slotC.innerHTML = ''; return; }
      if (act === 'newconn') { newConnForm(slotC); slotK.innerHTML = ''; return; }
      if (act === 'cancel') { b.closest('[data-slot]').innerHTML = ''; return; }
      if (act === 'togglerevoked') { st.showRevoked = !st.showRevoked; render(); return; }
      if (act === 'createkey') {
        var f = b.closest('.ds-api-form'), sel = f.querySelector('[name=app]').value;
        var body = { name: f.querySelector('[name=name]').value, scope: f.querySelector('[name=scope]').value, client_app: sel && sel !== 'other' ? sel : null };
        busy(b, true);
        return api('POST', '/keys', body).then(function (r) { st.keys.push(r.key); render(); showToken(host.querySelector('[data-slot=newkey]'), r.token, r.key.name); })
          .catch(function (err) { busy(b, false); toast(err.message, 'bad'); });
      }
      if (act === 'connect') {
        var g = b.closest('.ds-api-form'), a = g.querySelector('[name=app]').value;
        var appId = a === 'other' ? g.querySelector('[name=appid]').value.trim() : a;
        busy(b, true);
        return api('POST', '/connections', { app_id: appId, name: a === 'other' ? appId : appName(appId), url: g.querySelector('[name=url]').value, key: g.querySelector('[name=key]').value })
          .then(function (r) { var c = r.connection; toast(c.last_error ? 'Saved, but the app isn\'t responding: ' + c.last_error : 'Connected to ' + c.name, c.last_error ? 'warn' : 'ok'); return load(); })
          .catch(function (err) { busy(b, false); toast(err.message, 'bad'); });
      }
      if (act === 'revoke' || act === 'remove' || act === 'purge') {   // two taps, no browser dialog
        if (!b.dataset.sure) {
          b.dataset.sure = '1'; var was = b.innerHTML; b.textContent = act === 'revoke' ? 'Confirm revoke' : 'Confirm';
          setTimeout(function () { if (b.isConnected) { delete b.dataset.sure; b.innerHTML = was; } }, 3500); return;
        }
        busy(b, true);
        var p = act === 'remove' ? api('DELETE', '/connections/' + id) : api('DELETE', '/keys/' + id + (act === 'purge' ? '?purge=1' : ''));
        return p.then(function () { toast(act === 'revoke' ? 'Key revoked. That app no longer has access.' : act === 'purge' ? 'Key deleted' : 'Connection removed', 'ok'); return load(); })
          .catch(function (err) { busy(b, false); toast(err.message, 'bad'); });
      }
      if (act === 'test') {
        busy(b, true);
        return api('POST', '/connections/' + id + '/test').then(function (r) { toast(r.ok ? 'Connection works' : r.error, r.ok ? 'ok' : 'bad'); return load(); })
          .catch(function (err) { busy(b, false); toast(err.message, 'bad'); });
      }
    });

    function load() {
      return Promise.all([apps(), api('GET', '/info'), api('GET', '/keys'), api('GET', '/connections')]).then(function (r) {
        st.apps = r[0]; st.info = r[1]; st.keys = r[2].keys; st.conns = r[3].connections; render();
      }).catch(function (err) {
        host.innerHTML = '<div class="banner bad">' + icon('x-circle') + '<div>Couldn\'t load the API settings: ' + esc(err.message) + '</div></div>';
      });
    }
    host.innerHTML = '<div class="card"><div class="skeleton" style="height:96px"></div></div>';
    host.__dsApi = { load: load };
    return load();
  }

  window.dsApiSettings = mount;
  // Apps that redraw their Settings page every so often would wipe a half-filled form or the
  // one-time key banner, so a redrawn placeholder gets the live section moved into it instead.
  var live = {};
  function place(el) {
    if (el.__dsApi) return;
    var k = el.getAttribute('data-ds-api') || '';
    var old = live[k];
    if (old && old !== el && !old.isConnected) {
      el.replaceWith(old);
      if (!old.querySelector('[data-slot] > *')) old.__dsApi.load();   // quiet refresh unless a form is open
      return;
    }
    live[k] = el; mount(el);
  }
  function scan(root) {
    if (root.nodeType !== 1) return;
    if (root.matches('[data-ds-api]')) place(root);
    Array.prototype.forEach.call(root.querySelectorAll('[data-ds-api]'), place);
  }
  function boot() {
    scan(document.body);
    // Single-page apps that draw Settings later: any new [data-ds-api] mounts by itself.
    new MutationObserver(function (ms) { ms.forEach(function (m) { Array.prototype.forEach.call(m.addedNodes, scan); }); })
      .observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
