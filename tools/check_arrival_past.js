// Past arrival times must not be worded as upcoming ("בקרוב" / "בעוד").
// The lead from segment_risk*.json counts from the forecast issue time and is clamped at 0, so the
// arrival datetime (date + time, Asia/Jerusalem) must be compared to now.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const root = path.join(__dirname, '..');
const ctx = {window: {}, Intl, Date, console};
ctx.window.window = ctx.window;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'site/flow_status.js'), 'utf8'), ctx);
const FS = ctx.window.FlowStatus;
const H = 3600000;
function ilString(d) {
  const p = {};
  new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).formatToParts(d).forEach(x => { p[x.type] = x.value; });
  return p.year + '-' + p.month + '-' + p.day + ' ' + p.hour + ':' + p.minute;
}
const now = Date.now();
let n = 0;
function ok(cond, msg) { assert(cond, msg); n++; }

// Segment: wave 1 hour ago, stored lead clamped to 0 -> must be past wording.
let past = new Date(now - 1 * H);
let info = FS.arrivalForSegment(null, past, 0);
ok(FS.arrivalKind(info) === 'past', 'segment arrival 1h ago is past');
ok(FS.arrivalText(info).indexOf('בקרוב') === -1 && /^היה צפוי בשעה /.test(FS.arrivalText(info)), 'segment arrival 1h ago: ' + FS.arrivalText(info));

// Segment: wave 20 minutes ago, stored lead 0.6 h (from issue time) -> still past.
info = FS.arrivalForSegment(null, new Date(now - 20 * 60000), 0.6);
ok(FS.arrivalText(info).indexOf('בקרוב') === -1 && FS.arrivalKind(info) === 'past', 'segment arrival 20 min ago');

// Segment: wave in 2 hours stays upcoming.
info = FS.arrivalForSegment(null, new Date(now + 2 * H), 2.8);
ok(FS.arrivalKind(info) === 'soon' && /בעוד ~2 שעות/.test(FS.arrivalText(info)), 'future segment arrival: ' + FS.arrivalText(info));

// Viewpoint: eta datetime yesterday at the same clock time, stale hours_until_first_wave = 0.5.
const yest = new Date(now - 24 * H);
info = FS.arrivalForViewpoint({id: 'VP01', current: {eta_first_wave: ilString(yest), hours_until_first_wave: 0.5}});
ok(FS.arrivalKind(info) === 'past' && FS.arrivalText(info).indexOf('בקרוב') === -1, 'viewpoint eta yesterday: ' + FS.arrivalText(info));

// Viewpoint: no datetime, lead counted from issue time 3 h ago, lead 1 h -> passed 2 h ago.
info = FS.arrivalForViewpoint({id: 'VP02', current: {issued: ilString(new Date(now - 3 * H)), hours_until_first_wave: 1}});
ok(FS.arrivalKind(info) === 'past', 'viewpoint lead from issue time: ' + FS.arrivalText(info));

// Radar status 1 whose time passed uses past wording.
ok(FS.arrivalText({source: 'radar', st: 1, eta: new Date(now - 2 * H), lead: 0.2}).indexOf('היה צפוי') === 0, 'radar st 1 past');

// tap.js prefers risk.when over risk.lead for the flood icon and the arrival line.
const tap = fs.readFileSync(path.join(root, 'site/tap.js'), 'utf8');
ok(tap.indexOf('risk.when ? (risk.when.getTime() - Date.now()) / 3600000 : (risk.lead') !== -1, 'iconRow uses risk.when');
ok(tap.indexOf('var until = risk.when ? (risk.when.getTime() - Date.now()) / 3600000 : risk.lead;') !== -1, 'fillSegment uses risk.when');

console.log('check_arrival_past: ' + n + '/' + n + ' passed');
