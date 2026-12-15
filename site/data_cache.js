// Shared same-origin JSON loader. One GET per URL: callers that ask for the same file at the same time (or soon after)
// share one request and one parsed object. Parsed objects are shared, so callers must treat them as read-only
// (copy before changing). Errors are not cached. Fetch options are unchanged ({cache:'no-cache'}).
// Rejects with the HTTP status (a number) when the response is not ok, like the old per-file helpers did.
(function () {
  'use strict';
  var entries = {};
  // How long a finished answer stays reusable. Geometry never changes within a visit; risk/status files can,
  // so they are reused for a short time only (enough to cover the start-up burst) and then re-requested.
  var STATIC_RE = /\/(channel_segments|channel_segments_nondesert|channel_segments_t[012]|channel_segments_nondesert_t[012]|stream_tiers_index|channel_extensions_desert|channel_extensions_nondesert|small_streams_nd|small_streams_de|israel_border|rivers_context_upper_jordan|basins_display_outside|id_map_nondesert_v2_to_v3b|coverage|segment_accuracy)\.(geo)?json$/;
  var SHORT_MS = 90 * 1000;
  function ttlFor(url) { return STATIC_RE.test(String(url).split('?')[0]) ? Infinity : SHORT_MS; }
  function json(url) {
    var e = entries[url], now = Date.now();
    if (e && (e.at === 0 || now - e.at < ttlFor(url))) return e.p;
    var rec = {at: 0, p: null};
    rec.p = fetch(url, {cache: 'no-cache'}).then(function (r) {
      if (!r.ok) throw r.status;
      return r.json();
    }).then(function (v) {
      rec.at = Date.now();
      return v;
    }, function (err) {
      if (entries[url] === rec) delete entries[url];
      throw err;
    });
    entries[url] = rec;
    return rec.p;
  }
  window.FloodData = {json: json, _entries: entries};
})();
