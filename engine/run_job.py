"""Hourly job (GitHub Actions). Writes site/data/{alerts_latest.json,risk_live.geojson,viewpoints.json,config.json}; then sends web push.
env: FORECAST_MODEL (icon_seamless; fallback ecmwf_ifs025), VAPID_PRIVATE_KEY, VAPID_PUBLIC_KEY, VAPID_SUB (mailto:...),
     SUBSCRIPTIONS_URL + SUBSCRIPTIONS_TOKEN (private Apps Script store only; never a file in the repo),
     USE_IMS_RADAR=0 (not implemented here; needs IMS token).
Push is sent only when VAPID_PRIVATE_KEY is set (the Action). Payloads are built from this job's alert fields.
Dead endpoints (HTTP 404/410) are pruned on the private store. Secrets and endpoint URLs are not printed."""
import os,math,sys,json,re,time,copy,traceback,datetime as dt,glob,urllib.parse,pandas as pd
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); import importlib
ENGINE_VERSION=os.environ.get('ENGINE_VERSION','v2')   # one-line switch: 'v1' = old engine/flood_engine.py
def _load_engine(v): return importlib.import_module('flood_engine' if v=='v1' else 'flood_engine_v2')
fe=_load_engine(ENGINE_VERSION)
_CALJ=json.load(open(f'{fe.ROOT}/model/calibration.json')); DESERT_THR=float((_CALJ.get('selected') or _CALJ).get('alert_thr') or 0.3)
def north_alert_thr():
    """Published north/center thresholds per sub-region (site/data/config.json north_alert_thr). 0.3 = legacy fallback."""
    try:
        import nondesert as _nd
        return dict(center=_nd.ALERT_THR['center'],ne=_nd.ALERT_THR['ne'])
    except Exception:
        return dict(center=0.3,ne=0.3)
def _north_thr(a):
    """Alert threshold for a north/center alert record: its published `thr`, else the sub-region value, else 0.3."""
    try:
        t=a.get('thr')
        if isinstance(t,(int,float)) and 0.05<=float(t)<=0.9: return float(t)
        v=north_alert_thr().get('ne' if a.get('sub')=='ne' else 'center')
        return float(v) if isinstance(v,(int,float)) else 0.3
    except Exception:
        return 0.3
ROOT=fe.ROOT; SITE=f'{ROOT}/site/data'; os.makedirs(SITE,exist_ok=True); os.makedirs(f'{ROOT}/state',exist_ok=True)
def _publish_output(ok, reason=None):
    '''Tell the Actions workflow whether to deploy. On failure, do not write site files.'''
    flag='true' if ok else 'false'
    out=os.environ.get('GITHUB_OUTPUT')
    if out:
        try:
            with open(out,'a',encoding='utf-8') as f: f.write(f'publish={flag}\n')
        except OSError: pass
    summ=os.environ.get('GITHUB_STEP_SUMMARY')
    if summ and not ok:
        try:
            with open(summ,'a',encoding='utf-8') as f:
                f.write('## Open-Meteo: forecast not published\n\n')
                f.write(f'{reason or "no data"}\n\n')
                f.write('The previous site forecast was left unchanged.\n')
        except OSError: pass
    if not ok: print('WARNING: publish=false;', reason or 'no data')

def vapid_public():
    """Actions secret when set; otherwise the published vapid_public_key.txt. Never logs the key."""
    k=os.environ.get('VAPID_PUBLIC_KEY','').strip()
    if k: return k
    try: return open(f'{ROOT}/vapid_public_key.txt',encoding='utf-8').read().strip()
    except OSError: return ''
def jload(p,d):
    try: return json.load(open(p))
    except Exception: return d
def _clean(o):
    if isinstance(o,float): return o if math.isfinite(o) else None
    if isinstance(o,dict): return {k:_clean(v) for k,v in o.items()}
    if isinstance(o,(list,tuple)): return [_clean(v) for v in o]
    if hasattr(o,'item') and not isinstance(o,(str,bytes)):
        try: return _clean(o.item())
        except Exception: return o
    return o
# Public files under site/ carry no rain amounts: drop rain*/…_rain… and …_mm… keys (the engine still uses rain internally).
_NO_PUBLIC=re.compile(r'(^|_)rain|(^|_)mm(_|$)')
# Hydrometric station identifiers, event counts and station-derived series must not be published (Water Authority data is internal).
HYDRO_VP_KEYS=frozenset({'station','station_sid','station_km','n_events','lag_from_rain_start_h','lag_from_peak_rain_h','median_peak_m3s','lag_time_note'})
def _public(o):
    if isinstance(o,dict): return {k:_public(v) for k,v in o.items() if not (isinstance(k,str) and _NO_PUBLIC.search(k))}
    if isinstance(o,list): return [_public(v) for v in o]
    return o
def public_viewpoint(d):
    """Drop hydrometric station fields from one viewpoint dict (in case they reappear in the source CSV)."""
    if not isinstance(d,dict): return d
    return {k:v for k,v in d.items() if k not in HYDRO_VP_KEYS}

def _on(name):
    """Repo/Actions flag: 1/on/true/yes. Default off."""
    return os.environ.get(name,'').strip().lower() in ('1','on','true','yes')
def write_flowing_now():
    """Publish site/data/flowing_now.json from data/approved_flowing.csv only (see tools/build_flowing_now.py)."""
    tools=os.path.join(ROOT,'tools')
    if tools not in sys.path: sys.path.insert(0,tools)
    import build_flowing_now as _fn
    payload=_fn.build()
    print(f"flowing_now: {len(payload.get('items') or [])} current items")
    return payload
def jsave(p,o,indent=None):
    o=_clean(o)
    if os.path.abspath(p).startswith(os.path.abspath(SITE)+os.sep): o=_public(o)
    json.dump(o,open(p+'.tmp','w'),ensure_ascii=False,indent=indent,default=str,allow_nan=False,separators=None if indent else (',',':')); os.replace(p+'.tmp',p)
norm=lambda x:str(x).replace('נחל ','').strip()
def desert_outlets():
    import gzip
    with gzip.open(f'{ROOT}/data/channel_segments.json.gz','rt') as f: return (json.load(f).get('meta') or {}).get('basin_outlet_segment') or {}
_PROMO={}
def desert_viewpoint_segments(vp,max_m=100):
    """{desert viewpoint id: nearest desert segment id within max_m of its snapped point}. Used only to align alert flags with the line decision."""
    segs=[]
    for s in desert_segments():
        co=s.get('coords') or []
        if len(co)==1: co=co*2
        if len(co)<2: continue
        la=[c[1] for c in co]; lo=[c[0] for c in co]
        segs.append((int(s['id']),co,min(la)-0.002,max(la)+0.002,min(lo)-0.002,max(lo)+0.002))
    out={}
    for _,v in vp.iterrows():
        try:
            if int(float(v.get('desert') or 0))!=1: continue
            lat=float(v.snap_lat); lon=float(v.snap_lon)
        except (TypeError,ValueError): continue
        best=None
        for sid,co,a,b,c,d0 in segs:
            if lat<a or lat>b or lon<c or lon>d0: continue
            d=_seg_dist_m(lat,lon,co)
            if d<=max_m and (best is None or d<best[0]): best=(d,sid)
        if best: out[v.id]=best[1]
    return out
def _dominant_cap(dr,compact,R,st):
    """RADAR_DOMINANT_MODE=on: forecast-only desert values (not radar-confirmed) are capped at 20% and published as such."""
    if not dr.dominant() or compact is None: return
    try:
        ns,nb=dr.cap_forecast_only(compact,R)
        jsave(f'{SITE}/segment_risk.json',compact); jsave(f'{SITE}/risk_live.geojson',R)
        st['forecast_capped']=dict(segments=ns,basins=nb); print(f'radar dominant: forecast-only values capped at {dr.FORECAST_CAP}: {ns} segments, {nb} basins')
    except Exception:
        traceback.print_exc(); print('radar dominant cap failed (values keep the previous rule)')
def desert_viewpoint_segments_full(vp,max_m=100):
    """desert_viewpoint_segments (within 100 m) plus, for the viewpoints that have none, the largest segment of the viewpoint's basin
    (only used to read the radar decision for push / alert capping)."""
    import desert_radar as _dr
    out=desert_viewpoint_segments(vp,max_m); bs=_dr.basin_segments(desert_segments())
    for _,v in vp.iterrows():
        try:
            if int(float(v.get('desert') or 0))!=1 or v.id in out: continue
            k=str(int(float(v.get('basin_sid'))))
        except (TypeError,ValueError): continue
        if k in bs: out[v.id]=bs[k]
    return out
def desert_radar_step(compact,seg_ids,R,now):
    """Desert outputs from the VM radar run (branch radar-live, fetched by the workflow with git; see engine/desert_radar.py).
    Any problem leaves this run's ICON-only desert files untouched. Duration/fans above were computed from the ICON run on purpose.
    Only probabilities, times and ids are copied; nothing here handles radar grids or rain amounts."""
    import desert_radar as dr
    m=dr.mode(); st=dr.status(m,'off')
    if m=='off': print('desert radar: off (DESERT_RADAR_MODE=off)'); _dominant_cap(dr,compact,R,st); return st
    try:
        J,e=dr.load(os.environ.get('RADAR_LIVE_FILE') or f'{ROOT}/.radar_live/latest.json')
        if J is None: st=dr.status(m,'missing',e)
        elif compact is None or seg_ids is None: st=dr.status(m,'no_icon_segments')
        else:
            dsids=[str(f['properties'].get('sid')) for f in R.get('features',[]) if (f.get('properties') or {}).get('desert')==1 and f['properties'].get('risk') is not None]
            ok,reason,detail=dr.validate(J,compact,seg_ids,dsids,DESERT_THR,now=dt.datetime.now(dt.timezone.utc))
            st=dr.status(m,reason,detail,J)
            if ok and m=='on':
                dr.apply_segments(compact,J,seg_ids); jsave(f'{SITE}/segment_risk.json',compact)
                nb=dr.apply_basins(R,J,compact,desert_outlets()); jsave(f'{SITE}/risk_live.geojson',R)
                st['basins_updated']=nb
                if dr.use_model(J): _PROMO['dm']=J['desert_seg']['dm']; _PROMO['p']=J['desert_seg']['p']
    except Exception:
        traceback.print_exc(); st=dr.status(m,'error')
    _dominant_cap(dr,compact,R,st)
    print(f'desert radar: mode={st["mode"]} source={st["source"]} reason={st["reason"]}'+(f' issued={st.get("radar_issued_utc")} segments={st.get("segments")} basins={st.get("basins_updated")}' if st['reason']=='ok' else ''))
    return st
def _main():
    t0=time.time(); now=pd.Timestamp.now('UTC').tz_localize(None).floor('h'); g=None; err=None
    if os.environ.get('USE_IMS_RADAR','0')=='1': print('USE_IMS_RADAR=1 ignored: radar input not supported in the Actions engine (needs IMS token + regridding)')
    for m in [os.environ.get('FORECAST_MODEL','icon_seamless'),'ecmwf_ifs025']:
        try: g=fe.openmeteo_grid(m); break
        except Exception as e:
            err=e; traceback.print_exc()
            if isinstance(e, getattr(fe,'DailyLimitExceeded',())):
                print('Open-Meteo daily limit exceeded; not trying another model')
                break
    try:
        import om_client
        print(om_client.stats_line())
    except Exception:
        pass
    if g is None:
        reason=f'Open-Meteo unavailable ({type(err).__name__ if err else "unknown"}: {err}); leaving the previous forecast on the site'
        _publish_output(False, reason)
        return 0
    print(f'grid {g.name} {g.t[0]}..{g.t[-1]} max cell total {float(g.cs[-1].max()):.1f} mm ({time.time()-t0:.0f}s)')
    compact_d=None; seg_ids=None
    A=fe.evaluate_points(g,now); out=dict(issued=fe.il(now),source=f'flood_engine/{g.name}',stub=False,alerts=A); jsave(f'{SITE}/alerts_latest.json',out,1)
    try:
        segs=fe.score_channel_segments(g,now)
        t0s=int(pd.Timestamp(now).timestamp())
        # Arrays are indexed by segment id (ids are sparse after the v5arava/v7zin fixes); gaps are None.
        _n=max(int(s['id']) for s in segs)+1; _pos=[None]*_n
        for s in segs: _pos[int(s['id'])]=s
        _gap=dict(prob=None,rain=None,lead=None,eta=None,tt_p10_s=None,tt_med_s=None)
        segs_d=[x if x is not None else _gap for x in _pos]
        compact=dict(v=1,t0=t0s,issued=fe.il(now),
            p=[round(s['prob'],3) if s['prob'] is not None else None for s in segs_d],rain=[s['rain'] for s in segs_d],
            lead=[s['lead'] for s in segs_d],
            em=[int(round((s['eta']-now).total_seconds()/60)) if s['eta'] is not None else -1 for s in segs_d],
            tp=[int(round(s['tt_p10_s']/60)) if s['tt_p10_s'] is not None else None for s in segs_d],tm=[int(round(s['tt_med_s']/60)) if s['tt_med_s'] is not None else None for s in segs_d])
        compact['from_radar']=[0 if x is not None else None for x in compact['p']]
        compact['radar_up']=[0 if x is not None else None for x in compact['p']]
        jsave(f'{SITE}/segment_risk.json',compact)
        compact_d=compact; seg_ids={int(x['id']) for x in segs}
        print(f'segments: {len(segs)} scored, {sum(s["prob"]>=DESERT_THR for s in segs)} with prob>={DESERT_THR} ({time.time()-t0:.0f}s)')
    except Exception:
        traceback.print_exc(); print('segment scoring failed')
    R,n=fe.live_risk(g,now,f'{ROOT}/data/basins_simplified.geojson'); jsave(f'{SITE}/risk_live.geojson',R)
    nd_dt=None
    nd_info=None
    try:
        import nondesert as nd
        t_nd=time.time()
        gN=fe.openmeteo_grid(m, past_days=31)
        info=nd.score_all(gN, now); nd_info=info
        geo, compact=nd.write_outputs(info, fe.il(now), now)
        compact['t0']=int(pd.Timestamp(now).tz_localize('UTC').timestamp())
        compact['from_radar']=[0 if x is not None else None for x in compact['p']]
        jsave(f'{SITE}/risk_nondesert.geojson', geo)
        jsave(f'{SITE}/segment_risk_nondesert.json', compact)
        for b in info['basins'].values():
            if not b['alert']: continue
            A.append(dict(point='ND'+b['sid'], name=b['name'], nahal=b['name'], region='north_center',
                prob=b['p'], sub=b['sub'], thr=b['thr'], eta_first_wave=None, hours_until_first_wave=None,
                rain_summary=dict(basin_mean_mm=b['rain']), confidence='low', estimate=True, source='nondesert_flow'))
        jsave(f'{SITE}/alerts_latest.json', out, 1)
        nd_dt=time.time()-t_nd
        print(f'nondesert: {info["n_basins"]} basins, {info["n_segs"]} segments, {info["n_alert"]} over threshold, grid {gN.t[0]}..{gN.t[-1]} ({nd_dt:.0f}s, job {time.time()-t0:.0f}s)')
    except Exception:
        traceback.print_exc(); print('nondesert scoring failed')
    try:
        import duration as _fdur
        _fdur.write_from_job(fe, g, now, R, nd_info, SITE)
    except Exception:
        traceback.print_exc(); print('flow duration failed')
    try:
        import fans as _fans
        _fans.write_from_job(fe, now, SITE)
    except Exception:
        traceback.print_exc(); print('alluvial fans failed')
    dr_st=desert_radar_step(compact_d,seg_ids,R,now)
    A_icon=copy.deepcopy(A)   # push (notify) keeps using the unaligned ICON alerts; alerts are off anyway (FLOOD_PUSH_ENABLED=0 on the VM)
    try:
        if _PROMO.get('dm'):
            import desert_radar as _dr
            vp0=pd.read_csv(f'{ROOT}/data/viewpoints.csv').fillna('')
            na=_dr.align_alerts(A,desert_viewpoint_segments(vp0),_PROMO['dm'],DESERT_THR); dr_st['alerts_aligned']=na
            jsave(f'{SITE}/alerts_latest.json',out,1); print(f'desert model: {na} viewpoint alerts aligned with the line decision')
    except Exception:
        traceback.print_exc(); print('desert alert alignment failed (alerts keep ICON values)')
    A_push=A_icon; push_seg=None
    try:
        import desert_radar as _dr
        if _dr.dominant():
            segmap=desert_viewpoint_segments_full(pd.read_csv(f'{ROOT}/data/viewpoints.csv').fillna(''))
            dmv=_PROMO.get('dm') or []
            nc=0
            for a in A:
                if a.get('region')=='north_center' or not isinstance(a.get('prob'),(int,float)): continue
                sid=segmap.get(a.get('point'))
                if not (isinstance(sid,int) and 0<=sid<len(dmv) and dmv[sid] in (0,1)) and a['prob']>_dr.FORECAST_CAP: a['prob']=_dr.FORECAST_CAP; nc+=1
            if nc: jsave(f'{SITE}/alerts_latest.json',out,1); print(f'radar dominant: {nc} uncovered desert alerts capped at {_dr.FORECAST_CAP}')
        if _dr.push_follow() and _PROMO.get('dm'):
            A_push=copy.deepcopy(A_icon)
            segmap=desert_viewpoint_segments_full(pd.read_csv(f'{ROOT}/data/viewpoints.csv').fillna(''))
            day=fe.il(now)[:10]
            cnt=_dr.follow_alerts(A_push,segmap,_PROMO['dm'],_PROMO['p'],_dr.push_uncovered(),day)
            push_seg=dict(dm=_PROMO['dm'],p=_PROMO['p'],uncovered=_dr.push_uncovered(),day=day); dr_st['push_follow']=cnt
            print(f'push follows radar decision: {cnt}')
        elif _dr.push_follow(): print('push follows radar: no radar decision this run -> ICON alerts (unchanged)')
    except Exception:
        traceback.print_exc(); print('push follow-radar failed (push keeps ICON alerts)'); A_push=A_icon; push_seg=None
    # static viewpoints.json = viewpoints.csv + historical first waves + current alert (replaces /api/viewpoints).
    # Hydro station ids/names, event counts, peak discharge and station-derived lags stay internal and are never published.
    vp=pd.read_csv(f'{ROOT}/data/viewpoints.csv').fillna(''); fw=pd.read_csv(f'{ROOT}/data/first_wave_times.csv').fillna(''); al={a['point']:a for a in A}; V=[]
    for _,v in vp.iterrows():
        d=v.to_dict(); k=norm(v.nahal)
        d['first_waves']=fw[fw.nahal.astype(str).str.contains(k,regex=False)].head(12)[['date','place','time_il','kind','lag_from_onset_h','lag_from_peak_h','note']].to_dict('records') if k else []
        d['current']=al.get(v.id); V.append(public_viewpoint(d))
    jsave(f'{SITE}/viewpoints.json',V)
    write_flowing_now()
    dates=sorted(os.path.basename(p)[5:15] for p in glob.glob(f'{SITE}/risk_20*.geojson'))
    pub=vapid_public()
    jsave(f'{SITE}/config.json',dict(vapid_public=pub,risk_dates=dates,live=out['issued'],subscribe_url=os.environ.get('SUBSCRIBE_URL',''),now=dt.datetime.now(dt.timezone.utc).isoformat(),nd_geom_version='v3e',desert_geom_version='v8p',desert_alert_thr=DESERT_THR,north_alert_thr=north_alert_thr(),desert_source=dr_st,eta_radar=_on('ETA_RADAR_MODE'),weak_monitor=_on('WEAK_MONITOR_MODE')),1)
    nal=sum(a['prob']>=(_north_thr(a) if a.get('region')=='north_center' else DESERT_THR) for a in A); print(f'alerts: {len(A)} points, {nal} over their region threshold (desert {DESERT_THR}, north/center {north_alert_thr()}) (engine {fe.__name__}); risk: {n} basins scored; vapid_public={"secret" if os.environ.get("VAPID_PUBLIC_KEY","").strip() else ("file" if pub else "missing")}; {time.time()-t0:.0f}s')
    notify(A_push,g,now,push_seg); _publish_output(True); return 0
# Same 60 m cap as site/tap_basin.js NORTH_RESNAP_M / snapToleranceMeters. No zoom on the server.
NORTH_SNAP_M=60
_NORTH_SEGS=None
_NORTH_ID_MAP=None
def north_segments():
    global _NORTH_SEGS
    if _NORTH_SEGS is None:
        import gzip
        with gzip.open(f'{ROOT}/data/channel_segments_nondesert.json.gz','rt') as f:
            _NORTH_SEGS=json.load(f).get('segments') or []
    return _NORTH_SEGS
def north_id_map():
    global _NORTH_ID_MAP
    if _NORTH_ID_MAP is None:
        raw=jload(f'{ROOT}/data/id_map_nondesert_v2_to_v3b.json',{})
        _NORTH_ID_MAP=raw if isinstance(raw,dict) else {}
    return _NORTH_ID_MAP
def _seg_dist_m(lat,lon,coords):
    import math
    kx=111320*math.cos(math.radians(lat)); ky=110540
    px,py=lon*kx, lat*ky
    best=1e18
    for k in range(1,len(coords)):
        ax,ay=coords[k-1][0]*kx, coords[k-1][1]*ky
        bx,by=coords[k][0]*kx, coords[k][1]*ky
        dx,dy=bx-ax, by-ay
        L2=dx*dx+dy*dy
        t=0 if L2==0 else max(0.0,min(1.0,((px-ax)*dx+(py-ay)*dy)/L2))
        d=math.hypot(px-(ax+t*dx), py-(ay+t*dy))
        if d<best: best=d
    return best
def resolve_north_segment(lat,lon,old_seg=None):
    """Nearest current north/center segment within 60 m. A v2->v3b id is used only if that segment is inside the radius."""
    mapped=None
    if old_seg is not None:
        raw=north_id_map().get(str(int(old_seg)))
        if raw is not None:
            try: mapped=int(raw)
            except (TypeError,ValueError): mapped=None
    nearest=None
    mapped_d=None
    for s in north_segments():
        coords=s.get('coords') or []
        if len(coords)<2: continue
        d=_seg_dist_m(lat,lon,coords)
        sid=int(s['id'])
        if mapped is not None and sid==mapped: mapped_d=d
        if d<=NORTH_SNAP_M and (nearest is None or d<nearest[0]): nearest=(d,sid)
    if mapped is not None and mapped_d is not None and mapped_d<=NORTH_SNAP_M: return mapped
    return None if nearest is None else nearest[1]
_DESERT_IDS=None
def desert_segments():
    import gzip
    with gzip.open(f'{ROOT}/data/channel_segments.json.gz','rt') as f: return json.load(f)['segments']
def resolve_desert_segment(lat,lon,seg):
    """Desert seg id if it still exists (v7zin). Removed ids re-snap to the nearest desert segment within 60 m, else None."""
    global _DESERT_IDS
    segs=None
    if _DESERT_IDS is None:
        segs=desert_segments(); _DESERT_IDS=set(int(s['id']) for s in segs)
    if seg in _DESERT_IDS: return seg
    segs=segs or desert_segments()
    best=None
    for s in segs:
        co=s.get('coords') or []
        if len(co)==1: co=co*2
        if len(co)<2: continue
        d=_seg_dist_m(lat,lon,co)
        if d<=NORTH_SNAP_M and (best is None or d<best[0]): best=(d,int(s['id']))
    return None if best is None else best[1]
_PUSH_HOSTS=frozenset({'fcm.googleapis.com','updates.push.services.mozilla.com'})
_PUSH_SUFFIXES=('.push.apple.com','.notify.windows.com')
def push_endpoint_ok(url):
    """https endpoints on known browser push services only."""
    if not isinstance(url,str) or not (12<=len(url)<=500) or not url.startswith('https://'): return False
    try: p=urllib.parse.urlparse(url)
    except Exception: return False
    if p.scheme!='https' or p.username or p.password or not p.hostname: return False
    host=p.hostname.lower().rstrip('.')
    if host in _PUSH_HOSTS: return True
    return any(host.endswith(suf) and len(host)>len(suf) for suf in _PUSH_SUFFIXES)
def _b64url(s,lo,hi): return isinstance(s,str) and lo<=len(s)<=hi and re.fullmatch(r'[A-Za-z0-9_-]+',s) is not None
def _clip(v,n):
    s='' if v is None else str(v).replace('\r',' ').replace('\n',' ')
    return s[:n]
def clean_sub(s):
    """Whitelist fields. Drop anything that is not a real push subscription."""
    if not isinstance(s,dict): return None
    push=s.get('push')
    if not isinstance(push,dict) or not push_endpoint_ok(push.get('endpoint')): return None
    keys=push.get('keys') if isinstance(push.get('keys'),dict) else {}
    if not _b64url(keys.get('p256dh'),80,120) or not _b64url(keys.get('auth'),16,40): return None
    pts=[]
    for p in (s.get('points') or [])[:40]:
        if isinstance(p,str) and re.fullmatch(r'VP\d{2}',p): pts.append(p)
    streams=[]
    for x in (s.get('streams') or [])[:12]:
        if isinstance(x,str) and 1<=len(x)<=40 and not re.search(r'[\x00-\x1f<>]',x): streams.append(x)
    try: thr=None if s.get('threshold') is None else float(s['threshold'])   # None = desert default (calibration.json alert_thr)
    except (TypeError,ValueError): return None
    if thr is not None and not (0.05<=thr<=0.9): thr=None
    uid=s.get('uid')
    if not isinstance(uid,str) or not re.fullmatch(r'u[a-z0-9]{6,20}',uid): uid='anon'
    custom=[]
    for c in (s.get('custom') or [])[:8]:
        if not isinstance(c,dict): continue
        if not isinstance(c.get('id'),str) or not re.fullmatch(r'M[a-z0-9]{6,16}',c['id']): continue
        try: lat=float(c.get('lat')); lon=float(c.get('lon'))
        except (TypeError,ValueError): continue
        if not (29.3<=lat<=33.5 and 34.1<=lon<=36.0): continue
        if c.get('region')=='north_center':
            try: old_seg=int(c.get('seg'))
            except (TypeError,ValueError): old_seg=None
            new_seg=resolve_north_segment(lat,lon,old_seg)
            if new_seg is None: continue
            custom.append(dict(id=c['id'],seg=new_seg,sid=str(c.get('sid') or ''),lat=round(lat,5),lon=round(lon,5),region='north_center'))
            continue
        seg=c.get('seg')
        try: seg=int(seg)
        except (TypeError,ValueError): seg=None
        if seg is not None and 0<=seg<=20000:
            seg=resolve_desert_segment(lat,lon,seg)
            if seg is None: continue
            item=dict(id=c['id'],seg=seg,sid=str(c.get('sid') or ''),lat=round(lat,5),lon=round(lon,5))
            if c.get('region')=='north_center': item['region']='north_center'
            custom.append(item)
            continue
        try: along=float(c.get('along'))
        except (TypeError,ValueError): continue
        if not (isinstance(c.get('sid'),str) and re.fullmatch(r'\d{3,8}',str(c['sid'])) and 0<=along<=1): continue
        custom.append(dict(id=c['id'],sid=str(c['sid']),along=round(along,3),lat=round(lat,5),lon=round(lon,5)))
    return dict(uid=uid,points=pts,streams=streams,threshold=thr,custom=custom,push=dict(endpoint=push['endpoint'],keys=dict(p256dh=keys['p256dh'],auth=keys['auth'])))
def _store_url():
    u=os.environ.get('SUBSCRIPTIONS_URL','').strip()
    if not u: return ''
    p=urllib.parse.urlparse(u)
    if p.scheme!='https' or (p.hostname or '').lower() not in ('script.google.com','script.googleusercontent.com'):
        print('subscriptions url rejected'); return ''
    return u
def load_subs():
    """Remote store only. A file in the public repo is never a subscription source."""
    u=_store_url()
    if not u: print('push: no remote subscription store'); return []
    import requests
    try:
        r=requests.get(u,params={'token':os.environ.get('SUBSCRIPTIONS_TOKEN','')},timeout=30,allow_redirects=True)
        r.raise_for_status(); data=r.json()
    except Exception as e:
        print('subscriptions fetch failed',type(e).__name__); return []
    if not isinstance(data,list): print('subscriptions payload rejected'); return []
    out=[]
    for item in data[:500]:
        c=clean_sub(item)
        if c: out.append(c)
    return out
def push_payload(a):
    """Notification text comes only from this job's alert record, trimmed and single-line."""
    if not isinstance(a,dict) or not isinstance(a.get('point'),str) or not re.fullmatch(r'(VP\d{2}|M[a-z0-9]{6,16})',a['point']): return None
    try: pct=int(round(float(a.get('prob'))*100))
    except (TypeError,ValueError): return None
    if pct<0 or pct>100: return None
    name=_clip(a.get('name'),80) or a['point']; nahal=_clip(a.get('nahal'),80) or 'נחל'
    h=a.get('hours_until_first_wave')
    when=f"בעוד ~{_clip(h,8)} שעות" if h is not None else 'בלי שעת הגעה'
    title=_clip(('הערכה: ' if a.get('estimate') else '')+(f"המכ״ם רואה גשם · סיכוי לשיטפון ב{nahal} ({pct}%)" if a.get('radar') else f"סיכוי גבוה לשיטפון ב{nahal} ({pct}%)"),120)
    body=_clip(('הערכה בלבד. ' if a.get('estimate') else '')+f"הגל צפוי להגיע לנקודה {name} {when}",240)
    return dict(title=title,body=body,url='./#alerts')
def prune_remote(endpoints):
    u=_store_url(); token=os.environ.get('SUBSCRIPTIONS_TOKEN','').strip()
    if not u or not token or not endpoints: return
    import requests
    body=json.dumps(dict(action='prune',token=token,endpoints=endpoints[:100]))
    try:
        r=requests.post(u,data=body.encode(),headers={'Content-Type':'text/plain'},timeout=30,allow_redirects=True)
        print('prune http',r.status_code,'n',len(endpoints[:100]))
    except Exception as e:
        print('prune failed',type(e).__name__)
def _push_one(s,a,key,sent,dead):
    payload=push_payload(a)
    if not payload: return 0
    k=f"{s['uid']}|{a['point']}|{_clip(a.get('eta_first_wave'),13)}"
    if k in sent: return 0
    from pywebpush import webpush,WebPushException
    try:
        webpush(s['push'],json.dumps(payload,ensure_ascii=False),vapid_private_key=key,vapid_claims={'sub':os.environ.get('VAPID_SUB','mailto:flood-app@example.invalid')}); sent[k]=time.time(); return 1
    except WebPushException as e:
        code=getattr(getattr(e,'response',None),'status_code',None)
        print('push failed',code)
        if code in (404,410): dead.append(s['push']['endpoint'])
    except Exception as e: print('push error',type(e).__name__)
    return 0
def push_enabled():
    """Kill switch: repo variable FLOOD_PUSH_ENABLED (default on). Anything other than 1 stops phone push (set it to 0)."""
    return os.environ.get('FLOOD_PUSH_ENABLED','1').strip()=='1'
def notify(A,g=None,now=None,follow=None):
    if not push_enabled(): print('push: disabled by FLOOD_PUSH_ENABLED (kill switch)'); return
    key=os.environ.get('VAPID_PRIVATE_KEY'); subs=load_subs()
    if not key or not subs: print(f'push: skipped (key={"set" if key else "missing"}, subscriptions={len(subs)})'); return
    pem=None
    if '-----BEGIN' in key:   # PEM secret -> temp file (pywebpush accepts a path or base64url DER)
        import tempfile; fd,pem=tempfile.mkstemp(suffix='.pem'); os.write(fd,key.replace('\\n','\n').encode()); os.close(fd); os.chmod(pem,0o600); key=pem
    sentp=f'{ROOT}/state/push_sent.json'; sent=jload(sentp,{}); n=0; dead=[]
    try:
        for s in subs:
            pts=set(s['points']); st={norm(x) for x in s['streams']}; thr0=s['threshold']
            for a in A:
                via=a.get('point') in pts or norm(a.get('nahal')) in st
                thr=thr0 if thr0 is not None else (_north_thr(a) if a.get('region')=='north_center' else DESERT_THR)
                if not via or not isinstance(a.get('prob'),(int,float)) or a['prob']<thr: continue
                n+=_push_one(s,a,key,sent,dead)
            for c in s.get('custom') or []:
                if g is None or now is None: break
                ca=fe.custom_point_alert(g,now,c)
                cthr=thr0 if thr0 is not None else (_north_thr(ca) if c.get('region')=='north_center' else DESERT_THR)
                if ca and follow and c.get('region')!='north_center' and isinstance(c.get('seg'),int):
                    import desert_radar as _dr
                    _dr.follow_one(ca,c['seg'],follow['dm'],follow['p'],follow['uncovered'],follow['day'])
                if not ca or not isinstance(ca.get('prob'),(int,float)) or ca['prob']<cthr: continue
                n+=_push_one(s,ca,key,sent,dead)
    finally:
        if pem:
            try: os.remove(pem)
            except OSError: pass
    cut=time.time()-14*86400; jsave(sentp,{k:v for k,v in sent.items() if v>cut},1)
    if dead: prune_remote(list(dict.fromkeys(dead)))
    print(f'push: sent {n}; pruned {len(set(dead))}')
def main():
    global fe
    try:
        if os.environ.get('FORCE_V2_FAIL')=='1' and fe.__name__=='flood_engine_v2': raise RuntimeError('forced v2 failure (test)')
        return _main()
    except Exception:
        if fe.__name__!='flood_engine_v2': raise
        traceback.print_exc(); print('ENGINE FALLBACK: flood_engine_v2 failed -> running old flood_engine (v1)')
        fe=_load_engine('v1'); return _main()

if __name__=='__main__': sys.exit(main())
