#!/usr/bin/env python3
"""radar_coverage.json is built only from visibility class, never from rain or beam fields."""
import json, os, sys, tempfile, unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_radar_coverage as b

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _write(dirpath, name, text):
    p = os.path.join(dirpath, name)
    with open(p, 'w', encoding='utf-8') as f:
        f.write(text)
    return p


class T(unittest.TestCase):
    def test_class_to_wm(self):
        csv = "seg,cls\n10,good\n11,weak\n12,blind\n"
        with tempfile.TemporaryDirectory() as d:
            src = _write(d, 'vis.csv', csv)
            vis = b.load_visibility(src)
        self.assertEqual(vis, {10: 'good', 11: 'weak', 12: 'blind'})
        payload = b.build(vis, n=20, vp=['VP19'], updated='2026-12-03T18:00:00Z')
        self.assertEqual(payload['schema'], 'radar_coverage.v1')
        self.assertEqual(payload['wm'][10], 0)
        self.assertEqual(payload['wm'][11], 1)
        self.assertEqual(payload['wm'][12], 1)
        self.assertTrue(all(x is None for i, x in enumerate(payload['wm']) if i not in (10, 11, 12)))
        self.assertEqual(payload['vp'], ['VP19'])
        self.assertEqual(set(payload), {'schema', 'updated', 'wm', 'vp'})

    def test_strips_internal_columns(self):
        csv = "seg,cls,d_km,agl_km,valid_frac,rain_mm\n9317,good,82.16,0.155,1,12.5\n9318,good,82.77,0.155,1,4\n7766,weak,127.5,1.8,1,0\n"
        with tempfile.TemporaryDirectory() as d:
            src = _write(d, 'vis.csv', csv)
            dst = os.path.join(d, 'out.json')
            payload = b.build(b.load_visibility(src), n=10000, vp=[], updated='2026-12-03T18:00:00Z')
            with open(dst, 'w', encoding='utf-8') as f:
                json.dump(payload, f)
            with open(dst, encoding='utf-8') as f:
                raw = f.read()
            for bad in ('82.16', '0.155', 'agl', 'd_km', '12.5', 'rain', 'valid_frac', 'mm'):
                self.assertNotIn(bad, raw)
            self.assertEqual(payload['wm'][9317], 0)
            self.assertEqual(payload['wm'][9318], 0)
            self.assertEqual(payload['wm'][7766], 1)

    def test_summarize_and_cli_keeps_vp(self):
        old = {'schema': 'radar_coverage.v1', 'updated': 'x', 'wm': [None, 1, 0, 1], 'vp': ['VP19', 'VP20']}
        with tempfile.TemporaryDirectory() as d:
            vis = _write(d, 'vis.csv', 'seg,cls\n1,good\n2,weak\n')
            existing = _write(d, 'old.json', json.dumps(old))
            out = os.path.join(d, 'new.json')
            b.main(['--visibility', vis, '--existing', existing, '--out', out, '--n', '4',
                    '--updated', '2026-12-03T18:00:00Z'])
            with open(out, encoding='utf-8') as f:
                J = json.load(f)
            self.assertEqual(J['vp'], ['VP19', 'VP20'])
            self.assertEqual(J['wm'], [None, 0, 1, None])
            nchg, counts = b.summarize(old['wm'], J['wm'])
            self.assertEqual(nchg, 3)
            self.assertEqual(counts, {'1->0': 1, '0->1': 1, '1->null': 1})

    def test_rejects_unknown_class(self):
        with tempfile.TemporaryDirectory() as d:
            src = _write(d, 'vis.csv', 'seg,cls\n1,maybe\n')
            with self.assertRaises(ValueError):
                b.load_visibility(src)

    def test_published_file_matches_calibrated_rule(self):
        """Golden checks on the committed site file (booleans only; no visibility internals)."""
        path = os.path.join(ROOT, 'site/data/radar_coverage.json')
        with open(path, encoding='utf-8') as f:
            J = json.load(f)
        self.assertEqual(set(J), {'schema', 'updated', 'wm', 'vp'})
        self.assertEqual(J['schema'], 'radar_coverage.v1')
        self.assertEqual(len(J['wm']), 10821)
        self.assertEqual(J['wm'][9317], 0)
        self.assertEqual(J['wm'][9318], 0)
        self.assertEqual(sum(1 for x in J['wm'] if x == 0), 1818)
        self.assertEqual(sum(1 for x in J['wm'] if x == 1), 5514)
        self.assertEqual(sum(1 for x in J['wm'] if x is None), 3489)
        self.assertEqual(J['vp'], ['VP15', 'VP17', 'VP18', 'VP19', 'VP20', 'VP21', 'VP22',
                                  'VP23', 'VP24', 'VP25', 'VP26', 'VP30', 'VP33', 'VP34', 'VP36'])
        with open(path, encoding='utf-8') as f:
            raw = f.read().lower()
        for bad in ('agl', 'd_km', 'rain', 'mm', 'dbz', 'grid', 'beam'):
            self.assertNotIn(bad, raw)


if __name__ == '__main__':
    unittest.main()
