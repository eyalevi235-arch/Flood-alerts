# סימון «ניטור חלש» (weak monitoring)

Public boolean flag for desert segments (and a few viewpoints) where the Beit Dagan radar cannot see rainfall well, because the beam is high above the ground or the site is far away. It is **not** a safety warning. The estimate in those areas relies more on the forecast.

## What's published
- `site/data/radar_coverage.json`: `schema`, `updated`, `wm`, `vp` only.
  - `wm`: array of length 10,821 (same index as `desert_seg.p` / segment id). `1` = weak or blind, `0` = good coverage, `null` = not assessed (non-desert or upstream area under 5 km²).
  - `vp`: list of viewpoint ids that should show the same line on their card.
- No rain amounts, no grids, no distances, no beam heights.

## How to turn it on and off
The site reads the file only when `config.weak_monitor` is on, which the hourly job sets from the repo variable `WEAK_MONITOR_MODE` (`on` / `off`). Default is off.

- Off (keep the file, hide the tag): `gh variable set WEAK_MONITOR_MODE --body off -R eyalevi235-arch/Flood-alerts` and rerun `hourly-forecast`.
- Rollback the file: revert the commit that added `site/data/radar_coverage.json`.

The radar decision itself is unchanged. The far-radar 2.5× multiplier (`far_v1`) stays in the VM shadow and is not on the site.
