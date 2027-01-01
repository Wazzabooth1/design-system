/* Drawings that show a live reading (spec section 7a). No dependencies beyond ds.js. Colours come from the tokens.

     el.appendChild(dsDrawing('drive', { value: 39, min: 15, max: 55, text: '39°', level: 'ok', label: 'Disk 5, 39 °C' }));

   Drawings: 'ring' (a gauge on its own), 'drive' (a 3.5 inch hard drive whose platter is the gauge).
   value, min, max   how far round the ring goes. Leave value out (or null) for no reading: the ring stays empty.
   text              the reading in the middle. Without it, a missing value shows a dash.
   icon              a glyph in the middle instead of text, e.g. 'moon' for asleep.
   level             '' (accent), 'ok', 'warn' or 'bad'. Also show the status as a badge: colour never says it alone.
   state             'asleep' or 'empty' fades the drawing.
   label             the same thing in words, for screen readers. Always give one.
   It fills its container up to 210px wide. Draw a new one whenever the reading changes. */
(function () {
  var count = 0;
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };

  function gauge(c, r, o) {
    var round = 2 * Math.PI * r, span = (o.max == null ? 100 : o.max) - (o.min || 0);
    var part = o.value == null || !isFinite(o.value) || span <= 0 ? 0 : Math.max(0.03, Math.min(1, (o.value - (o.min || 0)) / span));
    var arc = function (cls, f) { return '<circle class="' + cls + '" cx="' + c + '" cy="' + c + '" r="' + r + '" stroke-dasharray="' + (round * 0.75 * f).toFixed(1) + ' ' + round.toFixed(1) + '" transform="rotate(135 ' + c + ' ' + c + ')"/>'; };
    return arc('ds-drawing-track', 1) + (part ? arc('ds-drawing-level', part) : '');
  }
  function middle(c, size, o) {
    if (o.icon) {
      var w = size * 1.15, use = dsIcon(o.icon).match(/href="([^"]+)"/)[1];
      return '<svg class="ds-drawing-icon" x="' + (c - w / 2) + '" y="' + (c - w / 2) + '" width="' + w + '" height="' + w + '" viewBox="0 0 24 24"><use href="' + use + '"/></svg>';
    }
    var t = o.text != null ? o.text : o.state === 'empty' ? '' : o.value == null ? '–' : o.value;
    return '<text class="ds-drawing-text" x="' + c + '" y="' + (c + size * 0.36) + '" font-size="' + size + '">' + esc(t) + '</text>';
  }

  var KINDS = {
    ring: function (o) { return { box: '0 0 204 190', body: gauge(102, 92, o) + middle(102, 46, o) }; },
    drive: function (o, id) {
      var stops = function (list) { return list.map(function (s) { return '<stop class="ds-drawing-' + s[0] + '" offset="' + s[1] + '"/>'; }).join(''); };
      var fade = function (n, list) { return '<linearGradient id="' + id + n + '" x1="0" y1="0" x2="1" y2="1">' + stops(list) + '</linearGradient>'; };
      return { box: '0 0 204 236', body:
        '<defs>' + fade('a', [['hi', 0], ['lo', 1]]) + fade('b', [['lo', 0], ['hi', 0.3], ['lo', 0.5], ['hi', 0.75], ['lo', 1]]) + '</defs>' +
        '<rect class="ds-drawing-edge" fill="url(#' + id + 'a)" x="1" y="1" width="202" height="234" rx="12"/><rect class="ds-drawing-well" x="9" y="9" width="186" height="218" rx="8"/>' +
        [[18, 18], [186, 18], [18, 218], [186, 218]].map(function (c) { return '<circle class="ds-drawing-part" cx="' + c[0] + '" cy="' + c[1] + '" r="4"/><path class="ds-drawing-line" d="M' + (c[0] - 2) + ' ' + c[1] + 'h4"/>'; }).join('') +
        '<circle class="ds-drawing-edge" fill="url(#' + id + 'b)" cx="102" cy="102" r="73"/><circle class="ds-drawing-groove" cx="102" cy="102" r="65"/><circle class="ds-drawing-groove" cx="102" cy="102" r="57"/>' +
        '<path class="ds-drawing-arm" d="M150 212L140 190L126 158L131 155L152 181L170 200Z"/><circle class="ds-drawing-arm" cx="157" cy="202" r="13"/><circle class="ds-drawing-part" cx="157" cy="202" r="5"/>' +
        '<path class="ds-drawing-line" d="M34 212H96M34 204H84M34 196H72"/><circle class="ds-drawing-hub" cx="102" cy="102" r="46"/>' + gauge(102, 82, o) + middle(102, 34, o) };
    }
  };

  window.dsDrawing = function (kind, o) {
    o = o || {};
    if (!KINDS[kind]) throw new Error('dsDrawing: no drawing called ' + kind);
    if (!o.label) console.warn('dsDrawing: give the ' + kind + ' a label');
    var d = KINDS[kind](o, 'ds-draw-' + (++count)), e = document.createElement('div');
    e.className = 'ds-drawing' + (/^(ok|warn|bad)$/.test(o.level) ? ' ' + o.level : '') + (/^(asleep|empty)$/.test(o.state) ? ' is-' + o.state : '');
    e.setAttribute('role', 'img'); e.setAttribute('aria-label', o.label || '');
    e.innerHTML = '<svg viewBox="' + d.box + '" aria-hidden="true">' + d.body + '</svg>';
    return e;
  };
})();
