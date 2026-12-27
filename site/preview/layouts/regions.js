/* Regions layout: choose a landscape, then open the existing map on that view.
   Uses the already created Leaflet map only to pan/zoom. No data or model changes. */
(function () {
  'use strict';
  if (document.documentElement.getAttribute('data-layout') !== 'regions') return;

  var REGIONS = [
    {id: 'judea', name: 'מדבר יהודה', blurb: 'נחלי המדבר היורדים אל ים המלח.', bounds: [[31.12, 35.12], [31.88, 35.58]]},
    {id: 'deadsea', name: 'ים המלח והערבה', blurb: 'מורדות מזרחיים, כיכר סדום והערבה הצפונית.', bounds: [[30.15, 35.05], [31.25, 35.58]]},
    {id: 'negev', name: 'הנגב והדרום', blurb: 'אגנים רחבים, נחל צין והדרך לאילת.', bounds: [[29.45, 34.25], [31.15, 35.25]]},
    {id: 'north', name: 'צפון ומרכז', blurb: 'נחלי איתן ואכזב מצפון לקו המדבר.', bounds: [[31.85, 34.55], [33.35, 35.90]]},
    {id: 'all', name: 'כל הארץ', blurb: 'המבט הרגיל על כל אזור הכיסוי.', view: [[30.9, 35.0], 8]}
  ];

  var panel = document.createElement('section');
  panel.id = 'preview-regions';
  panel.setAttribute('aria-labelledby', 'regions-title');
  var h = document.createElement('h2');
  h.id = 'regions-title';
  h.textContent = 'לאן יוצאים?';
  var lead = document.createElement('p');
  lead.className = 'region-lead';
  lead.textContent = 'בחרו אזור. אחר כך המפה, הנקודות וההתראות נשארות זמינות כרגיל.';
  var grid = document.createElement('div');
  grid.className = 'region-grid';
  panel.appendChild(h);
  panel.appendChild(lead);
  panel.appendChild(grid);

  var tools = document.createElement('div');
  tools.className = 'region-grid';
  tools.style.marginTop = '16px';
  function tool(label, page) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'region-card';
    b.innerHTML = '';
    var strong = document.createElement('strong');
    strong.textContent = label;
    b.appendChild(strong);
    b.addEventListener('click', function () { go(page); });
    tools.appendChild(b);
  }
  tool('נקודות תצפית', 'points');
  tool('התראות', 'alerts');
  tool('דיווח שיטפון', 'report');
  tool('הגדרות ושיתוף', 'set');
  panel.appendChild(tools);
  document.body.appendChild(panel);

  var switcher = document.createElement('button');
  switcher.type = 'button';
  switcher.className = 'region-switch';
  switcher.textContent = 'החלפת אזור';
  switcher.hidden = true;
  document.body.appendChild(switcher);

  function setOpen(open) {
    panel.hidden = !open;
    document.body.classList.toggle('regions-open', open);
    switcher.hidden = open;
    if (!open) {
      var m = window.__floodPreviewMap;
      if (m && m.invalidateSize) setTimeout(function () { m.invalidateSize(); }, 70);
    }
  }
  function go(page) {
    setOpen(false);
    if (typeof show === 'function') show(page);
  }
  function applyRegion(region) {
    var m = window.__floodPreviewMap;
    go('map');
    if (!m) return;
    setTimeout(function () {
      m.invalidateSize();
      if (region.view) m.setView(region.view[0], region.view[1]);
      else if (region.bounds) m.fitBounds(region.bounds, {padding: [24, 24], maxZoom: 11});
    }, 90);
  }

  REGIONS.forEach(function (region) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'region-card';
    var strong = document.createElement('strong');
    strong.textContent = region.name;
    var span = document.createElement('span');
    span.textContent = region.blurb;
    b.appendChild(strong);
    b.appendChild(span);
    b.addEventListener('click', function () { applyRegion(region); });
    grid.appendChild(b);
  });

  switcher.addEventListener('click', function () { setOpen(true); });

  if (typeof show === 'function' && !show.__regionsWrapped) {
    var orig = show;
    var wrapped = function (p) {
      orig(p);
      if (p !== 'map') setOpen(false);
    };
    wrapped.__regionsWrapped = 1;
    window.show = wrapped;
  }
  var nav = document.querySelector('nav');
  if (nav) nav.addEventListener('click', function () { setOpen(false); });

  var hash = (location.hash || '').slice(1);
  setOpen(!hash || hash === 'map');
})();
