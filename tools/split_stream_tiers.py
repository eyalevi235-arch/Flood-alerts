#!/usr/bin/env python3
"""Split the display channel segments into zoom tiers by upstream area (properties.a, km2). Display only.

Tier 0: a >= 30 (shown from the opening view)
Tier 1: 8 <= a < 30 (from zoom 9)
Tier 2: a < 8 (from zoom 10)
Each extension (ext=1) goes to the tier of its source segment (src_seg).
Feature text is copied byte-for-byte from the source file; the original files stay unchanged (tap, editor, engine).
Also writes stream_tiers_index.json: per region, the tier of every segment id, so the page can find the tier of an
alerted or saved segment without downloading its geometry.
Run from the repo root: python3 tools/split_stream_tiers.py [--check]
"""
import json, sys, os
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
D = os.path.join(ROOT, 'site', 'data')
CUTS = (30.0, 8.0)
def tier(a):
    a = float(a or 0)
    return 0 if a >= CUTS[0] else 1 if a >= CUTS[1] else 2

def split_features(raw):
    i = raw.index('"features":[') + len('"features":[')
    head = raw[:i]
    feats, depth, start, instr, esc = [], 0, i, False, False
    j = i
    while j < len(raw):
        c = raw[j]
        if instr:
            if esc: esc = False
            elif c == '\\': esc = True
            elif c == '"': instr = False
        elif c == '"': instr = True
        elif c in '{[':
            if depth == 0: start = j
            depth += 1
        elif c in '}]':
            if depth == 0: break
            depth -= 1
            if depth == 0: feats.append(raw[start:j+1])
        j += 1
    tail = raw[j:]
    return head, feats, tail

def build(seg_file, ext_file, prefix):
    raw = open(os.path.join(D, seg_file), encoding='utf-8').read()
    head, feats, tail = split_features(raw)
    assert tail.startswith(']'), tail[:20]
    objs = [json.loads(f) for f in feats]
    area = {int(o['properties']['id']): float(o['properties'].get('a') or 0) for o in objs}
    out = {0: [], 1: [], 2: []}
    idx = {}
    for f, o in zip(feats, objs):
        t = tier(o['properties'].get('a'))
        out[t].append(f)
        idx[int(o['properties']['id'])] = t
    eraw = open(os.path.join(D, ext_file), encoding='utf-8').read()
    _, efeats, _ = split_features(eraw)
    for f in efeats:
        o = json.loads(f); p = o['properties']
        if int(p.get('ext') or 0) != 1: continue
        src = int(p['src_seg'])
        t = idx.get(src, tier(p.get('a')))
        out[t].append(f)
    files = {}
    for t in (0, 1, 2):
        files[f'{prefix}_t{t}.geojson'] = head + ','.join(out[t]) + tail
    n = max(idx) + 1
    arr = ''.join(str(idx.get(k, 2)) for k in range(n))
    return files, arr, [len(out[t]) for t in (0, 1, 2)]

def main():
    check = '--check' in sys.argv
    res = {}
    index = {'v': 1, 'cuts_km2': list(CUTS), 'note': 'tier digit per segment id (position = id): 0 = a>=30, 1 = 8<=a<30, 2 = a<8'}
    for seg, ext, prefix, key in [('channel_segments.geojson', 'channel_extensions_desert.geojson', 'channel_segments', 'desert'),
                                  ('channel_segments_nondesert.geojson', 'channel_extensions_nondesert.geojson', 'channel_segments_nondesert', 'north')]:
        files, arr, counts = build(seg, ext, prefix)
        index[key] = arr
        res.update(files)
        print(prefix, 'features per tier', counts)
    res['stream_tiers_index.json'] = json.dumps(index, separators=(',', ':'))
    bad = 0
    for name, txt in res.items():
        path = os.path.join(D, name)
        if check:
            cur = open(path, encoding='utf-8').read() if os.path.exists(path) else None
            if cur != txt: print('DIFF', name); bad += 1
        else:
            open(path, 'w', encoding='utf-8').write(txt)
    if check: sys.exit(1 if bad else 0)
main()
