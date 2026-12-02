#!/usr/bin/env python3
"""Copy a validated public radar-flag file into site/data for the Pages artifact.

Source: the radar-live branch (booleans only). Missing or invalid files are skipped;
the hourly job still publishes. Never writes rain amounts.
"""
import json, os, re, sys, urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from segment_radar_flag import validate_public, FORBID

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
URL = os.environ.get(
    'SEGMENT_RADAR_URL',
    'https://raw.githubusercontent.com/eyalevi235-arch/Flood-alerts/radar-live/radar_live/segment_radar.json',
)
LOCAL = os.environ.get('SEGMENT_RADAR_SRC', os.path.join(ROOT, '.radar_live', 'segment_radar.json'))
OUT = os.environ.get('SEGMENT_RADAR_OUT', os.path.join(ROOT, 'site', 'data', 'segment_radar.json'))


def _read():
    if os.path.isfile(LOCAL):
        return open(LOCAL, 'rb').read(), 'local'
    try:
        with urllib.request.urlopen(URL, timeout=20) as r:
            return r.read(), 'url'
    except Exception as e:
        print(f'segment_radar: skip ({type(e).__name__})')
        return None, None


def main():
    raw, src = _read()
    if raw is None:
        return 0
    try:
        J = json.loads(raw.decode('utf-8'))
    except Exception as e:
        print(f'segment_radar: unreadable ({type(e).__name__}); not copied')
        return 0
    err = validate_public(J)
    dumped = json.dumps(J, ensure_ascii=False, separators=(',', ':'), allow_nan=False)
    if err or FORBID.search(dumped) or re.search(r'מ"מ|מ״מ|\bmm\b', dumped, re.I):
        print('segment_radar: allowlist failed; not copied')
        return 0
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    tmp = OUT + '.tmp'
    open(tmp, 'w', encoding='utf-8').write(dumped)
    os.replace(tmp, OUT)
    print(f"segment_radar: copied from {src} ok={J['ok']} desert={len(J['desert'])} nondesert={len(J['nondesert'])}")
    return 0


if __name__ == '__main__':
    sys.exit(main())
