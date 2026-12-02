#!/usr/bin/env python3
"""Build a public per-segment radar-backed flag from the internal IMS radar grid.

The output is a boolean/null array only (True = significant measured radar rain
over the segment's upstream cells). Rain amounts, per-cell mm, and the numeric
thresholds never appear in the written JSON.

This does not change model probabilities, the 0.086 threshold, calibration, or alerts.
The grid file (radar_rain_grid.json.gz) stays internal and must not be copied to the
repo or the public site.

Flag rule (same freshness/coverage idea as the icon_radar6h shadow, applied per segment):
  True  – grid is fresh, 6 consecutive hourly bins with coverage sum >= 4.5,
          segment coverage (weight of valid cells) >= 0.5, and EITHER the
          area-weighted 6h radar total is at or above the internal 6h threshold
          OR the last-hour intensity (max of the latest bin and the previous
          complete bin, so a short burst is caught at the next update even if
          the current hour is still partial) is at or above the internal 1h
          threshold. Thresholds stay in this file only.
  False – same freshness/coverage, but both the 6h total and the last-hour
          intensity are below their thresholds.
  null  – segment has no cells, or valid-cell weight is below 0.5.
  If the grid is missing, stale, or gappy, ok=false and both arrays are all null.

The public file is safe to publish. A companion script (fetch_segment_radar.py)
copies a validated copy into the Pages artifact; the VM should run this tool and
write radar_live/segment_radar.json on the radar-live branch (booleans only).
"""
from __future__ import annotations

import argparse, gzip, json, os, re, sys
from datetime import datetime, timezone

import numpy as np

NBINS = 6
MIN_COV_SUM = 4.5
MAX_GRID_AGE_MIN = 50
MAX_FRAME_AGE_MIN = 45
MIN_VALID_W = 0.5
# Internal only — never written to the public JSON.
_THR_R6_MM = 10.0
# Short heavy burst: last-hour catchment radar (mm in ~1 h). Below the 6h total
# so a compact cell is flagged at the next cycle, without waiting to accumulate.
_THR_R1_MM = 5.0

ALLOW = {'schema', 'issued_utc', 'radar_latest_frame_utc', 'ok', 'reason', 'desert', 'nondesert'}
FORBID = re.compile(r'rain|_mm|mm_|max24|r24|gauge|station|radar_mm|dbz|precip|threshold', re.I)
PUBLIC_REASON = {
    'ok', 'radar_grid_missing', 'radar_grid_unreadable', 'radar_grid_stale',
    'radar_frames_stale', 'radar_too_few_hours', 'radar_hours_not_consecutive',
    'radar_gaps', 'no_segments',
}


def _open_json(path):
    with open(path, 'rb') as f:
        b = f.read()
    if b[:2] == b'\x1f\x8b':
        b = gzip.decompress(b)
    return json.loads(b.decode('utf-8'))


def _parse_utc(s):
    if s is None:
        return None
    t = str(s).strip().replace('Z', '')
    if 'T' not in t and ' ' in t:
        t = t.replace(' ', 'T', 1)
    if t.endswith('+00:00'):
        t = t[:-6]
    try:
        return datetime.fromisoformat(t)
    except ValueError:
        return None


def _now(explicit=None):
    if explicit is not None:
        n = _parse_utc(explicit) if isinstance(explicit, str) else explicit
        return n.replace(tzinfo=None) if n and n.tzinfo else n
    v = os.environ.get('RADAR_NOW')
    if v:
        n = _parse_utc(v)
        if n is None:
            raise ValueError('RADAR_NOW is not a timestamp')
        return n.replace(tzinfo=None) if n.tzinfo else n
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _load_segments(path):
    if not path:
        return []
    J = _open_json(path)
    segs = J['segments'] if isinstance(J, dict) and 'segments' in J else J
    out = []
    for s in segs:
        try:
            i = int(s['id'])
        except (KeyError, TypeError, ValueError):
            continue
        cells = []
        for cell in (s.get('cells') or []):
            if not isinstance(cell, (list, tuple)) or len(cell) < 2:
                continue
            try:
                r, c = int(cell[0]), int(cell[1])
                w = float(cell[2]) if len(cell) > 2 else 1.0
            except (TypeError, ValueError):
                continue
            if w > 0:
                cells.append((r, c, w))
        out.append((i, cells))
    return out


def _flags_for(segs, vpos, r6, r1, n_index):
    """Return a list of True/False/None of length n_index, no numeric rain."""
    flags = [None] * n_index
    if r6 is None:
        return flags
    for sid, cells in segs:
        if sid < 0 or sid >= n_index:
            continue
        if not cells:
            flags[sid] = None
            continue
        w = np.array([c[2] for c in cells], float)
        ks = [vpos.get((c[0], c[1])) for c in cells]
        ok = np.array([k is not None for k in ks])
        tw = float(w.sum())
        vw = float(w[ok].sum() / tw) if tw > 0 else 0.0
        if vw < MIN_VALID_W:
            flags[sid] = None
            continue
        kk = np.array([k for k in ks if k is not None], int)
        ww = w[ok] / w[ok].sum()
        # Area-weighted totals; used only to compare to internal thresholds.
        total6 = float((r6[kk] * ww).sum())
        last1 = float((r1[kk] * ww).sum()) if r1 is not None else 0.0
        flags[sid] = bool(total6 >= _THR_R6_MM or last1 >= _THR_R1_MM)
    return flags


def inspect_grid(G, now):
    """Return (ok, reason, r6, r1, vpos, latest_frame, issued) without exposing rain values."""
    if not G:
        return False, 'radar_grid_missing', None, None, {}, None, None
    issued = G.get('issued_utc') or G.get('issued')
    latest = G.get('latest_frame_utc')
    gi, lf = _parse_utc(issued), _parse_utc(latest)
    if gi is None or lf is None:
        return False, 'radar_grid_unreadable', None, None, {}, str(latest) if latest else None, str(issued) if issued else None
    gi = gi.replace(tzinfo=None) if gi.tzinfo else gi
    lf = lf.replace(tzinfo=None) if lf.tzinfo else lf
    ga = (now - gi).total_seconds() / 60.0
    fa = (now - lf).total_seconds() / 60.0
    hrs = G.get('hours_utc') or []
    if ga > MAX_GRID_AGE_MIN:
        return False, 'radar_grid_stale', None, None, {}, str(latest), str(issued)
    if fa > MAX_FRAME_AGE_MIN:
        return False, 'radar_frames_stale', None, None, {}, str(latest), str(issued)
    if len(hrs) < NBINS:
        return False, 'radar_too_few_hours', None, None, {}, str(latest), str(issued)
    try:
        t = [_parse_utc(h) for h in hrs]
        if any(x is None for x in t):
            return False, 'radar_grid_unreadable', None, None, {}, str(latest), str(issued)
        idx = list(range(len(t) - NBINS, len(t)))
        used = [t[i] for i in idx]
        for a, b in zip(used, used[1:]):
            if abs((b - a).total_seconds() - 3600) > 60:
                return False, 'radar_hours_not_consecutive', None, None, {}, str(latest), str(issued)
        cov = [float((G.get('coverage') or [0] * len(t))[i]) for i in idx]
        if sum(cov) < MIN_COV_SUM:
            return False, 'radar_gaps', None, None, {}, str(latest), str(issued)
        V = np.asarray(G['valid'], int)
        if V.ndim != 2 or V.shape[1] < 2:
            return False, 'radar_grid_unreadable', None, None, {}, str(latest), str(issued)
        M = np.asarray([G['mm'][i] for i in idx], float)
        if M.ndim != 2 or M.shape[1] != len(V):
            return False, 'radar_grid_unreadable', None, None, {}, str(latest), str(issued)
        M = np.where(np.isfinite(M) & (M >= 0) & (M < 300), M, 0.0)
        r6 = M.sum(axis=0)
        # Last-hour intensity: the latest bin (may be a partial current hour) and
        # the previous complete hour, so a burst is not missed while the current
        # hour is still filling. Compared only to the internal 1h threshold.
        r1 = np.maximum(M[-1], M[-2]) if M.shape[0] >= 2 else M[-1]
        vpos = {(int(r), int(c)): k for k, (r, c) in enumerate(V[:, :2])}
        return True, 'ok', r6, r1, vpos, str(latest), str(issued)
    except (KeyError, TypeError, ValueError, IndexError):
        return False, 'radar_grid_unreadable', None, None, {}, str(latest) if latest else None, str(issued) if issued else None


def validate_public(J):
    err = []
    if not isinstance(J, dict):
        return ['root is not an object']
    for k in J:
        if k not in ALLOW:
            err.append(f'root.{k} not allowed')
        if FORBID.search(k):
            err.append(f'root.{k} forbidden token')
    for k in ('schema', 'ok', 'reason', 'desert', 'nondesert'):
        if k not in J:
            err.append(f'missing {k}')
    if J.get('schema') != 1:
        err.append('schema must be 1')
    if J.get('ok') not in (True, False):
        err.append('ok must be boolean')
    if J.get('reason') not in PUBLIC_REASON:
        err.append('reason not allowed')
    for s in ('desert', 'nondesert'):
        arr = J.get(s)
        if not isinstance(arr, list):
            err.append(f'{s} must be a list')
            continue
        if any(x not in (True, False, None) for x in arr):
            err.append(f'{s} must be booleans or null')
    for a in J.get('desert', []) + J.get('nondesert', []) if isinstance(J.get('desert'), list) and isinstance(J.get('nondesert'), list) else []:
        pass
    dumped = json.dumps(J, ensure_ascii=False)
    if re.search(r'מ"מ|מ״מ|\bmm\b', dumped, re.I):
        err.append('public text has mm')
    return err


def build(grid, desert_segs, nd_segs, now=None, desert_len=None, nd_len=None):
    now = _now(now)
    ok, reason, r6, r1, vpos, latest, issued = inspect_grid(grid, now)
    n_d = desert_len if desert_len is not None else ((max((s[0] for s in desert_segs), default=-1) + 1) if desert_segs else 0)
    n_n = nd_len if nd_len is not None else ((max((s[0] for s in nd_segs), default=-1) + 1) if nd_segs else 0)
    if n_d == 0 and n_n == 0:
        ok, reason = False, 'no_segments'
    desert = _flags_for(desert_segs, vpos, r6 if ok else None, r1 if ok else None, n_d)
    nondesert = _flags_for(nd_segs, vpos, r6 if ok else None, r1 if ok else None, n_n)
    issued_utc = now.replace(tzinfo=timezone.utc).strftime('%Y-%m-%dT%H:%MZ') if now.tzinfo is None else now.astimezone(timezone.utc).strftime('%Y-%m-%dT%H:%MZ')
    J = dict(
        schema=1,
        issued_utc=issued_utc,
        radar_latest_frame_utc=latest,
        ok=bool(ok),
        reason=reason,
        desert=desert,
        nondesert=nondesert,
    )
    err = validate_public(J)
    if err:
        raise SystemExit('ALLOWLIST FAIL: ' + '; '.join(err[:8]))
    return J


def main(argv=None):
    ap = argparse.ArgumentParser(description='Write public per-segment radar-backed flags (booleans only).')
    ap.add_argument('--grid', required=True, help='Internal radar_rain_grid.json[.gz] (never published).')
    ap.add_argument('--segments-desert', required=True)
    ap.add_argument('--segments-nondesert', required=True)
    ap.add_argument('--out', required=True, help='Public JSON path (booleans only).')
    ap.add_argument('--now', default=None, help='UTC timestamp for freshness (tests).')
    ap.add_argument('--desert-len', type=int, default=None, help='Output array length (default: max id + 1).')
    ap.add_argument('--nondesert-len', type=int, default=None)
    ap.add_argument('--latest-json', default=None, help='Optional sanitized latest.json; used only for array lengths (p), never copied.')
    args = ap.parse_args(argv)
    if args.latest_json and os.path.isfile(args.latest_json):
        try:
            L = _open_json(args.latest_json)
            if args.desert_len is None:
                p = (L.get('desert_seg') or {}).get('p')
                if isinstance(p, list):
                    args.desert_len = len(p)
            if args.nondesert_len is None:
                p = (L.get('nondesert_seg') or {}).get('p')
                if isinstance(p, list):
                    args.nondesert_len = len(p)
        except Exception:
            pass
    G = None
    if os.path.exists(args.grid):
        try:
            G = _open_json(args.grid)
        except Exception:
            G = {'issued_utc': None}
    desert = _load_segments(args.segments_desert)
    nd = _load_segments(args.segments_nondesert)
    J = build(G, desert, nd, now=args.now, desert_len=args.desert_len, nd_len=args.nondesert_len)
    os.makedirs(os.path.dirname(os.path.abspath(args.out)) or '.', exist_ok=True)
    tmp = args.out + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(J, f, ensure_ascii=False, separators=(',', ':'), allow_nan=False)
    # Refuse to write if a forbidden token slipped in.
    with open(tmp, encoding='utf-8') as fh:
        raw = fh.read()
    if FORBID.search(raw) or re.search(r'מ"מ|מ״מ|\bmm\b', raw, re.I):
        os.remove(tmp)
        raise SystemExit('refusing to write public file: forbidden token')
    os.replace(tmp, args.out)
    n_d = sum(x is True for x in J['desert'])
    n_n = sum(x is True for x in J['nondesert'])
    print(f"segment_radar.json ok={J['ok']} reason={J['reason']} desert_true={n_d}/{len(J['desert'])} nondesert_true={n_n}/{len(J['nondesert'])}")
    return 0


if __name__ == '__main__':
    sys.exit(main())
