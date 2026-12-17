// node tools/check_data_cache.js  - checks site/data_cache.js (shared JSON loader) and that no page script fetches data files directly.
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..', 'site');
let failed = 0;
function ok(c, m) { console.log((c ? 'ok ' : 'FAIL ') + m); if (!c) failed++; }
function makeEnv(responses) {
  const calls = [];
  const win = {};
  const ctx = {window: win, Date, Promise, JSON, String, Object, Number, console, encodeURIComponent,
    fetch: (url, opt) => { calls.push([url, opt]); const r = responses[url] || {ok: false, status: 404}; return Promise.resolve({ok: r.ok !== false, status: r.status || 200, json: () => Promise.resolve(JSON.parse(JSON.stringify(r.body)))}); }};
  vm.runInNewContext(fs.readFileSync(path.join(root, 'data_cache.js'), 'utf8'), ctx);
  return {FD: win.FloodData, calls, win};
}
(async () => {
  const {FD, calls, win} = makeEnv({'data/a.json': {body: {x: 1}}, 'data/channel_segments.geojson': {body: {features: []}}});
  const [p, q] = await Promise.all([FD.json('data/a.json'), FD.json('data/a.json')]);
  ok(calls.length === 1, 'two simultaneous requests for one file make one fetch');
  ok(p === q, 'both callers get the same parsed object');
  ok(calls[0][1] && calls[0][1].cache === 'no-cache', "fetch keeps {cache:'no-cache'}");
  await FD.json('data/a.json');
  ok(calls.length === 1, 'a repeat right after reuses the answer');
  await FD.json('data/channel_segments.geojson'); await FD.json('data/channel_segments.geojson');
  ok(calls.length === 2, 'geometry file is fetched once');
  let status = null;
  try { await FD.json('data/missing.json'); } catch (e) { status = e; }
  ok(status === 404, 'non-ok response rejects with the HTTP status');
  try { await FD.json('data/missing.json'); } catch (e) {}
  ok(calls.filter(c => c[0] === 'data/missing.json').length === 2, 'a failed request is not cached');
  // short-lived files are re-requested after the window
  const realNow = Date.now; let t = realNow();
  const env2 = makeEnv({'data/segment_risk.json': {body: {p: [0]}}});
  const D = Date; const fake = Object.assign(function () { return new D(t); }, {now: () => t});
  const src = fs.readFileSync(path.join(root, 'data_cache.js'), 'utf8');
  const win2 = {}; const calls2 = [];
  vm.runInNewContext(src, {window: win2, Date: fake, Promise, JSON, String, Object, Number,
    fetch: (u) => { calls2.push(u); return Promise.resolve({ok: true, status: 200, json: () => Promise.resolve({p: [0]})}); }});
  await win2.FloodData.json('data/segment_risk.json'); t += 30000; await win2.FloodData.json('data/segment_risk.json');
  ok(calls2.length === 1, 'risk file reused inside the short window');
  t += 120000; await win2.FloodData.json('data/segment_risk.json');
  ok(calls2.length === 2, 'risk file is requested again after the window');
  // wiring
  const idx = fs.readFileSync(path.join(root, 'index.html'), 'utf8'), sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  ok(/<script src=".\/data_cache.js"><\/script>/.test(idx) && idx.indexOf('data_cache.js') < idx.indexOf('./app.js'), 'index.html loads data_cache.js before app.js');
  ok(sw.indexOf("'./data_cache.js'") > 0, 'service worker precaches data_cache.js');
  ok(idx.indexOf('id="refresh-data"') > 0 && idx.indexOf('aria-label="רענון"') > 0 && idx.indexOf('title="רענון הנתונים"') > 0, 'map refresh button has its accessible name and tooltip');
  ok(Number((sw.match(/const C='flood-v(\d+)'/) || [])[1]) >= 94, 'service worker cache is at least flood-v94');
  ok(sw.indexOf("searchParams.has('v')") > 0 && sw.indexOf("searchParams.has('refresh')") > 0, 'service worker bypasses cache for refresh query params');
  ok(FD.bust('data/segment_risk.json') === 'data/segment_risk.json', 'bust leaves urls unchanged without a token');
  win.FLOOD_REFRESH = '1700000000000';
  ok(FD.bust('data/segment_risk.json') === 'data/segment_risk.json?v=1700000000000', 'bust adds v to segment risk');
  ok(FD.bust('data/risk_live.geojson') === 'data/risk_live.geojson?v=1700000000000', 'bust adds v to risk_live');
  ok(FD.bust('data/config.json?x=1') === 'data/config.json?x=1&v=1700000000000', 'bust appends to an existing query');
  ok(FD.bust('https://raw.githubusercontent.com/eyalevi235-arch/Flood-alerts/radar-live/radar_live/segment_radar.json') === 'https://raw.githubusercontent.com/eyalevi235-arch/Flood-alerts/radar-live/radar_live/segment_radar.json?v=1700000000000', 'bust adds v to the radar-live flag url');
  ok(FD.bust('data/channel_segments.geojson') === 'data/channel_segments.geojson', 'geometry is not cache-busted');
  ok(FD.bust('data/israel_border.geojson') === 'data/israel_border.geojson', 'border geometry is not cache-busted');
  const n = calls.length;
  await FD.json('data/segment_risk.json').catch(() => {});
  ok(calls.length === n + 1 && calls[n][0] === 'data/segment_risk.json?v=1700000000000', 'volatile fetch carries v=');
  ok(calls[n][1] && calls[n][1].cache === 'no-store', 'volatile refresh fetch uses no-store');
  const n2 = calls.length;
  await FD.json('data/israel_border.geojson').catch(() => {});
  ok(calls.length === n2 + 1 && calls[n2][0] === 'data/israel_border.geojson' && calls[n2][1].cache === 'no-cache', 'geometry fetch stays plain and no-cache during refresh');
  for (const f of ['app.js', 'tap.js', 'flow_marker.js']) {
    const s = fs.readFileSync(path.join(root, f), 'utf8');
    const direct = (s.match(/fetch\(\s*['"]data\/(segment_risk|segment_risk_nondesert|channel_segments|channel_segments_nondesert|risk_live|small_streams_(nd|de)|segment_accuracy)/g) || []);
    ok(direct.length === 0, f + ' has no direct fetch of the shared data files');
  }
  process.exit(failed ? 1 : 0);
})();
