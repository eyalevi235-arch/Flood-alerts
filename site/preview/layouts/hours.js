/* Hours: a vertical timeline grouped by the arrival text the app already printed. */
(function () {
  'use strict';
  if (document.documentElement.getAttribute('data-layout') !== 'hours') return;

  var SOUTH = /מדבר יהודה|ים המלח|ערבה|נגב|דרום/;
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

  var stage = document.createElement('div');
  stage.className = 'hours-stage';
  stage.id = 'hours-stage';
  root.appendChild(head);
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
  function etaItems() {
    return Array.prototype.map.call(document.querySelectorAll('#eta-list .eta-item'), function (btn) {
      var when = textOf(btn.querySelector('.eta-item-when, .flow-now-tag, .eta-maybe-tag'));
      var flowing = !!(btn.querySelector('.flow-now-tag, .eta-maybe-tag')) || /זורם עכשיו|כנראה זורם/.test(when);
      return {
        name: textOf(btn.querySelector('.eta-item-name')) || textOf(btn),
        when: when,
        flowing: flowing,
        node: btn,
        south: false
      };
    });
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
  function bucketOf(text) {
    if (/זורם עכשיו|כנראה זורם|היה צפוי/.test(text)) return 'now';
    if (/מחר/.test(text)) return 'tomorrow';
    if (/בעוד ~\d+ דקות|בקרוב/.test(text)) return 'day';
    var hours = text.match(/בעוד ~([\d.]+) שעות/);
    if (hours && Number(hours[1]) < 24) return 'day';
    if (text) return 'after';
    return '';
  }
  function sortSouth(rows) {
    return rows.sort(function (a, b) {
      if (!!a.south !== !!b.south) return a.south ? -1 : 1;
      return 0;
    });
  }
  function groups() {
    var eta = etaItems();
    var points = readViewpoints();
    var used = {};
    var now = [];
    var day = [];
    eta.forEach(function (row) {
      var point = points.filter(function (p) { return row.name.indexOf(p.name) !== -1; })[0];
      if (point) {
        used[point.name] = 1;
        row.south = point.south;
        row.meta = point.meta;
        row.prob = point.prob;
        row.ll = point.ll;
      }
      if (row.flowing || /היה צפוי/.test(row.when)) now.push(row);
      else day.push(row);
    });
    var tomorrow = [];
    var after = [];
    points.forEach(function (point) {
      if (!point.arrival || used[point.name]) return;
      var bucket = bucketOf(point.arrival);
      var row = {
        name: point.name,
        when: point.arrival,
        meta: point.meta,
        prob: point.prob,
        south: point.south,
        ll: point.ll
      };
      if (bucket === 'now') now.push(row);
      else if (bucket === 'day') day.push(row);
      else if (bucket === 'tomorrow') tomorrow.push(row);
      else if (bucket === 'after') after.push(row);
    });
    return [
      {id: 'now', title: now.some(function (row) { return row.flowing; }) ? 'עכשיו' : 'השעה שצוינה', empty: 'אין כרגע נקודה שמסומנת כזורמת, ואין שעה שכבר עברה.', rows: sortSouth(now)},
      {id: 'day', title: 'ביממה הקרובה', empty: textOf(document.querySelector('#eta-list .muted')) || 'אין כרגע זמן הגעה ביממה הקרובה.', rows: sortSouth(day)},
      {id: 'tomorrow', title: 'מחר', empty: 'אין כרגע נקודה שהכרטיס שלה מציין הגעה מחר.', rows: sortSouth(tomorrow)},
      {id: 'after', title: 'אחרי מחר', empty: 'אין כרגע נקודה עם זמן הגעה אחרי מחר.', rows: sortSouth(after)}
    ];
  }

  function focusLatLng(ll) {
    var map = window.__floodPreviewMap;
    if (!map || !ll) return;
    map.setView(ll, Math.max(map.getZoom(), 12), {animate: false});
  }

  function paint() {
    var hdr = document.getElementById('hdr');
    kicker.textContent = textOf(hdr);
    while (stage.firstChild) stage.removeChild(stage.firstChild);
    groups().forEach(function (group) {
      var section = document.createElement('section');
      section.className = 'hours-block';
      section.dataset.bucket = group.id;
      var h = document.createElement('h3');
      h.textContent = group.title;
      var count = document.createElement('span');
      count.textContent = group.rows.length ? String(group.rows.length) : '';
      h.appendChild(count);
      section.appendChild(h);
      if (!group.rows.length) {
        var empty = document.createElement('p');
        empty.className = 'hours-empty';
        empty.textContent = /טוען/.test(textOf(document.querySelector('#eta-list .muted'))) && (group.id === 'now' || group.id === 'day')
          ? 'טוען זמני הגעה…'
          : group.empty;
        section.appendChild(empty);
      }
      group.rows.slice(0, 6).forEach(function (row) {
        var card = document.createElement('article');
        card.className = 'hours-card' + (row.south ? ' south' : '');
        var name = document.createElement('h4');
        name.textContent = row.name;
        var when = document.createElement('p');
        when.className = 'hours-when';
        when.textContent = row.when || '';
        var meta = document.createElement('p');
        meta.className = 'hours-meta';
        meta.textContent = row.meta || '';
        card.appendChild(name);
        if (when.textContent) card.appendChild(when);
        if (row.prob) {
          var prob = document.createElement('p');
          prob.className = 'hours-prob';
          prob.textContent = 'סיכוי כעת: ' + row.prob;
          prob.style.color = riskColor(row.prob);
          card.appendChild(prob);
        }
        if (meta.textContent) card.appendChild(meta);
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
        card.appendChild(go);
        section.appendChild(card);
      });
      stage.appendChild(section);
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
