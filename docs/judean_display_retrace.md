# Judean Desert stream lines: display retrace (cop30-d8-v1)

Display geometry only. The model, thresholds, calibration and alerts are unchanged.

## Why
The desert layer was built from a GLO-90 mosaic that was merged with bounds on whole degrees, so every
cell sits half a pixel off: about 40 m west and 45 m north of the true channel. The lines were also coarse
(median vertex spacing 159 m; 319 of 601 Judean segments had an edge longer than 400 m), so straight
chords cut across ridges and bends.

## What changed
| File | Change |
|---|---|
| `site/data/channel_segments.geojson`, `data/channel_segments.geojson` | geometry of 596 Judean segments (same ids, order, properties) |
| `data/channel_segments.json.gz` | `coords_display` of the same 596 segments; `coords` and every other field unchanged |
| `site/data/small_streams_de.geojson` | 169 Judean small-stream hint lines (z >= 11) retraced so they meet the new lines |
| `site/data/channel_extensions_desert.geojson` | first vertex of 11 terminal extensions moved to the new terminal end (the overlapping head is cut) |
| `site/sw.js` | cache `flood-v76` |
| `tools/check_judean_display_geometry.py` | check: ids/order/properties unchanged, `coords` unchanged, site = coords_display, junction gaps <= 25 m |

The 5 zero-length terminal nodes (ids 1, 7, 8, 10, 13) are left as they are.

`coords` stays the old line on purpose: `engine/run_job.py` uses it for viewpoint-to-segment matching
(100 m), desert segment resolution and custom-point alerts. Moving it would change which segment some
points resolve to. That can be a separate, model-side PR.

## Method
1. Copernicus GLO-30 on its own pixel grid, reprojected to UTM 36N at 30 m; priority-flood fill and D8.
2. Head segments: start = the cell within 120 m of the old start (+40 E, -45 N) whose drainage area matches the
   segment area (0.4-2.5x).
3. Other segments start at the end cell of their main (largest) upstream segment, so a stream is one
   continuous line.
4. Follow D8 downstream; the end is the cell that best matches the old end and the old length.
5. Tributaries are cut or extended until they touch the downstream line or the main stem.
6. 3-cell smoothing, 5 m simplification, 5 decimals.
7. Overrides: 8478 and 8481 (Jordan valley farmland, where D8 on levelled fields leaves the channel) use the old line
   moved by the measured offset; 8486 continues from 8481 across the hidden segment 8484.

OpenStreetMap, the official stream layer on GovMap and Esri imagery were used only to check the result.
No geometry from them is in this change. Lines are derived from Copernicus DEM GLO-30
(© DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the
European Union and ESA; all rights reserved). The site already shows this credit.

## Result (596 segments >= 1 km2, distance sampled every 15 m)
| Reference | before median / p90 / <=30 m | after median / p90 / <=30 m |
|---|---|---|
| Official stream layer (GovMap, order >= 3) | 34.5 / 81.7 m / 45% | 8.2 / 23.2 m / 95% |
| OpenStreetMap waterways | 36.7 / 85.2 m | 9.7 / 26.6 m |
| GLO-30 channel network | 35.3 / 82.7 m | 6.4 / 17.3 m |

Small streams (169): GovMap median 35.9 -> 8.1 m, p90 82.7 -> 25.4 m.
Junction gaps (end of a segment to its downstream line): max 363 m -> 24.7 m.
For scale, the reference layers differ from each other by 6-10 m (median).
