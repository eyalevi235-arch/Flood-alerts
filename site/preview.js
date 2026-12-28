/* Site design.
   DEFAULT_DESIGN is the one place that chooses the shipped design.
   Set it to 'classic' to restore the previous site for everyone.
   Visitors cannot switch designs from the page or from the URL. */
(function () {
  'use strict';
  var DEFAULT_DESIGN = 'oasis';
  if (DEFAULT_DESIGN !== 'oasis') return;

  var root = document.documentElement;
  root.setAttribute('data-theme', 'oasis');
  root.setAttribute('data-layout', 'deck');
  var hadSavedBase = false;
  try { hadSavedBase = !!localStorage.getItem('basemap'); } catch (e) {}

  function addCss(href, onload) {
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    if (onload) link.addEventListener('load', onload);
    document.head.appendChild(link);
  }

  function mapEl() { return document.getElementById('map'); }
  function bumpMap() {
    var m = window.__floodPreviewMap;
    var el = mapEl();
    if (!m || !el || typeof m.invalidateSize !== 'function') return false;
    if (el.clientWidth < 40 || el.clientHeight < 40) return false;
    var size = m.getSize();
    if (!size || size.x !== el.clientWidth || size.y !== el.clientHeight) m.invalidateSize();
    return m.getSize().y > 40;
  }
  function watchMapSize() {
    var tries = 0;
    (function tick() {
      var ready = bumpMap();
      if (ready) applyThemeBasemap();
      if ((!ready || tries < 8) && ++tries < 50) setTimeout(tick, 120);
    })();
  }

  addCss('./preview/themes/oasis.css', watchMapSize);
  addCss('./preview/layouts/deck.css', watchMapSize);
  addCss('./preview/radar.css');

  if (window.L && typeof L.map === 'function' && !L.__floodPreviewHooked) {
    L.__floodPreviewHooked = 1;
    var origMap = L.map;
    L.map = function (id, opts) {
      var instance = origMap.apply(this, arguments);
      var el = typeof id === 'string' ? document.getElementById(id) : id;
      if (el && el.id === 'map') window.__floodPreviewMap = instance;
      return instance;
    };
  }

  var appliedBase = false;
  function applyThemeBasemap() {
    if (appliedBase || typeof setMainBase !== 'function') return;
    if (!document.querySelector('#map.leaflet-container')) return;
    var el = mapEl();
    if (!el || el.clientHeight < 40) return;
    appliedBase = true;
    if (hadSavedBase) {
      bumpMap();
      return;
    }
    var original = setMainBase;
    setMainBase = function (next) {
      original(next);
      try { localStorage.removeItem('basemap'); } catch (e) {}
    };
    setMainBase('topo');
    setMainBase = original;
    bumpMap();
  }

  window.addEventListener('load', watchMapSize);
  window.addEventListener('resize', bumpMap);
  document.addEventListener('click', function (ev) {
    if (ev.target && ev.target.id === 'gate-ok') setTimeout(watchMapSize, 40);
  });

  function loadDeck() {
    var s = document.createElement('script');
    s.src = './preview/layouts/deck.js';
    s.addEventListener('load', function () {
      var radar = document.createElement('script');
      radar.src = './preview/radar.js';
      document.body.appendChild(radar);
    });
    document.body.appendChild(s);
  }
  if (document.body) loadDeck();
  else document.addEventListener('DOMContentLoaded', loadDeck);
})();
