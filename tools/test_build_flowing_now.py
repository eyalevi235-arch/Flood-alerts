#!/usr/bin/env python3
"""approved_flowing.csv → flowing_now.json: only public, approved, unexpired rows."""
import json, os, sys, tempfile, unittest
from datetime import datetime
from zoneinfo import ZoneInfo

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_flowing_now as b

IL = ZoneInfo('Asia/Jerusalem')
NOW = datetime(2026, 12, 2, 22, 30, tzinfo=IL)
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _write(dirpath, name, text):
    p = os.path.join(dirpath, name)
    with open(p, 'w', encoding='utf-8') as f:
        f.write(text)
    return p


class T(unittest.TestCase):
    def test_approved_unexpired_only(self):
        csv = """viewpoint_id,segment_id,since,until,approved
VP02,8624,2026-12-02 20:00,2026-12-03 02:00,1
VP11,,2026-12-02 14:00,2026-12-02 20:00,1
VP05,,2026-12-02 21:00,,0
VP07,,2026-12-02 21:00,,yes
"""
        with tempfile.TemporaryDirectory() as d:
            src = _write(d, 'in.csv', csv)
            dst = os.path.join(d, 'out.json')
            payload = b.build(src=src, dst=dst, now=NOW, write=True)
            ids = [x.get('viewpoint_id') for x in payload['items']]
            self.assertEqual(ids, ['VP02', 'VP07'])
            self.assertTrue(all(x['flowing'] is True for x in payload['items']))
            self.assertEqual(payload['schema'], 'flowing_now.v1')
            self.assertEqual(payload['ttl_h'], 6)
            two = payload['items'][0]
            self.assertEqual(two['segment_id'], 8624)
            self.assertTrue(two['since'].startswith('2026-12-02T20:00:00'))
            self.assertIn('until', two)
            # VP11 expired at 20:00; VP05 was not approved.
            with open(dst, encoding='utf-8') as f:
                disk = json.load(f)
            self.assertEqual(disk['items'], payload['items'])

    def test_strips_private_and_rain_columns(self):
        csv = """viewpoint_id,since,approved,source,url,reporter,text,rain_mm,note
VP01,2026-12-02 21:00,1,Tal Shamai WhatsApp,https://whatsapp.com/channel/secret,איל,הנחל זורם,12.5,private
"""
        with tempfile.TemporaryDirectory() as d:
            src = _write(d, 'in.csv', csv)
            payload = b.build(src=src, dst=os.path.join(d, 'out.json'), now=NOW, write=True)
            self.assertEqual(len(payload['items']), 1)
            item = payload['items'][0]
            self.assertEqual(set(item), {'viewpoint_id', 'flowing', 'since', 'until'})
            raw = json.dumps(payload, ensure_ascii=False)
            for bad in ('Tal', 'WhatsApp', 'whatsapp.com', 'איל', '12.5', 'rain', 'secret', 'הנחל זורם', 'private'):
                self.assertNotIn(bad, raw)

    def test_default_ttl_six_hours(self):
        csv = """viewpoint_id,since,approved
VP03,2026-12-02 17:00,1
VP04,2026-12-02 16:29,true
"""
        with tempfile.TemporaryDirectory() as d:
            payload = b.build(src=_write(d, 'in.csv', csv), dst=os.path.join(d, 'o.json'), now=NOW, write=False)
            ids = [x['viewpoint_id'] for x in payload['items']]
            # 17:00 + 6h = 23:00 still open; 16:29 + 6h = 22:29 already closed at 22:30
            self.assertEqual(ids, ['VP03'])
            self.assertTrue(payload['items'][0]['until'].startswith('2026-12-02T23:00:00'))

    def test_naive_times_are_israel(self):
        dt = b._parse_dt('2026-12-02 09:45')
        self.assertIsNotNone(dt)
        self.assertEqual(dt.tzinfo.key, 'Asia/Jerusalem')
        self.assertEqual(dt.hour, 9)
        self.assertEqual(dt.minute, 45)

    def test_missing_id_or_unapproved_skipped(self):
        csv = """viewpoint_id,segment_id,since,approved
,,2026-12-02 21:00,1
VP99,,2026-12-02 21:00,1
not_a_vp,4,2026-12-02 21:00,1
VP01,,2026-12-02 21:00,no
"""
        with tempfile.TemporaryDirectory() as d:
            payload = b.build(src=_write(d, 'in.csv', csv), dst=os.path.join(d, 'o.json'), now=NOW, write=False)
            items = payload['items']
            # Row with no id is skipped; unapproved VP01 is skipped; not_a_vp still publishes segment 4;
            # VP99 is kept by id shape (the builder does not require the point to exist in the site).
            self.assertEqual(len(items), 2)
            segs = {x.get('viewpoint_id'): x.get('segment_id') for x in items}
            self.assertEqual(segs.get('VP99'), None)
            only_seg = [x for x in items if x.get('viewpoint_id') is None]
            self.assertEqual(len(only_seg), 1)
            self.assertEqual(only_seg[0].get('segment_id'), 4)

    def test_repo_csv_and_committed_file_are_public(self):
        src = os.path.join(ROOT, 'data', 'approved_flowing.csv')
        dst = os.path.join(ROOT, 'site', 'data', 'flowing_now.json')
        self.assertTrue(os.path.exists(src))
        self.assertTrue(os.path.exists(dst))
        with open(dst, encoding='utf-8') as f: J = json.load(f)
        self.assertEqual(J.get('schema'), 'flowing_now.v1')
        self.assertTrue(set(J) <= set(b.TOP_KEYS))
        for it in J.get('items') or []:
            self.assertEqual(set(it) <= set(b.ITEM_KEYS))
            self.assertNotIn('source', it)
            self.assertTrue(it.get('flowing') is True)
        # The committed CSV may only have comments/header (no live reports required).
        with open(src, encoding='utf-8') as f: raw = f.read()
        for bad in ('whatsapp.com', 'facebook.com', 't.me/', 'rain_mm'):
            self.assertNotIn(bad, raw.lower() if bad.islower() else raw)


if __name__ == '__main__':
    unittest.main()
