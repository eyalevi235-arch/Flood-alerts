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

## Compact format v2 (size reduction, 15.12.2026)

Snapshots are packed into one lzma block per UTC month, `blocks/YYYY-MM.xz`:

- Each dynamic column is stored as per-segment time series (segment-major), with segments visited in a
  fixed basin order taken from the repo's segment tables (a storage permutation only).
- Static arrays (`tp`, `tm`, north/center `sub` and `from_radar`) are stored once per distinct content.
- `em` is stored as an absolute minute (`t0 + em`), so the hourly clock shift is not a change.
- Values are exact: p keeps 3 decimals, lead 0.1 h, em minutes. Nothing is quantized or dropped.
- A deploy whose content equals the previous one is recorded as an extra publish time on that snapshot.
- Legacy v1 per-snapshot JSON files are converted into blocks automatically on the next archive run.

Measured on the same 30 published deploys (14.12 19:13 - 15.12 16:31 Israel time):

| storage | size for 21.3 h | per day | per month |
|---|---|---|---|
| v1, one JSON per publish (git pack) | 0.72 MB | ~0.8 MB | ~24 MB |
| v2 block, branch history squashed to one commit | 0.12 MB | ~0.14 MB | ~4 MB |
| v2 block, normal commits (block rewritten every publish) | 1.8 MB | ~2 MB | worse than v1 |

So v2 is about 6x smaller than v1, but only if the `forecast-archive` branch history is squashed.
Without squashing, rewriting the compressed block on every publish makes history grow faster than v1.
Squashing means a force-push of the `forecast-archive` branch only (never main). It is implemented
(`--squash` / `FORECAST_ARCHIVE_SQUASH=1`, force-with-lease) but NOT enabled in the workflow, and the
squash push path has not yet been verified end to end. It needs the owner's approval first.
