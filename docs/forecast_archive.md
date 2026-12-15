# Published-forecast archive (branch `forecast-archive`)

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

Separate orphan branch `forecast-archive` (not `main`, not under `site/`), so the Pages artifact and
the main history are unchanged. Days and times are UTC:

```
snapshots/YYYY/MM/DD/HHMMSSZ.json    one snapshot per published deploy
snapshots/YYYY/MM/DD/HHMMSSZ.dup     the same content was published again (points to the first copy)
```

Files are plain JSON on purpose: git pack delta compression between consecutive snapshots is about
3x smaller than storing each snapshot gzipped.

The archive step is `continue-on-error`, so a failure never blocks a deploy.

## Size (measured on the 30 published deploys of 14.12 17:13Z - 15.12 14:31Z, replayed from the Pages artifacts)

- 30 snapshots, 21.6 MB as plain JSON, 0.72 MB in the git pack (~24 KB per publish).
- About 26-45 publishes per day: roughly 0.7-1.1 MB per day, about 20-35 MB per month.
- Storm days change more values and sit at the upper end.

Compaction: git keeps history, so deleting old files does not shrink the repo. If the branch ever
needs trimming, export months older than e.g. 12 months with `git bundle` / a release asset and
recreate the branch from a fresh orphan commit. Not automated, and only with approval.

## Reading

```
python tools/read_forecast_archive.py --list --since 2026-12-16 --until 2026-12-17
python tools/read_forecast_archive.py --at 2026-12-16T03:00Z --segment 1234 --region desert
python tools/read_forecast_archive.py --at "2026-12-16 05:00" --tz Asia/Jerusalem --segment 77 --region nondesert
python tools/read_forecast_archive.py --timeline --segment 1234 --region desert --csv
python tools/read_forecast_archive.py --at 2026-12-16T03:00Z --dump snapshot.json
```

`--at T` returns the latest snapshot published at or before T, i.e. what the site showed at T.
The archive is fetched into `.forecast_archive/` (git-ignored). Times without a zone are UTC unless `--tz` is given.

Tests: `python tools/test_forecast_archive.py`.
