/* Atlas layout: enter on a full-screen map. Other areas open from a menu sheet.
   Reuses existing nav buttons and show(); does not change data or alert logic. */
(function () {
  'use strict';
  if (document.documentElement.getAttribute('data-layout') !== 'atlas') return;

  function mapRef() { return window.__floodPreviewMap || null; }
  function resizeMap() {
    var m = mapRef();
    if (m && typeof m.invalidateSize === 'function') setTimeout(function () { m.invalidateSize(); }, 60);
  }

  var bar = document.createElement('div');
  bar.className = 'atlas-bar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'ניווט מפה');

  var back = document.createElement('button');
  back.type = 'button';
  back.className = 'atlas-back';
  back.textContent = 'חזרה למפה';
  back.hidden = true;

  var menu = document.createElement('button');
  menu.type = 'button';
  menu.className = 'atlas-menu';
  menu.textContent = 'כלים';
  menu.setAttribute('aria-expanded', 'false');
  menu.setAttribute('aria-controls', 'atlas-nav');

  var nav = document.querySelector('nav');
  if (nav) nav.id = 'atlas-nav';

  bar.appendChild(back);
  bar.appendChild(menu);
  document.body.appendChild(bar);

  function currentPage() {
    var on = document.querySelector('.page.on');
    return on ? on.id.replace(/^p-/, '') : 'map';
  }
  function sync() {
    var page = currentPage();
    var onMap = page === 'map';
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
      var btn = ev.target.closest('button[data-p]');
      if (!btn) return;
      closeMenu();
      setTimeout(sync, 0);
    });
  }

  if (typeof show === 'function' && !show.__atlasWrapped) {
    var orig = show;
    var wrapped = function (p) {
      orig(p);
      closeMenu();
      sync();
    };
    wrapped.__atlasWrapped = 1;
    window.show = wrapped;
  }

  if (!location.hash || location.hash === '#map') {
    if (typeof show === 'function') show('map');
  }
  sync();
  window.addEventListener('resize', resizeMap);
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape') closeMenu();
  });
})();
