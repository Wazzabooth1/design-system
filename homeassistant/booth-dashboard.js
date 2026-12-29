/* Booth Homelab dashboards for Home Assistant.
   One card, custom:booth-dashboard, draws a whole view with the design system's own CSS, fonts and icons.
   It reads /local/ds/css/{tokens,components}.css as they are and re-checks them on every load, so a Design studio
   change shows up once /config/www/ds is synced. No colours in here; layout helpers are in booth-dashboard.css.
   Pages are the methods on PAGES at the bottom, picked by the card's `page` option.
   This repo is public: names of people's devices, meter numbers and private addresses go in the card's options
   (players, devices, link), not in here. */
const DS = '/local/ds', V = new URL(import.meta.url).search;
const text = f => fetch('/local/' + f, { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error(`${f}: ${r.status}`); return r.text(); });
const css = Promise.all(['ds/css/tokens.css', 'ds/css/components.css', 'booth-dashboard.css'].map(text)).then(([t, c, local]) => {
  const faces = (t.match(/@font-face\s*\{[^}]*\}/g) || []).join('\n').replace(/\.\.\/fonts/g, `${DS}/fonts`);
  if (!document.getElementById('booth-font')) document.head.append(Object.assign(document.createElement('style'), { id: 'booth-font', textContent: faces }));
  // page-level selectors, rewritten for a shadow root
  return (t.replace(/@font-face\s*\{[^}]*\}/g, '') + c)
    .replace(/@media \(prefers-color-scheme: light\) \{\s*:root:not[^{]*\{[^}]*\}\s*\}/, '')
    .replace(/:root((?:\[[^\]]*\])+)/g, ':host($1)').replace(/:root/g, ':host')
    .replace(/^\[data-category="(\w+)"\]/gm, ':host([data-category="$1"])').replace(/^body \{/m, '.app {') + '\n' + local;
});

/* ---------- small helpers ---------- */
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const cap = s => s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, ' ') : '';
const url = u => /^(https?:\/\/|\/)/.test(u || '') ? esc(u) : '';
const icon = (n, k = '') => `<svg class="icon ${k}" aria-hidden="true"><use href="${DS}/glyphs/icons.svg${V}#${n}"/></svg>`;
const badge = (t, k = '') => `<span class="badge ${k}">${esc(t)}</span>`;
const btn = (t, act, k = '', i) => `<button class="btn ${k}" data-act="${esc(JSON.stringify(act))}">${i ? icon(i, 'sm') : ''}${esc(t)}</button>`;
const head = (h, p = '', extra = '') => `<div class="page-header"><div><h1>${esc(h)}</h1>${p ? `<p>${esc(p)}</p>` : ''}</div>${extra}</div>`;
const stat = (l, v, s = '') => `<div class="stat"><div class="stat-label">${esc(l)}</div><div class="stat-value">${esc(v)}</div><div class="stat-sub">${esc(s)}</div></div>`;
const stats = (...x) => `<div class="grid-stats">${x.join('')}</div>`;
const rows = (...x) => `<div class="rows">${x.flat().join('')}</div>`;
const item = (t, right = '', { sub = '', i = '', cls = '', more = '' } = {}) => `<div class="list-item ${cls}">${i ? icon(i) : ''}<div class="grow" ${more ? `data-more="${more}" tabindex="0" role="button"` : ''}><div class="title">${esc(t)}</div>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</div>${right}</div>`;
const card = (t, b, ...body) => `<section class="card"><div class="card-header"><span class="card-title">${esc(t)}</span>${b || ''}</div>${body.join('')}</section>`;
const grid = (...c) => { const l = c.flat().filter(Boolean); return `<div class="${l.length > 3 ? 'grid-cards' : 'grid-few'}">${l.join('')}</div>`; };
const banner = (k, t) => `<div class="banner ${k}">${icon(k === 'info' ? 'info' : 'alert')}<div>${t}</div></div>`;
const empty = (i, h, p, b = '') => `<div class="card empty">${icon(i)}<h3>${esc(h)}</h3><p>${esc(p)}</p>${b}</div>`;
const when = d => {
  d = new Date(d); if (isNaN(d)) return 'Unknown';
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()), n = Math.round((day(d) - day(new Date())) / 864e5);
  const date = { '-1': 'Yesterday', 0: 'Today', 1: 'Tomorrow' }[n] || d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
  return `${date}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
};
const num = (v, u = '') => {
  v = +v; const sizes = ['B', 'kB', 'MB', 'GB', 'TB', 'PB'];
  let i = sizes.indexOf(u); if (i >= 0) while (Math.abs(v) >= 1000 && i < 5) { v /= 1000; i++; }
  if (i >= 0) u = sizes[i];
  if (u === 'GBP') return '£' + v.toFixed(2);
  if (u === 's') return v < 60 ? `${Math.round(v)} sec` : v < 5400 ? `${Math.round(v / 60)} min` : `${(v / 3600).toFixed(1)} hours`;
  return v.toLocaleString('en-GB', { maximumFractionDigits: Math.abs(v) >= 100 ? 0 : 1 }) + (u ? (u === '%' ? '' : ' ') + u : '');
};
const low = s => s.replace(/^(To|Ye)/, m => m.toLowerCase());
const COUNTS = ['devices', 'clients', 'requests', 'streams', 'episodes', 'items', 'queries', 'movies'];   // the label already says what's being counted
const isNum = s => s !== '' && s !== null && !isNaN(s);
const GOOD = ['on', 'online', 'connected', 'running', 'started', 'ok', 'active', 'idle', 'healthy', 'normal', 'disk_ok', 'disk ok'], BAD = ['error', 'failed', 'disconnected', 'problem', 'offline', 'faulty'];

/* Update the page in place, so focus, scroll, open menus and the vacuum map survive a live update. */
function morph(a, b) {
  const A = [...a.childNodes], B = [...b.childNodes];
  B.forEach((n, i) => {
    const o = A[i];
    if (!o) return a.append(n);
    if (o.nodeName !== n.nodeName) return o.replaceWith(n);
    if (n.nodeType === 3) { if (o.data !== n.data) o.data = n.data; return; }
    if (n.nodeType !== 1) return;
    for (const { name } of [...o.attributes]) if (!n.hasAttribute(name)) o.removeAttribute(name);
    for (const { name, value } of n.attributes) if (o.getAttribute(name) !== value) o.setAttribute(name, value);
    if (n.nodeName === 'INPUT') { if (n.type === 'checkbox') o.checked = n.hasAttribute('checked'); else o.value = n.getAttribute('value'); }
    if (n.nodeName !== 'SLOT') morph(o, n);
    if (n.nodeName === 'SELECT' && o.value !== n.value) o.value = n.value;
  });
  A.slice(B.length).forEach(x => x.remove());
}

class BoothDashboard extends HTMLElement {
  setConfig(c) { if (!PAGES[c.page]) throw new Error(`booth-dashboard: no page called "${c.page}"`); this._c = c; this.dataset.category = 'home'; this._data = this._data || {}; }
  getCardSize() { return 12; }
  set hass(h) {
    this._h = h; this.dataset.theme = h.themes?.darkMode === false ? 'light' : 'dark';
    if (this._map) this._map.hass = h;
    if (!this.shadowRoot) this.build(); else this.paint();
  }
  async build() {
    const r = this.attachShadow({ mode: 'open' });
    r.innerHTML = '<style></style><div class="app"><div class="content"></div></div><div class="toasts" role="status"></div><div class="tip" hidden></div>';
    try { r.querySelector('style').textContent = await css; } catch (e) { r.querySelector('.content').textContent = `Couldn't load the design system files (${e.message}).`; return; }
    this._ready = true;
    const on = (t, f) => r.addEventListener(t, f), near = (e, q) => e.target.closest(q);
    const more = e => { const m = near(e, '[data-more]'); if (m) this.more(m.dataset.more); return m; };
    on('click', e => {
      const a = near(e, 'a[href^="/"]:not([target])'), b = near(e, 'button[data-act]');
      if (a) { e.preventDefault(); history.pushState(null, '', a.getAttribute('href')); window.dispatchEvent(new CustomEvent('location-changed')); }
      else if (b) this.act(JSON.parse(b.dataset.act)); else more(e);
    });
    on('keydown', e => { if (e.key === 'Enter' && e.target.matches('[data-more]')) more(e); if (e.target.matches('.plot')) this.key(e); });
    const free = () => setTimeout(() => { this._hold = false; }, 0);
    on('input', e => { const t = e.target; if (t.type === 'range') { this._hold = true; t.style.setProperty('--v', this.pc(t) + '%'); } });
    on('pointerup', free); on('focusout', free);
    on('change', e => {
      this._hold = false; const t = e.target, d = t.dataset;
      if (d.toggle) this.act({ s: 'homeassistant.toggle', e: d.toggle });
      if (d.dim) this.act({ s: 'light.turn_on', e: d.dim, d: { brightness_pct: +t.value } });
      if (d.vol) this.act({ s: 'media_player.volume_set', e: d.vol, d: { volume_level: t.value / 100 } });
      if (d.num) this.act({ s: `${d.num.split('.')[0]}.set_value`, e: d.num, d: { value: +t.value } });
      if (d.pick) this.act({ s: `${d.pick.split('.')[0]}.select_option`, e: d.pick, d: { option: t.value } });
    });
    on('pointermove', e => { const p = near(e, '.plot'); if (p) { const b = p.getBoundingClientRect(); this.tip(p, (e.clientX - b.left) / b.width); } else this.tip(); });
    this.addEventListener('pointerleave', () => this.tip()); on('focusout', () => this.tip());
    this.paint(true);
  }
  paint(force) {
    if (!this._ready || this._hold || !this._h) return;
    const html = PAGES[this._c.page].call(this);
    if (html === this._last && !force) return;
    this._last = html;
    const t = document.createElement('template'); t.innerHTML = html;
    morph(this.shadowRoot.querySelector('.content'), t.content);
  }
  more(e) { this.dispatchEvent(new CustomEvent('hass-more-info', { detail: { entityId: e }, bubbles: true, composed: true })); }
  async act({ s, e, d = {}, ask, say, open }) {
    if (open) return this.more(open);
    if (ask && !confirm(ask)) return;
    const [a, b] = s.split('.');
    try { await this._h.callService(a, b, d, e ? { entity_id: e } : undefined); if (say) this.toast(say, 'ok'); }
    catch (x) { this.toast(`That didn't work: ${x?.message || 'Home Assistant refused it'}`, 'bad'); }
    setTimeout(() => this.paint(true), 2000);   // put a switch back if nothing really changed
  }
  toast(m, k) {
    const t = document.createElement('div'); t.className = `toast ${k}`; t.innerHTML = icon(k === 'ok' ? 'check-circle' : 'x-circle') + `<div>${esc(m)}</div>`;
    this.shadowRoot.querySelector('.toasts').append(t); setTimeout(() => t.remove(), 4000);
  }

  /* ---------- states ---------- */
  meter_() { return this._oe ??= Object.keys(this._h.states).map(e => e.match(/^sensor\.(octopus_energy_electricity_(?!.*_export_).+_)current_rate$/)?.[1]).find(Boolean); }   // found, not written down: the id has the meter number in it
  s(e) { return this._h.states[e]?.state ?? 'unavailable'; }
  at(e, k) { return this._h.states[e]?.attributes?.[k]; }
  up(e) { return !['unavailable', 'unknown'].includes(this.s(e)); }
  on(e) { return this.s(e) === 'on'; }
  n(e) { return parseFloat(this.s(e)) || 0; }
  f(e) {
    const o = this._h.states[e], s = this.s(e), dc = o?.attributes.device_class;
    if (s === 'unavailable') return 'Not available'; if (s === 'unknown') return 'Unknown';
    if (['timestamp', 'uptime', 'date'].includes(dc)) return when(s);
    if (/^\d{4}-\d\d-\d\dT/.test(s)) return when(s);
    if (isNum(s)) { const u = o.attributes.unit_of_measurement; return num(s, COUNTS.includes(u) ? '' : u); }
    return cap(this._h.formatEntityState ? this._h.formatEntityState(o) : s);
  }
  p(e) { return this.up(e) ? (this.n(e) * 100).toFixed(1) + 'p' : 'Unknown'; }
  b(e) { const s = this.s(e).toLowerCase(); return badge(this.f(e), GOOD.includes(s) ? 'ok' : BAD.includes(s) ? 'bad' : ''); }
  pc(t) { return Math.round((t.value - t.min) / (t.max - t.min) * 100); }

  /* ---------- rows ---------- */
  row(e, t, i, long) { const v = this.f(e); return long ? item(t, '', { sub: v, i, more: e }) : item(t, `<span class="val">${esc(v)}</span>`, { i, more: e }); }
  meter(e, t, sub = '') {
    const v = this.n(e), k = v >= 95 ? 'bad' : v >= 85 ? 'warn' : '';
    return `<div class="list-item"><div class="grow" data-more="${e}" tabindex="0" role="button"><div class="line"><span class="title">${esc(t)}</span><span class="val">${esc(this.f(e))}</span></div><div class="progress ${k}"><span style="width:${Math.min(100, v)}%"></span></div>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</div></div>`;
  }
  range(kind, e, v, label, min = 1, max = 100) { return `<input class="dim" type="range" style="--v:${Math.round((v - min) / (max - min) * 100)}%" min="${min}" max="${max}" value="${v}" data-${kind}="${e}" aria-label="${esc(label)}">`; }
  sw(e, l) { return this.up(e) ? `<label class="switch"><input type="checkbox" aria-label="${esc(l)}" data-toggle="${e}" ${this.on(e) || this.s(e) === 'heat' ? 'checked' : ''}><span></span></label>` : badge('Not available'); }
  tgl(e, t, i, sub) { return item(t, this.sw(e, t), { i, sub, more: e }); }
  pick(e, t) {
    const o = this.at(e, 'options') || [], s = this.s(e);
    return item(t, `<select class="select" aria-label="${esc(t)}" data-pick="${e}">${o.map(x => `<option ${x === s ? 'selected' : ''} value="${esc(x)}">${esc(x)}</option>`).join('')}</select>`);
  }
  step(e, t, v, unit, key, serv, by = 1, min, max) {
    const to = x => ({ s: serv, e, d: { [key]: Math.max(min, Math.min(max, x)) } });
    return item(t, `<div class="step">${btn('−', to(v - by), 'btn-icon btn-sm')}<b>${esc(v)}${unit}</b>${btn('+', to(v + by), 'btn-icon btn-sm')}</div>`);
  }
  go(t, label, act, sub) { return item(t, btn(label, act, 'btn-sm'), { sub }); }
  light([e, t]) {
    const on = this.on(e), gone = !this.up(e), v = Math.round((this.at(e, 'brightness') || 0) / 2.55);
    return item(t, (on && v ? this.range('dim', e, Math.max(1, v), `${t} brightness`) : '') + (gone ? '' : this.sw(e, t)), { i: 'bulb', more: e, cls: on ? 'on' : gone ? 'off-line' : '', sub: gone ? 'Not responding' : on ? (v ? `On, ${v}%` : 'On') : 'Off' });
  }
  room(t, l) { const n = l.filter(([e]) => this.on(e)).length; return card(t, badge(n ? `${n} on` : 'Off', n ? 'accent' : ''), rows(l.map(x => this.light(x)))); }

  /* ---------- charts: history comes from Home Assistant and is refreshed every five minutes ---------- */
  want(key, get) {
    const c = this._data[key];
    if (!c || Date.now() - c.at > 3e5) {
      this._data[key] = { at: Date.now(), v: c?.v };
      get().then(v => { this._data[key] = { at: Date.now(), v }; this.paint(); }).catch(() => { this._data[key] = { at: Date.now(), v: c?.v, err: true }; this.paint(); });
    }
    return this._data[key];
  }
  lines(ents, hours = 24, max) {
    const N = 96, end = Date.now(), t0 = end - hours * 36e5, w = hours * 36e5 / N, key = `h${hours}:${ents.map(x => x[0])}`;
    const c = this.want(key, async () => {
      const r = await this._h.callWS({ type: 'history/history_during_period', start_time: new Date(t0).toISOString(), end_time: new Date(end).toISOString(), entity_ids: ents.map(x => x[0]), minimal_response: true, no_attributes: true, significant_changes_only: false });
      return { t0, w, s: ents.map(([e]) => {
        const sum = Array(N).fill(0), cnt = Array(N).fill(0); let first = null;
        for (const p of r[e] || []) { const i = Math.max(0, Math.min(N - 1, Math.floor((p.lu * 1000 - t0) / w))); if (isNum(p.s)) { sum[i] += +p.s; cnt[i]++; first ??= i; } }
        let last = null; return sum.map((x, i) => cnt[i] ? last = x / cnt[i] : last);
      }) };
    });
    const unit = this.at(ents[0][0], 'unit_of_measurement') || '';
    const legend = ents.length > 1 ? `<div class="legend">${ents.map(([e, t], i) => `<span style="--c:var(--chart-${i + 1})"><i></i>${esc(t)} <b>${esc(this.f(e))}</b></span>`).join('')}</div>` : '';
    if (!c.v) return legend + (c.err ? '<div class="note">Couldn\'t load the history.</div>' : '<div class="skeleton plot-size"></div>');
    const all = c.v.s.flat().filter(x => x !== null);
    if (!all.length) return legend + '<div class="note">No history yet.</div>';
    const top = max || Math.max(...all) * 1.1 || 1;
    this._plots = { ...this._plots, [key]: { x: c.v.s[0].map((_, i) => when(c.v.t0 + (i + .5) * c.v.w)), names: ents.map(x => x[1]), s: c.v.s, unit } };
    const path = a => { let d = '', pen = 'M'; a.forEach((y, i) => { if (y === null) return; d += `${pen}${(i / (N - 1) * 1000).toFixed(1)} ${(100 - Math.min(y, top) / top * 100).toFixed(2)}`; pen = 'L'; }); return d; };
    return `${legend}<div class="plot plot-size" data-plot="${esc(key)}" tabindex="0" role="img" aria-label="${esc(ents.map(([e, t]) => `${t} now ${this.f(e)}`).join(', '))}"><svg viewBox="0 0 1000 100" preserveAspectRatio="none">${[0, 50, 100].map(y => `<line x1="0" x2="1000" y1="${y}" y2="${y}"/>`).join('')}${c.v.s.map((a, i) => `<path style="--c:var(--chart-${i + 1})" d="${path(a)}"/>`).join('')}</svg><span class="ymax">${esc(num(top, unit))}</span></div>
      <div class="axis"><span>${hours} hours ago</span><span>Now</span></div>`;
  }
  daily(e, days = 30) {
    return this.want(`d${days}:${e}`, async () => {
      const from = new Date(); from.setHours(0, 0, 0, 0); from.setDate(from.getDate() - days);
      const r = await this._h.callWS({ type: 'recorder/statistics_during_period', start_time: from.toISOString(), statistic_ids: [e], period: 'day', types: ['change'] });
      return (r[e] || []).map(x => ({ t: +new Date(x.start), v: x.change || 0 })).filter(x => x.t < new Date().setHours(0, 0, 0, 0));   // today isn't published yet
    });
  }
  total(e, days) { const d = this.daily(e); if (!d.v) return d.err ? 'Unknown' : '…'; const from = new Date().setHours(0, 0, 0, 0) - days * 864e5; return num(d.v.filter(x => x.t >= from - 36e5).reduce((a, x) => a + x.v, 0), this.at(e, 'unit_of_measurement')); }
  bars(e, name) {
    const c = this.daily(e), unit = this.at(e, 'unit_of_measurement') || '';
    if (!c.v) return c.err ? '<div class="note">Couldn\'t load the history.</div>' : '<div class="skeleton plot-size"></div>';
    if (!c.v.length) return '<div class="note">No history yet.</div>';
    const top = Math.max(...c.v.map(x => x.v)) || 1, d = t => new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }), key = 'b:' + e;
    this._plots = { ...this._plots, [key]: { x: c.v.map(x => d(x.t)), names: [name], s: [c.v.map(x => x.v)], unit, bar: true } };
    return `<div class="plot plot-size bars" data-plot="${esc(key)}" tabindex="0" role="img" aria-label="${esc(name)} per day, highest ${esc(num(top, unit))}">${c.v.map(x => `<i style="height:${Math.max(0, x.v / top * 100).toFixed(1)}%"></i>`).join('')}<span class="ymax">${esc(num(top, unit))}</span></div>
      <div class="axis"><span>${d(c.v[0].t)}</span><span>${d(c.v.at(-1).t)}</span></div>`;
  }
  tip(plot, x) {
    const t = this.shadowRoot.querySelector('.tip'), d = plot && this._plots?.[plot.dataset.plot];
    if (!d) { if (!t.hidden) t.hidden = true; return; }
    const n = d.x.length, i = Math.max(0, Math.min(n - 1, d.bar ? Math.floor(x * n) : Math.round(x * (n - 1)))); this._i = i;
    t.innerHTML = `<div class="sub">${esc(d.x[i])}</div>` + d.names.map((m, k) => `<div style="--c:var(--chart-${k + 1})"><i></i><b>${d.s[k][i] === null ? 'No data' : esc(num(d.s[k][i], d.unit))}</b> ${esc(m)}</div>`).join('');
    t.hidden = false; const b = plot.getBoundingClientRect(), px = b.left + (d.bar ? (i + .5) / n : i / (n - 1)) * b.width;
    t.style.left = Math.max(8, Math.min(innerWidth - t.offsetWidth - 8, px + 12)) + 'px'; t.style.top = b.top + 'px';
  }
  key(e) { const s = { ArrowLeft: -1, ArrowRight: 1 }[e.key], d = this._plots?.[e.target.dataset.plot]; if (!s || !d) return; e.preventDefault(); const n = d.x.length, i = Math.max(0, Math.min(n - 1, (this._i ?? n - 1) + s)); this.tip(e.target, d.bar ? (i + .5) / n : i / (n - 1)); }

  /* ---------- another card inside the page (the vacuum map draws itself) ---------- */
  embed(cfg) {
    if (!this._map && customElements.get(cfg.type.slice(7))) {
      this._map = document.createElement(cfg.type.slice(7)); this._map.slot = 'map'; this._map.style.cssText = '--ha-card-border-radius: var(--r-lg); --ha-card-border-width: 1px';   // Home Assistant squares off full-page cards
      this._map.setConfig(cfg); this._map.hass = this._h; this.append(this._map);
    } else if (!this._map) customElements.whenDefined(cfg.type.slice(7)).then(() => this.paint(true));
    return this._map ? '<section><slot name="map"></slot></section>' : '';
  }

  /* ---------- shared pieces ---------- */
  vacuum() {
    const e = 'vacuum.warrens_robovac', s = this.s(e), busy = ['cleaning', 'returning', 'paused'].includes(s), clean = o => ({ s: 'select.select_option', e: 'select.warrens_robovac_scene', d: { option: o }, say: 'Eva is on it' });
    return card('Robot vacuum', badge(`${cap(s)}, ${this.f('sensor.warrens_robovac_battery')}`, s === 'error' ? 'bad' : busy ? 'info' : this.up(e) ? 'ok' : ''),
      `<div class="btns">${busy ? btn(s === 'paused' ? 'Carry on' : 'Pause', { s: s === 'paused' ? 'vacuum.start' : 'vacuum.pause', e }) + btn('Stop', { s: 'vacuum.stop', e }) + btn('Send home', { s: 'vacuum.return_to_base', e }) : btn('Start cleaning', { s: 'vacuum.start', e }, 'btn-primary', 'play')}${btn('Find', { s: 'vacuum.locate', e })}</div>`,
      rows([['Bedroom', 'Bedroom (ID: 1788903050)'], ['Front room and kitchen', 'Front room and kitchen (ID: 1788903157)'], ['Bathroom and hallway', 'Bathroom and Hallway (ID: 1788903190)'], ['Whole home, deep clean', 'Full Home Deep Clean (ID: 1777886756)']].map(([t, o]) => this.go(t, 'Clean', clean(o))),
        item('Last clean', `<span class="val">${esc(this.f('sensor.warrens_robovac_cleaning_area'))} in ${esc(this.f('sensor.warrens_robovac_cleaning_time'))}</span>`)));
  }
  prog() { return this.up(WASH.p) ? cap(this.s(WASH.p).replace('iot_', '')) : 'Unknown'; }
  box(b) { return ['cpu_used', 'memory_used_percentage', 'disk_used_percentage'].map(k => `sensor.lxc_${b}_${k}`); }
  bar(e) { const v = this.n(e); return `<div class="cell"><div class="progress ${v >= 95 ? 'bad' : v >= 85 ? 'warn' : ''}"><span style="width:${Math.min(100, v)}%"></span></div><span>${esc(this.f(e))}</span></div>`; }
  table(l, net) {
    return `<div class="table-wrap"><table class="table num"><thead><tr><th>Name</th><th class="right">CPU</th><th class="right">Memory</th><th>Disk</th>${net ? '<th class="right wide">Network in</th><th class="right wide">Network out</th>' : ''}</tr></thead><tbody>
      ${l.map(([b, t]) => { const [c, m, d] = this.box(b), off = this.s(`binary_sensor.lxc_${b}_status`) !== 'on'; return `<tr><td data-more="binary_sensor.lxc_${b}_status" tabindex="0" role="button">${esc(t)}${off ? ' ' + badge('Stopped', 'bad') : ''}</td><td class="right">${esc(this.f(c))}</td><td class="right">${esc(this.f(m))}</td><td>${this.bar(d)}</td>${net ? ['in', 'out'].map(x => `<td class="right wide">${esc(this.f(`sensor.lxc_${b}_network_${x}`))}</td>`).join('') : ''}</tr>`; }).join('')}</tbody></table></div>`;
  }
  boxes() { return Object.values(this._h.states).filter(o => /^binary_sensor\.lxc_.+_status$/.test(o.entity_id) && ['on', 'off'].includes(o.state)).map(o => [o.entity_id.slice(18, -7), (o.attributes.friendly_name || '').replace('LXC ', '').replace(' Status', '')]).sort((a, b) => a[1].localeCompare(b[1], 'en', { sensitivity: 'base' })); }
  posters(t, e, soon) {
    const l = (this.at(e, 'data') || []).filter(x => x.title).slice(0, 8);
    const date = x => { const d = when(x.airdate).split(',')[0]; return x.number && /^S\d/.test(x.number) ? `${x.number}, ${d}` : d; };
    return `<section class="shelf"><h3>${esc(t)}</h3>${l.length ? `<div class="media-grid">${l.map(x => { const u = soon && url(x.deep_link), k = u ? 'a' : 'div'; return `<${k} class="media-tile" ${u ? `href="${u}" target="_blank" rel="noopener"` : ''}><div class="media-art">${url(x.poster) ? `<img src="${url(x.poster)}" alt="" loading="lazy">` : ''}</div><div><div class="media-title">${esc(x.title)}</div><div class="media-sub">${esc(date(x))}</div></div></${k}>`; }).join('')}</div>` : `<div class="note">${this.up(e) ? 'Nothing here right now.' : 'Not available right now.'}</div>`}</section>`;
  }
  updates([t, l]) {
    const w = l.filter(([e]) => this.on('update.' + e));
    return card(t, badge(w.length ? `${w.length} waiting` : 'Up to date', w.length ? 'info' : 'ok'), w.length ? rows(w.map(([x, name]) => {
      const e = 'update.' + x, f = this.at(e, 'supported_features') || 0, busy = this.at(e, 'in_progress'), to = this.at(e, 'latest_version') || '';
      // anything that can take a backup first opens Home Assistant's own dialog, which offers it
      const act = !(f & 1) || f & 8 ? { open: e } : { s: 'update.install', e, ask: `Update ${name} to ${to}?`, say: `Updating ${name}` };
      return item(name, busy !== undefined && busy !== false ? badge('Installing', 'info') : btn(act.open ? 'Open' : 'Update', act, 'btn-sm'), { sub: `${this.at(e, 'installed_version') || 'Unknown'} to ${to}`, more: e });
    })) : '');
  }
}

/* ---------- what's in the house ---------- */
const UPDATES = [["Unraid", [["unraid_update", "Unraid OS"], ["unraid_api_update", "Unraid API"], ["tower_container_plex_media_server_update", "Plex"], ["tower_container_iperf3_server_update", "iperf3"], ["tower_container_frigate_update", "Frigate"], ["tower_container_docker_socket_proxy_update", "Socket proxy"], ["server_tower_container_proxmox_backup_server_update", "Proxmox Backup"], ["server_tower_container_snapkiosk_update", "SnapKiosk"], ["server_tower_container_valhalla_update", "Valhalla"]]], ["Home Assistant and add-ons", [["home_assistant_core_update", "Core"], ["home_assistant_operating_system_update", "HA OS"], ["home_assistant_supervisor_update", "Supervisor"], ["home_assistant_google_drive_backup_update", "Drive Backup"], ["esphome_update", "ESPHome"], ["file_editor_update", "File editor"], ["studio_code_server_update", "Studio Code"], ["terminal_ssh_update", "Terminal, SSH"], ["samba_share_update", "Samba share"], ["matter_server_update", "Matter Server"], ["mosquitto_broker_update", "Mosquitto"], ["music_assistant_server_update", "Music Assistant"], ["home_assistant_matter_hub_update", "Matter Hub"], ["rpc_shutdown_update", "RPC Shutdown"], ["claude_code_update", "Claude Code"], ["zigbee2mqtt_update", "Zigbee2MQTT"], ["govee_to_mqtt_bridge_update", "Govee bridge"], ["grafana_alloy_update", "Grafana Alloy"]]], ["Dashboard cards", [["mushroom_update", "Mushroom"], ["card_mod_update", "card-mod"], ["button_card_update", "button-card"], ["mini_graph_card_update", "mini-graph-card"], ["layout_card_update", "layout-card"], ["apexcharts_card_update", "ApexCharts"], ["bubble_card_update", "Bubble Card"], ["html_jinja2_template_card_update", "HTML card"], ["modern_circular_gauge_update", "Circular gauge"], ["kiosk_mode_update", "Kiosk mode"], ["advanced_camera_card_update", "Camera card"], ["thermostat_dark_card_update", "Thermostat"]]], ["Integrations", [["frigate_update", "Frigate"], ["immich_update", "Immich"], ["audiobookshelf_update", "Audiobookshelf"], ["threedy_update", "Threedy"], ["speedtest_update", "Speedtest"], ["j_a_r_v_i_s_update", "J.A.R.V.I.S."], ["server_adguard_main", "AdGuard"], ["server_adguard_replica", "AdGuard replica"], ["octopus_energy_update", "Octopus Energy"], ["microsoft_365_calendar_update", "365 Calendar"], ["haier_hon_update", "Haier hOn"], ["haier_hon_update_2", "Haier hOn 2"], ["eufy_robovac_mqtt_update", "Eufy RoboVac"], ["bambu_lab_update", "Bambu Lab"], ["browser_mod_update", "Browser Mod"], ["claude_usage_update", "Claude usage"], ["local_tuya_update", "Local Tuya"], ["diorama", "Diorama"], ["unifi_insights_update", "UniFi Insights"], ["unifi_network_map_update", "UniFi map"]]], ["Network and devices", [["gateway_max", "Gateway Max"], ["uap_ac_lite", "AC Lite"], ["uap_ac_pro", "AC Pro"], ["flex_1g_tv_unit_switch", "TV unit switch"], ["flex_2_5g_computer_desk_switch", "Desk switch"], ["main_switch", "Main switch"], ["kitchen_unit_firmware_2", "TV unit lights"], ["kitchen_underkitchenwallunits_firmware", "Cabinet LEDs"], ["bedroom_lamp", "Bed lamp 1"], ["0x90395efffee29e04", "Bed lamp 2"], ["front_room_lamp", "Front lamp"], ["living_room_front_room_lamp_firmware", "Front lamp WLED"], ["front_room_light", "Front room light"], ["office_light", "Office light"], ["smart_cube", "Smart cube"], ["wall_panel_remote", "Panel remote"], ["0xe8e07efffe5afb91", "Hallway light"], ["0xa459bffffe3e7e88", "iPad charger"]]]];
const PEND = [["adguard_kids", "AdGuard kids"], ["cloudflare", "Cloudflare"], ["docker", "Docker"], ["immich", "Immich"], ["passbolt", "Passbolt"], ["pufferpanel", "PufferPanel"], ["radarr", "Radarr"], ["shoppinglist", "Shopping list"], ["sonarr", "Sonarr"], ["tailscale", "Tailscale"], ["warrdash", "WarrDash"], ["wud", "WUD"], ["acmanager", "ACManager"], ["banktracker", "BankTracker"], ["gitea", "Gitea"], ["proxadmin", "ProxAdmin"], ["tracefinity", "Tracefinity"], ["unificontroller", "UniFi Controller"], ["uptimekuma", "Uptime Kuma"], ["wayfinder", "Wayfinder"], ["websitetest", "websiteTest"]];
const KITS = [["gateway_max", "Gateway Max", 0], ["main_switch", "Main switch", 0], ["flex_1g_tv_unit_switch", "TV unit switch", 1], ["flex_2_5g_computer_desk_switch", "Computer desk switch", 0], ["uap_ac_pro", "AC Pro access point", 1], ["uap_ac_lite", "AC Lite access point", 1]];
const WASH = { p: 'sensor.washing_machine_program_name', on: 'binary_sensor.washing_machine_status' };
const BED = [['light.hallwaylight', 'Ceiling light'], ['light.bedroom_lamps', 'Lamps']], HALL = [['light.bedroom_light', 'Ceiling light']];   // the bedroom and hallway ids really are this way round
const FRONT = [['light.front_room_light', 'Ceiling light'], ['light.living_room_front_room_lamp', 'Lamp'], ['light.tvunit', 'TV unit']], KIT = [['light.kitchen_lights', 'Ceiling lights'], ['light.kitchenwall', 'Under-cabinet LEDs']];
const HEAT = 'climate.front_room_heater', MF = 'sensor.media_finder_', SC = 'sensor.speedcheck_', AM = 'sensor.server_adguard_main_', AMS = 'switch.server_adguard_main_', PVE = 'sensor.node_pve_', P2 = 'sensor.proxmox_pve2_';

const PAGES = {
  home() {
    const OE = 'sensor.' + this.meter_();
    const h = new Date().getHours(), all = [BED, HALL, FRONT, KIT].flat(), on = all.filter(([e]) => this.on(e)).length, set = this.at(HEAT, 'temperature'), heat = this.s(HEAT) === 'heat', W = 'weather.forecast_home_2';
    const bin = e => { const m = this.s(e).match(/\d+/); return m ? +m[0] : /today/i.test(this.s(e)) ? 0 : /tomorrow/i.test(this.s(e)) ? 1 : 99; };
    const b = bin('sensor.waste_collection_schedule_black_bin_refuse'), g = bin('sensor.waste_collection_schedule_green_bin_recycling'), n = Math.min(b, g), cheap = this.n(OE + 'next_rate') < this.n(OE + 'current_rate');
    const wash = this.on(WASH.on), sky = this.s(W).replace('partlycloudy', 'partly cloudy').replace(/-/g, ' ');
    return head(`Good ${h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening'}, ${(this._h.user?.name || '').split(' ')[0]}`, `${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}${this.up(W) ? `, ${this.at(W, 'temperature')} °C and ${sky}` : ''}`, on ? btn('Turn off all lights', { s: 'light.turn_off', e: all.map(x => x[0]) }) : '')
      + stats(stat('Lights on', on, `of ${all.length}`), stat('Electricity now', this.p(OE + 'current_rate'), `${this.p(OE + 'next_rate')} next${cheap ? ', cheaper' : ''}`), stat('Front room', `${this.at(HEAT, 'current_temperature') ?? '?'} °C`, heat ? `Heating to ${set} °C` : 'Heater off'),
        stat('Next bins', n === 99 ? 'Unknown' : n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : `${n} days`, n === 99 ? '' : b === g ? 'Black and green' : b < g ? 'Black bin' : 'Green bin'))
      + grid(this.room('Bedroom', BED), this.room('Front room', FRONT), this.room('Kitchen', KIT), this.room('Hallway', HALL),
        card('Front room heater', badge(heat ? 'Heating' : 'Off', heat ? 'accent' : ''), rows(this.tgl(HEAT, 'Heater', 'thermo'), set ? this.step(HEAT, 'Target', set, '°', 'temperature', 'climate.set_temperature', 1, this.at(HEAT, 'min_temp') ?? 7, this.at(HEAT, 'max_temp') ?? 35) : '', this.pick('select.front_room_heater_level', 'Power'))),
        card('Washing machine', badge(wash ? 'Washing' : 'Off', wash ? 'info' : ''), rows(item(wash ? 'Programme' : 'Last programme', '', { sub: this.prog() }), wash ? [this.row('sensor.washing_machine_remaining_time', 'Time left'), this.row('sensor.washing_machine_program_phase', 'Phase')] : [],
          this.go('White wash', 'Start', { s: 'script.turn_on', e: 'script.washer_fav_white_wash', ask: 'Start a white wash?', say: 'White wash started' }), this.go('Super saving', 'Start', { s: 'script.turn_on', e: 'script.washer_fav_eco_wash', ask: 'Start a super saving wash?', say: 'Super saving wash started' }),
          item('All wash settings', '<a class="btn btn-sm" href="/home-overview/laundry">Open</a>'))),
        this.vacuum(), this.embed({ type: 'custom:eufy-clean-card', vacuum: 'vacuum.warrens_robovac', camera: 'camera.kitchen_eufy_ae_c10_map', mode: 'rooms', title: 'Map and zones' }),
        card('Kitchen wall panel', badge(`Showing ${this.s('sensor.wallpanel_screen')}`, 'plain'), this.on('input_boolean.mirror_kiosk_restart_requested') ? banner('info', 'The panel is waiting to restart.') : '',
          rows(this.tgl('input_boolean.mirror_display', 'Screen', 'screen'), this.tgl('input_boolean.mirror_force_show', 'Keep the mirror showing', 'eye'), item('Restart the panel', btn('Restart', { s: 'script.turn_on', e: 'script.restart_wallpanel_kiosk', ask: 'Restart the wall panel?', say: 'Restarting the panel' }, 'btn-sm'), { i: 'refresh' }))));
  },
  laundry() {
    const on = this.on(WASH.on), w = 'sensor.washing_machine_', r = 'input_number.washer_rinse_iterations';
    return head('Laundry', on ? `${this.prog()}, ${this.f(w + 'remaining_time')} left` : 'The washing machine is off')
      + grid(card('Washing machine', badge(on ? 'Washing' : 'Off', on ? 'info' : ''), rows(item(on ? 'Programme' : 'Last programme', '', { sub: this.prog() }), this.row(w + 'remaining_time', 'Time left'), this.row(w + 'temperature', 'Temperature'), this.row(w + 'spin_speed', 'Spin speed'), this.row(w + 'dry_level', 'Dry level'), this.row('binary_sensor.washing_machine_remote_control', 'Remote control'))),
        card('Start a wash', '', rows(this.pick('input_select.washer_temp', 'Temperature'), this.pick('input_select.washer_spin_speed', 'Spin speed'), this.pick('input_select.washer_main_wash_time', 'Main wash time'), this.step(r, 'Rinses', this.n(r), '', 'value', 'input_number.set_value', this.at(r, 'step') || 1, this.at(r, 'min') ?? 0, this.at(r, 'max') ?? 9), this.tgl('input_boolean.washer_keep_fresh_softener', 'Keep fresh and softener')),
          `<div class="btns end">${btn('Start wash', { s: 'script.turn_on', e: 'script.washer_start_program', ask: 'Start the wash with these settings?', say: 'Wash started' }, 'btn-primary', 'play')}${btn('Stop', { s: 'script.turn_on', e: 'script.washer_stop', ask: 'Stop the wash?', say: 'Asked it to stop' }, 'btn-danger')}</div>`));
  },
  lights() {
    const rooms = [['Bedroom', [['light.bedroom_lights', 'All bedroom lights'], BED[0], ['light.bedroom_lamps', 'Both lamps'], ['light.bedroom_lamp', 'Lamp 1'], ['light.bedroom_lamp1', 'Lamp 2']]],
      ['Kitchen', [['light.kitchen_lights', 'All ceiling lights'], ['light.kitchen_kitchen1', 'Ceiling 1'], ['light.kitchen_kitchen2', 'Ceiling 2'], ['light.kitchen_kitchen3', 'Ceiling 3'], KIT[1]]], ['Front room', FRONT], ['Hallway', HALL], ['Office', [['light.office_light', 'Ceiling light'], ['light.p1s_chamber_light', '3D printer light']]]];
    const group = ['light.bedroom_lights', 'light.bedroom_lamps', 'light.kitchen_lights'], all = rooms.flatMap(r => r[1]).filter(([e]) => !group.includes(e)), on = all.filter(([e]) => this.on(e)).length;
    const count = l => l.filter(([e]) => !group.includes(e) && this.on(e)).length;
    return head('Lights', on ? `${on} of ${all.length} on` : 'Everything is off', `<div class="row">${btn('All on', { s: 'light.turn_on', e: 'all' })}${btn('All off', { s: 'light.turn_off', e: 'all' })}</div>`)
      + grid(rooms.map(([t, l]) => card(t, badge(count(l) ? `${count(l)} on` : 'Off', count(l) ? 'accent' : ''), rows(l.map(x => this.light(x))))));
  },
  kids() {
    const l = FRONT.slice(0, 2), lit = l.filter(([e]) => this.on(e) && this.at(e, 'brightness'));
    return head(`Hello ${(this._h.user?.name || '').split(' ')[0]}`, "Here's your dashboard.")
      + `<div class="tile-grid">${l.map(([e, t]) => `<button class="tile" aria-pressed="${this.on(e)}" ${this.up(e) ? '' : 'disabled'} data-act="${esc(JSON.stringify({ s: 'light.toggle', e }))}">${icon('bulb')}<span><span class="tile-name">Front room ${t.toLowerCase()}</span><br><span class="tile-state">${this.up(e) ? this.on(e) ? 'On' : 'Off' : 'Not responding'}</span></span></button>`).join('')}</div>`
      + (lit.length ? grid(card('Brightness', '', rows(lit.map(x => this.light(x))))) : '');
  },
  energy() {
    const OE = 'sensor.' + this.meter_(), OFFPEAK = `binary_sensor.${this.meter_()}off_peak`;
    const off = this.on(OFFPEAK), U = OE + 'previous_accumulative_consumption', C = OE + 'previous_accumulative_cost', t = k => { const v = this.at(OFFPEAK, k); return v ? when(v) : 'Unknown'; };
    return head('Energy', off ? `Off-peak now, until ${low(t('current_end'))}` : `Peak rate. The next cheap window starts ${low(t('next_start'))}`)
      + stats(stat('Electricity now', this.p(OE + 'current_rate'), 'per kWh'), stat('Next half hour', this.p(OE + 'next_rate'), 'per kWh'), stat('Last 7 days', this.total(C, 7), this.total(U, 7)), stat('Last 30 days', this.total(C, 30), this.total(U, 30)))
      + grid(card('Cost per day', badge('Last 30 days', 'plain'), this.bars(C, 'Cost')), card('Electricity used per day', badge('Last 30 days', 'plain'), this.bars(U, 'Used')),
        card('Last published day', '', rows(this.row(U, 'Used'), this.row(C, 'Cost'), this.row(C + '_off_peak', 'Off-peak cost'), this.row(C + '_peak', 'Peak cost'))),
        card('Cheap window', badge(off ? 'Off-peak now' : 'Peak now', off ? 'ok' : ''), rows(item('Next starts', `<span class="val">${esc(t('next_start'))}</span>`), item('Next ends', `<span class="val">${esc(t('next_end'))}</span>`), this.row(OE + 'current_standing_charge', 'Standing charge'))));
  },
  network() {
    const D = 'sensor.ugw3_download_speed_2', U = 'sensor.ugw3_upload_speed_2';
    return head('Network', `Internet ${this.s('sensor.ugw3_wan_status_2').toLowerCase()}`)
      + stats(stat('Devices online', this.f('sensor.network_clients_total'), `${this.f('sensor.network_clients_wired')} wired, ${this.f('sensor.network_clients_wifi')} on Wi-Fi`), stat('Download now', this.f(D)), stat('Upload now', this.f(U)), stat('Ads blocked', this.f(AM + 'dns_queries_blocked_ratio'), `of ${this.f(AM + 'dns_queries')} queries`))
      + grid(card('Live traffic', this.b('sensor.ugw3_wan_status_2'), this.lines([[D, 'Download'], [U, 'Upload']], 6)),
        card('Wi-Fi', '', rows(this.row('sensor.home_wlan_clients', 'Home'), this.row('sensor.iot_wlan_clients', 'IoT'), this.row('sensor.kids_wlan_clients', 'Kids'), this.row('sensor.guest_clients', 'Guest'))),
        card('Last speed test', this.b(SC + 'status'), rows(this.row(SC + 'download', 'Download'), this.row(SC + 'upload', 'Upload'), this.row(SC + 'ping', 'Ping'), this.row(SC + 'last_run', 'Tested'))),
        card('Ad blocking', '', rows(this.tgl(AMS + 'protection', 'Main protection', 'shield'), item('Kids protection', this.b('sensor.adguard_kids_protection'), { i: 'shield', more: 'sensor.adguard_kids_protection' }))));
  },
  speedtest() {
    return head('Speed test', `Last run ${low(this.f(SC + 'last_run'))}, next ${low(this.f(SC + 'next_run'))}`, this.b(SC + 'status'))
      + stats(stat('Download', this.f(SC + 'download')), stat('Upload', this.f(SC + 'upload')), stat('Ping', this.f(SC + 'ping')), stat('Jitter', this.f(SC + 'jitter')))
      + grid([['Download', [['download', 'Download']]], ['Upload', [['upload', 'Upload']]], ['Ping and jitter', [['ping', 'Ping'], ['jitter', 'Jitter']]]].map(([t, l]) => card(t, badge('Last 24 hours', 'plain'), this.lines(l.map(([k, n]) => [SC + k, n])))));
  },
  adguard() {
    const K = 'sensor.adguard_kids_dns_queries';
    return head('AdGuard', `${this.f(AM + 'dns_queries_blocked')} queries blocked on the main server`)
      + grid(card('Main', this.b(AMS + 'protection'), rows(this.tgl(AMS + 'protection', 'Protection'), this.tgl(AMS + 'filtering', 'Filtering'), this.tgl(AMS + 'safe_browsing', 'Safe browsing'), this.row(AM + 'dns_queries', 'Queries'), this.row(AM + 'dns_queries_blocked', 'Blocked'), this.row(AM + 'dns_queries_blocked_ratio', 'Block rate'), this.row(AM + 'average_processing_speed', 'Average speed'))),
        card('Kids', this.b('sensor.adguard_kids_protection'), rows(this.row(K, 'Queries'), this.row(K + '_blocked_ratio', 'Block rate'), this.tgl('switch.unifi_network_kids_internet_2', 'Kids internet'), this.tgl('switch.unifi_network_kids_adguard_dns_2', 'Kids AdGuard DNS'))),
        card('Block rate', badge('Last 24 hours', 'plain'), this.lines([[AM + 'dns_queries_blocked_ratio', 'Main'], [K + '_blocked_ratio', 'Kids']])));
  },
  tailscale() {
    if (!this.up('binary_sensor.tailscale_server_client')) return head('Tailscale') + empty('key', "Home Assistant can't sign in to Tailscale", 'Tailscale now wants an OAuth client instead of an API token. Add one in the integration and this page fills itself in.', '<a class="btn btn-primary" href="/config/integrations/integration/tailscale">Open the integration</a>');
    return head('Tailscale', 'Who can reach the house from outside') + grid((this._c.devices || []).map(([b, t]) => { const g = (d, k, n) => this._h.states[`${d}.${b}_${k}`] ? this.row(`${d}.${b}_${k}`, n) : ''; return card(t, this.b(`binary_sensor.${b}_client`), rows(g('sensor', 'ip_address', 'IP address'), g('sensor', 'last_seen', 'Last seen'), g('sensor', 'expires', 'Key expires'), g('binary_sensor', 'supports_udp', 'UDP'), g('binary_sensor', 'supports_ipv6', 'IPv6'))); }));
  },
  equipment() {
    const up = KITS.filter(([b]) => this.s(`sensor.${b}_state`) === 'connected').length;
    return head('Equipment', `${up} of ${KITS.length} connected`) + grid(KITS.map(([b, t, c]) => card(t, this.b(`sensor.${b}_state`), rows(this.meter(`sensor.${b}_cpu_utilization`, 'CPU'), this.meter(`sensor.${b}_memory_utilization`, 'Memory'), this.row(`sensor.${b}_uptime`, 'Up since'), c ? this.row(`sensor.${b}_clients`, 'Clients') : ''))));
  },
  media() {
    const S = 'sensor.sabnzbd_', lim = 'number.sabnzbd_speedlimit';
    return head('Media', `Last added to Plex: ${this.f(MF + 'last_added')}`)
      + stats(stat('Plex streams', this.f(MF + 'plex_streams'), 'playing now'), stat('Download queue', this.f(S + 'queue_count'), this.f(S + 'speed')), stat('To approve', this.f(MF + 'pending_approvals'), `${this.f(MF + 'requests_week')} requests this week`), stat('Free space', this.f(S + 'free_disk_space'), 'for downloads'))
      + [['Just added', '', ['recently_added_movies', 'recently_added_tv']], ['Coming up', 1, ['radarr_radarr_upcoming_media', 'sonarr_sonarr_upcoming_media']]].map(([t, soon, [m, tv]]) => `<h2 class="sec">${t}</h2><div class="shelves">${this.posters('Films', 'sensor.' + m, soon)}${this.posters('TV', 'sensor.' + tv, soon)}</div>`).join('')
      + '<h2 class="sec">Behind the scenes</h2>' + grid(card('Downloads', this.b(S + 'status'), this.on('binary_sensor.sabnzbd_warnings') ? banner('warn', 'SABnzbd has warnings.') : '', rows(this.row(MF + 'now_downloading', 'Now downloading', '', 1), this.row(S + 'left_to_download', 'Left'), this.row(S + 'monthly_total', 'This month'), this.row(S + 'overall_total', 'All time'), this.up(lim) ? item('Speed limit', this.range('num', lim, this.n(lim), 'Speed limit', this.at(lim, 'min') ?? 0, this.at(lim, 'max') ?? 100) + `<span class="val">${esc(this.f(lim))}</span>`) : '')),
        card('Requests', '', rows(this.row(MF + 'latest_request', 'Latest', '', 1), this.row(MF + 'requests_today', 'Today'), this.row(MF + 'failed_requests_week', 'Failed this week'), this.row(MF + 'needs_a_look', 'Needs a look'))),
        card('Plex server', this.b('sensor.tower_plex_media_server_state'), rows(this.meter('sensor.plex_media_server_tower_cpu', 'CPU'), this.row('sensor.plex_media_server_tower_ram', 'Memory'))),
        card('Sonarr', this.b('binary_sensor.lxc_sonarr_114_status'), rows(this.row('sensor.sonarr_wanted', 'Wanted'), this.row('sensor.sonarr_queue', 'Queue'))),
        `<section>${this.table([['radarr_113', 'Radarr'], ['sab_111', 'SABnzbd'], ['sonarr_114', 'Sonarr']])}</section>`);
  },
  players() {
    const live = (this._c.players || []).filter(([e]) => ['playing', 'paused', 'buffering'].includes(this.s('media_player.' + e)));
    return head('Players', live.length ? `${live.length} on the go` : 'Nothing is playing on Plex')
      + grid(live.length ? live.map(([x, t]) => { const e = 'media_player.' + x, v = this.at(e, 'volume_level'), pic = url(this.at(e, 'entity_picture')), f = this.at(e, 'supported_features') || 0, play = this.s(e) === 'playing', sub = [this.at(e, 'media_series_title') || this.at(e, 'media_artist'), this.at(e, 'media_season') && `S${this.at(e, 'media_season')}E${this.at(e, 'media_episode')}`].filter(Boolean).join(', ');
        return card(t, badge(cap(this.s(e)), play ? 'info' : ''), `<div class="now">${pic ? `<img src="${pic}" alt="">` : ''}<div><b>${esc(this.at(e, 'media_title') || 'Unknown')}</b><div class="media-sub">${esc(sub)}</div></div></div>`, `<div class="btns">${f & 16 ? btn('Back', { s: 'media_player.media_previous_track', e }) : ''}${btn(play ? 'Pause' : 'Play', { s: 'media_player.media_play_pause', e }, '', play ? 'pause' : 'play')}${f & 32 ? btn('Next', { s: 'media_player.media_next_track', e }) : ''}</div>`, f & 4 && v !== undefined ? rows(item('Volume', this.range('vol', e, Math.round(v * 100), `${t} volume`, 0, 100), { i: 'volume' })) : ''); }) : empty('play', 'Nothing is playing', "Whatever's on Plex shows up here with its controls."),
        card('Wall panel follows', badge(`Showing ${this.s('sensor.wallpanel_screen_plex')}`, 'plain'), rows([['iphone', 'iPhone'], ['ipad', 'iPad'], ['bedroom_firestick', 'Bedroom Fire Stick'], ['frontroom_firestick', 'Front room Fire Stick'], ['lg_65', 'LG 65" TV'], ['xbox', 'Xbox']].map(([k, t]) => this.tgl('input_boolean.wallpanel_plex_' + k, t, 'tv')))));
  },
  proxmox() {
    const l = this.boxes(), full = [...l].sort((a, b) => this.n(this.box(b[0])[2]) - this.n(this.box(a[0])[2])).slice(0, 6), off = l.filter(([b]) => !this.on(`binary_sensor.lxc_${b}_status`)).map(x => x[1]);
    const a = [[PVE + 'cpu_used', 'CPU'], [PVE + 'memory_used_percentage', 'Memory'], [PVE + 'disk_used_percentage', 'Disk']], b = [[P2 + 'cpu_used', 'CPU'], [P2 + 'memory_used', 'Memory'], [P2 + 'storage_vm_storage_used', 'VM storage']];
    return head('Proxmox', off.length ? `Stopped: ${off.join(', ')}` : 'Everything is running')
      + stats(stat('Containers', this.n(PVE + 'containers_running') + this.n(P2 + 'containers_running'), `${this.f(PVE + 'containers_running')} on pve, ${this.f(P2 + 'containers_running')} on pve2`), stat('Virtual machines', this.n(PVE + 'virtual_machines_running') + this.n(P2 + 'vms_running'), `${this.f(PVE + 'virtual_machines_running')} on pve, ${this.f(P2 + 'vms_running')} on pve2`), stat('Updates waiting', this.n(PVE + 'total_updates') + this.n(P2 + 'host_updates_pending'), 'on the two hosts'), stat('pve2 CPU temperature', this.f(P2 + 'cpu_temperature')))
      + grid(card('pve', this.b('binary_sensor.node_pve_status'), rows(a.map(([e, t]) => this.meter(e, t)), this.row(PVE + 'last_boot', 'Last started'), this.row(PVE + 'total_updates', 'Updates'))), card('pve2', badge(this.up(P2 + 'cpu_used') ? 'Running' : 'Not available', this.up(P2 + 'cpu_used') ? 'ok' : ''), rows(b.map(([e, t]) => this.meter(e, t)), this.row(P2 + 'host_updates_pending', 'Updates'))),
        card('pve, last 24 hours', '', this.lines(a, 24, 100)), card('pve2, last 24 hours', '', this.lines(b, 24, 100)), card('Fullest container disks', '', rows(full.map(([x, t]) => this.meter(this.box(x)[2], t)))));
  },
  containers() {
    const l = this.boxes(), up = l.filter(([b]) => this.on(`binary_sensor.lxc_${b}_status`)).length;
    return head('Containers', `${up} running, of the ${l.length} on pve that Home Assistant tracks`) + (l.length ? this.table(l, true) : empty('cube', 'No containers to show', "Home Assistant isn't getting anything from Proxmox."));
  },
  unraid() {
    const T = 'sensor.tower_', S = 'sensor.server_tower_', a = [[T + 'cpu_utilization', 'CPU'], [T + 'ram_usage', 'Memory'], [T + 'array_usage', 'Array']], par = this.on('binary_sensor.tower_parity_check_running');
    return head('Unraid', `Array ${this.f(T + 'array_state').toLowerCase()}`)
      + stats(stat('Array used', this.f(T + 'array_usage')), stat('Media free', this.f(T + 'media_free_space')), stat('CPU temperature', this.f(T + 'cpu_temperature')), stat('CPU power', this.f(T + 'cpu_power')))
      + grid(card('Tower', this.b(T + 'array_state'), rows(a.map(([e, t]) => this.meter(e, t)))), card('Last 24 hours', '', this.lines(a, 24, 100)),
        card('Disks', '', rows([['cache', 'Cache'], ['disk1', 'Disk 1'], ['disk2', 'Disk 2'], ['disk4', 'Disk 4'], ['disk5', 'Disk 5']].map(([d, t]) => this.meter(`${S}${d}_usage`, t, `${this.f(`${S}${d}_temperature`)}, ${this.f(`${S}${d}_status`).toLowerCase()}`)))),
        card('Parity', this.b(T + 'parity_status'), rows(this.row(T + 'parity_temperature', 'Temperature'), par ? this.meter(T + 'parity_check_progress', 'Check running') : this.row(T + 'parity_check', 'Last check'), this.row(T + 'parity_check_date', 'Last run'), this.row(T + 'parity_check_duration', 'Took'))),
        card('Free space', '', rows([[T + 'media', 'Media'], [T + 'appdata', 'App data'], [T + 'isos', 'ISOs'], [T + 'domains', 'VM disks'], [S + 'files', 'Files'], [S + 'pbs_backup', 'Backups']].map(([e, t]) => this.row(e + '_free_space', t)))),
        card('Docker', '', rows([['plex_media_server', 'Plex'], ['frigate', 'Frigate'], ['proxmox_backup_server', 'Backup server'], ['valhalla', 'Valhalla'], ['snapkiosk', 'SnapKiosk'], ['iperf3_server', 'iperf3']].map(([e, t]) => item(t, this.b(`${T}${e}_state`), { more: `${T}${e}_state` })))));
  },
  games() {
    return head('Game servers', 'WB Racing Server') + empty('gamepad', 'No live server details', "Home Assistant's racing server sensors have gone, so there's nothing to show here. The admin page still has everything.", '' + (url(this._c.link) ? `<a class="btn btn-primary" href="${url(this._c.link)}" target="_blank" rel="noopener">Open the admin page</a>` : ''));
  },
  updates() {
    const H = PVE + 'total_updates', list = this.at(H, 'updates_list') || [], P = 'input_select.proxmox_host_pending_packages', L = 'sensor.proxmox_lxc_updates', det = String(this.at(L, 'details') || '').split('|').map(x => x.trim()).filter(x => x.includes(':')), C = 'input_select.lxc_pending_containers';
    return head('System updates', `${this.f('sensor.total_updates_to_apply')} to apply`, btn('Check now', { s: 'script.turn_on', e: 'script.check_for_updates_now', say: 'Checking for updates' }, 'btn-primary', 'refresh'))
      + stats(stat('In total', this.f('sensor.total_updates_pending')), stat('Servers', this.f('sensor.server_updates_pending')), stat('Containers', this.f('sensor.lxc_updates_pending')), stat('Home Assistant', this.f('sensor.ha_updates_pending')))
      + grid(card('Proxmox host', badge(this.n(H) ? `${this.n(H)} waiting` : 'Up to date', this.n(H) ? 'info' : 'ok'), this.n(H) ? `<div class="scroll">${rows(list.map(x => item(x)))}</div>` + rows(this.pick(P, 'Package')) + `<div class="btns end">${btn('Update this one', { s: 'script.turn_on', e: 'script.update_selected_host_package', ask: `Update ${this.s(P)} on the Proxmox host?`, say: 'Update started' })}${btn('Update everything', { s: 'script.turn_on', e: 'script.update_proxmox_host', ask: 'Install every pending update on the Proxmox host?', say: 'Update started' })}</div>` : ''),
        card('Containers', badge(this.n(L) ? `${this.n(L)} packages` : 'Up to date', this.n(L) ? 'info' : 'ok'), rows(det.map(x => { const [t, ...v] = x.split(':'); return item(t, `<span class="val">${esc(v.join(':').trim())}</span>`); }), this.pick(C, 'Container')) + `<div class="btns end">${btn('Update this container', { s: 'script.turn_on', e: 'script.update_selected_lxc', ask: `Update ${this.s(C)}?`, say: 'Update started' })}</div>`),
        UPDATES.map(g => this.updates(g)));
  },
  inventory() {
    const S = 'sensor.homelab_updates', a = k => this.at(S, k), l = k => a(k) || [], at = a('checked_at'), old = at && Date.now() - new Date(at) > 936e5, tg = Object.entries(a('targets') || {}).sort(), ha = this.at('sensor.ha_update_list', 'updates') || [], lx = PEND.filter(([e]) => this.on('binary_sensor.lxc_update_pending_' + e)), txt = x => typeof x === 'object' ? JSON.stringify(x) : x;
    return head('Updates', `Last checked ${at ? low(when(at)) : 'never'}`)
      + (old ? banner('warn', "That's over a day ago, so the nightly check may have stopped.") : '') + (l('stopped_unexpected').length ? banner('bad', `Stopped when it shouldn't be: ${esc(l('stopped_unexpected').map(txt).join(', '))}`) : '') + (l('errors').length ? banner('warn', `Couldn't check: ${esc(l('errors').map(txt).join('; '))}`) : '')
      + stats(stat('Apt packages', a('apt_packages') ?? 'Unknown', `on ${a('checked') ?? '?'} hosts`), stat('Security fixes', a('security') ?? 'Unknown'), stat('Docker images', a('docker_updates') ?? 'Unknown'), stat('Home Assistant', this.f('sensor.ha_update_list')))
      + grid(card('Homelab', badge(tg.length ? `${tg.length} waiting` : 'Up to date', tg.length ? 'info' : 'ok'), rows(tg.map(([k, v]) => item(k, '', { sub: txt(v) })))), card('Home Assistant', badge(ha.length ? `${ha.length} waiting` : 'Up to date', ha.length ? 'info' : 'ok'), rows(ha.map(x => item(txt(x))))),
        card('Containers with updates', badge(lx.length ? `${lx.length} waiting` : 'Up to date', lx.length ? 'info' : 'ok'), rows(lx.map(x => item(x[1])))), card('Needs a restart', badge(l('reboots').length || 'None', l('reboots').length ? 'warn' : 'ok'), rows(l('reboots').map(x => item(txt(x))))));
  },
};
if (!customElements.get('booth-dashboard')) customElements.define('booth-dashboard', BoothDashboard);
