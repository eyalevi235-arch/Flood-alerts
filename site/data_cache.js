// Shared same-origin JSON loader. One GET per URL: callers that ask for the same file at the same time (or soon after)
// share one request and one parsed object. Parsed objects are shared, so callers must treat them as read-only
// (copy before changing). Errors are not cached. Ordinary fetches use {cache:'no-cache'}.
// A user refresh (window.FLOOD_REFRESH, set from sessionStorage or ?refresh=) adds ?v= to forecast/risk/radar
// URLs and fetches those with {cache:'no-store'}. Geometry stays on the normal revalidating path.
// Rejects with the HTTP status (a number) when the response is not ok, like the old per-file helpers did.
(function () {
  'use strict';
  try {
    var token = '';
    if (typeof sessionStorage !== 'undefined' && sessionStorage) {
      token = sessionStorage.getItem('flood_refresh') || '';
      if (token) sessionStorage.removeItem('flood_refresh');
    }
    if (!token && typeof location !== 'undefined' && location && typeof location.search === 'string' && location.search.indexOf('refresh=') !== -1 && typeof URLSearchParams !== 'undefined') {
      var fromQuery = new URLSearchParams(location.search).get('refresh') || '';
      if (/^\d+$/.test(fromQuery)) token = fromQuery;
    }
    if (/^\d+$/.test(token)) {
      window.FLOOD_REFRESH = token;
      if (typeof history !== 'undefined' && history && history.replaceState && typeof location !== 'undefined' && location && typeof URL === 'function') {
        var clean = new URL(location.href);
        if (clean.searchParams.has('refresh')) {
          clean.searchParams.delete('refresh');
          history.replaceState(null, '', clean.pathname + clean.search + clean.hash);
        }
      }
    }
  } catch (err) {}
  var entries = {};
  // How long a finished answer stays reusable. Geometry never changes within a visit; risk/status files can,
  // so they are reused for a short time only (enough to cover the start-up burst) and then re-requested.
  var STATIC_RE = /\/(channel_segments|channel_segments_nondesert|channel_segments_t[012]|channel_segments_nondesert_t[012]|stream_tiers_index|channel_extensions_desert|channel_extensions_nondesert|small_streams_nd|small_streams_de|israel_border|rivers_context_upper_jordan|basins_display_outside|id_map_nondesert_v2_to_v3b|coverage|segment_accuracy)\.(geo)?json$/;
  // Forecast/risk outputs and the radar flag file. Only these get a cache-busting query on an explicit refresh.
  var VOLATILE_RE = /(?:^|\/)(?:segment_risk(?:_nondesert)?|segment_radar|risk_live|risk_nondesert|alerts_(?:latest|demo)|flowing_now|eta_latest|radar_coverage|far_latest|segment_duration(?:_nondesert)?|config)\.(?:geo)?json(?:$|\?)/;
  var SHORT_MS = 90 * 1000;
  function ttlFor(url) { return STATIC_RE.test(String(url).split('?')[0]) ? Infinity : SHORT_MS; }
  function bust(url) {
    var t = window.FLOOD_REFRESH;
    var s = String(url);
    if (!t || !/^\d+$/.test(String(t))) return s;
    var hash = '', hi = s.indexOf('#');
    if (hi >= 0) { hash = s.slice(hi); s = s.slice(0, hi); }
    if (!VOLATILE_RE.test(s) || /[?&]v=/.test(s)) return s + hash;
    return s + (s.indexOf('?') >= 0 ? '&' : '?') + 'v=' + encodeURIComponent(t) + hash;
  }
  function cacheMode(url) {
    return (window.FLOOD_REFRESH && VOLATILE_RE.test(String(url).split('#')[0])) ? 'no-store' : 'no-cache';
  }
  function json(url) {
    var key = bust(url);
    var e = entries[key], now = Date.now();
    if (e && (e.at === 0 || now - e.at < ttlFor(url))) return e.p;
    var rec = {at: 0, p: null};
    rec.p = fetch(key, {cache: cacheMode(key)}).then(function (r) {
      if (!r.ok) throw r.status;
      return r.json();
    }).then(function (v) {
      rec.at = Date.now();
      return v;
    }, function (err) {
      if (entries[key] === rec) delete entries[key];
      throw err;
    });
    entries[key] = rec;
    return rec.p;
  }
  window.FloodData = {json: json, bust: bust, _entries: entries};
})();
