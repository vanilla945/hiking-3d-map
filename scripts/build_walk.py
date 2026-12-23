#!/usr/bin/env python3
"""Build data/walk.json + data/site.json (+ titles.json) for the 3D trail map.

Reads the GPX track, the sampled DEM (data/dem_raw.json), and the converted media manifest
(data/media_manifest.json). Matches every photo/video to the route by embedded GPS, capture time,
or order fallback; derives hydrology, pace zones, longest stays and a sensible site.json skeleton.

Usage:
  python3 build_walk.py --gpx track.gpx --project ./my-trail-3d [--title "…"] [--place "…"] [--tz 8]

Safe to re-run after editing data/titles.json or data/site.json (site edits are preserved).
"""
import argparse, datetime as dt, json, math, os, re, subprocess, sys, heapq, shutil
import xml.etree.ElementTree as ET
import numpy as np

PACE_NAMES = ['停留', '慢走', '步行', '快走']
STOP_WORDS = ['半山长歇', '林下小憩', '岩阶之后', '山间小坐', '下山歇脚', '溪谷长休', '山腰缓息', '云前停步']
SEASON_EN = {'autumn': 'AUTUMN', 'spring': 'SPRING', 'summer': 'SUMMER', 'winter': 'WINTER'}
SEASON_CN = {'autumn': '秋日', 'spring': '春日', 'summer': '夏日', 'winter': '冬日'}
DEFAULT_CHARACTER = {
    'pants': '#ebe2cf', 'pantsShade': '#ddd3bd', 'cuff': '#f6f0e2', 'pocket': '#d2c7b0',
    'jacket': '#273548', 'jacketLight': '#33455e', 'jacketDark': '#1a2433',
    'skin': '#f1c39b', 'skinShade': '#dfa980', 'hair': '#241d1e', 'hairHi': '#382c2c',
    'boot': '#25262b', 'sole': '#4a4b51', 'pack': '#ee5f31', 'packLight': '#fa8048',
    'packPocket': '#343a43', 'packPanel': '#7f8a93', 'strap': '#252a32',
}


# ------------------------------------------------------------------ helpers
def run(cmd, timeout=30):
    try:
        return subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=timeout)
    except Exception:
        return subprocess.CompletedProcess(cmd, 1, '', '')


def parse_iso_utc(s):
    if not s: return None
    s = s.strip().strip('"')
    for fmt in ('%Y-%m-%dT%H:%M:%SZ', '%Y-%m-%dT%H:%M:%S.%fZ', '%Y-%m-%d %H:%M:%S %z', '%Y-%m-%d %H:%M:%S'):
        try:
            d = dt.datetime.strptime(s, fmt)
            if d.tzinfo is None: d = d.replace(tzinfo=dt.timezone.utc)
            return d.timestamp()
        except ValueError:
            pass
    try:
        d = dt.datetime.fromisoformat(s.replace('Z', '+00:00'))
        if d.tzinfo is None: d = d.replace(tzinfo=dt.timezone.utc)
        return d.timestamp()
    except Exception:
        return None


def mdls_values(path, names):
    r = run(['mdls', *sum([['-name', n] for n in names], []), path])
    out = {}
    for line in r.stdout.splitlines():
        if '=' not in line: continue
        k, v = line.split('=', 1); k = k.strip(); v = v.strip().rstrip(';').strip()
        out[k] = None if (not v or v == '(null)') else v.strip('"')
    return out


def pillow_exif(path):
    try:
        try:
            import pillow_heif; pillow_heif.register_heif_opener()
        except Exception:
            pass
        from PIL import Image
        im = Image.open(path); ex = im.getexif(); out = {}
        dto = ex.get(36867) or ex.get(306)
        if dto:
            try: out['date'] = dt.datetime.strptime(str(dto).strip('\x00 '), '%Y:%m:%d %H:%M:%S').replace(tzinfo=dt.timezone.utc).timestamp()
            except Exception: pass
        try:
            gps = ex.get_ifd(34853)
            if gps and 2 in gps and 4 in gps:
                def dms(v): return float(v[0]) + float(v[1]) / 60 + float(v[2]) / 3600
                lat = dms(gps[2]) * (-1 if str(gps.get(1, 'N')).upper().startswith('S') else 1)
                lon = dms(gps[4]) * (-1 if str(gps.get(3, 'E')).upper().startswith('W') else 1)
                out['lat'] = lat; out['lon'] = lon
        except Exception:
            pass
        return out
    except Exception:
        return {}


EXIF_BIN = os.path.expanduser('~/.cache/hiking3d-bin/exif_reader')
EXIF_SWIFT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'exif_reader.swift')


def valid_ts(ts):
    """Reject bogus timestamps such as mdls' 1970 placeholder for files on SMB mounts."""
    return ts is not None and ts > 946684800  # after 2000-01-01


def exif_date_to_ts(dstr, offset, tz):
    try:
        naive = dt.datetime.strptime(str(dstr)[:19], '%Y:%m:%d %H:%M:%S')
        tzinfo = dt.timezone(dt.timedelta(hours=tz))
        if offset and re.match(r'^[+-]\d{2}:?\d{2}$', str(offset).strip()):
            o = str(offset).strip(); sign = 1 if o[0] == '+' else -1
            tzinfo = dt.timezone(sign * dt.timedelta(hours=int(o[1:3]), minutes=int(o[-2:])))
        return naive.replace(tzinfo=tzinfo).timestamp()
    except Exception:
        return None


def ensure_exif_reader():
    """Compile the tiny macOS ImageIO EXIF reader once (reads GPS/time from HEIC/JPEG on SMB mounts where mdls is empty)."""
    need = not os.path.exists(EXIF_BIN)
    if not need and os.path.exists(EXIF_SWIFT) and os.path.getmtime(EXIF_SWIFT) > os.path.getmtime(EXIF_BIN):
        need = True
    if need:
        swiftc = shutil.which('swiftc')
        if not swiftc or not os.path.exists(EXIF_SWIFT): return None
        os.makedirs(os.path.dirname(EXIF_BIN), exist_ok=True)
        r = run([swiftc, '-O', EXIF_SWIFT, '-o', EXIF_BIN], timeout=150)
        if r.returncode != 0 or not os.path.exists(EXIF_BIN): return None
    return EXIF_BIN


def read_exif_batch(paths):
    out = {}
    if not paths: return out
    exe = ensure_exif_reader()
    if not exe: return out
    for i in range(0, len(paths), 40):
        r = run([exe] + paths[i:i + 40], timeout=120)
        try: out.update(json.loads(r.stdout))
        except Exception: pass
    return out


def parse_filename_time(path, tz):
    """Fallback for edited photos / transcoded clips that lost EXIF creation time: IMG_YYYYMMDD_HHMMSS.ext"""
    m = re.search(r'(20\d{2})(\d{2})(\d{2})[_\- T](\d{2})(\d{2})(\d{2})', os.path.basename(path))
    if not m: return None
    try:
        y, mo, d, h, mi, se = [int(x) for x in m.groups()]
        return dt.datetime(y, mo, d, h, mi, se, tzinfo=dt.timezone(dt.timedelta(hours=tz))).timestamp()
    except Exception:
        return None


def extract_meta(path, is_video, tz, exif_cache=None):
    """Return {'lat','lon','date'(UTC epoch or None),'source'}.
    Images: macOS ImageIO reader (works on SMB mounts) -> mdls -> Pillow EXIF.
    Videos: mdls (valid dates only) -> ffprobe tags (creation_time / ISO6709 location)."""
    lat = lon = date = None; src = []
    md = {}
    if not is_video:
        ex = (exif_cache or {}).get(path) or {}
        if ex.get('lat') is not None and ex.get('lon') is not None:
            lat, lon = float(ex['lat']), float(ex['lon']); src.append('imageio')
        if ex.get('date'):
            date = exif_date_to_ts(ex['date'], ex.get('offset'), tz)
            if valid_ts(date): src.append('imageio')
            else: date = None
        if lat is None or date is None:
            md = mdls_values(path, ['kMDItemLatitude', 'kMDItemLongitude', 'kMDItemContentCreationDate'])
            try:
                if lat is None and md.get('kMDItemLatitude') is not None and md.get('kMDItemLongitude') is not None:
                    la, lo = float(md['kMDItemLatitude']), float(md['kMDItemLongitude'])
                    if abs(la) > 1e-5 or abs(lo) > 1e-5: lat, lon = la, lo; src.append('mdls')
            except Exception: pass
            if date is None and md.get('kMDItemContentCreationDate'):
                d = parse_iso_utc(md['kMDItemContentCreationDate'])
                if valid_ts(d): date = d; src.append('mdls')
        if lat is None or date is None:
            pex = pillow_exif(path)
            if lat is None and 'lat' in pex: lat, lon = pex['lat'], pex['lon']; src.append('exif')
            if date is None and valid_ts(pex.get('date')): date = pex['date']; src.append('exif')
        if date is None:
            d = parse_filename_time(path, tz)
            if valid_ts(d): date = d; src.append('filename')
    else:
        # Videos: ffprobe creation_time / ISO6709 location first (reliable for copied/transcoded DJI & iPhone clips),
        # then mdls (valid dates only), then filename timestamp.
        r = run(['ffprobe', '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', path])
        try:
            d = json.loads(r.stdout); tags = {}
            for k, v in (d.get('format', {}).get('tags') or {}).items(): tags[k.lower()] = v
            for st in d.get('streams', []):
                for k, v in (st.get('tags') or {}).items(): tags.setdefault(k.lower(), v)
            if tags.get('creation_time'):
                raw = str(tags['creation_time'])
                if raw.endswith('Z') or '+' in raw[10:]:
                    date = parse_iso_utc(raw)
                else:  # QuickTime local wall-clock: interpret in the journey's timezone
                    try:
                        t = dt.datetime.strptime(raw[:19], '%Y-%m-%dT%H:%M:%S').replace(tzinfo=dt.timezone(dt.timedelta(hours=tz)))
                        date = t.timestamp()
                    except Exception: pass
                if valid_ts(date): src.append('ffprobe')
                else: date = None
            loc = tags.get('com.apple.quicktime.location.iso6709') or tags.get('location')
            if loc:
                mm = re.search(r'([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)', loc)
                if mm: lat, lon = float(mm.group(1)), float(mm.group(2)); src.append('ffprobe')
        except Exception: pass
        if date is None:
            md = mdls_values(path, ['kMDItemLatitude', 'kMDItemLongitude', 'kMDItemContentCreationDate'])
            try:
                if lat is None and md.get('kMDItemLatitude') is not None and md.get('kMDItemLongitude') is not None:
                    la, lo = float(md['kMDItemLatitude']), float(md['kMDItemLongitude'])
                    if abs(la) > 1e-5 or abs(lo) > 1e-5: lat, lon = la, lo; src.append('mdls')
            except Exception: pass
            if md.get('kMDItemContentCreationDate'):
                dd = parse_iso_utc(md['kMDItemContentCreationDate'])
                if valid_ts(dd): date = dd; src.append('mdls')
        if date is None:
            dd = parse_filename_time(path, tz)
            if valid_ts(dd): date = dd; src.append('filename')
    return {'lat': lat, 'lon': lon, 'date': date, 'source': '+'.join(sorted(set(src))) or 'none'}


def to_world(lat, lon, lat0, lon0, kx, kz):
    return ((lon - lon0) * kx, -(lat - lat0) * kz)


def hav(a, b):
    R = 6371000.0
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dl = math.radians(b[1] - a[1]); dp = p2 - p1
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * R * math.asin(math.sqrt(h))


def pace_class(v, th):
    if v < th[0]: return 0
    if v < th[1]: return 1
    if v < th[2]: return 2
    return 3


def guess_place(gpx_path):
    stem = os.path.splitext(os.path.basename(gpx_path))[0]
    s = re.sub(r'(19|20)\d{2}[-_.年]?\d{1,2}[-_.月]?\d{1,2}.*$', '', stem)
    s = re.sub(r'[\d_\-\s]+$', '', s).strip(' _-')
    return s or '山野'


# ------------------------------------------------------------------ hydrology on real DEM
def hydrology(dem, kx, kz):
    nx, nz = dem['nx'], dem['nz']; E = np.array(dem['elev'], dtype=np.float64).reshape(nz, nx)
    dx = (dem['lonMax'] - dem['lonMin']) * kx / (nx - 1); dz = (dem['latMax'] - dem['latMin']) * kz / (nz - 1)
    lat0 = (dem['latMin'] + dem['latMax']) / 2; lon0 = (dem['lonMin'] + dem['lonMax']) / 2
    filled = E.copy(); seen = np.zeros((nz, nx), dtype=bool); pq = []
    for r in range(nz):
        for c in range(nx):
            if r in (0, nz - 1) or c in (0, nx - 1):
                heapq.heappush(pq, (filled[r, c], r, c)); seen[r, c] = True
    nbrs = [(-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (-1, 1), (1, -1), (1, 1)]
    while pq:
        e, r, c = heapq.heappop(pq)
        for dr, dc in nbrs:
            rr, cc = r + dr, c + dc
            if 0 <= rr < nz and 0 <= cc < nx and not seen[rr, cc]:
                seen[rr, cc] = True; filled[rr, cc] = max(filled[rr, cc], e + 1e-3)
                heapq.heappush(pq, (filled[rr, cc], rr, cc))
    dist = {(-1, 0): dz, (1, 0): dz, (0, -1): dx, (0, 1): dx, (-1, -1): math.hypot(dx, dz), (-1, 1): math.hypot(dx, dz), (1, -1): math.hypot(dx, dz), (1, 1): math.hypot(dx, dz)}
    down = np.full((nz, nx, 2), -1, dtype=np.int32)
    for r in range(nz):
        for c in range(nx):
            best = 0.0; bd = None
            for dr, dc in nbrs:
                rr, cc = r + dr, c + dc
                if 0 <= rr < nz and 0 <= cc < nx:
                    s = (filled[r, c] - filled[rr, cc]) / dist[(dr, dc)]
                    if s > best: best = s; bd = (rr, cc)
            if bd: down[r, c] = bd
    order = np.argsort(-filled, axis=None); acc = np.ones((nz, nx), dtype=np.float64)
    for idx in order:
        r, c = divmod(int(idx), nx); rr, cc = down[r, c]
        if rr >= 0: acc[rr, cc] += acc[r, c]
    ACC_TH = 16
    up = np.zeros((nz, nx), dtype=np.int32)
    for r in range(nz):
        for c in range(nx):
            rr, cc = down[r, c]
            if rr >= 0 and acc[r, c] >= ACC_TH and acc[rr, cc] >= ACC_TH: up[rr, cc] += 1
    def world(r, c):
        lat = dem['latMax'] - (dem['latMax'] - dem['latMin']) * r / (nz - 1)
        lon = dem['lonMin'] + (dem['lonMax'] - dem['lonMin']) * c / (nx - 1)
        x, z = to_world(lat, lon, lat0, lon0, kx, kz); return x, z
    paths = []
    for r in range(nz):
        for c in range(nx):
            if acc[r, c] >= ACC_TH and up[r, c] == 0:
                path = []; rr, cc = r, c; steps = 0
                while rr >= 0 and steps < 500:
                    x, z = world(rr, cc); path.append([round(x, 3), round(z, 3), round(float(acc[rr, cc]), 1)]); steps += 1
                    if acc[rr, cc] < ACC_TH: break
                    nr, nc = down[rr, cc]
                    if nr < 0: break
                    rr, cc = int(nr), int(nc)
                if len(path) >= 3: paths.append(path)
    paths.sort(key=lambda p: -max(q[2] for q in p))
    return paths[:14]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--gpx', required=True)
    ap.add_argument('--project', required=True)
    ap.add_argument('--title', default=None)
    ap.add_argument('--place', default=None)
    ap.add_argument('--tz', type=float, default=8.0)
    ap.add_argument('--pace', default='0.5,2.0,3.5', help='km/h lower bounds for 停留 / 慢走 / 步行 / 快走')
    ap.add_argument('--season', choices=['autumn', 'spring', 'summer', 'winter'], default=None)
    args = ap.parse_args()
    proj = os.path.abspath(args.project)
    data_dir = os.path.join(proj, 'data')
    dem_path = os.path.join(data_dir, 'dem_raw.json')
    if not os.path.exists(dem_path):
        raise SystemExit('missing data/dem_raw.json — run fetch_dem.py first')
    dem = json.load(open(dem_path))
    kz = 110.574
    lat0 = (dem['latMin'] + dem['latMax']) / 2; lon0 = (dem['lonMin'] + dem['lonMax']) / 2
    kx = 111.32 * math.cos(math.radians(lat0))
    TZ = dt.timezone(dt.timedelta(hours=args.tz))
    th = [float(x) for x in args.pace.split(',')]

    # ---------- GPX ----------
    NS = '{http://www.topografix.com/GPX/1/1}'
    root = ET.parse(args.gpx).getroot()
    pts = []
    for p in root.iter():
        if p.tag.split('}')[-1] != 'trkpt': continue
        lat = float(p.attrib['lat']); lon = float(p.attrib['lon'])
        ele_el = next((c for c in p if c.tag.split('}')[-1] == 'ele'), None)
        t_el = next((c for c in p if c.tag.split('}')[-1] == 'time'), None)
        if ele_el is None or t_el is None: continue
        x, z = to_world(lat, lon, lat0, lon0, kx, kz)
        pts.append({'lat': lat, 'lon': lon, 'ele': float(ele_el.text), 't': parse_iso_utc(t_el.text), 'x': x, 'z': z})
    if len(pts) < 2: raise SystemExit('GPX needs <trkpt> with <ele> and <time>')
    pts = [p for p in pts if p['t'] is not None]
    t0 = pts[0]['t']; total_m = 0.0
    for i, p in enumerate(pts):
        p['t_rel'] = round(p['t'] - t0, 1)
        if i > 0:
            d = hav((pts[i - 1]['lat'], pts[i - 1]['lon']), (p['lat'], p['lon'])); gap = p['t'] - pts[i - 1]['t']
            p['seg_m'] = round(d, 2); p['seg_dt'] = round(gap, 1); p['seg_v'] = round(d / gap * 3.6, 3) if gap > 0 else 0.0; total_m += d
        else:
            p['seg_m'] = p['seg_dt'] = p['seg_v'] = 0.0
        p['dist_km'] = round(total_m / 1000, 4); p['pace'] = pace_class(p['seg_v'], th)
    duration = pts[-1]['t'] - t0
    start_dt = dt.datetime.fromtimestamp(t0, TZ); end_dt = dt.datetime.fromtimestamp(pts[-1]['t'], TZ)
    month = start_dt.month
    season = args.season or ('spring' if month in (3, 4, 5) else 'summer' if month in (6, 7, 8) else 'autumn' if month in (9, 10, 11) else 'winter')
    loop = hav((pts[0]['lat'], pts[0]['lon']), (pts[-1]['lat'], pts[-1]['lon'])) < max(300.0, total_m * 0.08)

    # ---------- pace & stops ----------
    total = {k: {'dur': 0.0, 'dist': 0.0} for k in PACE_NAMES}
    for i in range(1, len(pts)):
        p = pts[i]; nm = PACE_NAMES[p['pace']]; total[nm]['dur'] += p['seg_dt']; total[nm]['dist'] += p['seg_m']
    tot_dur = sum(v['dur'] for v in total.values()) or 1.0
    pace_stats = [{'name': nm, 'dur': round(total[nm]['dur'], 1), 'pct': round(total[nm]['dur'] / tot_dur * 100, 1), 'dist': round(total[nm]['dist'] / 1000, 2)} for nm in PACE_NAMES]
    stops = []; i = 1
    while i < len(pts):
        if pts[i]['pace'] == 0:
            j = i
            while j + 1 < len(pts) and pts[j + 1]['pace'] == 0: j += 1
            stops.append({'i0': i - 1, 'i1': j, 'startT': pts[i - 1]['t_rel'], 'endT': pts[j]['t_rel'], 'dur': round(sum(pts[k]['seg_dt'] for k in range(i, j + 1)), 1)})
            i = j + 1
        else: i += 1
    long_stops = sorted([s for s in stops if s['dur'] >= 120], key=lambda s: -s['dur'])
    _tp = os.path.join(data_dir, 'titles.json')
    _tj = json.load(open(_tp)) if os.path.exists(_tp) else {}
    stop_labels = _tj.get('_stopLabels') if isinstance(_tj.get('_stopLabels'), list) else []
    all_stops = []
    for rank, s in enumerate(long_stops[:12]):
        mid = pts[(s['i0'] + s['i1']) // 2]; p = pts[s['i0']]
        custom = stop_labels[rank] if rank < len(stop_labels) and isinstance(stop_labels[rank], str) and stop_labels[rank].strip() else None
        all_stops.append({**s, 'rank': rank + 1, 'label': custom or (STOP_WORDS[rank] if rank < len(STOP_WORDS) else f'停留 {rank + 1}'), 'km': mid['dist_km'], 'ele': round(mid['ele']), 'x': round(p['x'], 4), 'z': round(p['z'], 4), 'lat': p['lat'], 'lon': p['lon']})
    top_stops = [s for s in all_stops if s['rank'] <= 5]

    # ---------- media ----------
    manifest_path = os.path.join(data_dir, 'media_manifest.json')
    items = json.load(open(manifest_path))['items'] if os.path.exists(manifest_path) else []
    titles_path = os.path.join(data_dir, 'titles.json')
    titles = json.load(open(titles_path)) if os.path.exists(titles_path) else {}
    stop_labels = titles.get('_stopLabels') if isinstance(titles.get('_stopLabels'), list) else []
    matched = []; unknown = []
    exif_cache = read_exif_batch([it['src'] for it in items if it['type'] == 'image' and os.path.exists(it.get('src', ''))])
    for k, it in enumerate(items):
        meta = extract_meta(it['src'], it['type'] == 'video', args.tz, exif_cache) if os.path.exists(it.get('src', '')) else {'lat': None, 'lon': None, 'date': None, 'source': 'missing'}
        rec = {**it, **meta, '_order': k}
        if meta['lat'] is not None:
            j = min(range(len(pts)), key=lambda q: hav((meta['lat'], meta['lon']), (pts[q]['lat'], pts[q]['lon'])))
            p = pts[j]; match = 'gps'
            if meta['date'] is not None and 0 <= meta['date'] - t0 <= duration + 120:
                photo_ts = min(max(meta['date'], t0), pts[-1]['t']); photoT = photo_ts - t0; display_ts = meta['date']
            else:
                # photo taken before/after the tracked journey: pin marker at nearest route point, trigger there,
                # but still show the real capture time on the postcard
                photo_ts = p['t']; photoT = p['t_rel']; display_ts = meta['date'] if meta['date'] is not None else p['t']
            rec.update({'j': j, 'lat': p['lat'], 'lon': p['lon'], 'px': p['x'], 'pz': p['z'], 'ele': round(p['ele']), 'km': round(p['dist_km'], 2), 't': round(p['t_rel'], 1), 'photoT': round(photoT, 1), 'display_ts': display_ts, 'match': match})
            matched.append(rec)
        elif meta['date'] is not None:
            ts = meta['date']
            if ts < t0 - 1800 or ts > pts[-1]['t'] + 1800:
                unknown.append(rec); continue
            photo_ts = min(max(ts, t0), pts[-1]['t']); photoT = photo_ts - t0
            j = next(q for q in range(1, len(pts)) if pts[q]['t'] >= ts) if ts < pts[-1]['t'] else len(pts) - 1
            a, b = pts[j - 1], pts[j]
            f = 0.0 if (b['t'] - a['t']) > 60 else (ts - a['t']) / max(1e-6, (b['t'] - a['t']))
            f = min(1.0, max(0.0, f))
            x = a['x'] + (b['x'] - a['x']) * f; z = a['z'] + (b['z'] - a['z']) * f
            lat = a['lat'] + (b['lat'] - a['lat']) * f; lon = a['lon'] + (b['lon'] - a['lon']) * f
            ele = a['ele'] + (b['ele'] - a['ele']) * f; km = a['dist_km'] + (b['dist_km'] - a['dist_km']) * f
            rec.update({'j': j, 'lat': lat, 'lon': lon, 'px': x, 'pz': z, 'ele': round(ele), 'km': round(km, 2), 't': round(photoT, 1), 'photoT': round(photoT, 1), 'display_ts': photo_ts, 'match': 'time'})
            matched.append(rec)
        else:
            unknown.append(rec)
    # media without GPS/time: spread in order along the route
    if unknown:
        cum = [p['dist_km'] for p in pts]
        for n, rec in enumerate(sorted(unknown, key=lambda r: r['_order'])):
            target = total_m / 1000 * (n + 1) / (len(unknown) + 1)
            j = next((q for q in range(1, len(pts)) if cum[q] >= target), len(pts) - 1)
            p = pts[j]
            rec.update({'j': j, 'lat': p['lat'], 'lon': p['lon'], 'px': p['x'], 'pz': p['z'], 'ele': round(p['ele']), 'km': round(p['dist_km'], 2), 't': round(p['t_rel'], 1), 'photoT': round(p['t_rel'], 1), 'display_ts': p['t'], 'match': 'order'})
            matched.append(rec)
    matched.sort(key=lambda r: (r['photoT'], r['_order']))
    media = []
    for n, r in enumerate(matched):
        base = r['base']; title = titles.get(r['filename']) or titles.get(base) or f'记忆 {n + 1:02d}'
        local = dt.datetime.fromtimestamp(r['display_ts'], TZ)
        media.append({
            'id': f'p{n + 1}', 'n': n + 1, 'src': r['filename'], 'base': base, 'type': r['type'], 'title': title,
            'w': r['w'], 'h': r['h'], 'thumb': r['thumb'], 'full': r['full'],
            'iso': dt.datetime.fromtimestamp(r['display_ts'], dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
            'local': local.strftime('%Y.%m.%d %H:%M'), 'localTime': local.strftime('%H:%M'),
            't': r['t'], 'photoT': r['photoT'], 'px': round(r['px'], 4), 'pz': round(r['pz'], 4),
            'lat': round(r['lat'], 6), 'lon': round(r['lon'], 6), 'ele': r['ele'], 'km': r['km'],
            'pointIdx': r['j'], 'match': r['match'], 'metaSource': r.get('source', 'none'),
        })

    # ---------- DEM derived ----------
    streams = hydrology(dem, kx, kz)
    ele_min = min(p['ele'] for p in pts); ele_max = max(p['ele'] for p in pts)
    gain = sum(max(0, pts[i]['ele'] - pts[i - 1]['ele']) for i in range(1, len(pts)))
    loss = sum(max(0, pts[i - 1]['ele'] - pts[i]['ele']) for i in range(1, len(pts)))
    range_km = max(0.2, (ele_max - ele_min) / 1000.0)
    vex = round(min(5.0, max(0.6, 2.2 / range_km)), 3)
    place = args.place or guess_place(args.gpx)
    summary = {
        'name': place, 'distKm': round(total_m / 1000, 2), 'duration': round(duration),
        'gain': round(gain), 'loss': round(loss), 'eleMin': round(ele_min), 'eleMax': round(ele_max),
        'date': start_dt.strftime('%Y.%m.%d'), 'year': start_dt.year, 'season': season, 'loop': loop,
        'startLocal': start_dt.strftime('%H:%M'), 'endLocal': end_dt.strftime('%H:%M'),
        'startSecLocal': start_dt.hour * 3600 + start_dt.minute * 60 + start_dt.second, 'points': len(pts),
    }
    out = {
        'config': {'lat0': lat0, 'lon0': lon0, 'kx': kx, 'kz': kz, 'vex': vex, 'units': 'km', 'tz': args.tz, 'paceThresholds': th},
        'summary': summary, 'dem': dem,
        'track': {'lat': [round(p['lat'], 6) for p in pts], 'lon': [round(p['lon'], 6) for p in pts], 'ele': [round(p['ele'], 1) for p in pts],
                  't': [p['t_rel'] for p in pts], 'x': [round(p['x'], 4) for p in pts], 'z': [round(p['z'], 4) for p in pts],
                  'dist': [p['dist_km'] for p in pts], 'segM': [p['seg_m'] for p in pts], 'segDt': [p['seg_dt'] for p in pts],
                  'segV': [p['seg_v'] for p in pts], 'pace': [p['pace'] for p in pts]},
        'paceStats': pace_stats, 'longStops': top_stops, 'allStops': all_stops, 'paceThresholds': th, 'paceNames': PACE_NAMES,
        'streams': streams, 'media': media,
    }
    json.dump(out, open(os.path.join(data_dir, 'walk.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
    out_titles = {m['src']: m['title'] for m in media}
    if stop_labels: out_titles['_stopLabels'] = stop_labels
    json.dump(out_titles, open(titles_path, 'w'), ensure_ascii=False, indent=1)

    # ---------- site.json skeleton (preserve user edits) ----------
    site_path = os.path.join(data_dir, 'site.json')
    existing = json.load(open(site_path)) if os.path.exists(site_path) else {}
    title_default = args.title or f"{place} · {SEASON_CN[season]}山行"
    subtitle_default = f"{place} · {start_dt.strftime('%Y.%m.%d')} · {'山野环线' if loop else '山野穿越'} {summary['distKm']:.2f} km"
    site_default = {
        'title': title_default, 'kicker': f"TRAIL DIARY · {start_dt.year} {SEASON_EN[season]}",
        'place': place, 'date': start_dt.strftime('%Y.%m.%d'), 'subtitle': subtitle_default,
        'season': season, 'gateText': place[:4], 'startLabel': f"{place} · 起点",
        'plaqueTitle': None, 'plaqueSub': None, 'loadingText': None, 'hintLine': None,
        'accentRatio': None,
        'character': dict(DEFAULT_CHARACTER),
        'landmarks': [], 'zones': [], 'rockClusters': [], 'palms': [],
    }
    if existing:
        merged = {**site_default, **existing}
        merged['character'] = {**DEFAULT_CHARACTER, **(existing.get('character') or {})}
        if args.title: merged['title'] = args.title
        if args.place: merged['place'] = args.place
        site = merged
    else:
        site = site_default
        if args.place: site['gateText'] = args.place[:4]
    json.dump(site, open(site_path, 'w'), ensure_ascii=False, indent=1)

    print(f'route: {summary["name"]} · {summary["distKm"]} km · {duration / 3600:.2f} h · +{summary["gain"]} m · {summary["date"]} · {season} · vex={vex}')
    print(f'DEM {dem["nx"]}x{dem["nz"]} · streams {len(streams)} · media {len(media)} ({sum(1 for m in media if m["type"] == "video")} videos)')
    for m in media:
        print(f'  {m["id"]:>3} {m["src"]:<22} {m["type"]:<5} {m["local"]} km {m["km"]:>6} · {m["match"]:<5} · {m["title"]}')
    print('pace:', ', '.join(f'{p["name"]} {p["dur"] / 3600:.2f}h {p["pct"]}%' for p in pace_stats))
    print('stops:', ', '.join(f'{s["label"]} {s["dur"] / 60:.1f}m' for s in top_stops))
    print('wrote data/walk.json, data/site.json, data/titles.json')


if __name__ == '__main__':
    main()
