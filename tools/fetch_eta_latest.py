#!/usr/bin/env python3
"""Copy a validated public radar-ETA file into site/data for the Pages artifact.

Source: the radar-live branch (eta.v1, mode=live, times/status/flags only).
Missing or invalid files are skipped; the hourly job still publishes.
Never writes rain amounts.
"""
import json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
URL = os.environ.get(
    'ETA_LATEST_URL',
    'https://raw.githubusercontent.com/eyalevi235-arch/Flood-alerts/radar-live/radar_live/eta_latest.json',
)
LOCAL = os.environ.get('ETA_LATEST_SRC', os.path.join(ROOT, '.radar_live', 'eta_latest.json'))
OUT = os.environ.get('ETA_LATEST_OUT', os.path.join(ROOT, 'site', 'data', 'eta_latest.json'))
ALLOW = {
    'schema', 'issued_utc', 'radar_latest_frame_utc', 'model', 'mode', 't0', 'seg',
    'eta_m', 'lo_m', 'hi_m', 'st', 'use', 'vp', 'point', 'eta_first_wave', 'eta_lo',
    'eta_hi', 'lead_h', 'counts', 'st1', 'st2', 'st3', 'st4',
}
FORBID = re.compile(r"rain|_mm|mm_|max24|r24|gauge|station|radar_mm|dbz|precip", re.I)
SEG_KEYS = {'eta_m', 'lo_m', 'hi_m', 'st', 'use'}
VP_KEYS = {'point', 'seg', 'st', 'use', 'eta_first_wave', 'eta_lo', 'eta_hi', 'lead_h'}


def _read():
    if os.path.isfile(LOCAL):
        return open(LOCAL, 'rb').read(), 'local'
    try:
        import urllib.request
        with urllib.request.urlopen(URL, timeout=20) as r:
            return r.read(), 'url'
    except Exception as e:
        print(f'eta_latest: skip ({type(e).__name__})')
        return None, None


def _keys(o):
    out = set()
    if isinstance(o, dict):
        out.update(o)
        for v in o.values():
            out |= _keys(v)
    elif isinstance(o, list):
        for v in o:
            out |= _keys(v)
    return out


def validate(J):
    err = []
    if not isinstance(J, dict):
        return ['not an object']
    if J.get('schema') != 'eta.v1':
        err.append('schema')
    if J.get('mode') != 'live':
        err.append('mode')
    extra = _keys(J) - ALLOW
    if extra:
        err.append('extra keys ' + ','.join(sorted(extra)[:6]))
    seg = J.get('seg') or {}
    if set(seg) - SEG_KEYS:
        err.append('seg keys')
    for r in (J.get('vp') or []):
        if not isinstance(r, dict) or set(r) - VP_KEYS:
            err.append('vp keys')
            break
    return err


def main():
    raw, src = _read()
    if raw is None:
        return 0
    try:
        J = json.loads(raw.decode('utf-8'))
    except Exception as e:
        print(f'eta_latest: unreadable ({type(e).__name__}); not copied')
        return 0
    dumped = json.dumps(J, ensure_ascii=False, separators=(',', ':'), allow_nan=False)
    err = validate(J)
    if err or FORBID.search(dumped) or re.search(r'מ"מ|מ״מ|\bmm\b', dumped, re.I):
        print(f'eta_latest: allowlist failed {err[:4]}; not copied')
        return 0
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    tmp = OUT + '.tmp'
    open(tmp, 'w', encoding='utf-8').write(dumped)
    os.replace(tmp, OUT)
    c = J.get('counts') or {}
    print(f"eta_latest: copied from {src} issued={J.get('issued_utc')} use={c.get('use')} st3={c.get('st3')}")
    return 0


if __name__ == '__main__':
    sys.exit(main())
