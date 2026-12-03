#!/usr/bin/env python3
"""Strict JSON check: fails on NaN/Infinity or any invalid JSON in site/data.
Also rejects hydrometric station identifiers, event counts and station-derived fields in published files."""
import glob,json,os,sys
HYDRO={'station','station_sid','station_km','n_events','lag_from_rain_start_h','lag_from_peak_rain_h','median_peak_m3s','lag_time_note'}
def bad(c): raise ValueError('non-standard constant '+c)
def hydro_keys(o, found=None):
    found=set() if found is None else found
    if isinstance(o,dict):
        for k,v in o.items():
            if k in HYDRO: found.add(k)
            hydro_keys(v, found)
    elif isinstance(o,list):
        for x in o: hydro_keys(x, found)
    return found

# Public allowlists for optional live status files (no names, links, mm, or hydro).
ALLOW={
    'flowing_now.json': {'schema','updated','ttl_h','items','viewpoint_id','segment_id','flowing','since','until'},
    'eta_latest.json': {'schema','issued_utc','radar_latest_frame_utc','model','mode','t0','seg','eta_m','lo_m','hi_m','st','use','vp','point','eta_first_wave','eta_lo','eta_hi','lead_h','counts','st1','st2','st3','st4'},
    'weak_monitor.json': {'schema','updated','items','viewpoint_id','segment_id','point','seg','weak'},
    'radar_coverage.json': {'schema','updated','wm','vp'},
    'far_latest.json': {'schema','issued_utc','desert_seg','wm','dm_far','p_far'},
}
def all_keys(o, found=None):
    found=set() if found is None else found
    if isinstance(o,dict):
        for k,v in o.items():
            found.add(k); all_keys(v, found)
    elif isinstance(o,list):
        for x in o: all_keys(x, found)
    return found
d=sys.argv[1] if len(sys.argv)>1 else 'site/data'
fs=sorted(glob.glob(d+'/*.json')+glob.glob(d+'/*.geojson'));err=0
for f in fs:
    try:
        J=json.load(open(f,encoding='utf-8'),parse_constant=bad)
        hk=hydro_keys(J)
        if hk:
            err+=1; print('FAIL',f,'hydro fields',sorted(hk))
        allow=ALLOW.get(os.path.basename(f))
        if allow:
            extra=all_keys(J)-allow
            if extra:
                err+=1; print('FAIL',f,'unexpected keys',sorted(extra))
    except Exception as e:
        err+=1;print('FAIL',f,e)
print(f'{len(fs)-err}/{len(fs)} strict JSON OK');sys.exit(1 if err else 0)
