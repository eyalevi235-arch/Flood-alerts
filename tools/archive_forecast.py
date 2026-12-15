#!/usr/bin/env python3
"""Archive what the hourly-forecast workflow is about to publish (compact public model outputs only).

Reads the final site/data files (after the radar-backed flags / radar ETA were attached), builds one
allowlisted snapshot, adds it to the monthly block blocks/YYYY-MM.xz (UTC month), and, with --upload,
stores that block as an asset of the single GitHub release "forecast-archive"
(asset name forecast-archive-YYYY-MM.xz). No archive data is committed to any branch, nothing is
force-pushed, and the Pages artifact is unchanged.

Stored per snapshot (arrays indexed by segment id, exactly as published):
  desert     segment_risk.json            p, lead, em, from_radar, radar_up, tp, tm
  nondesert  segment_risk_nondesert.json  p, lead, em, strong, sub, from_radar, p_orig, tp, tm
  radar_flag segment_radar.json           desert[], nondesert[] (booleans)
  eta        eta_latest.json              seg.{eta_m, lo_m, hi_m, st, use}, vp[]
  flowing_now items, alerts (viewpoint probabilities / ETA), duration dur/cat
No rain amounts, no grids, no hydro fields, no config.json (it holds the subscription URL).

Replacing an asset: the new block is uploaded first under a temporary name, the old asset is deleted
only after the upload succeeded, then the new asset is renamed. If a run dies in between, the reader
also looks at leftover temporary assets, so no snapshot is lost.

Usage:
  python tools/archive_forecast.py                 # update .forecast_archive/blocks locally
  python tools/archive_forecast.py --upload        # also sync with the GitHub release (GITHUB_TOKEN/GH_TOKEN)
Env: FORECAST_ARCHIVE_RELEASE (default forecast-archive), GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_EVENT_NAME.
Always exits 0 unless --strict: archiving must never fail a deploy.
"""
from __future__ import annotations

import argparse, hashlib, json, os, re, subprocess, sys, time, urllib.request, urllib.error
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import forecast_archive_codec as codec
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RELEASE_TAG = os.environ.get('FORECAST_ARCHIVE_RELEASE', 'forecast-archive')
REPO_SLUG = os.environ.get('GITHUB_REPOSITORY', 'eyalevi235-arch/Flood-alerts')
API = 'https://api.github.com'
SCHEMA = 'forecast_archive.v1'

DESERT_KEYS = ('p', 'lead', 'em', 'from_radar', 'radar_up', 'tp', 'tm')
ND_KEYS = ('p', 'lead', 'em', 'strong', 'sub', 'from_radar', 'p_orig', 'tp', 'tm')
FLAG_KEYS = ('desert', 'nondesert')
ETA_SEG_KEYS = ('eta_m', 'lo_m', 'hi_m', 'st', 'use')
ETA_VP_KEYS = ('point', 'seg', 'st', 'use', 'eta_first_wave', 'eta_lo', 'eta_hi', 'lead_h')
FLOW_KEYS = ('viewpoint_id', 'segment_id', 'flowing', 'since', 'until')
ALERT_KEYS = ('point', 'prob', 'eta_first_wave', 'eta_peak', 'hours_until_first_wave', 'confidence')
DUR_KEYS = ('dur', 'cat')
DS_KEYS = ('mode', 'source', 'reason', 'radar_issued_utc', 'radar_frame_utc', 'model')

NO_PUBLIC = re.compile(r'(^|_)rain|(^|_)mm(_|$)|gauge|station|dbz|precip', re.I)
HYDRO = {'station', 'station_sid', 'station_km', 'n_events', 'lag_from_rain_start_h',
         'lag_from_peak_rain_h', 'median_peak_m3s', 'lag_time_note'}


def _load(path):
    try:
        with open(path, encoding='utf-8') as fh:
            return json.load(fh)
    except Exception:
        return None


def _pick(d, keys):
    return {k: d[k] for k in keys if isinstance(d, dict) and k in d}


def parse_time(s):
    if not s:
        return None
    s = str(s).strip().replace('Z', '+00:00')
    try:
        t = datetime.fromisoformat(s)
    except ValueError:
        try:
            t = datetime.strptime(s, '%Y-%m-%d %H:%M')
        except ValueError:
            return None
    if t.tzinfo is None:
        t = t.replace(tzinfo=timezone.utc)
    return t.astimezone(timezone.utc)


def build_snapshot(site_dir, published=None, run=None):
    D = os.path.join(site_dir, 'data')
    sr = _load(os.path.join(D, 'segment_risk.json'))
    nd = _load(os.path.join(D, 'segment_risk_nondesert.json'))
    if not isinstance(sr, dict) or not isinstance(sr.get('p'), list):
        raise RuntimeError('segment_risk.json missing or invalid; nothing archived')
    cfg = _load(os.path.join(D, 'config.json')) or {}
    rf = _load(os.path.join(D, 'segment_radar.json'))
    eta = _load(os.path.join(D, 'eta_latest.json'))
    fn = _load(os.path.join(D, 'flowing_now.json'))
    al = _load(os.path.join(D, 'alerts_latest.json'))
    dd = _load(os.path.join(D, 'segment_duration.json'))
    dn = _load(os.path.join(D, 'segment_duration_nondesert.json'))
    ds = cfg.get('desert_source') if isinstance(cfg.get('desert_source'), dict) else {}

    t = parse_time(published) or parse_time(cfg.get('now')) or datetime.now(timezone.utc)
    snap = {
        'schema': SCHEMA,
        'published_utc': t.replace(microsecond=0).isoformat().replace('+00:00', 'Z'),
        'meta': {
            'desert_issued': sr.get('issued'), 'desert_t0': sr.get('t0'), 'desert_src': sr.get('src'),
            'nd_issued': (nd or {}).get('issued') if isinstance(nd, dict) else None,
            'nd_t0': (nd or {}).get('t0') if isinstance(nd, dict) else None,
            'nd_ds_propagate': (nd or {}).get('ds_propagate') if isinstance(nd, dict) else None,
            'desert_source': _pick(ds, DS_KEYS),
            'radar_flag': {k: rf.get(k) for k in ('issued_utc', 'radar_latest_frame_utc', 'ok', 'reason')} if isinstance(rf, dict) else None,
            'eta': {k: eta.get(k) for k in ('issued_utc', 'radar_latest_frame_utc', 'model', 'mode', 't0')} if isinstance(eta, dict) else None,
            'thr': {'desert': cfg.get('desert_alert_thr'), 'north': cfg.get('north_alert_thr')},
            'geom': {'desert': cfg.get('desert_geom_version'), 'nd': cfg.get('nd_geom_version')},
            'run': run or {},
        },
        'desert': _pick(sr, DESERT_KEYS),
        'nondesert': _pick(nd, ND_KEYS) if isinstance(nd, dict) else None,
        'radar_flag': _pick(rf, FLAG_KEYS) if isinstance(rf, dict) else None,
        'eta': _pick(eta.get('seg'), ETA_SEG_KEYS) if isinstance(eta, dict) and isinstance(eta.get('seg'), dict) else None,
        'eta_vp': [_pick(v, ETA_VP_KEYS) for v in eta.get('vp', []) if isinstance(v, dict)] if isinstance(eta, dict) else None,
        'flowing_now': [_pick(i, FLOW_KEYS) for i in (fn or {}).get('items', []) if isinstance(i, dict)] if isinstance(fn, dict) else None,
        'alerts': [_pick(a, ALERT_KEYS) for a in (al or {}).get('alerts', []) if isinstance(a, dict)] if isinstance(al, dict) else None,
        'duration': {
            'desert': _pick(dd, DUR_KEYS) if isinstance(dd, dict) else None,
            'nondesert': _pick(dn, DUR_KEYS) if isinstance(dn, dict) else None,
        },
    }
    bad = forbidden_keys(snap)
    if bad:
        raise RuntimeError('refusing snapshot with non-public keys: ' + ','.join(sorted(bad)))
    return snap, t


def forbidden_keys(o, found=None):
    found = set() if found is None else found
    if isinstance(o, dict):
        for k, v in o.items():
            if isinstance(k, str) and (NO_PUBLIC.search(k) or k in HYDRO):
                found.add(k)
            forbidden_keys(v, found)
    elif isinstance(o, list):
        for x in o:
            forbidden_keys(x, found)
    return found


def same_content(a, b):
    """Equal published content, ignoring publish time and run metadata (0/1 vs false/true compare equal)."""
    def norm(s):
        c = {k: v for k, v in s.items() if k not in ('published_utc', '_dups', '_src')}
        m = dict(c.get('meta') or {})
        m.pop('run', None)
        c['meta'] = m
        return c
    return norm(a) == norm(b)


def block_path(adir, month):
    return os.path.join(adir, 'blocks', f'{month}.xz')


def decode_file(path):
    with open(path, 'rb') as fh:
        return codec.decode_block(fh.read(), ROOT)


def merge_snapshots(*lists):
    """Union by published time; duplicate-publish times are merged too."""
    by_t = {}
    for lst in lists:
        for s in lst:
            cur = by_t.get(s['published_utc'])
            if cur is None:
                by_t[s['published_utc']] = s
            else:
                d = set(cur.get('_dups') or []) | set(s.get('_dups') or [])
                if d:
                    cur['_dups'] = sorted(d)
    return sorted(by_t.values(), key=lambda s: s['published_utc'])


# ---------------- GitHub release assets ----------------
def _token():
    return os.environ.get('GITHUB_TOKEN') or os.environ.get('GH_TOKEN') or ''


def api(method, url, data=None, headers=None, raw=False, ok=(200, 201, 204)):
    if url.startswith('/'):
        url = API + url
    h = {'Accept': 'application/vnd.github+json', 'User-Agent': 'flood-archive'}
    tok = _token()
    if tok:
        h['Authorization'] = 'Bearer ' + tok
    body = None
    if data is not None and not raw:
        body = json.dumps(data).encode()
        h['Content-Type'] = 'application/json'
    elif raw:
        body = data
        h['Content-Type'] = 'application/octet-stream'
    h.update(headers or {})
    req = urllib.request.Request(url, data=body, method=method, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            b = r.read()
            return r.status, (json.loads(b) if b and 'json' in (r.headers.get('Content-Type') or '') else b)
    except urllib.error.HTTPError as e:
        if e.code in ok:
            return e.code, None
        return e.code, None


def get_release(create=False):
    st, rel = api('GET', f'/repos/{REPO_SLUG}/releases/tags/{RELEASE_TAG}')
    if st == 200 and isinstance(rel, dict):
        return rel
    if st != 404 or not create:
        return None
    st, rel = api('POST', f'/repos/{REPO_SLUG}/releases', {
        'tag_name': RELEASE_TAG, 'name': 'Forecast archive',
        'body': 'Monthly compact blocks (forecast-archive-YYYY-MM.xz) of every forecast published to the site. '
                'Public model outputs only. Read with tools/read_forecast_archive.py.',
        'draft': False, 'prerelease': True})
    if st in (200, 201) and isinstance(rel, dict):
        return rel
    # maybe created concurrently
    st, rel = api('GET', f'/repos/{REPO_SLUG}/releases/tags/{RELEASE_TAG}')
    return rel if st == 200 and isinstance(rel, dict) else None


def list_assets(rel):
    assets = list(rel.get('assets') or [])
    page = 2
    while len(rel.get('assets') or []) >= 100:
        st, more = api('GET', f'/repos/{REPO_SLUG}/releases/{rel["id"]}/assets?per_page=100&page={page}')
        if st != 200 or not more:
            break
        assets += more
        if len(more) < 100:
            break
        page += 1
    return assets


def download_asset(asset):
    url = f'/repos/{REPO_SLUG}/releases/assets/{asset["id"]}'
    h = {'Accept': 'application/octet-stream'}
    st, b = api('GET', url, headers=h)
    if st != 200 or not isinstance(b, (bytes, bytearray)):
        raise RuntimeError(f'asset download failed ({st})')
    return bytes(b)


def asset_name(month):
    return f'{RELEASE_TAG}-{month}.xz'


def fetch_month_from_release(adir, month, create=False):
    """Download the month block (and any leftover temporary uploads) into adir/blocks. Returns release or None."""
    rel = get_release(create=create)
    if rel is None:
        return None
    name = asset_name(month)
    parts = []
    for a in list_assets(rel):
        n = a.get('name') or ''
        if n == name or n.startswith(name + '.new-'):
            try:
                parts.append(codec.decode_block(download_asset(a), ROOT))
            except Exception as e:
                raise RuntimeError(f'cannot decode asset {n}: {type(e).__name__}')
    if parts:
        local = []
        p = block_path(adir, month)
        if os.path.exists(p):
            local = decode_file(p)
        merged = merge_snapshots(local, *parts)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, 'wb') as fh:
            fh.write(codec.encode_block(merged, ROOT))
    return rel


def upload_month(rel, adir, month):
    """Upload new block under a temp name, then delete the previous asset(s), then rename."""
    p = block_path(adir, month)
    with open(p, 'rb') as fh:
        data = fh.read()
    name = asset_name(month)
    tmp = f'{name}.new-{int(time.time())}'
    up = f'https://uploads.github.com/repos/{REPO_SLUG}/releases/{rel["id"]}/assets?name={tmp}'
    st, new = api('POST', up, data=data, raw=True)
    if st not in (200, 201) or not isinstance(new, dict):
        raise RuntimeError(f'asset upload failed ({st})')
    for a in list_assets(get_release() or rel):
        n = a.get('name') or ''
        if a['id'] != new['id'] and (n == name or n.startswith(name + '.new-')):
            api('DELETE', f'/repos/{REPO_SLUG}/releases/assets/{a["id"]}')
    st, _ = api('PATCH', f'/repos/{REPO_SLUG}/releases/assets/{new["id"]}', {'name': name})
    if st != 200:
        raise RuntimeError(f'asset rename failed ({st}); kept as {tmp}, reader still finds it')


def archive(site_dir, adir, upload=False, published=None, run=None):
    snap, t = build_snapshot(site_dir, published, run)
    month = t.strftime('%Y-%m')
    rel = None
    if upload:
        if not _token():
            raise RuntimeError('no GITHUB_TOKEN for release upload')
        rel = fetch_month_from_release(adir, month, create=True)
        if rel is None:
            raise RuntimeError('cannot read or create the forecast-archive release')
    p = block_path(adir, month)
    snaps = decode_file(p) if os.path.exists(p) else []
    status = 'stored'
    last = snaps[-1] if snaps else None
    if any(x['published_utc'] == snap['published_utc'] or snap['published_utc'] in (x.get('_dups') or []) for x in snaps):
        status = 'unchanged'
    elif last is not None and same_content(last, snap):
        last.setdefault('_dups', []).append(snap['published_utc'])
        status = 'dup'
    else:
        snaps.append(snap)
    if status != 'unchanged':
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, 'wb') as fh:
            fh.write(codec.encode_block(snaps, ROOT))
    if upload and status != 'unchanged':
        upload_month(rel, adir, month)
    return status, os.path.relpath(p, adir)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--site-dir', default=os.path.join(ROOT, 'site'))
    ap.add_argument('--archive-dir', default=os.path.join(ROOT, '.forecast_archive'))
    ap.add_argument('--upload', action='store_true', help='sync the monthly block with the forecast-archive release')
    ap.add_argument('--push', action='store_true', help=argparse.SUPPRESS)  # old name, same as --upload
    ap.add_argument('--published', default=None, help='override publish time (ISO)')
    ap.add_argument('--strict', action='store_true')
    a = ap.parse_args()
    run = {k: os.environ[e] for k, e in (('id', 'GITHUB_RUN_ID'), ('event', 'GITHUB_EVENT_NAME'), ('sha', 'GITHUB_SHA')) if os.environ.get(e)}
    try:
        status, rel = archive(a.site_dir, a.archive_dir, a.upload or a.push, a.published, run)
        size = os.path.getsize(os.path.join(a.archive_dir, rel))
        print(f'forecast archive: {status} {rel} ({size} bytes)' + (' uploaded' if (a.upload or a.push) else ''))
    except Exception as e:
        print(f'forecast archive: skipped ({type(e).__name__}: {e})')
        return 1 if a.strict else 0
    return 0


if __name__ == '__main__':
    sys.exit(main())

