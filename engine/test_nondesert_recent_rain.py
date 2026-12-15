"""Unit tests for the north/center recent-rain window (engine/nondesert.py). No network; uses the repo's model and catchments."""
import importlib, os, sys, unittest
import numpy as np
import pandas as pd
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))


def _load(env=None):
    old = os.environ.get('ND_RECENT_RAIN')
    if env is None:
        os.environ.pop('ND_RECENT_RAIN', None)
    else:
        os.environ['ND_RECENT_RAIN'] = env
    try:
        import nondesert
        return importlib.reload(nondesert)
    finally:
        if old is None:
            os.environ.pop('ND_RECENT_RAIN', None)
        else:
            os.environ['ND_RECENT_RAIN'] = old


def _grid(now, rain_end_h_ago, mm_per_h=6.0, hours=6):
    import flood_engine as fe
    t = pd.date_range(now - pd.Timedelta(days=31), now + pd.Timedelta(hours=72), freq='1h')
    R = np.zeros((len(t), len(fe.LAT), len(fe.LON)), dtype='float32')
    end = now - pd.Timedelta(hours=rain_end_h_ago)
    m = (t > end - pd.Timedelta(hours=hours)) & (t <= end)
    R[m] = mm_per_h
    return fe.Grid(t, R, 1, 'synthetic')


class RecentRain(unittest.TestCase):
    NOW = pd.Timestamp('2026-12-10 03:00')

    def test_window_hours(self):
        nd = _load()
        self.assertEqual(nd.recent_window_h({'tt_med_s': 0}), 6)
        self.assertEqual(nd.recent_window_h({'tt_med_s': 4.8 * 3600}), 11)
        self.assertEqual(nd.recent_window_h({'tt_med_s': 30 * 3600}), 12)
        self.assertEqual(nd.recent_window_h({}), 6)

    def test_rain_just_ended_keeps_risk(self):
        g = _grid(self.NOW, rain_end_h_ago=1)
        old, _ = _load('0').score_basins(g, self.NOW)
        new, _ = _load().score_basins(g, self.NOW)
        self.assertEqual(sum(b['alert'] for b in old.values()), 0)
        self.assertTrue(all(b['p'] == 0 for b in old.values()))
        self.assertGreater(sum(b['alert'] for b in new.values()), 0)
        self.assertTrue(any(b['recent'] for b in new.values()))

    def test_risk_ends_after_window(self):
        g = _grid(self.NOW, rain_end_h_ago=13)
        new, _ = _load().score_basins(g, self.NOW)
        self.assertTrue(all(b['p'] == 0 for b in new.values()))

    def test_forecast_rain_unchanged(self):
        g = _grid(self.NOW, rain_end_h_ago=-10)
        old, _ = _load('0').score_basins(g, self.NOW)
        new, _ = _load().score_basins(g, self.NOW)
        for sid in old:
            self.assertGreaterEqual(new[sid]['p'], old[sid]['p'])


if __name__ == '__main__':
    unittest.main()
