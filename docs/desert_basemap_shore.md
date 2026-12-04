# Dead Sea line ends reach the shoreline seen on the map (display only)

PR 100 used the ESA WorldCover 2021 water mask. The Dead Sea has receded since, so on the site's satellite basemap
(Esri World Imagery) several lines, Nahal David first, still stopped tens of metres before the water.

Method: around each line end that reaches the Dead Sea / Gulf of Eilat, the basemap tiles were classified internally
into water / land (dark water, turquoise shallows, surf). Only water patches that are part of the sea itself count;
ponds, sinkholes and the Dead Sea Works area are never a target. An end more than 10 m short gets a short straight
extension to the water edge (+3 m). Only the resulting line geometry is committed; no imagery is stored in the repo.
Nahal Roded (Eilat salt flat) is kept as is. Model coords, ids, areas, thresholds and calibration are unchanged. SW `flood-v81`.

| | main (PR 100) | this branch |
|---|---|---|
| line ends > 10 m before the basemap water edge | 10 | 0 |

Extended (gap before, m): Nahal David ext 10832 (22), Nahal Arugot ext 10852 (40), Nahal Hever ext 10842 (73),
seg 7 Tze'ruya (76), seg 10 (54), ext 10827 (80), ext 10831 (40), ext 10835 (16), ext 10843 (45), ext 10851 (11).

Left: seg 5 (Eilat) is a zero-length point in the sea and is not drawn.

Checks: display geometry (junction gaps 33, as main), duplicate streams, strict JSON, viewpoints, resnap (py + js),
20 unit tests - all OK. WorldCover check still 1 short (Roded, on purpose); share-then-split sweep unchanged (5).

Screenshots (zoom 17, left live, right this branch): `screenshots/desert_basemap_shore/pair_a_david.jpg`,
`pair_b_arugot.jpg`, `pair_c_hever.jpg`, `pair_d_tzruya.jpg`, `pair_e_10827.jpg`, `pair_f_seg10.jpg`.
