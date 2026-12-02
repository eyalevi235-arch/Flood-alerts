#!/bin/bash
# Build the public per-segment radar flag file (booleans/null only) and
# stage it next to latest.json so push_radar_live.sh can add it.
# Kill switch: touch ~/radar_live/NO_SEGMENT_RADAR
# This does not change the live model, threshold 0.086, calibration, or alerts.
# Never copies the radar grid or any rain amounts.
set -euo pipefail
H="${RADAR_LIVE_HOME:-$HOME/radar_live}"
if [ -e "$H/NO_SEGMENT_RADAR" ] || [ -e "$H/DISABLED" ]; then
  echo "publish_segment_radar: skipped (kill switch)"
  exit 0
fi
PY="${RADAR_LIVE_PYTHON:-$H/.venv/bin/python}"
TOOL="${SEGMENT_RADAR_FLAG:-$H/tools/segment_radar_flag.py}"
GRID="${RADAR_FEATURES:-$H/work/radar_rain_grid.json.gz}"
ENG="${RADAR_ENGINE:-$H/engine}"
DESERT_SEGS="${DESERT_SEGS:-$ENG/data/channel_segments.json.gz}"
ND_SEGS="${ND_SEGS:-$ENG/data/channel_segments_nondesert.json.gz}"
OUT="${SEGMENT_RADAR_OUT:-$H/out/segment_radar.json}"
LATEST="${LATEST_JSON:-$H/out/latest.json}"
if [ ! -x "$PY" ] && ! command -v "$PY" >/dev/null 2>&1; then
  echo "publish_segment_radar: python missing" >&2
  exit 1
fi
if [ ! -f "$TOOL" ] || [ ! -f "$GRID" ] || [ ! -f "$DESERT_SEGS" ] || [ ! -f "$ND_SEGS" ]; then
  echo "publish_segment_radar: missing tool, grid, or segment tables" >&2
  exit 1
fi
mkdir -p "$(dirname "$OUT")"
args=(--grid "$GRID" --segments-desert "$DESERT_SEGS" --segments-nondesert "$ND_SEGS" --out "$OUT")
if [ -f "$LATEST" ]; then
  args+=(--latest-json "$LATEST")
fi
"$PY" "$TOOL" "${args[@]}"
# Second allowlist check before anyone can copy this to the public branch.
"$PY" - "$OUT" << 'PY'
import json, re, sys
p = sys.argv[1]
J = json.load(open(p, encoding="utf-8"))
ALLOW = {"schema", "issued_utc", "radar_latest_frame_utc", "ok", "reason", "desert", "nondesert"}
FORBID = re.compile(r"rain|_mm|mm_|max24|r24|gauge|station|radar_mm|dbz|precip|threshold", re.I)
raw = open(p, encoding="utf-8").read()
err = []
if set(J) - ALLOW:
    err.append("extra keys")
if FORBID.search(raw) or re.search(r'מ"מ|מ״מ|\bmm\b', raw, re.I):
    err.append("forbidden token")
for k in ("desert", "nondesert"):
    if any(x not in (True, False, None) for x in J.get(k, [])):
        err.append("non-boolean")
if err:
    sys.exit("publish_segment_radar: refusing public file: " + ",".join(err))
print("publish_segment_radar: allowlist ok")
PY
exit 0
