/* Opt-in preview loader. Default visits do nothing: no theme, no layout, no extra CSS.
   Preview only via ?theme=canyon|night|field|limestone and/or ?layout=atlas|briefing|regions.
   Combinations are allowed. Unknown values are ignored. */
(function () {
  'use strict';
  var THEMES = {canyon: 1, night: 1, field: 1, limestone: 1};
  var LAYOUTS = {atlas: 1, briefing: 1, regions: 1};
  var params;
  try { params = new URLSearchParams(location.search); } catch (e) { return; }
  var theme = params.get('theme') || '';
  var layout = params.get('layout') || '';
  if (!THEMES[theme]) theme = '';
  if (!LAYOUTS[layout]) layout = '';
  if (!theme && !layout) return;

  var root = document.documentElement;
  if (theme) root.setAttribute('data-theme', theme);
  if (layout) root.setAttribute('data-layout', layout);

  function addCss(href) {
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    document.head.appendChild(link);
  }
  if (theme) addCss('./preview/themes/' + theme + '.css');
  if (layout) addCss('./preview/layouts/' + layout + '.css');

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
  function bumpMap() {
    var m = window.__floodPreviewMap;
    if (m && typeof m.invalidateSize === 'function') m.invalidateSize();
  }
  window.addEventListener('load', function () {
    setTimeout(bumpMap, 80);
    setTimeout(bumpMap, 400);
  });

  if (!layout) return;
  function loadLayout() {
    var s = document.createElement('script');
    s.src = './preview/layouts/' + layout + '.js';
    document.body.appendChild(s);
  }
  if (document.body) loadLayout();
  else document.addEventListener('DOMContentLoaded', loadLayout);
})();
