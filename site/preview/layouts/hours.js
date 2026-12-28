/* Hours: the visit starts on a time dial. Places appear for the chosen moment, using times the app already shows. */
(function () {
  'use strict';
  if (document.documentElement.getAttribute('data-layout') !== 'hours') return;

  var SOUTH = /מדבר יהודה|ים המלח|ערבה|נגב|דרום/;
  var station = 'now';
  var stationPicked = false;

  var root = document.createElement('section');
  root.id = 'preview-hours';
  root.setAttribute('aria-labelledby', 'hours-title');

  var head = document.createElement('div');
  head.className = 'hours-head';
  var title = document.createElement('h2');
  title.id = 'hours-title';
  title.textContent = 'מתי זה קורה';
  var kicker = document.createElement('p');
  kicker.id = 'hours-kicker';
  head.appendChild(title);
  head.appendChild(kicker);

  var dial = document.createElement('div');
  dial.className = 'hours-dial';
  dial.setAttribute('role', 'tablist');
  dial.setAttribute('aria-label', 'בחירת זמן');
  [
    ['now', 'עכשיו'],
    ['soon', 'בדרך'],
    ['later', 'בהמשך']
  ].forEach(function (item) {
    var b = document.createElement('button');
    b.type = 'button';
    b.dataset.station = item[0];
    b.setAttribute('role', 'tab');
    var strong = document.createElement('strong');
    strong.textContent = item[1];
    var span = document.createElement('span');
    span.dataset.count = item[0];
    b.appendChild(strong);
    b.appendChild(span);
    dial.appendChild(b);
  });

  var stage = document.createElement('div');
  stage.className = 'hours-stage';
  stage.id = 'hours-stage';

  root.appendChild(head);
  root.appendChild(dial);
  root.appendChild(stage);
  document.body.appendChild(root);

  var dock = document.createElement('nav');
  dock.className = 'hours-dock';
  dock.setAttribute('aria-label', 'ניווט הזמנים');
  [
    ['hours', 'זמנים'],
    ['map', 'מפה'],
    ['points', 'נקודות'],
    ['alerts', 'התראות'],
    ['more', 'עוד']
  ].forEach(function (item) {
    var b = document.createElement('button');
    b.type = 'button';
    b.dataset.hours = item[0];
    b.textContent = item[1];
    if (item[0] === 'hours') b.classList.add('on');
    dock.appendChild(b);
  });
  document.body.appendChild(dock);

  var more = document.createElement('div');
  more.className = 'hours-more';
  more.hidden = true;
  [['report', 'דיווח'], ['feedback', 'משוב'], ['set', 'הגדרות']].forEach(function (item) {
    var b = document.createElement('button');
    b.type = 'button';
    b.dataset.page = item[0];
    b.textContent = item[1];
    more.appendChild(b);
  });
  document.body.appendChild(more);

  function textOf(node) {
    return node ? String(node.textContent || '').replace(/\s+/g, ' ').trim() : '';
  }
  function readViewpoints() {
    return Array.prototype.map.call(document.querySelectorAll('#plist .card'), function (card) {
      var name = textOf(card.querySelector('h2'));
      var meta = '';
      var arrival = '';
      var prob = '';
      Array.prototype.forEach.call(card.children, function (child) {
        var t = textOf(child);
        if (!meta && child.classList.contains('muted') && t.indexOf('·') !== -1) meta = t;
        if (t.indexOf('סיכוי כעת:') === 0) prob = t.replace('סיכוי כעת:', '').trim();
        if (!arrival && (child.classList.contains('eta-line') || child.classList.contains('flow-now-tag') || child.classList.contains('eta-maybe-tag'))) arrival = t;
      });
      return {name: name, meta: meta, arrival: arrival, prob: prob, south: SOUTH.test(meta), ll: coordsOf(card)};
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
  function etaItems() {
    return Array.prototype.map.call(document.querySelectorAll('#eta-list .eta-item'), function (btn) {
      var when = textOf(btn.querySelector('.eta-item-when, .flow-now-tag, .eta-maybe-tag'));
      var flowing = !!(btn.querySelector('.flow-now-tag, .eta-maybe-tag')) || /זורם עכשיו|כנראה זורם/.test(when);
      return {
        name: textOf(btn.querySelector('.eta-item-name')) || textOf(btn),
        when: when,
        flowing: flowing,
        node: btn
      };
    });
  }
  function laterPoints(eta) {
    var names = eta.map(function (row) { return row.name; }).join(' | ');
    return readViewpoints().filter(function (point) {
      if (!point.arrival) return false;
      if (names.indexOf(point.name) !== -1) return false;
      return true;
    }).sort(function (a, b) {
      if (a.south !== b.south) return a.south ? -1 : 1;
      return 0;
    }).slice(0, 8);
  }
  function groups() {
    var eta = etaItems();
    return {
      now: eta.filter(function (row) { return row.flowing; }),
      soon: eta.filter(function (row) { return !row.flowing; }),
      later: laterPoints(eta)
    };
  }

  function focusLatLng(ll) {
    var map = window.__floodPreviewMap;
    if (!map || !ll) return;
    map.setView(ll, Math.max(map.getZoom(), 12), {animate: false});
  }

  function paint() {
    var data = groups();
    if (!stationPicked) {
      if (data.now.length) station = 'now';
      else if (data.soon.length) station = 'soon';
      else station = 'later';
    }
    dial.querySelectorAll('button').forEach(function (b) {
      var key = b.dataset.station;
      b.classList.toggle('on', key === station);
      b.setAttribute('aria-selected', key === station ? 'true' : 'false');
      var count = b.querySelector('span');
      var n = data[key].length;
      count.textContent = n ? String(n) : '—';
    });
    var hdr = document.getElementById('hdr');
    kicker.textContent = textOf(hdr);
    while (stage.firstChild) stage.removeChild(stage.firstChild);
    var rows = data[station];
    var empty = document.createElement('p');
    empty.className = 'hours-empty';
    if (!rows.length) {
      if (station === 'now') empty.textContent = 'אין כרגע נקודה שמסומנת כזורמת.';
      else if (station === 'soon') empty.textContent = textOf(document.querySelector('#eta-list .muted')) || 'אין כרגע זמן הגעה קרוב ברשימת המפה.';
      else empty.textContent = 'אין כרגע נקודה עם זמן הגעה שמופיע בכרטיס.';
      if (station !== 'now' || !document.querySelector('#eta-list .eta-item')) stage.appendChild(empty);
      if (station === 'now' && document.querySelector('#eta-list .muted') && /טוען/.test(textOf(document.querySelector('#eta-list .muted')))) {
        empty.textContent = 'טוען זמני הגעה…';
      }
      if (!stage.contains(empty)) stage.appendChild(empty);
    }
    rows.slice(0, 8).forEach(function (row) {
      var card = document.createElement('article');
      card.className = 'hours-card' + (row.south ? ' south' : '');
      var h = document.createElement('h3');
      h.textContent = row.name;
      var when = document.createElement('p');
      when.className = 'hours-when';
      when.textContent = row.when || row.arrival || '';
      var meta = document.createElement('p');
      meta.className = 'hours-meta';
      meta.textContent = [row.meta, row.prob ? 'סיכוי כעת: ' + row.prob : ''].filter(Boolean).join(' · ');
      var go = document.createElement('button');
      go.type = 'button';
      go.textContent = 'הצג במפה';
      go.addEventListener('click', function () {
        setOpen(false);
        if (typeof show === 'function') show('map');
        setTimeout(function () {
          if (row.node) row.node.click();
          else focusLatLng(row.ll);
        }, 80);
      });
      card.appendChild(h);
      if (when.textContent) card.appendChild(when);
      if (meta.textContent) card.appendChild(meta);
      card.appendChild(go);
      stage.appendChild(card);
    });
  }

  function setOpen(open) {
    root.hidden = !open;
    document.body.classList.toggle('hours-open', open);
    more.hidden = true;
    if (open) {
      placeChrome();
      paint();
    } else {
      var m = window.__floodPreviewMap;
      if (m && m.invalidateSize) setTimeout(function () { m.invalidateSize(); }, 70);
    }
  }
  function goPage(page) {
    setOpen(false);
    if (typeof show === 'function') show(page);
  }
  function placeChrome() {
    var main = document.getElementById('main');
    if (main) root.style.top = Math.max(0, main.getBoundingClientRect().top) + 'px';
  }

  dial.addEventListener('click', function (ev) {
    var btn = ev.target.closest('button[data-station]');
    if (!btn) return;
    station = btn.dataset.station;
    stationPicked = true;
    paint();
  });
  dock.addEventListener('click', function (ev) {
    var btn = ev.target.closest('button[data-hours]');
    if (!btn) return;
    if (btn.dataset.hours === 'hours') { setOpen(true); return; }
    if (btn.dataset.hours === 'more') { more.hidden = !more.hidden; return; }
    goPage(btn.dataset.hours);
  });
  more.addEventListener('click', function (ev) {
    var btn = ev.target.closest('button[data-page]');
    if (btn) goPage(btn.dataset.page);
  });

  var hash = (location.hash || '').slice(1);
  setOpen(!hash || hash === 'map');
  paint();
  placeChrome();
  var obs = new MutationObserver(function () { if (!root.hidden) paint(); });
  ['plist', 'eta-list', 'hdr'].forEach(function (id) {
    var n = document.getElementById(id);
    if (n) obs.observe(n, {childList: true, subtree: true, characterData: true});
  });
  window.addEventListener('resize', placeChrome);
  setTimeout(paint, 1200);
  setTimeout(paint, 2600);
})();
