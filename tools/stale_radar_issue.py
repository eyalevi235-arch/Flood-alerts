#!/usr/bin/env python3
"""Open / update / close one GitHub Issue when the VM radar source for the desert is stale.

Runs in the hourly workflow after engine/run_job.py. Reads this run's status from site/data/config.json
(desert_source.reason, written by run_job.py) and the previous run's status from state/radar_source_watch.json
(committed back to main by the workflow, like state/push_sent.json).

Rule: if desert_source.reason == 'stale' in two consecutive published runs -> open the issue (or keep the single
open one, commenting at most every COMMENT_EVERY_H hours). When reason == 'ok' again -> close it.
Other reasons (missing, schema, off, ...) neither open nor close anything.

Privacy: the issue text contains only the reason code, timestamps and the Actions run link. It never includes
the status 'detail' field, ages, the VM address, rain amounts, station numbers or any closed data.

Env: GH_TOKEN / GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_SERVER_URL, GITHUB_RUN_ID, STALE_ISSUE_DRY_RUN=1 (no writes).
Never fails the hourly job: errors are logged and the exit code is 0.
"""
import datetime as dt
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONFIG = os.path.join(ROOT, 'site', 'data', 'config.json')
STATE = os.path.join(ROOT, 'state', 'radar_source_watch.json')
LABEL = 'radar-source-stale'
TITLE = 'Radar source stale: desert VM radar output is stale'
COMMENT_EVERY_H = 6
REASON_RE = re.compile(r'^[a-z_]{1,32}$')


def safe_reason(r):
    """Only a short lowercase code is ever written anywhere (never free text such as 'detail')."""
    r = str(r or '').strip()
    return r if REASON_RE.match(r) else 'unknown'


def load_json(path, default):
    try:
        with open(path, encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return default


def parse_time(s):
    try:
        t = dt.datetime.fromisoformat(str(s).replace('Z', '+00:00'))
        return t if t.tzinfo else t.replace(tzinfo=dt.timezone.utc)
    except Exception:
        return None


def decide(prev, current, now, issue_open, comment_every_h=COMMENT_EVERY_H):
    """Pure decision. prev: previous state dict (or {}). current: this run's reason code.
    issue_open: whether the tracking issue is currently open. -> (action, new_state).
    action in {'none', 'open', 'comment', 'close'}."""
    prev = prev if isinstance(prev, dict) else {}
    prev_reason = prev.get('reason')
    state = dict(prev)
    state['reason'] = current
    state['at_utc'] = now.isoformat(timespec='seconds')
    if current == 'stale' and prev_reason == 'stale':
        if not issue_open:
            state['last_notice_utc'] = state['at_utc']
            return 'open', state
        last = parse_time(prev.get('last_notice_utc'))
        if last is None or (now - last) >= dt.timedelta(hours=comment_every_h):
            state['last_notice_utc'] = state['at_utc']
            return 'comment', state
        return 'none', state
    if current == 'ok' and issue_open:
        state.pop('last_notice_utc', None)
        return 'close', state
    return 'none', state


def body_open(prev_at, now, run_url):
    return (
        'The desert radar source (VM output) was reported as `reason=stale` in two consecutive hourly runs.\n\n'
        f'- Previous run: `stale` (recorded {prev_at or "unknown"})\n'
        f'- This run: `stale` at {now.isoformat(timespec="seconds")}\n'
        f'- Run: {run_url}\n\n'
        'Until the source is fresh, the desert uses the ICON-only forecast. '
        'This issue is updated at most every 6 hours while the source stays stale, and is closed automatically '
        'when `reason=ok` again.\n\n'
        '_Opened automatically by the hourly-forecast workflow._'
    )


def body_comment(now, run_url):
    return f'Still `stale` at {now.isoformat(timespec="seconds")}. Run: {run_url}'


def body_close(now, run_url):
    return (f'The radar source is fresh again (`reason=ok`) at {now.isoformat(timespec="seconds")}. '
            f'Run: {run_url}. Closing automatically.')


class GH:
    def __init__(self, repo, dry):
        self.repo, self.dry = repo, dry

    def _run(self, args, write=False):
        if write and self.dry:
            print('dry-run: gh', ' '.join(a if '\n' not in a else '<body>' for a in args))
            return ''
        p = subprocess.run(['gh'] + args, capture_output=True, text=True, timeout=60)
        if p.returncode != 0:
            raise RuntimeError(f'gh {args[0]} failed: {p.stderr.strip()[:300]}')
        return p.stdout

    def find(self):
        """-> (number, is_open) of the tracking issue (open one preferred), or (None, False)."""
        out = self._run(['issue', 'list', '--repo', self.repo, '--label', LABEL, '--state', 'all', '--limit', '20',
                         '--json', 'number,state,title'])
        items = [i for i in json.loads(out or '[]') if i.get('title') == TITLE]
        for i in items:
            if str(i.get('state')).upper() == 'OPEN':
                return i['number'], True
        return (items[0]['number'], False) if items else (None, False)

    def ensure_label(self):
        try:
            self._run(['label', 'create', LABEL, '--repo', self.repo, '--color', 'd93f0b',
                       '--description', 'Opened automatically when the desert radar source is stale'], write=True)
        except RuntimeError:
            pass  # already exists

    def create(self, body):
        self.ensure_label()
        self._run(['issue', 'create', '--repo', self.repo, '--title', TITLE, '--label', LABEL, '--body', body], write=True)

    def reopen(self, n, body):
        self._run(['issue', 'reopen', str(n), '--repo', self.repo], write=True)
        self._run(['issue', 'comment', str(n), '--repo', self.repo, '--body', body], write=True)

    def comment(self, n, body):
        self._run(['issue', 'comment', str(n), '--repo', self.repo, '--body', body], write=True)

    def close(self, n, body):
        self._run(['issue', 'close', str(n), '--repo', self.repo, '--comment', body], write=True)


def main(gh=None, now=None):
    dry = os.environ.get('STALE_ISSUE_DRY_RUN', '') == '1'
    repo = os.environ.get('GITHUB_REPOSITORY', '')
    run_url = '{}/{}/actions/runs/{}'.format(os.environ.get('GITHUB_SERVER_URL', 'https://github.com'), repo,
                                             os.environ.get('GITHUB_RUN_ID', ''))
    now = now or dt.datetime.now(dt.timezone.utc)
    cfg = load_json(CONFIG, {})
    ds = cfg.get('desert_source') if isinstance(cfg, dict) else None
    if not isinstance(ds, dict) or 'reason' not in ds:
        print('stale-radar watch: no desert_source.reason in site/data/config.json; nothing to do')
        return 0
    current = safe_reason(ds.get('reason'))
    prev = load_json(STATE, {})
    gh = gh or GH(repo, dry)
    number, is_open = gh.find()
    action, state = decide(prev, current, now, is_open)
    print('stale-radar watch: previous={} current={} issue={} action={}'.format(
        safe_reason(prev.get('reason')) if prev else 'none', current,
        ('#%s open' % number) if is_open else (('#%s closed' % number) if number else 'none'), action))
    if action == 'open':
        body = body_open(prev.get('at_utc'), now, run_url)
        if number:
            gh.reopen(number, body)
        else:
            gh.create(body)
    elif action == 'comment':
        gh.comment(number, body_comment(now, run_url))
    elif action == 'close':
        gh.close(number, body_close(now, run_url))
    if not dry:
        os.makedirs(os.path.dirname(STATE), exist_ok=True)
        keep = {k: state[k] for k in ('reason', 'at_utc', 'last_notice_utc') if k in state}
        with open(STATE, 'w', encoding='utf-8') as f:
            json.dump(keep, f, indent=1)
            f.write('\n')
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as e:  # never break the forecast/deploy
        print(f'stale-radar watch: error ({type(e).__name__}): {str(e)[:300]}')
        sys.exit(0)
