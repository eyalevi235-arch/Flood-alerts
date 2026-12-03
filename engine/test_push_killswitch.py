"""FLOOD_PUSH_ENABLED kill switch in run_job.notify (no network, no real keys)."""
import os, sys, io, unittest, contextlib
sys.path.insert(0, os.path.dirname(__file__))
import run_job

class KillSwitch(unittest.TestCase):
    def run_notify(self, env):
        calls = []
        old = (run_job.load_subs, dict(os.environ))
        run_job.load_subs = lambda: calls.append('load') or []
        for k in ('FLOOD_PUSH_ENABLED',): os.environ.pop(k, None)
        os.environ.update(env)
        buf = io.StringIO()
        try:
            with contextlib.redirect_stdout(buf): run_job.notify([])
        finally:
            run_job.load_subs = old[0]; os.environ.clear(); os.environ.update(old[1])
        return calls, buf.getvalue()
    def test_default_on(self):
        calls, out = self.run_notify({})
        self.assertEqual(calls, ['load']); self.assertNotIn('kill switch', out)
    def test_one_on(self):
        calls, _ = self.run_notify({'FLOOD_PUSH_ENABLED': '1'}); self.assertEqual(calls, ['load'])
    def test_zero_off(self):
        calls, out = self.run_notify({'FLOOD_PUSH_ENABLED': '0'})
        self.assertEqual(calls, []); self.assertIn('kill switch', out)
    def test_other_off(self):
        calls, _ = self.run_notify({'FLOOD_PUSH_ENABLED': 'no'}); self.assertEqual(calls, [])

if __name__ == '__main__': unittest.main()
