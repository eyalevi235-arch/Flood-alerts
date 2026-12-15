// Animated flow waves on streams with segment probability p >= 0.7
// Only when the flow is actual or imminent: a confirmed "זורם עכשיו" tag, radar ETA status 3
// ("כנראה זורם עכשיו"), arrival within the next FLOW_NEAR_H hours (the project's ~3 h lead-time goal),
// or an arrival that already passed but is still inside the estimated flow duration.
// A hot segment whose arrival is later (forecast only) gets no moving wave: it is drawn with a static,
// pale, thin dotted overlay (.flood-flow-later) so it does not look like flow happening now.
// (same set as today's red dots and the "above 70%" panel — not the usually-lower
// alert threshold thrFor, which is typically ~0.3).
// Direction: segment coordinates are stored upstream -> downstream (tools/precompute_segments*.py, stage 3),
// and each segment ends at the start of its downstream segment, so segments are chained end -> start.
// A Leaflet polyline overlay uses one shared CSS stroke-dashoffset animation (no per-frame JS), stepped (6 steps) to keep repaint cost low.
// At most FLOW_MAX_SEGS animated segments; if more are hot, prefer those in the current map view.
// Paused when the tab or map page is hidden. prefers-reduced-motion: static dashed line + mid-stream arrow.
(function () {
  'use strict';
  var FLOW_THR = 0.7, FLOW_MAX_SEGS = 150, gen = 0, layer = null, cached = [], viewTimer = 0;
  var FLOW_NEAR_H = 3, LATER_GRACE_H = 6, clockTimer = 0;
  var reduceMq = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
  var reduce = !!(reduceMq && reduceMq.matches);
  function j(u) { return FloodData.json(u).catch(function () { return null; }); }
  function flowAny(r) {
    if (!r || !r.p) return false;
    for (var i = 0; i < r.p.length; i++) { var v = Number(r.p[i]); if (isFinite(v) && v >= FLOW_THR) return true; }
    return false;
  }

  function nnum(v) { if (v == null || v === '') return null; var n = Number(v); return isFinite(n) ? n : null; }
  // Hours from now until the segment's forecast arrival, from the arrival datetime when known.
  function segLeadH(r, id, north, now) {
    if (!r) return null;
    var FS = window.FlowStatus;
    if (!north && FS && FS.arrivalForSegment && FS.leadHours) {
      try {
        var when0 = null, em0 = r.em ? r.em[id] : -1;
        if (em0 != null && em0 !== -1 && r.t0) when0 = new Date((r.t0 + em0 * 60) * 1000);
        var info = FS.arrivalForSegment(id, when0, r.lead ? r.lead[id] : null);
        if (info && info.source === 'radar') {
          if (info.st === 3) return {now: true, lead: 0};
          var lr = FS.leadHours(info);
          if (lr != null) return {now: false, lead: lr};
        }
      } catch (e) {}
    }
    var em = r.em ? nnum(r.em[id]) : null;
    if (em != null && em !== -1 && r.t0) return {now: false, lead: ((r.t0 + em * 60) * 1000 - now) / 3600000};
    var lead = r.lead ? nnum(r.lead[id]) : null;
    if (lead == null) return null;
    // lead counts from the forecast issue time: shift to now.
    if (r.t0) lead -= (now - r.t0 * 1000) / 3600000;
    return {now: false, lead: lead};
  }
  // 'flow' = actual / imminent (moving wave), 'later' = forecast only (static pale dots).
  function flowPhase(line, data, now) {
    var north = line.region === 'north';
    var id = line.id;
    var FS = window.FlowStatus;
    if (!north && FS && FS.flowingAtSeg && FS.flowingAtSeg(id)) return 'flow';
    var r = north ? data.northRisk : data.risk;
    var a = segLeadH(r, id, north, now);
    if (!a) return 'later';
    if (a.now) return 'flow';
    var lead = a.lead;
    if (lead <= FLOW_NEAR_H && lead >= 0) return 'flow';
    if (lead < 0) {
      var d = north ? data.northDur : data.dur;
      var dur = d && Array.isArray(d.dur) ? nnum(d.dur[id]) : null;
      if (dur == null && d && Array.isArray(d.duration)) dur = nnum(d.duration[id]);
      if (-lead <= (dur != null && dur > 0 ? dur : LATER_GRACE_H)) return 'flow';
    }
    return 'later';
  }
  function key(c) { return c[0].toFixed(4) + ',' + c[1].toFixed(4); }
  function ll(pts) {
    var out = [];
    for (var i = 0; i < pts.length; i++) out.push([pts[i][1], pts[i][0]]);
    return out;
  }
  function boundsOf(pts) {
    var w = pts[0][0], e = pts[0][0], s = pts[0][1], n = pts[0][1];
    for (var i = 1; i < pts.length; i++) {
      var x = pts[i][0], y = pts[i][1];
      if (x < w) w = x; if (x > e) e = x;
      if (y < s) s = y; if (y > n) n = y;
    }
    return L.latLngBounds([s, w], [n, e]);
  }
  // Every connected upstream -> downstream chain of hot segments (not only the longest per name).
  function chains(segs) {
    var byStart = {}, isNext = {};
    // Chain only segments in the same phase, so a forecast-only stretch never inherits the moving wave.
    segs.forEach(function (s, i) { byStart[s.phase + '|' + key(s.coords[0])] = i; });
    segs.forEach(function (s, i) { var n = byStart[s.phase + '|' + key(s.coords[s.coords.length - 1])]; if (n != null && n !== i) { s.next = n; isNext[n] = 1; } });
    var out = [];
    segs.forEach(function (s, i) {
      if (isNext[i]) return;
      var pts = [], seen = {}, k = i, maxP = 0, nSeg = 0, phase = segs[i].phase;
      while (k != null && !seen[k]) {
        seen[k] = 1;
        var sg = segs[k];
        pts = pts.concat(pts.length ? sg.coords.slice(1) : sg.coords);
        if (sg.p > maxP) maxP = sg.p;
        nSeg++;
        k = sg.next;
      }
      if (pts.length >= 2 && nSeg) out.push({pts: pts, p: maxP, nSeg: nSeg, bounds: boundsOf(pts), phase: phase});
    });
    out.sort(function (a, b) { return b.p - a.p; });
    return out;
  }
  function collect(data) {
    var segs = [], now = Date.now();
    linesForSnap(data).forEach(function (line) {
      if (line.ext || !line.coords || line.coords.length < 2) return;
      var r = line.region === 'north' ? data.northRisk : data.risk;
      if (!r || !r.p || line.id < 0 || line.id >= r.p.length) return;
      var p = Number(r.p[line.id]);
      if (!isFinite(p) || p < FLOW_THR) return;
      segs.push({coords: line.coords, p: p, phase: flowPhase(line, data, now)});
    });
    return chains(segs);
  }
  function inView(b) { return !map || !b || map.getBounds().intersects(b); }
  function pick(list) {
    var total = 0, i;
    for (i = 0; i < list.length; i++) total += list[i].nSeg;
    var src = list;
    if (total > FLOW_MAX_SEGS) {
      var vis = [];
      for (i = 0; i < list.length; i++) if (inView(list[i].bounds)) vis.push(list[i]);
      if (vis.length) src = vis;
    }
    var out = [], n = 0;
    for (i = 0; i < src.length && n < FLOW_MAX_SEGS; i++) {
      if (n + src[i].nSeg > FLOW_MAX_SEGS && n > 0) break;
      out.push(src[i]);
      n += src[i].nSeg;
    }
    return out;
  }
  function path(pts) {
    var cum = [0], lat0 = pts[0][1] * Math.PI / 180;
    for (var i = 1; i < pts.length; i++) {
      var dx = (pts[i][0] - pts[i - 1][0]) * Math.cos(lat0), dy = pts[i][1] - pts[i - 1][1];
      cum.push(cum[i - 1] + Math.sqrt(dx * dx + dy * dy));
    }
    return {pts: pts, cum: cum, len: cum[cum.length - 1]};
  }
  function at(pa, f) {
    var d = f * pa.len, c = pa.cum, lo = 1;
    while (lo < c.length - 1 && c[lo] < d) lo++;
    var a = pa.pts[lo - 1], b = pa.pts[lo], seg = c[lo] - c[lo - 1], t = seg ? (d - c[lo - 1]) / seg : 0;
    return [a[1] + (b[1] - a[1]) * t, a[0] + (b[0] - a[0]) * t];
  }
  function clear() { if (layer) { map.removeLayer(layer); layer = null; } }
  function visible() { var pg = document.getElementById('p-map'); return document.visibilityState !== 'hidden' && (!pg || pg.classList.contains('on')); }
  var moving = false;
  function syncPause() {
    document.body.classList.toggle('flood-flow-paused', !visible() || moving);
  }
  function setMoving(v) { moving = v; syncPause(); }
  function draw(list) {
    clear();
    syncPause();
    if (!list.length) return;
    if (!map.getPane('flowPane')) { var pn = map.createPane('flowPane'); pn.style.zIndex = 450; pn.style.pointerEvents = 'none'; }
    layer = L.layerGroup().addTo(map);
    list.forEach(function (g) {
      if (!g.pts || g.pts.length < 2) return;
      L.polyline(ll(g.pts), {
        pane: 'flowPane',
        className: g.phase === 'later' ? 'flood-flow-later' : (reduce ? 'flood-flow-wave-static' : 'flood-flow-wave'),
        color: '#e7f7ff',
        weight: g.phase === 'later' ? 2 : 4.5,
        opacity: g.phase === 'later' ? 0.7 : 0.95,
        lineCap: 'butt',
        lineJoin: 'round',
        interactive: false,
        bubblingMouseEvents: false
      }).addTo(layer);
      if (!reduce || g.phase === 'later') return;
      var pa = path(g.pts);
      if (!(pa.len > 0)) return;
      var m = at(pa, 0.5), m2 = at(pa, Math.min(1, 0.5 + 0.02));
      var p1 = map.project(m, 10), p2 = map.project(m2, 10);
      var deg = Math.atan2(p2.y - p1.y, p2.x - p1.x) * 180 / Math.PI;
      var icon = L.divIcon({className: 'flow-arrow', html: '<span>➤</span>', iconSize: [18, 18], iconAnchor: [9, 9]});
      var mk = L.marker(m, {icon: icon, pane: 'flowPane', interactive: false, keyboard: false}).addTo(layer);
      var el = mk.getElement();
      if (el && el.firstChild) el.firstChild.style.transform = 'rotate(' + deg.toFixed(0) + 'deg)';
    });
  }
  function redrawView() { if (cached.length) draw(pick(cached)); }
  function onView() {
    if (viewTimer) clearTimeout(viewTimer);
    viewTimer = setTimeout(function () { viewTimer = 0; redrawView(); }, 160);
  }
  function refresh() {
    var g0 = ++gen;
    Promise.all([j('data/segment_risk.json'), northEnabled() ? j('data/segment_risk_nondesert.json') : Promise.resolve(null)]).then(function (rr) {
      if (g0 !== gen) return;
      if (!flowAny(rr[0]) && !flowAny(rr[1])) { cached = []; clear(); return; }
      return (typeof loadTapDataFlow === 'function' ? loadTapDataFlow() : loadTapData()).then(function (data) {
        if (g0 !== gen) return;
        cached = collect(data);
        draw(pick(cached));
      });
    }).catch(function () {});
  }
  function onReduce(e) {
    reduce = !!(e && e.matches);
    if (cached.length) draw(pick(cached));
  }
  document.addEventListener('visibilitychange', syncPause);
  // Re-evaluate the phase every 5 minutes, so a forecast-only segment switches to the moving wave when its arrival gets close.
  clockTimer = setInterval(function () { if (visible()) refresh(); }, 300000);
  window.addEventListener('hashchange', function () { setTimeout(syncPause, 60); });
  if (reduceMq) {
    if (reduceMq.addEventListener) reduceMq.addEventListener('change', onReduce);
    else if (reduceMq.addListener) reduceMq.addListener(onReduce);
  }
  var tries = 0;
  (function wait() {
    if (typeof map === 'undefined' || !map || typeof loadTapData !== 'function' || typeof riskL === 'undefined' || !riskL) { if (++tries < 300) setTimeout(wait, 200); return; }
    map.on('moveend', onView);
    map.on('zoomend', onView);
    // Freeze the wave while the map is panned or zoomed, so the browser repaints only for the move itself.
    map.on('movestart zoomstart', function () { setMoving(true); });
    map.on('moveend zoomend', function () { setMoving(false); });
    refresh();
    ['per', 'north'].forEach(function (id) { var n = document.getElementById(id); if (n) n.addEventListener('change', refresh); });
  })();
  // Slow-device guard: the wave is a CSS animation that the browser repaints on the main thread.
  // On a weak computer (no GPU, busy CPU) that can saturate the page, so it freezes. A 1 s timer that
  // keeps firing late means the page is overloaded: switch the wave off for this visit (the line stays
  // dashed and static). Timers are not throttled while the tab is visible, so lateness = real load.
  // Sampling starts 15 s in, so the one-off heavy first draw of the map is not counted.
  setTimeout(function guard() {
    var last = Date.now(), late = [], WIN = 6, NEED = 3, LATE_MS = 400;
    var timer = setInterval(function () {
      var now = Date.now(), lag = now - last - 1000;
      last = now;
      if (document.visibilityState === 'hidden') { late = []; return; }
      late.push(lag > LATE_MS ? 1 : 0);
      if (late.length > WIN) late.shift();
      var n = 0;
      for (var i = 0; i < late.length; i++) n += late[i];
      if (n >= NEED) { document.body.classList.add('flood-flow-off'); clearInterval(timer); }
    }, 1000);
  }, 15000);
  window.flowMarkersRefresh = refresh;
})();
