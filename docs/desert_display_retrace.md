# Rest of the desert (Negev, Arava, north Negev): display retrace (cop30-d8-v1)

Display geometry only. The model, thresholds, calibration, alerts and every `coords` field are unchanged.
Same method and rules as the Judean retrace (`docs/judean_display_retrace.md`, PR 96); Judean lines are not touched.

## What changed
| File | Change |
|---|---|
| `site/data/channel_segments.geojson`, `data/channel_segments.geojson` | geometry of 6,427 non-Judean desert segments (same ids, order, properties) |
| `data/channel_segments.json.gz` | `coords_display` of the same segments; `coords` and all other fields unchanged; `meta.desert_display_v1` |
| `site/data/small_streams_de.geojson` | 1,700 small-stream hint lines retraced (the 169 Judean ones were done in PR 96) |
| `site/data/channel_extensions_desert.geojson` | separate commit: extensions re-attached to the new segment ends |
| `site/sw.js` | cache `flood-v77` |
| `tools/check_display_geometry.py` | the Judean check, now also `--all` (every drawn desert segment) |

## Method
As in the Judean note: Copernicus GLO-30 on its own grid (UTM 36N, 30 m), priority-flood fill, D8; heads start on the
cell near the old start whose drainage area fits; other segments start at the end of their main upstream segment;
tributaries are trimmed/extended to touch the downstream line; smoothing and 5 m simplification.
The half-cell offset (about +40 m east, -45 m north) was re-measured over the whole desert and is the same.

A segment keeps its old line, moved by the measured offset (`shift_only`), when the trace is clearly worse than that
or cannot be joined to its neighbours. Rule (automatic, see below): farther than 30 m from the independent references and
more than 15 m worse than the offset-corrected old line; or no reference and the trace is more than 2.5x longer or
less than 0.4x of the old one; or no join with the downstream line although the old drawing had one; or a junction
gap that grew. 997 segments (15%) ended up this way, mostly flat, braided, farmed or built-up reaches
(Arava floor, Eilat/Ovda airfield, Timna, Yotvata fields, Beer Sheva/Rahat outskirts).

OpenStreetMap, the official stream layer on GovMap and satellite imagery were used only to check the result.
No geometry from them is in this change. Lines are derived from Copernicus DEM GLO-30
(© DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the
European Union and ESA; all rights reserved).

## Result (6,422 segments >= 1 km2, outside the Judean box; distance sampled every 15 m)
| Reference | old: median / p90 / <=30 m | old line + offset | new |
|---|---|---|---|
| Official stream layer (GovMap, order >= 3; 71% of points have a reference) | 39.5 / 107.9 m / 39% | 24.7 / 93.9 / 58% | **12.8 / 75.4 m / 77%** |
| OpenStreetMap waterways (28% coverage: the OSM download is partial) | 40.2 / 118.9 m | 25.2 / 107.2 | **14.1 / 96.7 m** |
| GLO-30 channel network (circular for the retrace) | 39.6 / 132.6 m | 21.4 / 127.2 | 3.7 / 36.3 m |

Per segment (GovMap median of medians): 40.3 -> 24.0 (offset only) -> 12.4 m; share within 30 m: 31% -> 77%.
The 5,417 retraced (D8) segments: GovMap median 37.9 -> 10.9 m. The 997 `shift_only` segments are poor against every
reference (GovMap median 61 m), they are listed in `desert_display_retrace_weak_segments.csv`.
Small streams (1,696 outside Judean; 145 fall back to offset-only): GovMap median 39.7 -> 12.8 m.
Junction gaps > 25 m (end of a segment to its downstream line): 210 -> 41 on the whole map. Of the 184 left in the
trace (segment ids as in the model), 180 already had a gap > 25 m in the old drawing: the model link points to a node
1-30 km away, so there is nothing to join. The check accepts a gap if it is <= 25 m, <= old gap + 25 m, or the old gap
was >= 150 m.
For scale, the reference layers differ from each other by 6-10 m (median).

## Known weak spots
- 997 `shift_only` segments (above) and 333 further segments > 60 m from GovMap/OSM, mostly where those layers have no channel at all (GovMap order >= 3 is missing on many wadis).
- OSM coverage in the desert is only 28%, GovMap 71%: the rest is judged by the DEM and by eye.
- `tools/check_duplicate_streams.py` now reports 102 near-parallel pairs (it reported none before; list in
  `desert_display_retrace_duplicate_pairs.csv`). The retrace puts two model segments on the same channel; this is not
  changed here (retiring a segment is a model-side decision).
- Extensions: 7 of the 13 re-attached; 10834, 10836, 10849, 10851, 10852, 10844 still start 0.4-2.3 km from the retraced end
  and have no D8 path to it; left as they were.
