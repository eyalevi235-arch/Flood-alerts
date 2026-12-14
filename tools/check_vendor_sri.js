// Checks that the SRI values in site/app.js match the vendored MapLibre files, that site/vendor/VENDOR.md lists their SHA-256,
// and that the page CSP has no Esri host. Run from the repo root: node tools/check_vendor_sri.js
'use strict';
var fs = require('fs'), path = require('path'), crypto = require('crypto');
var root = path.join(__dirname, '..');
var bad = 0;
function ok(c, m) { if (c) console.log('ok ' + m); else { console.error('FAIL ' + m); bad = 1; } }
function h(f, a, enc) { return crypto.createHash(a).update(fs.readFileSync(path.join(root, 'site/vendor', f))).digest(enc); }
var app = fs.readFileSync(path.join(root, 'site/app.js'), 'utf8');
var md = fs.readFileSync(path.join(root, 'site/vendor/VENDOR.md'), 'utf8');
var sri = { css: 'maplibre-gl.css', js: 'maplibre-gl-csp.js', plugin: 'leaflet-maplibre-gl.js' };
Object.keys(sri).forEach(function (k) {
  var want = 'sha384-' + h(sri[k], 'sha384', 'base64');
  ok(app.indexOf(k + ":'" + want + "'") >= 0, 'SRI for ' + sri[k]);
});
['maplibre-gl-csp.js', 'maplibre-gl-csp-worker.js', 'maplibre-gl.css', 'leaflet-maplibre-gl.js', 'leaflet.js', 'leaflet.css'].forEach(function (f) {
  ok(md.indexOf(h(f, 'sha256', 'hex')) >= 0, 'VENDOR.md lists the SHA-256 of ' + f);
});
var html = fs.readFileSync(path.join(root, 'site/index.html'), 'utf8');
var csp = (html.match(/Content-Security-Policy" content="([^"]*)"/) || [])[1] || '';
var img=(csp.match(/img-src[^;]*/)||[''])[0];
ok(csp && !/services\.arcgisonline/.test(csp) && /server\.arcgisonline\.com/.test(img) && csp.replace(img,'').indexOf('arcgisonline')<0, 'CSP allows server.arcgisonline.com in img-src only (Esri relief)');
ok(!/World_Imagery/.test(app), 'Esri satellite imagery is not used');
ok(/img-src[^;]*tiles\.openfreemap\.org/.test(csp) && /connect-src[^;]*tiles\.openfreemap\.org/.test(csp) && /img-src[^;]*tiles\.maps\.eox\.at/.test(csp), 'CSP allows OpenFreeMap and EOX tiles');
ok(/worker-src 'self'(;|$)/.test(csp) && csp.indexOf('blob:') < 0, "CSP worker-src is 'self' only (no blob:)");
ok(/World_Topo_Map/.test(app) && /Powered by /.test(app), 'Esri relief layer is present with Powered by Esri');
ok(/savedBase='sat'/.test(app) && /localStorage\.basemap\|\|'sat'/.test(app), 'default basemap is satellite');
ok(/s2cloudless_3857/.test(app) && !/s2cloudless-20(17|18|19|2\d)/.test(app), 'satellite layer is s2cloudless_3857 (2016) only');
process.exit(bad);
