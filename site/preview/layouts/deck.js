/* Deck: swipeable situation cards built from the lists and viewpoint cards the app already rendered. */
(function () {
  'use strict';
  if (document.documentElement.getAttribute('data-layout') !== 'deck') return;

  var SOUTH = /מדבר יהודה|ים המלח|ערבה|נגב|דרום/;
  var index = 0;
  var cards = [];
  var builtKey = '';

  var root = document.createElement('section');
  root.id = 'preview-deck';
  root.setAttribute('aria-labelledby', 'deck-title');

  var head = document.createElement('div');
  head.className = 'deck-head';
  var title = document.createElement('h2');
  title.id = 'deck-title';
  title.textContent = 'מה קורה עכשיו';
  var kicker = document.createElement('p');
  kicker.className = 'deck-kicker';
  kicker.id = 'deck-kicker';
  head.appendChild(title);
  head.appendChild(kicker);

  var stage = document.createElement('div');
  stage.className = 'deck-stage';
  var track = document.createElement('div');
  track.className = 'deck-track';
  track.id = 'deck-track';
  track.setAttribute('tabindex', '0');
  track.setAttribute('aria-label', 'כרטיסי מצב. החליקו או השתמשו בכפתורים');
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
  var dots = document.createElement('div');
  dots.className = 'deck-dots';
  dots.id = 'deck-dots';
  var next = document.createElement('button');
  next.type = 'button';
  next.className = 'deck-step';
  next.id = 'deck-next';
  next.textContent = 'הבא';
  pager.appendChild(prev);
  pager.appendChild(count);
  pager.appendChild(next);
  pager.appendChild(dots);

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
    ['points', 'נקודות'],
    ['alerts', 'התראות'],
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
  more.setAttribute('role', 'dialog');
  more.setAttribute('aria-label', 'עוד אפשרויות');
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
  function radarText() {
    var ban = document.getElementById('radar-off-banner');
    if (ban && !ban.hidden && ban.textContent) return ban.textContent.trim();
    return '';
  }
  function southText(value) {
    return SOUTH.test(value || '');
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
        south: southText(meta),
        ll: coordsOf(card)
      };
    }).filter(function (row) { return row.name; });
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
  function readHot() {
    return Array.prototype.map.call(document.querySelectorAll('#hot-list .hot-item'), function (btn) {
      return {
        kind: 'stream',
        name: textOf(btn.querySelector('.hot-name')) || textOf(btn),
        prob: textOf(btn.querySelector('.hot-p')),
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

  function buildCards() {
    var points = readViewpoints();
    var hot = readHot();
    var eta = readEta();
    var hotMuted = textOf(document.querySelector('#hot-list .muted'));
    var etaMuted = textOf(document.querySelector('#eta-list .muted'));
    var south = points.filter(function (p) { return p.south; }).sort(function (a, b) { return b.probN - a.probN; });
    var north = points.filter(function (p) { return !p.south; }).sort(function (a, b) { return b.probN - a.probN; });
    var used = {};
    var out = [];

    out.push({
      kind: 'intro',
      kicker: 'פתיחה',
      name: 'המצב בקצרה',
      body: radarText() || 'אין כרגע אזהרת מכ״ם פתוחה.',
      lines: [
        hot.length ? (hot.length + ' נחלים ברשימת הסיכון של המפה') : (hotMuted || 'טוען את רשימת הנחלים…'),
        eta.length === 1 ? 'נקודה אחת עם זרימה או הגעה קרובה' : (eta.length ? eta.length + ' נקודות עם זרימה או הגעה קרובה' : (etaMuted || 'טוען זמני הגעה…')),
        'החליקו לכרטיס הבא, או לחצו הבא.'
      ].filter(Boolean)
    });

    eta.forEach(function (row) {
      var point = findPoint(points, row.name);
      if (point) used[point.name] = 1;
      out.push({
        kind: 'eta',
        kicker: 'זרימה והגעה',
        name: row.name,
        region: point ? point.region : '',
        meta: point ? point.meta : '',
        prob: point ? point.prob : '',
        arrival: row.when || (point && point.arrival) || '',
        access: point ? point.access : '',
        safety: point ? point.safety : '',
        pointName: point ? point.name : '',
        ll: point ? point.ll : null,
        node: row.node
      });
    });

    hot.slice(0, 4).forEach(function (row) {
      out.push({
        kind: 'stream',
        kicker: 'ברשימת הסיכון של המפה',
        name: row.name,
        prob: row.prob,
        arrival: 'הנחל מופיע ברשימת הסיכון שעל המפה.',
        node: row.node
      });
    });

    var southShown = 0;
    south.forEach(function (point) {
      if (used[point.name] || southShown >= 6) return;
      used[point.name] = 1;
      southShown += 1;
      out.push({
        kind: 'point',
        kicker: point.region || 'מדבר יהודה והדרום',
        name: point.name,
        region: point.region,
        meta: point.meta,
        prob: point.prob,
        arrival: point.arrival,
        access: point.access,
        safety: point.safety,
        pointName: point.name,
        ll: point.ll
      });
    });

    if (north.length) {
      var topNorth = north[0];
      out.push({
        kind: 'point',
        kicker: 'שאר הארץ',
        name: topNorth.name,
        region: topNorth.region,
        meta: topNorth.meta,
        prob: topNorth.prob,
        arrival: topNorth.arrival,
        access: topNorth.access,
        safety: topNorth.safety,
        pointName: topNorth.name,
        ll: topNorth.ll,
        note: 'שאר הנקודות בצפון ובמרכז נמצאות בלשונית הנקודות.'
      });
    }

    out.push({
      kind: 'outro',
      kicker: 'המשך',
      name: 'לאן ממשיכים',
      body: 'אפשר לפתוח את המפה, או לעבור לנקודות, להתראות ולהגדרות.',
      lines: []
    });
    return out;
  }

  function addText(parent, tag, cls, text) {
    if (!text) return null;
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    n.textContent = text;
    parent.appendChild(n);
    return n;
  }

  function renderCard(card, i) {
    var el = document.createElement('article');
    el.className = 'deck-card deck-' + card.kind;
    el.dataset.index = String(i);
    el.setAttribute('aria-roledescription', 'כרטיס');
    addText(el, 'p', 'deck-card-kicker', card.kicker);
    addText(el, 'h3', '', card.name);
    if (card.prob) {
      var prob = document.createElement('p');
      prob.className = 'deck-prob';
      var strong = document.createElement('strong');
      strong.textContent = card.prob;
      var label = document.createElement('span');
      label.textContent = card.kind === 'stream' ? 'ברשימת המפה' : 'סיכוי כעת';
      prob.appendChild(strong);
      prob.appendChild(label);
      el.appendChild(prob);
    }
    addText(el, 'p', 'deck-meta', card.meta || card.region);
    addText(el, 'p', 'deck-when', card.arrival);
    addText(el, 'p', 'deck-body', card.body);
    (card.lines || []).forEach(function (line) { addText(el, 'p', 'deck-line', line); });
    addText(el, 'p', 'deck-access', card.access ? 'איך מגיעים: ' + card.access : '');
    addText(el, 'p', 'deck-safety', card.safety);
    addText(el, 'p', 'deck-note', card.note);

    var actions = document.createElement('div');
    actions.className = 'deck-actions';
    if (card.kind === 'intro' || card.kind === 'outro' || card.kind === 'stream' || card.kind === 'eta' || card.kind === 'point') {
      var mapBtn = document.createElement('button');
      mapBtn.type = 'button';
      mapBtn.className = 'deck-map';
      mapBtn.textContent = card.kind === 'intro' || card.kind === 'outro' ? 'למפה' : 'הצג במפה';
      mapBtn.addEventListener('click', function () { openMap(card); });
      actions.appendChild(mapBtn);
    }
    if (card.kind === 'outro') {
      [['points', 'נקודות'], ['alerts', 'התראות'], ['report', 'דיווח'], ['set', 'הגדרות']].forEach(function (item) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'deck-side';
        b.textContent = item[1];
        b.addEventListener('click', function () { goPage(item[0]); });
        actions.appendChild(b);
      });
    }
    el.appendChild(actions);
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
      if (card && card.node) {
        card.node.click();
        return;
      }
      if (card && card.ll) focusLatLng(card.ll);
    }, 120);
  }

  function syncPager() {
    var slides = track.children;
    count.textContent = slides.length ? (index + 1) + ' מתוך ' + slides.length : '';
    prev.disabled = index <= 0;
    next.disabled = index >= slides.length - 1;
    Array.prototype.forEach.call(dots.children, function (dot, i) {
      dot.classList.toggle('on', i === index);
      dot.setAttribute('aria-current', i === index ? 'true' : 'false');
    });
    Array.prototype.forEach.call(track.children, function (slide, i) {
      slide.classList.toggle('is-active', i === index);
      slide.hidden = i !== index;
    });
    dock.querySelectorAll('button').forEach(function (b) {
      b.classList.toggle('on', b.dataset.deck === 'deck' && !root.hidden);
    });
  }

  function goTo(nextIndex, smooth) {
    var slides = track.children;
    if (!slides.length) return;
    index = Math.max(0, Math.min(slides.length - 1, nextIndex));
    var slide = slides[index];
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    slide.scrollIntoView({inline: 'center', block: 'nearest', behavior: smooth && !reduce ? 'smooth' : 'auto'});
    syncPager();
    if (window.matchMedia && window.matchMedia('(min-width: 900px)').matches) {
      var card = cards[index];
      if (card && (card.pointName || card.node)) {
        setTimeout(function () {
          if (card.node) card.node.click();
          else if (card.ll) focusLatLng(card.ll);
        }, 40);
      }
    }
  }

  function nearestIndex() {
    var slides = track.children;
    if (!slides.length) return 0;
    var mid = track.getBoundingClientRect().left + track.clientWidth / 2;
    var best = 0;
    var bestDist = Infinity;
    Array.prototype.forEach.call(slides, function (slide, i) {
      var box = slide.getBoundingClientRect();
      var dist = Math.abs(box.left + box.width / 2 - mid);
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    });
    return best;
  }

  function paint(force) {
    var nextCards = buildCards();
    var key = nextCards.map(function (c) { return c.kind + ':' + c.name + ':' + (c.prob || '') + ':' + (c.arrival || ''); }).join('|');
    if (!force && key === builtKey && track.children.length) return;
    builtKey = key;
    cards = nextCards;
    var keep = index;
    while (track.firstChild) track.removeChild(track.firstChild);
    while (dots.firstChild) dots.removeChild(dots.firstChild);
    cards.forEach(function (card, i) {
      track.appendChild(renderCard(card, i));
      if (cards.length <= 16) {
        var dot = document.createElement('button');
        dot.type = 'button';
        dot.className = 'deck-dot';
        dot.setAttribute('aria-label', 'כרטיס ' + (i + 1));
        dot.addEventListener('click', function () { goTo(i, true); });
        dots.appendChild(dot);
      }
    });
    var hdr = document.getElementById('hdr');
    kicker.textContent = textOf(hdr);
    index = Math.min(keep, Math.max(0, cards.length - 1));
    goTo(index, false);
  }

  function setOpen(open) {
    root.hidden = !open;
    dock.hidden = false;
    document.body.classList.toggle('deck-open', open);
    reopen.hidden = open;
    more.hidden = true;
    if (open) {
      paint(false);
      placeChrome();
    } else {
      var m = window.__floodPreviewMap;
      if (m && m.invalidateSize) setTimeout(function () { m.invalidateSize(); }, 70);
    }
    syncPager();
  }

  function goPage(page) {
    setOpen(false);
    if (typeof show === 'function') show(page);
    dock.querySelectorAll('button').forEach(function (b) {
      b.classList.toggle('on', b.dataset.deck === page);
    });
  }

  function placeChrome() {
    var main = document.getElementById('main');
    if (!main) return;
    root.style.top = Math.max(0, main.getBoundingClientRect().top) + 'px';
  }

  prev.addEventListener('click', function () { goTo(index - 1, true); });
  next.addEventListener('click', function () { goTo(index + 1, true); });
  track.addEventListener('scroll', function () {
    var nextIndex = nearestIndex();
    if (nextIndex !== index) {
      index = nextIndex;
      syncPager();
    }
  }, {passive: true});
  var swipeX = null;
  track.addEventListener('pointerdown', function (ev) { swipeX = ev.clientX; });
  track.addEventListener('pointerup', function (ev) {
    if (swipeX == null) return;
    var dx = ev.clientX - swipeX;
    swipeX = null;
    if (dx < -40) goTo(index + 1, true);
    else if (dx > 40) goTo(index - 1, true);
  });
  track.addEventListener('keydown', function (ev) {
    if (ev.key === 'ArrowLeft') { ev.preventDefault(); goTo(index + 1, true); }
    if (ev.key === 'ArrowRight') { ev.preventDefault(); goTo(index - 1, true); }
  });

  dock.addEventListener('click', function (ev) {
    var btn = ev.target.closest('button[data-deck]');
    if (!btn) return;
    if (btn.dataset.deck === 'deck') {
      setOpen(true);
      return;
    }
    if (btn.dataset.deck === 'more') {
      more.hidden = !more.hidden;
      return;
    }
    goPage(btn.dataset.deck);
  });
  more.addEventListener('click', function (ev) {
    var btn = ev.target.closest('button[data-page]');
    if (!btn) return;
    goPage(btn.dataset.page);
  });
  reopen.addEventListener('click', function () { setOpen(true); });

  if (typeof show === 'function' && !show.__deckWrapped) {
    var orig = show;
    var wrapped = function (p) {
      orig(p);
      if (p && p !== 'map') setOpen(false);
    };
    wrapped.__deckWrapped = 1;
    window.show = wrapped;
  }

  var hash = (location.hash || '').slice(1);
  setOpen(!hash || hash === 'map');
  paint(true);
  placeChrome();
  var obs = new MutationObserver(function () { if (!root.hidden) paint(false); });
  ['plist', 'eta-list', 'hot-list', 'hdr', 'radar-off-banner'].forEach(function (id) {
    var n = document.getElementById(id);
    if (n) obs.observe(n, {childList: true, subtree: true, characterData: true, attributes: true});
  });
  window.addEventListener('resize', function () { placeChrome(); goTo(index, false); });
  setTimeout(function () { paint(true); placeChrome(); }, 900);
  setTimeout(function () { paint(true); placeChrome(); }, 2500);
})();
