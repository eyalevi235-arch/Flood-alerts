"""Unit tests for the north/center sub-region alert thresholds (engine/nondesert.py). No network; uses only model/*.json."""
import importlib, json, os, sys, unittest
import numpy as np
import pandas as pd
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _load(env=None):
    old = os.environ.get('ND_SUBREGION_THR')
    if env is None:
        os.environ.pop('ND_SUBREGION_THR', None)
    else:
        os.environ['ND_SUBREGION_THR'] = env
    try:
        import nondesert
        return importlib.reload(nondesert)
    finally:
        if old is None:
            os.environ.pop('ND_SUBREGION_THR', None)
        else:
            os.environ['ND_SUBREGION_THR'] = old


class SubregionThr(unittest.TestCase):
    def test_thresholds_file(self):
        j = json.load(open(f'{ROOT}/model/nondesert_alert_thr.json'))
        self.assertEqual(j['thr'], {'ne': 0.25, 'center': 0.3})
        nd = _load()
        self.assertTrue(nd.SUBREGION_THR)
        self.assertEqual((nd.alert_thr_for('ne'), nd.alert_thr_for('center')), (0.25, 0.3))
        self.assertEqual(nd.alert_thr_for(None), 0.3)

    def test_subregion_of_basin_ids(self):
        nd = _load()
        for sid in ('1102', '2105', '3101', '4110', '5110', '7105', '8112', '30105', '31164', '34130', '36106', '38105', '43130', '48140', 900037, 900092, 900128, 900141, 990001, 990003):
            self.assertEqual(nd.subregion(sid), 'ne', sid)
        for sid in ('10101', '12140', '13134', '14120', '15120', '17164', '18180', '19185', '21105', '50103', 900008, 900079, 900130, 900140, 900162, 900171, 900174, None, 'x', ''):
            self.assertEqual(nd.subregion(sid), 'center', sid)

    def test_every_published_basin_has_a_region(self):
        nd = _load()
        cat = json.load(open(f'{ROOT}/data/catchments_nondesert.json'))['basins']
        subs = [nd.subregion(s) for s in cat]
        self.assertEqual(set(subs), {'ne', 'center'})
        self.assertGreater(subs.count('ne'), 20)

    def test_alert_rule(self):
        nd = _load()
        self.assertTrue(nd.is_alert(0.26, 0.05, False, 'ne'))
        self.assertFalse(nd.is_alert(0.26, 0.20, False, 'center'))      # raw above the legacy threshold, p below 0.3
        self.assertTrue(nd.is_alert(0.30, 0.01, False, 'center'))
        self.assertFalse(nd.is_alert(0.2494, 0.9, False, 'ne'))
        self.assertFalse(nd.is_alert(0.9, 0.9, True, 'ne'))             # dry gate
        self.assertTrue(nd.is_alert(0.2496, 0.0, False, 'ne'))          # rounds to 0.25 like the published p

    def test_raw_equivalents_match_the_sweep(self):
        nd = _load()
        a, b = nd.FLOW['platt_a'], nd.FLOW['platt_b']
        inv = lambda q: 1 / (1 + np.exp(-((np.log(q / (1 - q)) - b) / a)))
        self.assertAlmostEqual(inv(0.25), 0.0978, places=3)
        self.assertAlmostEqual(inv(0.3), 0.1332, places=3)
        self.assertAlmostEqual(float(nd._platt(0.1332, a, b)), 0.3, places=2)

    def test_kill_switch_restores_legacy(self):
        nd = _load('0')
        try:
            self.assertFalse(nd.SUBREGION_THR)
            self.assertEqual((nd.alert_thr_for('ne'), nd.alert_thr_for('center')), (0.3, 0.3))
            self.assertTrue(nd.is_alert(0.2, nd.FLOW_THR + 0.001, False, 'ne'))   # legacy: raw rule
            self.assertFalse(nd.is_alert(0.5, nd.FLOW_THR - 0.001, False, 'ne'))
            self.assertAlmostEqual(nd.FLOW_THR, 0.1934, places=4)
        finally:
            _load()

    def test_outputs_carry_sub_and_thr(self):
        nd = _load()
        now = pd.Timestamp('2026-12-02 08:00')
        basins = {'8112': dict(sid='8112', name='a', station='s', perennial=False, lat=32.6, lon=35.2, p=0.27, p_raw=0.1, p_sig=0.1, alert=True, strong=False, sub='ne', thr=0.25, rain=10, max24=9, peak=now),
                  '17164': dict(sid='17164', name='b', station='s', perennial=True, lat=32.0, lon=34.8, p=0.27, p_raw=0.1, p_sig=0.1, alert=False, strong=False, sub='center', thr=0.3, rain=10, max24=9, peak=now)}
        segs = [dict(id=0, prob=0.27, rain=1, lead=None, eta=None, strong=False, tt_p10_s=0, tt_med_s=0, sub='ne'),
                dict(id=2, prob=0.27, rain=1, lead=None, eta=None, strong=False, tt_p10_s=0, tt_med_s=0, sub='center')]
        geo, compact = nd.write_outputs(dict(basins=basins, segments=segs, topo={}), '2026-12-02 10:00', now)
        self.assertEqual([f['properties']['sub'] for f in geo['features']], ['ne', 'center'])
        self.assertEqual([f['properties']['thr'] for f in geo['features']], [0.25, 0.3])
        self.assertEqual(compact['sub'], [1, None, 0])     # id 1 is a gap
        self.assertEqual(len(compact['sub']), len(compact['p']))


if __name__ == '__main__':
    unittest.main()
