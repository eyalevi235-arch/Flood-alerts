/* Opt-in preview loader. Default visits do nothing: no theme, no layout, no extra CSS.
   Preview only via ?theme=canyon|night|trail|limestone|pebble|oasis|dawn and/or
   ?layout=atlas|briefing|regions|deck|planner|sheet|hours.
   ?theme=field remains an alias of trail. Combinations are allowed. Unknown values are ignored. */
(function () {
  'use strict';
  var THEMES = {canyon: 'canyon', night: 'night', trail: 'trail', field: 'trail', limestone: 'limestone', pebble: 'pebble', oasis: 'oasis', dawn: 'dawn'};
  var LAYOUTS = {atlas: 1, briefing: 1, regions: 1, deck: 1, planner: 1, sheet: 1, hours: 1};
  var THEME_BASE = {canyon: 'topo', night: 'sat', trail: 'ofm', limestone: 'ofm', pebble: 'ofm', oasis: 'topo', dawn: 'ofm'};
  var params;
  try { params = new URLSearchParams(location.search); } catch (e) { return; }
  var theme = THEMES[params.get('theme') || ''] || '';
  var layout = params.get('layout') || '';
  if (!LAYOUTS[layout]) layout = '';
  if (!theme && !layout) return;
  var hadSavedBase = false;
  try { hadSavedBase = !!localStorage.getItem('basemap'); } catch (e) {}

  var root = document.documentElement;
  if (theme) root.setAttribute('data-theme', theme);
  if (layout) root.setAttribute('data-layout', layout);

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

  if (theme) addCss('./preview/themes/' + theme + '.css', watchMapSize);
  if (layout) addCss('./preview/layouts/' + layout + '.css', watchMapSize);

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
    if (appliedBase || !theme || typeof setMainBase !== 'function') return;
    if (!document.querySelector('#map.leaflet-container')) return;
    var el = mapEl();
    if (!el || el.clientHeight < 40) return;
    appliedBase = true;
    if (hadSavedBase) {
      bumpMap();
      return;
    }
    var kind = THEME_BASE[theme];
    var original = setMainBase;
    setMainBase = function (next) {
      original(next);
      try { localStorage.removeItem('basemap'); } catch (e) {}
    };
    setMainBase(kind);
    setMainBase = original;
    bumpMap();
  }

  window.addEventListener('load', watchMapSize);
  window.addEventListener('resize', bumpMap);
  document.addEventListener('click', function (ev) {
    if (ev.target && ev.target.id === 'gate-ok') setTimeout(watchMapSize, 40);
  });

  if (!layout) return;
  function loadLayout() {
    var s = document.createElement('script');
    s.src = './preview/layouts/' + layout + '.js';
    s.addEventListener('load', function () {
      if (theme !== 'oasis' || layout !== 'deck') return;
      addCss('./preview/radar.css');
      var radar = document.createElement('script');
      radar.src = './preview/radar.js';
      document.body.appendChild(radar);
    });
    document.body.appendChild(s);
  }
  if (document.body) loadLayout();
  else document.addEventListener('DOMContentLoaded', loadLayout);
})();
