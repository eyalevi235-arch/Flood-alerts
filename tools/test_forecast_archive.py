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
        self.assertTrue(rel2.endswith('.dup'))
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
        self.assertIsNone(rf.at(self.adir, rf.parse_time('2026-12-14T00:00:00Z'))[1])
        # Israel local time without zone
        self.assertEqual(rf.parse_time('2026-12-15 12:45', 'Asia/Jerusalem').strftime('%H:%M'), '10:45')


if __name__ == '__main__':
    unittest.main()
