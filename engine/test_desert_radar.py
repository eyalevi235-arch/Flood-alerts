"""Unit tests for engine/desert_radar.py. No network, no repo data: synthetic arrays shaped like radar_live/latest.json."""
import copy, os, sys, unittest, datetime as dt
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import desert_radar as dr

NOW = dt.datetime(2026, 12, 2, 8, 7, tzinfo=dt.timezone.utc)
THR = 0.086
N = 20
IDS = set(range(2, N))                       # ids 0,1 are gaps (no segment)
LOCAL_P = [None, None] + [0.05] * (N - 2)
LOCAL = dict(p=LOCAL_P, tp=[None, None] + [40] * (N - 2), tm=[None, None] + [80] * (N - 2))


def vm_file():
    p = [None, None] + [0.0] * (N - 2); p[5] = 0.35; p[6] = 0.2
    return dict(schema=1, issued_utc='2026-12-02T07:44Z', engine_sha='abc1234', engine='flood_engine', source='radar',
                radar_latest_frame_utc='2026-12-02 07:35:00', radar_hours_used=30, bias=dict(desert='corrected'),
                thr=dict(desert=THR, north_center=0.3),
                desert_seg=dict(v=1, t0=1, issued='2026-12-02 09:00', p=p, lead=[None] * N,
                                em=[0] * N, tp=[None, None] + [40] * (N - 2), tm=[None, None] + [80] * (N - 2)),
                nondesert_seg=dict(p=[0.1]), desert_basins=dict(sid=[1, 2, 3], risk=[None, 0.0, 0.3]),
                nondesert_basins=dict(sid=[9], risk=[0.1]), alerts=[])


def check(J, now=NOW, **kw):
    return dr.validate(J, kw.get('compact', LOCAL), kw.get('ids', IDS), kw.get('sids', ['2', '3']), THR, now=now)


class T(unittest.TestCase):
    def setUp(self):
        for k in ('DESERT_RADAR_MODE', 'DESERT_RADAR_MAX_ISSUE_AGE_MIN'):
            os.environ.pop(k, None)

    def test_ok(self):
        ok, reason, d = check(vm_file()); self.assertTrue(ok, (reason, d)); self.assertEqual(d['segments'], N - 2)

    def test_mode(self):
        self.assertEqual(dr.mode(), 'on')
        os.environ['DESERT_RADAR_MODE'] = 'off'; self.assertEqual(dr.mode(), 'off')
        os.environ['DESERT_RADAR_MODE'] = 'junk'; self.assertEqual(dr.mode(), 'off')
        os.environ['DESERT_RADAR_MODE'] = 'shadow'; self.assertEqual(dr.mode(), 'shadow')

    def bad(self, mut, reason):
        J = vm_file(); mut(J); ok, r, d = check(J); self.assertFalse(ok); self.assertEqual(r, reason, d)

    def test_rejects(self):
        self.bad(lambda J: J.update(schema=2), 'schema')
        self.bad(lambda J: J.update(source='forecast'), 'vm_forecast')
        self.bad(lambda J: J.update(radar_hours_used=0), 'vm_forecast')
        self.bad(lambda J: J.update(issued_utc='2026-12-02T06:44Z'), 'stale')
        self.bad(lambda J: J.update(radar_latest_frame_utc='2026-12-02 06:00:00'), 'stale')
        self.bad(lambda J: J.update(issued_utc='2026-12-02T09:44Z'), 'stale')
        self.bad(lambda J: J.update(issued_utc='x'), 'schema')
        self.bad(lambda J: J['thr'].update(desert=0.05), 'threshold')
        self.bad(lambda J: J['desert_seg'].update(rain=[0] * N), 'schema')            # rain key not allowed
        self.bad(lambda J: J.update(radar_rain_grid=[1]), 'schema')
        self.bad(lambda J: J['desert_basins'].update(rain_mm=[1, 2, 3]), 'schema')
        self.bad(lambda J: J['desert_seg'].update(p=J['desert_seg']['p'][:-1]), 'geometry')
        self.bad(lambda J: J['desert_seg']['p'].__setitem__(0, 0.2), 'geometry')       # value where no segment exists
        self.bad(lambda J: J['desert_seg']['p'].__setitem__(5, 1.5), 'values')
        self.bad(lambda J: J['desert_seg']['p'].__setitem__(5, True), 'values')
        self.bad(lambda J: J['desert_seg']['em'].__setitem__(5, 1.5), 'values')
        self.bad(lambda J: J['desert_basins']['sid'].__setitem__(2, 99), 'geometry')
        self.bad(lambda J: J['desert_basins']['risk'].__setitem__(2, -0.1), 'values')
        self.bad(lambda J: J['desert_seg'].update(p=[None] * N), 'values')             # coverage

    def test_geometry_fingerprint_and_tolerance(self):
        n = 400; ids = set(range(n))
        loc = dict(p=[0.05] * n, tp=[40] * n, tm=[80] * n)
        J = vm_file(); ds = J['desert_seg']
        ds.update(p=[0.0] * n + [0.2] * 3, lead=[None] * (n + 3), em=[0] * (n + 3), tp=[40] * (n + 3), tm=[80] * (n + 3))
        loc2 = dict(p=[0.05] * (n + 3), tp=[40] * (n + 3), tm=[80] * (n + 3))
        ok, r, d = dr.validate(J, loc2, ids, ['2', '3'], THR, now=NOW)            # 3 unknown of 403 (<1%): skipped
        self.assertTrue(ok, (r, d)); self.assertEqual(d['segments'], n)
        c = dict(p=[0.05] * (n + 3), tp=[41] * (n + 3), tm=[80] * (n + 3))        # same ids, different travel times
        ok, r, d = dr.validate(J, c, ids, ['2', '3'], THR, now=NOW); self.assertEqual((ok, r), (False, 'geometry'))
        compact = dict(loc2, lead=[None] * (n + 3), em=[7] * (n + 3)); dr.apply_segments(compact, J, ids)
        self.assertEqual(compact['p'][n], 0.05)                                  # unknown id: ICON value kept, not overwritten

    def test_missing_and_nan(self):
        J, e = dr.load('/nonexistent/latest.json'); self.assertIsNone(J); self.assertEqual(e, 'missing')
        import tempfile
        with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False) as f: f.write('{"a": NaN}')
        J, e = dr.load(f.name); os.unlink(f.name); self.assertIsNone(J); self.assertIn('unreadable', e)

    def test_apply(self):
        J = vm_file()
        compact = dict(v=1, p=list(LOCAL_P), lead=[3.0] * N, em=[999] * N, tp=[1] * N, tm=[2] * N, rain=[9.0] * N)
        dr.apply_segments(compact, J, IDS)
        self.assertEqual(compact['p'][5], 0.35); self.assertEqual(compact['em'][5], 0); self.assertEqual(compact['tp'][5], 40)
        self.assertIsNone(compact['p'][0]); self.assertEqual(compact['src'], 'icon+radar')
        R = dict(features=[dict(properties=dict(sid=2, desert=1, risk=0.4, risk_live=0.4, eta_peak_rain='x', error='E')),
                           dict(properties=dict(sid=3, desert=1, risk=0.1, risk_live=0.1)),
                           dict(properties=dict(sid=4, desert=0, risk=0.9, risk_live=0.9)),
                           dict(properties=dict(sid=1, desert=1, risk=None, risk_live=None))])
        n = dr.apply_basins(R, J, compact, {'2': 5, '3': 6})
        q = [f['properties'] for f in R['features']]
        self.assertEqual(n, 2)
        self.assertEqual(q[0]['risk'], 0.35)            # VM 0.0 hard-gated, outlet segment 0.35 wins
        self.assertEqual(q[0]['src'], 'radar'); self.assertIsNone(q[0]['eta_peak_rain']); self.assertNotIn('error', q[0])
        self.assertEqual(q[1]['risk'], 0.3)             # VM 0.3 > outlet 0.2
        self.assertEqual(q[2]['risk'], 0.9); self.assertNotIn('src', q[2])   # not a VM desert basin
        self.assertIsNone(q[3]['risk'])

    def test_status_has_no_values(self):
        st = dr.status('on', 'ok', dict(issue_age_min=23.0, segments=18, basins=2), vm_file())
        self.assertEqual(st['source'], 'icon+radar')
        self.assertEqual(dr.status('shadow', 'ok')['source'], 'icon')
        self.assertEqual(dr.status('on', 'stale', 'issued 90 min')['source'], 'icon')


if __name__ == '__main__':
    unittest.main()
