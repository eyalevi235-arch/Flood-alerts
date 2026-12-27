/* Regions: landscape choice first. After a choice, the existing tab bar is the navigation. */
(function () {
  'use strict';
  if (document.documentElement.getAttribute('data-layout') !== 'regions') return;

  var REGIONS = [
    {id: 'judea', mark: 'יה', name: 'מדבר יהודה', blurb: 'נחלים היורדים אל ים המלח.', bounds: [[31.12, 35.12], [31.88, 35.58]]},
    {id: 'deadsea', mark: 'מל', name: 'ים המלח והערבה', blurb: 'מורדות, כיכר סדום והערבה.', bounds: [[30.15, 35.05], [31.25, 35.58]]},
    {id: 'negev', mark: 'נג', name: 'הנגב והדרום', blurb: 'אגנים רחבים עד אילת.', bounds: [[29.45, 34.25], [31.15, 35.25]]},
    {id: 'north', mark: 'צפ', name: 'צפון ומרכז', blurb: 'נחלי איתן ואכזב.', bounds: [[31.85, 34.55], [33.35, 35.90]]},
    {id: 'all', mark: 'כל', name: 'כל הארץ', blurb: 'כל אזור הכיסוי.', view: [[30.9, 35.0], 8]}
  ];

  var panel = document.createElement('section');
  panel.id = 'preview-regions';
  panel.setAttribute('aria-labelledby', 'regions-title');
  var mast = document.createElement('div');
  mast.className = 'regions-mast';
  var h = document.createElement('h2');
  h.id = 'regions-title';
  h.textContent = 'בחרו אזור';
  var lead = document.createElement('p');
  lead.className = 'regions-lead';
  lead.textContent = 'בחירה פותחת את המפה על האזור.';
  mast.appendChild(h);
  mast.appendChild(lead);
  var grid = document.createElement('div');
  grid.className = 'region-grid';
  panel.appendChild(mast);
  panel.appendChild(grid);
  document.body.appendChild(panel);

  var switcher = document.createElement('button');
  switcher.type = 'button';
  switcher.className = 'region-switch';
  switcher.textContent = 'אזור אחר';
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
  function applyRegion(region) {
    setOpen(false);
    if (typeof show === 'function') show('map');
    var m = window.__floodPreviewMap;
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
    var mark = document.createElement('span');
    mark.className = 'region-mark';
    mark.dataset.region = region.id;
    var markText = document.createElement('b');
    markText.textContent = region.mark;
    mark.appendChild(markText);
    var copy = document.createElement('span');
    var strong = document.createElement('strong');
    strong.textContent = region.name;
    var span = document.createElement('span');
    span.textContent = region.blurb;
    copy.appendChild(strong);
    copy.appendChild(span);
    b.appendChild(mark);
    b.appendChild(copy);
    b.addEventListener('click', function () { applyRegion(region); });
    grid.appendChild(b);
  });

  switcher.addEventListener('click', function () { setOpen(true); });
  var hash = (location.hash || '').slice(1);
  setOpen(!hash || hash === 'map');
})();
