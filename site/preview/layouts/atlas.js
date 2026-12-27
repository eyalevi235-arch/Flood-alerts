/* Atlas: map first. The existing nav buttons open from one tools control. */
(function () {
  'use strict';
  if (document.documentElement.getAttribute('data-layout') !== 'atlas') return;

  function resizeMap() {
    var m = window.__floodPreviewMap;
    if (m && m.invalidateSize) setTimeout(function () { m.invalidateSize(); }, 60);
  }

  var bar = document.createElement('div');
  bar.className = 'atlas-bar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'ניווט');

  var back = document.createElement('button');
  back.type = 'button';
  back.className = 'atlas-back';
  back.textContent = 'מפה';
  back.hidden = true;

  var menu = document.createElement('button');
  menu.type = 'button';
  menu.className = 'atlas-menu';
  menu.textContent = 'כלים';
  menu.setAttribute('aria-expanded', 'false');
  menu.setAttribute('aria-controls', 'atlas-nav');

  var nav = document.querySelector('nav');
  if (nav) {
    nav.id = 'atlas-nav';
    var sheetHead = document.createElement('div');
    sheetHead.className = 'atlas-sheet-head';
    sheetHead.textContent = 'כלים';
    nav.insertBefore(sheetHead, nav.firstChild);
  }
  bar.appendChild(back);
  bar.appendChild(menu);
  document.body.appendChild(bar);

  function pageId() {
    var on = document.querySelector('.page.on');
    return on ? on.id.replace(/^p-/, '') : 'map';
  }
  function sync() {
    var onMap = pageId() === 'map';
    document.body.classList.toggle('atlas-on-map', onMap);
    back.hidden = onMap;
    if (onMap) resizeMap();
  }
  function closeMenu() {
    document.body.classList.remove('atlas-menu-open');
    menu.setAttribute('aria-expanded', 'false');
  }

  menu.addEventListener('click', function () {
    var open = !document.body.classList.contains('atlas-menu-open');
    document.body.classList.toggle('atlas-menu-open', open);
    menu.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  back.addEventListener('click', function () {
    closeMenu();
    if (typeof show === 'function') show('map');
    sync();
  });
  if (nav) {
    nav.addEventListener('click', function (ev) {
      if (!ev.target.closest('button[data-p]')) return;
      closeMenu();
      setTimeout(sync, 0);
    });
  }
  if (typeof show === 'function' && !show.__atlasWrapped) {
    var orig = show;
    var wrapped = function (p) { orig(p); closeMenu(); sync(); };
    wrapped.__atlasWrapped = 1;
    window.show = wrapped;
  }
  if (!location.hash || location.hash === '#map') {
    if (typeof show === 'function') show('map');
  }
  sync();
  window.addEventListener('resize', resizeMap);
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') closeMenu(); });
})();
