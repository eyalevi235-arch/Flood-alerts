# סימון «ניטור חלש» (weak monitoring)

Public boolean flag for desert segments (and a few viewpoints) where the Beit Dagan radar cannot see rainfall well, because the beam is high above the ground or the site is far away. It is **not** a safety warning. The estimate in those areas relies more on the forecast.

## What's published
- `site/data/radar_coverage.json`: `schema`, `updated`, `wm`, `vp` only.
  - `wm`: array of length 10,821 (same index as `desert_seg.p` / segment id). `1` = weak or blind, `0` = good coverage, `null` = not assessed (non-desert or upstream area under 5 km²).
  - `vp`: list of viewpoint ids that should show the same line on their card.
- No rain amounts, no grids, no distances, no beam heights.


## How the file is built
`wm` must match the calibrated visibility table (`cls != good` → `1`, `cls == good` → `0`, not assessed → `null`). Rebuild with:

```
python3 tools/build_radar_coverage.py --visibility path/to/seg_visibility.csv
```

The CSV is internal (range and beam height stay off the site). The script reads only `seg` and `cls`, keeps the existing `vp` list, and writes `schema` / `updated` / `wm` / `vp` only. A previous publish (PR 84) did not use this table, so 385 segments were mis-tagged (including the Arugot outlet 9317/9318, which are `good`).

The map does not dash weak-monitoring segments. The legend line is about the popup tag, not a dashed stroke. Fade (lower opacity) means the ICON forecast was published without a radar-model decision, and is separate from this tag.

## How to turn it on and off
The site reads the file only when `config.weak_monitor` is on, which the hourly job sets from the repo variable `WEAK_MONITOR_MODE` (`on` / `off`). Default is off.

- Off (keep the file, hide the tag): `gh variable set WEAK_MONITOR_MODE --body off -R eyalevi235-arch/Flood-alerts` and rerun `hourly-forecast`.
- Rollback the file: revert the commit that added `site/data/radar_coverage.json`.

The radar decision itself is unchanged. The far-radar 2.5× multiplier (`far_v1`) stays in the VM shadow and is not on the site.

## Desert ids only (4.12.2026)
`radar_coverage.json` `wm[]` is indexed by DESERT segment id. North/center segments have their own, overlapping ids,
so the stream popup now looks up weak-monitor, flowing and radar-ETA only for desert hits (`desertSegOf(hit)` in `site/tap.js`).
Before this, about 30% of north/center streams (964 of 3,247 ids) inherited a desert wm=1 by id collision and showed the tag.
