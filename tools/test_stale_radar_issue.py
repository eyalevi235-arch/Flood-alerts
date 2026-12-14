"""Unit tests for tools/stale_radar_issue.py (no network; GitHub calls are faked). Run: python -m unittest tools/test_stale_radar_issue.py"""
import datetime as dt
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import stale_radar_issue as s  # noqa: E402

T0 = dt.datetime(2026, 12, 14, 10, 0, tzinfo=dt.timezone.utc)


class FakeGH:
    def __init__(self, number=None, is_open=False):
        self.number, self.is_open, self.calls = number, is_open, []

    def find(self):
        return self.number, self.is_open

    def create(self, body):
        self.calls.append(('create', body)); self.number, self.is_open = 1, True

    def reopen(self, n, body):
        self.calls.append(('reopen', n, body)); self.is_open = True

    def comment(self, n, body):
        self.calls.append(('comment', n, body))

    def close(self, n, body):
        self.calls.append(('close', n, body)); self.is_open = False


class Decide(unittest.TestCase):
    def test_ok_then_stale_no_issue(self):
        a, st = s.decide({'reason': 'ok'}, 'stale', T0, False)
        self.assertEqual(a, 'none'); self.assertEqual(st['reason'], 'stale')

    def test_stale_then_stale_opens(self):
        a, _ = s.decide({'reason': 'stale'}, 'stale', T0, False)
        self.assertEqual(a, 'open')

    def test_stale_then_fresh_closes_open_issue(self):
        a, _ = s.decide({'reason': 'stale'}, 'ok', T0, True)
        self.assertEqual(a, 'close')

    def test_fresh_without_issue(self):
        a, _ = s.decide({'reason': 'stale'}, 'ok', T0, False)
        self.assertEqual(a, 'none')

    def test_first_run_stale(self):
        a, _ = s.decide({}, 'stale', T0, False)
        self.assertEqual(a, 'none')

    def test_comment_throttle(self):
        prev = {'reason': 'stale', 'last_notice_utc': T0.isoformat()}
        self.assertEqual(s.decide(prev, 'stale', T0 + dt.timedelta(hours=2), True)[0], 'none')
        self.assertEqual(s.decide(prev, 'stale', T0 + dt.timedelta(hours=6), True)[0], 'comment')

    def test_other_reason_does_not_close(self):
        self.assertEqual(s.decide({'reason': 'stale'}, 'missing', T0, True)[0], 'none')

    def test_safe_reason(self):
        self.assertEqual(s.safe_reason('stale'), 'stale')
        self.assertEqual(s.safe_reason('issued 90 min, frame 80 min'), 'unknown')


class Sequence(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp()
        self._c, self._s = s.CONFIG, s.STATE
        s.CONFIG = os.path.join(self.d, 'config.json'); s.STATE = os.path.join(self.d, 'state.json')
        os.environ['GITHUB_REPOSITORY'] = 'owner/repo'; os.environ['GITHUB_RUN_ID'] = '123'

    def tearDown(self):
        s.CONFIG, s.STATE = self._c, self._s

    def run_once(self, gh, reason, hours, detail='issued 95 min, frame 80 min 10.0.0.1 http://vm.example'):
        with open(s.CONFIG, 'w') as f:
            json.dump({'desert_source': {'reason': reason, 'detail': detail}}, f)
        s.main(gh=gh, now=T0 + dt.timedelta(hours=hours))

    def test_stale_stale_then_fresh(self):
        gh = FakeGH()
        self.run_once(gh, 'ok', 0)
        self.run_once(gh, 'stale', 1)
        self.assertEqual(gh.calls, [])
        self.run_once(gh, 'stale', 2)          # second consecutive stale -> open
        self.assertEqual([c[0] for c in gh.calls], ['create'])
        self.run_once(gh, 'stale', 3)          # still stale, < 6 h -> no spam
        self.run_once(gh, 'stale', 5)
        self.assertEqual([c[0] for c in gh.calls], ['create'])
        self.run_once(gh, 'stale', 8)          # >= 6 h since opening -> one comment
        self.assertEqual([c[0] for c in gh.calls], ['create', 'comment'])
        self.run_once(gh, 'ok', 9)             # fresh -> close
        self.assertEqual([c[0] for c in gh.calls], ['create', 'comment', 'close'])
        text = ' '.join(str(c[-1]) for c in gh.calls)
        for bad in ('10.0.0.1', 'vm.example', 'min', 'detail'):
            self.assertNotIn(bad, text)
        self.assertIn('actions/runs/123', text)
        with open(s.STATE) as f:
            self.assertEqual(json.load(f)['reason'], 'ok')

    def test_stale_then_fresh_never_opens(self):
        gh = FakeGH()
        self.run_once(gh, 'stale', 0)
        self.run_once(gh, 'ok', 1)
        self.run_once(gh, 'stale', 2)
        self.assertEqual(gh.calls, [])

    def test_reopen_closed_tracking_issue(self):
        gh = FakeGH(number=7, is_open=False)
        self.run_once(gh, 'stale', 0)
        self.run_once(gh, 'stale', 1)
        self.assertEqual([c[0] for c in gh.calls], ['reopen'])


if __name__ == '__main__':
    unittest.main()
