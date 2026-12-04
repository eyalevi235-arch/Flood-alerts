# Rest of the desert (Negev, Arava, north Negev): display retrace (cop30-d8-v1)

Display geometry only. The model, thresholds, calibration, alerts and every `coords` field are unchanged.
Same method and rules as the Judean retrace (`docs/judean_display_retrace.md`, PR 96); Judean lines are not touched.

## What changed
| File | Change |
|---|---|
| `site/data/channel_segments.geojson`, `data/channel_segments.geojson` | geometry of 6,427 non-Judean desert segments (same properties); 37 hidden duplicates are no longer drawn |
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
or cannot be joined to its neighbours. Rules (automatic): farther than 30 m from the independent references and
more than 15 m worse than the offset-corrected old line; no reference and the trace is more than 2.5x longer or
less than 0.4x of the old one; no join with the downstream line although the old drawing had one; a junction
gap that grew; **or the trace moved more than 150 m (100 m inside a duplicate pair) from its own old line without being
backed by a reference** (the trace had drifted onto another channel). 1,213 segments (19%) ended up this way:
flat, braided, farmed or built-up reaches (Arava floor, airfields, Timna, Yotvata, Beer Sheva/Rahat outskirts) and the
drifted ones. Many drifted ones are long straight chords in the old drawing, so they still look crude.

## Duplicate lines (tools/check_duplicate_streams.py)
The first version put two model segments on one channel in 102 places (0 on main: the 45 m offset had hidden them).
- 41 pairs were drift: the retrace of one segment had run onto a neighbour's channel (its drainage area does not fit the
  channel it was drawn on, and its own old line was far away). Those segments keep their old line (offset corrected).
- The other pairs, plus 9 that surfaced after that, 70 in all, are real overlaps (two model segments whose old lines also
  lay on one channel, mostly short stubs at confluences and small tributaries on a big stem). They were handled with the
  repo's own `check_duplicate_streams.py --write`: 37 model segments get `hidden=1` (display only, as in PR 56; `coords`,
  ids and every other field unchanged), 15 lines are trimmed, 17 small-stream hint lines are removed.
- Three segments lost the head of their downstream segment to a trim; each got a straight display connector (84, 412, 425 m).
- The check now passes. All of it is in `desert_display_retrace_duplicate_pairs.csv` (first run, with the resolution).

OpenStreetMap, the official stream layer on GovMap and satellite imagery were used only to check the result.
No geometry from them is in this change. Lines are derived from Copernicus DEM GLO-30
(© DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the
European Union and ESA; all rights reserved).

## Result (6,422 segments >= 1 km2, outside the Judean box; distance sampled every 15 m)
| Reference | old: median / p90 / <=30 m | old line + offset | new |
|---|---|---|---|
| Official stream layer (GovMap, order >= 3; 71% of points have a reference) | 39.5 / 107.9 m / 39% | 24.7 / 93.9 / 58% | **13.0 / 80.0 m / 76%** |
| OpenStreetMap waterways (28% coverage: the OSM download is partial) | 40.2 / 118.9 m | 25.2 / 107.2 | **14.1 / 98.1 m** |
| GLO-30 channel network (circular for the retrace) | 39.6 / 132.6 m | 21.4 / 127.2 | 4.0 / 74.7 m |

Per segment (GovMap median of medians): 40.3 -> 24.0 (offset only) -> 12.6 m; share within 30 m: 31% -> 76%.
The 5,201 retraced (D8) segments: GovMap median 37.5 -> 10.7 m. The 1,213 `shift_only` segments are poor against
every reference (GovMap median 59 m); they are listed in `desert_display_retrace_weak_segments.csv`.
Small streams (1,696 outside Judean; 138 fall back to offset-only): GovMap median 39.7 -> 12.8 m.
Junction gaps > 25 m (end of a segment to its downstream line or any neighbouring drawing): 210 -> 45 on the whole map.
Of the 210 left in the trace, 208 already had a gap > 25 m in the old drawing: the model link points to a node 1-30 km
away, so there is nothing to join. The check accepts a gap if it is <= 25 m, <= old gap + 25 m, the old gap was >= 150 m,
or the end touches another drawn line.
For scale, the reference layers differ from each other by 6-10 m (median).

## Known weak spots
- 1,213 `shift_only` segments (above) and 306 further segments > 60 m from GovMap/OSM, mostly where those layers have no channel at all (GovMap order >= 3 is missing on many wadis).
- OSM coverage in the desert is only 28%, GovMap 71%: the rest is judged by the DEM and by eye.
- Hidden duplicates are model segments that no longer show on the map; a tributary stub that really exists is not drawn
  (list in the CSV). Retracing those onto their own small channel needs finer data than GLO-30.
- Extensions: 7 of 13 re-attached. 10834, 10836, 10844, 10849, 10851, 10852 stay as they were: their start is 0.4-2.3 km
  from the end of their segment (the same gap as in the old drawing) and the extension is an estimate lying off every
  D8 channel (drainage area ~0), so no flow path joins them. They are not part of this change.
