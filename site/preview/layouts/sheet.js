/* Sheet: the map stays underneath. A sheet replaces the tab bar and pulls up into the rest of the site. */
(function () {
  'use strict';
  if (document.documentElement.getAttribute('data-layout') !== 'sheet') return;

  var sheet = document.createElement('section');
  sheet.id = 'preview-sheet';
  sheet.setAttribute('aria-label', 'מצב הנחלים');

  var handle = document.createElement('button');
  handle.type = 'button';
  handle.className = 'sheet-handle';
  handle.id = 'sheet-handle';
  handle.setAttribute('aria-expanded', 'false');
  handle.setAttribute('aria-controls', 'sheet-body');
  var grip = document.createElement('span');
  grip.className = 'sheet-grip';
  grip.setAttribute('aria-hidden', 'true');
  var handleText = document.createElement('span');
  handleText.id = 'sheet-handle-text';
  handleText.textContent = 'המצב עכשיו';
  handle.appendChild(grip);
  handle.appendChild(handleText);

  var peek = document.createElement('div');
  peek.className = 'sheet-peek';
  peek.id = 'sheet-peek';

  var body = document.createElement('div');
  body.className = 'sheet-body';
  body.id = 'sheet-body';
  var tabs = document.createElement('div');
  tabs.className = 'sheet-tabs';
  tabs.setAttribute('role', 'tablist');
  [
    ['now', 'מצב'],
    ['points', 'נקודות'],
    ['alerts', 'התראות'],
    ['more', 'עוד']
  ].forEach(function (item, i) {
    var b = document.createElement('button');
    b.type = 'button';
    b.dataset.sheet = item[0];
    b.textContent = item[1];
    b.setAttribute('role', 'tab');
    if (i === 0) b.classList.add('on');
    tabs.appendChild(b);
  });
  var pane = document.createElement('div');
  pane.className = 'sheet-pane';
  pane.id = 'sheet-pane';
  body.appendChild(tabs);
  body.appendChild(pane);

  sheet.appendChild(handle);
  sheet.appendChild(peek);
  sheet.appendChild(body);
  document.body.appendChild(sheet);

  var level = 'peek';
  var tab = 'now';
  var drag = null;

  function textOf(node) {
    return node ? String(node.textContent || '').replace(/\s+/g, ' ').trim() : '';
  }
  function radarText() {
    var ban = document.getElementById('radar-off-banner');
    if (ban && !ban.hidden && ban.textContent) return ban.textContent.trim();
    return '';
  }
  function fillPeek() {
    while (peek.firstChild) peek.removeChild(peek.firstChild);
    var hdr = textOf(document.getElementById('hdr'));
    var hot = document.querySelectorAll('#hot-list .hot-item').length;
    var hotMuted = textOf(document.querySelector('#hot-list .muted'));
    var eta = document.querySelector('#eta-list .eta-item');
    var etaMuted = textOf(document.querySelector('#eta-list .muted'));
    var line1 = document.createElement('p');
    line1.className = 'sheet-peek-main';
    if (eta) {
      var etaName = textOf(eta.querySelector('.eta-item-name'));
      var etaWhen = textOf(eta.querySelector('.eta-item-when, .flow-now-tag, .eta-maybe-tag'));
      line1.textContent = etaWhen ? etaName + ' · ' + etaWhen : (etaName || textOf(eta));
    } else {
      line1.textContent = etaMuted || 'טוען זמני הגעה…';
    }
    var line2 = document.createElement('p');
    line2.className = 'sheet-peek-sub';
    var bits = [];
    if (hdr) bits.push(hdr);
    bits.push(hot ? (hot === 1 ? 'נחל אחד ברשימת הסיכון' : hot + ' נחלים ברשימת הסיכון') : (hotMuted || 'טוען נחלים…'));
    if (radarText()) bits.push(radarText());
    line2.textContent = bits.join(' · ');
    peek.appendChild(line1);
    peek.appendChild(line2);
    handleText.textContent = level === 'peek' ? 'המצב עכשיו' : 'סגור את הגיליון';
  }

  function clearPane() {
    while (pane.firstChild) pane.removeChild(pane.firstChild);
  }
  function addButton(label, onClick) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'sheet-row';
    b.textContent = label;
    b.addEventListener('click', onClick);
    pane.appendChild(b);
  }
  function paintPane() {
    clearPane();
    tabs.querySelectorAll('button').forEach(function (b) {
      b.classList.toggle('on', b.dataset.sheet === tab);
    });
    if (tab === 'now') {
      var hot = document.querySelectorAll('#hot-list .hot-item');
      var title = document.createElement('h3');
      title.textContent = 'נחלים ברשימת המפה';
      pane.appendChild(title);
      if (!hot.length) {
        var empty = document.createElement('p');
        empty.className = 'muted';
        empty.textContent = textOf(document.querySelector('#hot-list .muted')) || 'טוען…';
        pane.appendChild(empty);
      }
      Array.prototype.forEach.call(hot, function (orig, idx) {
        if (idx > 7) return;
        addButton(textOf(orig.querySelector('.hot-name')) + ' · ' + textOf(orig.querySelector('.hot-p')), function () {
          setLevel('peek');
          if (typeof show === 'function') show('map');
          setTimeout(function () { orig.click(); }, 60);
        });
      });
      var etaTitle = document.createElement('h3');
      etaTitle.textContent = 'זרימה והגעה';
      pane.appendChild(etaTitle);
      var etas = document.querySelectorAll('#eta-list .eta-item');
      if (!etas.length) {
        var etaEmpty = document.createElement('p');
        etaEmpty.className = 'muted';
        etaEmpty.textContent = textOf(document.querySelector('#eta-list .muted')) || 'אין כרגע זרימה או הגעה קרובה';
        pane.appendChild(etaEmpty);
      }
      Array.prototype.forEach.call(etas, function (orig) {
        var etaName = textOf(orig.querySelector('.eta-item-name'));
        var etaWhen = textOf(orig.querySelector('.eta-item-when, .flow-now-tag, .eta-maybe-tag'));
        addButton(etaWhen ? etaName + ' · ' + etaWhen : etaName, function () {
          setLevel('peek');
          if (typeof show === 'function') show('map');
          setTimeout(function () { orig.click(); }, 60);
        });
      });
      return;
    }
    [['report', 'דיווח שיטפון'], ['feedback', 'משוב'], ['set', 'הגדרות'], ['map', 'חזרה למפה']].forEach(function (item) {
      addButton(item[1], function () {
        if (typeof show === 'function') show(item[0]);
        setLevel('peek');
      });
    });
  }

  function setLevel(next) {
    level = next;
    sheet.dataset.level = level;
    handle.setAttribute('aria-expanded', level === 'peek' ? 'false' : 'true');
    document.body.classList.toggle('sheet-raised', level !== 'peek');
    fillPeek();
    if (level !== 'peek') paintPane();
    var map = window.__floodPreviewMap;
    if (map && map.invalidateSize) setTimeout(function () { map.invalidateSize(); }, 60);
  }

  handle.addEventListener('click', function () {
    if (level === 'peek') {
      tab = 'now';
      setLevel('full');
    } else {
      setLevel('peek');
    }
  });
  tabs.addEventListener('click', function (ev) {
    var btn = ev.target.closest('button[data-sheet]');
    if (!btn) return;
    tab = btn.dataset.sheet;
    if (tab === 'now' || tab === 'more') paintPane();
    else {
      if (typeof show === 'function') show(tab);
      setLevel('peek');
    }
  });

  handle.addEventListener('pointerdown', function (ev) {
    drag = {y: ev.clientY, level: level};
    handle.setPointerCapture(ev.pointerId);
  });
  handle.addEventListener('pointerup', function (ev) {
    if (!drag) return;
    var dy = ev.clientY - drag.y;
    drag = null;
    if (dy < -28) setLevel('full');
    else if (dy > 28) setLevel('peek');
  });

  if (typeof show === 'function') show('map');
  if (window.matchMedia && window.matchMedia('(min-width: 900px)').matches) {
    tab = 'now';
    setLevel('full');
  } else {
    setLevel('peek');
  }
  fillPeek();
  var obs = new MutationObserver(function () {
    fillPeek();
    if (level !== 'peek' && tab === 'now') paintPane();
  });
  ['hot-list', 'eta-list', 'hdr', 'radar-off-banner'].forEach(function (id) {
    var n = document.getElementById(id);
    if (n) obs.observe(n, {childList: true, subtree: true, characterData: true, attributes: true});
  });
  setTimeout(fillPeek, 1200);
})();
