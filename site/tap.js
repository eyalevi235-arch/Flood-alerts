// Tap any map location for a basin estimate. Saved points stay on the device and ride along in the push subscription.
var tapCache = null, myLayer = null, suppressTapClick = false;

function loadMyPoints() {
  try {
    var raw = JSON.parse(localStorage.myPoints || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter(function (p) {
      if (!p || !/^M[a-z0-9]{6,16}$/.test(p.id) || !inIsrael(Number(p.lat), Number(p.lon))) return false;
      var seg = parseInt(p.seg, 10);
      if (isFinite(seg) && seg >= 0 && seg <= 20000) return true;
      return /^[0-9]{3,8}$/.test(String(p.sid)) && isFinite(Number(p.along));
    }).slice(0, 8);
  } catch (e) { return []; }
}
function storeMyPoints(list) {
  localStorage.myPoints = JSON.stringify(list.slice(0, 8));
  if (typeof syncSub === 'function') syncSub(false);
  drawMyPoints();
  renderMyPointList();
  if (window.FloodTiers && window.FloodTiers.apply) window.FloodTiers.apply();
}
function myPointsPayload() {
  return loadMyPoints().map(function (p) {
    if (!p) return null;
    var lat = Math.round(Number(p.lat) * 1e5) / 1e5, lon = Math.round(Number(p.lon) * 1e5) / 1e5;
    var seg = parseInt(p.seg, 10);
    if (p.out_of_coverage) return null;
    if (isFinite(seg) && seg >= 0 && seg <= 20000) {
      var row = {id: p.id, seg: seg, sid: String(p.sid || ''), lat: lat, lon: lon};
      if (p.region === 'north_center') {
        row.region = 'north_center';
        if (p.nd_geom_version) row.nd_geom_version = p.nd_geom_version;
      } else if (p.dg_geom_version) row.dg_geom_version = p.dg_geom_version;
      return row;
    }
    return {id: p.id, sid: String(p.sid), along: Math.round(Number(p.along) * 1000) / 1000, lat: lat, lon: lon};
  }).filter(Boolean);
}
function loadTapData() {
  tapWanted = null; // full geometry requested: later partial builds include every tier
  if (tapFullP) return tapFullP;
  if (tapCache && !tapPartial) return tapCache;
  tapFullP = buildTapData(null);
  tapCache = tapFullP;
  tapPartial = false;
  return tapFullP;
}
var tapFullP = null, tapPartial = false, tapWanted = undefined;
// Flow waves (>= 70%) only need the tiers that hold such segments; load those tiers only (SW v93).
function loadTapDataFlow() {
  if (tapFullP) return tapFullP;
  if (tapCache) return tapCache;
  tapCache = flowTiers().then(function (w) { if (tapFullP) return tapFullP; tapWanted = w; tapPartial = !!w; return buildTapData(w); });
  return tapCache;
}
function flowTiers() {
  function j(u) { return FloodData.json(u).catch(function () { return null; }); }
  return Promise.all([j('data/stream_tiers_index.json'), j('data/segment_risk.json'), j('data/segment_risk_nondesert.json')]).then(function (a) {
    var ix = a[0];
    if (!ix || typeof ix.desert !== 'string' || typeof ix.north !== 'string') return null;
    var w = {desert: [true, false, false], north: [true, false, false]};
    [['desert', a[1]], ['north', a[2]]].forEach(function (rp) {
      var r = rp[1];
      if (!r || !Array.isArray(r.p)) return;
      r.p.forEach(function (v, i) { if (Number(v) >= 0.7) { var t = i < ix[rp[0]].length ? Number(ix[rp[0]].charAt(i)) : -1; if (t >= 0 && t <= 2) w[rp[0]][t] = true; else { w[rp[0]][1] = true; w[rp[0]][2] = true; } } });
    });
    return w;
  }).catch(function () { return null; });
}
function buildTapData(wanted) {
  if (tapCache && false) return tapCache;
  // Shared loader (data_cache.js): same file requested elsewhere = one request, one parsed copy (read-only here).
  function geo(url) { return FloodData.json(url).catch(function (e) { if (typeof e === 'number') return {features: []}; throw e; }); }
  // Zoom tiers (SW v93): the display splits each channel file into tier files that also carry its extensions (ext=1).
  // Tap loads all tiers (only when tap data is first needed) and gets the same features as the old full file + extensions file.
  function tierGeo(urls, fallback) {
    var region = urls[0].indexOf('nondesert') >= 0 ? 'north' : 'desert';
    var w = tapWanted === undefined ? wanted : tapWanted;
    return Promise.all(urls.map(function (u, t) { if (w && !w[region][t]) return Promise.resolve({features: [], _skip: true}); return FloodData.json(u).catch(function () { return null; }); })).then(function (parts) {
      var head = parts.filter(function (g) { return g && !g._skip; })[0];
      if (parts.some(function (g) { return !g || !Array.isArray(g.features); })) return geo(fallback);
      parts = parts.map(function (g) { return g._skip ? {features: []} : g; });
      if (head && head !== parts[0]) parts = [head].concat(parts);
      var feats = [];
      parts.forEach(function (g) { feats = feats.concat(g.features); });
      var out = {};
      for (var k in parts[0]) if (k !== 'features') out[k] = parts[0][k];
      out.type = 'FeatureCollection';
      out.features = feats;
      out._withExt = true;
      return out;
    });
  }
  function jsonOr(url, dflt) { return FloodData.json(url).catch(function () { return dflt; }); }
  tapCache = Promise.all([
    geo('data/risk_live.geojson'),
    tierGeo(['data/channel_segments_t0.geojson', 'data/channel_segments_t1.geojson', 'data/channel_segments_t2.geojson'], 'data/channel_segments.geojson'),
    jsonOr('data/segment_risk.json', null),
    tierGeo(['data/channel_segments_nondesert_t0.geojson', 'data/channel_segments_nondesert_t1.geojson', 'data/channel_segments_nondesert_t2.geojson'], 'data/channel_segments_nondesert.geojson'),
    jsonOr('data/segment_risk_nondesert.json', null),
    jsonOr('data/id_map_nondesert_v2_to_v3b.json', {}),
    geo('data/coverage.geojson'),
    fetch((window.FloodData && FloodData.bust) ? FloodData.bust('data/risk_nondesert.geojson') : 'data/risk_nondesert.geojson', {cache: window.FLOOD_REFRESH ? 'no-store' : 'no-cache'}).then(function (r) { return r.ok ? r.text() : ''; }).then(function (t) {
      if (!t) return {features: []};
      try { return JSON.parse(t.replace(/\bNaN\b/g, 'null')); } catch (e) { return {features: []}; }
    }).catch(function () { return {features: []}; }),
    null, // small streams (low order): loaded on demand at zoom >= 11, see ensureTapExtras
    null,
    geo('data/channel_extensions_desert.geojson').catch(function () { return {features: []}; }),
    geo('data/channel_extensions_nondesert.geojson').catch(function () { return {features: []}; }),
    // Flow duration (model estimate). Missing until the first hourly run writes them: null, no error.
    jsonOr('data/segment_duration.json', null),
    jsonOr('data/segment_duration_nondesert.json', null),
    jsonOr('data/basins_display_outside.geojson', null),
    null, // segment accuracy: loaded with the first tap popup, see ensureTapExtras
    (typeof loadSegmentRadar === 'function' ? loadSegmentRadar() : Promise.resolve(null))
  ]).then(function (pair) {
    pair[0] = applyBasinDisplayOverride(pair[0], pair[14]);
    var nahal = {};
    (pair[0].features || []).forEach(function (f) {
      var p = f.properties || {};
      if (p.sid != null && p.main_nahal) nahal[String(p.sid)] = String(p.main_nahal);
    });
    var lines = [];
    (pair[1].features || []).forEach(function (f) {
      var g = f.geometry, p = f.properties || {};
      if (!g || g.type !== 'LineString' || !g.coordinates || g.coordinates.length < 2) return;
      var id = parseInt(p.id, 10);
      if (!isFinite(id) || Number(p.ext) === 1) return;
      lines.push({coords: g.coordinates, id: id, name: p.name || '', nameHe: p.name_he || '', flowsInto: p.flows_into || '', mainNahal: p.main_nahal || '', area: Number(p.a), basin: p.b != null ? String(p.b) : '', region: 'desert', perennial: false});
    });
    var northLines = [];
    (pair[3].features || []).forEach(function (f) {
      var g = f.geometry, p = f.properties || {};
      if (!g || g.type !== 'LineString' || !g.coordinates || g.coordinates.length < 2) return;
      var id = parseInt(p.id, 10);
      if (!isFinite(id) || Number(p.hidden) === 1 || Number(p.ext) === 1) return;
      northLines.push({coords: g.coordinates, id: id, name: p.name || '', nameHe: p.name_he || '', flowsInto: p.flows_into || '', mainNahal: p.main_nahal || '', area: Number(p.a), basin: p.b != null ? String(p.b) : '', region: 'north', perennial: p.perennial != null ? !!p.perennial : (p.p === 1 || p.p === true)});
    });
    // Display-only extensions (ext=1): snap like a channel, but carry src_seg's id so risk/saving use the model segment.
    // An extension of a perennial src_seg hides/unsnaps with it when the perennial checkbox is off (team-lead decision).
    [[pair[1] && pair[1]._withExt ? {features: (pair[1].features || []).filter(function (f) { return f.properties && Number(f.properties.ext) === 1; })} : pair[10], lines], [pair[3] && pair[3]._withExt ? {features: (pair[3].features || []).filter(function (f) { return f.properties && Number(f.properties.ext) === 1; })} : pair[11], northLines]].forEach(function (pr) {
      var byId = {};
      pr[1].forEach(function (l) { if (!(l.id in byId)) byId[l.id] = l; });
      ((pr[0] && pr[0].features) || []).forEach(function (f) {
        var g = f.geometry, p = f.properties || {};
        if (!g || g.type !== 'LineString' || !g.coordinates || g.coordinates.length < 2 || Number(p.ext) !== 1) return;
        var src = byId[parseInt(p.src_seg, 10)];
        if (!src) return;
        pr[1].push({coords: g.coordinates, id: src.id, name: src.name, nameHe: src.nameHe, flowsInto: src.flowsInto, mainNahal: src.mainNahal, area: src.area, basin: src.basin, region: src.region, perennial: !!src.perennial, srcPerennial: src.perennial, ext: true, extNote: String(p.note || 'הערכה לפי התחנה במעלה')});
      });
    });
    var geomVersion = (pair[3] && pair[3].nd_geom_version) || (typeof ND_GEOM_VERSION !== 'undefined' ? ND_GEOM_VERSION : 'v3e');
    var northSids = {};
    var northSub = {};
    northLines.forEach(function (line) { if (line.basin) northSids[line.basin] = 1; });
    ((pair[7] && pair[7].features) || []).forEach(function (f) {
      var sid = f.properties && f.properties.sid;
      if (sid != null) { northSids[String(sid)] = 1; if (f.properties.sub) northSub[String(sid)] = f.properties.sub; }
    });
    var smallLines = [];
    return {smallLines: smallLines, nahal: nahal, lines: lines, northLines: northLines, risk: pair[2], northRisk: pair[4], dur: pair[12], northDur: pair[13], fc: pair[0], coverage: (pair[6] && pair[6].features) || [], northSids: northSids, northSub: northSub, idMap: pair[5] || {}, ndGeomVersion: geomVersion, dgGeomVersion: (pair[1] && pair[1].desert_geom_version) || DESERT_GEOM_VERSION, acc: {}, radar: pair[16] || window._radarFlags || null};
  });
  return tapCache;
}
// Parts of the tap data that only a tap popup needs, loaded on demand instead of at start-up:
// segment accuracy (badge) and the small low-order streams (used by smallHit, zoom >= 11 only).
// Both end up on the same data object, so smallHit/accRecord read them exactly as before.
var SMALL_STREAM_MINZ = 11;
function ensureTapExtras(data) {
  if (!data) return Promise.resolve(data);
  var jobs = [];
  if (!data._accP) {
    data._accP = FloodData.json('data/segment_accuracy.json').catch(function () { return {}; }).then(function (a) { data.acc = a || {}; });
  }
  jobs.push(data._accP);
  if (!data._smallP && typeof map !== 'undefined' && map && map.getZoom() >= SMALL_STREAM_MINZ) {
    var srcs = [['data/small_streams_nd.geojson', 'north'], ['data/small_streams_de.geojson', 'desert']];
    data._smallP = Promise.all(srcs.map(function (s) {
      return FloodData.json(s[0]).catch(function () { return {features: []}; });
    })).then(function (arr) {
      var out = [];
      arr.forEach(function (g, i) {
        ((g && g.features) || []).forEach(function (f) {
          var geom = f.geometry, d = parseInt(f.properties && f.properties.d, 10);
          if (geom && geom.type === 'LineString' && geom.coordinates && geom.coordinates.length > 1 && isFinite(d)) out.push({coords: geom.coordinates, d: d, region: srcs[i][1]});
        });
      });
      data.smallLines = out;
    });
  }
  if (data._smallP) jobs.push(data._smallP);
  return Promise.all(jobs).then(function () { return data; });
}
// Stream title on every tap: "נחל X (יובל של Y)" or just the name.
// Y is flows_into, which holds the true direct parent from docs/stream_hierarchy.csv
// (tools/apply_stream_hierarchy.py). A main stream whose flows_into is the sea, the Dead Sea,
// the Kinneret or another terminal basin gets no parent. Only when flows_into is empty do we
// walk the downstream chain (coords are upstream -> downstream) to the first segment with a
// different name. Unnamed segments use "ערוץ ללא שם", plus a parent when one is found.
// Perennial/ephemeral stays out of the name.
function bareStream(value) {
  return String(value || '').replace(/^נחל\s+/, '').replace(/^נהר\s+/, '').trim();
}
function placeName(value) {
  var s = String(value || '').replace(/[\u0000-\u001f<>]/g, '').trim();
  if (!s) return '';
  if (s.indexOf('נחל ') === 0 || s.indexOf('נהר ') === 0) return s;
  var body = s.replace(/^ה/, '');
  if (/^(ים|מפרץ)(\s|$)/.test(s) || /^(ים|מפרץ)(\s|$)/.test(body)) return s;
  return 'נחל ' + s;
}
function isTerminalWater(value) {
  var t = bareStream(value);
  if (!t) return true;
  return /^(ה)?ים(\s|$)/.test(t) || /ים המלח|ים סוף|ים התיכון/.test(t) || /^מפרץ/.test(t) || /^(ה)?כנרת$/.test(t) ||
    /^(מלחת|ערבת|בקעת|קע|ביצת|בריכות)\s/.test(t) || /^סיני$/.test(t);
}
function parentLabel(value) {
  var s = bareStream(value).replace(/[\u0000-\u001f<>]/g, '');
  if (!s) return '';
  if (/^ה/.test(s) || /^(ים|מפרץ)/.test(s)) return s;
  return 'ה' + s;
}
function coordKey(c) { return c[0].toFixed(4) + ',' + c[1].toFixed(4); }
function downIndex(data, region) {
  if (!data) return {};
  var k = region === 'north' ? '_downN' : '_downD';
  if (data[k]) return data[k];
  var lines = region === 'north' ? (data.northLines || []) : (data.lines || []);
  var byStart = {};
  lines.forEach(function (l) {
    if (!l.coords || l.coords.length < 2) return;
    byStart[coordKey(l.coords[0])] = l;
  });
  data[k] = byStart;
  return byStart;
}
function lineName(line) {
  return String((line && (line.nameHe || line.name)) || '').trim();
}
function parentStream(line, data) {
  var my = bareStream(lineName(line));
  var explicit = String((line && line.flowsInto) || '').trim();
  if (explicit && !isTerminalWater(explicit) && bareStream(explicit) !== my) return explicit;
  // A named stream with an explicit terminal (or self) flows_into is a main stream: no parent.
  if (explicit && my) return '';
  if (!data || !line || !line.coords || line.coords.length < 2) return '';
  var idx = downIndex(data, line.region === 'north' ? 'north' : 'desert');
  var seen = {}, k = line, n = 0;
  while (k && n++ < 400) {
    var idk = (k.region || '') + ':' + k.id + (k.ext ? ':x' : '');
    if (seen[idk]) break;
    seen[idk] = 1;
    var nxt = idx[coordKey(k.coords[k.coords.length - 1])];
    if (!nxt || nxt === k) break;
    var nm = lineName(nxt);
    if (nm && !isTerminalWater(nm) && bareStream(nm) !== my) return nm;
    k = nxt;
  }
  return '';
}
function withParent(name, parent) {
  if (!parent || bareStream(parent) === bareStream(name)) return name;
  return name + ' (יובל של ' + parentLabel(parent) + ')';
}
function unnamedLabel(line, nahal, data) {
  return withParent('ערוץ ללא שם', parentStream(line, data));
}
function segmentTitle(line, data) {
  var name = lineName(line);
  if (!name) return null;
  return {title: withParent(placeName(name), parentStream(line, data))};
}
function distLabel(m) {
  if (m >= 1000) return (m / 1000).toFixed(1) + ' ק"מ';
  return Math.round(m) + ' מ׳';
}
function streamTitle(nahal) {
  var s = String(nahal || '').replace(/[\u0000-\u001f<>]/g, '').trim();
  if (!s) return 'ערוץ';
  return s.indexOf('נחל') === 0 ? s : 'נחל ' + s;
}
var snapGfx = null;
function clearSnapGfx() {
  if (snapGfx) { map.removeLayer(snapGfx.group); snapGfx = null; }
}
function showSnapGfx(tapLat, tapLon, markLat, markLon, onDragEnd) {
  clearSnapGfx();
  var group = L.layerGroup().addTo(map);
  var moved = _hav(tapLat, tapLon, markLat, markLon) > 0.015;
  var line = L.polyline([[tapLat, tapLon], [markLat, markLon]], {color: '#0b4f6c', weight: 2, dashArray: '6 6', interactive: false, opacity: moved ? 1 : 0}).addTo(group);
  if (moved) L.circleMarker([tapLat, tapLon], {radius: 5, color: '#0b4f6c', weight: 2, fillColor: '#fff', fillOpacity: 1, interactive: false}).addTo(group);
  var marker = L.marker([markLat, markLon], {draggable: true, zIndexOffset: 800, icon: L.divIcon({className: 'pin', iconSize: [18, 18], iconAnchor: [9, 9]})}).addTo(group);
  marker.on('dragstart', function () { suppressTapClick = true; });
  marker.on('drag', function () {
    if (!snapGfx || !snapGfx.line) return;
    var p = marker.getLatLng();
    snapGfx.line.setLatLngs([[tapLat, tapLon], [p.lat, p.lng]]);
  });
  marker.on('dragend', function () {
    var p = marker.getLatLng();
    suppressTapClick = true;
    if (onDragEnd) onDragEnd(p.lat, p.lng);
  });
  snapGfx = {group: group, line: line || null, marker: marker, tapLat: tapLat, tapLon: tapLon};
}
function northEnabled() {
  var box = document.getElementById('north');
  return !box || box.checked;
}
function perennialEnabled() {
  var box = document.getElementById('per');
  return !!(box && box.checked);
}
function linesForSnap(data) {
  var lines = data.lines || [];
  if (northEnabled() && data.northLines && data.northLines.length) {
    var per = perennialEnabled();
    return lines.concat(per ? data.northLines : data.northLines.filter(function (l) { return !l.perennial; }));
  }
  return lines;
}
// Popup choice only: a tap this close to a drawn stream opens that stream, not the basin.
var TAP_STREAM_REACH_M = 300;
function streamIdentity(line) {
  var name = ((line && (line.nameHe || line.name)) || '').trim();
  if (name) return (line.region || 'desert') + '|n|' + name;
  return (line.region || 'desert') + '|id|' + (line && line.id);
}
function nameSegmentHits(hits, lines, data) {
  var named = [], seen = {};
  var nahal = (data && data.nahal) || {};
  hits.forEach(function (h) {
    var line = lines[h.index];
    if (!line) return;
    var key = (line.region || 'desert') + ':' + line.id;
    if (seen[key]) return;
    seen[key] = 1;
    var area = isFinite(line.area) ? line.area : null;
    var titled = segmentTitle(line, data);
    var label = titled ? titled.title : unnamedLabel(line, nahal, data);
    named.push({name: label, stream: line.nameHe || line.name || '', lat: h.lat, lon: h.lon, distM: h.distM, seg: line.id, area: area, basin: line.basin, region: line.region || 'desert', perennial: !!line.perennial, ext: !!line.ext, extNote: line.extNote || ''});
  });
  return named;
}
// One entry per named stream, at the closest segment and snapped point to the tap.
function nameNearbyStreams(hits, lines, data) {
  var named = [], seen = {};
  var nahal = (data && data.nahal) || {};
  hits.forEach(function (h) {
    var line = lines[h.index];
    if (!line) return;
    var key = streamIdentity(line);
    if (seen[key]) return;
    seen[key] = 1;
    var area = isFinite(line.area) ? line.area : null;
    var titled = segmentTitle(line, data);
    var label = titled ? titled.title : unnamedLabel(line, nahal, data);
    named.push({name: label, stream: line.nameHe || line.name || '', lat: h.lat, lon: h.lon, distM: h.distM, seg: line.id, area: area, basin: line.basin, region: line.region || 'desert', perennial: !!line.perennial, ext: !!line.ext, extNote: line.extNote || ''});
  });
  return named;
}
function tapStreamChoices(lines, lat, lon, data, reachM) {
  var reach = reachM == null ? TAP_STREAM_REACH_M : reachM;
  var ranked = nearestStreams(lines || [], lat, lon, reach, 400);
  return {tol: reach, lines: lines, ranked: ranked, choices: nameNearbyStreams(ranked, lines, data || {})};
}
function fmtHours(h) {
  if (h == null || !isFinite(h)) return null;
  if (h < 0.25) return 'פחות מרבע שעה';
  var n = Math.round(h);
  if (n <= 1) return 'כשעה';
  return 'כ-' + n + ' שעות';
}
function parseIsrael(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(s || ''));
  if (!m) return null;
  var y = +m[1], mo = +m[2], d = +m[3], h = +m[4], mi = +m[5];
  var asUTC = Date.UTC(y, mo - 1, d, h, mi);
  var dtf = new Intl.DateTimeFormat('en-US', {timeZone: 'Asia/Jerusalem', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'});
  var parts = {};
  dtf.formatToParts(new Date(asUTC)).forEach(function (p) { parts[p.type] = p.value; });
  var seen = Date.UTC(+parts.year, +parts.month - 1, +parts.day, (+parts.hour) % 24, +parts.minute);
  return new Date(asUTC - (seen - asUTC));
}
function ilClock(date) {
  try {
    return new Intl.DateTimeFormat('he-IL', {timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'}).format(date);
  } catch (e) { return ''; }
}
function attrPadBottom() {
  var mapEl = document.getElementById('map');
  var node = document.querySelector('#map .ui-attr-wrap, #map .leaflet-control-attribution');
  if (!mapEl || !node || node.offsetParent === null) return 120;
  var mapR = mapEl.getBoundingClientRect();
  var attrR = node.getBoundingClientRect();
  // Leaflet pads from the map edge; keep a gap above the credits bar.
  var fromBottom = Math.ceil(mapR.bottom - attrR.top) + 10;
  return Math.max(120, fromBottom);
}
function tapPopupOptions(popW) {
  var padTop = 200, padBottom = attrPadBottom();
  var mapEl = document.getElementById('map');
  var mapH = (mapEl && mapEl.clientHeight) || (window.innerHeight || 600);
  var maxH = Math.max(140, mapH - padTop - padBottom - 80);
  return {
    maxWidth: popW,
    maxHeight: maxH,
    autoPan: true,
    autoPanPaddingTopLeft: L.point(12, padTop),
    autoPanPaddingBottomRight: L.point(12, padBottom)
  };
}
function openTap(lat, lon) {
  if (!map || !isFinite(lat) || !isFinite(lon)) return;
  var box = el('div');
  box.appendChild(el('div', null, 'בודקים את הערוץ…'));
  var popW = Math.min(250, Math.max(160, (window.innerWidth || 320) - 36));
  L.popup(tapPopupOptions(popW)).setLatLng([lat, lon]).setContent(box).openOn(map);
  loadTapData().then(ensureTapExtras).then(function (data) {
    resolveTap(box, lat, lon, lat, lon, data, true);
  }).catch(function () {
    box.textContent = 'לא הצלחנו לטעון את שכבת הערוצים.';
  });
}
function hitsWithin(data, lat, lon) {
  return tapStreamChoices(linesForSnap(data), lat, lon, data, TAP_STREAM_REACH_M);
}
function smallHit(data, lat, lon, tol) {
  if (!map || map.getZoom() < 11 || !data.smallLines || !data.smallLines.length) return null;
  var ne = northEnabled();
  var cand = data.smallLines.filter(function (l) { return ne || l.region !== 'north'; });
  var r = closestStreams(cand, lat, lon, 1)[0];
  if (!r || r.distM > tol) return null;
  var sl = cand[r.index], pool = sl.region === 'north' ? (data.northLines || []) : (data.lines || []);
  var mi = -1;
  for (var i = 0; i < pool.length; i++) if (pool[i].id === sl.d) { mi = i; break; }
  if (mi < 0) return null;
  if (pool[mi].perennial && !perennialEnabled()) return null;
  var named = nameSegmentHits([{index: mi, lat: r.lat, lon: r.lon, distM: r.distM}], pool, data)[0];
  if (!named) return null;
  var down = named.stream || named.name || '';
  named.name = withParent('יובל קטן', down);
  named.area = null;
  return named;
}
function resolveTap(box, tapLat, tapLon, lat, lon, data, fresh) {
  var hit = hitsWithin(data, lat, lon);
  if (hit.choices.length) {
    var picked = hit.choices[0];
    if (fresh) {
      showSnapGfx(tapLat, tapLon, picked.lat, picked.lon, function (la, lo) {
        resolveTap(box, tapLat, tapLon, la, lo, data, false);
      });
    } else if (snapGfx) {
      if (snapGfx.marker) snapGfx.marker.setLatLng([picked.lat, picked.lon]);
      if (snapGfx.line) {
        var show = _hav(tapLat, tapLon, picked.lat, picked.lon) > 0.015;
        snapGfx.line.setStyle({opacity: show ? 1 : 0});
        snapGfx.line.setLatLngs([[tapLat, tapLon], [picked.lat, picked.lon]]);
      }
    }
    paintTap(box, tapLat, tapLon, picked, hit.choices, data, picked.lat, picked.lon, hit.tol);
    return;
  }
  if (fresh) {
    showSnapGfx(tapLat, tapLon, lat, lon, function (la, lo) {
      resolveTap(box, tapLat, tapLon, la, lo, data, false);
    });
  } else if (snapGfx) {
    if (snapGfx.marker) snapGfx.marker.setLatLng([lat, lon]);
    if (snapGfx.line) snapGfx.line.setStyle({opacity: 0});
  }
  var smallTol = (typeof map !== 'undefined' && map && typeof map.getZoom === 'function')
    ? snapToleranceMeters(lat, map.getZoom()) : SNAP_MOUSE.m;
  var small = smallHit(data, lat, lon, smallTol);
  if (small) {
    if (fresh && snapGfx && snapGfx.marker) snapGfx.marker.setLatLng([small.lat, small.lon]);
    paintTap(box, tapLat, tapLon, small, [small], data, small.lat, small.lon, hit.tol);
    return;
  }
  data._snapLines = hit.lines;
  paintBasin(box, lat, lon, data, hit.ranked[0] || null);
}
function segRisk(data, seg, region) {
  var north = region === 'north' || region === 'north_center';
  var r = north ? data.northRisk : data.risk;
  if (!r || !r.p || seg < 0 || seg >= r.p.length) return null;
  var em = r.em ? r.em[seg] : -1;
  var when = null;
  if (em != null && em !== -1 && r.t0) when = new Date((r.t0 + em * 60) * 1000);
  var pr = parseRisk(r.p[seg]);
  if (pr == null) return null;
  return {p: pr, lead: r.lead ? r.lead[seg] : null, tp: r.tp ? r.tp[seg] : null, tm: r.tm ? r.tm[seg] : null, when: when, strong: r.strong ? r.strong[seg] : 0, sub: north && r.sub ? r.sub[seg] : null};
}
function segDuration(data, seg, region) {
  var r = (region === 'north' || region === 'north_center') ? data.northDur : data.dur;
  if (!r || !Array.isArray(r.dur) || seg == null || seg < 0 || seg >= r.dur.length) return null;
  var h = r.dur[seg];
  if (h == null || !isFinite(Number(h))) return null;
  var lo = r.lo ? r.lo[seg] : null, hi = r.hi ? r.hi[seg] : null, cat = r.cat ? r.cat[seg] : null;
  var label = (Array.isArray(r.cat_labels) && cat != null) ? r.cat_labels[cat] : (r.cat_labels && cat != null ? r.cat_labels[String(cat)] : null);
  return {h: Number(h), lo: lo == null ? null : Number(lo), hi: hi == null ? null : Number(hi), label: label || null};
}
// Duration shows only at/above the site's alert threshold for the region (app.js thrFor: config desert_alert_thr, north/center, or the user's own).
function atAlertThr(prob, region, sub) {
  if (prob == null || !isFinite(prob) || typeof thrFor !== 'function') return false;
  return prob >= thrFor({region: region, sub: sub});
}
function durHours(h) { return h < 1 ? 'פחות משעה' : 'כ-' + Math.round(h) + ' שעות'; }
function appendDuration(root, d) {
  if (!d || !isFinite(d.h)) return;
  root.appendChild(el('div', null, 'משך זרימה משוער: ' + durHours(d.h)));
}
// Basin popup: flow_duration_* merged into the basin feature if present, else the basin's own segments (they inherit the basin outlet value).
function basinDuration(data, p) {
  var h = Number(p.flow_duration_h);
  if (p.flow_duration_h != null && isFinite(h)) {
    var lo = p.flow_duration_lo != null ? p.flow_duration_lo : p.flow_duration_h_lo, hi = p.flow_duration_hi != null ? p.flow_duration_hi : p.flow_duration_h_hi;
    return {h: h, lo: lo == null ? null : Number(lo), hi: hi == null ? null : Number(hi), label: p.flow_duration_cat_he || null};
  }
  var sid = String(p.sid), pools = [[data.lines, 'desert'], [data.northLines, 'north']];
  for (var i = 0; i < pools.length; i++) {
    var ls = pools[i][0] || [];
    for (var k = 0; k < ls.length; k++) if (ls[k].basin === sid) { var d = segDuration(data, ls[k].id, pools[i][1]); if (d) return d; }
  }
  return null;
}
function paintTap(box, tapLat, tapLon, picked, choices, data, lat, lon, tol) {
  while (box.firstChild) box.removeChild(box.firstChild);
  if (map._popup) map._popup.setLatLng([lat, lon]);
  if (!picked) {
    box.appendChild(el('b', null, 'אין ערוץ במפה'));
    box.appendChild(el('p', 'muted', 'שכבת הערוצים לא נטענה, אז אין חישוב לנקודה.'));
    if (map._popup) map._popup.update();
    return;
  }
  if (choices && choices.length > 1) {
    box.appendChild(el('div', 'muted', 'יותר מערוץ אחד בטווח של ' + Math.round(tol) + ' מ׳. בחרו:'));
    choices.forEach(function (c) {
      var area = c.area == null ? '' : ' · ' + (c.area < 10 ? c.area.toFixed(1) : Math.round(c.area)) + ' קמ"ר';
      var b = el('button', 'btn alt', c.name + area + ' · ' + distLabel(c.distM));
      b.type = 'button';
      b.addEventListener('click', function (ev) {
        if (ev) {
          ev.__vp = 1;
          if (ev.stopPropagation) ev.stopPropagation();
          if (ev.preventDefault) ev.preventDefault();
        }
        suppressTapClick = true;
        if (snapGfx && snapGfx.marker) snapGfx.marker.setLatLng([c.lat, c.lon]);
        if (snapGfx && snapGfx.line) snapGfx.line.setLatLngs([[tapLat, tapLon], [c.lat, c.lon]]);
        paintTap(box, tapLat, tapLon, c, choices, data, c.lat, c.lon, tol);
        setTimeout(function () { suppressTapClick = false; }, 0);
      });
      box.appendChild(b);
    });
  }
  fillSegment(box, picked, data, tol);
  if (map._popup) map._popup.update();
}
var TAP_ICONS = {
  flood: '<svg viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r="6.2"/><path d="M9 5.2v4.2l2.6 1.5"/></svg>',
  prob: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M4.6 13.2a6 6 0 1 1 8.8 0"/><path d="M9 9.2V5.2"/><circle cx="9" cy="9.2" r="1"/></svg>',
  radar: '<svg viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="12.2" r="1.15" fill="currentColor" stroke="none"/><path d="M5.4 9.6a5 5 0 0 1 7.2 0"/><path d="M3.4 7.4a8 8 0 0 1 11.2 0"/></svg>'
};
function segmentRadarOn(data, hit) {
  if (!hit || hit.seg == null) return false;
  var flags = (data && data.radar) || (typeof window !== 'undefined' ? window._radarFlags : null);
  var region = hit.region === 'north' ? 'north' : 'desert';
  if (typeof radarFlagAt === 'function') return radarFlagAt(flags, region, hit.seg);
  if (!flags || flags.ok === false) return false;
  var arr = region === 'north' ? flags.nondesert : flags.desert;
  return !!(arr && arr[hit.seg] === true);
}
function appendRadarMark(root, data, hit) {
  if (!segmentRadarOn(data, hit)) return;
  var row = el('div', 'tap-radar');
  var ic = el('div', 'tap-radar-svg');
  ic.innerHTML = TAP_ICONS.radar;
  row.appendChild(ic);
  row.appendChild(document.createTextNode('גשם נמדד במכ״ם'));
  root.appendChild(row);
}
// Same threshold the map uses to color/fade a line (config desert / north-center),
// not the user's personal alert threshold. Otherwise a faded forecast-only line
// can open a popup that never says it is forecast-only (e.g. "שיטפון: לא צפוי").
function mapFlagThr(region, sub) {
  if (region === 'north' || region === 'north_center') {
    return typeof northThrFor === 'function' ? northThrFor(sub) : 0.3;
  }
  return (typeof DESERT_THR === 'number') ? DESERT_THR : 0.086;
}
function mapFlagged(prob, region, sub) {
  return prob != null && isFinite(prob) && prob >= mapFlagThr(region, sub);
}
function forecastOnlyHit(hit, risk) {
  if (!hit || hit.seg == null || !risk || !isFinite(risk.p)) return false;
  var region = hit.region === 'north' ? 'north_center' : 'desert';
  if (!mapFlagged(risk.p, region, risk.sub)) return false;
  if (typeof forecastOnlyAt === 'function') return forecastOnlyAt(hit.region, hit.seg);
  return false;
}
function appendForecastOnlyNear(root, lat, lon) {
  if (!root || typeof loadTapData !== 'function' || !isFinite(lat) || !isFinite(lon)) return;
  loadTapData().then(function (data) {
    var lines = (data.lines || []).concat(data.northLines || []);
    var hit = nearestMarkedChoice(lines, lat, lon, data);
    var reach = typeof TAP_STREAM_REACH_M === 'number' ? TAP_STREAM_REACH_M : 300;
    if (!hit || (hit.distM != null && hit.distM > reach)) return;
    var risk = segRisk(data, hit.seg, hit.region);
    if (forecastOnlyHit(hit, risk)) {
      if (root.querySelector && root.querySelector('.tap-forecast-only')) return;
      appendForecastOnly(root, hit, risk);
      if (typeof map !== 'undefined' && map && map._popup) map._popup.update();
      return;
    }
    if (typeof appendRadarRole === 'function') appendRadarRole(root, hit, risk);
    if (typeof map !== 'undefined' && map && map._popup) map._popup.update();
  });
}
function appendForecastOnly(root, hit, risk) {
  if (!forecastOnlyHit(hit, risk)) return;
  var foTxt = 'תחזית בלבד – המכ״ם לא זיהה גשם';
  root.appendChild(el('div', 'tap-forecast-only', foTxt));
}
function radarRoleHit(hit, risk) {
  if (!hit || hit.seg == null || !risk || !isFinite(risk.p)) return false;
  if (typeof radarDataLive === 'function' && !radarDataLive()) return false;
  if (forecastOnlyHit(hit, risk)) return false;
  var region = hit.region === 'north' ? 'north_center' : 'desert';
  return mapFlagged(risk.p, region, risk.sub);
}
function appendRadarRole(root, hit, risk) {
  if (!radarRoleHit(hit, risk)) return;
  if (root.querySelector && root.querySelector('.tap-radar-role')) return;
  var up = hit.region !== 'north' && hit.region !== 'north_center' && Array.isArray(window._radarUpDe) && window._radarUpDe[Number(hit.seg)] === 1;
  root.appendChild(el('div', 'tap-radar-role', up ? 'המכ״ם ראה כאן גשם והעלה את הסיכוי מעבר לתחזית.' : 'המכ״ם ראה כאן גשם; האחוז קרוב למה שהתחזית נותנת.'));
}
function appendRadarRoleNear(root, lat, lon) {
  if (!root || typeof loadTapData !== 'function' || !isFinite(lat) || !isFinite(lon)) return;
  loadTapData().then(function (data) {
    var lines = (data.lines || []).concat(data.northLines || []);
    var hit = nearestMarkedChoice(lines, lat, lon, data);
    var reach = typeof TAP_STREAM_REACH_M === 'number' ? TAP_STREAM_REACH_M : 300;
    if (!hit || (hit.distM != null && hit.distM > reach)) return;
    var risk = segRisk(data, hit.seg, hit.region);
    if (!radarRoleHit(hit, risk)) return;
    appendRadarRole(root, hit, risk);
    if (typeof map !== 'undefined' && map && map._popup) map._popup.update();
  });
}
function shortHours(h) {
  if (h == null || !isFinite(h)) return '';
  if (h < 0) return 'עבר';
  if (h < 1) return 'פחות משעה';
  var n = Math.round(h);
  return n <= 1 ? 'בעוד שעה' : ('בעוד ' + n + ' שע׳');
}
function iconCell(kind, label, value, extra) {
  var cell = el('div', 'tap-icon' + (extra ? ' ' + extra : ''));
  var ic = el('div', 'tap-icon-svg');
  ic.innerHTML = TAP_ICONS[kind] || '';
  cell.appendChild(ic);
  cell.appendChild(el('div', 'tap-icon-k', label));
  cell.appendChild(el('div', 'tap-icon-v', value));
  return cell;
}
function iconRow(hit, risk) {
  var row = el('div', 'tap-icons');
  var exp = 'אין נתון', pct = '—', pctCls = '';
  if (risk && isFinite(risk.p)) {
    var region = hit.region === 'north' ? 'north_center' : 'desert';
    if (!atAlertThr(risk.p, region, risk.sub)) exp = 'לא צפוי';
    else {
      // Compare the actual arrival datetime (date + time) to now; risk.lead counts from the forecast issue time and is clamped at 0.
      var until = risk.when ? (risk.when.getTime() - Date.now()) / 3600000 : (risk.lead != null && isFinite(Number(risk.lead)) ? Number(risk.lead) : null);
      exp = (until == null || !isFinite(until)) ? 'צפוי' : shortHours(until);
    }
    pct = Math.round(risk.p * 100) + '%';
    if (risk.p >= 0.7) pctCls = 'hi';
  }
  row.appendChild(iconCell('flood', 'שיטפון', exp));
  row.appendChild(iconCell('prob', 'סיכוי', pct, pctCls));
  return row;
}
function accRecord(data, hit) {
  if (!data || !data.acc || !hit || hit.seg == null) return null;
  var layer = hit.region === 'north' ? 'north_center' : 'desert';
  var rec = data.acc[layer] && data.acc[layer][String(hit.seg)];
  if (!rec || rec.pod == null || !isFinite(rec.pod)) return null;
  var color = rec.color;
  if (['green', 'lightgreen', 'yellow', 'orange', 'red'].indexOf(color) === -1) return null;
  return rec;
}
function appendAccuracyBadge(root, data, hit) {
  var rec = accRecord(data, hit);
  if (!rec) return;
  var conf = rec.confidence === 'high' || rec.confidence === 'medium' ? rec.confidence : 'low';
  root.classList.add('has-acc');
  root.appendChild(el('div', 'tap-acc tap-acc-' + rec.color + ' tap-acc-' + conf, 'זוהו ' + rec.pod + '% מהשיטפונות'));
}
// weak_monitor / flowing / radar-ETA arrays are indexed by DESERT segment id. North/center segments have their own,
// overlapping id space, so a north hit must never be looked up there (it showed the weak-monitor tag on ~30% of north streams).
function desertSegOf(hit) {
  if (!hit || hit.seg == null) return null;
  return (hit.region === 'north' || hit.region === 'north_center') ? null : hit.seg;
}
function fillSegment(root, hit, data, tol) {
  var risk = segRisk(data, hit.seg, hit.region);
  root.appendChild(iconRow(hit, risk));
  var forecastOnly = forecastOnlyHit(hit, risk);
  appendForecastOnly(root, hit, risk);
  if (!forecastOnly) appendRadarRole(root, hit, risk);
  var radarOff = typeof radarDataLive === 'function' && !radarDataLive();
  var weakHere = !radarOff && typeof FlowStatus!=='undefined'&&FlowStatus.weakAtSeg&&FlowStatus.weakAtSeg(desertSegOf(hit));
  // Do not show "גשם נמדד במכ״ם" with a forecast-only flag or the weak-monitoring tag.
  if(!forecastOnly && !weakHere) appendRadarMark(root, data, hit);
  if(typeof FlowStatus!=='undefined'&&FlowStatus.flowingAtSeg){
    var fl=FlowStatus.flowingAtSeg(desertSegOf(hit));
    if(fl&&FlowStatus.appendFlowingTag)FlowStatus.appendFlowingTag(root,fl);
  }
  appendAccuracyBadge(root, data, hit);
  root.appendChild(el('b', null, hit.name));
  if (hit.ext) root.appendChild(el('div', null, hit.extNote || 'הערכה לפי התחנה במעלה'));
  if (hit.region === 'north') {
    root.appendChild(el('div', 'muted', 'מודל צפון/מרכז — פחות מדויק, מבוסס תחנות הידרומטריות'));
  }
  var areaTxt = hit.area == null ? '—' : (hit.area < 10 ? hit.area.toFixed(1) : String(Math.round(hit.area)));
  root.appendChild(el('div', null, 'שטח האגן שמנקז לנקודה: ' + areaTxt + ' קמ"ר'));
  if (hit.area != null && hit.area < 10) root.appendChild(el('div', 'muted', 'שטח המעלה קטן, לכן הסיכוי מוגבל.'));
  if (!risk || !isFinite(risk.p)) {
    root.appendChild(el('div', 'muted', 'התחזית השעתית לערוץ הזה עדיין לא נטענה. אין כאן סיכוי או זמן גל.'));
  } else {
    var prob = risk.p;
    root.appendChild(el('div', null, 'סיכוי לשיטפון בנקודה: ' + Math.round(prob * 100) + '% · ' + riskClass(prob)));
    var medH = risk.tm != null ? risk.tm / 60 : null, p10H = risk.tp != null ? risk.tp / 60 : null;
    if (medH != null) {
      var line = 'זמן הזרימה האופייני עד לקצה המקטע הוא ' + (fmtHours(medH) || '—');
      if (p10H != null && Math.abs(p10H - medH) > 0.2) line += ' (תרחיש מהיר ' + fmtHours(p10H) + ')';
      line += '.';
      root.appendChild(el('div', null, line));
    }
    if (atAlertThr(prob, hit.region === 'north' ? 'north_center' : 'desert', risk.sub)) appendDuration(root, segDuration(data, hit.seg, hit.region));
    if (prob >= 0.05 && risk.when) {
      var until = risk.when ? (risk.when.getTime() - Date.now()) / 3600000 : risk.lead;
      var flowingHere = typeof FlowStatus!=='undefined'&&FlowStatus.flowingAtSeg&&FlowStatus.flowingAtSeg(desertSegOf(hit));
      if (!flowingHere && typeof FlowStatus!=='undefined'&&FlowStatus.arrivalForSegment) {
        var info = FlowStatus.arrivalForSegment(desertSegOf(hit), risk.when, until);
        var etaTxt = FlowStatus.arrivalText(info);
        if (info && info.st === 3 && FlowStatus.appendArrivalLine) {
          FlowStatus.appendArrivalLine(root, info);
        } else if (etaTxt) root.appendChild(el('div', 'eta-line eta-' + (FlowStatus.arrivalKind(info)||'soon'), etaTxt + '. זה זמן ההגעה לנקודה הזו, לא למוצא האגן.'));
        else root.appendChild(el('div', 'muted', 'זה זמן ההגעה לנקודה הזו, לא למוצא האגן.'));
      } else if (!flowingHere) {
        var when = until < 0 ? 'לפי ההערכה הגל כבר אמור היה להגיע או לעבור.' : ('צפוי לזרום ' + (until < 1 ? 'בעוד פחות משעה' : ('בעוד ~' + (Math.round(until*10)/10) + ' שעות')) + ' (' + ilClock(risk.when) + ').');
        root.appendChild(el('div', 'muted', when + ' זה זמן ההגעה לנקודה הזו, לא למוצא האגן.'));
      }
    } else {
      root.appendChild(el('div', 'muted', 'אין כרגע סיכוי ממשי לגל בנקודה הזו.'));
    }
  }
  if (!radarOff && typeof FlowStatus!=='undefined'&&FlowStatus.weakAtSeg&&FlowStatus.weakAtSeg(desertSegOf(hit))&&FlowStatus.appendWeakTag) {
    FlowStatus.appendWeakTag(root);
  }
  var regionKey = hit.region === 'north' ? 'north_center' : '';
  var saved = loadMyPoints().some(function (x) { return parseInt(x.seg, 10) === hit.seg && (x.region || '') === regionKey; });
  var btn = el('button', 'btn', saved ? 'הערוץ הזה כבר שמור' : 'שמור כנקודה שלי');
  btn.type = 'button';
  if (!saved) btn.addEventListener('click', function () {
    var id = 'M' + Math.random().toString(36).slice(2, 10);
    var list = loadMyPoints().filter(function (x) { return !(parseInt(x.seg, 10) === hit.seg && (x.region || '') === regionKey); });
    var savedPoint = {id: id, lat: Math.round(hit.lat * 1e5) / 1e5, lon: Math.round(hit.lon * 1e5) / 1e5, seg: hit.seg, sid: hit.basin || '', name: hit.stream || hit.name};
    if (hit.region === 'north') {
      savedPoint.region = 'north_center';
      savedPoint.nd_geom_version = (data && data.ndGeomVersion) || ND_GEOM_VERSION;
      savedPoint.out_of_coverage = false;
    } else savedPoint.dg_geom_version = (data && data.dgGeomVersion) || DESERT_GEOM_VERSION;
    list.unshift(savedPoint);
    storeMyPoints(list);
    btn.textContent = 'נשמרה. ההתראות יכללו את הערוץ.';
  });
  root.appendChild(btn);
}
function nearestMarkedChoice(lines, lat, lon, data) {
  if (!lines || !lines.length) return null;
  var ranked = closestStreams(lines, lat, lon, 1);
  if (!ranked.length) return null;
  return nameSegmentHits(ranked, lines, data)[0] || null;
}
function goToNearestStream(box, tapLat, tapLon, near, data) {
  if (!near) return;
  suppressTapClick = true;
  if (snapGfx && snapGfx.marker) snapGfx.marker.setLatLng([near.lat, near.lon]);
  if (snapGfx && snapGfx.line) {
    snapGfx.line.setStyle({opacity: 1});
    snapGfx.line.setLatLngs([[tapLat, tapLon], [near.lat, near.lon]]);
  }
  paintTap(box, tapLat, tapLon, near, [near], data, near.lat, near.lon, TAP_STREAM_REACH_M);
  setTimeout(function () { suppressTapClick = false; }, 0);
}
function appendNearestStreamRow(box, tapLat, tapLon, near, data) {
  if (!near) return;
  var risk = segRisk(data, near.seg, near.region);
  var pct = (risk && isFinite(risk.p)) ? (Math.round(risk.p * 100) + '%') : '—';
  box.appendChild(el('div', 'muted', 'הערוץ המסומן הקרוב: ' + near.name + ', במרחק ' + distLabel(near.distM) + ', סיכוי ' + pct + '.'));
  var go = el('button', 'btn alt', 'עבור לנחל');
  go.type = 'button';
  go.addEventListener('click', function (ev) {
    if (ev) {
      ev.__vp = 1;
      if (ev.stopPropagation) ev.stopPropagation();
      if (ev.preventDefault) ev.preventDefault();
    }
    goToNearestStream(box, tapLat, tapLon, near, data);
  });
  box.appendChild(go);
}
function mappedChannelNote(near, nahal) {
  if (!near) return '';
  var name = '';
  if (near.stream) name = streamTitle(near.stream);
  else if (near.basin && nahal && nahal[near.basin]) name = streamTitle(nahal[near.basin]);
  else if (near.name) name = String(near.name);
  if (!name) return '';
  return 'הערוץ הממופה הקרוב: ' + name + ', במרחק ' + distLabel(near.distM);
}
function paintBasin(box, lat, lon, data, nearest) {
  while (box.firstChild) box.removeChild(box.firstChild);
  if (map._popup) map._popup.setLatLng([lat, lon]);
  var hasCoverage = !!(data.coverage && data.coverage.length);
  var region = hasCoverage ? coverageRegion(data.coverage, lat, lon) : null;
  var feature = liveBasin((data.fc && data.fc.features) || [], lat, lon, data.northSids);
  // coverage.geojson is the mask. A published polygon outside it is not a forecast.
  if (hasCoverage && !region) feature = null;
  // Unbounded nearest marked stream among loaded/visible segments (not limited to 300 m).
  var near = nearestMarkedChoice(data._snapLines || [], lat, lon, data);
  if (!feature && !region) {
    box.appendChild(el('b', null, 'מחוץ לאזור הכיסוי'));
    appendNearestStreamRow(box, lat, lon, near, data);
  } else if (!feature) {
    // Inside the mask, but the published basins have no polygon here (for example Bezeq, which is only in the withheld geometry).
    box.appendChild(el('b', null, 'בתוך אזור הכיסוי'));
    box.appendChild(el('p', 'muted', 'אין אגן במודל שמפורסם כרגע לנקודה הזו, אז אין סיכוי ואין זמן הגעה.'));
    appendNearestStreamRow(box, lat, lon, near, data);
  } else {
    var p = feature.properties || {};
    var prob = parseRisk(p.risk);
    box.appendChild(el('b', null, txt(p.name_he || p.main_nahal, 'אגן')));
    box.appendChild(el('div', 'muted', 'הנקודה אינה על ערוץ מסומן — מוצג לפי האגן'));
    box.appendChild(el('div', null, 'סיכוי לשיטפון באגן: ' + (prob == null ? '—' : Math.round(prob * 100) + '%') + (prob == null ? '' : ' · ' + riskClass(prob))));
    if (atAlertThr(prob, data.northSids && data.northSids[String(p.sid)] ? 'north_center' : 'desert', data.northSub ? data.northSub[String(p.sid)] : null)) appendDuration(box, basinDuration(data, p));
    appendNearestStreamRow(box, lat, lon, near, data);
    var saved = loadMyPoints().some(function (x) { return x.seg == null && x.sid === String(p.sid) && Math.abs(x.lat - lat) < 0.002 && Math.abs(x.lon - lon) < 0.002; });
    var btn = el('button', 'btn', saved ? 'הנקודה הזו כבר שמורה' : 'שמור כנקודה שלי');
    btn.type = 'button';
    if (!saved && p.sid != null) btn.addEventListener('click', function () {
      var id = 'M' + Math.random().toString(36).slice(2, 10);
      var along = alongBasin(feature, lat, lon);
      var list = loadMyPoints().filter(function (x) { return Math.hypot((x.lat - lat) * 111, (x.lon - lon) * 111) > 0.3; });
      list.unshift({id: id, lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5, sid: String(p.sid), along: Math.round(along * 1000) / 1000, name: txt(p.name_he || p.main_nahal, 'הנקודה שלי')});
      storeMyPoints(list);
      btn.textContent = 'נשמרה. ההתראות יכללו את האגן.';
    });
    box.appendChild(btn);
  }
  if (map._popup) map._popup.update();
}
function drawMyPoints() {
  if (!map || typeof L === 'undefined') return;
  if (myLayer) map.removeLayer(myLayer);
  myLayer = L.layerGroup(loadMyPoints().map(function (p) {
    var mk = L.circleMarker([p.lat, p.lon], {radius: 7, color: '#fff', weight: 2, fillColor: '#f5a400', fillOpacity: 1});
    mk.on('click', function (ev) { if (ev.originalEvent) ev.originalEvent.__vp = 1; openTap(p.lat, p.lon); });
    return mk;
  })).addTo(map);
}
function renderMyPointList() {
  var host = document.getElementById('mypoints');
  if (!host) return;
  while (host.firstChild) host.removeChild(host.firstChild);
  var list = loadMyPoints();
  if (!list.length) { host.textContent = 'הקישו על המפה ושמרו נקודה. היא תיכנס להתראות.'; return; }
  list.forEach(function (p) {
    var label = txt(p.name, 'נקודה') + (p.out_of_coverage ? ' · מחוץ לאזור הכיסוי' : '');
    var chip = el('span', 'chip', '📌 ' + label + ' ');
    var b = el('button', 'unsub', 'בטל התראות');
    b.type = 'button';
    b.addEventListener('click', function () {
      storeMyPoints(loadMyPoints().filter(function (x) { return x.id !== p.id; }));
      if (typeof confirmUnsub === 'function') confirmUnsub('ההתראות לנקודה זו בוטלו.');
    });
    chip.appendChild(b);
    host.appendChild(chip);
  });
}
async function appendMyPointAlerts(host) {
  var list = loadMyPoints();
  if (!list.length || !host) return;
  var data;
  try { data = await loadTapData(); } catch (e) { return; }
  var bySid = {};
  ((data.fc && data.fc.features) || []).forEach(function (f) { if (f.properties) bySid[String(f.properties.sid)] = f.properties; });
  list.forEach(function (p) {
    if (p.out_of_coverage) {
      var gap = el('div', 'card');
      gap.appendChild(el('h2', null, txt(p.name, 'הנקודה שלי')));
      gap.appendChild(el('div', null, 'מחוץ לאזור הכיסוי'));
      gap.appendChild(el('div', 'muted', 'אין ערוץ צפון/מרכז בטווח ההצמדה, אז אין סיכוי ואין התראה לנקודה הזו.'));
      host.appendChild(gap);
      return;
    }
    var onChannel = isFinite(parseInt(p.seg, 10));
    var risk = onChannel ? segRisk(data, p.seg, p.region) : null;
    var prop = onChannel ? null : (bySid[String(p.sid)] || {});
    var prob = onChannel ? (risk && isFinite(risk.p) ? risk.p : null) : parseRisk(prop && prop.risk);
    var card = el('div', 'card al' + (prob != null && prob >= 0.5 ? ' hi' : prob != null && prob >= 0.3 ? ' mid' : ''));
    card.appendChild(el('h2', null, txt(p.name, 'הנקודה שלי') + (prob != null && prob >= (p.region === 'north_center' && typeof thrFor === 'function' ? thrFor({region: 'north_center', sub: onChannel && risk ? risk.sub : (data.northSub ? data.northSub[String(p.sid)] : null)}) : (PREFS && PREFS.threshold || 0.3)) ? ' · סיכוי מעל הסף' : '')));
    card.appendChild(el('div', 'muted', onChannel ? (p.region === 'north_center' ? 'מודל צפון/מרכז — פחות מדויק, מבוסס תחנות הידרומטריות' : 'נקודה על ערוץ. ההגעה היא הערכה לקצה המקטע.') : 'נקודה שאינה על ערוץ מסומן. ההערכה היא לפי האגן.'));
    card.appendChild(el('div', null, (onChannel ? 'סיכוי בנקודה: ' : 'סיכוי באגן: ') + (prob == null ? '—' : Math.round(prob * 100) + '% · ' + riskClass(prob))));
    if (onChannel && risk.tm != null) card.appendChild(el('div', 'muted', 'זמן זרימה משוער עד לקצה המקטע: ' + fmtHours(risk.tm / 60) + '.'));
    host.appendChild(card);
  });
}
function bindTap(target) {
  target.on('click', function (e) {
    if (suppressTapClick) { suppressTapClick = false; return; }
    if (e.originalEvent && e.originalEvent.__vp) return;
    openTap(e.latlng.lat, e.latlng.lng);
  });
  var timer = null, origin = null;
  var container = target.getContainer();
  container.addEventListener('touchstart', function (ev) {
    if (!ev.touches || ev.touches.length !== 1) return;
    var t = ev.touches[0];
    origin = {x: t.clientX, y: t.clientY, lat: null, lon: null};
    var rect = container.getBoundingClientRect();
    var ll = target.containerPointToLatLng(L.point(t.clientX - rect.left, t.clientY - rect.top));
    origin.lat = ll.lat; origin.lon = ll.lng;
    timer = setTimeout(function () { timer = null; suppressTapClick = true; openTap(origin.lat, origin.lon); }, 600);
  }, {passive: true});
  container.addEventListener('touchend', function () { if (timer) clearTimeout(timer); timer = null; }, {passive: true});
  container.addEventListener('touchmove', function (ev) {
    if (!timer || !origin || !ev.touches || !ev.touches[0]) return;
    var t = ev.touches[0];
    if (Math.hypot(t.clientX - origin.x, t.clientY - origin.y) > 12) { clearTimeout(timer); timer = null; }
  }, {passive: true});
}
function resnapNorthPoints() {
  var version = (typeof CFG !== 'undefined' && CFG && CFG.nd_geom_version) || ND_GEOM_VERSION;
  var dgv = (typeof DESERT_GEOM_VERSION !== 'undefined' && DESERT_GEOM_VERSION) || '';
  // Same outcome without geometry: a point whose stamp is current is returned unchanged by both resnap functions.
  var needs = loadMyPoints().some(function (p) {
    if (p.region === 'north_center') return !(p.nd_geom_version === version && !p.out_of_coverage);
    var seg = parseInt(p.seg, 10);
    if (!isFinite(seg)) return false;
    return !(dgv && p.dg_geom_version === dgv && !p.out_of_coverage);
  });
  if (!needs) return Promise.resolve(false);
  return loadTapData().then(function (data) {
    var ver = (data && data.ndGeomVersion) || version;
    var list = loadMyPoints();
    var changed = false;
    var next = list.map(function (p) {
      var res = resnapNorthPoint(p, data.northLines, data.idMap, ver);
      if (res.changed) changed = true;
      var dres = resnapDesertPoint(res.point, data.lines, data.dgGeomVersion);
      if (dres.changed) changed = true;
      return dres.point;
    });
    if (changed) storeMyPoints(next);
    return changed;
  });
}
// Panel: streams above 70% now (same segment probability the tap popup shows: segment_risk*.json p).
// Light: only the two risk arrays load first; channel names/geometry load only if something is above 70%.
var HOT_THR = 0.7, hotGen = 0;
function hotRiskOnly() {
  function j(u) { return FloodData.json(u).catch(function () { return null; }); }
  return Promise.all([j('data/segment_risk.json'), northEnabled() ? j('data/segment_risk_nondesert.json') : Promise.resolve(null)]);
}
function anyHot(r) {
  if (!r || !r.p) return false;
  for (var i = 0; i < r.p.length; i++) { var v = Number(r.p[i]); if (isFinite(v) && v >= HOT_THR) return true; }
  return false;
}
function hotGroups(data, thr, withRegion) {
  if (thr == null) thr = HOT_THR;
  var groups = {}, out = [];
  linesForSnap(data).forEach(function (line) {
    var north = line.region === 'north';
    var r = north ? data.northRisk : data.risk;
    if (!r || !r.p || line.id < 0 || line.id >= r.p.length) return;
    var p = Number(r.p[line.id]);
    if (!isFinite(p) || p < thr) return;
    var titled = segmentTitle(line, data);
    var label = titled ? titled.title : unnamedLabel(line, data.nahal || {}, data);
    var key = titled ? 'n:' + label : 'u:' + (line.region || 'desert') + ':' + line.basin + ':' + label;
    var g = groups[key];
    if (!g) { g = groups[key] = {label: label, p: p, s: 90, w: 180, n: -90, e: -180}; if (withRegion) g.region = north ? 'north' : 'desert'; out.push(g); }
    if (p > g.p) { g.p = p; if (withRegion) g.region = north ? 'north' : 'desert'; }
    line.coords.forEach(function (c) {
      if (c[1] < g.s) g.s = c[1]; if (c[1] > g.n) g.n = c[1];
      if (c[0] < g.w) g.w = c[0]; if (c[0] > g.e) g.e = c[0];
    });
  });
  out.sort(function (a, b) { return b.p - a.p; });
  return out;
}
// Deck cards only: streams whose displayed probability (rounded %) is strictly above 40%.
// Same grouping as the 70% panel, but the panel itself and HOT_THR stay unchanged.
var DECK_STREAM_THR = 0.4;
function deckStreamsAbove40() {
  function anyAbove(r) {
    if (!r || !r.p) return false;
    for (var i = 0; i < r.p.length; i++) { var v = Number(r.p[i]); if (isFinite(v) && v > DECK_STREAM_THR) return true; }
    return false;
  }
  return hotRiskOnly().then(function (rr) {
    if (!anyAbove(rr[0]) && !anyAbove(rr[1])) return [];
    return loadTapData().then(function (data) {
      return hotGroups(data, DECK_STREAM_THR + 1e-9, true).filter(function (g) {
        return Math.round(g.p * 100) > 40;
      }).map(function (g) {
        return {label: g.label, p: g.p, pct: Math.round(g.p * 100), region: g.region || 'desert', bounds: [[g.s, g.w], [g.n, g.e]]};
      });
    });
  });
}
window.deckStreamsAbove40 = deckStreamsAbove40;
function renderHot() {
  var box = document.getElementById('hot-list');
  if (!box || typeof map === 'undefined' || !map) return;
  var gen = ++hotGen;
  function msg(t) { while (box.firstChild) box.removeChild(box.firstChild); box.appendChild(el('div', 'muted', t)); }
  hotRiskOnly().then(function (rr) {
    if (gen !== hotGen) return null;
    if (!anyHot(rr[0]) && !anyHot(rr[1])) { msg('אין כרגע נחלים מעל 70%'); return null; }
    return loadTapData().then(function (data) {
      if (gen !== hotGen) return;
      var list = hotGroups(data);
      if (!list.length) { msg('אין כרגע נחלים מעל 70%'); return; }
      while (box.firstChild) box.removeChild(box.firstChild);
      list.slice(0, 40).forEach(function (g) {
        var b = el('button', 'hot-item');
        b.type = 'button';
        b.appendChild(el('span', 'hot-name', g.label));
        b.appendChild(el('span', 'hot-p', Math.round(g.p * 100) + '%'));
        b.addEventListener('click', function () {
          map.fitBounds([[g.s, g.w], [g.n, g.e]], {maxZoom: 14, padding: [30, 30]});
        });
        box.appendChild(b);
      });
    });
  }).catch(function () { if (gen === hotGen) msg('לא הצלחנו לטעון את רשימת הנחלים.'); });
}

