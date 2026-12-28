/* Oasis deck radar on the main map.
   The button stays hidden until a fresh frame feed exists.
   Frames load only when the radar view opens. Sample frames are never used.
   Basins and streams stay the site's own layers; the radar sits underneath. */
(function () {
  'use strict';
  var root = document.documentElement;
  if (root.getAttribute('data-theme') !== 'oasis' || root.getAttribute('data-layout') !== 'deck') return;

  var FEED = 'https://raw.githubusercontent.com/eyalevi235-arch/Flood-alerts/radar-live/radar_live/frames/manifest.json';
  var STALE_MS = 90 * 60 * 1000;
  var PLAY_MS = 700;
  var overlay = null;
  var frames = [];
  var index = 0;
  var timer = 0;
  var loading = false;
  var open = false;
  var radarOn = true;
  var opacity = 0.38;
  var basinsWas = null;

  function mainMap() {
    return window.__floodPreviewMap || null;
  }

  function israelTime(iso) {
    return new Intl.DateTimeFormat('he-IL', {
      timeZone: 'Asia/Jerusalem',
      day: 'numeric',
      month: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(new Date(iso));
  }

  function feedBase(url) {
    return url.slice(0, url.lastIndexOf('/') + 1);
  }

  function stopPlay() {
    if (timer) clearInterval(timer);
    timer = 0;
    playBtn.textContent = 'נגן';
    playBtn.setAttribute('aria-pressed', 'false');
  }

  function ensurePane(map) {
    if (map.getPane('radarPane')) return;
    var pane = map.createPane('radarPane');
    pane.style.zIndex = 350;
    pane.style.pointerEvents = 'none';
  }

  function paintRadar() {
    var map = mainMap();
    if (!map || !frames.length) return;
    ensurePane(map);
    var frame = frames[index];
    if (!overlay) {
      overlay = L.imageOverlay(frame.url, frame.bounds, {
        pane: 'radarPane',
        opacity: radarOn ? opacity : 0,
        interactive: false,
        alt: ''
      });
    } else {
      overlay.setUrl(frame.url);
      overlay.setOpacity(radarOn ? opacity : 0);
    }
    if (radarOn) {
      if (!map.hasLayer(overlay)) overlay.addTo(map);
    } else if (map.hasLayer(overlay)) {
      map.removeLayer(overlay);
    }
    if (typeof raiseOverlays === 'function') raiseOverlays();
    timeEl.textContent = israelTime(frame.utc);
    scrub.value = String(index);
    scrub.setAttribute('aria-valuetext', israelTime(frame.utc));
  }

  function showFrame(next) {
    if (!frames.length) return;
    index = (next + frames.length) % frames.length;
    paintRadar();
  }

  function clearRadar() {
    var map = mainMap();
    if (overlay && map && map.hasLayer(overlay)) map.removeLayer(overlay);
    overlay = null;
  }

  function setUnavailable() {
    stopPlay();
    frames = [];
    clearRadar();
    live.hidden = true;
    empty.hidden = false;
    empty.textContent = 'תמונת המכ״ם אינה זמינה כרגע';
  }

  function validManifest(data) {
    if (!data || data.schema !== 1 || !data.bounds || !Array.isArray(data.frames) || !data.frames.length) return false;
    var b = data.bounds;
    if (![b.south, b.west, b.north, b.east].every(function (n) { return typeof n === 'number' && isFinite(n); })) return false;
    if (!(b.south < b.north && b.west < b.east)) return false;
    var updated = Date.parse(data.updated_utc || '');
    if (!isFinite(updated) || Date.now() - updated > STALE_MS) return false;
    return data.frames.every(function (frame) {
      return frame && typeof frame.file === 'string' && /^[0-9]{12}\.png$/.test(frame.file) && isFinite(Date.parse(frame.utc || ''));
    });
  }

  function showBasins() {
    var box = document.getElementById('basins');
    if (!box) return;
    if (basinsWas === null) basinsWas = box.checked;
    if (!box.checked) {
      box.checked = true;
      box.dispatchEvent(new Event('change'));
    } else if (typeof applyBasinsVisibility === 'function') {
      applyBasinsVisibility();
    }
  }

  function restoreBasins() {
    var box = document.getElementById('basins');
    if (!box || basinsWas === null) return;
    if (box.checked !== basinsWas) {
      box.checked = basinsWas;
      box.dispatchEvent(new Event('change'));
    }
    basinsWas = null;
  }

  function showMap() {
    if (window.innerWidth >= 900) return;
    var btn = document.querySelector('.deck-dock button[data-deck="map"]');
    if (btn) btn.click();
  }

  function loadFeed() {
    if (loading) return;
    loading = true;
    empty.hidden = false;
    empty.textContent = 'טוען את תמונת המכ״ם';
    live.hidden = true;
    fetch(FEED, {cache: 'no-store'}).then(function (res) {
      if (!res.ok) throw new Error('missing');
      return res.json();
    }).then(function (data) {
      if (!validManifest(data)) throw new Error('stale');
      var base = feedBase(FEED);
      var bounds = [[data.bounds.south, data.bounds.west], [data.bounds.north, data.bounds.east]];
      frames = data.frames.map(function (frame) {
        return {utc: frame.utc, url: base + frame.file, bounds: bounds};
      });
      empty.hidden = true;
      live.hidden = false;
      scrub.max = String(frames.length - 1);
      radarOn = true;
      toggleBtn.textContent = 'הסתר מכ״ם';
      toggleBtn.setAttribute('aria-pressed', 'true');
      index = frames.length - 1;
      paintRadar();
    }).catch(function () {
      setUnavailable();
    }).then(function () {
      loading = false;
    });
  }

  var openBtn = document.createElement('button');
  openBtn.type = 'button';
  openBtn.id = 'oasis-radar-open';
  openBtn.className = 'oasis-radar-open';
  openBtn.textContent = 'מכ״ם גשם';
  openBtn.hidden = true;

  // Same toggle inside the map tab. Shown only when the feed is fresh, like the cards button.
  var mapBtn = document.createElement('button');
  mapBtn.type = 'button';
  mapBtn.id = 'oasis-radar-map';
  mapBtn.className = 'oasis-radar-map';
  mapBtn.textContent = 'מכ״ם גשם';
  mapBtn.setAttribute('aria-pressed', 'false');
  mapBtn.setAttribute('aria-controls', 'oasis-radar');
  mapBtn.hidden = true;
  var lastTrigger = null;

  var bar = document.createElement('section');
  bar.id = 'oasis-radar';
  bar.hidden = true;
  bar.setAttribute('aria-labelledby', 'oasis-radar-title');

  var head = document.createElement('div');
  head.className = 'oasis-radar-head';
  var title = document.createElement('h2');
  title.id = 'oasis-radar-title';
  title.textContent = 'מכ״ם גשם';
  var closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'oasis-radar-close';
  closeBtn.textContent = 'סגירה';
  head.appendChild(title);
  head.appendChild(closeBtn);

  var empty = document.createElement('p');
  empty.className = 'oasis-radar-empty';
  empty.hidden = true;

  var live = document.createElement('div');
  live.className = 'oasis-radar-live';
  live.hidden = true;
  var timeEl = document.createElement('p');
  timeEl.className = 'oasis-radar-time';
  timeEl.id = 'oasis-radar-time';
  var controls = document.createElement('div');
  controls.className = 'oasis-radar-controls';
  var playBtn = document.createElement('button');
  playBtn.type = 'button';
  playBtn.className = 'oasis-radar-play';
  playBtn.textContent = 'נגן';
  playBtn.setAttribute('aria-pressed', 'false');
  var scrub = document.createElement('input');
  scrub.type = 'range';
  scrub.min = '0';
  scrub.max = '0';
  scrub.value = '0';
  scrub.setAttribute('aria-label', 'בחירת זמן התמונה');
  controls.appendChild(playBtn);
  controls.appendChild(scrub);

  var tools = document.createElement('div');
  tools.className = 'oasis-radar-tools';
  var toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'oasis-radar-toggle';
  toggleBtn.textContent = 'הסתר מכ״ם';
  toggleBtn.setAttribute('aria-pressed', 'true');
  var opacityLabel = document.createElement('label');
  opacityLabel.className = 'oasis-radar-opacity';
  opacityLabel.textContent = 'שקיפות';
  var opacityInput = document.createElement('input');
  opacityInput.type = 'range';
  opacityInput.min = '20';
  opacityInput.max = '90';
  opacityInput.value = '38';
  opacityInput.setAttribute('aria-label', 'שקיפות המכ״ם');
  opacityLabel.appendChild(opacityInput);
  tools.appendChild(toggleBtn);
  tools.appendChild(opacityLabel);

  var legend = document.createElement('div');
  legend.className = 'oasis-radar-legend';
  legend.setAttribute('aria-label', 'עוצמת הגשם, מחלש עד חזק');
  var weak = document.createElement('span');
  weak.textContent = 'חלש';
  var legendBar = document.createElement('span');
  legendBar.className = 'oasis-radar-legend-bar';
  legendBar.setAttribute('aria-hidden', 'true');
  var strong = document.createElement('span');
  strong.textContent = 'חזק';
  legend.appendChild(weak);
  legend.appendChild(legendBar);
  legend.appendChild(strong);

  var credit = document.createElement('p');
  credit.className = 'oasis-radar-credit';
  credit.textContent = 'מקור: השירות המטאורולוגי';

  live.appendChild(timeEl);
  live.appendChild(controls);
  live.appendChild(tools);
  live.appendChild(legend);
  bar.appendChild(head);
  bar.appendChild(empty);
  bar.appendChild(live);
  bar.appendChild(credit);
  document.body.appendChild(bar);

  function placeOpenButton() {
    var headEl = document.querySelector('#preview-deck .deck-head');
    if (headEl && openBtn.parentNode !== headEl) headEl.appendChild(openBtn);
    var mapPage = document.getElementById('p-map');
    if (mapPage && mapBtn.parentNode !== mapPage) {
      mapPage.appendChild(mapBtn);
      if (window.L && L.DomEvent) L.DomEvent.disableClickPropagation(mapBtn);
    }
  }
  function syncButtons() {
    mapBtn.setAttribute('aria-pressed', open ? 'true' : 'false');
    mapBtn.classList.toggle('is-on', open);
    openBtn.setAttribute('aria-pressed', open ? 'true' : 'false');
  }

  function probeFeed() {
    fetch(FEED, {cache: 'no-store'}).then(function (res) {
      if (!res.ok) throw new Error('missing');
      return res.json();
    }).then(function (data) {
      if (!validManifest(data)) throw new Error('stale');
      openBtn.hidden = false;
      mapBtn.hidden = false;
      placeOpenButton();
    }).catch(function () {
      openBtn.hidden = true;
      mapBtn.hidden = true;
      if (open) closeRadar();
    });
  }

  function openRadar() {
    placeOpenButton();
    open = true;
    bar.hidden = false;
    document.body.classList.add('oasis-radar-on');
    syncButtons();
    showMap();
    showBasins();
    var map = mainMap();
    if (map && map.invalidateSize) {
      var fitIsrael = function () {
        map.invalidateSize();
        map.fitBounds([[29.45, 34.15], [33.40, 35.95]], {padding: [12, 12], animate: false});
      };
      fitIsrael();
      requestAnimationFrame(function () {
        fitIsrael();
        requestAnimationFrame(fitIsrael);
      });
      setTimeout(fitIsrael, 320);
    }
    loadFeed();
  }

  function closeRadar() {
    stopPlay();
    open = false;
    clearRadar();
    bar.hidden = true;
    document.body.classList.remove('oasis-radar-on');
    restoreBasins();
    syncButtons();
    var back = lastTrigger && !lastTrigger.hidden && lastTrigger.offsetParent ? lastTrigger : (mapBtn.offsetParent ? mapBtn : openBtn);
    if (back && back.focus) back.focus();
  }

  openBtn.addEventListener('click', function () { lastTrigger = openBtn; openRadar(); });
  mapBtn.addEventListener('click', function () {
    lastTrigger = mapBtn;
    if (open) closeRadar();
    else openRadar();
  });
  closeBtn.addEventListener('click', closeRadar);
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && open) closeRadar();
  });
  playBtn.addEventListener('click', function () {
    if (!frames.length) return;
    if (timer) {
      stopPlay();
      return;
    }
    playBtn.textContent = 'עצור';
    playBtn.setAttribute('aria-pressed', 'true');
    timer = setInterval(function () { showFrame(index + 1); }, PLAY_MS);
  });
  scrub.addEventListener('input', function () {
    stopPlay();
    showFrame(Number(scrub.value) || 0);
  });
  toggleBtn.addEventListener('click', function () {
    radarOn = !radarOn;
    toggleBtn.textContent = radarOn ? 'הסתר מכ״ם' : 'הצג מכ״ם';
    toggleBtn.setAttribute('aria-pressed', radarOn ? 'true' : 'false');
    paintRadar();
  });
  opacityInput.addEventListener('input', function () {
    opacity = Math.max(0.2, Math.min(0.9, Number(opacityInput.value) / 100));
    if (overlay) overlay.setOpacity(radarOn ? opacity : 0);
  });

  placeOpenButton();
  if (!openBtn.parentNode) {
    var tries = 0;
    var wait = setInterval(function () {
      placeOpenButton();
      if (openBtn.parentNode || ++tries > 40) clearInterval(wait);
    }, 100);
  }
  probeFeed();
})();
