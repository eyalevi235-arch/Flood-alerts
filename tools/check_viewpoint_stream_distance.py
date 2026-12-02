#!/usr/bin/env python3
"""Fail if a published viewpoint is farther than MAX_M from its named stream.

Distance is measured to public OSM waterways (tools/testdata/osm_named_streams_vp.geojson)
and, when present, to our own named channel segments. Viewing spots that sit on a
documented cliff or terrace may use a wider cap (CLIFF_ALLOW_M).
"""
from __future__ import annotations
import csv, json, gzip, math, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MAX_M = 400
CLIFF_ALLOW_M = {
    "VP07": 800,  # מצפה העץ: official Darga lookout parking on the cliff
    "VP16": 900,  # צוק תמרור: cliff lookout above Nahal Boqeq
}
ALIASES = {
    "פרת": ["פרת", "קלט"],
    "אוג": ["אוג"],
    "קדרון": ["קדרון"],
    "קומראן": ["קומראן"],
    "תמרים": ["תמרים"],
    "דרגה": ["דרגה", "דרגות"],
    "סלוודורה": ["סלוודורה", "salvadora"],
    "דוד": ["דוד"],
    "ערוגות": ["ערוגות"],
    "חבר": ["חבר"],
    "צאלים": ["צאלים"],
    "חימר": ["חימר", "חמר"],
    "בוקק": ["בוקק"],
    "זהר": ["זהר", "זוהר"],
    "צין": ["צין"],
    "רמון": ["רמון"],
    "נקרות": ["נקרות"],
    "פארן": ["פארן"],
    "רביבים": ["רביבים"],
    "ניצנה": ["ניצנה"],
    "הבשור": ["הבשור", "בשור"],
    "סער": ["סער"],
    "עורבים": ["עורבים"],
    "יעלים": ["יעלים"],
}
EXCLUDE = {
    "דוד": ["כידוד", "חדוד", "דודאים"],
    "חבר": ["חברון"],
    "רמון": ["חרמון"],
    "חימר": ["חמרמר"],
    "זהר": ["יזהר"],
}


def norm_nahal(s):
    return re.sub(r"^נחל\s+", "", str(s or "").strip()).strip()


def name_ok(raw, nahal):
    if not raw:
        return False
    raw = str(raw).strip()
    n = norm_nahal(raw)
    for bad in EXCLUDE.get(nahal, []):
        if bad in raw:
            return False
    aliases = ALIASES.get(nahal, [nahal])
    return n in aliases or raw in {f"נחל {a}" for a in aliases} or raw in set(aliases)


def dist_m(lat, lon, coords):
    if not coords:
        return 1e18
    if coords and isinstance(coords[0], (list, tuple)) and coords[0] and isinstance(coords[0][0], (list, tuple)):
        return min(dist_m(lat, lon, line) for line in coords)
    kx = 111320 * math.cos(math.radians(lat))
    ky = 110540
    px, py = lon * kx, lat * ky
    pts = [(c[0], c[1]) for c in coords]
    if len(pts) == 1:
        pts = pts * 2
    best = 1e18
    for k in range(1, len(pts)):
        ax, ay = pts[k - 1][0] * kx, pts[k - 1][1] * ky
        bx, by = pts[k][0] * kx, pts[k][1] * ky
        dx, dy = bx - ax, by - ay
        L2 = dx * dx + dy * dy
        t = 0 if L2 == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / L2))
        best = min(best, math.hypot(px - (ax + t * dx), py - (ay + t * dy)))
    return best


def load_testdata():
    p = ROOT / "tools/testdata/osm_named_streams_vp.geojson"
    data = json.load(open(p, encoding="utf-8"))
    out = []
    for f in data["features"]:
        geom = f["geometry"]
        coords = geom["coordinates"]
        if geom["type"] == "MultiLineString":
            pass
        out.append({"nahal": norm_nahal(f["properties"].get("nahal") or f["properties"].get("name")), "coords": coords, "name": f["properties"].get("name")})
    return out


def load_our_named():
    out = []
    for path in (ROOT / "data/channel_segments.json.gz", ROOT / "data/channel_segments_nondesert.json.gz"):
        if not path.exists():
            continue
        for s in json.load(gzip.open(path, "rt"))["segments"]:
            co = s.get("coords_display") or s.get("coords") or []
            out.append(s | {"_coords": co})
    return out


def main():
    vps = list(csv.DictReader(open(ROOT / "data/viewpoints.csv", encoding="utf-8")))
    osm = load_testdata()
    ours = load_our_named()
    failed = []
    print(f"checking {len(vps)} viewpoints against {len(osm)} OSM ways (cap {MAX_M} m)")
    for v in vps:
        lat, lon = float(v["lat"]), float(v["lon"])
        nahal = norm_nahal(v["nahal"])
        cap = CLIFF_ALLOW_M.get(v["id"], MAX_M)
        d_osm = min((dist_m(lat, lon, w["coords"]) for w in osm if w["nahal"] == nahal or name_ok(w.get("name"), nahal)), default=1e18)
        d_our = 1e18
        for s in ours:
            if name_ok(s.get("name"), nahal) or name_ok(s.get("name_he"), nahal):
                d_our = min(d_our, dist_m(lat, lon, s["_coords"]))
        best = min(d_osm, d_our)
        ok = best <= cap
        status = "OK" if ok else "FAIL"
        print(f"  {status} {v['id']:5} {best:7.0f} m  (cap {cap})  {v['name_he']}")
        if not ok:
            failed.append((v["id"], v["name_he"], best, cap))
    if failed:
        print("FAIL: viewpoints farther than the cap from their named stream:")
        for vid, name, best, cap in failed:
            print(f"  {vid} {name}: {best:.0f} m > {cap} m")
        sys.exit(1)
    print(f"{len(vps)}/{len(vps)} viewpoints within their cap")
    return 0


if __name__ == "__main__":
    sys.exit(main() or 0)
