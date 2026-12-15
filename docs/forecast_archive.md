# Published-forecast archive (GitHub release `forecast-archive`)

Every deploy of the hourly-forecast workflow (schedule, the VM's `workflow_dispatch`, and pushes to main)
stores a compact snapshot of what is about to be published, so reviews can compute exact lead time per
segment / basin.

## What is stored

Public model outputs only, copied from the final `site/data` files right before the Pages upload:

| snapshot key | source file | fields |
|---|---|---|
| `desert` | `segment_risk.json` | `p`, `lead`, `em`, `from_radar`, `radar_up`, `tp`, `tm` |
| `nondesert` | `segment_risk_nondesert.json` | `p`, `lead`, `em`, `strong`, `sub`, `from_radar`, `p_orig`, `tp`, `tm` |
| `radar_flag` | `segment_radar.json` | `desert[]`, `nondesert[]` (booleans) |
| `eta` / `eta_vp` | `eta_latest.json` | `eta_m`, `lo_m`, `hi_m`, `st`, `use`; viewpoint rows |
| `flowing_now` | `flowing_now.json` | approved items |
| `alerts` | `alerts_latest.json` | viewpoint `prob`, ETA, confidence |
| `duration` | `segment_duration*.json` | `dur`, `cat` |
| `meta` | issued times, desert source, thresholds, geometry versions, run id/event | |

Arrays are indexed by segment id, exactly as published. `config.json` is never copied (it holds the
subscription URL). No rain amounts, grids, hydro fields or closed data; the writer refuses a snapshot
with such keys.

## Where

One GitHub release, tag `forecast-archive` (created by the workflow if missing, marked prerelease), with one
asset per UTC month: `forecast-archive-YYYY-MM.xz`. Release assets are not part of git history, so the
repository does not grow with the archive. No archive data is committed to any branch and nothing is
force-pushed.

On every publish the workflow downloads the current month's asset, adds the new snapshot, uploads the new
block under a temporary name (`forecast-archive-YYYY-MM.xz.new-<time>`), deletes the previous asset only
after the upload succeeded, and renames the new one. The reader also reads leftover temporary assets, so a
run that dies in between loses nothing.

The archive step uses the workflow's `GITHUB_TOKEN` (the job already has `contents: write`) and is
`continue-on-error`, so a failure never blocks a deploy.

## Size

Measured on the 30 published deploys of 14.12 19:13 - 15.12 16:31 (Israel time), replayed from the Pages artifacts:

- The monthly block with these 30 snapshots (21.3 h) is 94 KB.
- About 26-45 publishes per day: roughly 2.5-3.5 MB per monthly asset (the fixed arrays are stored once).
- The previous design (one JSON per publish committed to a branch) was about 0.8 MB per day, about 24 MB per month.

## Compact format v2

- Each dynamic column is stored as per-segment time series (segment-major); segments are visited in a fixed
  basin order taken from the repo's segment tables (a storage permutation only).
- Static arrays (`tp`, `tm`, north/center `sub` and `from_radar`) are stored once per distinct content.
- `em` is stored as an absolute minute (`t0 + em`), so the hourly clock shift is not a change.
- Values are exact: p keeps 3 decimals, lead 0.1 h, em minutes. Nothing is quantized or dropped.
- A deploy whose content equals the previous one is recorded as an extra publish time on that snapshot.

## Reading

```
python tools/read_forecast_archive.py --list --since 2026-12-16 --until 2026-12-17
python tools/read_forecast_archive.py --at 2026-12-16T03:00Z --segment 1234 --region desert
python tools/read_forecast_archive.py --at "2026-12-16 05:00" --tz Asia/Jerusalem --segment 77 --region nondesert
python tools/read_forecast_archive.py --timeline --segment 1234 --region desert --csv
python tools/read_forecast_archive.py --at 2026-12-16T03:00Z --dump snapshot.json
```

`--at T` returns the latest snapshot published at or before T, i.e. what the site showed at T.
The monthly assets are downloaded into `.forecast_archive/blocks/` (git-ignored); `--no-fetch` reads local files only. Times without a zone are UTC unless `--tz` is given.

Tests: `python tools/test_forecast_archive.py`.
