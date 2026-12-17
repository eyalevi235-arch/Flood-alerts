// Confirmed "זורם עכשיו" tags, arrival-time wording, and optional (flagged-off) radar ETA / weak-monitor hooks.
// flowing_now.json is the only source of a confirmed flowing tag. User reports are never read here.
(function (global) {
  'use strict';
  var IL = 'Asia/Jerusalem';
  var FLOWING = {items: [], byVp: {}, bySeg: {}};
  var ETA_RADAR = null;
  var WEAK_MON = {byVp: {}, bySeg: {}};
  var vpMarks = {};
  var siteMap = null;
  var vpsFn = null;

  function num(v) { if (v==null||v==='') return null; var n = Number(v); return Number.isFinite(n) ? n : null; }
  function txt(v, fb) { return (v == null || v === '') ? (fb == null ? '' : String(fb)) : String(v); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function flagOn(v) { return v === true || v === 1 || v === '1' || v === 'on' || v === 'true'; }

  function parseIl(s) {
    if (s instanceof Date) return isNaN(s.getTime()) ? null : s;
    var raw = String(s || '').trim();
    if (!raw) return null;
    var m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(raw);
    if (!m) {
      var d0 = new Date(raw);
      return isNaN(d0.getTime()) ? null : d0;
    }
    var asUTC = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
    var dtf = new Intl.DateTimeFormat('en-US', {timeZone: IL, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'});
    var parts = {};
    dtf.formatToParts(new Date(asUTC)).forEach(function (p) { parts[p.type] = p.value; });
    var seen = Date.UTC(+parts.year, +parts.month - 1, +parts.day, (+parts.hour) % 24, +parts.minute);
    return new Date(asUTC - (seen - asUTC));
  }
  function clockHm(date) {
    if (!date) return '';
    try {
      return new Intl.DateTimeFormat('he-IL', {timeZone: IL, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).format(date);
    } catch (e) { return ''; }
  }
  function israelYmd(date) {
    try {
      var parts = {};
      new Intl.DateTimeFormat('en-CA', {timeZone: IL, year: 'numeric', month: '2-digit', day: '2-digit'}).formatToParts(date).forEach(function (p) { parts[p.type] = p.value; });
      return parts.year + '-' + parts.month + '-' + parts.day;
    } catch (e) { return ''; }
  }
  function clockLabel(date) {
    var hm = clockHm(date);
    if (!hm) return '';
    var day = israelYmd(date), today = israelYmd(new Date());
    if (!day || day === today) return hm;
    var tmr = new Date(); tmr.setDate(tmr.getDate() + 1);
    if (day === israelYmd(tmr)) return 'מחר ' + hm;
    try {
      return new Intl.DateTimeFormat('he-IL', {timeZone: IL, day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).format(date);
    } catch (e) { return hm; }
  }
  function leadPhrase(h) {
    if (h == null || !isFinite(h)) return null;
    if (h < 0) return null;
    if (h < 0.08) return 'בקרוב';
    if (h < 1) return 'בעוד ~' + Math.round(h * 60) + ' דקות';
    var r = Math.round(h * 10) / 10;
    var n = (Math.abs(r - Math.round(r)) < 0.05) ? String(Math.round(r)) : String(r);
    return 'בעוד ~' + n + ' ' + (r === 1 ? 'שעה' : 'שעות');
  }
  function hoursUntil(date) {
    if (!date) return null;
    return (date.getTime() - Date.now()) / 3600000;
  }
  // Lead in hours, always measured from the actual arrival datetime (date + time) to now when it is known.
  // The stored lead (segment_risk*.json lead, hours_until_first_wave, radar lead_h) is counted from the forecast
  // issue time and is clamped at 0, so a wave that already passed kept showing "בקרוב" / "בעוד ~…".
  function leadHours(info) {
    if (!info) return null;
    if (info.eta instanceof Date && !isNaN(info.eta.getTime())) return hoursUntil(info.eta);
    return info.lead == null ? null : num(info.lead);
  }

  function parseFlowing(J, now) {
    var out = {items: [], byVp: {}, bySeg: {}};
    if (!J || J.schema !== 'flowing_now.v1' || !Array.isArray(J.items)) return out;
    now = now || new Date();
    J.items.forEach(function (raw) {
      if (!raw || raw.flowing !== true) return;
      var since = parseIl(raw.since), until = parseIl(raw.until);
      if (!since) return;
      if (until && !(since.getTime() <= now.getTime() && now.getTime() < until.getTime())) return;
      if (!until && now.getTime() < since.getTime()) return;
      var vp = /^VP\d{2}$/.test(String(raw.viewpoint_id || '')) ? raw.viewpoint_id : null;
      var seg = num(raw.segment_id);
      if (!vp && seg == null) return;
      var item = {flowing: true, since: since, until: until, viewpoint_id: vp, segment_id: seg};
      out.items.push(item);
      if (vp) out.byVp[vp] = item;
      if (seg != null) out.bySeg[String(seg)] = item;
    });
    return out;
  }

  function parseEtaRadar(J) {
    if (!J || J.schema !== 'eta.v1' || J.mode !== 'live') return null;
    var byVp = {}, bySeg = {};
    function keepSt(st) { return st === 1 || st === 2 || st === 3; }
    (Array.isArray(J.vp) ? J.vp : []).forEach(function (r) {
      if (!r || Number(r.use) !== 1 || !/^VP\d{2}$/.test(String(r.point || ''))) return;
      var st = Number(r.st);
      if (!keepSt(st)) return;
      var eta = parseIl(r.eta_first_wave);
      byVp[r.point] = {
        source: 'radar', st: st,
        eta: eta, lo: parseIl(r.eta_lo), hi: parseIl(r.eta_hi),
        lead: num(r.lead_h), seg: num(r.seg)
      };
    });
    var seg = J.seg || {};
    var use = Array.isArray(seg.use) ? seg.use : [];
    var stA = Array.isArray(seg.st) ? seg.st : [];
    var etaA = Array.isArray(seg.eta_m) ? seg.eta_m : [];
    var loA = Array.isArray(seg.lo_m) ? seg.lo_m : [];
    var hiA = Array.isArray(seg.hi_m) ? seg.hi_m : [];
    var t0 = num(J.t0);
    if (t0 != null) {
      for (var i = 0; i < use.length; i++) {
        if (Number(use[i]) !== 1) continue;
        var st = Number(stA[i]);
        if (!keepSt(st)) continue;
        var em = num(etaA[i]);
        if (em == null || em < 0) continue;
        function atMin(m) { return (m == null || m < 0) ? null : new Date((t0 + m * 60) * 1000); }
        bySeg[String(i)] = {source: 'radar', st: st, eta: atMin(em), lo: atMin(num(loA[i])), hi: atMin(num(hiA[i])), lead: null, seg: i};
      }
    }
    return {issued: J.issued_utc || null, byVp: byVp, bySeg: bySeg};
  }

  function parseWeak(J) {
    // radar_coverage.json (wm[] by desert segment id) or far_latest.json desert_seg.wm.
    // Optional vp map/list tags viewpoints. p_far / dm_far are ignored here.
    var out = {byVp: {}, bySeg: {}, wm: null};
    if (!J || typeof J !== 'object') return out;
    var wm = Array.isArray(J.wm) ? J.wm : (J.desert_seg && Array.isArray(J.desert_seg.wm) ? J.desert_seg.wm : null);
    if (J.schema === 'weak_monitor.v1' && Array.isArray(J.items) && !wm) {
      J.items.forEach(function (r) {
        if (!r || r.weak !== true) return;
        var vp = r.viewpoint_id || r.point;
        var seg = num(r.segment_id != null ? r.segment_id : r.seg);
        if (/^VP\d{2}$/.test(String(vp || ''))) out.byVp[vp] = true;
        if (seg != null) out.bySeg[String(seg)] = true;
      });
      return out;
    }
    if (wm) {
      out.wm = wm;
      for (var i = 0; i < wm.length; i++) {
        if (wm[i] === 1 || wm[i] === true) out.bySeg[String(i)] = true;
      }
    }
    var vp = J.vp;
    if (Array.isArray(vp)) {
      vp.forEach(function (id) { if (/^VP\d{2}$/.test(String(id || ''))) out.byVp[id] = true; });
    } else if (vp && typeof vp === 'object') {
      Object.keys(vp).forEach(function (id) {
        if (/^VP\d{2}$/.test(id) && (vp[id] === 1 || vp[id] === true)) out.byVp[id] = true;
      });
    }
    return out;
  }

  function flowingAtVp(id) { return (id && FLOWING.byVp[id]) || null; }
  function flowingAtSeg(seg) { return (seg != null && FLOWING.bySeg[String(seg)]) || null; }
  function weakAtVp(id) { return !!(id && WEAK_MON.byVp[id]); }
  function weakAtSeg(seg) { return !!(seg != null && WEAK_MON.bySeg[String(seg)]); }

  function iconArrival(current) {
    var c = current || {};
    var eta = parseIl(c.eta_first_wave);
    var lead = eta ? hoursUntil(eta) : num(c.hours_until_first_wave);
    // No datetime: hours_until_first_wave counts from the forecast issue time, so shift it to now.
    if (!eta && lead != null) { var iss = parseIl(c.issued); if (iss) lead -= (Date.now() - iss.getTime()) / 3600000; }
    if (!eta && lead == null) return null;
    return {source: 'icon', st: 0, eta: eta, lo: null, hi: null, lead: lead};
  }
  function arrivalForViewpoint(v) {
    if (!v) return null;
    if (ETA_RADAR && ETA_RADAR.byVp[v.id]) return ETA_RADAR.byVp[v.id];
    return iconArrival(v.current);
  }
  function arrivalForSegment(seg, iconWhen, iconLead) {
    if (ETA_RADAR && seg != null && ETA_RADAR.bySeg[String(seg)]) return ETA_RADAR.bySeg[String(seg)];
    var eta = iconWhen instanceof Date ? iconWhen : parseIl(iconWhen);
    var lead = eta ? hoursUntil(eta) : num(iconLead);
    if (!eta && lead == null) return null;
    return {source: 'icon', st: 0, eta: eta, lo: null, hi: null, lead: lead};
  }

  function arrivalText(info) {
    if (!info) return '';
    if (info.st === 3) return 'כנראה זורם עכשיו';
    var clock = info.eta ? clockLabel(info.eta) : '';
    var lead = leadHours(info);
    if (info.st === 1 && !(lead != null && lead < 0)) {
      return clock ? ('גל צפוי בערך ' + clock + ' (אם הגשם יימשך)') : 'גל צפוי אם הגשם יימשך';
    }
    if (lead != null && lead < 0) {
      return clock ? ('היה צפוי בשעה ' + clock) : 'לפי ההערכה הגל כבר אמור היה להגיע או לעבור';
    }
    var leadTxt = leadPhrase(lead);
    var range = '';
    if (info.lo && info.hi) {
      var a = clockHm(info.lo), b = clockHm(info.hi);
      if (a && b && a !== b) range = ' · ' + a + '–' + b;
    }
    if (leadTxt && clock) return 'צפוי לזרום ' + leadTxt + ' (' + clock + range + ')';
    if (leadTxt) return 'צפוי לזרום ' + leadTxt;
    if (clock) return 'צפוי לזרום בשעה ' + clock + range;
    return '';
  }
  function arrivalKind(info) {
    if (!info) return '';
    if (info.st === 3) return 'maybe';
    var lead = leadHours(info);
    if (lead != null && lead < 0) return 'past';
    return 'soon';
  }

  function sinceClock(item) { return item && item.since ? clockLabel(item.since) : ''; }

  function appendFlowingTag(root, item) {
    if (!root || !item) return;
    var tag = el('div', 'flow-now-tag', 'זורם עכשיו');
    var since = sinceClock(item);
    if (since) tag.appendChild(el('span', 'flow-now-since', ' מאז ' + since));
    root.appendChild(tag);
  }
  function appendWeakTag(root) {
    if (!root) return;
    root.appendChild(el('div', 'weak-mon-tag', 'ניטור חלש באזור הזה – המכ״ם רואה גרוע. התגית לא משנה את האחוז.'));
  }
  function appendArrivalLine(root, info) {
    if (!root) return;
    var text = arrivalText(info);
    if (!text) return;
    // Radar status 3 is a distinct tag, never the confirmed-report "זורם עכשיו" pill.
    if (info.st === 3) {
      root.appendChild(el('div', 'eta-maybe-tag', text));
      return;
    }
    root.appendChild(el('div', 'eta-line eta-' + arrivalKind(info), text));
  }

  function markerFill(v) {
    if (flowingAtVp(v.id)) return '#0a7a4a';
    var thr = (typeof thrFor === 'function') ? thrFor(v.current) : 0.3;
    var p = v.current && num(v.current.prob);
    return (p != null && p >= thr) ? '#c0392b' : '#1e88e5';
  }

  function setVpMark(id, mk) { if (id) vpMarks[id] = mk; }
  function clearVpMarks() { vpMarks = {}; }
  function attach(map, getVps) {
    if (map) siteMap = map;
    if (typeof getVps === 'function') vpsFn = getVps;
  }
  function focusViewpoint(id) {
    var mk = vpMarks[id];
    var m = siteMap;
    if (!mk || !m) return false;
    var ll = mk.getLatLng();
    m.setView(ll, Math.max(m.getZoom(), 12), {animate: false});
    mk.openPopup();
    return true;
  }

  function etaRows(VPS) {
    var rows = [];
    (Array.isArray(VPS) ? VPS : []).forEach(function (v) {
      if (!v || !v.id) return;
      var fl = flowingAtVp(v.id);
      var info = arrivalForViewpoint(v);
      var lead = leadHours(info);
      if (fl) {
        rows.push({v: v, flowing: fl, info: info, sort: -1e9, lead: lead});
        return;
      }
      if (info && info.st === 3) {
        rows.push({v: v, flowing: fl, info: info, sort: -1e8, lead: lead});
        return;
      }
      if (!info || lead == null || lead < 0 || lead > 24) return;
      var sort = info.eta ? info.eta.getTime() : (Date.now() + lead * 3600000);
      rows.push({v: v, flowing: fl, info: info, sort: sort, lead: lead});
    });
    rows.sort(function (a, b) { return a.sort - b.sort; });
    var flowingN = 0, upcoming = [];
    rows.forEach(function (r) { if (r.flowing) flowingN++; else upcoming.push(r); });
    var cap = 10;
    if (upcoming.length > cap) {
      var extra = upcoming.length - cap;
      upcoming = upcoming.slice(0, cap);
      upcoming[upcoming.length - 1].more = extra; // marker unused; we append a note in render
      rows = rows.filter(function (r) { return r.flowing; }).concat(upcoming);
      rows.more = extra;
    }
    return rows;
  }

  function refreshEtaList() {
    renderEtaList(vpsFn ? vpsFn() : null);
  }
  function renderEtaList(VPS) {
    if (!VPS && vpsFn) VPS = vpsFn();
    var host = document.getElementById('eta-list');
    if (!host) return;
    while (host.firstChild) host.removeChild(host.firstChild);
    var rows = etaRows(VPS);
    if (!rows.length) {
      host.appendChild(el('div', 'muted', 'אין כרגע דיווח מאושר או זמן הגעה קרוב'));
      return;
    }
    if (rows.more) host.setAttribute('data-more', String(rows.more));
    rows.forEach(function (row) {
      var btn = el('button', 'eta-item', '');
      btn.type = 'button';
      var title = txt(row.v.name_he, row.v.id);
      var nahal = txt(row.v.nahal);
      var label = title;
      if (nahal && title.indexOf(nahal) === -1) label = nahal + ' · ' + title;
      btn.appendChild(el('div', 'eta-item-name', label));
      if (row.flowing) btn.appendChild(el('div', 'flow-now-tag tight', 'זורם עכשיו' + (sinceClock(row.flowing) ? ' מאז ' + sinceClock(row.flowing) : '')));
      else if (row.info && row.info.st === 3) btn.appendChild(el('div', 'eta-maybe-tag tight', arrivalText(row.info)));
      else if (row.info) btn.appendChild(el('div', 'eta-item-when', arrivalText(row.info)));
      btn.addEventListener('click', function () { focusViewpoint(row.v.id); });
      host.appendChild(btn);
    });
    if (rows.more) host.appendChild(el('div', 'muted', 'ועוד ' + rows.more + ' נקודות ב־24 השעות הקרובות'));
  }

  function jget(p, d) {
    var url = (window.FloodData && FloodData.bust) ? FloodData.bust(p) : p;
    return fetch(url, {cache: window.FLOOD_REFRESH ? 'no-store' : 'no-cache'}).then(function (r) { if (!r.ok) throw r.status; return r.json(); }).catch(function () { return d; });
  }

  function loadFlowStatus(cfg) {
    var tasks = [jget('data/flowing_now.json', null)];
    var wantEta = !!(cfg && flagOn(cfg.eta_radar));
    var wantWeak = !!(cfg && flagOn(cfg.weak_monitor));
    if (wantEta) tasks.push(jget('data/eta_latest.json', null));
    else tasks.push(Promise.resolve(null));
    if (wantWeak) {
      tasks.push(jget('data/radar_coverage.json', null).then(function (J) {
        var p = parseWeak(J);
        if (p.wm || Object.keys(p.bySeg).length || Object.keys(p.byVp).length) return p;
        return jget('data/far_latest.json', null).then(parseWeak);
      }));
    } else tasks.push(Promise.resolve({byVp: {}, bySeg: {}, wm: null}));
    return Promise.all(tasks).then(function (pair) {
      FLOWING = parseFlowing(pair[0]);
      ETA_RADAR = wantEta ? parseEtaRadar(pair[1]) : null;
      WEAK_MON = wantWeak ? (pair[2] || {byVp: {}, bySeg: {}, wm: null}) : {byVp: {}, bySeg: {}, wm: null};
      var leg=document.getElementById('wm-legend');
      if(leg){
        var has=wantWeak&&WEAK_MON&&(WEAK_MON.wm||Object.keys(WEAK_MON.bySeg).length||Object.keys(WEAK_MON.byVp).length);
        leg.hidden=!has;
      }
      return {flowing: FLOWING, eta: ETA_RADAR, weak: WEAK_MON};
    });
  }

  global.FlowStatus = {
    attach: attach,
    load: loadFlowStatus,
    parseFlowing: parseFlowing,
    parseEtaRadar: parseEtaRadar,
    parseWeak: parseWeak,
    flowingAtVp: flowingAtVp,
    flowingAtSeg: flowingAtSeg,
    weakAtVp: weakAtVp,
    weakAtSeg: weakAtSeg,
    arrivalForViewpoint: arrivalForViewpoint,
    arrivalForSegment: arrivalForSegment,
    arrivalText: arrivalText,
    arrivalKind: arrivalKind,
    leadPhrase: leadPhrase,
    leadHours: leadHours,
    clockLabel: clockLabel,
    appendFlowingTag: appendFlowingTag,
    appendWeakTag: appendWeakTag,
    appendArrivalLine: appendArrivalLine,
    markerFill: markerFill,
    setVpMark: setVpMark,
    clearVpMarks: clearVpMarks,
    focusViewpoint: focusViewpoint,
    renderEtaList: renderEtaList,
    refreshEtaList: refreshEtaList,
    etaRows: etaRows
  };
})(window);
