/* Briefing home. One dock replaces the default tab bar while the briefing is open.
   Stream lists reuse the app hot list and the probabilities already on viewpoint cards. */
(function () {
  'use strict';
  if (document.documentElement.getAttribute('data-layout') !== 'briefing') return;

  var panel = document.createElement('section');
  panel.id = 'preview-briefing';
  panel.setAttribute('aria-labelledby', 'brief-title');

  var mast = document.createElement('div');
  mast.className = 'brief-mast';
  var title = document.createElement('h2');
  title.id = 'brief-title';
  title.textContent = 'המצב בנחלים';
  var kicker = document.createElement('p');
  kicker.className = 'brief-kicker';
  kicker.id = 'brief-kicker';
  mast.appendChild(title);
  mast.appendChild(kicker);

  var lead = document.createElement('p');
  lead.className = 'brief-lead';
  lead.id = 'brief-lead';

  var status = document.createElement('p');
  status.className = 'brief-status';
  status.id = 'brief-status';

  var hotBlock = document.createElement('div');
  hotBlock.className = 'brief-block';
  var hotH = document.createElement('h3');
  hotH.textContent = 'נחלים מעל 70%';
  var hotList = document.createElement('div');
  hotList.className = 'brief-list';
  hotList.id = 'brief-hot';
  hotBlock.appendChild(hotH);
  hotBlock.appendChild(hotList);

  var topBlock = document.createElement('div');
  topBlock.className = 'brief-block';
  var topH = document.createElement('h3');
  topH.textContent = 'הנקודות עם הסיכוי הגבוה ביותר';
  var topList = document.createElement('div');
  topList.className = 'brief-list';
  topList.id = 'brief-top';
  topBlock.appendChild(topH);
  topBlock.appendChild(topList);

  var etaBlock = document.createElement('div');
  etaBlock.className = 'brief-block';
  var etaH = document.createElement('h3');
  etaH.textContent = 'זרימה והגעה';
  var etaList = document.createElement('div');
  etaList.className = 'brief-list';
  etaList.id = 'brief-eta';
  etaBlock.appendChild(etaH);
  etaBlock.appendChild(etaList);

  panel.appendChild(mast);
  panel.appendChild(lead);
  panel.appendChild(status);
  panel.appendChild(hotBlock);
  panel.appendChild(topBlock);
  panel.appendChild(etaBlock);
  document.body.appendChild(panel);

  var dock = document.createElement('div');
  dock.className = 'brief-dock';
  dock.setAttribute('role', 'navigation');
  dock.setAttribute('aria-label', 'ניווט המצב');
  [
    ['brief', 'המצב'],
    ['map', 'מפה'],
    ['points', 'נקודות'],
    ['alerts', 'התראות'],
    ['set', 'הגדרות']
  ].forEach(function (item) {
    var b = document.createElement('button');
    b.type = 'button';
    b.dataset.brief = item[0];
    b.textContent = item[1];
    if (item[0] === 'brief') b.classList.add('on');
    dock.appendChild(b);
  });
  document.body.appendChild(dock);

  var reopen = document.createElement('button');
  reopen.type = 'button';
  reopen.className = 'brief-reopen';
  reopen.textContent = 'למצב';
  reopen.hidden = true;
  document.body.appendChild(reopen);

  function radarText() {
    var ban = document.getElementById('radar-off-banner');
    if (ban && !ban.hidden && ban.textContent) return ban.textContent;
    return '';
  }
  function cardProb(card) {
    var text = card.textContent || '';
    var m = text.match(/סיכוי כעת:\s*(\d+)%/);
    return m ? Number(m[1]) : -1;
  }
  function emptyNote(host, text) {
    var p = document.createElement('p');
    p.className = 'muted';
    p.textContent = text;
    host.appendChild(p);
  }
  function fillHot() {
    while (hotList.firstChild) hotList.removeChild(hotList.firstChild);
    var src = document.getElementById('hot-list');
    var items = src ? src.querySelectorAll('.hot-item') : [];
    if (!items.length) {
      var muted = src && src.querySelector('.muted');
      emptyNote(hotList, (muted && muted.textContent) || 'טוען את רשימת הנחלים…');
      return;
    }
    Array.prototype.forEach.call(items, function (orig, idx) {
      if (idx > 5) return;
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'brief-row';
      var name = orig.querySelector('.hot-name');
      var prob = orig.querySelector('.hot-p');
      var rank = document.createElement('em');
      rank.textContent = String(idx + 1);
      var n = document.createElement('span');
      n.textContent = name ? name.textContent : orig.textContent;
      var p = document.createElement('strong');
      p.textContent = prob ? prob.textContent : '';
      b.appendChild(rank);
      b.appendChild(n);
      b.appendChild(p);
      b.addEventListener('click', function () {
        goPage('map');
        setTimeout(function () { orig.click(); }, 80);
      });
      hotList.appendChild(b);
    });
  }
  function fillTop() {
    while (topList.firstChild) topList.removeChild(topList.firstChild);
    var cards = Array.prototype.slice.call(document.querySelectorAll('#plist .card'));
    var rows = cards.map(function (card) {
      var name = card.querySelector('h2');
      return {card: card, name: name ? name.textContent : '', p: cardProb(card)};
    }).filter(function (r) { return r.name && r.p >= 0; });
    rows.sort(function (a, b) { return b.p - a.p; });
    if (!rows.length) {
      emptyNote(topList, 'טוען נקודות…');
      return;
    }
    rows.slice(0, 6).forEach(function (row, idx) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'brief-row';
      var rank = document.createElement('em');
      rank.textContent = String(idx + 1);
      var n = document.createElement('span');
      n.textContent = row.name;
      var p = document.createElement('strong');
      p.textContent = row.p + '%';
      b.appendChild(rank);
      b.appendChild(n);
      b.appendChild(p);
      b.addEventListener('click', function () {
        goPage('points');
        setTimeout(function () {
          var q = document.getElementById('q');
          if (q) { q.value = row.name; q.dispatchEvent(new Event('input')); }
        }, 40);
      });
      topList.appendChild(b);
    });
  }
  function fillEta() {
    while (etaList.firstChild) etaList.removeChild(etaList.firstChild);
    var src = document.getElementById('eta-list');
    var buttons = src ? src.querySelectorAll('button') : [];
    if (!buttons.length) {
      var muted = src && src.querySelector('.muted');
      emptyNote(etaList, (muted && muted.textContent) || 'אין כרגע זרימה או הגעה קרובה');
      return;
    }
    Array.prototype.forEach.call(buttons, function (orig) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'brief-row';
      b.textContent = orig.textContent.replace(/\s+/g, ' ').trim();
      b.addEventListener('click', function () {
        goPage('map');
        setTimeout(function () { orig.click(); }, 80);
      });
      etaList.appendChild(b);
    });
  }
  function refreshCopy() {
    var hdr = document.getElementById('hdr');
    kicker.textContent = (hdr && hdr.textContent) ? hdr.textContent : '';
    lead.textContent = radarText();
    lead.hidden = !lead.textContent;
    var hotSrc = document.getElementById('hot-list');
    var hotCount = hotSrc ? hotSrc.querySelectorAll('.hot-item').length : 0;
    var hotMuted = hotSrc && hotSrc.querySelector('.muted');
    if (!hotCount && hotMuted && /טוען/.test(hotMuted.textContent || '')) {
      status.textContent = 'טוען את רשימת הסיכון של המפה';
    } else {
      status.textContent = hotCount
        ? (hotCount === 1 ? 'נחל אחד ברשימת הסיכון של המפה' : hotCount + ' נחלים ברשימת הסיכון של המפה')
        : 'אין כרגע נחלים ברשימת הסיכון של המפה';
    }
    fillHot();
    fillTop();
    fillEta();
  }
  function setOpen(open) {
    panel.hidden = !open;
    dock.hidden = !open;
    document.body.classList.toggle('briefing-open', open);
    reopen.hidden = open;
    if (!open) {
      var m = window.__floodPreviewMap;
      if (m && m.invalidateSize) setTimeout(function () { m.invalidateSize(); }, 60);
    }
  }
  function goPage(page) {
    setOpen(false);
    if (typeof show === 'function') show(page);
  }

  dock.addEventListener('click', function (ev) {
    var btn = ev.target.closest('button[data-brief]');
    if (!btn) return;
    if (btn.dataset.brief === 'brief') {
      setOpen(true);
      refreshCopy();
      return;
    }
    goPage(btn.dataset.brief);
  });
  reopen.addEventListener('click', function () { setOpen(true); refreshCopy(); });

  if (typeof show === 'function' && !show.__briefWrapped) {
    var orig = show;
    var wrapped = function (p) {
      orig(p);
      if (p && p !== 'map') setOpen(false);
    };
    wrapped.__briefWrapped = 1;
    window.show = wrapped;
  }
  var nav = document.querySelector('nav');
  if (nav) {
    nav.addEventListener('click', function () { setOpen(false); });
  }

  var hash = (location.hash || '').slice(1);
  setOpen(!hash || hash === 'map');
  refreshCopy();
  var obs = new MutationObserver(refreshCopy);
  ['plist', 'eta-list', 'hot-list', 'hdr', 'radar-off-banner'].forEach(function (id) {
    var n = document.getElementById(id);
    if (n) obs.observe(n, {childList: true, subtree: true, characterData: true, attributes: true});
  });
  setTimeout(refreshCopy, 900);
  setTimeout(refreshCopy, 2500);
})();
