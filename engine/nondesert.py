"""North/center and perennial streams. Separate from the desert engine.

Scores catchments_nondesert.json with model/nondesert_flow.txt (and the
significant-flood booster). Desert files and desert scoring are not used here.
"""
import gzip, json, math, os
import numpy as np
import pandas as pd
import lightgbm as lgb

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
METRICS = json.load(open(f'{ROOT}/model/nondesert_metrics.json'))
FEATS = METRICS['features']
FLOW = METRICS['results']['nondesert_flow']
SIG = METRICS['results']['nondesert_sig']
FLOW_THR = float(FLOW['thr'])
SIG_THR = float(SIG['thr'])
# Sub-region alert thresholds on the calibrated basin probability p (approved by Eyal 2.12.2026 10:47 IL: north-east 0.25, center 0.3).
# Kill switch: ND_SUBREGION_THR=0 restores the previous behavior (display threshold 0.3 everywhere, alert = raw >= FLOW_THR).
SUBREGION_THR = os.environ.get('ND_SUBREGION_THR', '1') != '0'
LEGACY_THR = 0.3
_ATHR = {}
try:
    _ATHR = json.load(open(f'{ROOT}/model/nondesert_alert_thr.json'))
except (OSError, ValueError):
    SUBREGION_THR = False
NE_B2 = frozenset(int(x) for x in _ATHR.get('ne_b2', []))
NE_SIDS = frozenset(int(x) for x in _ATHR.get('ne_sids', []))
ALERT_THR = {k: float(v) for k, v in (_ATHR.get('thr') or {}).items() if k in ('ne', 'center')}
if SUBREGION_THR and set(ALERT_THR) != {'ne', 'center'}:
    SUBREGION_THR = False
if not SUBREGION_THR:
    ALERT_THR = {'ne': LEGACY_THR, 'center': LEGACY_THR}
DRY_MM = 3.0
WET = 0.1
BY_ID = {}
# Display-only downstream propagation (fix A, approved by Eyal 30.11.2026 19:26 IL). Kill switch: ND_DS_PROPAGATE=0.
# Only the published map probability (segment_risk_nondesert.json `p`) is propagated; `p_orig` keeps the model value.
# Alerts/push (BY_ID / nd.lookup), basin scores, threshold, calibration and `strong` are NOT changed.
DS_PROPAGATE = os.environ.get('ND_DS_PROPAGATE', '1') != '0'
DS_K = 0.3
# Recent-rain window (prepared 15.12.2026 for Eyal's approval). The event window used to start at 'now', so a basin's risk
# fell to 0 as soon as the forecast showed the rain had ended, while the flow peak arrives hours later.
# The window now also looks back N hours, N = clip(ceil(tt_med_h + RECENT_FLOW_H), RECENT_MIN_H, RECENT_MAX_H), so rain that
# has just fallen keeps the basin scored until the expected flow window ends. Same model, features, threshold and calibration:
# the basin is scored on both windows and keeps the higher probability. Kill switch: ND_RECENT_RAIN=0 restores the old window.
RECENT_RAIN = os.environ.get('ND_RECENT_RAIN', '1') != '0'
RECENT_FLOW_H = 6.0
RECENT_MIN_H = 6
RECENT_MAX_H = 12


def _load():
    cat = json.load(open(f'{ROOT}/data/catchments_nondesert.json'))
    static = json.load(open(f'{ROOT}/data/nondesert_basin_features.json'))
    with gzip.open(f'{ROOT}/data/channel_segments_nondesert.json.gz', 'rt') as f:
        segs = json.load(f)
    flow = lgb.Booster(model_file=f'{ROOT}/model/nondesert_flow.txt')
    sig = lgb.Booster(model_file=f'{ROOT}/model/nondesert_sig.txt')
    return cat, static, segs, flow, sig


def subregion(sid):
    """'ne' (Galilee, Kishon, Jordan, Kinneret, Beit She'an valley) or 'center' for a basin id. Unknown ids are center."""
    try:
        n = int(sid)
    except (TypeError, ValueError):
        return 'center'
    return 'ne' if (n in NE_SIDS or n // 1000 in NE_B2) else 'center'


def alert_thr_for(sub):
    return ALERT_THR['ne'] if sub == 'ne' else ALERT_THR['center']


def is_alert(p_cal, raw, dry, sub):
    """Basin alert. Sub-region rule: published calibrated p (3 decimals) >= the sub-region threshold.
    Legacy rule (ND_SUBREGION_THR=0): raw booster score >= FLOW_THR. Dry forecast (max24 < 3 mm) is never an alert."""
    if dry:
        return False
    if SUBREGION_THR:
        return round(float(p_cal), 3) >= alert_thr_for(sub)
    return float(raw) >= FLOW_THR


def _platt(p, a, b):
    p = np.clip(np.asarray(p, dtype=float), 1e-4, 1 - 1e-4)
    logit = np.log(p / (1 - p))
    return 1 / (1 + np.exp(-(a * logit + b)))


def _roll_max(x, w):
    x = np.asarray(x, dtype=float)
    if len(x) == 0:
        return 0.0
    if len(x) <= w:
        return float(x.sum())
    c = np.cumsum(x)
    prev = np.concatenate([[0.0], c[:-w]])
    return float((c[w - 1:] - prev).max())


def _weighted_series(g, mask):
    r = np.array(mask['r'], dtype=int)
    c = np.array(mask['c'], dtype=int)
    w = np.array(mask['w'], dtype=float)
    w = w / max(float(w.sum()), 1e-12)
    hourly = np.diff(g.cs, axis=0)
    return (hourly[:, r, c] * w).sum(1)


def recent_window_h(basin):
    """Look-back hours for the recent-rain window: outlet travel time (tt_med) plus a flow allowance, clipped."""
    try:
        tt = float(basin.get('tt_med_s') or 0) / 3600.0
    except (TypeError, ValueError):
        tt = 0.0
    if not np.isfinite(tt) or tt < 0:
        tt = 0.0
    return int(min(RECENT_MAX_H, max(RECENT_MIN_H, math.ceil(tt + RECENT_FLOW_H))))


def event_features(series, times, now, lookback_h=0):
    """Next rain event in the forecast, plus antecedent rain before it starts.
    lookback_h > 0 also counts rain that fell in the last lookback_h hours as part of the event window."""
    times = pd.DatetimeIndex(times)
    series = np.asarray(series, dtype=float)
    wet = series >= WET
    t_from = now - pd.Timedelta(hours=int(lookback_h)) if lookback_h else now
    horizon = np.where((times >= t_from) & (times <= now + pd.Timedelta(hours=72)))[0]
    max24 = _roll_max(series[horizon], 24) if len(horizon) else 0.0
    wet_h = [int(i) for i in horizon if wet[i]]
    if wet_h:
        start = wet_h[0]
        while start > 0:
            j = start - 1
            while j >= 0 and not wet[j]:
                j -= 1
            if j >= 0 and (start - j) <= 24:
                start = j
            else:
                break
        end = start
        dry = 0
        for k in range(start, len(series)):
            if wet[k]:
                dry = 0
                end = k
            else:
                dry += 1
                if dry >= 24:
                    break
        sl = series[start:end + 1]
    else:
        start = int(horizon[0]) if len(horizon) else 0
        sl = np.zeros(0)
    def ante(hours):
        a = max(0, start - hours)
        return float(series[a:start].sum())
    peak_off = int(np.argmax(sl)) if len(sl) else 0
    peak_i = start + peak_off
    return dict(
        dur_h=float(len(sl)),
        total=float(sl.sum()) if len(sl) else 0.0,
        max1=float(sl.max()) if len(sl) else 0.0,
        max3=_roll_max(sl, 3),
        max6=_roll_max(sl, 6),
        max12=_roll_max(sl, 12),
        max24=_roll_max(sl, 24),
        ante3=ante(72),
        ante7=ante(168),
        ante30=ante(720),
        forecast_max24=max24,
        peak_time=times[min(peak_i, len(times) - 1)],
        start_i=int(start),
    )


def _static_row(sid, basin, static):
    st = static.get(str(sid), {})
    def num(key, default=0.0):
        v = st.get(key, default)
        if v is None or (isinstance(v, float) and not np.isfinite(v)):
            return -1.0 if key == 'summer_flow_frac' else default
        return float(v)
    per = st.get('perennial', basin.get('perennial'))
    return dict(
        area=num('area_dem', basin.get('area_km2') or 0),
        elev=num('elev_mean', basin.get('elev') or 0),
        relief=num('relief', basin.get('relief') or 0),
        lat=num('olat', 0),
        lon=num('olon', 0),
        perennial=1.0 if per in (1, 1.0, True, '1') else 0.0,
        cn_mean=num('cn_mean'),
        f_built=num('f_built'),
        f_crop=num('f_crop'),
        f_veg=num('f_veg'),
        f_rock=num('f_rock'),
        f_hsgAB=num('f_hsgAB'),
        f_hsgD=num('f_hsgD'),
        clay_mean=num('clay_mean'),
        sand_mean=num('sand_mean'),
        summer_flow_frac=num('summer_flow_frac', -1.0),
    )


def score_basins(g, now):
    cat, static, segs, flow_b, sig_b = _load()
    rows = []
    meta = []
    for sid, basin in cat['basins'].items():
        series = _weighted_series(g, basin['mask'])
        st = _static_row(sid, basin, static)
        evs = [event_features(series, g.t, now)]
        if RECENT_RAIN:
            ev1 = event_features(series, g.t, now, recent_window_h(basin))
            if ev1['start_i'] != evs[0]['start_i'] or ev1['dur_h'] != evs[0]['dur_h']:
                evs.append(ev1)
        for k, ev in enumerate(evs):
            doy = ev['peak_time'].dayofyear
            row = dict(ev)
            row.update(st)
            row['doy_s'] = float(np.sin(2 * np.pi * doy / 365))
            row['doy_c'] = float(np.cos(2 * np.pi * doy / 365))
            rows.append(row)
            meta.append((sid, basin, ev, st, k))
    X = np.array([[float(r.get(f, -1.0 if f == 'summer_flow_frac' else 0.0)) for f in FEATS] for r in rows], dtype=float)
    raw_f = flow_b.predict(X)
    raw_s = sig_b.predict(X)
    cal_f = _platt(raw_f, FLOW['platt_a'], FLOW['platt_b'])
    cal_s = _platt(raw_s, SIG['platt_a'], SIG['platt_b'])
    # One candidate per window; keep the window with the higher published probability (ties keep the forward window).
    best = {}
    for i, (sid, basin, ev, st, k) in enumerate(meta):
        pf = 0.0 if ev['forecast_max24'] < DRY_MM else float(cal_f[i])
        if sid not in best or pf > best[sid][0]:
            best[sid] = (pf, i)
    out = {}
    for sid, (pf, i) in best.items():
        _, basin, ev, st, k = meta[i]
        dry = ev['forecast_max24'] < DRY_MM
        ps = 0.0 if dry else float(cal_s[i])
        sub = subregion(sid)
        thr_site = alert_thr_for(sub)
        alert = is_alert(pf, raw_f[i], dry, sub)
        strong = (not dry) and float(raw_s[i]) >= SIG_THR
        out[str(sid)] = dict(
            sid=str(sid), name=basin.get('name') or sid, station=basin.get('name_station') or '',
            perennial=bool(st['perennial']), region='north_center',
            lat=st['lat'], lon=st['lon'], area=float(basin.get('area_km2') or st['area']),
            p=round(pf, 3), p_raw=round(float(raw_f[i]), 3), p_sig=round(ps, 3),
            alert=alert, strong=strong, sub=sub, thr=thr_site, rain=round(ev['total'], 1),
            max24=round(ev['forecast_max24'], 1), peak=ev['peak_time'], dry=dry, recent=bool(k == 1),
        )
    return out, segs['segments']


def score_all(g, now):
    """Basin scores, then each segment inherits its basin and keeps its own travel time."""
    global BY_ID
    import flood_engine as fe
    basins, segments = score_basins(g, now)
    T1 = now + pd.Timedelta(hours=72)
    recs = []
    by = {}
    for s in segments:
        b = basins.get(str(s.get('basin')))
        area_b = float(b['area']) if b else 1.0
        scale = min(1.0, float(s.get('area_km2') or 0) / max(area_b, 1e-6)) ** 0.3
        p = 0.0 if not b else round(min(1.0, b['p'] * scale), 3)
        routed = fe.route_segment(g, s, now - pd.Timedelta(hours=24), T1)
        eta = routed['first'] if routed else None
        if eta is None and b and p >= 0.05 and b.get('peak') is not None:
            eta = b['peak'] + pd.Timedelta(seconds=float(s.get('tt_p10_s') or 0))
        if p < 0.05:
            eta = None
        lead = None
        if eta is not None:
            lead = (eta - now).total_seconds() / 3600.0
            if lead < 0:
                lead = 0.0
        rec = dict(
            id=int(s['id']), prob=p, rain=b['rain'] if b else 0.0, eta=eta,
            lead=None if lead is None else round(float(lead), 1),
            tt_p10_s=int(s.get('tt_p10_s') or 0), tt_med_s=int(s.get('tt_med_s') or 0),
            area=round(float(s.get('area_km2') or 0), 2),
            name=s.get('name') or (b['name'] if b else ''),
            perennial=bool(s.get('perennial')), strong=bool(b and b['strong'] and p >= 0.05),
            sub=b['sub'] if b else None,
            region='north_center', basin=str(s.get('basin') or ''),
            nahal=s.get('name') or (b['name'] if b else ''),
        )
        recs.append(rec)
        by[rec['id']] = rec
    BY_ID = by
    topo = {int(s['id']): (int(s['ds']) if s.get('ds') is not None else -1, float(s.get('area_km2') or 0)) for s in segments}
    n_alert = sum(1 for b in basins.values() if b['alert'])
    return dict(basins=basins, segments=recs, n_basins=len(basins), n_segs=len(recs), n_alert=n_alert, topo=topo)


def propagate_downstream(p, topo, k=DS_K):
    """p: {id: prob or None}; topo: {id: (ds, area_km2)}. Walk the network upstream->downstream and set
    p[ds] = max(p[ds], p[up] * min(1, A_up/A_ds) ** k). Gaps (None) neither receive nor pass a value. Returns a new dict."""
    q = dict(p)
    n_up = {i: 0 for i in topo}
    for i, (ds, _) in topo.items():
        if ds in n_up:
            n_up[ds] += 1
    stack = [i for i, n in n_up.items() if n == 0]
    seen = 0
    while stack:
        i = stack.pop(); seen += 1
        ds, a_up = topo[i]
        if ds not in topo:
            continue
        if q.get(i) is not None and q.get(ds) is not None:
            a_ds = topo[ds][1]
            cand = q[i] * min(1.0, a_up / max(a_ds, 1e-6)) ** k
            if cand > q[ds]:
                q[ds] = cand
        n_up[ds] -= 1
        if n_up[ds] == 0:
            stack.append(ds)
    if seen != len(topo):
        raise RuntimeError(f'nondesert network is not a DAG ({seen}/{len(topo)})')
    return {i: (None if v is None else round(min(1.0, v), 3)) for i, v in q.items()}


def write_outputs(info, issued, now):
    feats = []
    for b in info['basins'].values():
        if not (np.isfinite(b['lat']) and np.isfinite(b['lon'])):
            continue
        feats.append(dict(
            type='Feature',
            geometry=dict(type='Point', coordinates=[round(b['lon'], 5), round(b['lat'], 5)]),
            properties=dict(
                sid=b['sid'], name=b['name'], name_station=b['station'], region='north_center',
                perennial=b['perennial'], risk=b['p'], risk_raw=b['p_raw'], p_sig=b['p_sig'],
                alert=b['alert'], strong=b['strong'], sub=b['sub'], thr=b['thr'], event_rain_mm=b['rain'], max24_mm=b['max24'],
            ),
        ))
    geo = dict(type='FeatureCollection', issued=issued, hours=48, region='north_center', features=feats)
    # Arrays are indexed by segment id (ids are sparse after the Bezek fix); gaps are None / -1 / 0.
    _gap = dict(prob=None, rain=None, lead=None, eta=None, strong=False, tt_p10_s=None, tt_med_s=None, sub=None)
    _segs = info['segments']
    segs = [_gap] * ((max(s['id'] for s in _segs) + 1) if _segs else 0)
    for s in _segs:
        segs[s['id']] = s
    p_model = [s['prob'] for s in segs]
    p_map = p_model
    ds_info = None
    if DS_PROPAGATE and info.get('topo'):
        try:
            topo = {i: v for i, v in info['topo'].items() if i < len(segs)}
            q = propagate_downstream({i: p_model[i] for i in topo}, topo)
            p_map = [q.get(i, p_model[i]) for i in range(len(segs))]
            n_raised = sum(1 for a, b in zip(p_model, p_map) if a is not None and b is not None and b - a > 0.005)
            ds_info = dict(k=DS_K, n_raised=n_raised)
            print(f'nondesert downstream propagation: {n_raised} segments raised (display only)')
        except Exception as e:
            print('nondesert downstream propagation failed, publishing model p:', type(e).__name__, e)
            p_map = p_model
    compact = dict(
        v=1, region='north_center', issued=issued,
        p=p_map,
        rain=[s['rain'] for s in segs],
        lead=[s['lead'] if s['lead'] is not None else None for s in segs],
        em=[int(round((s['eta'] - now).total_seconds() / 60)) if s['eta'] is not None else -1 for s in segs],
        strong=[1 if s['strong'] else 0 for s in segs],
        sub=[None if s.get('sub') is None else (1 if s['sub'] == 'ne' else 0) for s in segs],
        tp=[int(round(s['tt_p10_s'] / 60)) if s['tt_p10_s'] is not None else None for s in segs],
        tm=[int(round(s['tt_med_s'] / 60)) if s['tt_med_s'] is not None else None for s in segs],
    )
    if ds_info is not None:
        compact['p_orig'] = p_model
        compact['ds_propagate'] = ds_info
    return geo, compact


def lookup(seg_id):
    try:
        return BY_ID.get(int(seg_id))
    except (TypeError, ValueError):
        return None
