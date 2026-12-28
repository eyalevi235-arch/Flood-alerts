/* Deck: overview first, then swipeable cards. South and Judean Desert come before north streams. */
(function () {
  'use strict';
  if (document.documentElement.getAttribute('data-layout') !== 'deck') return;

  var SOUTH = /מדבר יהודה|ים המלח|ערבה|נגב|דרום/;
  var index = 0;
  var cards = [];
  var builtKey = '';
  var drag = null;

  var root = document.createElement('section');
  root.id = 'preview-deck';
  root.setAttribute('aria-labelledby', 'deck-title');

  var head = document.createElement('div');
  head.className = 'deck-head';
  var title = document.createElement('h2');
  title.id = 'deck-title';
  title.textContent = 'מה קורה עכשיו';
  var overview = document.createElement('div');
  overview.className = 'deck-overview';
  overview.id = 'deck-overview';
  head.appendChild(title);
  head.appendChild(overview);

  var stage = document.createElement('div');
  stage.className = 'deck-stage';
  var track = document.createElement('div');
  track.className = 'deck-track';
  track.id = 'deck-track';
  track.setAttribute('tabindex', '0');
  track.setAttribute('aria-label', 'כרטיסי מצב');
  stage.appendChild(track);

  var pager = document.createElement('div');
  pager.className = 'deck-pager';
  var prev = document.createElement('button');
  prev.type = 'button';
  prev.className = 'deck-step';
  prev.id = 'deck-prev';
  prev.textContent = 'הקודם';
  var count = document.createElement('p');
  count.className = 'deck-count';
  count.id = 'deck-count';
  var next = document.createElement('button');
  next.type = 'button';
  next.className = 'deck-step';
  next.id = 'deck-next';
  next.textContent = 'הבא';
  pager.appendChild(prev);
  pager.appendChild(count);
  pager.appendChild(next);

  root.appendChild(head);
  root.appendChild(stage);
  root.appendChild(pager);
  document.body.appendChild(root);

  var dock = document.createElement('nav');
  dock.className = 'deck-dock';
  dock.setAttribute('aria-label', 'ניווט הכרטיסים');
  [
    ['deck', 'כרטיסים'],
    ['map', 'מפה'],
    ['more', 'עוד']
  ].forEach(function (item) {
    var b = document.createElement('button');
    b.type = 'button';
    b.dataset.deck = item[0];
    b.textContent = item[1];
    if (item[0] === 'deck') b.classList.add('on');
    dock.appendChild(b);
  });
  document.body.appendChild(dock);

  var more = document.createElement('div');
  more.className = 'deck-more';
  more.id = 'deck-more';
  more.hidden = true;
  [['report', 'דיווח'], ['feedback', 'משוב'], ['set', 'הגדרות']].forEach(function (item) {
    var b = document.createElement('button');
    b.type = 'button';
    b.dataset.page = item[0];
    b.textContent = item[1];
    more.appendChild(b);
  });
  document.body.appendChild(more);

  var reopen = document.createElement('button');
  reopen.type = 'button';
  reopen.className = 'deck-reopen';
  reopen.textContent = 'לכרטיסים';
  reopen.hidden = true;
  document.body.appendChild(reopen);

  function textOf(node) {
    return node ? String(node.textContent || '').replace(/\s+/g, ' ').trim() : '';
  }
  function riskColor(probText) {
    var n = parseInt(probText, 10);
    if (!isFinite(n)) return '#bbb';
    var p = n / 100;
    if (p >= 0.7) return '#7b0000';
    if (p >= 0.5) return '#d7301f';
    if (p >= 0.3) return '#fc8d59';
    if (p >= 0.1) return '#fdd835';
    return '#bbb';
  }
  function coordsOf(card) {
    var link = card.querySelector('a[href*="destination="]');
    if (!link) return null;
    try {
      var dest = new URL(link.href).searchParams.get('destination') || '';
      var parts = dest.split(',');
      var lat = Number(parts[0]);
      var lon = Number(parts[1]);
      if (!isFinite(lat) || !isFinite(lon)) return null;
      return [lat, lon];
    } catch (e) { return null; }
  }
  function readViewpoints() {
    return Array.prototype.map.call(document.querySelectorAll('#plist .card'), function (card) {
      var name = textOf(card.querySelector('h2'));
      var meta = '';
      var arrival = '';
      var access = '';
      var safety = '';
      var prob = '';
      Array.prototype.forEach.call(card.children, function (child) {
        var t = textOf(child);
        if (!meta && child.classList.contains('muted') && t.indexOf('·') !== -1) meta = t;
        if (t.indexOf('סיכוי כעת:') === 0) prob = t.replace('סיכוי כעת:', '').trim();
        if (!arrival && (child.classList.contains('eta-line') || child.classList.contains('flow-now-tag') || child.classList.contains('eta-maybe-tag'))) arrival = t;
        if (t.indexOf('איך מגיעים:') === 0) access = t.replace('איך מגיעים:', '').trim();
        if (!safety && child.classList.contains('muted') && t.indexOf('⚠') === 0) safety = t;
      });
      var bits = meta.split('·').map(function (s) { return s.trim(); });
      return {
        kind: 'point',
        name: name,
        nahal: bits[0] || '',
        region: bits[1] || '',
        meta: meta,
        prob: prob,
        probN: prob ? parseInt(prob, 10) : -1,
        arrival: arrival,
        access: access,
        safety: safety,
        south: SOUTH.test(meta),
        ll: coordsOf(card)
      };
    }).filter(function (row) { return row.name; });
  }
  function readHot() {
    return Array.prototype.map.call(document.querySelectorAll('#hot-list .hot-item'), function (btn) {
      return {
        kind: 'stream',
        name: textOf(btn.querySelector('.hot-name')) || textOf(btn),
        prob: textOf(btn.querySelector('.hot-p')),
        probN: parseInt(textOf(btn.querySelector('.hot-p')), 10),
        node: btn
      };
    }).filter(function (row) { return row.name; });
  }
  function readEta() {
    return Array.prototype.map.call(document.querySelectorAll('#eta-list .eta-item'), function (btn) {
      return {
        kind: 'eta',
        name: textOf(btn.querySelector('.eta-item-name')) || textOf(btn),
        when: textOf(btn.querySelector('.eta-item-when, .flow-now-tag, .eta-maybe-tag')),
        node: btn
      };
    });
  }
  function findPoint(points, label) {
    var i;
    for (i = 0; i < points.length; i++) {
      if (label.indexOf(points[i].name) !== -1 || points[i].name.indexOf(label) !== -1) return points[i];
    }
    return null;
  }
  function pointCard(point, kicker) {
    return {
      kind: 'point',
      kicker: kicker || point.region || 'נקודת תצפית',
      name: point.name,
      region: point.region,
      nahal: point.nahal,
      meta: point.meta,
      prob: point.prob,
      arrival: point.arrival,
      access: point.access,
      safety: point.safety,
      ll: point.ll,
      south: point.south
    };
  }

  // Deck cards show streams only (no viewpoint or ETA/flow cards), and only streams
  // whose displayed current probability is strictly above 40%.
  var MIN_PROB = 40;
  var MAX_CARDS = 20;
  var deckStreams = [];
  var deckStreamsKey = '';
  var deckStreamsGen = 0;
  var deckStreamsLoaded = false;

  function loadDeckStreams() {
    if (typeof window.deckStreamsAbove40 !== 'function') return;
    var gen = ++deckStreamsGen;
    window.deckStreamsAbove40().then(function (list) {
      if (gen !== deckStreamsGen) return;
      var key = JSON.stringify(list || []);
      deckStreamsLoaded = true;
      if (key === deckStreamsKey) return;
      deckStreamsKey = key;
      deckStreams = Array.isArray(list) ? list : [];
      paint(false);
    }).catch(function () {
      if (gen !== deckStreamsGen) return;
      deckStreamsLoaded = true;
      if (!deckStreams.length) return;
      deckStreams = [];
      deckStreamsKey = '';
      paint(false);
    });
  }

  function streamRegionLabel(region) {
    return region === 'north' ? 'צפון ומרכז' : 'דרום ומדבר יהודה';
  }

  function buildCards() {
    var byProb = function (a, b) { return b.pct - a.pct; };
    var rows = deckStreams.filter(function (g) { return g && isFinite(g.pct) && g.pct > MIN_PROB; });
    var south = rows.filter(function (g) { return g.region !== 'north'; }).sort(byProb);
    var north = rows.filter(function (g) { return g.region === 'north'; }).sort(byProb);
    var out = south.concat(north).slice(0, MAX_CARDS).map(function (g) {
      var label = streamRegionLabel(g.region);
      return {
        kind: 'stream',
        kicker: label,
        name: g.label,
        prob: g.pct + '%',
        bounds: g.bounds,
        south: g.region !== 'north'
      };
    });

    if (!out.length) {
      out.push({
        kind: 'outro',
        kicker: 'המשך',
        name: deckStreamsLoaded ? 'אין כרגע נחלים מעל 40%' : 'שאר האתר',
        body: 'אפשר לעבור למפה, לדיווח ולהגדרות.'
      });
      return out;
    }

    out.push({
      kind: 'outro',
      kicker: 'המשך',
      name: 'שאר האתר',
      body: 'אפשר לעבור למפה, לדיווח ולהגדרות.'
    });
    return out;
  }

  function paintOverview() {
    var hot = readHot();
    var eta = readEta();
    var hotMuted = textOf(document.querySelector('#hot-list .muted'));
    var etaMuted = textOf(document.querySelector('#eta-list .muted'));
    while (overview.firstChild) overview.removeChild(overview.firstChild);
    var hdr = textOf(document.getElementById('hdr'));
    if (hdr) addLine(overview, 'deck-kicker', hdr);
    var bits = [];
    if (hot.length) bits.push(hot.length + ' נחלים ברשימת הסיכון');
    else if (hotMuted) bits.push(hotMuted);
    if (eta.length === 1) bits.push('נקודה אחת עם זרימה או הגעה קרובה');
    else if (eta.length) bits.push(eta.length + ' נקודות עם זרימה או הגעה קרובה');
    else if (etaMuted) bits.push(etaMuted);
    bits.forEach(function (line) { addLine(overview, 'deck-overview-line', line); });
  }
  function addLine(parent, cls, text) {
    var p = document.createElement('p');
    p.className = cls;
    p.textContent = text;
    parent.appendChild(p);
  }

  function sketch(ll, region) {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'deck-sketch');
    svg.setAttribute('viewBox', '0 0 120 168');
    svg.setAttribute('aria-hidden', 'true');
    var land = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    land.setAttribute('d', 'M62 8 L78 18 L86 40 L80 62 L88 86 L74 112 L70 138 L58 160 L48 146 L52 118 L40 96 L46 70 L38 46 L48 24 Z');
    land.setAttribute('class', 'deck-sketch-land');
    svg.appendChild(land);
    if (ll) {
      var x = 18 + ((ll[1] - 34.2) / 1.8) * 84;
      var y = 12 + ((33.4 - ll[0]) / 4.0) * 144;
      x = Math.max(16, Math.min(104, x));
      y = Math.max(14, Math.min(154, y));
      var dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      dot.setAttribute('cx', String(x));
      dot.setAttribute('cy', String(y));
      dot.setAttribute('r', '5');
      dot.setAttribute('class', 'deck-sketch-dot');
      svg.appendChild(dot);
    }
    var wrap = document.createElement('div');
    wrap.className = 'deck-sketch-wrap';
    wrap.appendChild(svg);
    if (region) {
      var cap = document.createElement('p');
      cap.textContent = region;
      wrap.appendChild(cap);
    }
    return wrap;
  }

  function renderCard(card, i) {
    var el = document.createElement('article');
    el.className = 'deck-card deck-' + card.kind + (card.south ? ' is-south' : '');
    el.dataset.index = String(i);
    el.setAttribute('aria-roledescription', 'כרטיס');

    var bar = document.createElement('div');
    bar.className = 'deck-riskbar';
    bar.style.background = card.prob ? riskColor(card.prob) : 'var(--preview-line)';
    el.appendChild(bar);

    var body = document.createElement('div');
    body.className = 'deck-card-body';
    addLine(body, 'deck-card-kicker', card.kicker);
    var h = document.createElement('h3');
    h.textContent = card.name;
    body.appendChild(h);

    if (card.prob) {
      var prob = document.createElement('p');
      prob.className = 'deck-prob';
      var strong = document.createElement('strong');
      strong.textContent = card.prob;
      strong.style.color = riskColor(card.prob);
      if (riskColor(card.prob) === '#fdd835') strong.style.textShadow = '0 0 0 #1a1a1a, 0 1px 0 #1a1a1a';
      var label = document.createElement('span');
      label.textContent = 'סיכוי כעת';
      prob.appendChild(strong);
      prob.appendChild(label);
      body.appendChild(prob);
    }
    if (card.arrival) addLine(body, 'deck-when', card.arrival);
    if (card.nahal || card.region) addLine(body, 'deck-meta', [card.nahal, card.region].filter(Boolean).join(' · '));
    if (card.body) addLine(body, 'deck-body', card.body);
    if (card.access) addLine(body, 'deck-access', 'איך מגיעים: ' + card.access);
    if (card.safety) addLine(body, 'deck-safety', card.safety);

    var actions = document.createElement('div');
    actions.className = 'deck-actions';
    var mapBtn = document.createElement('button');
    mapBtn.type = 'button';
    mapBtn.className = 'deck-map';
    mapBtn.textContent = card.kind === 'outro' ? 'למפה' : 'הצג במפה';
    mapBtn.addEventListener('click', function () { openMap(card); });
    actions.appendChild(mapBtn);
    if (card.kind === 'outro') {
      [['report', 'דיווח'], ['set', 'הגדרות']].forEach(function (item) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'deck-side';
        b.textContent = item[1];
        b.addEventListener('click', function () { goPage(item[0]); });
        actions.appendChild(b);
      });
    }
    body.appendChild(actions);

    if (card.kind !== 'stream' && (card.ll || card.region)) el.appendChild(sketch(card.ll, card.region));
    else if (card.kind === 'stream') {
      var mark = document.createElement('div');
      mark.className = 'deck-stream-mark';
      mark.style.background = riskColor(card.prob);
      el.appendChild(mark);
    }
    el.appendChild(body);
    return el;
  }

  function focusLatLng(ll) {
    var map = window.__floodPreviewMap;
    if (!map || !ll) return false;
    map.setView(ll, Math.max(map.getZoom(), 12), {animate: false});
    return true;
  }
  function openMap(card) {
    goPage('map');
    setTimeout(function () {
      var map = window.__floodPreviewMap;
      if (map && map.invalidateSize) map.invalidateSize();
      if (card && card.bounds && map && map.fitBounds) {
        map.fitBounds(card.bounds, {maxZoom: 14, padding: [30, 30], animate: false});
        return;
      }
      if (card && card.node) {
        card.node.click();
        return;
      }
      if (card && card.ll) focusLatLng(card.ll);
    }, 120);
  }

  function cardStep() {
    var slide = track.children[0];
    if (!slide) return track.clientWidth;
    var style = window.getComputedStyle(track);
    var gap = parseFloat(style.columnGap || style.gap) || 0;
    return slide.getBoundingClientRect().width + gap;
  }
  function offsetFor(i) {
    return i * cardStep();
  }
  function applyOffset(px, animate) {
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    track.style.transition = animate && !reduce ? 'transform .28s ease' : 'none';
    track.style.transform = 'translateX(' + px + 'px)';
  }
  function syncPager() {
    var slides = track.children;
    Array.prototype.forEach.call(slides, function (slide, i) {
      slide.classList.toggle('is-active', i === index);
    });
    count.textContent = slides.length ? (index + 1) + ' מתוך ' + slides.length : '';
    prev.disabled = index <= 0;
    next.disabled = index >= slides.length - 1;
    var page = syncPager.page || (location.hash || '').slice(1) || 'map';
    var current = !root.hidden ? 'deck' : (page === 'map' ? page : 'more');
    dock.querySelectorAll('button').forEach(function (b) {
      var on = b.dataset.deck === current;
      b.classList.toggle('on', on);
      if (on) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
  }
  function goTo(nextIndex, animate) {
    var slides = track.children;
    if (!slides.length) return;
    index = Math.max(0, Math.min(slides.length - 1, nextIndex));
    applyOffset(offsetFor(index), animate);
    syncPager();
    if (window.matchMedia && window.matchMedia('(min-width: 900px)').matches && !document.body.classList.contains('oasis-radar-on')) {
      var card = cards[index];
      if (card && (card.node || card.ll || card.bounds)) {
        setTimeout(function () {
          var m = window.__floodPreviewMap;
          if (card.bounds && m && m.fitBounds) m.fitBounds(card.bounds, {maxZoom: 14, padding: [30, 30], animate: false});
          else if (card.node) card.node.click();
          else focusLatLng(card.ll);
        }, 40);
      }
    }
  }

  function paint(force) {
    var nextCards = buildCards();
    var key = nextCards.map(function (c) { return c.kind + ':' + c.name + ':' + (c.prob || '') + ':' + (c.arrival || ''); }).join('|');
    paintOverview();
    if (!force && key === builtKey && track.children.length) return;
    builtKey = key;
    cards = nextCards;
    var keep = index;
    while (track.firstChild) track.removeChild(track.firstChild);
    cards.forEach(function (card, i) { track.appendChild(renderCard(card, i)); });
    index = Math.min(keep, Math.max(0, cards.length - 1));
    goTo(index, false);
  }

  function setOpen(open) {
    root.hidden = !open;
    document.body.classList.toggle('deck-open', open);
    reopen.hidden = open;
    more.hidden = true;
    if (open) {
      paint(false);
      placeChrome();
      goTo(index, false);
    } else {
      var m = window.__floodPreviewMap;
      if (m && m.invalidateSize) setTimeout(function () { m.invalidateSize(); }, 70);
    }
    syncPager();
  }
  // The points and alerts pages are removed from the oasis design.
  function removedPage(h) { return h === 'points' || h === 'alerts'; }
  function redirectRemoved() {
    if (!removedPage((location.hash || '').slice(1))) return false;
    syncPager.page = 'map';
    if (typeof show === 'function') show('map');
    else location.hash = 'map';
    setOpen(false);
    syncPager();
    return true;
  }

  function goPage(page) {
    setOpen(false);
    if (typeof show === 'function') show(page);
  }
  function placeChrome() {
    var main = document.getElementById('main');
    if (main) root.style.top = Math.max(0, main.getBoundingClientRect().top) + 'px';
  }

  function onStart(x, y) {
    drag = {x: x, y: y, dx: 0, locked: false};
  }
  function onMove(x, y, ev) {
    if (!drag) return;
    var dx = x - drag.x;
    var dy = y - drag.y;
    if (!drag.locked) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      drag.locked = Math.abs(dx) > Math.abs(dy);
    }
    if (!drag.locked) return;
    if (ev && ev.cancelable) ev.preventDefault();
    drag.dx = dx;
    applyOffset(offsetFor(index) + dx, false);
  }
  function onEnd() {
    if (!drag) return;
    var dx = drag.dx;
    var width = cardStep();
    drag = null;
    if (dx > width * 0.18) goTo(index + 1, true);
    else if (dx < -width * 0.18) goTo(index - 1, true);
    else goTo(index, true);
  }

  track.addEventListener('touchstart', function (ev) {
    if (!ev.touches[0]) return;
    onStart(ev.touches[0].clientX, ev.touches[0].clientY);
  }, {passive: true});
  track.addEventListener('touchmove', function (ev) {
    if (!ev.touches[0]) return;
    onMove(ev.touches[0].clientX, ev.touches[0].clientY, ev);
  }, {passive: false});
  track.addEventListener('touchend', onEnd);
  track.addEventListener('touchcancel', onEnd);
  track.addEventListener('pointerdown', function (ev) {
    if (ev.pointerType === 'touch') return;
    onStart(ev.clientX, ev.clientY);
    track.setPointerCapture(ev.pointerId);
  });
  track.addEventListener('pointermove', function (ev) {
    if (ev.pointerType === 'touch' || !drag) return;
    onMove(ev.clientX, ev.clientY, ev);
  });
  track.addEventListener('pointerup', function (ev) {
    if (ev.pointerType === 'touch') return;
    onEnd();
  });

  prev.addEventListener('click', function () { goTo(index - 1, true); });
  next.addEventListener('click', function () { goTo(index + 1, true); });
  track.addEventListener('keydown', function (ev) {
    if (ev.key === 'ArrowLeft') { ev.preventDefault(); goTo(index + 1, true); }
    if (ev.key === 'ArrowRight') { ev.preventDefault(); goTo(index - 1, true); }
  });

  dock.addEventListener('click', function (ev) {
    var btn = ev.target.closest('button[data-deck]');
    if (!btn) return;
    if (btn.dataset.deck === 'deck') { setOpen(true); return; }
    if (btn.dataset.deck === 'more') { more.hidden = !more.hidden; syncPager(); return; }
    syncPager.page = btn.dataset.deck;
    goPage(btn.dataset.deck);
    syncPager();
  });
  more.addEventListener('click', function (ev) {
    var btn = ev.target.closest('button[data-page]');
    if (btn) {
      syncPager.page = btn.dataset.page;
      goPage(btn.dataset.page);
      syncPager();
    }
  });
  reopen.addEventListener('click', function () { setOpen(true); });

  if (typeof show === 'function' && !show.__deckWrapped) {
    var orig = show;
    var wrapped = function (p) {
      orig(p);
      if (p && p !== 'map') setOpen(false);
      else syncPager();
    };
    wrapped.__deckWrapped = 1;
    window.show = wrapped;
  }

  var hash = (location.hash || '').slice(1);
  if (removedPage(hash)) {
    syncPager.page = 'map';
    if (typeof show === 'function') show('map');
    else location.hash = 'map';
    hash = 'map';
  }
  window.addEventListener('hashchange', redirectRemoved);
  setOpen(!hash || hash === 'map');
  paint(true);
  placeChrome();
  var obs = new MutationObserver(function () { if (!root.hidden) paint(false); });
  // The 70% stream list is rebuilt whenever the forecast data or the north/perennial toggles change; follow it.
  var hotObs = new MutationObserver(function () { loadDeckStreams(); });
  var hotList = document.getElementById('hot-list');
  if (hotList) hotObs.observe(hotList, {childList: true, subtree: true, characterData: true});
  ['plist', 'eta-list', 'hot-list', 'hdr', 'radar-off-banner'].forEach(function (id) {
    var n = document.getElementById(id);
    if (n) obs.observe(n, {childList: true, subtree: true, characterData: true, attributes: true});
  });
  window.addEventListener('resize', function () { placeChrome(); goTo(index, false); });
  loadDeckStreams();
  setTimeout(function () { loadDeckStreams(); paint(true); placeChrome(); }, 900);
  setTimeout(function () { paint(true); placeChrome(); }, 2500);
})();
