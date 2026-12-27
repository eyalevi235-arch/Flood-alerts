/* Briefing layout: open on a textual situation summary built from UI already on the page.
   Map, lists, and every existing control stay reachable. */
(function () {
  'use strict';
  if (document.documentElement.getAttribute('data-layout') !== 'briefing') return;

  var panel = document.createElement('section');
  panel.id = 'preview-briefing';
  panel.setAttribute('aria-labelledby', 'brief-title');

  var kicker = document.createElement('p');
  kicker.className = 'brief-kicker';
  kicker.id = 'brief-kicker';

  var title = document.createElement('h2');
  title.id = 'brief-title';
  title.textContent = 'מה המצב עכשיו';

  var lead = document.createElement('p');
  lead.id = 'brief-lead';

  var hotBlock = document.createElement('div');
  hotBlock.className = 'brief-block';
  var hotH = document.createElement('h3');
  hotH.textContent = 'נחלים מעל 70%';
  var hotList = document.createElement('div');
  hotList.className = 'brief-list';
  hotList.id = 'brief-hot';
  hotBlock.appendChild(hotH);
  hotBlock.appendChild(hotList);

  var etaBlock = document.createElement('div');
  etaBlock.className = 'brief-block';
  var etaH = document.createElement('h3');
  etaH.textContent = 'זרימה וזמני הגעה';
  var etaList = document.createElement('div');
  etaList.className = 'brief-list';
  etaList.id = 'brief-eta';
  etaBlock.appendChild(etaH);
  etaBlock.appendChild(etaList);

  var actions = document.createElement('div');
  actions.className = 'brief-actions';
  function act(label, page, primary) {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (primary) b.className = 'brief-primary';
    b.addEventListener('click', function () { go(page); });
    actions.appendChild(b);
  }
  act('למפה', 'map', true);
  act('נקודות', 'points');
  act('התראות', 'alerts');
  act('דיווח', 'report');
  act('משוב', 'feedback');
  act('הגדרות', 'set');

  panel.appendChild(kicker);
  panel.appendChild(title);
  panel.appendChild(lead);
  panel.appendChild(hotBlock);
  panel.appendChild(etaBlock);
  panel.appendChild(actions);
  document.body.appendChild(panel);

  var reopen = document.createElement('button');
  reopen.type = 'button';
  reopen.className = 'brief-reopen';
  reopen.textContent = 'לתדריך';
  reopen.hidden = true;
  document.body.appendChild(reopen);

  function radarText() {
    var ban = document.getElementById('radar-off-banner');
    if (ban && !ban.hidden && ban.textContent) return ban.textContent;
    return 'המפה משלבת תחזית ומכ״ם כשהנתונים זמינים.';
  }
  function fillFrom(srcSel, dest, emptyText) {
    while (dest.firstChild) dest.removeChild(dest.firstChild);
    var src = document.querySelector(srcSel);
    if (!src) {
      dest.appendChild(document.createTextNode(emptyText));
      return;
    }
    var buttons = src.querySelectorAll('button');
    if (!buttons.length) {
      var muted = src.querySelector('.muted');
      var p = document.createElement('p');
      p.className = 'muted';
      p.textContent = (muted && muted.textContent) || emptyText;
      dest.appendChild(p);
      return;
    }
    buttons.forEach(function (orig) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = orig.textContent.replace(/\s+/g, ' ').trim();
      b.addEventListener('click', function () {
        go('map');
        setTimeout(function () { orig.click(); }, 80);
      });
      dest.appendChild(b);
    });
  }
  function refreshCopy() {
    var hdr = document.getElementById('hdr');
    kicker.textContent = (hdr && hdr.textContent) ? hdr.textContent : 'טוען את המצב…';
    lead.textContent = radarText() + ' אפשר לקרוא קודם את הסיכום, ואז לפתוח את המפה או את שאר הכלים.';
    fillFrom('#hot-list', hotList, 'טוען נחלים…');
    fillFrom('#eta-list', etaList, 'טוען זמני הגעה…');
  }

  function setOpen(open) {
    panel.hidden = !open;
    document.body.classList.toggle('briefing-open', open);
    reopen.hidden = open;
    if (!open) {
      var m = window.__floodPreviewMap;
      if (m && m.invalidateSize) setTimeout(function () { m.invalidateSize(); }, 60);
    }
  }
  function go(page) {
    setOpen(false);
    if (typeof show === 'function') show(page);
  }

  reopen.addEventListener('click', function () { setOpen(true); refreshCopy(); });

  if (typeof show === 'function' && !show.__briefWrapped) {
    var orig = show;
    var wrapped = function (p) {
      orig(p);
      if (p !== 'map') setOpen(false);
    };
    wrapped.__briefWrapped = 1;
    window.show = wrapped;
  }

  var nav = document.querySelector('nav');
  if (nav) {
    nav.addEventListener('click', function () { setOpen(false); });
  }

  var hash = (location.hash || '').slice(1);
  var startOpen = !hash || hash === 'map';
  setOpen(startOpen);
  refreshCopy();

  var obs = new MutationObserver(refreshCopy);
  ['hot-list', 'eta-list', 'hdr', 'radar-off-banner'].forEach(function (id) {
    var n = document.getElementById(id);
    if (n) obs.observe(n, {childList: true, subtree: true, characterData: true, attributes: true});
  });
  setTimeout(refreshCopy, 800);
  setTimeout(refreshCopy, 2500);
})();
