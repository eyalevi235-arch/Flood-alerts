// Report-form stream fill and report_id reuse. Run from the repo root:
// node tools/check_report_stream.js
'use strict';
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var root = path.join(__dirname, '..');
function fail(msg) { console.error('FAIL ' + msg); process.exitCode = 1; }
function assert(cond, msg) { if (!cond) fail(msg); else console.log('ok ' + msg); }

var ctx = {
  console: console,
  setTimeout: setTimeout,
  Promise: Promise,
  document: { getElementById: function () { return null; } }
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'site/tap_basin.js'), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'site/tap.js'), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'site/report_rules.js'), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'site/reports.js'), 'utf8'), ctx);

assert(typeof ctx.reportStreamAt === 'function', 'reportStreamAt is exported for the report form');
assert(typeof ctx.reportChannelLines === 'function', 'reportChannelLines includes desert and north/center');
assert(typeof ctx.ensureReportId === 'function', 'ensureReportId generates one id per report');

var north = JSON.parse(fs.readFileSync(path.join(root, 'site/data/channel_segments_nondesert.geojson'), 'utf8'));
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
var ndLines = (north.features || []).filter(function (f) {
  return Number(f.properties && f.properties.hidden) !== 1;
}).map(ndLine);

var hit = ctx.reportStreamAt(32.07134, 34.94445, ndLines);
assert(hit, '13:01 report point (32.07134, 34.94445) finds a stream within 300 m');
assert(ctx.reportStreamNameOf(hit) === 'נחל שילה', 'report stream field is נחל שילה (got ' + ctx.reportStreamNameOf(hit) + ')');
assert(Math.abs(hit.distM - 26.7) < 3, 'distance to Shiloh is about 26.7 m (got ' + hit.distM + ')');
assert(hit.distM <= ctx.TAP_STREAM_REACH_M, 'Shiloh is inside the 300 m reach');

var desert = JSON.parse(fs.readFileSync(path.join(root, 'site/data/channel_segments.geojson'), 'utf8'));
function deLine(f) {
  var p = f.properties || {}, g = f.geometry || {};
  return {
    coords: g.coordinates, id: p.id, name: p.name || '', nameHe: p.name_he || '',
    flowsInto: p.flows_into || '', mainNahal: p.main_nahal || '', area: Number(p.a),
    basin: p.b != null ? String(p.b) : '', region: 'desert', perennial: false
  };
}
var deLines = (desert.features || []).map(deLine);
var both = ctx.reportChannelLines({lines: deLines, northLines: ndLines});
assert(both.length === deLines.length + ndLines.length, 'report lookup searches desert and north/center together');
var hitBoth = ctx.reportStreamAt(32.07134, 34.94445, both);
assert(hitBoth && ctx.reportStreamNameOf(hitBoth) === 'נחל שילה', 'combined layers still resolve the point to נחל שילה');

// Desert-only would miss Shiloh (the old implicit gap).
var miss = ctx.reportStreamAt(32.07134, 34.94445, deLines);
assert(!miss, 'desert-only layer does not invent a stream at the Shiloh point');

ctx.reportId = null;
var a = ctx.ensureReportId();
var b = ctx.ensureReportId();
assert(a && a === b, 'report_id is generated once and reused');
assert(ctx.reportIdOk(a), 'generated report_id matches the server pattern');
ctx.reportId = null;
var c = ctx.ensureReportId();
assert(c && c !== a, 'report_id resets for a new report');

var reportsSrc = fs.readFileSync(path.join(root, 'site/reports.js'), 'utf8');
assert(reportsSrc.indexOf('if (reportSending) return') !== -1, 'submitReport guards against re-entry');
assert(reportsSrc.indexOf("setSending('report-send'") !== -1 && reportsSrc.indexOf("'שולח…'") !== -1, 'submit button shows a sending state');
assert(reportsSrc.indexOf('reportStreamName') !== -1 && reportsSrc.indexOf('found.nahal') === -1, 'stream is filled from the 300 m snap, not from a viewpoint nahal');

var sw = fs.readFileSync(path.join(root, 'site/sw.js'), 'utf8');
assert(Number((sw.match(/const C='flood-v(\d+)'/) || [])[1]) >= 87, 'service worker cache is at least flood-v87');

if (process.exitCode) process.exit(process.exitCode);
console.log('all report stream checks passed');
