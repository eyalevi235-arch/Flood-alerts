# Desert lines reaching the Dead Sea / their junction (4.12.2026)

Display only (`coords_display`, both GeoJSON copies, desert extensions). Model, ids, `coords`, thresholds unchanged. SW cache flood-v79.

- Nahal Arugot: segment 9318 stopped at Rd 90 and its extension (10852) started 1.7 km further south. The extension now starts at 9318's end and follows the GLO-30 least-cost path to the Dead Sea water (1.66 km), inside a 150 m corridor around the mapped lower course (OSM, used only to place the corridor).
- Extensions 10849 and 10851 also started 0.4 / 1.4 km away from their source segment; rebuilt from the segment end to the water.
- Terminal segments near the Dead Sea that stopped short of the water extended to the first Dead Sea water cell (lakes/ponds >= 0.45 km2 in ESA WorldCover; small pools ignored; Dead Sea Works plant/pond area excluded): 7, 10, 682 (Nahal al-Muraya), 1878, 6332 (Nahal Qumran, 6.4 km across the mud flats).
- Segments that stopped short of the stream they flow into: extended along the D8 path to the nearest line (464, mostly 25-60 m). Ones that check_duplicate_streams flagged went back to the previous line.

| | before (live, PR 98) | after |
|---|---|---|
| Lines ending short of the Dead Sea water | 8 (5 segments + 3 misplaced extensions) | 1 (segment 2220: only path climbs) |
| Dangling ends (> 25 m from any line) | 64 | 25 |
| Straight chords > 300 m (seg/small/ext) | 209 / 6 / 1 | 212 / 6 / 2 |
| Near-parallel pairs | 18 | 22 |

Also: the forecast-only popup line is now just «תחזית בלבד – המכ״ם לא זיהה גשם» in all regions (site/tap.js).
