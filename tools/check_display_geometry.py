#!/usr/bin/env python3
"""Checks for the Judean Desert display retrace (display geometry only).

- Both desert GeoJSON copies have unique ids; Judean lines have >= 2 finite points.
- For Judean Desert segments (segment lat 31.2-32.0, lon 35.15-35.65) the drawn
  site geometry equals coords_display in data/channel_segments.json.gz
  (zero-length terminal nodes are skipped; they are not drawn).
- Junctions in that area are closed: the end of each drawn segment lies within
  --max-gap metres of its downstream line (or of the main upstream stem of that
  downstream segment, where a tributary meets the main stem above the old node).
- With --base REF (e.g. origin/main): ids, order and count are unchanged in every
  file, and the model field `coords` (and every other non-display field) is
  byte-for-byte unchanged.
"""
import argparse, gzip, json, math, subprocess, sys

BOX = (31.2, 32.0, 35.15, 35.65)
FILES = ["site/data/channel_segments.geojson", "data/channel_segments.geojson"]
GZ = "data/channel_segments.json.gz"


def m_dist(a, b):
    k = math.cos(math.radians((a[1] + b[1]) / 2))
    return math.hypot((a[0] - b[0]) * 111320 * k, (a[1] - b[1]) * 110540)


def point_line(p, line):
    best = float("inf")
    k = math.cos(math.radians(p[1]))
    px, py = p[0] * 111320 * k, p[1] * 110540
    for a, b in zip(line, line[1:]):
        ax, ay, bx, by = a[0] * 111320 * k, a[1] * 110540, b[0] * 111320 * k, b[1] * 110540
        dx, dy = bx - ax, by - ay
        L2 = dx * dx + dy * dy
        t = 0.0 if L2 == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / L2))
        best = min(best, math.hypot(px - ax - t * dx, py - ay - t * dy))
    return best


def git_json(ref, path):
    raw = subprocess.run(["git", "show", f"{ref}:{path}"], capture_output=True, check=True).stdout
    return json.loads(gzip.decompress(raw) if path.endswith(".gz") else raw)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base")
    ap.add_argument("--max-gap", type=float, default=25.0)
    a = ap.parse_args()
    err = []
    geo = {}
    for f in FILES:
        d = json.load(open(f, encoding="utf-8"))
        ids = [x["properties"]["id"] for x in d["features"]]
        if len(ids) != len(set(ids)):
            err.append(f"{f}: duplicate ids")
        geo[f] = d
    D = json.load(gzip.open(GZ, "rt", encoding="utf-8"))
    segs = {s["id"]: s for s in D["segments"]}
    drawn = {x["properties"]["id"]: x["geometry"]["coordinates"] for x in geo[FILES[0]]["features"]}
    jud = {i for i in drawn if i in segs and BOX[0] < segs[i]["lat"] < BOX[1] and BOX[2] < segs[i]["lon"] < BOX[3]}
    for f in FILES:
        for x in geo[f]["features"]:
            c = x["geometry"]["coordinates"]
            if x["properties"]["id"] in jud and (x["geometry"]["type"] != "LineString" or len(c) < 2 or not all(
                    math.isfinite(v) for p in c for v in p)):
                err.append(f"{f}: bad geometry id {x['properties']['id']}")
    for i in jud:
        if drawn[i][0] == drawn[i][-1] and len(set(map(tuple, drawn[i]))) == 1:
            continue  # zero-length terminal node, not drawn and left unchanged
        if segs[i].get("coords_display") != drawn[i]:
            err.append(f"id {i}: site geometry != coords_display")
    other = {x["properties"]["id"]: x["geometry"]["coordinates"] for x in geo[FILES[1]]["features"]}
    for i in jud:
        if i in other and other[i] != drawn[i]:
            err.append(f"id {i}: data/ and site/ geometry differ")
    ups = {}
    for i in jud:
        ups.setdefault(segs[i]["ds"], []).append(i)
    gaps = []
    for i in sorted(jud):
        d = segs[i]["ds"]
        if d not in jud:
            continue
        targets = [d]
        u = ups.get(d, [])
        m = max(u, key=lambda k: segs[k]["area_km2"]) if u else None
        for _ in range(6):
            if m is None or m == i:
                break
            targets.append(m)
            uu = ups.get(m, [])
            m = max(uu, key=lambda k: segs[k]["area_km2"]) if uu else None
        g = min(point_line(drawn[i][-1], drawn[t]) for t in targets)
        gaps.append(g)
        if g > a.max_gap:
            err.append(f"id {i}: junction gap {g:.0f} m to downstream {d}")
    if a.base:
        for f in FILES:
            b = git_json(a.base, f)
            if [x["properties"]["id"] for x in b["features"]] != [x["properties"]["id"] for x in geo[f]["features"]]:
                err.append(f"{f}: ids/order changed vs {a.base}")
            if any(x["properties"] != y["properties"] for x, y in zip(b["features"], geo[f]["features"])):
                err.append(f"{f}: properties changed vs {a.base}")
        B = git_json(a.base, GZ)
        if [s["id"] for s in B["segments"]] != [s["id"] for s in D["segments"]]:
            err.append("gz: ids/order changed")
        for s0, s1 in zip(B["segments"], D["segments"]):
            for k in s0:
                if k != "coords_display" and s0[k] != s1.get(k):
                    err.append(f"gz id {s0['id']}: field {k} changed")
    gaps.sort()
    if gaps:
        print(f"Judean segments {len(jud)}; junctions {len(gaps)}; gap median {gaps[len(gaps)//2]:.1f} m, max {gaps[-1]:.1f} m")
    for e in err[:50]:
        print("FAIL", e)
    if err:
        print(f"FAIL {len(err)} problems")
        sys.exit(1)
    print("ok judean display geometry")


if __name__ == "__main__":
    main()
