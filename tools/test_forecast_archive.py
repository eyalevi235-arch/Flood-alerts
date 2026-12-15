#!/usr/bin/env python3
"""Offline tests for tools/archive_forecast.py and tools/read_forecast_archive.py (no network)."""
import json, os, shutil, subprocess, sys, tempfile, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import archive_forecast as af  # noqa: E402
import read_forecast_archive as rf  # noqa: E402


def write_site(site, p=0.5, now='2026-12-15T10:00:14+00:00'):
    d = os.path.join(site, 'data')
    os.makedirs(d, exist_ok=True)
    json.dump({'v': 1, 'issued': '2026-12-15 12:00', 't0': 1, 'p': [p, None, 0.1], 'lead': [2.0, None, None],
               'em': [120, -1, -1], 'from_radar': [1, None, 0], 'radar_up': [0, None, 0]}, open(os.path.join(d, 'segment_risk.json'), 'w'))
    json.dump({'v': 1, 'issued': '2026-12-15 12:00', 'p': [0.3, 0.0], 'lead': [5, None], 'em': [300, -1], 'strong': [1, 0]},
              open(os.path.join(d, 'segment_risk_nondesert.json'), 'w'))
    json.dump({'schema': 1, 'issued_utc': 'x', 'desert': [True, None, False], 'nondesert': [False, False]}, open(os.path.join(d, 'segment_radar.json'), 'w'))
    json.dump({'schema': 'eta.v1', 'mode': 'live', 'seg': {'eta_m': [30, -1, -1], 'st': [1, 0, 0], 'use': [1, 0, 0]}, 'vp': []},
              open(os.path.join(d, 'eta_latest.json'), 'w'))
    json.dump({'schema': 'flowing_now.v1', 'updated': now, 'ttl_h': 6, 'items': []}, open(os.path.join(d, 'flowing_now.json'), 'w'))
    json.dump({'now': now, 'subscribe_url': 'https://example.invalid/SECRET', 'vapid_public': 'PUB', 'desert_alert_thr': 0.086},
              open(os.path.join(d, 'config.json'), 'w'))


class ArchiveTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.site = os.path.join(self.tmp, 'site')
        self.adir = os.path.join(self.tmp, 'arch')
        self.repo = os.path.join(self.tmp, 'repo')
        os.makedirs(self.repo)
        subprocess.run(['git', 'init', '-q', self.repo], check=True)

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def test_snapshot_allowlist_and_no_config_secrets(self):
        write_site(self.site)
        snap, t = af.build_snapshot(self.site)
        self.assertEqual(snap['desert']['p'], [0.5, None, 0.1])
        self.assertEqual(snap['radar_flag']['desert'], [True, None, False])
        raw = json.dumps(snap)
        self.assertNotIn('SECRET', raw)
        self.assertNotIn('vapid', raw)

    def test_store_dup_and_read(self):
        write_site(self.site)
        st, rel = af.archive(self.site, self.adir, self.repo)
        self.assertEqual(st, 'stored')
        write_site(self.site, now='2026-12-15T10:30:00+00:00')
        st, rel2 = af.archive(self.site, self.adir, self.repo)
        self.assertEqual(st, 'dup')
        self.assertTrue(rel2.endswith('.xz'))
        self.assertEqual(af.load_block(self.adir, '2026-12')[0].get('_dups'), ['2026-12-15T10:30:00Z'])
        write_site(self.site, p=0.9, now='2026-12-15T11:00:00+00:00')
        st, _ = af.archive(self.site, self.adir, self.repo)
        self.assertEqual(st, 'stored')
        es = rf.entries(self.adir)
        self.assertEqual(len(es), 3)
        e, snap = rf.at(self.adir, rf.parse_time('2026-12-15T10:45:00Z'))
        self.assertEqual(snap['desert']['p'][0], 0.5)
        self.assertEqual(e['t'].strftime('%H:%M'), '10:30')
        e, snap = rf.at(self.adir, rf.parse_time('2026-12-15T11:00:00Z'))
        self.assertEqual(rf.segment_view(snap, 'desert', 0)['p'], 0.9)
        self.assertEqual(rf.segment_view(snap, 'desert', 0)['radar_flag'], True)
        # exact round trip of every stored value
        for snp in rf.load_all(self.adir):
            self.assertEqual(snp['desert']['lead'], [2.0, None, None])
            self.assertEqual(snp['eta']['eta_m'], [30, -1, -1])
            self.assertEqual(snp['radar_flag']['desert'], [True, None, False])
        self.assertIsNone(rf.at(self.adir, rf.parse_time('2026-12-14T00:00:00Z'))[1])
        # Israel local time without zone
        self.assertEqual(rf.parse_time('2026-12-15 12:45', 'Asia/Jerusalem').strftime('%H:%M'), '10:45')

    def test_real_roundtrip_exact(self):
        import forecast_archive_codec as C
        import random
        rnd = random.Random(3)
        snaps = []
        for k in range(6):
            n = 40
            snaps.append({'schema': 'forecast_archive.v1', 'published_utc': f'2026-12-15T{k:02d}:00:00Z',
                'meta': {'desert_t0': 1797300000 + 3600 * k, 'nd_t0': 1797300000 + 3600 * k},
                'desert': {'p': [rnd.choice([None, 0.0, round(rnd.random(), 3)]) for _ in range(n)],
                           'em': [rnd.choice([-1, rnd.randint(0, 3000)]) for _ in range(n)],
                           'lead': [rnd.choice([None, round(rnd.uniform(-2, 47), 1)]) for _ in range(n)],
                           'from_radar': [rnd.choice([0, 1, None]) for _ in range(n)], 'radar_up': [0] * n,
                           'tp': list(range(n)), 'tm': [2 * i for i in range(n)]},
                'nondesert': {'p': [round(rnd.random(), 3) for _ in range(10)], 'em': [-1] * 10, 'lead': [None] * 10,
                              'strong': [0] * 10, 'sub': [0] * 10, 'from_radar': [0] * 10, 'p_orig': [0.5] * 10,
                              'tp': [1] * 10, 'tm': [2] * 10},
                'radar_flag': {'desert': [rnd.choice([True, False, None]) for _ in range(n)], 'nondesert': [False] * 10},
                'eta': {'eta_m': [-1] * n, 'st': [0] * n, 'use': [0] * n}, 'eta_vp': [], 'flowing_now': [], 'alerts': [],
                'duration': {'desert': {'dur': [None] * n, 'cat': [None] * n}, 'nondesert': None}})
        dec = C.decode_block(C.encode_block(snaps, os.path.dirname(HERE)), os.path.dirname(HERE))
        self.assertEqual(len(dec), len(snaps))
        for a, b in zip(snaps, dec):
            for key in ('published_utc', 'meta', 'desert', 'nondesert', 'radar_flag', 'eta'):
                self.assertEqual(a[key], b[key], key)


if __name__ == '__main__':
    unittest.main()
