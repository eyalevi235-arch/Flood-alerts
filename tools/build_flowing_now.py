#!/usr/bin/env python3
"""Build site/data/flowing_now.json from data/approved_flowing.csv.

Only Eyal-approved rows in that CSV are published. User reports, private sheets,
Facebook/Telegram/WhatsApp sources and training labels are never read here.

The public file is an allowlist of booleans and times: viewpoint/segment id,
flowing=true, since, until. No reporter names, no links, no rain amounts, no
hydro fields. Rows expire after ttl_h hours (default 6) unless `until` is set.

This module is safe to import: it does not write files until main() / build()
is called.
"""
from __future__ import annotations

import csv, io, json, os, re, sys
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

IL = ZoneInfo('Asia/Jerusalem')
TTL_H = 6
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'data', 'approved_flowing.csv')
DST = os.path.join(ROOT, 'site', 'data', 'flowing_now.json')

# Public allowlist only. Extra CSV columns (source, url, name, notes, mm, …) are dropped.
TOP_KEYS = ('schema', 'updated', 'ttl_h', 'items')
ITEM_KEYS = ('viewpoint_id', 'segment_id', 'flowing', 'since', 'until')
_NO_PUBLIC = re.compile(r'(^|_)rain|(^|_)mm(_|$)')
_VP = re.compile(r'^VP\d{2}$')
_TRUE = frozenset({'1', 'true', 'yes', 'y', 'approved'})


def _parse_dt(value, default_tz=IL):
    """ISO-8601, or a naive 'YYYY-MM-DD HH:MM' treated as Asia/Jerusalem."""
    if value is None:
        return None
    s = str(value).strip()
    if not s:
        return None
    s = s.replace('Z', '+00:00')
    try:
        dt = datetime.fromisoformat(s)
    except ValueError:
        for fmt in ('%Y-%m-%d %H:%M', '%Y-%m-%d %H:%M:%S', '%Y-%m-%dT%H:%M', '%Y-%m-%dT%H:%M:%S'):
            try:
                dt = datetime.strptime(s, fmt)
                break
            except ValueError:
                dt = None
        if dt is None:
            return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=default_tz)
    return dt


def _iso(dt):
    return dt.astimezone(IL).isoformat(timespec='seconds')


def _approved(row):
    return str(row.get('approved') or '').strip().lower() in _TRUE


def _viewpoint_id(row):
    v = str(row.get('viewpoint_id') or row.get('point') or '').strip()
    return v if _VP.match(v) else None


def _segment_id(row):
    raw = row.get('segment_id') or row.get('seg') or ''
    s = str(raw).strip()
    if not s:
        return None
    try:
        n = int(float(s))
    except (TypeError, ValueError):
        return None
    return n if n >= 0 else None


def _rows(path):
    if not os.path.exists(path):
        return []
    with open(path, encoding='utf-8-sig') as f: text = f.read()
    lines = [line for line in text.splitlines() if line.strip() and not line.lstrip().startswith('#')]
    if not lines:
        return []
    return list(csv.DictReader(io.StringIO('\n'.join(lines))))


def select_items(rows, now=None, ttl_h=TTL_H):
    """Return public items that are currently flowing (since <= now < until)."""
    now = now or datetime.now(timezone.utc)
    if now.tzinfo is None:
        now = now.replace(tzinfo=timezone.utc)
    ttl = timedelta(hours=float(ttl_h))
    items, seen = [], set()
    for row in rows:
        if not _approved(row):
            continue
        vp, seg = _viewpoint_id(row), _segment_id(row)
        if vp is None and seg is None:
            continue
        since = _parse_dt(row.get('since') or row.get('since_iso') or row.get('observed_start_local'))
        if since is None:
            continue
        until = _parse_dt(row.get('until') or row.get('until_iso')) or (since + ttl)
        if until <= since:
            continue
        if not (since <= now < until):
            continue
        key = (vp, seg, _iso(since))
        if key in seen:
            continue
        seen.add(key)
        item = {'flowing': True, 'since': _iso(since), 'until': _iso(until)}
        if vp:
            item['viewpoint_id'] = vp
        if seg is not None:
            item['segment_id'] = seg
        items.append(item)
    items.sort(key=lambda x: (x['since'], x.get('viewpoint_id') or '', x.get('segment_id') if x.get('segment_id') is not None else -1))
    return items


def public_payload(items, now=None, ttl_h=TTL_H):
    now = now or datetime.now(timezone.utc)
    if now.tzinfo is None:
        now = now.replace(tzinfo=timezone.utc)
    payload = {
        'schema': 'flowing_now.v1',
        'updated': _iso(now),
        'ttl_h': int(ttl_h) if float(ttl_h) == int(ttl_h) else float(ttl_h),
        'items': items,
    }
    return _allow(payload)


def _allow(o):
    if isinstance(o, dict):
        out = {}
        for k, v in o.items():
            if not isinstance(k, str) or _NO_PUBLIC.search(k) or k in ('station', 'station_sid'):
                continue
            if k not in TOP_KEYS and k not in ITEM_KEYS:
                continue
            out[k] = _allow(v)
        return out
    if isinstance(o, list):
        return [_allow(v) for v in o]
    return o


def build(src=SRC, dst=DST, now=None, ttl_h=TTL_H, write=True):
    items = select_items(_rows(src), now=now, ttl_h=ttl_h)
    payload = public_payload(items, now=now, ttl_h=ttl_h)
    if write:
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        tmp = dst + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            json.dump(payload, f, ensure_ascii=False, separators=(',', ':'), allow_nan=False)
        os.replace(tmp, dst)
    return payload


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    src = argv[0] if len(argv) > 0 else SRC
    dst = argv[1] if len(argv) > 1 else DST
    payload = build(src=src, dst=dst)
    n = len(payload['items'])
    print(f'flowing_now: {n} current item{"s" if n != 1 else ""} → {os.path.relpath(dst, ROOT)}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
