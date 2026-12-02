# North/center alert thresholds per sub-region (2.12.2026)

Approved by Eyal 2.12.2026 10:47 (Israel time): north-east **0.25**, center **0.3**. Desert 0.086 is unchanged. No model, Platt or dry-gate change.

- Threshold = the calibrated basin probability `p` (the number the site shows), after the 3 mm dry gate.
- Config: `model/nondesert_alert_thr.json` (`thr.ne`, `thr.center`, `ne_b2`, `ne_sids`). `engine/nondesert.py` reads it; `site/data/config.json` publishes `north_alert_thr {center, ne}`.
- Sub-region = basin id // 1000 in `ne_b2` (Galilee 1-7, Kishon 8, Upper Jordan 30, Kinneret / Yarmouk / Beit She'an 31-36, Jordan valley 38-48) or id in `ne_sids` (OSM river mouths: Dishon, Kziv, Saar, Pazael, Bezek, Kishon mouth); everything else is center.
- Published tags: `risk_nondesert.geojson` properties `sub` + `thr`; `segment_risk_nondesert.json` `sub` array (1 = ne, 0 = center, null = gap); `alerts_latest.json` north entries `sub` + `thr`.
- Site: `thrFor({region:'north_center', sub})` in `site/app.js` (lines, radar glow, alerts list) and `atAlertThr(prob, region, sub)` in `site/tap.js` (popups, duration line, my points). A personal threshold still wins. Missing config or tag = 0.3 (previous behavior).
- Alerts list / push candidates: a basin is an alert when `round(p, 3) >= thr[sub]` (before: raw >= 0.1934, about p 0.371). `nondesert_metrics.json` is untouched and only used by the legacy path.
- Accuracy badge: `site/data/segment_accuracy.json` `north_center` block recomputed at the same thresholds (percent / confidence / color only).

## Rollback
1. Fast, no code change: set the repository variable `ND_SUBREGION_THR` to `0` (Settings → Secrets and variables → Actions → Variables); the hourly workflow passes it to the engine (default 1). The engine returns to display threshold 0.3 everywhere and alert = raw >= 0.1934. Tags stay published but both thresholds read 0.3.
2. Or edit `model/nondesert_alert_thr.json`: `"thr": {"ne": 0.3, "center": 0.3}` (display/alerts at 0.3 everywhere).
3. Full: revert the PR (restores `segment_accuracy.json`, sw cache version and all code).
The badge file is static: after 1 or 3, restore the previous `north_center` block (git revert of that file) if you want the old 89% numbers.

## Tests
`python -m unittest engine.test_nondesert_subregion` (from `engine/`: `python -m unittest test_nondesert_subregion`).
