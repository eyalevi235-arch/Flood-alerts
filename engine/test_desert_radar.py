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
        # No desert_model/dm on this file: copied values are still ICON-engine (from_radar stays 0).
        self.assertEqual(compact['from_radar'][0], None)
        self.assertEqual(compact['from_radar'][5], 0)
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

    def test_from_radar_flags(self):
        J = self.model_file()
        compact = dict(v=1, p=list(LOCAL_P), lead=[3.0] * N, em=[999] * N, tp=[1] * N, tm=[2] * N)
        dr.init_source_flags(compact)
        self.assertEqual(compact['from_radar'][0], None)
        self.assertEqual(compact['from_radar'][5], 0)
        dr.apply_segments(compact, J, IDS)
        self.assertEqual(compact['from_radar'][0], None)
        self.assertEqual(compact['from_radar'][5], 1)   # dm=1, radar model
        self.assertEqual(compact['from_radar'][6], 1)   # dm=0, covered but not flagged
        # An existing desert segment the VM left empty keeps ICON / from_radar=0
        J['desert_seg']['p'][7] = None
        J['desert_seg']['p_base'][7] = None
        J['desert_seg']['dm'][7] = None
        compact = dict(v=1, p=list(LOCAL_P), lead=[3.0] * N, em=[999] * N, tp=[1] * N, tm=[2] * N)
        dr.apply_segments(compact, J, IDS)
        self.assertEqual(compact['p'][7], 0.05)
        self.assertEqual(compact['from_radar'][7], 0)
        # Kill switch: p_base is published, from_radar stays 0
        os.environ['DESERT_MODEL_MODE'] = 'off'
        try:
            compact = dict(v=1, p=list(LOCAL_P), lead=[3.0] * N, em=[999] * N, tp=[1] * N, tm=[2] * N)
            dr.apply_segments(compact, self.model_file(), IDS)
            self.assertTrue(all(x in (0, None) for x in compact['from_radar']))
        finally:
            os.environ.pop('DESERT_MODEL_MODE', None)
        # Public enum only
        for x in compact['from_radar']:
            self.assertIn(x, (0, 1, None))

    def test_radar_up_enum(self):
        J = self.model_file()
        compact = dict(v=1, p=list(LOCAL_P), lead=[3.0] * N, em=[999] * N, tp=[1] * N, tm=[2] * N)
        dr.init_source_flags(compact)
        self.assertEqual(compact['radar_up'][0], None)
        dr.apply_segments(compact, J, IDS)
        self.assertEqual(compact['radar_up'][5], 1)     # flagged and p (0.09) above the forecast-only p_base (0.0)
        self.assertEqual(compact['radar_up'][6], 0)     # covered, not flagged
        J = self.model_file(); J['desert_seg']['p_base'][5] = 0.088   # flagged, p ~ forecast -> not raised
        compact = dict(v=1, p=list(LOCAL_P), lead=[3.0] * N, em=[999] * N, tp=[1] * N, tm=[2] * N)
        dr.apply_segments(compact, J, IDS)
        self.assertEqual(compact['radar_up'][5], 0)
        os.environ['DESERT_MODEL_MODE'] = 'off'
        try:
            compact = dict(v=1, p=list(LOCAL_P), lead=[3.0] * N, em=[999] * N, tp=[1] * N, tm=[2] * N)
            dr.apply_segments(compact, self.model_file(), IDS)
            self.assertTrue(all(x in (0, None) for x in compact['radar_up']))
        finally:
            os.environ.pop('DESERT_MODEL_MODE', None)

    def test_radar_dominant(self):
        os.environ['RADAR_DOMINANT_MODE'] = 'on'
        try:
            J = self.model_file()
            compact = dict(v=1, p=list(LOCAL_P), lead=[3.0] * N, em=[999] * N, tp=[1] * N, tm=[2] * N)
            dr.init_source_flags(compact)
            dr.apply_segments(compact, J, IDS)
            self.assertEqual(compact['from_radar'][5], 1)   # dm=1 -> radar-confirmed
            self.assertEqual(compact['from_radar'][6], 0)   # covered but dm=0 -> not radar-confirmed (forecast-only)
            # forecast-only values (from_radar != 1) are capped, radar-confirmed ones are not
            compact['p'][6] = 0.5; compact['p'][5] = 0.6; compact['p'][8] = 0.4
            R = dict(features=[dict(properties=dict(desert=1, risk=0.5, risk_live=0.5)),
                               dict(properties=dict(desert=1, risk=0.7, risk_live=0.7, src='radar')),
                               dict(properties=dict(desert=0, risk=0.9, risk_live=0.9))])
            ns, nb = dr.cap_forecast_only(compact, R)
            self.assertEqual(compact['p'][6], 0.2); self.assertEqual(compact['p'][5], 0.6)
            q = [f['properties'] for f in R['features']]
            self.assertEqual((q[0]['risk'], q[1]['risk'], q[2]['risk']), (0.2, 0.7, 0.9)); self.assertEqual(nb, 1)
            self.assertGreaterEqual(ns, 1)
            # radar_up compares against the capped forecast-only value
            J = self.model_file(); J['desert_seg']['p_base'][5] = 0.6; J['desert_seg']['p'][5] = 0.25
            compact = dict(v=1, p=list(LOCAL_P), lead=[3.0] * N, em=[999] * N, tp=[1] * N, tm=[2] * N)
            dr.apply_segments(compact, J, IDS)
            self.assertEqual(compact['radar_up'][5], 1)     # 0.25 > min(0.6, 0.2)
        finally:
            os.environ.pop('RADAR_DOMINANT_MODE', None)
        # default off: unchanged enum (dm=0 covered -> from_radar 1)
        compact = dict(v=1, p=list(LOCAL_P), lead=[3.0] * N, em=[999] * N, tp=[1] * N, tm=[2] * N)
        dr.apply_segments(compact, self.model_file(), IDS)
        self.assertEqual(compact['from_radar'][6], 1)
        self.assertFalse(dr.dominant()); self.assertFalse(dr.push_follow()); self.assertEqual(dr.push_uncovered(), 'icon')

    def test_push_follow(self):
        dm = [None, 1, 0, None]; p = [None, 0.31, 0.2, None]
        a = dict(point='VP01', prob=0.5, eta_first_wave=None); self.assertEqual(dr.follow_one(a, 1, dm, p, 'icon', '2026-12-04'), 'radar')
        self.assertEqual(a['prob'], 0.31); self.assertTrue(a['radar']); self.assertEqual(a['eta_first_wave'], '2026-12-04 00:00')
        a = dict(point='VP02', prob=0.7, eta_first_wave='2026-12-04 10:00'); self.assertEqual(dr.follow_one(a, 2, dm, p), 'suppressed')
        self.assertEqual(a['prob'], 0.0)
        a = dict(point='VP03', prob=0.7); self.assertEqual(dr.follow_one(a, 3, dm, p, 'icon'), 'uncovered_icon'); self.assertEqual(a['prob'], 0.7)
        a = dict(point='VP03', prob=0.7); self.assertEqual(dr.follow_one(a, None, dm, p, 'none'), 'uncovered_none'); self.assertEqual(a['prob'], 0.0)
        a = dict(point='ND1', prob=0.7, region='north_center'); self.assertEqual(dr.follow_one(a, 1, dm, p), 'skip'); self.assertEqual(a['prob'], 0.7)
        A = [dict(point='VP01', prob=0.5), dict(point='VP02', prob=0.5), dict(point='VP09', prob=0.4)]
        c = dr.follow_alerts(A, {'VP01': 1, 'VP02': 2}, dm, p)
        self.assertEqual(c, {'radar': 1, 'suppressed': 1, 'uncovered_icon': 1})
        # a flagged segment never pushes below 0.09 even if p was lower
        a = dict(point='VP01', prob=0.5); dr.follow_one(a, 0, [1], [0.087]); self.assertEqual(a['prob'], 0.09)

    def test_basin_segments(self):
        segs = [dict(id=1, basin='10', area_km2=2), dict(id=2, basin='10', area_km2=9), dict(id=3, basin='11', area_km2=1)]
        self.assertEqual(dr.basin_segments(segs), {'10': 2, '11': 3})

    def test_status_has_no_values(self):
        st = dr.status('on', 'ok', dict(issue_age_min=23.0, segments=18, basins=2), vm_file())
        self.assertEqual(st['source'], 'icon+radar')
        self.assertEqual(dr.status('shadow', 'ok')['source'], 'icon')
        self.assertEqual(dr.status('on', 'stale', 'issued 90 min')['source'], 'icon')

    # ---- radar model (variant B) fields -------------------------------------------------------------------------------
    def model_file(self):
        J = vm_file()
        base = list(J['desert_seg']['p']); p = list(base)
        p[5] = 0.09; p[6] = 0.08                      # 5: raised by the model, 6: capped
        dm = [None] * N; dm[5] = 1; dm[6] = 0
        base[5] = 0.0; base[6] = 0.2
        J['desert_seg'].update(p=p, p_base=base, dm=dm)
        J['desert_basins']['risk_base'] = [None, 0.2, 0.0]; J['desert_basins']['risk'] = [None, 0.08, 0.09]
        J['desert_model'] = dict(v=1, on=True, reason='ok', variant='B', segments_covered=2, segments_flagged=1, basins_with_signal=1)
        return J

    def test_model_file_valid(self):
        ok, reason, d = check(self.model_file()); self.assertTrue(ok, (reason, d))

    def test_model_rejects(self):
        def bad(mut, reason):
            J = self.model_file(); mut(J); ok, r, d = check(J); self.assertFalse(ok); self.assertEqual(r, reason, d)
        bad(lambda J: J['desert_seg'].update(dm=J['desert_seg']['dm'][:-1]), 'geometry')
        bad(lambda J: J['desert_seg']['dm'].__setitem__(5, 2), 'values')
        bad(lambda J: J['desert_seg']['p_base'].__setitem__(6, 1.5), 'values')
        bad(lambda J: J['desert_basins'].update(risk_base=[None, 0.2]), 'values')
        bad(lambda J: J['desert_model'].update(rain_mm=3), 'schema')                    # closed value names stay forbidden
        bad(lambda J: J['desert_seg'].update(r24=[0] * N), 'schema')
        bad(lambda J: J.update(desert_model_grid=[1]), 'schema')

    def test_model_on_and_kill_switch(self):
        os.environ.pop('DESERT_MODEL_MODE', None)
        J = self.model_file(); self.assertTrue(dr.use_model(J))
        c = dict(v=1, p=list(LOCAL_P), lead=[3.0] * N, em=[9] * N, tp=[1] * N, tm=[2] * N)
        dr.apply_segments(c, J, IDS); self.assertEqual(c['p'][5], 0.09); self.assertEqual(c['p'][6], 0.08)
        R = dict(features=[dict(properties=dict(sid=2, desert=1, risk=0.4)), dict(properties=dict(sid=3, desert=1, risk=0.4))])
        dr.apply_basins(R, J, c, {})
        self.assertEqual([f['properties']['risk'] for f in R['features']], [0.08, 0.09])
        os.environ['DESERT_MODEL_MODE'] = 'off'
        try:
            self.assertFalse(dr.use_model(J)); c = dict(v=1, p=list(LOCAL_P), lead=[3.0] * N, em=[9] * N, tp=[1] * N, tm=[2] * N)
            dr.apply_segments(c, J, IDS); self.assertEqual(c['p'][5], 0.0); self.assertEqual(c['p'][6], 0.2)   # ICON/engine values
            R = dict(features=[dict(properties=dict(sid=2, desert=1, risk=0.4)), dict(properties=dict(sid=3, desert=1, risk=0.4))])
            dr.apply_basins(R, J, c, {'2': 6, '3': 5}); self.assertEqual([f['properties']['risk'] for f in R['features']], [0.2, 0.0])
        finally:
            os.environ.pop('DESERT_MODEL_MODE', None)
        os.environ['DESERT_MODEL_MODE'] = 'junk'; self.assertEqual(dr.model_mode(), 'off'); os.environ.pop('DESERT_MODEL_MODE')

    def test_vm_model_off_or_old_file(self):
        J = vm_file(); self.assertFalse(dr.promoted(J))                  # old file without model fields
        J = self.model_file(); J['desert_model']['on'] = False; self.assertFalse(dr.use_model(J))
        J = self.model_file(); J['desert_model']['on'] = 'yes'; self.assertFalse(dr.promoted(J))

    def test_align_alerts(self):
        dm = [None] * 10; dm[3] = 1; dm[4] = 0
        A = [dict(point='V1', prob=0.02), dict(point='V2', prob=0.4), dict(point='V3', prob=0.4), dict(point='V4', prob=0.02),
             dict(point='V5', prob=0.5, region='north_center'), dict(point='V6', prob=0.2), dict(point='V7', prob='x')]
        seg_of = dict(V1=3, V2=4, V3=7, V4=4, V5=3, V7=3)
        n = dr.align_alerts(A, seg_of, dm, THR)
        self.assertEqual([a['prob'] for a in A], [0.09, 0.08, 0.4, 0.02, 0.5, 0.2, 'x']); self.assertEqual(n, 2)
        self.assertTrue(A[0]['prob'] >= THR and A[1]['prob'] < THR)

    def test_status_model(self):
        os.environ.pop('DESERT_MODEL_MODE', None)
        self.assertEqual(dr.status('on', 'ok', None, self.model_file())['model'], 'radar_lr_b')
        os.environ['DESERT_MODEL_MODE'] = 'off'
        try: self.assertEqual(dr.status('on', 'ok', None, self.model_file())['model'], 'icon')
        finally: os.environ.pop('DESERT_MODEL_MODE', None)


if __name__ == '__main__':
    unittest.main()
