#!/usr/bin/env python3
"""Read the published-forecast archive (branch forecast-archive).

Answers "what was published at time T for segment X", lists snapshots, or dumps a whole snapshot.

Examples:
  python tools/read_forecast_archive.py --at 2026-12-16T03:00Z --segment 1234 --region desert
  python tools/read_forecast_archive.py --at "2026-12-16 05:00" --tz Asia/Jerusalem --segment 77 --region nondesert
  python tools/read_forecast_archive.py --list --since 2026-12-16 --until 2026-12-17
  python tools/read_forecast_archive.py --at 2026-12-16T03:00Z --dump snap.json
  python tools/read_forecast_archive.py --timeline --segment 1234 --region desert --csv

The archive is read from a local clone (--archive-dir, default .forecast_archive) or, if missing,
fetched from origin into .forecast_archive. --at picks the latest snapshot published at or before T
(that is what the site was showing at T, until the next deploy).
Times without a zone are UTC unless --tz is given.
"""
from __future__ import annotations

import argparse, csv, json, os, subprocess, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import forecast_archive_codec as codec
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BRANCH = os.environ.get('FORECAST_ARCHIVE_BRANCH', 'forecast-archive')


def git(args, cwd, check=True):
    r = subprocess.run(['git'] + args, cwd=cwd, capture_output=True, text=True)
    if check and r.returncode != 0:
        raise RuntimeError('git ' + ' '.join(args[:2]) + ': ' + (r.stderr or r.stdout).strip()[-300:])
    return r


def ensure_archive(adir, fetch=True):
    if not os.path.isdir(os.path.join(adir, '.git')):
        if not fetch:
            raise SystemExit(f'archive dir {adir} not found')
        os.makedirs(adir, exist_ok=True)
        git(['init', '-q'], adir)
        url = git(['remote', 'get-url', 'origin'], ROOT).stdout.strip()
        git(['remote', 'add', 'origin', url], adir)
    if fetch:
        git(['fetch', '-q', '--no-tags', 'origin', f'+refs/heads/{BRANCH}:refs/remotes/origin/{BRANCH}'], adir, check=False)
    if git(['rev-parse', '-q', '--verify', f'refs/remotes/origin/{BRANCH}'], adir, check=False).returncode == 0:
        git(['checkout', '-q', '-B', BRANCH, f'refs/remotes/origin/{BRANCH}'], adir)
    return adir


def parse_time(s, tz='UTC'):
    s = str(s).strip().replace('Z', '+00:00')
    try:
        t = datetime.fromisoformat(s)
    except ValueError:
        t = datetime.strptime(s, '%Y-%m-%d %H:%M')
    if t.tzinfo is None:
        t = t.replace(tzinfo=ZoneInfo(tz))
    return t.astimezone(timezone.utc)


def _stamp_str(s):
    return datetime.strptime(s, '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=timezone.utc)


def _stamp(path):
    """UTC time from legacy snapshots/YYYY/MM/DD/HHMMSSZ[-k].(json|dup)."""
    parts = path.replace(os.sep, '/').split('/')
    y, m, d = parts[-4:-1]
    hh = os.path.basename(path).split('.')[0].split('-')[0].rstrip('Z')
    return datetime(int(y), int(m), int(d), int(hh[0:2]), int(hh[2:4]), int(hh[4:6]), tzinfo=timezone.utc)


def load_all(adir):
    """All snapshots (v2 monthly blocks, plus legacy v1 JSON files), time ordered. Each carries its source label."""
    out = []
    bdir = os.path.join(adir, 'blocks')
    if os.path.isdir(bdir):
        for f in sorted(os.listdir(bdir)):
            if f.endswith('.xz'):
                with open(os.path.join(bdir, f), 'rb') as fh:
                    for s in codec.decode_block(fh.read(), ROOT):
                        s['_src'] = 'blocks/' + f
                        out.append(s)
    legacy = {}
    for dp, _, fs in os.walk(os.path.join(adir, 'snapshots')):
        for f in fs:
            if f.endswith('.json'):
                p = os.path.join(dp, f)
                try:
                    with open(p, encoding='utf-8') as fh:
                        s = json.load(fh)
                except Exception:
                    continue
                s['_src'] = os.path.relpath(p, adir)
                legacy[s['_src']] = s
                out.append(s)
    for dp, _, fs in os.walk(os.path.join(adir, 'snapshots')):
        for f in fs:
            if f.endswith('.dup'):
                try:
                    with open(os.path.join(dp, f), encoding='utf-8') as fh:
                        d = json.load(fh)
                except Exception:
                    continue
                s = legacy.get(d.get('same_as'))
                if s is not None:
                    s.setdefault('_dups', []).append(d.get('published_utc'))
    return sorted(out, key=lambda s: s['published_utc'])


def entries(adir, snaps=None):
    """All published deploys in time order: dict(t, path, dup_of, snap)."""
    snaps = load_all(adir) if snaps is None else snaps
    out = []
    for s in snaps:
        out.append({'t': _stamp_str(s['published_utc']), 'path': s['_src'], 'dup_of': None, 'snap': s})
        for d in s.get('_dups') or []:
            out.append({'t': _stamp_str(d), 'path': s['_src'], 'dup_of': s['published_utc'], 'snap': s})
    return sorted(out, key=lambda e: (e['t'], e['path']))


def at(adir, t, snaps=None):
    chosen = None
    for e in entries(adir, snaps):
        if e['t'] <= t:
            chosen = e
        else:
            break
    if chosen is None:
        return None, None
    return chosen, chosen['snap']


def _i(arr, i):
    return arr[i] if isinstance(arr, list) and 0 <= i < len(arr) else None


def segment_view(snap, region, seg):
    src = snap.get(region) or {}
    v = {k: _i(src.get(k), seg) for k in src}
    v['radar_flag'] = _i((snap.get('radar_flag') or {}).get(region), seg)
    if region == 'desert':
        eta = snap.get('eta') or {}
        v['eta_radar'] = {k: _i(eta.get(k), seg) for k in eta}
    dur = (snap.get('duration') or {}).get(region) or {}
    if dur:
        v['duration'] = {k: _i(dur.get(k), seg) for k in dur}
    v['flowing_now'] = [x for x in (snap.get('flowing_now') or []) if str(x.get('segment_id')) == str(seg)]
    return v


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--archive-dir', default=os.path.join(ROOT, '.forecast_archive'))
    ap.add_argument('--no-fetch', action='store_true', help='do not fetch the archive branch')
    ap.add_argument('--at')
    ap.add_argument('--tz', default='UTC', help='zone for --at/--since/--until values without a zone')
    ap.add_argument('--segment', type=int)
    ap.add_argument('--region', choices=['desert', 'nondesert'], default='desert')
    ap.add_argument('--list', action='store_true')
    ap.add_argument('--since')
    ap.add_argument('--until')
    ap.add_argument('--dump', help='write the full snapshot valid at --at to this file')
    ap.add_argument('--timeline', action='store_true', help='segment values across all snapshots in [--since, --until]')
    ap.add_argument('--csv', action='store_true')
    a = ap.parse_args()

    adir = ensure_archive(a.archive_dir, fetch=not a.no_fetch)
    since = parse_time(a.since, a.tz) if a.since else None
    until = parse_time(a.until, a.tz) if a.until else None

    if a.list:
        for e in entries(adir):
            if since and e['t'] < since or until and e['t'] > until:
                continue
            print(e['t'].strftime('%Y-%m-%dT%H:%M:%SZ'), e['path'], ('same_as ' + e['dup_of']) if e['dup_of'] else '')
        return 0

    if a.timeline:
        if a.segment is None:
            raise SystemExit('--timeline needs --segment')
        rows = []
        for e in entries(adir):
            if since and e['t'] < since or until and e['t'] > until:
                continue
            snap = e['snap']
            v = segment_view(snap, a.region, a.segment)
            rows.append({'published_utc': e['t'].strftime('%Y-%m-%dT%H:%M:%SZ'), 'p': v.get('p'), 'lead': v.get('lead'),
                         'em': v.get('em'), 'from_radar': v.get('from_radar'), 'radar_flag': v.get('radar_flag'),
                         'eta_st': (v.get('eta_radar') or {}).get('st'), 'eta_m': (v.get('eta_radar') or {}).get('eta_m')})
        if a.csv:
            w = csv.DictWriter(sys.stdout, fieldnames=list(rows[0].keys()) if rows else ['published_utc'])
            w.writeheader()
            w.writerows(rows)
        else:
            print(json.dumps(rows, ensure_ascii=False, indent=1))
        return 0

    if not a.at:
        raise SystemExit('give --at T, --list or --timeline')
    t = parse_time(a.at, a.tz)
    e, snap = at(adir, t)
    if snap is None:
        print(json.dumps({'at': t.isoformat(), 'error': 'no archived snapshot at or before this time'}))
        return 1
    if a.dump:
        with open(a.dump, 'w', encoding='utf-8') as fh:
            json.dump(snap, fh, ensure_ascii=False, separators=(',', ':'))
    out = {'at_utc': t.strftime('%Y-%m-%dT%H:%M:%SZ'), 'published_utc': e['t'].strftime('%Y-%m-%dT%H:%M:%SZ'),
           'snapshot': e['dup_of'] or e['path'], 'meta': snap.get('meta')}
    if a.segment is not None:
        out['region'] = a.region
        out['segment'] = a.segment
        out['values'] = segment_view(snap, a.region, a.segment)
    elif not a.dump:
        out['flowing_now'] = snap.get('flowing_now')
        out['alerts'] = snap.get('alerts')
    print(json.dumps(out, ensure_ascii=False, indent=1))
    return 0


if __name__ == '__main__':
    sys.exit(main())

