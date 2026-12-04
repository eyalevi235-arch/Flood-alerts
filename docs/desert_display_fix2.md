# Desert display fix 2 (4.12.2026)

Display-only clean-up on top of v77 (PR 97), after Eyal's screenshots of 4 places. `coords`, ids, area, thresholds, model and alerts are unchanged; only `coords_display`, the two GeoJSON copies, small streams, desert extensions and `hidden=1` change. SW cache flood-v78.

## The 4 places
| Place | Line | Problem | Fix |
|---|---|---|---|
| 1. NW Dead Sea, Nahal Mishmar fan (31.38N 35.37E) | extension 10831 | V-shaped straight chord across the fan to Rd 90 | DEM least-cost path inside a 120 m corridor along the active bed (bed position checked on imagery; vertices from GLO-30) |
| 2. Dark massif near Rd 90 (31.26N 35.358E) | extension 10834 | loop south around the massif and back up | D8 path from GLO-30 straight through the gorge (matches GovMap/OSM) |
| 3. Ein Bokek | segment 10820 | 2-point line in the pond | hidden (fully in water) |
| 4. Sodom / Dead Sea Works | 10725, 10746 hidden; 10754, 10724, 9488, 10685 clipped at the pond/plant edge; extension 10844 removed (drawn uphill 240 m) | lines across ponds and plant | clipped or hidden |

## Sweep (all desert display lines, v77 -> this branch)
| Class | v77 | after |
|---|---|---|
| Straight chord > 300 m (DEM bump > 10 m or off-channel), segments / small / ext | 500 / 22 / 2 | 209 / 6 / 1 |
| - of which crossing a ridge (bump > 10 m) | 64 | 21 |
| Climb > 20 m along the line, seg / small / ext | 100 / 9 / 9 | 90 / 9 / 5 |
| In water > 60 m (ESA WorldCover 2021), seg / small / ext | 17 / 7 / 4 | 5 / 2 / 0 (reservoirs the stream flows through) |
| On Dead Sea Works built area > 60 m | 5 / 2 / 2 | 1 / 0 / 0 |
| Near-parallel pairs (< 60 m over > 300 m) | 32 | 18 (mostly converging tributaries at a junction) |
| Dangling ends (> 25 m from any line, not at water) | 160 | 63 |

Method: D8 trace from the line's own start (GLO-30) when it reaches the line's end within 60 m, else least-cost path on GLO-30 (height above local floor + channel term), same end points, other lines kept > 50 m away. A new line is accepted only if it has no ridge chord, does not climb more than before, is not further from GovMap/OSM (verification only), and does not create a parallel pair. Retraces that `check_duplicate_streams.py` or the junction check flag go back to the v77 line.

Left (see `desert_display_fix2_left.csv`): 195 flat straight lines (no channel in the 30 m DEM: Arava floor, fans, farmland; 43 of them are within 30 m of GovMap/OSM), 21 ridge chords and 86 climbs where the end point itself sits on a bank, 63 dangling ends (gap > 1.5 km or no climb-free path), 18 parallel pairs. The extension east of Rd 90 to the shore at Nahal Mishmar is still straight segments on the mud flats.
GovMap, OSM and imagery were used only for checking; nothing from them is in the repo.
