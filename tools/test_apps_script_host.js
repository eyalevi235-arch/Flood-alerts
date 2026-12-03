// Runs tools/subscriptions_apps_script.gs in a sandbox WITHOUT a global URL class (as in Apps Script V8)
// and checks that cleanRecord_ accepts real push hosts and rejects look-alikes. No network.
const vm = require('vm'), fs = require('fs'), path = require('path'), assert = require('assert');
const src = fs.readFileSync(path.join(__dirname, 'subscriptions_apps_script.gs'), 'utf8');
const ctx = {console, Utilities: {computeDigest: () => new Array(32).fill(1), DigestAlgorithm: {SHA_256: 1}, Charset: {UTF_8: 1}}};
ctx.URL = undefined; ctx.URLSearchParams = undefined;
vm.createContext(ctx); vm.runInContext(src, ctx);
const keys = {p256dh: 'B' + 'A'.repeat(86), auth: 'A'.repeat(22)};
const rec = ep => ({uid: 'utest12345', points: [], streams: [], threshold: null, custom: [], push: {endpoint: ep, keys}});
const ok = ['https://fcm.googleapis.com/fcm/send/abc', 'https://updates.push.services.mozilla.com/wpush/v2/abc',
  'https://web.push.apple.com/QAbc', 'https://wns2-par02p.notify.windows.com/w/?token=x', 'https://FCM.googleapis.com:443/fcm/send/x'];
const bad = ['http://fcm.googleapis.com/fcm/send/abc', 'https://evil.com/fcm.googleapis.com', 'https://fcm.googleapis.com.evil.com/x',
  'https://user:pw@fcm.googleapis.com/x', 'https://evil.com@fcm.googleapis.com/x', 'https://evil.com#@fcm.googleapis.com/', 'https://push.apple.com/x',
  'https://.notify.windows.com/x', 'ftp://fcm.googleapis.com/x', 'test-delete-me', 'https://fcm.googleapis.com@evil.com/x'];
ok.forEach(e => assert(ctx.cleanRecord_(rec(e)), 'should accept ' + e));
bad.forEach(e => assert(!ctx.cleanRecord_(rec(e)), 'should reject ' + e));
console.log('apps script hostOk_ OK:', ok.length, 'accepted,', bad.length, 'rejected, URL undefined =', typeof ctx.URL === 'undefined');
