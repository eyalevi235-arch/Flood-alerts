#!/usr/bin/env python3
"""Synthetic tests for tools/segment_radar_flag.py. No IMS or live radar data."""
import json, os, sys, tempfile, unittest
from datetime import datetime
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import segment_radar_flag as srf

NOW = '2026-12-02T08:00:00'
HOURS = [f'2026-12-02 {h:02d}:00:00' for h in range(3, 9)]  # 6 consecutive end-hours


def grid(mm, coverage=None, issued='2026-12-02T07:55:00', latest='2026-12-02T07:50:00', hours=None, valid=None):
    valid = valid or [[0, 0], [0, 1], [1, 0]]
    n = len(valid)
    hours = hours or HOURS
    if coverage is None:
        coverage = [1.0] * len(hours)
    # mm: either (nh, nvalid) or a dict hour-index -> list
    if isinstance(mm, dict):
        rows = [mm.get(i, [0.0] * n) for i in range(len(hours))]
    else:
        rows = mm
    return {
        'issued_utc': issued,
        'latest_frame_utc': latest,
        'hours_utc': hours,
        'coverage': coverage,
        'grid': {'lat': [31.0, 31.1], 'lon': [35.0, 35.1], 'res': 0.1},
        'valid': valid,
        'mm': rows,
        'bias': 'regional_3h',
    }


def segs_from(items):
    return [(i, cells) for i, cells in items]


class FlagTests(unittest.TestCase):
    def test_true_false_and_null_coverage(self):
        # 6h totals: cell (0,0)=12, (0,1)=1, (1,0) valid but unused.
        mm = [[2, 0.1, 0], [2, 0.2, 0], [2, 0.2, 0], [2, 0.2, 0], [2, 0.2, 0], [2, 0.1, 0]]
        G = grid(mm)
        desert = segs_from([
            (0, [(0, 0, 1.0)]),          # 12 mm -> True
            (1, [(0, 1, 1.0)]),          # 1 mm -> False
            (2, [(9, 9, 1.0)]),          # not in valid -> None
        ])
        J = srf.build(G, desert, [], now=NOW, desert_len=4, nd_len=0)
        self.assertTrue(J['ok'])
        self.assertEqual(J['reason'], 'ok')
        self.assertEqual(J['desert'][0], True)
        self.assertEqual(J['desert'][1], False)
        self.assertIsNone(J['desert'][2])
        self.assertIsNone(J['desert'][3])  # unused id
        self.assertEqual(J['schema'], 1)
        self.assertEqual(srf.validate_public(J), [])

    def test_weighted_mix_and_threshold_edge(self):
        # Exactly 10 mm on a single cell, and a 50/50 mix of 10 and 0 -> 5 mm -> False.
        mm = [[10 / 6] * 3 for _ in range(6)]
        # make cell 1 zero
        for row in mm:
            row[1] = 0.0
        G = grid(mm)
        desert = segs_from([
            (0, [(0, 0, 1.0)]),
            (1, [(0, 0, 0.5), (0, 1, 0.5)]),
        ])
        J = srf.build(G, desert, [], now=NOW)
        self.assertEqual(J['desert'][0], True)
        self.assertEqual(J['desert'][1], False)

    def test_stale_grid_all_null(self):
        G = grid([[1, 1, 1]] * 6, issued='2026-12-02T06:00:00', latest='2026-12-02T06:00:00')
        desert = segs_from([(0, [(0, 0, 1.0)])])
        J = srf.build(G, desert, [], now=NOW)
        self.assertFalse(J['ok'])
        self.assertEqual(J['reason'], 'radar_grid_stale')
        self.assertTrue(all(x is None for x in J['desert']))

    def test_coverage_gaps(self):
        G = grid([[2, 2, 2]] * 6, coverage=[0.2] * 6)
        desert = segs_from([(0, [(0, 0, 1.0)])])
        J = srf.build(G, desert, [], now=NOW)
        self.assertFalse(J['ok'])
        self.assertEqual(J['reason'], 'radar_gaps')
        self.assertTrue(all(x is None for x in J['desert']))

    def test_public_file_has_no_rain_tokens_or_mm(self):
        mm = [[2, 0, 0]] * 6
        G = grid(mm)
        desert = segs_from([(0, [(0, 0, 1.0)])])
        nd = segs_from([(0, [(0, 1, 1.0)])])
        J = srf.build(G, desert, nd, now=NOW)
        raw = json.dumps(J, ensure_ascii=False)
        self.assertIsNone(srf.FORBID.search(raw))
        self.assertNotRegex(raw, r'מ"מ|מ״מ|\bmm\b')
        self.assertNotIn('10', raw)  # threshold must stay internal
        self.assertNotIn('rain', raw.lower())
        err = srf.validate_public(J)
        self.assertEqual(err, [])

    def test_validate_rejects_rain_key_and_numeric_flags(self):
        bad = dict(schema=1, issued_utc='x', radar_latest_frame_utc=None, ok=True, reason='ok',
                   desert=[True], nondesert=[], rain_mm=[1.2])
        err = srf.validate_public(bad)
        self.assertTrue(any('not allowed' in e or 'forbidden' in e for e in err))
        bad2 = dict(schema=1, issued_utc='x', radar_latest_frame_utc=None, ok=True, reason='ok',
                    desert=[12.0], nondesert=[])
        err2 = srf.validate_public(bad2)
        self.assertTrue(any('booleans' in e for e in err2))

    def test_last_hour_burst_flags_true_even_if_6h_below(self):
        # 6h totals 6 and 2; only the 6 mm last-hour burst should flag.
        mm = [[0, 0, 0]] * 5 + [[6, 2, 0]]
        G = grid(mm)
        desert = segs_from([
            (0, [(0, 0, 1.0)]),
            (1, [(0, 1, 1.0)]),
        ])
        J = srf.build(G, desert, [], now=NOW)
        self.assertTrue(J['ok'])
        self.assertEqual(J['desert'][0], True)
        self.assertEqual(J['desert'][1], False)

    def test_completed_hour_burst_while_current_hour_is_light(self):
        # Previous hour 6 mm, current partial hour 0.4 mm, 6h = 6.4 < 10 -> True.
        mm = [[0, 0, 0]] * 4 + [[6, 0, 0], [0.4, 0, 0]]
        G = grid(mm)
        desert = segs_from([(0, [(0, 0, 1.0)])])
        J = srf.build(G, desert, [], now=NOW)
        self.assertEqual(J['desert'][0], True)

    def test_cli_roundtrip(self,):
        with tempfile.TemporaryDirectory() as d:
            G = grid([[2, 0, 0]] * 6)
            desert = {'segments': [{'id': 0, 'cells': [[0, 0, 1.0]]}, {'id': 1, 'cells': [[0, 1, 1.0]]}]}
            nd = {'segments': []}
            gp, dp, npth, out = [os.path.join(d, n) for n in ('grid.json', 'd.json', 'n.json', 'out.json')]
            json.dump(G, open(gp, 'w'))
            json.dump(desert, open(dp, 'w'))
            json.dump(nd, open(npth, 'w'))
            rc = srf.main(['--grid', gp, '--segments-desert', dp, '--segments-nondesert', npth, '--out', out, '--now', NOW])
            self.assertEqual(rc, 0)
            J = json.load(open(out))
            self.assertEqual(J['desert'][0], True)
            self.assertEqual(J['desert'][1], False)
            self.assertEqual(srf.validate_public(J), [])


if __name__ == '__main__':
    unittest.main()
