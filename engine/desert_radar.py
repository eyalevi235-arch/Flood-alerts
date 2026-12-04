"""Desert display from the VM radar run (hourly Action side).

The VM (ICON + IMS radar) already publishes a sanitized file, branch `radar-live`, radar_live/latest.json
(probabilities, arrival/lead/travel times and ids only; see the VM tools/sanitize.py allowlist). The hourly workflow
fetches it with git (no token, no radar access, no Open-Meteo call) and this module overlays ONLY the desert part
on this run's ICON outputs: segment_risk.json (p, lead, em, tp, tm per segment) and the desert basin fill in
risk_live.geojson. North/centre, alerts, push and viewpoints are not touched.

Fail-safe: any problem (missing/unreadable file, schema or allowlist, source != radar, stale issue time or radar frame,
different threshold, id layout that does not fit this repo's desert segments/basins, out-of-range values) returns None
and the ICON-only desert outputs stay exactly as they were. Whole-file switch: no mixing of single basins from a bad file.

Mode (env DESERT_RADAR_MODE): on (default) = overlay; shadow = validate + log only; off = nothing happens.
Nothing here reads, writes or logs radar grids or rain amounts: only the allowlisted fields are copied."""
import json, math, os, re
import datetime as dt

MODES = ('off', 'shadow', 'on')
MAX_ISSUE_AGE_MIN = 50   # VM cadence 30 min (13,43); Action at :07/:37 sees 22-25 min, one late run still passes
MAX_FRAME_AGE_MIN = 70   # newest radar frame is ~10 min older than the VM issue time
MIN_COVER = 0.95         # VM must score >= 95% of the segments this run scored
MAX_UNKNOWN = 0.01       # at most 1% of the VM's scored ids may be unknown here (VM geometry copy can lag by a few removed ids); they are skipped
MIN_TT_MATCH = 0.99      # travel times (tp/tm, rain independent) must equal this run's on >= 99% of common segments = same geometry
ALLOW = {
    'root': {'schema', 'issued_utc', 'engine_sha', 'engine', 'source', 'radar_latest_frame_utc', 'radar_hours_used',
             'bias', 'thr', 'desert_seg', 'nondesert_seg', 'desert_basins', 'nondesert_basins', 'alerts',
             'desert_geom', 'nd_geom', 'forecast_age_h', 'engine_issued_utc', 'desert_model'},
    'desert_seg': {'v', 't0', 'issued', 'p', 'lead', 'em', 'tp', 'tm', 'p_base', 'dm'},
    'desert_basins': {'sid', 'risk', 'rcov', 'risk_base'},
    'desert_model': {'v', 'on', 'reason', 'variant', 'segments_covered', 'segments_flagged', 'basins_with_signal'},
}
FORBID = re.compile(r'rain|_mm|mm_|^mm$|max24|r24|gauge|station|dbz|precip|grid', re.I)


MODEL_MODES = ('on', 'off')


def model_mode():
    """DESERT_MODEL_MODE: on (default) = use the VM's radar-model decision (variant B) for radar-covered desert basins;
    off = use the VM's own p_base/risk_base (ICON + engine, before the radar model) everywhere. Kill switch on the Action side."""
    m = (os.environ.get('DESERT_MODEL_MODE') or 'on').strip().lower()
    return m if m in MODEL_MODES else 'off'


def mode():
    m = (os.environ.get('DESERT_RADAR_MODE') or 'on').strip().lower()
    return m if m in MODES else 'off'


def _f(name, default):
    try:
        v = float(os.environ.get(name, ''))
        return v if math.isfinite(v) and v > 0 else default
    except ValueError:
        return default


def parse_utc(s):
    if not isinstance(s, str) or not s.strip():
        return None
    t = s.strip().replace(' ', 'T')
    if t.endswith('Z'):
        t = t[:-1] + '+00:00'
    try:
        d = dt.datetime.fromisoformat(t)
    except ValueError:
        return None
    if d.tzinfo is None:
        d = d.replace(tzinfo=dt.timezone.utc)
    return d.astimezone(dt.timezone.utc)


def load(path):
    """-> (json or None, error). NaN/Infinity are rejected."""
    try:
        with open(path, encoding='utf-8') as f:
            return json.load(f, parse_constant=lambda c: (_ for _ in ()).throw(ValueError(c))), None
    except FileNotFoundError:
        return None, 'missing'
    except (OSError, ValueError) as e:
        return None, f'unreadable {type(e).__name__}'


def _num(x, lo=None, hi=None, integer=False):
    if isinstance(x, bool) or not isinstance(x, (int, float)) or not math.isfinite(x):
        return False
    if integer and not float(x).is_integer():
        return False
    return (lo is None or x >= lo) and (hi is None or x <= hi)


def _keys(o, allowed, path, err):
    if not isinstance(o, dict):
        err.append(f'{path} not an object'); return
    for k in o:
        if k not in allowed or FORBID.search(k):
            err.append(f'{path}.{k} not allowed')


def validate(J, compact, seg_ids, desert_basin_sids, thr, now=None):
    """-> (ok, reason, detail).
    compact: this run's segment_risk dict (p, tp, tm lists; None = no segment / not scored); seg_ids: ids that exist as desert segments;
    desert_basin_sids: str sids of desert basins this run scored; thr: this repo's desert alert threshold."""
    now = now or dt.datetime.now(dt.timezone.utc)
    if not isinstance(J, dict):
        return False, 'schema', 'not an object'
    need = ('schema', 'issued_utc', 'source', 'radar_latest_frame_utc', 'radar_hours_used', 'desert_seg', 'desert_basins', 'thr')
    miss = [k for k in need if k not in J]
    if miss or J.get('schema') != 1:
        return False, 'schema', f'missing {miss[:4]}' if miss else f'schema {J.get("schema")!r}'
    err = []
    _keys(J, ALLOW['root'], 'root', err)
    for s in ('desert_seg', 'desert_basins'):
        _keys(J[s], ALLOW[s], s, err)
    if 'desert_model' in J:
        _keys(J['desert_model'], ALLOW['desert_model'], 'desert_model', err)
    if err:
        return False, 'schema', '; '.join(err[:4])
    if J.get('source') != 'radar' or J.get('engine') not in (None, 'flood_engine'):
        return False, 'vm_forecast', f'source {J.get("source")!r}'
    if not _num(J.get('radar_hours_used'), 1, integer=True):
        return False, 'vm_forecast', 'no radar hours'
    iss, fr = parse_utc(J.get('issued_utc')), parse_utc(J.get('radar_latest_frame_utc'))
    if iss is None or fr is None:
        return False, 'schema', 'bad timestamps'
    ia, fa = (now - iss).total_seconds() / 60, (now - fr).total_seconds() / 60
    if ia < -10 or fa < -10 or ia > _f('DESERT_RADAR_MAX_ISSUE_AGE_MIN', MAX_ISSUE_AGE_MIN) or fa > _f('DESERT_RADAR_MAX_FRAME_AGE_MIN', MAX_FRAME_AGE_MIN):
        return False, 'stale', f'issued {ia:.0f} min, frame {fa:.0f} min'
    t = J.get('thr')
    if not isinstance(t, dict) or not _num(t.get('desert')) or abs(float(t['desert']) - float(thr)) > 1e-9:
        return False, 'threshold', 'desert threshold differs from this repo'
    ds, db = J['desert_seg'], J['desert_basins']
    try:
        local_p = compact['p']; n = len(local_p)
        for k in ('p', 'lead', 'em', 'tp', 'tm'):
            if not isinstance(ds[k], list) or len(ds[k]) != n:
                return False, 'geometry', f'desert_seg.{k} length'
        if not isinstance(db['sid'], list) or not isinstance(db['risk'], list) or len(db['sid']) != len(db['risk']):
            return False, 'geometry', 'desert_basins length'
    except (KeyError, TypeError):
        return False, 'schema', 'arrays missing'
    ok_ids = set(seg_ids)
    if 'p_base' in ds or 'dm' in ds:
        if not isinstance(ds.get('p_base'), list) or len(ds['p_base']) != n or not isinstance(ds.get('dm'), list) or len(ds['dm']) != n:
            return False, 'geometry', 'desert_seg.p_base/dm length'
        if any(x is not None and not _num(x, 0, 1) for x in ds['p_base']) or any(x not in (None, 0, 1) or isinstance(x, bool) for x in ds['dm']):
            return False, 'values', 'desert_seg.p_base/dm'
        if not isinstance(db.get('risk_base'), list) or len(db['risk_base']) != len(db['sid']) \
                or any(x is not None and not _num(x, 0, 1) for x in db['risk_base']):
            return False, 'values', 'desert_basins.risk_base'
    nn = unknown = common = same = 0
    for i in range(n):
        p = ds['p'][i]
        if p is None:
            continue
        nn += 1
        if not _num(p, 0, 1):
            return False, 'values', f'desert_seg.p[{i}]'
        if not (ds['lead'][i] is None or _num(ds['lead'][i], 0, 400)) or not _num(ds['em'][i], -2000, 20000, True) \
                or not (ds['tp'][i] is None or _num(ds['tp'][i], 0, 20000, True)) or not (ds['tm'][i] is None or _num(ds['tm'][i], 0, 20000, True)):
            return False, 'values', f'desert_seg times at {i}'
        if i not in ok_ids:
            unknown += 1; continue
        if ds['tp'][i] is not None and compact['tp'][i] is not None:
            common += 1; same += (ds['tp'][i] == compact['tp'][i] and ds['tm'][i] == compact['tm'][i])
    if nn and unknown > MAX_UNKNOWN * nn:
        return False, 'geometry', f'{unknown} unknown segment ids'
    if common and same < MIN_TT_MATCH * common:
        return False, 'geometry', f'travel times differ on {common - same}/{common} segments'
    nn -= unknown
    local_nn = sum(1 for x in local_p if x is not None)
    if local_nn and nn < MIN_COVER * local_nn:
        return False, 'values', f'coverage {nn}/{local_nn}'
    want = set(desert_basin_sids)
    nb = 0
    for s, r in zip(db['sid'], db['risk']):
        if r is None:
            continue
        nb += 1
        if not _num(r, 0, 1) or str(s) not in want:
            return False, 'geometry' if str(s) not in want else 'values', 'desert_basins'
    if want and nb < MIN_COVER * len(want):
        return False, 'values', f'basin coverage {nb}/{len(want)}'
    return True, 'ok', dict(issue_age_min=round(ia, 1), frame_age_min=round(fa, 1), segments=nn, basins=nb)


def promoted(J):
    """True when the VM file carries the radar-model decision (variant B) and it is switched on there."""
    m = J.get('desert_model')
    return isinstance(m, dict) and m.get('on') is True and isinstance((J.get('desert_seg') or {}).get('dm'), list)


def use_model(J):
    """Radar-model decision applies when the VM has it on AND DESERT_MODEL_MODE != off. Otherwise p_base/risk_base (the VM's
    ICON+engine values before the model) are used, so the Action-side switch reverts to ICON-only without touching the VM."""
    return promoted(J) and model_mode() == 'on'


def init_source_flags(compact):
    """Public per-segment source enum, parallel to compact['p']: 1 = from the radar model, 0 = ICON/forecast, None = no segment.
    Boolean/enum only — never rain amounts or grids. Default is forecast (0) for every scored index."""
    p = compact.get('p') if isinstance(compact, dict) else None
    if not isinstance(p, list):
        return []
    compact['from_radar'] = [0 if x is not None else None for x in p]
    compact['radar_up'] = [0 if x is not None else None for x in p]
    return compact['from_radar']


RADAR_UP_EPS = 0.005
FORECAST_CAP = 0.20   # forecast-only desert values (no radar-confirmed rain) never exceed this (Eyal 4.12.2026)


def _flag(name):
    return os.environ.get(name, 'off').strip().lower() == 'on'


def dominant():
    """RADAR_DOMINANT_MODE=on (repo variable, default off): radar decides the desert percentage. from_radar=1 only where the
    radar confirmed rain (dm=1); every other desert value is forecast-only: capped at FORECAST_CAP, drawn faded yellow."""
    return _flag('RADAR_DOMINANT_MODE')


def push_follow():
    """PUSH_FOLLOW_RADAR=on (repo variable, default off): phone push for desert viewpoints and saved points follows the
    radar decision (dm=1 pushes, dm=0 never) instead of the unaligned ICON alert."""
    return _flag('PUSH_FOLLOW_RADAR')


def push_uncovered():
    """What push does for desert points the radar model does not cover (outside the 160 km range / no segment): 'none' (default,
    no alert, approved by Eyal 4.12) or 'icon'."""
    return 'icon' if os.environ.get('PUSH_NO_RADAR', 'none').strip().lower() == 'icon' else 'none'


def _radar_up(ds, i, model, dm):
    """1 when the published radar-model value is above the forecast-only value (p_base) for a flagged segment: the radar rain
    raised the chance (rule nor_k10, 3.12.2026). Enum 0/1 only; no rain amounts."""
    if not (model and isinstance(dm, list) and 0 <= i < len(dm) and dm[i] == 1):
        return 0
    pb = ds.get('p_base'); pv = ds.get('p')
    try:
        base = min(float(pb[i]), FORECAST_CAP) if dominant() else float(pb[i])
        return 1 if float(pv[i]) > base + RADAR_UP_EPS else 0
    except (TypeError, ValueError, IndexError):
        return 0


def _radar_covered(dm, i):
    return isinstance(dm, list) and 0 <= i < len(dm) and dm[i] in (0, 1)


def apply_segments(compact, J, seg_ids):
    """Copy p/lead/em/tp/tm of every segment the VM scored (and that exists here) into this run's compact segment_risk dict
    (in place). Segments the VM left empty keep this run's ICON value; ids unknown here are skipped.
    from_radar[i] is 1 only when the radar-model decision (use_model and dm in {0,1}) is what was published for that index."""
    ds = J['desert_seg']
    ok_ids = set(seg_ids)
    pv = ds['p'] if (use_model(J) or 'p_base' not in ds) else ds['p_base']
    fr = compact.get('from_radar')
    if not isinstance(fr, list) or len(fr) != len(compact['p']):
        fr = init_source_flags(compact)
    ru = compact.get('radar_up')
    if not isinstance(ru, list) or len(ru) != len(compact['p']):
        ru = [0 if x is not None else None for x in compact['p']]
    model = use_model(J)
    dm = ds.get('dm') if model else None
    for i, p in enumerate(pv):
        if p is None or i not in ok_ids:
            continue
        compact['p'][i] = round(float(p), 3)
        for k in ('lead', 'em', 'tp', 'tm'):
            compact[k][i] = ds[k][i]
        if dominant():
            fr[i] = 1 if (model and isinstance(dm, list) and i < len(dm) and dm[i] == 1) else 0
        else:
            fr[i] = 1 if (model and _radar_covered(dm, i)) else 0
        ru[i] = _radar_up(ds, i, model, dm)
    compact['from_radar'] = fr
    compact['radar_up'] = ru
    compact['src'] = 'icon+radar'
    return compact


def apply_basins(R, J, compact, outlet_seg):
    """Desert basin fill from the VM. Fill = max(VM basin risk, soft-gated risk at the basin's outlet segment): the VM's engine
    copy may still hold the old hard 5 mm gate (0 where the basin saw < 5 mm), the outlet segment carries the soft-gated value
    of the same model on the same cells. Returns the number of basins updated (R is changed in place)."""
    db = J['desert_basins']
    rk = db['risk'] if (use_model(J) or 'risk_base' not in db) else db['risk_base']
    vm = {str(s): r for s, r in zip(db['sid'], rk) if r is not None}
    n = 0
    for f in R.get('features') or []:
        q = f.get('properties') or {}
        sid = str(q.get('sid'))
        if sid not in vm or _int_or_none(q.get('desert')) != 1:
            continue
        r = float(vm[sid])
        o = outlet_seg.get(sid)
        try:
            po = compact['p'][int(o)] if o is not None else None
        except (IndexError, TypeError, ValueError):
            po = None
        if po is not None:
            r = max(r, float(po))
        r = round(r, 3)
        q.update(risk=r, risk_live=r, eta_peak_rain=None, src='radar')
        q.pop('error', None)
        n += 1
    return n


def _int_or_none(v):
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def align_alerts(A, seg_of, dm, thr):
    """Make desert viewpoint alerts (point model, ICON) agree with the promoted line decision. A: alert dicts (in place);
    seg_of: {viewpoint id: desert segment id}; dm: desert_seg.dm (1 flagged, 0 covered but not flagged, None not covered).
    Flagged -> prob at least 0.09 (>= thr); covered but not flagged -> prob capped at 0.08 (< thr). Others untouched. Returns #changed."""
    n = 0
    for a in A:
        if not isinstance(a, dict) or a.get('region') == 'north_center':
            continue
        sid = seg_of.get(a.get('point'))
        if sid is None or not isinstance(sid, int) or not (0 <= sid < len(dm)) or dm[sid] is None:
            continue
        pr = a.get('prob')
        if not isinstance(pr, (int, float)) or isinstance(pr, bool):
            continue
        if dm[sid] == 1 and pr < thr:
            a['prob'] = 0.09; n += 1
        elif dm[sid] == 0 and pr >= thr:
            a['prob'] = 0.08; n += 1
    return n


def cap_forecast_only(compact, R=None, cap=FORECAST_CAP):
    """RADAR_DOMINANT_MODE: every desert segment value that is not radar-confirmed (from_radar != 1: ICON-only index, radar off or
    stale, outside the radar range) is limited to `cap`; same for desert basin fill that did not come from the radar model.
    In place. Returns (segments capped, basins capped)."""
    ns = nb = 0
    fr = compact.get('from_radar') if isinstance(compact, dict) else None
    p = compact.get('p') if isinstance(compact, dict) else None
    if isinstance(p, list):
        for i, x in enumerate(p):
            if x is None or (isinstance(fr, list) and i < len(fr) and fr[i] == 1):
                continue
            if x > cap:
                p[i] = cap; ns += 1
    for f in (R or {}).get('features') or []:
        q = f.get('properties') or {}
        if _int_or_none(q.get('desert')) != 1 or q.get('src') == 'radar':
            continue
        for k in ('risk', 'risk_live'):
            if isinstance(q.get(k), (int, float)) and not isinstance(q.get(k), bool) and q[k] > cap:
                q[k] = cap
                if k == 'risk': nb += 1
    return ns, nb


def basin_segments(segs):
    """{basin sid (str): id of its largest segment}: fallback decision point for a viewpoint without a segment within 100 m."""
    best = {}
    for s in segs:
        k = str(s.get('basin')); a = s.get('area_km2') or 0
        if k not in best or a > best[k][0]:
            best[k] = (a, int(s['id']))
    return {k: v[1] for k, v in best.items()}


def follow_one(a, sid, dm, p, uncovered='icon', day=None):
    """Push copy of one desert alert follows the radar decision of segment `sid`. dm=1 -> prob = published p (>= 0.09), radar
    wording; dm=0 -> prob 0 (never pushed); no decision (sid None / dm None) -> unchanged ('icon') or 0 ('none'). Returns a code."""
    if not isinstance(a, dict) or a.get('region') == 'north_center':
        return 'skip'
    dv = dm[sid] if (isinstance(sid, int) and isinstance(dm, list) and 0 <= sid < len(dm)) else None
    if dv is None:
        if uncovered == 'none':
            a['prob'] = 0.0; return 'uncovered_none'
        return 'uncovered_icon'
    if dv == 1:
        try:
            a['prob'] = max(round(float(p[sid]), 3), 0.09)
        except (TypeError, ValueError, IndexError):
            a['prob'] = max(a.get('prob') or 0, 0.09)
        a['radar'] = True
        if a.get('eta_first_wave') is None and day:
            a['eta_first_wave'] = f'{day} 00:00'    # de-dup key: one radar push per point and day
        return 'radar'
    a['prob'] = 0.0
    return 'suppressed'


def follow_alerts(A, seg_of, dm, p, uncovered='icon', day=None):
    """Apply follow_one to a list of alerts (in place). seg_of: {viewpoint id: segment id}. Returns {code: count}."""
    out = {}
    for a in A:
        if not isinstance(a, dict):
            continue
        c = follow_one(a, seg_of.get(a.get('point')), dm, p, uncovered, day)
        out[c] = out.get(c, 0) + 1
    return out


def status(mode_, reason, detail=None, J=None):
    d = dict(mode=mode_, source='icon+radar' if reason == 'ok' and mode_ == 'on' else 'icon', reason=reason)
    if isinstance(detail, dict):
        d.update(detail)
    elif detail:
        d['detail'] = str(detail)[:120]
    if isinstance(J, dict) and reason == 'ok':
        d['radar_issued_utc'] = J.get('issued_utc'); d['radar_frame_utc'] = J.get('radar_latest_frame_utc')
        d['model'] = 'radar_lr_b' if use_model(J) and mode_ == 'on' else 'icon'
    return d
