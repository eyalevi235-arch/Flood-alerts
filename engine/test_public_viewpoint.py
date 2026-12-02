"""Published viewpoint files must not carry hydrometric station ids, event counts or station-derived series."""
import json, os, sys, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import run_job as rj

class T(unittest.TestCase):
    def test_strips_hydro_keys(self):
        d = dict(id='VP07', name_he='x', station='דרגה', station_sid=48125, station_km=2.9,
                 n_events=32, lag_from_rain_start_h=17, lag_from_peak_rain_h=7.5,
                 median_peak_m3s=4.4, lag_time_note='station lags', first_waves=[], current=None)
        out = rj.public_viewpoint(d)
        self.assertEqual(out['id'], 'VP07')
        self.assertEqual(out['name_he'], 'x')
        self.assertIsNone(out['current'])
        for k in rj.HYDRO_VP_KEYS:
            self.assertNotIn(k, out)

    def test_source_csv_and_committed_file(self):
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        import pandas as pd
        vp = pd.read_csv(os.path.join(root, 'data/viewpoints.csv'))
        self.assertFalse(set(rj.HYDRO_VP_KEYS) & set(vp.columns))
        with open(os.path.join(root, 'site/data/viewpoints.json'), encoding='utf-8') as f: V = json.load(f)
        keys = set().union(*(d.keys() for d in V))
        self.assertFalse(keys & rj.HYDRO_VP_KEYS, keys & rj.HYDRO_VP_KEYS)

if __name__ == '__main__':
    unittest.main()
