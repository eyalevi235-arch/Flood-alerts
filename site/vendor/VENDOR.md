# Vendored libraries

Pinned, self-hosted, unmodified copies of the npm release files. Verify with: node tools/check_vendor_sri.js

| File | Source | SHA-256 |
|---|---|---|
| leaflet.js | Leaflet 1.9.4 (existing) | dc71f8a6880bc3ca1bd9fa8dc5f1af48c702dc510b0a78240a07c5feed7ce935 |
| leaflet.css | Leaflet 1.9.4 (existing) | a7837102824184820dfa198d1ebcd109ff6d0ff9a2672a074b9a1b4d147d04c6 |
| maplibre-gl-csp.js | maplibre-gl 5.24.1 dist/ (CSP build) | 2835432eb59578c24e9bc7fbcef6f6f03f2af3f60951b940db875125ff617ddb |
| maplibre-gl-csp-worker.js | maplibre-gl 5.24.1 dist/ (CSP build) | 58534d0ebbe8535cd22d19eb3739788898667390ab9b22b87edfe55b9c85d0a5 |
| maplibre-gl.css | maplibre-gl 5.24.1 dist/ | ab1e70d59ec40465bae7e7030da2f3ccf28133fd502e62bd598eefbadfd7a732 |
| leaflet-maplibre-gl.js | @maplibre/maplibre-gl-leaflet 0.1.4 dist/ | 1e6cf8cb3eb5fd909879aa1bf36a383fb506c9a5b2dbbfababce65a294dd1fcb |

MapLibre: maplibre-gl-csp.js plus maplibre-gl-csp-worker.js is the build that runs without blob: workers (CSP worker-src self). The worker file is loaded with maplibregl.setWorkerUrl and has no SRI (browsers do not support it for workers); its hash is checked by the tool above.
SRI (sha384) for the three files loaded with a script or link tag is in ML.sri in site/app.js.
