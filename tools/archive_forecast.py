#!/usr/bin/env python3
"""Archive what the hourly-forecast workflow is about to publish (compact public model outputs only).

Reads the final site/data files (after the radar-backed flags / radar ETA were attached), builds one
allowlisted snapshot, and commits it to the separate branch forecast-archive (never to main, never
under site/, so the Pages artifact is unchanged).

Stored per snapshot (arrays indexed by segment id, exactly as published):
  desert     segment_risk.json            p, lead, em, from_radar, radar_up, tp, tm
  nondesert  segment_risk_nondesert.json  p, lead, em, strong, sub, from_radar, p_orig, tp, tm
  radar_flag segment_radar.json           desert[], nondesert[] (booleans)
  eta        eta_latest.json              seg.{eta_m, lo_m, hi_m, st, use}, vp[]
  flowing_now items, alerts (viewpoint probabilities / ETA), duration dur/cat
No rain amounts, no grids, no hydro fields, no config.json (it holds the subscription URL).

Layout on forecast-archive (UTC days):
  snapshots/YYYY/MM/DD/HHMMSSZ.json     one uncompressed JSON per published deploy
  snapshots/YYYY/MM/DD/HHMMSSZ.dup      marker: identical content was published again (points to the first)
Uncompressed on purpose: git pack delta compression between consecutive snapshots is ~3x smaller
than separate gzip files.

Usage:
  python tools/archive_forecast.py                 # commit into .forecast_archive (local git only)
  python tools/archive_forecast.py --push          # also push to origin forecast-archive (retries)
  python tools/archive_forecast.py --site-dir DIR --archive-dir DIR
Env: FORECAST_ARCHIVE_BRANCH (default forecast-archive), GITHUB_RUN_ID, GITHUB_EVENT_NAME.
Always exits 0 unless --strict: archiving must never fail a deploy.
"""
from __future__ import annotations

import argparse, hashlib, json, os, re, shutil, subprocess, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import forecast_archive_codec as codec
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BRANCH = os.environ.get('FORECAST_ARCHIVE_BRANCH', 'forecast-archive')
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

# Same public-data guards as tools/check_json_strict.py / strip_public_rain.py.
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


def content_hash(snap):
    """Hash of the published content, ignoring publish time and run metadata."""
    s = dict(snap)
    s.pop('published_utc', None)
    m = dict(s.get('meta') or {})
    m.pop('run', None)
    s['meta'] = m
    return hashlib.sha256(json.dumps(s, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()).hexdigest()


def git(args, cwd, check=True):
    r = subprocess.run(['git'] + args, cwd=cwd, capture_output=True, text=True)
    if check and r.returncode != 0:
        raise RuntimeError('git ' + ' '.join(args[:2]) + ' failed: ' + (r.stderr or r.stdout).strip()[-300:])
    return r


def prepare_branch(repo, adir, remote='origin'):
    """Check out the archive branch into adir (its own git dir; the main working tree is untouched)."""
    ref = f'refs/remotes/{remote}/{BRANCH}'
    have_remote = git(['remote', 'get-url', remote], repo, check=False).returncode == 0
    fetched = False
    if have_remote:
        fetched = git(['fetch', '--no-tags', '--depth', '50', remote, f'+refs/heads/{BRANCH}:{ref}'], repo, check=False).returncode == 0
    if os.path.isdir(os.path.join(adir, '.git')):
        if fetched:
            git(['fetch', '-q', '--no-tags', repo, ref], adir)
            git(['reset', '-q', '--hard', 'FETCH_HEAD'], adir)
        return remote if have_remote else None
    os.makedirs(adir, exist_ok=True)
    git(['init', '-q'], adir)
    git(['config', 'user.name', 'flood-bot'], adir)
    git(['config', 'user.email', 'flood-bot@users.noreply.github.com'], adir)
    if fetched:
        git(['fetch', '-q', '--no-tags', repo, ref], adir)
        git(['checkout', '-q', '-B', BRANCH, 'FETCH_HEAD'], adir)
    else:
        git(['checkout', '-q', '--orphan', BRANCH], adir, check=False)
        with open(os.path.join(adir, 'README.md'), 'w', encoding='utf-8') as fh:
            fh.write('# forecast-archive\n\nCompact snapshots of every forecast published to the site by hourly-forecast.\n'
                     'Public model outputs only (risk / flags / ETA / state). Read with tools/read_forecast_archive.py on main.\n')
        git(['add', 'README.md'], adir)
        git(['commit', '-q', '-m', 'forecast-archive: init [skip ci]'], adir)
    return remote if have_remote else None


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


def load_block(adir, month):
    p = block_path(adir, month)
    if not os.path.exists(p):
        return []
    with open(p, 'rb') as fh:
        return codec.decode_block(fh.read(), ROOT)


def all_snapshots(adir):
    """Every stored snapshot (v2 blocks + any legacy v1 per-snapshot JSON), time ordered."""
    out = []
    bdir = os.path.join(adir, 'blocks')
    if os.path.isdir(bdir):
        for f in sorted(os.listdir(bdir)):
            if f.endswith('.xz'):
                with open(os.path.join(bdir, f), 'rb') as fh:
                    out += codec.decode_block(fh.read(), ROOT)
    for dp, _, fs in os.walk(os.path.join(adir, 'snapshots')):
        for f in fs:
            if f.endswith('.json'):
                s = _load(os.path.join(dp, f))
                if s:
                    out.append(s)
    return sorted(out, key=lambda s: s['published_utc'])


def migrate_legacy(adir):
    """Convert legacy v1 per-snapshot JSON files (and .dup markers) into monthly v2 blocks."""
    sdir = os.path.join(adir, 'snapshots')
    if not os.path.isdir(sdir):
        return False
    legacy = []
    dups = []
    for dp, _, fs in os.walk(sdir):
        for f in fs:
            p = os.path.join(dp, f)
            if f.endswith('.json'):
                s = _load(p)
                if s:
                    legacy.append((os.path.relpath(p, adir), s))
            elif f.endswith('.dup'):
                d = _load(p)
                if d:
                    dups.append(d)
    by_path = {rp: s for rp, s in legacy}
    for d in dups:
        s = by_path.get(d.get('same_as'))
        if s is not None:
            s.setdefault('_dups', []).append(d.get('published_utc'))
    months = {}
    for _, s in legacy:
        months.setdefault(s['published_utc'][:7], []).append(s)
    for m, snaps in months.items():
        cur = load_block(adir, m)
        have = {x['published_utc'] for x in cur}
        cur += [s for s in snaps if s['published_utc'] not in have]
        os.makedirs(os.path.dirname(block_path(adir, m)), exist_ok=True)
        with open(block_path(adir, m), 'wb') as fh:
            fh.write(codec.encode_block(cur, ROOT))
    shutil.rmtree(sdir)
    return True


def squash_branch(adir):
    """Replace the branch history with one orphan commit holding the current tree.
    Only the forecast-archive branch is ever rewritten; the push must be a force push."""
    git(['checkout', '-q', '--orphan', 'archive-squash'], adir)
    git(['add', '-A'], adir)
    git(['commit', '-q', '-m', 'forecast-archive: compacted [skip ci]'], adir)
    git(['branch', '-M', BRANCH], adir)


def archive(site_dir, adir, repo, push=False, published=None, run=None, squash=False):
    snap, t = build_snapshot(site_dir, published, run)
    remote = prepare_branch(repo, adir)
    remote_url = git(['remote', 'get-url', remote], repo).stdout.strip() if remote else None
    if squash and remote_url:
        # full history is needed to verify that nothing new landed before a forced rewrite
        git(['fetch', '-q', '--no-tags', '--unshallow', remote_url, f'+refs/heads/{BRANCH}:refs/remotes/pushed/{BRANCH}'], adir, check=False)
    base_sha = ''
    if squash and remote_url:
        base_sha = git(['rev-parse', '-q', '--verify', f'refs/remotes/pushed/{BRANCH}'], adir, check=False).stdout.strip()
    migrated = migrate_legacy(adir)
    month = t.strftime('%Y-%m')
    snaps = load_block(adir, month)
    status = 'stored'
    last = sorted(snaps, key=lambda x: x['published_utc'])[-1] if snaps else None
    if any(x['published_utc'] == snap['published_utc'] for x in snaps):
        status = 'unchanged'
    elif last is not None and same_content(last, snap) and last['published_utc'][:7] == month:
        last.setdefault('_dups', []).append(snap['published_utc'])
        status = 'dup'
    else:
        if run:
            snap.setdefault('meta', {})['run'] = run
        snaps.append(snap)
    if status != 'unchanged' or migrated:
        os.makedirs(os.path.dirname(block_path(adir, month)), exist_ok=True)
        with open(block_path(adir, month), 'wb') as fh:
            fh.write(codec.encode_block(snaps, ROOT))
    if squash:
        squash_branch(adir)
    else:
        git(['add', '-A'], adir)
        if not git(['diff', '--cached', '--name-only'], adir).stdout.strip():
            return 'unchanged', block_path(adir, month)
        git(['commit', '-q', '-m', f'archive {snap["published_utc"]} [skip ci]'], adir)
    rel = os.path.relpath(block_path(adir, month), adir)
    if push:
        if not remote_url:
            raise RuntimeError('no origin remote to push to')
        ref = f'refs/remotes/pushed/{BRANCH}'
        for i in range(5):
            args = ['push', '-q'] + ([f'--force-with-lease=refs/heads/{BRANCH}:{base_sha}'] if squash and base_sha else []) + [remote_url, f'HEAD:refs/heads/{BRANCH}']
            if git(args, adir, check=False).returncode == 0:
                return status, rel
            time.sleep(5 + 3 * i)
            if squash:
                # never overwrite snapshots another run pushed: if the remote moved, give up this time
                continue
            if git(['fetch', '-q', '--no-tags', remote_url, f'+refs/heads/{BRANCH}:{ref}'], adir, check=False).returncode == 0:
                if git(['rebase', '-q', ref], adir, check=False).returncode != 0:
                    git(['rebase', '--abort'], adir, check=False)
        raise RuntimeError('push to ' + BRANCH + ' failed after 5 attempts')
    return status, rel


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--site-dir', default=os.path.join(ROOT, 'site'))
    ap.add_argument('--archive-dir', default=os.path.join(ROOT, '.forecast_archive'))
    ap.add_argument('--repo', default=ROOT)
    ap.add_argument('--push', action='store_true')
    ap.add_argument('--published', default=None, help='override publish time (ISO)')
    ap.add_argument('--strict', action='store_true')
    ap.add_argument('--squash', action='store_true',
                    help='rewrite the forecast-archive branch as a single commit and force-push it (needs approval)')
    a = ap.parse_args()
    if not a.squash and os.environ.get('FORECAST_ARCHIVE_SQUASH', '0') == '1':
        a.squash = True
    run = {k: os.environ[e] for k, e in (('id', 'GITHUB_RUN_ID'), ('event', 'GITHUB_EVENT_NAME'), ('sha', 'GITHUB_SHA')) if os.environ.get(e)}
    try:
        status, rel = archive(a.site_dir, a.archive_dir, a.repo, a.push, a.published, run, a.squash)
        size = os.path.getsize(os.path.join(a.archive_dir, rel))
        print(f'forecast archive: {status} {rel} ({size} bytes)' + (' pushed' if a.push else ''))
    except Exception as e:
        print(f'forecast archive: skipped ({type(e).__name__}: {e})')
        return 1 if a.strict else 0
    return 0


if __name__ == '__main__':
    sys.exit(main())

