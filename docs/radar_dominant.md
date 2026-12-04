# Radar-dominant desert percentage (prepared 4.12.2026, NOT live)

Eyal's request: the radar decides; a forecast alone (for example 15 h ahead) must not give a high chance. Forecast weight is low (max about 20%) and forecast-only streams are drawn faded and yellow, never red.

## Rule on the VM (`DESERT_RULE=radar_dom`, rolls back with `touch ~/radar_live/NO_RADAR_DOM`)
- Radar sees rain = last-3-hour radar rain >= 0.5 mm, or the radar LR is above its threshold. A thin trace from earlier hours no longer counts (the old gate used 6 hours; that is why Tekoa showed 51% on a dry day).
- Radar sees rain: the radar part (LR, prior-corrected) combines with the forecast; forecast above 20% only counts in proportion to how much rain the radar sees (0.5 mm = 0, 3 mm or more = full).
- No rain: forecast-only value, `min(p_base * lead weight, 0.20)`. The lead weight is 1 up to 6 h and falls to 0.5 at 18 h.
- `dm=1` only when the radar confirms rain and p >= 0.086. Forecast-only values get `dm=0`, so `from_radar=0` and the site draws them faded and yellow.

## Actions side (repo variables, all default off)
- `RADAR_DOMINANT_MODE=on`: `from_radar=1` only for `dm=1`; every other desert value (ICON-only index, radar off or stale, outside the 160 km range) is capped at 0.20, also desert basin fill and desert alerts without a radar decision; `radar_up` compares with `min(p_base, 0.20)`.
- `PUSH_FOLLOW_RADAR=on`: phone push for desert viewpoints and saved points on a segment follows the radar decision: `dm=1` pushes with the segment percentage ("המכ״ם רואה גשם"), `dm=0` never pushes. Viewpoints without a segment within 100 m use the largest segment of their basin (35 of 36 desert viewpoints are mapped).
- `PUSH_NO_RADAR=icon|none` (default none, approved by Eyal 4.12): desert points without any radar decision (no radar this run, outside the 160 km range, saved points without a segment) are silenced. `icon` would keep the ICON forecast alert.

## Site (always on once deployed)
A forecast-only line (desert, and also north/center) is faded and yellow, never orange or red; the popup says it is forecast-only and the weight is low.
