// Point-in-coverage check for the published (pre-retrain) geometry.
// Run from the repo root: node tools/check_tap_coverage.js
'use strict';
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var root = path.join(__dirname, '..');
function read(rel) { return JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8')); }
function fail(msg) { console.error('FAIL ' + msg); process.exitCode = 1; }
function assert(cond, msg) { if (!cond) fail(msg); else console.log('ok ' + msg); }

var ctx = {console: console};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'site/tap_basin.js'), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'site/tap.js'), 'utf8'), ctx);

var coverage = read('site/data/coverage.geojson').features;
var basins = read('site/data/risk_live.geojson').features;
var northRisk = JSON.parse(fs.readFileSync(path.join(root, 'site/data/risk_nondesert.geojson'), 'utf8').replace(/\bNaN\b/g, 'null'));
var northLines = read('site/data/channel_segments_nondesert.geojson');
var northSids = {};
(northLines.features || []).forEach(function (f) {
  var b = f.properties && f.properties.b;
  if (b != null) northSids[String(b)] = 1;
});
(northRisk.features || []).forEach(function (f) {
  var sid = f.properties && f.properties.sid;
  if (sid != null) northSids[String(sid)] = 1;
});

function region(lat, lon) { return ctx.coverageRegion(coverage, lat, lon); }
function live(lat, lon) {
  var f = ctx.liveBasin(basins, lat, lon, northSids);
  return f ? String(f.properties.sid) : null;
}
function nameOf(lat, lon) {
  var f = ctx.liveBasin(basins, lat, lon, northSids);
  return f ? String(f.properties.name_he || '') : '';
}

var html = fs.readFileSync(path.join(root, 'site/index.html'), 'utf8');
var app = fs.readFileSync(path.join(root, 'site/app.js'), 'utf8');
var sw = fs.readFileSync(path.join(root, 'site/sw.js'), 'utf8');
assert(html.indexOf('cartocdn') === -1 && html.indexOf('רחובות') === -1, 'streets basemap removed from the page and CSP');
assert(app.indexOf("return '#2b6cb0'") !== -1 && app.indexOf('#c6dbef') === -1, 'north layer base color is visible blue, not near-white');
assert(app.indexOf('wheelPxPerZoomLevel:120') !== -1 && app.indexOf('zoomSnap:0.5') !== -1, 'gentler cursor-anchored wheel zoom');
assert(app.indexOf('fillOpacity:perennial?0.08:0.1') !== -1, 'basin fill stays light');
assert(app.indexOf('map.removeLayer(northL)') !== -1 && app.indexOf("id=\"north\"") !== -1 || html.indexOf('id="north"') !== -1, 'north toggle removes the layer');
assert(html.indexOf('id="basins"') !== -1 && app.indexOf('basins_layer') !== -1, 'basin polygon toggle is wired');
assert(Number((sw.match(/const C='flood-v(\d+)'/)||[])[1]) >= 13, 'service worker cache bumped');
assert(ctx.snapToleranceMeters(32.5, 8, false) <= 80 && ctx.snapToleranceMeters(32.5, 16, false) <= 80, 'mouse snap radius never exceeds 80 m');
assert(ctx.snapToleranceMeters(32.5, 8, true) <= 100 && ctx.snapToleranceMeters(32.5, 16, true) <= 100, 'touch snap radius never exceeds 100 m');
assert(ctx.snapToleranceMeters(32.5, 14, true) > ctx.snapToleranceMeters(32.5, 14, false), 'touch reach is wider than mouse reach');
assert(ctx.snapToleranceMeters(32.5, 14, false) > Math.min(60, 25 * ctx.metersPerPixel(32.5, 14)), 'mouse reach is wider than the old 60 m / 25 px');
var _near = ctx.closestStreams([{coords: [[35.0, 32.0006], [35.01, 32.0006]]}, {coords: [[35.0, 32.0002], [35.01, 32.0002]]}], 32.0, 35.005, 4);
assert(_near.length === 2 && _near[0].index === 1 && _near[0].distM < _near[1].distM, 'several streams in range: the nearest comes first');

// Gilboa / Jenin. Inside coverage v2. The published polygons do not contain a Bezeq basin.
assert(region(32.5, 35.35) === 'nondesert', '32.5, 35.35 is inside the nondesert coverage mask');
assert(live(32.5, 35.35) === null, '32.5, 35.35 is not a published basin (not Kishon)');
assert(nameOf(32.5, 35.35).indexOf('קישון') === -1, '32.5, 35.35 popup basin is not Kishon');

// Same mask, but the published Kishon polygon 8101 still covers the approximate Bezeq coordinate.
assert(region(32.48, 35.38) === 'nondesert', '32.48, 35.38 is inside coverage');
assert(live(32.48, 35.38) === '8101', '32.48, 35.38 is still published basin 8101');
console.log('CONFLICT 32.48, 35.38: coverage v2 includes this point (new model basin 990001 נחל בזק, 134 km², not shipped). The published polygon is still 8101 קישון - בגשר הרכבת. This PR does not relabel it.');

assert(region(32.48, 35.44) === null, '32.48, 35.44 is outside coverage');
assert(live(32.48, 35.44) === null, '32.48, 35.44 is not assigned a published basin');

assert(region(30.952917, 35.08125) === 'desert', 'Zin/Yamin outlet is inside desert coverage');
assert(live(30.952917, 35.08125) === '55170', 'Zin/Yamin outlet stays basin 55170');

assert(region(32.489583, 35.28375) === 'nondesert', 'Kishon 8101 outlet is inside coverage');
assert(live(32.489583, 35.28375) === '8101', 'Kishon 8101 outlet stays basin 8101');

var note = ctx.mappedChannelNote({stream: 'קישון', distM: 4100, basin: '8101'}, {'8101': 'קישון'});
assert(note === 'הערוץ הממופה הקרוב: נחל קישון, במרחק 4.1 ק"מ', 'nearest-channel note is secondary text: ' + note);

// Popup reach (300 m) is separate from the tight 80/100 m snap used for small streams
// and from the 60 m saved-point resnap. Subscription resnap is unchanged.
assert(ctx.TAP_STREAM_REACH_M === 300, 'popup stream reach is 300 m');
assert(ctx.SNAP_MOUSE.m === 80 && ctx.SNAP_TOUCH.m === 100, 'tight snap caps stay 80/100 m');

function ndLine(f) {
  var p = f.properties || {}, g = f.geometry || {};
  return {
    coords: g.coordinates,
    id: p.id,
    name: p.name || '',
    nameHe: p.name_he || '',
    flowsInto: p.flows_into || '',
    mainNahal: p.main_nahal || '',
    area: Number(p.a),
    basin: p.b != null ? String(p.b) : '',
    region: 'north',
    perennial: !!(p.p === 1 || p.p === true || p.perennial)
  };
}
var ndStreamLines = (northLines.features || []).map(ndLine);

// ~144 m off נחל איילון near נחלת יצחק (basin 17172). Old 80/100 m snap missed this and opened the 0% basin popup.
var tapNear = ctx.tapStreamChoices(ndStreamLines, 32.075315, 34.792195, {}, 300);
assert(tapNear.choices.length >= 1, '144 m off Ayalon finds a stream, not only a basin');
assert(tapNear.choices[0].stream.indexOf('איילון') !== -1 || tapNear.choices[0].name.indexOf('איילון') !== -1, '144 m off Ayalon opens the Ayalon stream (got ' + tapNear.choices[0].name + ')');
assert(tapNear.choices[0].distM > 100 && tapNear.choices[0].distM <= 300, 'Ayalon snap distance is in the widened popup reach (got ' + tapNear.choices[0].distM + ' m)');
assert(tapNear.choices[0].distM <= ctx.TAP_STREAM_REACH_M, 'chosen Ayalon point is within the popup snap range of the tap');
assert(Math.abs(tapNear.choices[0].distM - 144) < 8, 'Ayalon near-tap is about 144 m (got ' + tapNear.choices[0].distM + ')');

// Between נחל איילון and נחל שפירים: chooser, sorted by distance, each option at the closest point on THAT stream.
var tapBetween = ctx.tapStreamChoices(ndStreamLines, 32.034075, 34.814695, {}, 300);
var betweenNames = tapBetween.choices.map(function (c) { return c.stream || c.name; });
assert(tapBetween.choices.length >= 2, 'tap between two streams lists more than one stream (got ' + betweenNames.join(', ') + ')');
assert(tapBetween.choices[0].distM <= tapBetween.choices[1].distM, 'chooser is sorted by distance');
var seenStream = {};
tapBetween.choices.forEach(function (c, i) {
  var key = ctx.streamIdentity({nameHe: c.stream, name: c.name, region: c.region, id: c.seg});
  assert(!seenStream[key], 'chooser has unique streams, no duplicate ' + c.name);
  seenStream[key] = 1;
  assert(c.distM <= ctx.TAP_STREAM_REACH_M, 'chooser point ' + c.name + ' is within snap range (' + c.distM + ' m)');
  var only = ndStreamLines.filter(function (l) { return ctx.streamIdentity(l) === ctx.streamIdentity({nameHe: c.stream, region: 'north', id: c.seg}); });
  var near = ctx.nearestStreams(only, 32.034075, 34.814695, 300, 8);
  assert(near.length && near[0].distM <= ctx.TAP_STREAM_REACH_M, 'recomputed closest point for ' + c.name + ' is in range');
  assert(c.seg === only[near[0].index].id, 'chooser ' + c.name + ' uses the closest segment (got ' + c.seg + ', closest ' + only[near[0].index].id + ')');
  assert(Math.abs(c.lat - near[0].lat) < 1e-5 && Math.abs(c.lon - near[0].lon) < 1e-5, 'chooser ' + c.name + ' snaps to the closest point on that stream, not a far segment or centroid');
});
var hasAy = tapBetween.choices.some(function (c) { return (c.stream || c.name).indexOf('איילון') !== -1; });
var hasSh = tapBetween.choices.some(function (c) { return (c.stream || c.name).indexOf('שפירים') !== -1; });
assert(hasAy && hasSh, 'between-tap lists Ayalon and Shapirim');

assert(ctx.parseRisk(null) === null && ctx.parseRisk(undefined) === null && ctx.parseRisk('') === null, 'parseRisk treats null/empty as missing, not 0');
assert(ctx.parseRisk(0) === 0 && ctx.parseRisk('0') === 0, 'parseRisk keeps a real zero');
assert(Math.abs(ctx.parseRisk(0.94) - 0.94) < 1e-9, 'parseRisk keeps a finite probability');
assert(ctx.TAP_STREAM_REACH_M === 300, 'popup stream reach stays 300 m');
assert(html.indexOf('הצמדה לערוץ הקרוב עד 80') === -1, 'old 80 m snap hint removed');
assert(html.indexOf('לחיצה עד 300 מ׳ מערוץ מסומן') !== -1, 'snap hint describes the 300 m stream popup reach');

// South of Ben Gurion fence: no stream within 300 m, unbounded nearest is Ayalon ~654 m.
var bg = ctx.nearestMarkedChoice(ndStreamLines, 32.005, 34.870, {});
assert(bg && ((bg.stream || '').indexOf('איילון') !== -1 || (bg.name || '').indexOf('איילון') !== -1), 'unbounded nearest stream at Ben Gurion is Ayalon (got ' + (bg && bg.name) + ')');
assert(bg.distM > 300 && Math.abs(bg.distM - 654) < 20, 'Ben Gurion nearest Ayalon is about 654 m (got ' + bg.distM + ')');
assert(bg.seg === 3295, 'Ben Gurion snaps to the closest Ayalon segment (got ' + bg.seg + ')');
var onlyAy = ndStreamLines.filter(function (l) { return (l.nameHe || l.name || '').indexOf('איילון') !== -1; });
var ayNear = ctx.closestStreams(onlyAy, 32.005, 34.870, 1)[0];
assert(ayNear && Math.abs(bg.lat - ayNear.lat) < 1e-5 && Math.abs(bg.lon - ayNear.lon) < 1e-5, 'go-to-stream point is the closest point on Ayalon, not a far segment');

assert(!ctx.TAP_ICONS.now, 'now-icon SVG is removed from TAP_ICONS');
var tapSrc = fs.readFileSync(path.join(root, 'site/tap.js'), 'utf8');
assert(tapSrc.indexOf("iconCell('now'") === -1 && tapSrc.indexOf("'עכשיו'") === -1, 'now/flowing-now icon cell is gone from iconRow');
assert(/row\.appendChild\(iconCell\('flood'/.test(tapSrc) && /row\.appendChild\(iconCell\('prob'/.test(tapSrc), 'flood and probability icon cells remain');
assert((tapSrc.match(/row\.appendChild\(iconCell\(/g) || []).length === 2, 'iconRow appends exactly two cells');
assert(Number((sw.match(/const C='flood-v(\d+)'/)||[])[1]) >= 51, 'service worker cache is at least flood-v51');

var slimSrc = fs.readFileSync(path.join(root, 'site/tap.js'), 'utf8');
assert(slimSrc.indexOf('הערכה בלבד:') === -1, 'flow-time line no longer starts with הערכה בלבד');
assert(slimSrc.indexOf('טווח טיפוסי') === -1, 'typical-range duration suffix is removed');
assert(slimSrc.indexOf('שגיאה טיפוסית') === -1 && slimSrc.indexOf('DUR_DISCLAIMER') === -1, 'duration error disclaimer is removed');
assert(slimSrc.indexOf('יש גם סימן לשיטפון חזק יותר בתחנה') === -1, 'stronger-station note is removed');
assert(slimSrc.indexOf('משך זרימה משוער:') !== -1, 'estimated duration line remains');
assert(slimSrc.indexOf('הגל הראשון משוער') !== -1 && slimSrc.indexOf('זה זמן ההגעה לנקודה הזו, לא למוצא האגן') !== -1, 'arrival-time wording is unchanged');
assert(slimSrc.indexOf('שמור כנקודה שלי') !== -1, 'save-point button remains');
assert(Number((sw.match(/const C='flood-v(\d+)'/)||[])[1]) >= 52, 'service worker cache is at least flood-v52');

var acc = JSON.parse(fs.readFileSync(path.join(root, 'site/data/segment_accuracy.json'), 'utf8'));
var accDesert = Object.keys(acc.desert || {}).length, accNorth = Object.keys(acc.north_center || {}).length;
assert(accDesert === 9249 && accNorth === 3247, 'published accuracy coverage is 9249 desert + 3247 north/center (got ' + accDesert + '/' + accNorth + ')');
var accKeysOk = true, accBanned = false;
['desert', 'north_center'].forEach(function (layer) {
  Object.keys(acc[layer] || {}).forEach(function (id) {
    var rec = acc[layer][id];
    var keys = Object.keys(rec).sort();
    if (keys.join(',') !== 'color,confidence,pod') accKeysOk = false;
  });
});
assert(accKeysOk, 'accuracy JSON records have only pod, confidence and color');
var accTxt = fs.readFileSync(path.join(root, 'site/data/segment_accuracy.json'), 'utf8');
['ref_sid', 'n_events', 'fa_sy', 'area_ratio', 'eval_basis', '"source"', 'station_metrics'].forEach(function (k) {
  if (accTxt.indexOf(k) !== -1) accBanned = true;
});
assert(!accBanned, 'accuracy JSON does not publish station ids, counts or raw eval fields');
assert(!acc.north_center['3290'], 'hidden segments are omitted from the accuracy JSON');
assert(acc.north_center['3361'] && acc.north_center['3361'].pod === 97 && acc.north_center['3361'].color === 'green' && acc.north_center['3361'].confidence === 'medium', 'Ayalon 3361 accuracy is 97% green, medium confidence');
assert(acc.desert['7609'] && acc.desert['7609'].pod === 20 && acc.desert['7609'].color === 'red', 'Tzihor 7609 accuracy is 20% red');
var tapSrc = fs.readFileSync(path.join(root, 'site/tap.js'), 'utf8');
assert(tapSrc.indexOf('זוהו ') !== -1 && tapSrc.indexOf('מהשיטפונות') !== -1, 'stream popup badge wording is זוהו X% מהשיטפונות');
assert(Number((sw.match(/const C='flood-v(\d+)'/)||[])[1]) >= 53, 'service worker cache is at least flood-v53');


assert(app.indexOf("המיקום שלי") !== -1 && html.indexOf('id="map-toast"') !== -1, 'map locate control and toast are present');
assert(app.indexOf('navigator.geolocation.watchPosition') !== -1 && app.indexOf('enableHighAccuracy:true') !== -1, 'locate uses watchPosition with high accuracy');
assert(app.indexOf('clearWatch') !== -1, 'locate clears the geolocation watch when toggled off');
var initFn = app.slice(app.indexOf('async function init()'), app.indexOf('async function loadRisk()'));
assert(initFn.indexOf('watchPosition') === -1 && initFn.indexOf('getCurrentPosition') === -1, 'init does not request geolocation on load');
assert(initFn.indexOf('addLocateControl()') !== -1, 'init only adds the locate control');
assert(Number((sw.match(/const C='flood-v(\d+)'/)||[])[1]) >= 60, 'service worker cache is at least flood-v60');

// Report form: (32.07134, 34.94445) is 27 m from נחל שילה on the north/center layer.
// The form used to fill stream only from desert viewpoints (none within 40 km), so it stayed empty.
var shilohTap = ctx.tapStreamChoices(ndStreamLines, 32.07134, 34.94445, {}, 300);
assert(shilohTap.choices.length >= 1, 'report point near Shiloh finds a marked stream within 300 m');
assert((shilohTap.choices[0].stream || shilohTap.choices[0].name || '').indexOf('שילה') !== -1, 'report point near Shiloh resolves to נחל שילה (got ' + (shilohTap.choices[0] && shilohTap.choices[0].name) + ')');
assert(Math.abs(shilohTap.choices[0].distM - 26.7) < 3, 'Shiloh is about 27 m from the 13:01 report point (got ' + shilohTap.choices[0].distM + ' m)');
assert(shilohTap.choices[0].distM <= ctx.TAP_STREAM_REACH_M, 'Shiloh is within the 300 m report stream reach');

if (process.exitCode) process.exit(process.exitCode);
console.log('all checks passed');
