# Desert lines touch the water; Hever / Holed single line (display only)

Display-only change. Model `coords`, ids, areas, thresholds (0.086) and calibration are unchanged.
SW cache `flood-v80`.

## 1. Line ends at the Dead Sea / Gulf of Eilat must touch the water

Rule: a line that ends at the Dead Sea or the Gulf of Eilat must end within 15 m of the water
(ESA WorldCover 2021 water, large water bodies only, Dead Sea Works ponds/plant box excluded).
Short lines are extended along the Copernicus GLO-30 channel (least-cost path) to the shoreline.

| | main (v79) | this branch |
|---|---|---|
| lines ending > 15 m from the water | 8 | 1 |

Extended: Nahal David (ext 10832, was 45 m short), ext 10833 (52 m), ext 10837 (52 m), ext 10848 (27 m),
Nahal Shlomo (seg 5769, 320 m), Nahal Gishron (seg 8282, 2.5 km - ends at the coast by the Taba crossing).
Left on purpose: Nahal Roded (seg 7567) - it flows into the Eilat salt flat, and the path to the sea ran through ponds.

## 2. Nahal Hever and Nahal Holed: one line after the confluence

Nahal Holed joins Nahal Hever at 35.3540, 31.4178 (OSM shows the same junction). The Holed extension
(ext 10850) started at that point, ran about 3.6 km in Hever's channel on top of Hever's line (ext 10842), and then
split away to the north-east. Its lower course is removed; Holed now ends at the confluence and only Hever's line
continues to the Dead Sea. Hever's own lower course matches the reference lines (median 0 m to OSM) better than
the removed branch (64 m).

Whole-desert sweep for the same pattern (two lines < 45 m apart for >= 200 m, then > 100 m apart for >= 200 m):
main 9 hits -> 5. The 4 pairs left share only 200-240 m (lines that cross at a small angle), not a channel:
seg 4814/1883, seg 7974/6442, seg 10614/1742, ext 10829/small stream 1109.

## Checks

check_display_geometry (junction gaps 33, same as main), check_duplicate_streams, check_json_strict,
check_viewpoint_stream_distance, check_point_resnap (py + js), stream_editor unit tests (20): all OK.
General desert sweep (chords, climbs, water, parallel pairs, dangling ends): no change vs main.

Note: `site/data/fans.geojson` fan FD126 (Nahal Holed) still lists `ext_on_fan: 10850`; the site does not read this field.

## Screenshots (left: live site, right: this branch)

- Nahal David mouth: `screenshots/desert_touch/pair_a_david.jpg`
- Hever / Holed: `screenshots/desert_touch/pair_b_hever_holed.jpg`, `pair_c_hever_mouth.jpg`
- Nahal Shlomo: `pair_d_shlomo.jpg`; Nahal Gishron: `pair_e_gishron.jpg`; ext 10833: `pair_f_10833.jpg`
