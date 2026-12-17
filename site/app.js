const $=s=>document.querySelector(s);
const SRC=new URLSearchParams(location.search).get('src')==='demo'?'demo':'live';
let UID=localStorage.uid;
if(!/^u[a-z0-9]{6,20}$/.test(UID||'')){UID='u'+Math.random().toString(36).slice(2,10);localStorage.uid=UID;}
let CFG,PREFS=loadPrefs(),VPS=[],map,riskL,streamL,vpL,baseL,borderL,jordanCtxL;
// Basemaps. sat = EOX Sentinel-2 cloudless 2016 raster (WMTS layer s2cloudless_3857; 2017 and 2018+ are not allowed), the default for everyone. ofm = OpenFreeMap vector tiles drawn by MapLibre GL (self-hosted in vendor/, loaded only when the user picks it). topo = the Esri World_Topo_Map relief raster, as before (also what a saved 'topo' choice from earlier versions means).
const OFM_STYLE='https://tiles.openfreemap.org/styles/positron';
const OFM_ATTR='<a href="https://openfreemap.org" target="_blank" rel="noopener noreferrer">OpenFreeMap</a> <a href="https://openmaptiles.org/" target="_blank" rel="noopener noreferrer">© OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>';
const EOX_ATTR='<a href="https://cloudless.eox.at" target="_blank" rel="noopener noreferrer">EOxCloudless</a> https://cloudless.eox.at by <a href="https://eox.at" target="_blank" rel="noopener noreferrer">EOX IT Services GmbH</a> (Contains modified Copernicus Sentinel data 2016 &amp; 2017)';
// Israel and the surrounding area (Eilat/Arava, Golan, neighbours), with padding. Used as the pan/zoom-out limit and as the tile bounds of every base layer (SW v93).
const ISRAEL_VIEW_BOUNDS=L.latLngBounds([[29.0,33.6],[34.1,36.6]]);
const ISRAEL_MIN_ZOOM=7;
function applyIsraelLimits(m){
 if(!m)return;
 m.setMinZoom(ISRAEL_MIN_ZOOM);
 m.setMaxBounds(ISRAEL_VIEW_BOUNDS);
}
const BASEMAPS={
 ofm:{vector:true,maxZoom:18},
 topo:{url:'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',attr:'Powered by <a href="https://www.esri.com" target="_blank" rel="noopener noreferrer">Esri</a> | © Esri — Esri, DeLorme, NAVTEQ, TomTom, Intermap, iPC, USGS, FAO, NPS, NRCAN, GeoBase, Kadaster NL, Ordnance Survey, Esri Japan, METI, Esri China (Hong Kong), GIS User Community',maxZoom:18,maxNativeZoom:16},
 sat:{url:'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg',attr:EOX_ATTR,maxZoom:17,maxNativeZoom:14}
};
const ML={base:'./vendor/',p:null,style:null,ready:false,sri:{css:'sha384-uTttxo/aOKbdE5RlD/SPzSDoDmNvGlUYPjONi2MN/b7c9HPSvW07OIuyP7uL6jxK',js:'sha384-mOUQvCRm2/DQIVJqCO4e7dXeR/um2YNLfDInP0aGl4Yk4BAn8KK/gVY3AowUXTNV',plugin:'sha384-tXYNKOHx4T02jMP7YYCtBxPIv1B5gaA5mcVPBzqMp6d7VzWzxJgI2aWF/nJLrQdS'}};
function glOK(){try{const c=document.createElement('canvas');const g=c.getContext('webgl2')||c.getContext('webgl');if(!g)return false;const x=g.getExtension('WEBGL_lose_context');if(x)x.loseContext();return true;}catch(e){return false;}}
function loadAsset(kind,url,sri){return new Promise((ok,bad)=>{
 const n=document.createElement(kind==='css'?'link':'script');
 if(kind==='css'){n.rel='stylesheet';n.href=url;}else{n.src=url;n.async=true;}
 n.integrity=sri;n.crossOrigin='anonymous';
 n.onload=()=>ok();n.onerror=()=>bad(new Error('asset '+url));
 document.head.appendChild(n);
});}
function loadMaplibre(){
 if(ML.p)return ML.p;
 ML.p=(async()=>{
  if(!glOK())throw new Error('no webgl');
  await Promise.all([loadAsset('css',ML.base+'maplibre-gl.css',ML.sri.css),loadAsset('js',ML.base+'maplibre-gl-csp.js',ML.sri.js)]);
  await loadAsset('js',ML.base+'leaflet-maplibre-gl.js',ML.sri.plugin);
  maplibregl.setWorkerUrl(new URL(ML.base+'maplibre-gl-csp-worker.js',location.href).href);
  ML.ready=true;
 })();
 ML.p.catch(()=>{ML.p=null;});
 return ML.p;
}
// The vector labels are Hebrew/Arabic names; MapLibre has no right-to-left text shaper without an extra plugin, so Hebrew would render reversed. Labels use the English or Latin name only (places with no Latin name are left unlabelled).
function ofmStyle(){
 if(ML.style)return ML.style;
 ML.style=fetch(OFM_STYLE).then(r=>{if(!r.ok)throw new Error('style '+r.status);return r.json();}).then(st=>{
  (st.layers||[]).forEach(l=>{
   const t=l.layout&&l.layout['text-field'];
   if(Array.isArray(t)&&t[0]==='case'&&JSON.stringify(t).indexOf('name:nonlatin')>=0)l.layout['text-field']=['coalesce',['get','name_en'],['get','name:latin']];
  });
  return st;
 });
 ML.style.catch(()=>{ML.style=null;});
 return ML.style;
}
function satLayer(){const s=BASEMAPS.sat;return L.tileLayer(s.url,{attribution:s.attr,maxZoom:s.maxZoom,maxNativeZoom:s.maxNativeZoom,bounds:ISRAEL_VIEW_BOUNDS});}
// Leaflet layer that shows the OpenFreeMap vector basemap once MapLibre has loaded. The map and overlays render first; the basemap fades in.
// If WebGL or the library or the style is unavailable it falls back to the light raster satellite layer and fires basemapfallback.
const VectorBase=L.Layer.extend({
 options:{attribution:OFM_ATTR,defer:false,maxZoom:BASEMAPS.ofm.maxZoom},
 initialize(o){L.setOptions(this,o);},
 onAdd(map){
  this._map=map;this._live=true;
  L.DomUtil.addClass(map.getContainer(),'base-topo');
  if(this.options.defer&&!ML.ready)this._wait();else this._begin();
 },
 onRemove(map){
  this._live=false;
  if(this._cancel)this._cancel();
  clearTimeout(this._rt);clearTimeout(this._ft);
  if(this._gl){map.removeLayer(this._gl);this._gl=null;}
  if(this._fb){map.removeLayer(this._fb);this._fb=null;}
  L.DomUtil.removeClass(map.getContainer(),'base-topo');
 },
 bringToBack(){return this;},
 _wait(){
  // Only for a saved OpenFreeMap choice at page load: start MapLibre after the window load event, then 300 ms with no new stream layers (hard limit 2.5 s), so the streams are drawn first. A later selection by the user starts at once.
  const map=this._map;let q=0,done=false;
  const go=()=>{if(done)return;done=true;map.off('layeradd',seen);removeEventListener('load',arm);clearTimeout(q);clearTimeout(t);
   (window.requestIdleCallback||function(f){return setTimeout(f,150);})(()=>this._begin(),{timeout:500});};
  const arm=()=>{clearTimeout(q);q=setTimeout(go,300);};
  const seen=e=>{if(e.layer instanceof L.Path&&document.readyState==='complete')arm();};
  const t=setTimeout(go,2500);
  map.on('layeradd',seen);
  if(document.readyState==='complete')arm();else addEventListener('load',arm,{once:true});
  this._cancel=()=>{done=true;map.off('layeradd',seen);removeEventListener('load',arm);clearTimeout(q);clearTimeout(t);};
 },
 _begin(){
  if(!this._live)return;
  Promise.all([loadMaplibre(),ofmStyle()]).then(res=>{
   if(!this._live)return;
   const map=this._map;
   // Crop the vector/raster sources to the Israel area so no tiles outside it are requested (bounds on a style source overrides the TileJSON bounds).
   const st=res[1]&&res[1].sources?{...res[1],sources:Object.fromEntries(Object.entries(res[1].sources).map(([k,v])=>[k,(v&&(v.type==='vector'||v.type==='raster'))?{...v,bounds:[ISRAEL_VIEW_BOUNDS.getWest(),ISRAEL_VIEW_BOUNDS.getSouth(),ISRAEL_VIEW_BOUNDS.getEast(),ISRAEL_VIEW_BOUNDS.getNorth()]}:v]))}:res[1];
   const gl=L.maplibreGL({style:st,attributionControl:{customAttribution:OFM_ATTR},pixelRatio:Math.min(window.devicePixelRatio||1,2),fadeDuration:120});
   this._gl=gl;gl.addTo(map);
   const m=gl.getMaplibreMap(),box=gl.getContainer();
   const show=()=>{clearTimeout(this._ft);L.DomUtil.addClass(box,'gl-ready');};
   m.once('load',show);
   this._rt=setTimeout(()=>L.DomUtil.addClass(box,'gl-ready'),12000);
   this._ft=setTimeout(()=>{if(!m.loaded())this._fallback();},15000);
  }).catch(()=>this._fallback());
 },
 _fallback(){
  if(!this._live||this._fb)return;
  const map=this._map;
  if(this._gl){try{map.removeLayer(this._gl);}catch(e){}this._gl=null;}
  this._fb=satLayer().addTo(map);
  this._fb.bringToBack();
  map.fire('basemapfallback');
 }
});
function basemapKind(kind){
 if(kind==='street')return 'topo';
 if(!BASEMAPS[kind])return 'sat';
 return kind;
}
function addBasemap(target,kind){
 kind=basemapKind(kind);
 let layer;
 if(kind==='ofm')layer=new VectorBase({defer:target===map&&document.readyState!=='complete'});
 else{const spec=BASEMAPS[kind];layer=L.tileLayer(spec.url,{attribution:spec.attr,maxZoom:spec.maxZoom,maxNativeZoom:spec.maxNativeZoom,bounds:ISRAEL_VIEW_BOUNDS});}
 layer.addTo(target);
 layer.bringToBack();
 return layer;
}
function addNameAttribution(target){
 if(!target)return;
 if(!target.attributionControl){
  L.control.attribution({position:'bottomleft',prefix:false}).addTo(target);
 }
 var box=target.attributionControl;
 if(box._names)return;
 box._names=1;
 box.addAttribution('שמות ומסלולי נחלים: <a href="https://www.openstreetmap.org/copyright" rel="noopener noreferrer">© OpenStreetMap contributors</a>');
 box.addAttribution('<a href="https://www.geonames.org/" rel="noopener noreferrer">GeoNames</a> (CC BY 4.0)');
 box.addAttribution('<a href="https://open-meteo.com/" rel="noopener noreferrer">Weather data by Open-Meteo.com</a>');
 box.addAttribution('גבולות: <a href="https://www.naturalearthdata.com/" rel="noopener noreferrer">Natural Earth</a>; קטע הערבה: <a href="https://www.openstreetmap.org/copyright" rel="noopener noreferrer">© OpenStreetMap contributors</a>');
 box.addAttribution('גאולוגיה: <a href="https://macrostrat.org/" rel="noopener noreferrer">Macrostrat</a> (CC-BY)');
}
function northOn(){const n=$('#north');return !n||n.checked;}
// North/center fields: `perennial` (model bot) wins over legacy `p`; `hidden`=1 is never drawn.
function ndPerennial(pr){return pr.perennial!=null?!!pr.perennial:!!pr.p;}
function ndHidden(pr){return Number(pr.hidden)===1;}
function perOn(){const n=$('#per');return !!(n&&n.checked);}
function basinsOn(){const n=$('#basins');return !n||n.checked;}
// North/center lines use the same legend palette as the desert: yellow–red at or
// above the region's alert threshold (thrFor north_center per sub-region, or the user's own), a
// little thicker; below the threshold, the same blue as desert lines under the desert threshold.
// Perennial stays a solid line, ephemeral stays dashed. Area still scales width so large rivers stay readable.
// Accessibility: a yellow line keeps its exact colour and gets a thin dark outline (SVG filter #yellow-outline-filter on .stream-yellow-outline, drawn only outside the line).
function yellowOutline(st){st.className=(st.color===FORECAST_ONLY_COLOR||st.color==='#fdd835')?'stream-yellow-outline':'';return st;}
function northStyle(f){
 const pr=f.properties||{};
 const id=Number(Number(pr.ext)===1?pr.src_seg:pr.id);
 const probs=northL&&northL._probs?northL._probs:[];
 const prob=Number.isFinite(probs[id])?Number(probs[id]):0;
 const a=Number(pr.a)||0;
 const z=map?map.getZoom():10;
 if(ndHidden(pr))return {opacity:0,weight:0,interactive:false};
 if(!tierShown('north',pr,z))return {opacity:0,weight:0,interactive:false};
 if((ndPerennial(pr)||pr._srcPer)&&!perOn())return {opacity:0,weight:0,interactive:false};
 const thr=typeof thrFor==='function'?thrFor({region:'north_center',sub:northSubAt(id)}):0.3;
 const above=Number.isFinite(prob)&&prob>=thr;
 let w=a>=500?4.2:a>20?2.2+1.8*(Math.log(a/20)/Math.log(500/20)):2;
 if(ndPerennial(pr)||pr._srcPer)w=Math.max(w,2.4);
 if(above)w=Math.min(5.5,Math.max(w,prob>=.5?3.4:2.6));
 else w=Math.max(1.6,w);
 if(z<=8)w=Math.max(w,above?2.6:2);
 const dash=ndPerennial(pr)?null:'7 5';
 if(above){
  const faded=forecastOnlyAt('north',id);
  // Forecast-only (no radar-confirmed rain): faded and always yellow, never orange/red (Eyal 4.12.2026, also north/center).
  if(faded)return yellowOutline({color:FORECAST_ONLY_COLOR,weight:Math.min(w,2.6),opacity:0.48,dashArray:dash,interactive:false});
  return yellowOutline({color:col(Math.max(prob,.1)),weight:w,opacity:0.95,dashArray:dash,interactive:false});
 }
 return {color:'#1565c0',weight:w,opacity:.85,dashArray:dash,interactive:false};
}
// Desert stream lines: same per-segment probability as the tap popup (segment_risk.json p, indexed by segment id; extensions use src_seg).
// At or above the desert alert threshold the line takes the legend colour (min. yellow) and is a little thicker; below it, today's blue.
function desertStyle(probs,src){
 return f=>{
  const pr=f.properties||{};
  const id=Number(Number(pr.ext)===1?pr.src_seg:pr.id);
  const p=Number(probs[id]);
  const dash=pr._dash?'6 5':null;
  if(!tierShown('desert',pr,map?map.getZoom():8))return {opacity:0,weight:0,interactive:false};
  if(probs[id]!=null&&Number.isFinite(p)&&p>=DESERT_THR){
   const faded=forecastOnlyAt('desert',id,src);
   // Forecast-only (no radar-confirmed rain): faded and always yellow, never orange/red (Eyal 4.12.2026); red is for radar-seen rain.
   if(faded)return yellowOutline({color:FORECAST_ONLY_COLOR,weight:2.2,opacity:0.48,dashArray:dash,interactive:false});
   return yellowOutline({color:col(Math.max(p,.1)),weight:p>=.5?3.4:2.6,opacity:0.95,dashArray:dash,interactive:false});
  }
  return {color:'#1565c0',weight:1.6,opacity:.85,dashArray:dash,interactive:false};
 };
}
function basinStyle(p){
 const perennial=!!(p&&p.perennial);
 return {color:'#5c6b76',weight:.6,opacity:.5,fillColor:perennial?'#8aa':col(p.risk??p.risk_raw),fillOpacity:perennial?0.08:0.1,interactive:false};
}
let northL=null,northGen=0;
// Stream zoom tiers (display only; SW v93). Channel segments are split by upstream area a (km2) into
// data/channel_segments[_nondesert]_t{0,1,2}.geojson (tools/split_stream_tiers.py); the original files stay for tap/editor.
// Tier 0 (a>=30) loads at opening; tier 1 (8<=a<30) from zoom 9; tier 2 (a<8) from zoom 10; low-order small streams stay at zoom 11.
// A tier is also loaded when it holds a segment with an active alert or a saved user point, and such segments (and the
// rest of their named stream) are drawn at every zoom, so a warning is never hidden. Each tier file is requested once per visit.
const TIER_MINZ=[0,9,10],TIER_CUT=[30,8];
const tierFiles={desert:['data/channel_segments_t0.geojson','data/channel_segments_t1.geojson','data/channel_segments_t2.geojson'],north:['data/channel_segments_nondesert_t0.geojson','data/channel_segments_nondesert_t1.geojson','data/channel_segments_nondesert_t2.geojson']};
const tierP={desert:[null,null,null],north:[null,null,null]},tierOn={desert:[false,false,false],north:[false,false,false]};
const tierSegs={desert:[null,null,null],north:[null,null,null]};
let tierIndexP=null,tierIndex=null,tierRisk={desert:null,north:null},tierDesertFlags=null,savedSegs={desert:{},north:{}},savedNames={desert:{},north:{}};
const tierName=(pr)=>String((pr&&(pr.name_he||pr.name))||'').trim();
function tierOfArea(a){a=Number(a)||0;return a>=TIER_CUT[0]?0:a>=TIER_CUT[1]?1:2;}
function tierAlert(region,id){
 const r=tierRisk[region];if(!r||!Array.isArray(r.p)||id<0||id>=r.p.length)return false;
 const p=Number(r.p[id]);if(!Number.isFinite(p))return false;
 const thr=region==='north'?thrFor({region:'north_center',sub:Array.isArray(r.sub)?r.sub[id]:null}):DESERT_THR;
 return p>=thr;
}
// Is this feature drawn at zoom z? Tier rule by area, plus: low zoom (<=7) keeps only a>=80 as before (north), unless alert/saved.
function tierShown(region,pr,z){
 const ext=Number(pr.ext)===1,id=Number(ext?pr.src_seg:pr.id),a=Number(pr.a)||0;
 const t=tierOfArea(a);
 const byZoom=z>=TIER_MINZ[t]&&!(z<=7&&a<80);
 if(byZoom)return true;
 if(savedSegs[region][id])return true;
 const nm=ext?'':tierName(pr);
 if(nm&&savedNames[region][nm])return true;
 return tierAlert(region,id);
}
function readSavedSegs(){
 const out={desert:{},north:{}};let list=[];
 try{list=JSON.parse(localStorage.myPoints||'[]');}catch(e){}
 if(Array.isArray(list))list.forEach(p=>{if(!p)return;const s=parseInt(p.seg,10);if(!isFinite(s)||s<0)return;out[p.region==='north_center'?'north':'desert'][s]=1;});
 savedSegs=out;
}
function tierIndexLoad(){
 if(!tierIndexP)tierIndexP=jget('data/stream_tiers_index.json',null).then(ix=>{tierIndex=(ix&&typeof ix.desert==='string'&&typeof ix.north==='string')?ix:null;return tierIndex;});
 return tierIndexP;
}
function tierOfSeg(region,id){const s=tierIndex&&tierIndex[region];if(!s||id<0||id>=s.length)return -1;return Number(s.charAt(id));}
// Tiers that must be loaded now: those shown at this zoom, plus tiers holding an alerted segment or a saved point.
function tiersNeeded(region){
 const z=map?map.getZoom():8,need=[true,z>=TIER_MINZ[1],z>=TIER_MINZ[2]];
 if(z<=7){} 
 const r=tierRisk[region];
 const ids=Object.keys(savedSegs[region]).map(Number);
 if(r&&Array.isArray(r.p))r.p.forEach((v,i)=>{if(tierAlert(region,i))ids.push(i);});
 ids.forEach(id=>{const t=tierOfSeg(region,id);if(t>=0)need[t]=true;else if(!tierIndex){need[1]=need[2]=true;}});
 // a saved stream may continue into smaller tiers: keep its named segments visible too
 if(Object.keys(savedNames[region]).length){for(let t=0;t<3;t++){const fs=tierSegs[region][t];if(fs&&fs.some(f=>savedNames[region][tierName(f.properties)]))need[t]=true;}}
 return need;
}
function tierGroup(region){return region==='desert'?streamL:northL;}
function tierStyle(region){return region==='desert'?desertStyle((tierRisk.desert&&Array.isArray(tierRisk.desert.p))?tierRisk.desert.p:[],tierDesertFlags):northStyle;}
function loadTier(region,t){
 if(!tierP[region][t])tierP[region][t]=jget(tierFiles[region][t],null).then(g=>{
  if(!g||!Array.isArray(g.features)){tierP[region][t]=null;return null;}
  let feats=g.features;
  if(region==='desert')feats=dashSplit({features:feats}).features;
  else{const per={};feats.forEach(f=>{const q=f.properties||{};if(Number(q.ext)!==1&&ndPerennial(q))per[Number(q.id)]=1;});feats=feats.map(f=>(f.properties&&Number(f.properties.ext)===1)?{...f,properties:{...f.properties,_srcPer:!!per[Number(f.properties.src_seg)]}}:f);}
  tierSegs[region][t]=feats;
  return L.geoJSON({type:'FeatureCollection',features:feats},{style:f=>tierStyle(region)(f),interactive:false});
 });
 return tierP[region][t];
}
function collectSavedNames(region){
 const want=savedSegs[region];if(!Object.keys(want).length)return;
 for(let t=0;t<3;t++){const fs=tierSegs[region][t];if(!fs)continue;fs.forEach(f=>{const q=f.properties||{};if(Number(q.ext)!==1&&want[Number(q.id)]){const nm=tierName(q);if(nm)savedNames[region][nm]=1;}});}
}
let tierGen={desert:0,north:0};
async function applyTiers(region){
 const grp=tierGroup(region);if(!map||!grp)return;
 if(region==='north'&&!northOn())return;
 const gen=++tierGen[region];
 await tierIndexLoad();
 readSavedSegs();
 collectSavedNames(region);
 const need=tiersNeeded(region);
 for(let t=0;t<3;t++){
  if(!need[t])continue;
  const l=await loadTier(region,t);
  if(gen!==tierGen[region])return;
  if(l&&!grp.hasLayer(l)){grp.addLayer(l);tierOn[region][t]=true;}
 }
 collectSavedNames(region);
 // a saved stream found in a newly loaded tier may extend into another tier
 const need2=tiersNeeded(region);
 for(let t=0;t<3;t++){if(need2[t]&&!need[t]){const l=await loadTier(region,t);if(gen!==tierGen[region])return;if(l&&!grp.hasLayer(l)){grp.addLayer(l);tierOn[region][t]=true;}}}
 for(let t=0;t<3;t++){
  const l=await (tierP[region][t]||Promise.resolve(null));
  if(!l)continue;
  if(!need2[t]&&grp.hasLayer(l))grp.removeLayer(l);
 }
 restyleTiers(region);
 raiseOverlays();
}
function restyleTiers(region){
 const grp=tierGroup(region);if(!grp)return;
 const st=tierStyle(region);
 grp.eachLayer(l=>{if(l.setStyle)l.setStyle(st);syncYellowOutline(l);});
}
function applyAllTiers(){applyTiers('desert');if(northOn())applyTiers('north');}
window.FloodTiers={apply:applyAllTiers};
let smallL=null,smallP=null;const SMALL_MINZ=11;
function smallStyle(){return {color:'#4a90c2',weight:1,opacity:0.8,interactive:false};}
function loadSmall(){
 if(!smallP)smallP=Promise.all(['data/small_streams_nd.geojson','data/small_streams_de.geojson'].map(u=>jget(u,null))).then(a=>{
  const f=[];a.forEach(g=>{if(g&&Array.isArray(g.features))f.push(...g.features);});
  if(!map.getPane('smallPane')){const pn=map.createPane('smallPane');pn.style.zIndex=390;pn.style.pointerEvents='none';}
  smallL=L.geoJSON({type:'FeatureCollection',features:f},{pane:'smallPane',interactive:false,style:smallStyle});
  return smallL;});
 return smallP;
}
function applySmall(){
 if(!map)return;
 if(map.getZoom()>=SMALL_MINZ)loadSmall().then(l=>{if(l&&map.getZoom()>=SMALL_MINZ&&!map.hasLayer(l))l.addTo(map);});
 else if(smallL&&map.hasLayer(smallL))map.removeLayer(smallL);
}
function syncYellowOutline(group){
 if(!group||!group.eachLayer)return;
 group.eachLayer(l=>{
  const path=l._path;if(!path||!path.classList)return;
  const c=String((l.options&&l.options.color)||'').toLowerCase();
  path.classList.toggle('stream-yellow-outline',c===FORECAST_ONLY_COLOR||c==='#fdd835');
 });
}
function raiseOverlays(){
 if(!map)return;
 if(baseL)baseL.bringToBack();
 if(riskL&&map.hasLayer(riskL))riskL.bringToFront();
 if(borderL)borderL.bringToFront();
 if(jordanCtxL)jordanCtxL.bringToFront();
 if(streamL)streamL.bringToFront();
 if(northL)northL.bringToFront();
 if(vpL)vpL.eachLayer(l=>{if(l.bringToFront)l.bringToFront();});
 if(typeof myLayer!=='undefined'&&myLayer)myLayer.eachLayer(l=>{if(l.bringToFront)l.bringToFront();});
}
function applyBasinsVisibility(){
 if(!map||!riskL)return;
 if(basinsOn()){if(!map.hasLayer(riskL))riskL.addTo(map);}
 else if(map.hasLayer(riskL))map.removeLayer(riskL);
 raiseOverlays();
}

// Radar-backed flag (public booleans only). Missing/invalid file -> no popup mark.
const RADAR_FLAG_URLS=['data/segment_radar.json','https://raw.githubusercontent.com/eyalevi235-arch/Flood-alerts/radar-live/radar_live/segment_radar.json'];
function parseSegmentRadar(J){
 if(!J||typeof J!=='object')return null;
 if(J.schema!==1||(J.ok!==true&&J.ok!==false))return null;
 if(!Array.isArray(J.desert)||!Array.isArray(J.nondesert))return null;
 const bad=Object.keys(J).some(k=>/rain|_mm|mm_|radar_mm|dbz|precip|threshold/i.test(k));
 if(bad)return null;
 const okArr=a=>a.every(x=>x===true||x===false||x===null);
 if(!okArr(J.desert)||!okArr(J.nondesert))return null;
 return {ok:J.ok===true,desert:J.desert,nondesert:J.nondesert};
}
function loadSegmentRadar(){
 if(window._radarFlagsP)return window._radarFlagsP;
 window._radarFlagsP=(async function(){
  for(const url of RADAR_FLAG_URLS){
   try{
    const busted=(window.FloodData&&FloodData.bust)?FloodData.bust(url):url;
    const r=await fetch(busted,{cache:window.FLOOD_REFRESH?'no-store':'no-cache'});
    if(!r.ok)continue;
    const parsed=parseSegmentRadar(await r.json());
    if(parsed){window._radarFlags=parsed;return parsed;}
   }catch(e){}
  }
  window._radarFlags=null;
  return null;
 })();
 return window._radarFlagsP;
}
function radarFlagAt(flags,region,seg){
 if(!flags||flags.ok===false||seg==null||!isFinite(Number(seg)))return false;
 const arr=(region==='north'||region==='north_center')?flags.nondesert:flags.desert;
 return !!(arr&&arr[Number(seg)]===true);
}
function addRadarAttribution(){
 if(!map||!map.attributionControl||map.attributionControl._radar)return;
 if(!window._radarFlags||window._radarFlags.ok===false)return;
 map.attributionControl._radar=1;
 map.attributionControl.addAttribution('סימון מכ״ם מבוסס על מדידות השירות המטאורולוגי; השירות המטאורולוגי אינו אחראי לתוצרים');
}

// Per-segment flag source (public 0/1/null or boolean only). 1 = the published flag came from the radar model.
function parseSourceFlags(arr, n){
 if(!Array.isArray(arr))return null;
 const out=new Array(Math.max(n||0, arr.length));
 for(let i=0;i<arr.length;i++){
  const v=arr[i];
  if(v===1||v===true)out[i]=1;
  else if(v===0||v===false)out[i]=0;
  else out[i]=null;
 }
 return out;
}
function radarDataLive(){
 const s=CFG&&CFG.desert_source;
 return !!(s&&s.source==='icon+radar'&&s.reason==='ok');
}
function applyRadarOffBanner(){
 const box=document.getElementById('radar-off-banner');
 if(!box)return;
 if(radarDataLive()){
  box.hidden=true;
  box.textContent='';
 }else{
  box.hidden=false;
  box.textContent='אין כרגע נתוני מכ״ם — המפה מבוססת על תחזית בלבד';
 }
}
// True when a flagged segment's information is from the ICON forecast, not the radar model.
// Missing from_radar: north/center are always forecast today; desert follows the global radar-live bit.
function forecastOnlyAt(region,seg,arr){
 if(seg==null||!isFinite(Number(seg)))return false;
 const i=Number(seg);
 const north=(region==='north'||region==='north_center');
 const src=arr||(north?window._fromRadarNd:window._fromRadarDe);
 if(Array.isArray(src)){
  const v=src[i];
  return v!==1&&v!==true;
 }
 return north||!radarDataLive();
}

async function loadNorth(){
 if(!map)return;
 const gen=++northGen;
 if(northL){map.removeLayer(northL);northL=null;}
 if(!northOn())return;
 const risk=await jget('data/segment_risk_nondesert.json',null);
 if(gen!==northGen||!northOn())return;
 const probs=risk&&Array.isArray(risk.p)?risk.p:[];
 window._fromRadarNd=parseSourceFlags(risk&&risk.from_radar,probs.length);
 tierRisk.north=risk;
 northL=L.featureGroup().addTo(map);
 northL._probs=probs;
 northL._fromRadar=window._fromRadarNd;
 northL._sub=risk&&Array.isArray(risk.sub)?risk.sub:[];
 await applyTiers('north');
}
// Israel land border (Natural Earth, public domain; Arava stretch from OSM, ODbL – tools/splice_osm_arava_border.py): bold yellow on a thin dark casing. Above basins, below streams/points/popups.
function loadBorder(){
 jget('data/israel_border.geojson',null).then(g=>{
  if(!g||!Array.isArray(g.features)||!map)return;
  const casing=L.geoJSON(g,{interactive:false,style:()=>({color:'#1a1a1a',weight:6,opacity:.55,lineCap:'round',lineJoin:'round'})});
  const line=L.geoJSON(g,{interactive:false,style:()=>({color:'#FFD400',weight:3.5,opacity:1,lineCap:'round',lineJoin:'round'})});
  borderL=L.featureGroup([casing,line]).addTo(map);
  raiseOverlays();
 });
}
// Upper Jordan + Dan context lines (no model segment, no probability): always on, fixed blue, not tappable, below the stream layers.
function loadJordanContext(){
 jget('data/rivers_context_upper_jordan.geojson',null).then(g=>{
  if(!g||!Array.isArray(g.features)||!map)return;
  jordanCtxL=L.geoJSON(g,{interactive:false,style:()=>({color:'#0b4f9c',weight:3,opacity:.9,lineCap:'round',lineJoin:'round'})}).addTo(map);
  raiseOverlays();
 });
}
function setMainBase(kind){
 kind=basemapKind(kind);
 try{localStorage.basemap=kind;}catch(e){}
 const sel=$('#base');if(sel&&sel.value!==kind)sel.value=kind;
 if(baseL)map.removeLayer(baseL);
 baseL=addBasemap(map,kind);
 raiseOverlays();
}
const api=p=>FloodData.json(p);
const jget=(p,d)=>api(p).catch(()=>d);
const PAGES=['map','points','alerts','report','feedback','set'];
function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;}
function clear(n){while(n&&n.firstChild)n.removeChild(n.firstChild);}
function txt(v,fallback){if(v==null||v==='')return fallback==null?'':String(fallback);return String(v);}
function num(v){const n=Number(v);return Number.isFinite(n)?n:null;}
let DESERT_THR=0.3,OWN_THR=false,NORTH_THR={center:0.3,ne:0.3};
// North/center alert threshold per sub-region (config.json north_alert_thr {center,ne}); `sub` is 'ne'/'center' or 1/0 as published
// in segment_risk_nondesert.json `sub`. Missing/unknown sub = center. No config = 0.3 everywhere (previous behavior).
function northSubKey(v){return (v==='ne'||v===1)?'ne':'center';}
function northThrFor(sub){return NORTH_THR[northSubKey(sub)];}
function northSubAt(id){const s=northL&&northL._sub;return s&&Number.isFinite(Number(id))?s[Number(id)]:null;}
function thrFor(a){return OWN_THR?PREFS.threshold:((a&&a.region==='north_center')?northThrFor(a.sub):DESERT_THR);}
function loadPrefs(){
 const base={points:[],streams:[],threshold:0.3};
 try{
  const raw=JSON.parse(localStorage.prefs||'{}');
  const points=Array.isArray(raw.points)?raw.points.filter(p=>/^VP\d{2}$/.test(p)).slice(0,40):[];
  const streams=Array.isArray(raw.streams)?raw.streams.filter(s=>typeof s==='string'&&s.length>=1&&s.length<=40&&!/[\u0000-\u001f<>]/.test(s)).slice(0,12):[];
  let threshold=Number(raw.threshold);if(!Number.isFinite(threshold)||threshold<0.05||threshold>0.9)threshold=0.3;
  return {points,streams,threshold};
 }catch(e){return base;}
}
let ALL=null;
const allAlerts=async()=>ALL||(ALL=await jget(SRC==='demo'?'data/alerts_demo.json':'data/alerts_latest.json',{issued:null,source:null,stub:true,alerts:[]}));
const norm=x=>String(x||'').replace('נחל ','').trim();
const FORECAST_ONLY_COLOR='#fdd835';
const col=p=>p==null?'#bbb':p>=.7?'#7b0000':p>=.5?'#d7301f':p>=.3?'#fc8d59':p>=.1?'#fdd835':'#bbb';
const fmtH=h=>h==null?'—':h<1?'פחות משעה':`~${Math.round(h)} שעות`;
function show(p){
 if(!PAGES.includes(p))p='map';
 document.querySelectorAll('.page').forEach(e=>e.classList.toggle('on',e.id==='p-'+p));
 document.querySelectorAll('nav button').forEach(b=>{const on=b.dataset.p===p;b.classList.toggle('on',on);if(on)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
 location.hash=p;
 if(p==='map'&&map)setTimeout(()=>map.invalidateSize(),50);
 if(p==='points'&&window._foCards&&typeof appendForecastOnlyNear==='function'){const q=window._foCards;window._foCards=[];q.forEach(([root,v])=>{if(!root.isConnected)return;const lat=num(v.snap_lat)!=null?num(v.snap_lat):num(v.lat);const lon=num(v.snap_lon)!=null?num(v.snap_lon):num(v.lon);appendForecastOnlyNear(root,lat,lon);});}
 if(p==='alerts')loadAlerts();
 if(p==='set')renderSet();
 if(p==='report'&&typeof openReport==='function')openReport();
 if(p==='feedback'&&typeof openFeedback==='function')openFeedback();
}
function finiteCoord(lat,lon){
 lat=Number(lat);lon=Number(lon);
 if(!Number.isFinite(lat)||!Number.isFinite(lon))return null;
 if(lat<29||lat>34||lon<34||lon>36.5)return null;
 return [lat,lon];
}
function extLink(href,text){const a=el('a',null,text);a.href=href;a.target='_blank';a.rel='noopener noreferrer';return a;}
function navLinks(lat,lon){
 const c=finiteCoord(lat,lon);if(!c)return [];
 const g=new URL('https://www.google.com/maps/dir/');g.searchParams.set('api','1');g.searchParams.set('destination',c[0]+','+c[1]);
 const w=new URL('https://waze.com/ul');w.searchParams.set('ll',c[0]+','+c[1]);w.searchParams.set('navigate','yes');
 return [[g.href,'ניווט 🧭'],[w.href,'Waze']];
}
function mapToast(msg){
 const box=$('#map-toast');
 if(!box)return;
 box.textContent=msg;
 box.hidden=false;
 clearTimeout(mapToast._t);
 mapToast._t=setTimeout(()=>{box.hidden=true;},4000);
}
const LOCATE_ICON='<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M12 2a1 1 0 0 1 1 1v1.06A8.004 8.004 0 0 1 19.94 11H21a1 1 0 1 1 0 2h-1.06A8.004 8.004 0 0 1 13 19.94V21a1 1 0 1 1-2 0v-1.06A8.004 8.004 0 0 1 4.06 13H3a1 1 0 1 1 0-2h1.06A8.004 8.004 0 0 1 11 4.06V3a1 1 0 0 1 1-1zm0 4a6 6 0 1 0 .01 0H12zm0 2.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7z"/></svg>';
const LOCATE_PERSON_HTML='<svg viewBox="0 0 24 28" width="30" height="35" aria-hidden="true"><g fill="#1a73e8" stroke="#fff" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" paint-order="stroke fill"><circle cx="12" cy="5.8" r="4.1"/><path d="M12 10.4c-5.4 0-9.2 3.2-9.2 8.2V26h5.4v-5.2c0-1.1 1-1.8 2-1.8h3.6c1 0 2 .7 2 1.8V26h5.4v-7.4c0-5-3.8-8.2-9.2-8.2z"/></g></svg>';
function locatePersonIcon(){
 return L.divIcon({className:'locate-person',html:LOCATE_PERSON_HTML,iconSize:[30,35],iconAnchor:[15,33]});
}
let locateWatch=null,locateMarker=null,locateCircle=null,locateBtn=null,locateCentered=false;
function stopLocate(){
 if(locateWatch!=null&&navigator.geolocation)navigator.geolocation.clearWatch(locateWatch);
 locateWatch=null;locateCentered=false;
 if(map&&locateMarker){map.removeLayer(locateMarker);locateMarker=null;}
 if(map&&locateCircle){map.removeLayer(locateCircle);locateCircle=null;}
 if(locateBtn){locateBtn.classList.remove('on','pending');locateBtn.setAttribute('aria-pressed','false');}
}
function onLocateFix(pos){
 if(!pos||!pos.coords||!map)return;
 const lat=pos.coords.latitude,lon=pos.coords.longitude,acc=Number(pos.coords.accuracy)||0;
 if(!Number.isFinite(lat)||!Number.isFinite(lon))return;
 const ll=[lat,lon];
 if(!locateMarker){
  locateCircle=L.circle(ll,{radius:Math.max(acc,8),color:'#1a73e8',weight:2,fillColor:'#1a73e8',fillOpacity:.2,interactive:false}).addTo(map);
  locateMarker=L.marker(ll,{icon:locatePersonIcon(),interactive:false,keyboard:false,zIndexOffset:1200}).addTo(map);
 }else{
  locateMarker.setLatLng(ll);
  locateCircle.setLatLng(ll);
  if(acc)locateCircle.setRadius(acc);
 }
 if(locateBtn){locateBtn.classList.remove('pending');locateBtn.classList.add('on');locateBtn.setAttribute('aria-pressed','true');}
 if(!locateCentered){
  locateCentered=true;
  if(acc>80&&acc<20000)map.fitBounds(L.latLng(ll).toBounds(acc*2),{maxZoom:Math.max(map.getZoom(),16),padding:[40,40]});
  else map.setView(ll,Math.max(map.getZoom(),15));
 }
}
function onLocateErr(err){
 stopLocate();
 const code=err&&err.code;
 mapToast(code===1?'הגישה למיקום נחסמה. אפשר לאשר אותה בהגדרות הדפדפן.':code===3?'לא התקבל מיקום. נסו שוב.':code===2?'המיקום אינו זמין כרגע.':'לא ניתן לקבל את המיקום.');
}
function toggleLocate(){
 if(locateWatch!=null||locateMarker){stopLocate();return;}
 if(!navigator.geolocation){mapToast('הדפדפן לא תומך במיקום.');return;}
 if(locateBtn){locateBtn.classList.add('pending');locateBtn.setAttribute('aria-pressed','true');}
 locateCentered=false;
 locateWatch=navigator.geolocation.watchPosition(onLocateFix,onLocateErr,{enableHighAccuracy:true,maximumAge:2000,timeout:20000});
}
function addLocateControl(){
 const Ctl=L.Control.extend({
  options:{position:'bottomleft'},
  onAdd(){
   const wrap=L.DomUtil.create('div','leaflet-bar leaflet-control locate-ctl');
   const btn=L.DomUtil.create('a','locate-btn',wrap);
   btn.href='#';
   btn.title='המיקום שלי';
   btn.setAttribute('role','button');
   btn.setAttribute('aria-label','המיקום שלי');
   btn.setAttribute('aria-pressed','false');
   btn.innerHTML=LOCATE_ICON;
   L.DomEvent.disableClickPropagation(wrap);
   L.DomEvent.disableScrollPropagation(wrap);
   L.DomEvent.on(btn,'click',L.DomEvent.stop).on(btn,'click',toggleLocate);
   locateBtn=btn;
   return wrap;
  }
 });
 map.addControl(new Ctl());
 window.addEventListener('pagehide',stopLocate);
}
async function init(){
 CFG=await jget('data/config.json',{vapid_public:'',live:null,subscribe_url:''});
 PREFS=loadPrefs();
 {const nt=CFG.north_alert_thr;if(nt&&typeof nt==='object'){const c=num(nt.center),e=num(nt.ne);if(c!=null&&c>=0.05&&c<=0.9&&e!=null&&e>=0.05&&e<=0.9)NORTH_THR={center:c,ne:e};}}
 {const dt=num(CFG.desert_alert_thr);if(dt!=null&&dt>=0.05&&dt<=0.9)DESERT_THR=dt;try{OWN_THR=JSON.parse(localStorage.prefs||'{}').threshold!=null;}catch(e){}}
 applyRadarOffBanner();
 map=L.map('map',{zoomControl:false,zoomSnap:0.5,zoomDelta:0.5,wheelPxPerZoomLevel:120,scrollWheelZoom:true,attributionControl:false,minZoom:ISRAEL_MIN_ZOOM,maxBounds:ISRAEL_VIEW_BOUNDS,maxBoundsViscosity:1}).setView([30.9,35.0],8);
 applyIsraelLimits(map);map.on('resize',()=>applyIsraelLimits(map));
 if(typeof FlowStatus!=='undefined'&&FlowStatus.attach)FlowStatus.attach(map,function(){return VPS;});
 L.control.zoom({position:'bottomleft',zoomInTitle:'הגדלת התצוגה',zoomOutTitle:'הקטנת התצוגה'}).addTo(map);
 // Leaflet's popup close button is labelled in English; keep screen readers in Hebrew.
 map.on('popupopen',e=>{const c=e.popup&&e.popup._closeButton;if(c){c.setAttribute('aria-label','סגירת החלונית');c.title='סגירת החלונית';}});
 addLocateControl();
 L.control.attribution({position:'bottomleft',prefix:false}).addTo(map);
 addNameAttribution(map);
 map.on('zoomend',()=>{if(northL)restyleTiers('north');applyAllTiers();applySmall();});
 let savedBase='sat';
 try{savedBase=localStorage.basemap||'sat';}catch(e){}
 map.on('basemapfallback',()=>{const sel=$('#base');if(sel&&sel.value!=='sat')sel.value='sat';});
 setMainBase(savedBase);
 $('#base').onchange=()=>setMainBase($('#base').value);
 {const fl=$('#fc-label');if(fl)fl.textContent='תחזית 48 שעות'+(CFG.live?' ('+txt(CFG.live)+')':'');}
 $('#per').onchange=()=>{loadRisk();if(northL)restyleTiers('north');};
 Promise.all([jget('data/segment_risk.json',null),loadSegmentRadar()]).then(([sr,flags])=>{if(flags)window._radarFlags=flags;addRadarAttribution();window._fromRadarDe=parseSourceFlags(sr&&sr.from_radar,sr&&Array.isArray(sr.p)?sr.p.length:0);window._radarUpDe=parseSourceFlags(sr&&sr.radar_up,sr&&Array.isArray(sr.p)?sr.p.length:0);tierRisk.desert=sr;tierDesertFlags=window._fromRadarDe;streamL=L.featureGroup().addTo(map);applyTiers('desert');});
 const north=$('#north');
 if(north){
  if(localStorage.north_layer==='0')north.checked=false;
  north.onchange=()=>{localStorage.north_layer=north.checked?'1':'0';loadNorth();};
 }
 const basins=$('#basins');
 if(basins){
  basins.checked=localStorage.basins_layer==='1';
  basins.onchange=()=>{localStorage.basins_layer=basins.checked?'1':'0';applyBasinsVisibility();};
 }
 loadNorth();
 await loadRisk();
 loadBorder();
 loadJordanContext();
 if(typeof FlowStatus!=='undefined'&&FlowStatus.load)await FlowStatus.load(CFG);
 VPS=await jget('data/viewpoints.json',[]);
 if(!Array.isArray(VPS))VPS=[];
 if(SRC==='demo'){const A=await allAlerts();const m={};(A.alerts||[]).forEach(a=>{if(a&&a.point)m[a.point]=a;});VPS.forEach(v=>{if(m[v.id])v.current=m[v.id];});}
 drawVP();renderPoints();renderSet();
 if(typeof FlowStatus!=='undefined'&&FlowStatus.renderEtaList)FlowStatus.renderEtaList(VPS);
 $('#q').oninput=renderPoints;
 $('#hdr').textContent='עודכן '+new Date().toLocaleTimeString('he-IL',{hour:'2-digit',minute:'2-digit'});
 const hash=location.hash.slice(1);if(PAGES.includes(hash))show(hash);
 if(typeof bindTap==='function')bindTap(map);
 if(typeof drawMyPoints==='function')drawMyPoints();
 if(typeof resnapNorthPoints==='function')resnapNorthPoints();
 if(typeof renderHot==='function'){renderHot();$('#per').addEventListener('change',renderHot);if(north)north.addEventListener('change',renderHot);}
}
async function loadRisk(){
 let g0=await jget('data/risk_live.geojson',null)||await jget('data/basins.geojson',{type:'FeatureCollection',features:[]});
 g0=applyBasinDisplayOverride(g0,await jget('data/basins_display_outside.geojson',null));
 const features=(g0&&Array.isArray(g0.features)?g0.features:[]).filter(x=>$('#per').checked||!(x.properties&&x.properties.perennial));
 const g={...g0,features};
 if(riskL)map.removeLayer(riskL);
 riskL=L.geoJSON(g,{interactive:false,style:f=>basinStyle(f.properties||{})}).addTo(map);
 applyBasinsVisibility();
}
function riskPopup(p){
 const box=el('div');
 box.appendChild(el('b',null,txt(p.name_he||p.main_nahal,'אגן')));
 const risk=num(p.risk),raw=num(p.risk_raw);
 box.appendChild(el('div',null,'סיכוי: '+(risk!=null?Math.round(risk*100)+'%':(raw!=null?Math.round(raw*100)+'% (גולמי)':'—'))));
 const area=num(p.area_dem);
 box.appendChild(el('div',null,'שטח: '+Math.round(area||0)+' קמ"ר'));
 if(p.perennial)box.appendChild(el('div',null,'נחל איתן'));
 return box;
}
function drawVP(){
 if(vpL)map.removeLayer(vpL);
 if(typeof FlowStatus!=='undefined'&&FlowStatus.clearVpMarks)FlowStatus.clearVpMarks();
 vpL=L.layerGroup(VPS.filter(v=>finiteCoord(v.lat,v.lon)).map(v=>{
  const c=finiteCoord(v.lat,v.lon);
  const flowing=typeof FlowStatus!=='undefined'&&FlowStatus.flowingAtVp&&FlowStatus.flowingAtVp(v.id);
  const fill=(typeof FlowStatus!=='undefined'&&FlowStatus.markerFill)?FlowStatus.markerFill(v):(v.current&&num(v.current.prob)>=thrFor(v.current)?'#c0392b':'#1e88e5');
  const mk=L.circleMarker(c,{radius:flowing?8:7,color:flowing?'#064': '#fff',weight:flowing?3:2,fillColor:fill,fillOpacity:1,className:flowing?'vp-flowing':''}).bindPopup(()=>cardEl(v,true));
  mk.on('click',ev=>{if(ev.originalEvent)ev.originalEvent.__vp=1;});
  if(typeof FlowStatus!=='undefined'&&FlowStatus.setVpMark)FlowStatus.setVpMark(v.id,mk);
  return mk;
 })).addTo(map);
}
const fav=id=>PREFS.points.includes(id);
function cardEl(v,short){
 const c=v.current||{};const fw=Array.isArray(v.first_waves)?v.first_waves.slice(0,12):[];
 const root=el('div',short?'card tight':'card');
 const star=el('button','star'+(fav(v.id)?' on':''),'★');star.type='button';star.setAttribute('aria-label','מועדף: '+txt(v.name_he,'נקודה'));star.setAttribute('aria-pressed',fav(v.id)?'true':'false');
 star.addEventListener('click',()=>toggleFav(String(v.id||'')));
 root.appendChild(star);
 if(fav(v.id)&&!short){
  const off=el('button','btn alt','בטל התראות');off.type='button';
  off.addEventListener('click',()=>cancelPointAlerts(String(v.id||'')));
  root.appendChild(off);
 }
 root.appendChild(el(short?'h3':'h2',null,txt(v.name_he,'נקודה')));
 const bits=[txt(v.nahal),txt(v.region)];
 if(v.basin_name)bits.push('אגן: '+txt(v.basin_name));
 const up=num(v.upstream_km2);if(up!=null)bits.push(Math.round(up)+' קמ"ר');
 root.appendChild(el('div','muted',bits.filter(Boolean).join(' · ')));
 const prob=num(c.prob);
 const p1=el('p');
 p1.appendChild(el('b',null,'סיכוי כעת: '));
 p1.appendChild(document.createTextNode(prob!=null?Math.round(prob*100)+'%':'—'));
 root.appendChild(p1);
 const FS=typeof FlowStatus!=='undefined'?FlowStatus:null;
 const flowing=FS&&FS.flowingAtVp?FS.flowingAtVp(v.id):null;
 if(flowing&&FS.appendFlowingTag)FS.appendFlowingTag(root,flowing);
 else if(FS&&FS.appendArrivalLine)FS.appendArrivalLine(root,FS.arrivalForViewpoint(v));
 else {
  const pEta=el('p');
  pEta.appendChild(document.createTextNode(fmtH(num(c.hours_until_first_wave))+(c.eta_first_wave?' ('+txt(c.eta_first_wave)+')':'')));
  root.appendChild(pEta);
 }
 root.appendChild(el('p',null,'איך מגיעים: '+txt(v.access,'—')));
 if(v.safety)root.appendChild(el('p','muted','⚠️ '+txt(v.safety)));
 const links=navLinks(v.lat,v.lon);
 if(links.length){
  const line=el('p');
  links.forEach((pair,i)=>{if(i)line.appendChild(document.createTextNode(' · '));line.appendChild(extLink(pair[0],pair[1]));});
  root.appendChild(line);
 }
 // Point cards (not popups) are built at start-up while the points page is hidden: fill their forecast-only note when that page is opened (SW v93).
 if(!short&&(()=>{const pg=$('#p-points');return pg&&!pg.classList.contains('on');})()){(window._foCards=window._foCards||[]).push([root,v]);}
 else if(typeof appendForecastOnlyNear==='function'){
  const lat=num(v.snap_lat)!=null?num(v.snap_lat):num(v.lat);
  const lon=num(v.snap_lon)!=null?num(v.snap_lon):num(v.lon);
  appendForecastOnlyNear(root,lat,lon);
 }
 if(FS&&FS.weakAtVp&&FS.weakAtVp(v.id)&&FS.appendWeakTag)FS.appendWeakTag(root);
 if(!short){
  if(fw.length){
   const det=el('details');det.appendChild(el('summary',null,'זמני גל ראשון היסטוריים ('+fw.length+')'));
   const table=el('table');const hr=el('tr');['תאריך','מקום','שעה','שעות מתחילת גשם'].forEach(h=>hr.appendChild(el('th',null,h)));table.appendChild(hr);
   fw.forEach(f=>{const tr=el('tr');[f.date,f.place,f.time_il,f.lag_from_onset_h===''||f.lag_from_onset_h==null?'—':f.lag_from_onset_h].forEach(cell=>tr.appendChild(el('td',null,txt(cell,'—'))));table.appendChild(tr);});
   det.appendChild(table);root.appendChild(det);
  }else root.appendChild(el('div','muted','אין עדיין זמני גל ראשון מתועדים'));
 }
 return root;
}
function renderPoints(){
 const q=($('#q').value||'').trim();const host=$('#plist');clear(host);
 VPS.filter(v=>!q||(txt(v.name_he)+txt(v.nahal)+txt(v.region)).includes(q)).sort((a,b)=>fav(b.id)-fav(a.id)).forEach(v=>host.appendChild(cardEl(v,false)));
}
function savePrefs(){localStorage.prefs=JSON.stringify(PREFS);syncSub(false);renderPoints();drawVP();renderSet();}
function toggleFav(id){if(!/^VP\d{2}$/.test(id))return;PREFS.points=fav(id)?PREFS.points.filter(x=>x!==id):[...PREFS.points,id].slice(0,40);savePrefs();}
function addStream(){
 const s=$('#snew').value.trim();
 if(s&&s.length<=40&&!/[\u0000-\u001f<>]/.test(s)&&!PREFS.streams.includes(s)&&PREFS.streams.length<12){PREFS.streams.push(s);savePrefs();}
 $('#snew').value='';
}
function rmStream(s){PREFS.streams=PREFS.streams.filter(x=>x!==s);savePrefs();}
function confirmUnsub(msg){
 const pst=$('#pst');if(pst)pst.textContent=msg;
 const page=$('#unsub-msg');if(page)page.textContent=msg;
}
function cancelPointAlerts(id){
 if(!/^VP\d{2}$/.test(id)||!fav(id))return;
 PREFS.points=PREFS.points.filter(x=>x!==id);
 savePrefs();
 confirmUnsub('ההתראות לנקודה זו בוטלו.');
}
function cancelStreamAlerts(s){
 PREFS.streams=PREFS.streams.filter(x=>x!==s);
 savePrefs();
 confirmUnsub('ההתראות לנחל זה בוטלו.');
}
async function unsubscribeAll(){
 const pst=$('#pst');
 let endpoint='';
 try{
  if('serviceWorker' in navigator){
   const reg=await navigator.serviceWorker.ready;
   const sub=await reg.pushManager.getSubscription();
   if(sub){endpoint=sub.endpoint||'';await sub.unsubscribe();}
  }
 }catch(e){}
 if(!endpoint){const saved=storedPush();if(saved)endpoint=saved.endpoint;}
 let unsubRes='ok';
 if(endpoint&&hostOk(endpoint)){try{unsubRes=await postSub({action:'unsubscribe',push:{endpoint:endpoint}});}catch(e){unsubRes='network';}}
 localStorage.removeItem('pushsub');
 localStorage.removeItem('myPoints');
 PREFS.points=[];PREFS.streams=[];
 savePrefs();
 if(typeof drawMyPoints==='function')drawMyPoints();
 const msg=unsubRes==='ok'?'כל ההתראות בוטלו. ההרשמה נמחקה מהמכשיר ומהשרת.':'ההתראות בוטלו במכשיר, אבל לא התקבל אישור על מחיקה בשרת ההרשמה. אם תמשיכו לקבל התראות, לחצו שוב על «בטל את כל ההתראות».';
 if(pst)pst.textContent=msg;
 const page=$('#unsub-msg');if(page)page.textContent=msg;
}
function renderSet(){
 const host=$('#favs');if(!host)return;clear(host);
 if(!PREFS.points.length&&!PREFS.streams.length)host.textContent='אין מועדפים עדיין';
 PREFS.points.forEach(id=>{const v=VPS.find(x=>x.id===id);const chip=el('span','chip','📍 '+(v?txt(v.name_he):id)+' ');const b=el('button','unsub','בטל התראות');b.type='button';b.addEventListener('click',()=>cancelPointAlerts(id));chip.appendChild(b);host.appendChild(chip);});
 PREFS.streams.forEach(s=>{const chip=el('span','chip','〰️ '+s+' ');const b=el('button','unsub','בטל התראות');b.type='button';b.addEventListener('click',()=>cancelStreamAlerts(s));chip.appendChild(b);host.appendChild(chip);});
 const th=$('#th'),thv=$('#thv');
 if(th&&thv){th.value=String(Math.round(PREFS.threshold*100));thv.textContent=th.value;}
 if(typeof renderMyPointList==='function')renderMyPointList();
}
async function loadAlerts(){
 const L=await allAlerts();const alerts=Array.isArray(L.alerts)?L.alerts:[];
 const st={};PREFS.streams.forEach(s=>st[norm(s)]=s);const mine=[];
 for(const a of alerts){
  if(!a)continue;
  let why;if(PREFS.points.includes(a.point))why={via:'point'};else if(st[norm(a.nahal)])why={via:'stream',stream:st[norm(a.nahal)]};else continue;
  mine.push({...a,alert:num(a.prob)>=thrFor(a),...why});
 }
 mine.sort((x,y)=>(num(y.prob)||0)-(num(x.prob)||0));
 const host=$('#alist');clear(host);
 const head=el('div','muted','תחזית מ-'+txt(L.issued,'—')+' · מקור: '+txt(L.source,'—')+(L.stub?' · מצב הדגמה (מנוע התחזית עוד לא זמין)':''));
 host.appendChild(head);
 if(!mine.length && !(typeof loadMyPoints==='function' && loadMyPoints().length)){host.appendChild(el('div','card','אין נקודות מועדפות. סמנו ⭐ בנקודות, הוסיפו נחל, או הקישו על המפה ושמרו נקודה.'));return;}
 // UI only: one card per stream (nahal). Several followed points / a followed stream can put many points of the
 // same nahal in the list. The card keeps the most relevant point (flowing now first, then an active alert, then the
 // highest probability); the other points are listed inside the same card.
 const FS0=typeof FlowStatus!=='undefined'?FlowStatus:null;
 const isFlowing=a=>!!(FS0&&FS0.flowingAtVp&&FS0.flowingAtVp(a.point));
 const rank=a=>(isFlowing(a)?4:0)+(a.alert?2:0);
 const groups=[],byKey={};
 for(const a of mine){
  const key=norm(a.nahal)||('point:'+txt(a.point,txt(a.name)));
  let g=byKey[key];
  if(!g){g=byKey[key]={key,items:[]};groups.push(g);}
  g.items.push(a);
 }
 groups.forEach(g=>g.items.sort((x,y)=>rank(y)-rank(x)||(num(y.prob)||0)-(num(x.prob)||0)));
 const conf={low:'נמוכה',medium:'בינונית',high:'גבוהה'};
 for(const g of groups){
  const a=g.items[0];
  const prob=num(a.prob)||0;const cls=a.alert?(prob>=.5?'hi':'mid'):'';
  const card=el('div','card al'+(cls?' '+cls:''));
  const FS=typeof FlowStatus!=='undefined'?FlowStatus:null;
  const flowing=FS&&FS.flowingAtVp?FS.flowingAtVp(a.point):null;
  const info=FS&&FS.arrivalForViewpoint?FS.arrivalForViewpoint({id:a.point,current:a}):null;
  const etaTxt=FS&&FS.arrivalText?FS.arrivalText(info):'';
  const nahal=txt(a.nahal,txt(a.name));
  const title=a.alert?`סיכוי גבוה לשיטפון ב${nahal}`:`${nahal} – אין התראה`;
  card.appendChild(el('h2',null,title));
  if(a.name&&norm(a.name)!==norm(nahal))card.appendChild(el('div','muted','הנקודה הקובעת: '+txt(a.name)));
  const viaStream=g.items.find(x=>x.via==='stream'&&x.stream);
  if(viaStream)card.appendChild(el('div','muted','במעקב דרך: '+txt(viaStream.stream)));
  if(flowing&&FS.appendFlowingTag)FS.appendFlowingTag(card,flowing);
  card.appendChild(el('div',null,'סיכוי: '+Math.round(prob*100)+'% (סף '+Math.round(thrFor(a)*100)+'%) · ודאות: '+(conf[a.confidence]||'—')));
  if(!flowing&&FS&&FS.appendArrivalLine&&info)FS.appendArrivalLine(card,info);
  else if(!flowing&&etaTxt)card.appendChild(el('div','eta-line',etaTxt));
  else if(!flowing) card.appendChild(el('div',null,'גל ראשון: '+txt(a.eta_first_wave,'—')+' · שיא: '+txt(a.eta_peak,'—')));
  else if(a.eta_peak) card.appendChild(el('div','muted','שיא: '+txt(a.eta_peak)));
  if(g.items.length>1){
   const det=el('details','al-more');det.appendChild(el('summary',null,'עוד נקודות בנחל ('+(g.items.length-1)+')'));
   g.items.slice(1).forEach(x=>{
    const xp=num(x.prob)||0;
    const xi=FS&&FS.arrivalForViewpoint?FS.arrivalForViewpoint({id:x.point,current:x}):null;
    const xt=isFlowing(x)?'זורם עכשיו':(FS&&FS.arrivalText&&xi?FS.arrivalText(xi):'');
    det.appendChild(el('div','muted',txt(x.name,txt(x.point))+' · סיכוי '+Math.round(xp*100)+'%'+(x.alert?' · מעל הסף':'')+(xt?' · '+xt:'')));
   });
   card.appendChild(det);
  }
  host.appendChild(card);
 }
 if(typeof appendMyPointAlerts==='function') await appendMyPointAlerts(host);
}
function hostOk(endpoint){
 try{
  const u=new URL(endpoint);
  if(u.protocol!=='https:'||u.username||u.password)return false;
  const h=u.hostname.toLowerCase().replace(/\.$/,'');
  if(h==='fcm.googleapis.com'||h==='updates.push.services.mozilla.com')return true;
  if(h.endsWith('.push.apple.com')&&h.length>'.push.apple.com'.length)return true;
  if(h.endsWith('.notify.windows.com')&&h.length>'.notify.windows.com'.length)return true;
  return false;
 }catch(e){return false;}
}
function subscribeUrlOk(url){
 try{const u=new URL(url);return u.protocol==='https:'&&(u.hostname==='script.google.com'||u.hostname==='script.googleusercontent.com');}
 catch(e){return false;}
}
const b64=s=>{const p='='.repeat((4-s.length%4)%4);const r=atob((s+p).replace(/-/g,'+').replace(/_/g,'/'));return Uint8Array.from([...r].map(c=>c.charCodeAt(0)));};
function storedPush(){try{const p=JSON.parse(localStorage.pushsub||'null');return p&&hostOk(p.endpoint)?p:null;}catch(e){return null;}}
function subRecord(){return{action:'register',uid:UID,points:PREFS.points,streams:PREFS.streams,threshold:OWN_THR?PREFS.threshold:null,custom:(typeof myPointsPayload==='function')?myPointsPayload():[],push:storedPush(),updated:new Date().toISOString()};}
// Returns one of: 'ok' (server confirmed), 'not_configured', 'rejected', 'limited', 'full', 'network', 'unreadable'.
// The subscription store (Apps Script) answers text/plain 'ok' | 'bad' | 'limited' | 'full' and allows CORS, so the reply is readable.
async function postSub(body){
 if(!CFG||!subscribeUrlOk(CFG.subscribe_url))return 'not_configured';
 let r;
 try{r=await fetch(CFG.subscribe_url,{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify(body),redirect:'follow'});}
 catch(e){return 'network';}
 if(!r.ok)return 'network';
 let t='';
 try{t=(await r.text()).trim();}catch(e){return 'unreadable';}
 if(t==='ok')return 'ok';
 if(t==='limited'||t==='full'||t==='bad')return t==='bad'?'rejected':t;
 return 'unreadable';
}
const SUB_ERR={
 not_configured:'שרת ההרשמה לא מוגדר באתר, ולכן ההתראות לא נשמרו.',
 rejected:'שרת ההרשמה דחה את ההרשמה. ההתראות לא נשמרו. נסו שוב מאוחר יותר.',
 limited:'יותר מדי ניסיונות בשעה האחרונה. נסו שוב מאוחר יותר.',
 full:'שרת ההרשמה מלא, ולכן ההתראות לא נשמרו.',
 network:'אין חיבור לשרת ההרשמה, ולכן ההתראות לא נשמרו. בדקו חיבור ונסו שוב.',
 unreadable:'לא התקבל אישור משרת ההרשמה, ולכן ההתראות לא נשמרו. נסו שוב מאוחר יותר.'
};
async function enablePush(){
 const pst=$('#pst');
 try{
  const reg=await navigator.serviceWorker.ready;
  if(await Notification.requestPermission()!=='granted')throw new Error('לא ניתנה הרשאה');
  if(!CFG.vapid_public)throw new Error('מפתח VAPID ציבורי חסר בהגדרות האתר');
  const s=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:b64(CFG.vapid_public)});
  const json=s.toJSON();
  if(!hostOk(json.endpoint))throw new Error('שירות ההתראות של הדפדפן הזה לא נתמך');
  localStorage.pushsub=JSON.stringify(json);
  pst.textContent='שומר את ההרשמה...';
  const res=await postSub(subRecord());
  pst.textContent=res==='ok'?'התראות הופעלו. ההרשמה נשמרה בשרת הפרטי ואושרה, וההתראות נשלחות מהבדיקה השעתית.':'ההרשאה ניתנה במכשיר, אבל '+(SUB_ERR[res]||SUB_ERR.unreadable);
 }catch(e){pst.textContent='שגיאה: '+(e&&e.message?e.message:e);}
}
async function syncSub(verbose){
 if(!storedPush())return;
 const res=await postSub(subRecord());
 if(verbose){
  $('#pst').textContent=res==='ok'?'ההעדפות עודכנו בשרת ההרשמה.':'ההעדפות נשמרו במכשיר, אבל '+(SUB_ERR[res]||SUB_ERR.unreadable);
 }
}
async function testPush(){
 const reg=await navigator.serviceWorker.ready;
 reg.showNotification('בדיקת התראה',{body:'כך תיראה התראת שיטפון במכשיר הזה',icon:'./icon-192.png',dir:'rtl',lang:'he',actions:[{action:'unsubscribe',title:'בטל התראות'}],data:{url:location.href.split('#')[0]+'#alerts',settings:location.href.split('#')[0]+'#set'}});
 $('#pst').textContent='הוצגה התראת בדיקה מקומית. התראות אמיתיות נשלחות רק מהבדיקה השעתית.';
}
document.querySelectorAll('nav button').forEach(b=>b.addEventListener('click',()=>show(b.dataset.p)));
$('#gate-ok').addEventListener('click',()=>{if($('#gate-hide').checked){try{localStorage.hide_disclaimer_v2='1';}catch(e){}}$('#gate').hidden=true;const m=$('#main');if(m)m.focus();});
// Accessibility: the first-visit dialog is modal, so keep Tab inside it and give it initial focus.
$('#gate').addEventListener('keydown',e=>{if(e.key!=='Tab')return;const f=[...$('#gate').querySelectorAll('a[href],button,input')].filter(x=>!x.disabled&&x.offsetParent!==null);if(!f.length)return;const first=f[0],last=f[f.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}});
$('#add-stream').addEventListener('click',addStream);
$('#enable-push').addEventListener('click',()=>enablePush());
$('#test-push').addEventListener('click',()=>testPush());
$('#unsubscribe-all').addEventListener('click',()=>unsubscribeAll());
$('#th').addEventListener('input',e=>{$('#thv').textContent=e.target.value;});
$('#th').addEventListener('change',e=>{const v=Number(e.target.value);if(Number.isFinite(v)){OWN_THR=true;PREFS.threshold=Math.min(0.9,Math.max(0.05,v/100));savePrefs();}});
// Share + add-to-home-screen (settings only). Does not change the model, threshold, or alerts.
const SHARE_TITLE='שיטפון בדרך';
const SHARE_TEXT='מפה לרודפי שיטפונות: איפה נחלים צפויים לזרום אחרי הגשם. לא מערכת התרעה בטיחותית.';
function siteUrl(){
 try{return new URL('./',location.href).href;}
 catch(e){return 'https://eyalevi235-arch.github.io/Flood-alerts/';}
}
function sharePayload(){return SHARE_TEXT+'\n'+siteUrl();}
function isStandalone(){
 return window.matchMedia('(display-mode: standalone)').matches||window.navigator.standalone===true;
}
function isIOS(){
 return /iphone|ipad|ipod/i.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
}
let deferredInstall=null;
function setInstallUi(){
 const btn=$('#install-app'),hint=$('#install-hint');
 if(!btn)return;
 if(isStandalone()){btn.hidden=true;if(hint)hint.hidden=true;return;}
 btn.hidden=false;
}
async function shareSite(){
 const status=$('#share-status'),wa=$('#share-wa'),url=siteUrl(),packed=sharePayload();
 if(status){status.hidden=true;status.textContent='';}
 if(wa)wa.hidden=true;
 if(navigator.share){
  try{await navigator.share({title:SHARE_TITLE,text:SHARE_TEXT,url});return;}
  catch(e){if(e&&e.name==='AbortError')return;}
 }
 let copied=false;
 try{await navigator.clipboard.writeText(packed);copied=true;}
 catch(e){
  try{
   const ta=document.createElement('textarea');
   ta.value=packed;ta.setAttribute('readonly','');ta.style.position='fixed';ta.style.inset='0';
   document.body.appendChild(ta);ta.select();copied=document.execCommand('copy');ta.remove();
  }catch(_){}
 }
 if(status){
  status.textContent=copied?'הקישור והטקסט הועתקו. אפשר גם לשתף בוואטסאפ.':'לא ניתן להעתיק אוטומטית. אפשר לשתף בוואטסאפ.';
  status.hidden=false;
 }
 if(wa){wa.href='https://wa.me/?text='+encodeURIComponent(packed);wa.hidden=false;}
}
async function installApp(){
 const hint=$('#install-hint');
 if(deferredInstall){
  try{
   deferredInstall.prompt();
   await deferredInstall.userChoice;
  }catch(e){}
  deferredInstall=null;
  if(hint)hint.hidden=true;
  setInstallUi();
  return;
 }
 if(!hint)return;
 hint.textContent=isIOS()
  ?'באייפון: לחצו על שיתוף (הריבוע עם החץ) למטה, ואז על הוסף למסך הבית.'
  :'בכרום: פתחו את התפריט (שלוש הנקודות) למעלה, ואז לחצו על הוספה למסך הבית.';
 hint.hidden=false;
}
window.addEventListener('beforeinstallprompt',e=>{
 e.preventDefault();
 deferredInstall=e;
 setInstallUi();
});
window.addEventListener('appinstalled',()=>{deferredInstall=null;setInstallUi();});
const shareBtn=$('#share-site'),installBtn=$('#install-app');
if(shareBtn)shareBtn.addEventListener('click',()=>shareSite());
if(installBtn)installBtn.addEventListener('click',()=>installApp());
setInstallUi();
// Gate starts hidden in HTML (no flash for users who already accepted); shown only if not yet accepted. Closes only via #gate-ok.
// Old ack_disclaimer_v1 is ignored on purpose: shown every visit unless "don't show again" was checked.
$('#gate').hidden=(()=>{try{return localStorage.hide_disclaimer_v2==='1';}catch(e){return false;}})();
if(!$('#gate').hidden){const ok=$('#gate-ok');if(ok)ok.focus();}
// Reload forecast/risk and the radar flag file. Clears the PWA cache (not the MapLibre vendor cache), then
// navigates with ?refresh= so the service worker and GitHub Pages cannot answer from a stale entry.
function refreshLatest(){
 const btn=$('#refresh-data');
 if(!btn||btn.disabled)return;
 btn.disabled=true;
 btn.setAttribute('aria-busy','true');
 const stamp=String(Date.now());
 try{sessionStorage.setItem('flood_refresh',stamp);}catch(e){}
 let gone=false;
 const go=()=>{
  if(gone)return;
  gone=true;
  const u=new URL(location.href);
  u.searchParams.set('refresh',stamp);
  location.replace(u.href);
 };
 const jobs=[];
 if(window.caches&&caches.keys)jobs.push(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.indexOf('flood-vendor-')!==0).map(k=>caches.delete(k)))).catch(()=>{}));
 Promise.all(jobs).then(go,go);
 setTimeout(go,2500);
}
const refreshBtn=$('#refresh-data');
if(refreshBtn)refreshBtn.addEventListener('click',refreshLatest);
if('serviceWorker'in navigator){
 navigator.serviceWorker.register('./sw.js').then(reg=>{
  const ping=()=>reg.update();
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')ping();});
  window.addEventListener('focus',ping);
  setInterval(ping,60*1000);
 });
 // Attach after the first SW is ready, so a first visit does not reload, but a later update does (once).
 navigator.serviceWorker.ready.then(()=>{
  // Wait so the first claim (new visitor) is not treated as an update.
  setTimeout(()=>{
   let refreshing=false;
   navigator.serviceWorker.addEventListener('controllerchange',()=>{
    if(refreshing)return;
    refreshing=true;
    location.reload();
   });
  },2000);
 });
}
init();

// Display only: a feature with properties.dash=[i,j] draws vertices i..j dashed (e.g. 10754 across the evaporation ponds). Engine/tap geometry is untouched.
function dashSplit(g){
 if(!g||!Array.isArray(g.features))return g;
 const out=[];
 g.features.forEach(f=>{
  const d=f.properties&&f.properties.dash,c=f.geometry&&f.geometry.coordinates;
  if(!Array.isArray(d)||!Array.isArray(c)||f.geometry.type!=='LineString'){out.push(f);return;}
  const i=Math.max(0,d[0]|0),j=Math.min(c.length-1,d[1]|0);
  const part=(a,b,dash)=>{if(b>a)out.push({type:'Feature',geometry:{type:'LineString',coordinates:c.slice(a,b+1)},properties:Object.assign({},f.properties,{_dash:dash})});};
  part(0,i,false);part(i,j,true);part(j,c.length-1,false);
 });
 return Object.assign({},g,{features:out});
}
