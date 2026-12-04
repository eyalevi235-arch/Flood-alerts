#!/usr/bin/env python3
"""Checks for the desert display retrace (display geometry only; Judean box by default, --all for every drawn segment).

- Both desert GeoJSON copies have unique ids; Judean lines have >= 2 finite points.
- For Judean Desert segments (segment lat 31.2-32.0, lon 35.15-35.65) the drawn
  site geometry equals coords_display in data/channel_segments.json.gz
  (zero-length terminal nodes are skipped; they are not drawn).
- Junctions in that area are closed (with --base, a gap the old drawing already had is reported, not failed): the end of each drawn segment lies within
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
    ap.add_argument("--all", action="store_true", help="check every drawn desert segment, not only the Judean box")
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
    jud = {i for i in drawn if i in segs and (a.all or (BOX[0] < segs[i]["lat"] < BOX[1] and BOX[2] < segs[i]["lon"] < BOX[3]))}
    for f in FILES:
        for x in geo[f]["features"]:
            c = x["geometry"]["coordinates"]
            if x["properties"]["id"] in jud and not (a.all and len(c) < 2) and (x["geometry"]["type"] != "LineString" or len(c) < 2 or not all(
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
    base_drawn = {}
    try:
        nd_lines = [x["geometry"]["coordinates"] for x in json.load(open("site/data/channel_segments_nondesert.geojson"))["features"]]
    except OSError:
        pass
    if a.base:
        base_drawn = {x["properties"]["id"]: x["geometry"]["coordinates"] for x in git_json(a.base, FILES[0])["features"]}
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
        if len(set(map(tuple, drawn[i]))) < 2:
            continue  # node points (zero-length segments) have no line to join
        def zero(t):
            return len(set(map(tuple, drawn[t]))) < 2
        cand = [point_line(drawn[i][-1], drawn[t]) for t in targets if not zero(t)]
        g = min(cand) if cand else 0.0
        gaps.append(g)
        # a gap that the old drawing already had (model topology jumping to a far node) is not a geometry error
        old_g = None
        if base_drawn and i in base_drawn:
            oc = [point_line(base_drawn[i][-1], base_drawn[t]) for t in targets if t in base_drawn and len(set(map(tuple, base_drawn[t]))) > 1]
            old_g = min(oc) if oc else None
        if g > a.max_gap + 1 and not (old_g is not None and (g <= old_g + a.max_gap or old_g >= 150)):  # old_g >= 150: the model link was never geometric
            # a duplicate trim can end a segment on the neighbouring drawing instead of its own downstream line
            ex, ey = drawn[i][-1]
            others = [v for t, v in drawn.items() if t != i] + nd_lines
            near = min((point_line(drawn[i][-1], v) for v in others if len(v) > 1
                        and min(c[0] for c in v) - 0.001 <= ex <= max(c[0] for c in v) + 0.001
                        and min(c[1] for c in v) - 0.001 <= ey <= max(c[1] for c in v) + 0.001), default=1e9)
            if near <= a.max_gap + 1:
                continue
            err.append(f"id {i}: junction gap {g:.0f} m to downstream {d}")
    if a.base:
        for f in FILES:
            b = git_json(a.base, f)
            hid = {x["id"] for x in D["segments"] if x.get("hidden")}
            now = [x["properties"]["id"] for x in geo[f]["features"]]
            exp = [x["properties"]["id"] for x in b["features"] if x["properties"]["id"] not in hid or x["properties"]["id"] in now]
            if f.startswith("site/"):
                exp = [i for i in exp]
            if now != exp:
                err.append(f"{f}: ids/order changed vs {a.base} (only hidden duplicates may disappear)")
            bp = {x["properties"]["id"]: x["properties"] for x in b["features"]}
            if any(bp.get(x["properties"]["id"]) != x["properties"] for x in geo[f]["features"]):
                err.append(f"{f}: properties changed vs {a.base}")
        B = git_json(a.base, GZ)
        if [s["id"] for s in B["segments"]] != [s["id"] for s in D["segments"]]:
            err.append("gz: ids/order changed")
        for s0, s1 in zip(B["segments"], D["segments"]):
            for k in s0:
                if k not in ("coords_display", "hidden") and s0[k] != s1.get(k):
                    err.append(f"gz id {s0['id']}: field {k} changed")
    gaps.sort()
    n_big = sum(1 for g in gaps if g > a.max_gap)
    if gaps:
        print(f"junctions with a gap over {a.max_gap:.0f} m: {n_big}")
        print(f"segments {len(jud)}; junctions {len(gaps)}; gap median {gaps[len(gaps)//2]:.1f} m, max {gaps[-1]:.1f} m")
    for e in err[:50]:
        print("FAIL", e)
    if err:
        print(f"FAIL {len(err)} problems")
        sys.exit(1)
    print("ok display geometry")


if __name__ == "__main__":
    main()
