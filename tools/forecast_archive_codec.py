#!/usr/bin/env python3
"""Compact codec for the published-forecast archive (forecast_archive.block.v2).

A block holds all snapshots of one UTC month:
  header (JSON): schema, column names/lengths, static arrays {name: {len, sha}}, and one record per
                 published deploy (publish time, meta, alerts, flowing_now, eta viewpoints, run).
  body:          for every dynamic column, the per-segment time series (value at snapshot 1, 2, ...),
                 segments visited in a fixed basin order derived from the repo's segment tables;
                 then the static arrays (tp, tm, nondesert sub / from_radar), stored once per content.
  whole block:   lzma (xz) compressed.

Values are stored exactly as published: p with its 3 decimals (as integer thousandths), lead with
its 0.1 h, em in minutes. em is stored as an absolute minute (t0 + em) so the hourly clock shift is
not a change. Nothing is quantized or dropped.

The basin order is only a storage permutation; if the segment tables change, blocks record the sha of
the order they used and decoding falls back to plain id order when the sha does not match.
"""
from __future__ import annotations

import gzip, hashlib, json, lzma, os

SCHEMA = 'forecast_archive.block.v2'
XZ = dict(preset=9 | lzma.PRESET_EXTREME)

# dynamic columns: (snapshot path, key)
DYN = [
    ('desert', 'p'), ('desert', 'em'), ('desert', 'lead'), ('desert', 'from_radar'), ('desert', 'radar_up'),
    ('nondesert', 'p'), ('nondesert', 'em'), ('nondesert', 'lead'), ('nondesert', 'strong'), ('nondesert', 'p_orig'),
    ('radar_flag', 'desert'), ('radar_flag', 'nondesert'),
    ('eta', 'eta_m'), ('eta', 'lo_m'), ('eta', 'hi_m'), ('eta', 'st'), ('eta', 'use'),
    ('dur_desert', 'dur'), ('dur_desert', 'cat'), ('dur_nondesert', 'dur'), ('dur_nondesert', 'cat'),
]
STATIC = [('desert', 'tp'), ('desert', 'tm'), ('nondesert', 'tp'), ('nondesert', 'tm'),
          ('nondesert', 'sub'), ('nondesert', 'from_radar')]
NULLS = {'p': -1, 'p_orig': -1, 'lead': -99999, 'em': -32768, 'from_radar': 255, 'radar_up': 255, 'strong': 255,
         'sub': 255, 'dur': -1, 'cat': 255, 'eta_m': -32768, 'lo_m': -32768, 'hi_m': -32768, 'st': 255, 'use': 255,
         'tp': -1, 'tm': -1}
SCALE = {'p': 1000, 'p_orig': 1000, 'lead': 10, 'dur': 10}
FLAG_KEYS = {'from_radar', 'radar_up', 'strong', 'sub', 'desert', 'nondesert'}


def cname(g, k):
    return f'{g}.{k}'


def region_of(g, k):
    if g in ('nondesert', 'dur_nondesert') or (g == 'radar_flag' and k == 'nondesert'):
        return 'nondesert'
    return 'desert'


def group(s, g):
    if g == 'dur_desert':
        return (s.get('duration') or {}).get('desert') or {}
    if g == 'dur_nondesert':
        return (s.get('duration') or {}).get('nondesert') or {}
    return s.get(g) or {}


def to_int(g, k, v):
    if v is None:
        return NULLS.get(k, 255 if g == 'radar_flag' else -1)
    if v is True:
        return 1
    if v is False:
        return 0
    return int(round(v * SCALE.get(k, 1)))


def from_int(g, k, x):
    nul = NULLS.get(k, 255 if g == 'radar_flag' else -1)
    if x == nul:
        return None
    if g == 'radar_flag':
        return bool(x)
    sc = SCALE.get(k, 1)
    return x / sc if sc != 1 else x


def t0_of(s, g, k):
    m = s.get('meta') or {}
    return m.get('nd_t0') if region_of(g, k) == 'nondesert' else m.get('desert_t0')


# ---------- varints ----------
def _zz(d):
    return (d << 1) if d >= 0 else ((-d) << 1) - 1


def _unzz(z):
    return (z >> 1) if z % 2 == 0 else -((z + 1) >> 1)


def _put(n, buf):
    while True:
        b = n & 0x7f
        n >>= 7
        if n:
            buf.append(b | 0x80)
        else:
            buf.append(b)
            return


class _Reader:
    def __init__(self, b):
        self.b = b
        self.i = 0

    def get(self):
        z = 0
        sh = 0
        while True:
            c = self.b[self.i]
            self.i += 1
            z |= (c & 0x7f) << sh
            sh += 7
            if not c & 0x80:
                return z

    def getz(self):
        return _unzz(self.get())


def enc_series_list(series):
    buf = bytearray()
    for ser in series:
        prev = None
        for v in ser:
            _put(_zz(v) if prev is None else _zz(v - prev) + 1 if v != prev else 0, buf)
            prev = v
    return bytes(buf)


def dec_series_list(b, n_series, T):
    r = _Reader(b)
    out = []
    for _ in range(n_series):
        ser = []
        prev = None
        for _t in range(T):
            if prev is None:
                v = r.getz()
            else:
                d = r.get()
                v = prev if d == 0 else prev + _unzz(d - 1)
            ser.append(v)
            prev = v
        out.append(ser)
    return out


# ---------- basin order ----------
def basin_orders(repo_root, n_de, n_nd):
    orders = {}
    for reg, p, n in (('desert', 'data/channel_segments.json.gz', n_de),
                      ('nondesert', 'data/channel_segments_nondesert.json.gz', n_nd)):
        ids = list(range(n))
        try:
            with gzip.open(os.path.join(repo_root, p), 'rt', encoding='utf-8') as fh:
                segs = json.load(fh)['segments']
            inf = {s['id']: s for s in segs}
            if reg == 'desert':
                ids = sorted(ids, key=lambda i: (str(inf.get(i, {}).get('basin')), i))
            else:
                ids = sorted(ids, key=lambda i: (str(inf.get(i, {}).get('basin')), inf.get(i, {}).get('area_km2') or 0, i))
        except Exception:
            pass
        orders[reg] = ids
    return orders


def order_sha(order):
    return hashlib.sha1(','.join(map(str, order)).encode()).hexdigest()[:12]


# ---------- encode / decode ----------
def _column(s, g, k):
    src = group(s, g)
    v = src.get(k) if isinstance(src, dict) else None
    return v if isinstance(v, list) else None


def _sha(o):
    return hashlib.sha256(json.dumps(o, separators=(',', ':'), sort_keys=True).encode()).hexdigest()


def content_hash(s):
    """Hash of published content, ignoring publish time and run metadata."""
    c = {k: v for k, v in s.items() if k != 'published_utc'}
    m = dict(c.get('meta') or {})
    m.pop('run', None)
    c['meta'] = m
    return _sha(c)


def encode_block(snaps, repo_root):
    snaps = sorted(snaps, key=lambda s: s['published_utc'])
    T = len(snaps)
    cols = {}
    lengths = {}
    for g, k in DYN + STATIC:
        vals = [_column(s, g, k) for s in snaps]
        n = max((len(v) for v in vals if v is not None), default=0)
        lengths[cname(g, k)] = n
        cols[(g, k)] = vals
    orders = basin_orders(repo_root, lengths['desert.p'], lengths['nondesert.p'])
    body = bytearray()
    dyn_names = []
    for g, k in DYN:
        n = lengths[cname(g, k)]
        dyn_names.append(cname(g, k))
        if n == 0:
            body += (0).to_bytes(4, 'little')
            continue
        reg = region_of(g, k)
        order = orders[reg] if len(orders[reg]) == n else list(range(n))
        ints = []
        for t, s in enumerate(snaps):
            v = cols[(g, k)][t]
            row = [to_int(g, k, v[i]) if v is not None and i < len(v) else to_int(g, k, None) for i in range(n)]
            if k == 'em':
                t0 = t0_of(s, g, k)
                if t0 is not None:
                    row = [x if x in (NULLS['em'], -1) else x + int(t0) // 60 for x in row]
            ints.append(row)
        series = [[ints[t][i] for t in range(T)] for i in order]
        b = enc_series_list(series)
        body += len(b).to_bytes(4, 'little') + b
    static_meta = {}
    for g, k in STATIC:
        # one stored copy per distinct content (normally exactly one)
        seen = []
        for v in cols[(g, k)]:
            if v is None:
                continue
            h = _sha(v)
            if h not in [x[0] for x in seen]:
                seen.append((h, v))
        static_meta[cname(g, k)] = []
        for h, v in seen:
            iv = [to_int(g, k, x) for x in v]
            reg = region_of(g, k)
            order = orders[reg] if len(orders[reg]) == len(iv) else list(range(len(iv)))
            buf = bytearray()
            prev = 0
            for i in order:
                _put(_zz(iv[i] - prev), buf)
                prev = iv[i]
            static_meta[cname(g, k)].append({'sha': h[:16], 'len': len(v)})
            body += len(buf).to_bytes(4, 'little') + bytes(buf)
    recs = []
    for s in snaps:
        rec = {'t': s['published_utc'], 'm': s.get('meta'), 'a': s.get('alerts'), 'f': s.get('flowing_now'),
               'v': s.get('eta_vp'), 'h': content_hash(s)[:16], 'st': {}}
        for g, k in STATIC:
            v = _column(s, g, k)
            rec['st'][cname(g, k)] = _sha(v)[:16] if v is not None else None
        if s.get('_dups'):
            rec['d'] = s['_dups']
        recs.append(rec)
    hdr = {'schema': SCHEMA, 'T': T, 'dyn': dyn_names, 'lens': lengths, 'static': static_meta,
           'order': {r: order_sha(o) for r, o in orders.items()}, 'recs': recs}
    hb = json.dumps(hdr, separators=(',', ':'), ensure_ascii=False).encode()
    raw = len(hb).to_bytes(4, 'little') + hb + bytes(body)
    return lzma.compress(raw, **XZ)


def decode_block(blob, repo_root):
    """Returns list of full snapshots (same structure as the v1 per-snapshot JSON)."""
    raw = lzma.decompress(blob)
    hl = int.from_bytes(raw[:4], 'little')
    hdr = json.loads(raw[4:4 + hl])
    if hdr.get('schema') != SCHEMA:
        raise ValueError('unknown block schema')
    pos = 4 + hl
    T = hdr['T']
    orders = basin_orders(repo_root, hdr['lens'].get('desert.p', 0), hdr['lens'].get('nondesert.p', 0))
    use_order = {r: order_sha(o) == hdr['order'].get(r) for r, o in orders.items()}
    chunks = []
    while pos < len(raw):
        L = int.from_bytes(raw[pos:pos + 4], 'little')
        pos += 4
        chunks.append(raw[pos:pos + L])
        pos += L
    ci = 0
    dyn = {}
    for name in hdr['dyn']:
        g, k = name.split('.')
        n = hdr['lens'][name]
        b = chunks[ci]
        ci += 1
        if n == 0:
            dyn[name] = None
            continue
        reg = region_of(g, k)
        order = orders[reg] if (use_order[reg] and len(orders[reg]) == n) else list(range(n))
        series = dec_series_list(b, n, T)
        colsT = [[None] * n for _ in range(T)]
        for j, i in enumerate(order):
            for t in range(T):
                colsT[t][i] = series[j][t]
        dyn[name] = colsT
    statics = {}
    for name, versions in hdr['static'].items():
        g, k = name.split('.')
        for vm in versions:
            b = chunks[ci]
            ci += 1
            n = vm['len']
            reg = region_of(g, k)
            order = orders[reg] if (use_order[reg] and len(orders[reg]) == n) else list(range(n))
            r = _Reader(b)
            iv = [0] * n
            prev = 0
            for i in order:
                prev += r.getz()
                iv[i] = prev
            statics[(name, vm['sha'])] = [from_int(g, k, x) for x in iv]
    out = []
    for t, rec in enumerate(hdr['recs']):
        s = {'schema': 'forecast_archive.v1', 'published_utc': rec['t'], 'meta': rec['m'],
             'desert': {}, 'nondesert': {}, 'radar_flag': {}, 'eta': {}, 'eta_vp': rec['v'],
             'flowing_now': rec['f'], 'alerts': rec['a'], 'duration': {'desert': None, 'nondesert': None}}
        for g, k in DYN:
            name = cname(g, k)
            colsT = dyn.get(name)
            if colsT is None:
                continue
            row = colsT[t]
            if k == 'em':
                t0 = t0_of(s, g, k)
                if t0 is not None:
                    row = [x if x in (NULLS['em'], -1) else x - int(t0) // 60 for x in row]
            vals = [from_int(g, k, x) for x in row]
            if g == 'dur_desert':
                s['duration']['desert'] = s['duration']['desert'] or {}
                s['duration']['desert'][k] = vals
            elif g == 'dur_nondesert':
                s['duration']['nondesert'] = s['duration']['nondesert'] or {}
                s['duration']['nondesert'][k] = vals
            elif g == 'eta':
                s['eta'][k] = vals
            else:
                s[g][k] = vals
        for g, k in STATIC:
            name = cname(g, k)
            sha = (rec.get('st') or {}).get(name)
            if sha is None:
                continue
            vals = statics.get((name, sha))
            if vals is not None:
                s[g][k] = list(vals)
        for g in ('desert', 'nondesert', 'radar_flag', 'eta'):
            if not s[g]:
                s[g] = None
        if rec.get('d'):
            s['_dups'] = rec['d']
        out.append(s)
    return out

