#!/usr/bin/env python3
"""Build site/data/radar_coverage.json from the calibrated visibility table.

The table is internal (beam height, range, etc. stay off the site and out of
this file). Only a public boolean per segment is published:

  wm[seg] = 1  if cls is 'weak' or 'blind'
  wm[seg] = 0  if cls is 'good'
  wm[seg] = null if the segment was not assessed

Existing `vp` ids are kept unless --vp is given. Never writes distances,
beam heights, rain amounts, or grids.
"""
from __future__ import annotations

import argparse, csv, json, os, sys
from datetime import datetime, timezone

SCHEMA = 'radar_coverage.v1'
N_DEFAULT = 10821
ALLOWED_CLS = {'good', 'weak', 'blind'}
PUB_KEYS = {'schema', 'updated', 'wm', 'vp'}
FORBIDDEN = {'agl', 'agl_km', 'd_km', 'dist', 'mm', 'rain', 'dbz', 'grid', 'precip',
             'beam', 'valid_frac', 'blind_cell_frac', 'lat', 'lon', 'area', 'area_km2'}


def _cls_of(row):
    cls = (row.get('cls') or row.get('class') or '').strip().lower()
    if cls not in ALLOWED_CLS:
        raise ValueError(f"unknown visibility class {cls!r} (want good/weak/blind)")
    return cls


def load_visibility(path):
    """-> {seg_id: 'good'|'weak'|'blind'} from a CSV with at least seg,cls."""
    out = {}
    with open(path, newline='', encoding='utf-8') as f:
        r = csv.DictReader(f)
        if not r.fieldnames or 'seg' not in r.fieldnames:
            raise ValueError('visibility CSV must have a seg column')
        if 'cls' not in r.fieldnames and 'class' not in r.fieldnames:
            raise ValueError('visibility CSV must have a cls column')
        for row in r:
            raw = (row.get('seg') or '').strip()
            if raw == '':
                continue
            seg = int(raw)
            out[seg] = _cls_of(row)
    if not out:
        raise ValueError('visibility CSV has no rows')
    return out


def build(vis, n=N_DEFAULT, vp=None, updated=None):
    wm = [None] * n
    for seg, cls in vis.items():
        if seg < 0:
            raise ValueError(f'negative segment id {seg}')
        if seg >= n:
            raise ValueError(f'segment id {seg} is outside wm length {n}')
        wm[seg] = 0 if cls == 'good' else 1
    if updated is None:
        updated = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
    if vp is None:
        vp = []
    elif not isinstance(vp, list) or any(not isinstance(x, str) for x in vp):
        raise ValueError('vp must be a list of viewpoint id strings')
    payload = {'schema': SCHEMA, 'updated': updated, 'wm': wm, 'vp': list(vp)}
    extra = set(payload) - PUB_KEYS
    if extra:
        raise ValueError(f'unexpected keys {sorted(extra)}')
    blob = json.dumps(payload, ensure_ascii=False, separators=(',', ':'))
    for bad in FORBIDDEN:
        if bad in blob.lower():
            raise ValueError(f'refused to publish field mentioning {bad}')
    return payload


def load_vp(existing_path):
    if not existing_path or not os.path.exists(existing_path):
        return []
    with open(existing_path, encoding='utf-8') as f:
        J = json.load(f)
    vp = J.get('vp') or []
    if isinstance(vp, dict):
        vp = [k for k, v in vp.items() if v in (1, True)]
    return [str(x) for x in vp]


def summarize(old_wm, new_wm):
    """Counts of wm value changes (old -> new). None is recorded as 'null'."""
    def lab(x):
        return 'null' if x is None else str(int(x))
    n = max(len(old_wm or []), len(new_wm or []))
    counts = {}
    changed = 0
    for i in range(n):
        a = old_wm[i] if old_wm and i < len(old_wm) else None
        b = new_wm[i] if new_wm and i < len(new_wm) else None
        if a != b:
            changed += 1
            k = f'{lab(a)}->{lab(b)}'
            counts[k] = counts.get(k, 0) + 1
    return changed, counts


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--visibility', required=True, help='internal CSV with seg,cls (other columns ignored)')
    p.add_argument('--out', default='site/data/radar_coverage.json')
    p.add_argument('--n', type=int, default=N_DEFAULT)
    p.add_argument('--existing', default='site/data/radar_coverage.json',
                   help='current file; used to keep the vp list and to print a change summary')
    p.add_argument('--vp', default='', help='comma-separated VP ids; default keeps existing list')
    p.add_argument('--updated', default='')
    args = p.parse_args(argv)
    vis = load_visibility(args.visibility)
    if args.vp:
        vp = [x.strip() for x in args.vp.split(',') if x.strip()]
    else:
        vp = load_vp(args.existing)
    old = None
    if args.existing and os.path.exists(args.existing):
        with open(args.existing, encoding='utf-8') as f:
            old = json.load(f)
    payload = build(vis, n=args.n, vp=vp, updated=args.updated or None)
    if old and isinstance(old.get('wm'), list):
        nchg, counts = summarize(old['wm'], payload['wm'])
        print(f'wm changes: {nchg} segments {json.dumps(counts, sort_keys=True)}')
    os.makedirs(os.path.dirname(os.path.abspath(args.out)) or '.', exist_ok=True)
    with open(args.out, 'w', encoding='utf-8') as f:
        json.dump(payload, f, ensure_ascii=False, separators=(',', ':'))
        f.write('\n')
    ones = sum(1 for x in payload['wm'] if x == 1)
    zeros = sum(1 for x in payload['wm'] if x == 0)
    nulls = sum(1 for x in payload['wm'] if x is None)
    print(f'wrote {args.out} n={len(payload["wm"])} wm=1:{ones} wm=0:{zeros} null:{nulls} vp={len(payload["vp"])}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
