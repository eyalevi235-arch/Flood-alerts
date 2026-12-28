/* Planner: one question, then a focused place with the map beside it. */
(function () {
  'use strict';
  if (document.documentElement.getAttribute('data-layout') !== 'planner') return;

  var SOUTH = /מדבר יהודה|ים המלח|ערבה|נגב|דרום/;
  var chosen = null;

  var root = document.createElement('section');
  root.id = 'preview-planner';
  root.setAttribute('aria-labelledby', 'planner-title');

  var ask = document.createElement('div');
  ask.className = 'planner-ask';
  ask.id = 'planner-ask';
  var title = document.createElement('h2');
  title.id = 'planner-title';
  title.textContent = 'לאן יוצאים?';
  var lead = document.createElement('p');
  lead.className = 'planner-lead';
  lead.textContent = 'חפשו נחל או נקודת תצפית. מדבר יהודה והדרום מופיעים קודם.';
  var input = document.createElement('input');
  input.type = 'search';
  input.id = 'planner-q';
  input.className = 'planner-q';
  input.placeholder = 'שם נחל או נקודה';
  input.setAttribute('aria-label', 'חיפוש נחל או נקודת תצפית');
  var results = document.createElement('div');
  results.className = 'planner-results';
  results.id = 'planner-results';
  ask.appendChild(title);
  ask.appendChild(lead);
  ask.appendChild(input);
  ask.appendChild(results);

  var place = document.createElement('div');
  place.className = 'planner-place';
  place.id = 'planner-place';
  place.hidden = true;
  var back = document.createElement('button');
  back.type = 'button';
  back.className = 'planner-back';
  back.textContent = 'חיפוש אחר';
  var placeBody = document.createElement('div');
  placeBody.id = 'planner-place-body';
  var mapSlot = document.createElement('div');
  mapSlot.className = 'planner-map-slot';
  mapSlot.id = 'planner-map-slot';
  mapSlot.setAttribute('aria-hidden', 'true');
  place.appendChild(back);
  place.appendChild(placeBody);
  place.appendChild(mapSlot);

  root.appendChild(ask);
  root.appendChild(place);
  document.body.appendChild(root);

  var dock = document.createElement('nav');
  dock.className = 'planner-dock';
  dock.setAttribute('aria-label', 'ניווט התכנון');
  [
    ['plan', 'חיפוש'],
    ['map', 'מפה'],
    ['points', 'נקודות'],
    ['alerts', 'התראות'],
    ['more', 'עוד']
  ].forEach(function (item) {
    var b = document.createElement('button');
    b.type = 'button';
    b.dataset.plan = item[0];
    b.textContent = item[1];
    if (item[0] === 'plan') b.classList.add('on');
    dock.appendChild(b);
  });
  document.body.appendChild(dock);

  var more = document.createElement('div');
  more.className = 'planner-more';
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
      return {kind: 'point', name: name, meta: meta, prob: prob, arrival: arrival, access: access, safety: safety, south: SOUTH.test(meta), hay: name + ' ' + meta, ll: coordsOf(card)};
    }).filter(function (row) { return row.name; });
  }
  function readHot() {
    return Array.prototype.map.call(document.querySelectorAll('#hot-list .hot-item'), function (btn) {
      var name = textOf(btn.querySelector('.hot-name')) || textOf(btn);
      return {kind: 'stream', name: name, prob: textOf(btn.querySelector('.hot-p')), node: btn, south: false, hay: name};
    });
  }
  function matches(row, q) {
    if (!q) return row.kind === 'point' ? row.south : true;
    return row.hay.indexOf(q) !== -1;
  }
  function paintResults() {
    var q = (input.value || '').trim();
    var rows = readHot().concat(readViewpoints()).filter(function (row) { return matches(row, q); });
    rows.sort(function (a, b) {
      if (!q && a.kind !== b.kind) return a.kind === 'point' ? -1 : 1;
      if (a.south !== b.south) return a.south ? -1 : 1;
      return 0;
    });
    while (results.firstChild) results.removeChild(results.firstChild);
    if (!rows.length) {
      var empty = document.createElement('p');
      empty.className = 'planner-empty';
      empty.textContent = q ? 'לא נמצא נחל או נקודה בשם הזה.' : 'טוען נקודות…';
      results.appendChild(empty);
      return;
    }
    var featured = !q;
    rows.slice(0, featured ? 5 : 8).forEach(function (row, idx) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'planner-hit' + (featured && idx === 0 ? ' featured' : '');
      var name = document.createElement('strong');
      name.textContent = row.name;
      var meta = document.createElement('span');
      meta.textContent = row.kind === 'stream'
        ? ('ברשימת המפה · ' + (row.prob || ''))
        : ([row.prob ? 'סיכוי כעת: ' + row.prob : '', row.arrival || row.meta].filter(Boolean).join(' · '));
      b.appendChild(name);
      b.appendChild(meta);
      b.addEventListener('click', function () { openPlace(row); });
      results.appendChild(b);
    });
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
  function focusLatLng(ll) {
    var map = window.__floodPreviewMap;
    if (!map || !ll) return false;
    map.setView(ll, Math.max(map.getZoom(), 12), {animate: false});
    return true;
  }

  function placeMap() {
    var slot = document.getElementById('planner-map-slot');
    var page = document.getElementById('p-map');
    if (!slot || !page || place.hidden) return;
    var box = slot.getBoundingClientRect();
    page.style.position = 'fixed';
    page.style.top = box.top + 'px';
    page.style.left = box.left + 'px';
    page.style.width = box.width + 'px';
    page.style.height = box.height + 'px';
    page.style.zIndex = '1110';
    page.style.display = 'block';
    page.classList.add('on');
    var map = window.__floodPreviewMap;
    if (map && map.invalidateSize) map.invalidateSize();
  }
  function releaseMap() {
    var page = document.getElementById('p-map');
    if (!page) return;
    page.style.position = '';
    page.style.top = '';
    page.style.left = '';
    page.style.width = '';
    page.style.height = '';
    page.style.zIndex = '';
    page.style.display = '';
  }

  function openPlace(row) {
    chosen = row;
    ask.hidden = true;
    place.hidden = false;
    document.body.classList.add('planner-place-open');
    while (placeBody.firstChild) placeBody.removeChild(placeBody.firstChild);
    var kicker = document.createElement('p');
    kicker.className = 'planner-kicker';
    kicker.textContent = row.kind === 'stream' ? 'נחל ברשימת המפה' : 'נקודת תצפית';
    var h = document.createElement('h3');
    h.textContent = row.name;
    placeBody.appendChild(kicker);
    placeBody.appendChild(h);
    if (row.prob) {
      var prob = document.createElement('p');
      prob.className = 'planner-prob';
      prob.textContent = row.kind === 'stream' ? row.prob : ('סיכוי כעת: ' + row.prob);
      placeBody.appendChild(prob);
    }
    [row.meta, row.arrival, row.access ? 'איך מגיעים: ' + row.access : '', row.safety].forEach(function (line) {
      if (!line) return;
      var p = document.createElement('p');
      p.textContent = line;
      placeBody.appendChild(p);
    });
    var full = document.createElement('button');
    full.type = 'button';
    full.className = 'planner-full';
    full.textContent = 'למפה המלאה';
    full.addEventListener('click', function () { goPage('map'); focusChosen(); });
    placeBody.appendChild(full);
    if (typeof show === 'function') show('map');
    setTimeout(function () {
      placeMap();
      focusChosen();
    }, 80);
  }
  function focusChosen() {
    if (!chosen) return;
    if (chosen.node) chosen.node.click();
    else focusLatLng(chosen.ll);
  }
  function showAsk() {
    chosen = null;
    place.hidden = true;
    ask.hidden = false;
    document.body.classList.remove('planner-place-open');
    releaseMap();
    paintResults();
  }

  function setOpen(open) {
    root.hidden = !open;
    document.body.classList.toggle('planner-open', open);
    more.hidden = true;
    if (open) {
      placeChrome();
      if (place.hidden) paintResults();
      else setTimeout(placeMap, 40);
    } else {
      releaseMap();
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

  input.addEventListener('input', paintResults);
  back.addEventListener('click', showAsk);
  dock.addEventListener('click', function (ev) {
    var btn = ev.target.closest('button[data-plan]');
    if (!btn) return;
    if (btn.dataset.plan === 'plan') { setOpen(true); showAsk(); return; }
    if (btn.dataset.plan === 'more') { more.hidden = !more.hidden; return; }
    goPage(btn.dataset.plan);
  });
  more.addEventListener('click', function (ev) {
    var btn = ev.target.closest('button[data-page]');
    if (btn) goPage(btn.dataset.page);
  });

  var hash = (location.hash || '').slice(1);
  setOpen(!hash || hash === 'map');
  paintResults();
  placeChrome();
  var obs = new MutationObserver(function () { if (!root.hidden && place.hidden) paintResults(); });
  ['plist', 'hot-list'].forEach(function (id) {
    var n = document.getElementById(id);
    if (n) obs.observe(n, {childList: true, subtree: true});
  });
  window.addEventListener('resize', function () { placeChrome(); if (!place.hidden) placeMap(); });
  setTimeout(paintResults, 1200);
})();
