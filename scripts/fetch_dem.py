#!/usr/bin/env python3
"""Fetch real elevation for the padded GPX bounding box from AWS Terrain Tiles (Terrarium) and sample a regular grid.

Usage:
  python3 fetch_dem.py --gpx track.gpx --out data/dem_raw.json [--pad 0.35] [--min-pad 0.012] [--nx 72]

Requires: pillow, numpy. Network: s3.amazonaws.com (tiles cached under ~/.cache/hiking3d_tiles).
"""
import argparse, json, math, os, sys, time, urllib.request
import xml.etree.ElementTree as ET
import numpy as np
from PIL import Image

CACHE = os.path.expanduser('~/.cache/hiking3d_tiles/terrarium')


def parse_gpx_bbox(path):
    root = ET.parse(path).getroot()
    lats, lons = [], []
    for el in root.iter():
        tag = el.tag.split('}')[-1]
        if tag in ('trkpt', 'rtept', 'wpt') and 'lat' in el.attrib and 'lon' in el.attrib:
            lats.append(float(el.attrib['lat'])); lons.append(float(el.attrib['lon']))
    if len(lats) < 2:
        raise SystemExit('No track points found in GPX:', path)
    return min(lats), max(lats), min(lons), max(lons)


def tile_xy(lon, lat, z):
    n = 2 ** z
    x = (lon + 180.0) / 360.0 * n
    r = math.radians(lat)
    y = (1.0 - math.log(math.tan(r) + 1.0 / math.cos(r)) / math.pi) / 2.0 * n
    return x, y


def tile_range(lat_min, lat_max, lon_min, lon_max, z):
    x0, y0 = tile_xy(lon_min, lat_max, z); x1, y1 = tile_xy(lon_max, lat_min, z)
    return int(x0), int(x1), int(y0), int(y1)


def fetch_tile(z, tx, ty, retries=4):
    os.makedirs(CACHE, exist_ok=True)
    fn = os.path.join(CACHE, f'{z}_{tx}_{ty}.png')
    if os.path.exists(fn) and os.path.getsize(fn) > 1000:
        return fn
    url = f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{tx}/{ty}.png'
    for k in range(retries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'hiking-3d-map-skill/1.0'})
            with urllib.request.urlopen(req, timeout=40) as r, open(fn + '.part', 'wb') as f:
                f.write(r.read())
            os.replace(fn + '.part', fn)
            return fn
        except Exception as ex:
            print(f'  tile retry {k + 1}/{retries} {z}/{tx}/{ty}: {ex}', file=sys.stderr); time.sleep(1.5 + k)
    raise RuntimeError(f'failed to download tile {z}/{tx}/{ty}')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--gpx', required=True)
    ap.add_argument('--out', default='data/dem_raw.json')
    ap.add_argument('--pad', type=float, default=0.35, help='padding as a fraction of the track span on each side')
    ap.add_argument('--min-pad', type=float, default=0.012, help='minimum padding in degrees (latitude; longitude gets 1.3x)')
    ap.add_argument('--nx', type=int, default=72)
    args = ap.parse_args()

    lat0, lat1, lon0, lon1 = parse_gpx_bbox(args.gpx)
    lat_pad = max((lat1 - lat0) * args.pad, args.min_pad)
    lon_pad = max((lon1 - lon0) * args.pad, args.min_pad * 1.3)
    lat_min, lat_max = max(-80.0, lat0 - lat_pad), min(80.0, lat1 + lat_pad)
    lon_min, lon_max = max(-180.0, lon0 - lon_pad), min(180.0, lon1 + lon_pad)
    c_lat, c_lon = (lat_min + lat_max) / 2, (lon_min + lon_max) / 2
    kx = 111.32 * math.cos(math.radians(c_lat)); kz = 110.574

    # choose the highest zoom whose tile footprint stays modest (memory & speed)
    chosen = None
    for z in (14, 13, 12, 11, 10):
        tx0, tx1, ty0, ty1 = tile_range(lat_min, lat_max, lon_min, lon_max, z)
        count = (tx1 - tx0 + 1) * (ty1 - ty0 + 1)
        if count <= 16:
            chosen = (z, tx0, tx1, ty0, ty1, count); break
    if chosen is None:
        raise SystemExit('track span too large for terrarium z>=10; split the route or reduce padding')
    z, tx0, tx1, ty0, ty1, count = chosen
    print(f'bbox lat[{lat_min:.4f},{lat_max:.4f}] lon[{lon_min:.4f},{lon_max:.4f}] -> z{z}, {count} tiles')

    W, H = (tx1 - tx0 + 1) * 256, (ty1 - ty0 + 1) * 256
    arr = np.zeros((H, W), dtype=np.float32)
    for ty in range(ty0, ty1 + 1):
        for tx in range(tx0, tx1 + 1):
            fn = fetch_tile(z, tx, ty)
            im = np.asarray(Image.open(fn).convert('RGB'), dtype=np.float32)
            elev = im[..., 0] * 256.0 + im[..., 1] + im[..., 2] / 256.0 - 32768.0
            arr[(ty - ty0) * 256:(ty - ty0 + 1) * 256, (tx - tx0) * 256:(tx - tx0 + 1) * 256] = elev

    def sample(lon, lat):
        px, py = tile_xy(lon, lat, z)
        px = (px - tx0) * 256 - 0.5; py = (py - ty0) * 256 - 0.5
        ix, iy = int(math.floor(px)), int(math.floor(py)); fx, fy = px - ix, py - iy
        ix = max(0, min(W - 2, ix)); iy = max(0, min(H - 2, iy))
        return float((arr[iy, ix] * (1 - fx) + arr[iy, ix + 1] * fx) * (1 - fy) +
                     (arr[iy + 1, ix] * (1 - fx) + arr[iy + 1, ix + 1] * fx) * fy)

    nx = args.nx
    nz = int(round(nx * ((lat_max - lat_min) * kz) / max(1e-6, (lon_max - lon_min) * kx)))
    nz = max(56, min(128, nz))
    elev = []
    for iz in range(nz):
        lat = lat_max - (lat_max - lat_min) * iz / (nz - 1)
        for ix in range(nx):
            lon = lon_min + (lon_max - lon_min) * ix / (nx - 1)
            elev.append(round(sample(lon, lat), 1))
    out = {'latMin': lat_min, 'latMax': lat_max, 'lonMin': lon_min, 'lonMax': lon_max, 'nx': nx, 'nz': nz,
           'elev': elev, 'zoom': z, 'tiles': count, 'source': 'AWS Terrain Tiles (Terrarium) sampled DEM'}
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    json.dump(out, open(args.out, 'w'))
    print(f'saved {args.out}: {nx}x{nz} samples, elevation {min(elev):.0f}..{max(elev):.0f} m')


if __name__ == '__main__':
    main()
