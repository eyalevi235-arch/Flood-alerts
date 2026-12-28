/* Oasis deck radar panel. Loaded only for ?theme=oasis&layout=deck.
   The frame feed is fetched when the panel opens. A missing or stale feed
   shows that the radar image is unavailable. Sample frames are never used. */
(function () {
  'use strict';
  var root = document.documentElement;
  if (root.getAttribute('data-theme') !== 'oasis' || root.getAttribute('data-layout') !== 'deck') return;

  var FEED = 'https://raw.githubusercontent.com/eyalevi235-arch/Flood-alerts/radar-live/radar_live/frames/manifest.json';
  var STALE_MS = 40 * 60 * 1000;
  var ISRAEL = [[29.45, 34.15], [33.40, 35.95]];
  var PLAY_MS = 700;
  var map = null;
  var overlay = null;
  var frames = [];
  var index = 0;
  var timer = 0;
  var loading = false;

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

  function showFrame(next) {
    if (!frames.length || !map) return;
    index = (next + frames.length) % frames.length;
    var frame = frames[index];
    if (overlay) map.removeLayer(overlay);
    overlay = L.imageOverlay(frame.url, frame.bounds, {opacity: 0.88, interactive: false, alt: ''});
    overlay.addTo(map);
    timeEl.textContent = israelTime(frame.utc);
    scrub.value = String(index);
    scrub.setAttribute('aria-valuetext', israelTime(frame.utc));
  }

  function setUnavailable() {
    stopPlay();
    frames = [];
    stage.hidden = true;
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

  function ensureMap(bounds) {
    if (map) {
      map.invalidateSize();
      map.fitBounds(ISRAEL, {padding: [8, 8]});
      return;
    }
    map = L.map(mapEl, {zoomControl: true, attributionControl: true, scrollWheelZoom: false});
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 12,
      attribution: 'Tiles &copy; Esri'
    }).addTo(map);
    map.fitBounds(ISRAEL, {padding: [8, 8]});
  }

  function loadFeed() {
    if (loading) return;
    loading = true;
    empty.hidden = false;
    empty.textContent = 'טוען את תמונת המכ״ם';
    stage.hidden = true;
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
      stage.hidden = false;
      scrub.max = String(frames.length - 1);
      ensureMap(bounds);
      showFrame(frames.length - 1);
      setTimeout(function () { if (map) map.invalidateSize(); }, 60);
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

  var panel = document.createElement('section');
  panel.id = 'oasis-radar';
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', 'oasis-radar-title');

  var sheet = document.createElement('div');
  sheet.className = 'oasis-radar-sheet';
  var head = document.createElement('div');
  head.className = 'oasis-radar-head';
  var title = document.createElement('h2');
  title.id = 'oasis-radar-title';
  title.textContent = 'מכ״ם גשם';
  var closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'oasis-radar-close';
  closeBtn.setAttribute('aria-label', 'סגירה');
  closeBtn.textContent = 'סגירה';
  head.appendChild(title);
  head.appendChild(closeBtn);

  var empty = document.createElement('p');
  empty.className = 'oasis-radar-empty';
  empty.hidden = true;

  var stage = document.createElement('div');
  stage.className = 'oasis-radar-stage';
  stage.hidden = true;
  var mapEl = document.createElement('div');
  mapEl.id = 'oasis-radar-map';
  mapEl.setAttribute('aria-label', 'מפת מכ״ם גשם');
  var note = document.createElement('p');
  note.className = 'oasis-radar-note';
  note.textContent = 'גשם בעשר הדקות שלפני זמן התמונה';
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

  var legend = document.createElement('div');
  legend.className = 'oasis-radar-legend';
  legend.setAttribute('aria-label', 'עוצמת הגשם, מחלש עד חזק');
  var legendBar = document.createElement('span');
  legendBar.className = 'oasis-radar-legend-bar';
  legendBar.setAttribute('aria-hidden', 'true');
  var weak = document.createElement('span');
  weak.textContent = 'חלש';
  var strong = document.createElement('span');
  strong.textContent = 'חזק';
  legend.appendChild(weak);
  legend.appendChild(legendBar);
  legend.appendChild(strong);

  var credit = document.createElement('p');
  credit.className = 'oasis-radar-credit';
  credit.textContent = 'מקור: השירות המטאורולוגי';

  stage.appendChild(mapEl);
  stage.appendChild(note);
  stage.appendChild(timeEl);
  stage.appendChild(controls);
  stage.appendChild(legend);
  sheet.appendChild(head);
  sheet.appendChild(empty);
  sheet.appendChild(stage);
  sheet.appendChild(credit);
  panel.appendChild(sheet);
  document.body.appendChild(panel);

  function placeOpenButton() {
    var headEl = document.querySelector('#preview-deck .deck-head');
    if (headEl && openBtn.parentNode !== headEl) headEl.appendChild(openBtn);
  }

  function openPanel() {
    placeOpenButton();
    panel.hidden = false;
    document.body.classList.add('oasis-radar-open');
    closeBtn.focus();
    loadFeed();
  }

  function closePanel() {
    stopPlay();
    panel.hidden = true;
    document.body.classList.remove('oasis-radar-open');
    openBtn.focus();
  }

  openBtn.addEventListener('click', openPanel);
  closeBtn.addEventListener('click', closePanel);
  panel.addEventListener('click', function (ev) {
    if (ev.target === panel) closePanel();
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && !panel.hidden) closePanel();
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

  placeOpenButton();
  if (!openBtn.parentNode) {
    var tries = 0;
    var wait = setInterval(function () {
      placeOpenButton();
      if (openBtn.parentNode || ++tries > 40) clearInterval(wait);
    }, 100);
  }
})();
