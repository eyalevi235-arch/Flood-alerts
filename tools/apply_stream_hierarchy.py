#!/usr/bin/env python3
"""Apply the stream hierarchy (docs/stream_hierarchy.csv) and the main-channel
renames (docs/stream_renames.csv) to the published channel segment files.

Labels only: it rewrites name_he (renames), name_source (renamed rows only) and
flows_into. Geometry, ids, areas, basins and every model field stay as they are.
Run it again after any regeneration of the segment files; it is idempotent.

  python3 tools/apply_stream_hierarchy.py            # dry run, prints counts
  python3 tools/apply_stream_hierarchy.py --write    # writes site/data files

The site title is "נחל X (יובל של Y)" where Y is flows_into (site/tap.js), so
flows_into must hold the true direct parent from the hierarchy table, and a
main stream that reaches the sea / Dead Sea / a terminal basin holds that water
body (no "יובל של" is shown for it).
"""
import argparse, collections, csv, json, math, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FILES = (('desert', 'site/data/channel_segments.geojson'),
         ('north', 'site/data/channel_segments_nondesert.geojson'))
NIQ = re.compile('[\u0591-\u05BD\u05BF-\u05C7]')  # niqqud/cantillation; keeps the maqaf (\u05BE)
GROUP_KM = 4.0


def clean(name):
    """Drop niqqud and stray spaces so one stream has one spelling."""
    if not name:
        return name
    return re.sub(r'\s+', ' ', NIQ.sub('', str(name))).strip()


def key(c):
    return (round(c[0], 4), round(c[1], 4))


def hav(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[1], a[0], b[1], b[0]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 12742 * math.asin(math.sqrt(min(1.0, h)))


def read_csv(path):
    with open(path, encoding='utf-8') as f:
        return list(csv.DictReader(f))


def downstream(feats):
    byid = {f['properties']['id']: f for f in feats}
    starts = collections.defaultdict(list)
    for f in feats:
        starts[key(f['geometry']['coordinates'][0])].append(f['properties']['id'])
    down = {}
    for f in feats:
        i = f['properties']['id']
        a = float(f['properties'].get('a') or 0)
        d = [j for j in starts.get(key(f['geometry']['coordinates'][-1]), []) if j != i]
        d2 = [j for j in d if float(byid[j]['properties'].get('a') or 0) >= a - 0.5]
        down[i] = (d2 or d or [None])[0]
    return byid, down


def name_groups(feats, byid, down):
    """Named segments grouped per physical stream: same name, same outlet chain
    or within GROUP_KM of each other."""
    def terminal(i):
        seen = set()
        while down[i] is not None and i not in seen:
            seen.add(i)
            i = down[i]
        return i
    comps = collections.defaultdict(list)
    for f in feats:
        n = f['properties'].get('name_he')
        if n:
            comps[(n, terminal(f['properties']['id']))].append(f['properties']['id'])
    comps = list(comps.items())
    pts = [[c for i in ids for c in byid[i]['geometry']['coordinates'][::4]] + [byid[i]['geometry']['coordinates'][-1] for i in ids] for _, ids in comps]
    parent = list(range(len(comps)))

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x
    byname = collections.defaultdict(list)
    for idx, ((n, _), _) in enumerate(comps):
        byname[n].append(idx)
    for n, idxs in byname.items():
        for a in range(len(idxs)):
            for b in range(a + 1, len(idxs)):
                i, j = idxs[a], idxs[b]
                if find(i) == find(j):
                    continue
                A = pts[i][::max(1, len(pts[i]) // 80)]
                B = pts[j][::max(1, len(pts[j]) // 80)]
                if min(hav(p, q) for p in A for q in B) < GROUP_KM:
                    parent[find(i)] = find(j)
    groups = collections.defaultdict(lambda: {'name': None, 'ids': [], 'pts': []})
    for idx, ((n, _), ids) in enumerate(comps):
        g = groups[find(idx)]
        g['name'] = n
        g['ids'] += ids
        g['pts'] += pts[idx]
    return list(groups.values())


def apply(write=False, verbose=True):
    renames = read_csv(os.path.join(ROOT, 'docs/stream_renames.csv'))
    hier = read_csv(os.path.join(ROOT, 'docs/stream_hierarchy.csv'))
    rows = collections.defaultdict(list)
    for r in hier:
        rows[(r['region'], r['stream'])].append(r)
    report = {}
    for region, rel in FILES:
        path = os.path.join(ROOT, rel)
        raw = open(path, encoding='utf-8').read()
        g = json.loads(raw)
        feats = g['features']
        before = {f['properties']['id']: (f['properties'].get('name_he'), f['properties'].get('flows_into')) for f in feats}
        # 1. spelling: one spelling per stream (niqqud dropped)
        for f in feats:
            p = f['properties']
            for k in ('name_he', 'flows_into', 'main_nahal'):
                if isinstance(p.get(k), str):
                    p[k] = clean(p[k])
        # 2. main-channel renames
        renamed_old = collections.defaultdict(set)
        n_ren = 0
        for r in renames:
            if r['region'] != region:
                continue
            lo = float(r['min_area'] or 0)
            hi = float(r['max_area']) if r.get('max_area') else float('inf')
            near = (float(r['near_lon']), float(r['near_lat'])) if r.get('near_lon') else None
            rad = float(r['radius_km'] or 0) if r.get('radius_km') else 0
            for f in feats:
                p = f['properties']
                if p.get('name_he') != r['old_name']:
                    continue
                a = float(p.get('a') or 0)
                if a < lo or a > hi:
                    continue
                if near and min(hav(c, near) for c in f['geometry']['coordinates']) > rad:
                    continue
                p['name_he'] = r['new_name']
                p['name_source'] = 'hierarchy_rename'
                renamed_old[r['old_name']].add(r['new_name'])
                n_ren += 1
        # 3. unnamed gaps inside a main channel: an unnamed segment whose largest
        #    inflow chain and whose downstream chain both reach the same named
        #    stream is that stream's channel, so it carries that name.
        byid, down = downstream(feats)
        ups = collections.defaultdict(list)
        for i, d in down.items():
            if d is not None:
                ups[d].append(i)
        n_gap = 0
        fill = {}
        for f in feats:
            p = f['properties']
            if p.get('name_he'):
                continue
            u = p['id']
            n = 0
            while u is not None and not byid[u]['properties'].get('name_he') and n < 300:
                ins = ups.get(u) or []
                u = max(ins, key=lambda x: float(byid[x]['properties'].get('a') or 0)) if ins else None
                n += 1
            if u is None:
                continue
            up_name = byid[u]['properties']['name_he']
            j = down[p['id']]
            n = 0
            while j is not None and not byid[j]['properties'].get('name_he') and n < 300:
                j = down[j]
                n += 1
            if j is None or byid[j]['properties']['name_he'] != up_name:
                continue
            fill[p['id']] = up_name
        for i, nm in fill.items():
            byid[i]['properties']['name_he'] = nm
            byid[i]['properties']['name_source'] = 'hierarchy_gapfill'
            n_gap += 1
        # 4. parents from the hierarchy table
        n_par = 0
        unmatched = []
        for grp in name_groups(feats, byid, down):
            cand = rows.get((region, grp['name']))
            if not cand:
                unmatched.append(grp['name'])
                continue
            if len(cand) > 1:
                P = grp['pts'][::max(1, len(grp['pts']) // 80)]
                cand = sorted(cand, key=lambda r: min(hav(p, (float(r['anchor_lon']), float(r['anchor_lat']))) for p in P))
            parent = cand[0]['parent'] or None
            for i in grp['ids']:
                byid[i]['properties']['flows_into'] = parent
        # 5. unnamed segments: parent is the first named stream downstream
        for f in feats:
            p = f['properties']
            if p.get('name_he'):
                continue
            j = down[p['id']]
            n = 0
            while j is not None and not byid[j]['properties'].get('name_he') and n < 500:
                j = down[j]
                n += 1
            if j is None:
                continue
            nm = byid[j]['properties']['name_he']
            fi = p.get('flows_into')
            if fi in renamed_old and nm in renamed_old[fi]:
                p['flows_into'] = nm
        changed_name = sum(1 for f in feats if before[f['properties']['id']][0] != f['properties'].get('name_he'))
        changed_fi = sum(1 for f in feats if before[f['properties']['id']][1] != f['properties'].get('flows_into'))
        report[region] = dict(renamed=changed_name, flows_into_changed=changed_fi, unmatched=sorted(set(unmatched)))
        if verbose:
            print(region, 'segments', len(feats), 'name changes', changed_name, 'flows_into changes', changed_fi, 'groups without a table row', len(set(unmatched)))
        if write:
            out = json.dumps(g, ensure_ascii=False, separators=(',', ':'))
            if raw.endswith('\n'):
                out += '\n'
            with open(path, 'w', encoding='utf-8') as fh:
                fh.write(out)
    return report


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--write', action='store_true')
    a = ap.parse_args()
    rep = apply(write=a.write)
    if not a.write:
        print('dry run; add --write to save')
