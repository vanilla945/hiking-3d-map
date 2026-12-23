#!/usr/bin/env python3
"""Collect hiking photos & videos for a date range from the mounted media library.

Default sources (locally mounted photo/video libraries; override with --photos-root / --videos-root):
  photos: /Volumes/iphone18          (date folders: YYYY-MM-DD/  or  YYYY/MM/ ; Live Photos are .HEIC + same-name .MOV)
  videos: /Volumes/photo/DJIMimo     (date folders: YYYYMMDD+place/ ; DJI_xxxx.MP4 + .LRF proxy files to ignore)

The selected files are staged (symlinked by default, or copied with --copy) into one flat folder with
collision-free names, ready for bootstrap_project.py --media <dest>.

Usage:
  python3 collect_media.py --from 2025-10-04 --to 2025-10-04 --dest /tmp/qishutang-media
  python3 collect_media.py --from 2025-11-01 --to 2025-11-03 --copy --dest /tmp/nanshan-media
"""
import argparse, datetime as dt, json, os, re, shutil, sys, time

PHOTO_EXT = {'.heic', '.heif', '.jpg', '.jpeg', '.png', '.webp', '.tif', '.tiff'}
VIDEO_EXT = {'.mp4', '.mov', '.m4v', '.webm', '.avi', '.mkv'}
IGNORE_DIRS = {'100MEDIA', 'PANORAMA', '__MACOSX'}


def parse_day(text):
    m = re.match(r'^((?:19|20)\d{2})[-_.](\d{1,2})[-_.](\d{1,2})(?!\d)', text)
    if not m:
        m = re.match(r'^((?:19|20)\d{2})(\d{2})(\d{2})(?!\d)', text)
    if not m:
        return None
    try:
        return dt.date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    except ValueError:
        return None


def path_period(rel_parts):
    """Return ('day', date) / ('month', (y,m)) / ('year', y) / None from relative directory parts."""
    parts = [p for p in rel_parts if p]
    for p in reversed(parts):
        d = parse_day(p)
        if d: return ('day', d)
    for i, p in enumerate(parts):
        if re.fullmatch(r'(?:19|20)\d{2}', p):
            if i + 1 < len(parts) and re.fullmatch(r'\d{1,2}', parts[i + 1]) and 1 <= int(parts[i + 1]) <= 12:
                return ('month', (int(p), int(parts[i + 1])))
            return ('year', int(p))
    return None


def period_outside(period, d_from, d_to):
    if period is None: return False
    kind, val = period
    if kind == 'day': return val < d_from or val > d_to
    if kind == 'month':
        y, m = val
        return (y, m) < (d_from.year, d_from.month) or (y, m) > (d_to.year, d_to.month)
    if kind == 'year': return val < d_from.year or val > d_to.year
    return False


def file_local_date(path):
    return dt.date.fromtimestamp(os.path.getmtime(path))


def collect(root, kind, d_from, d_to, include_live=False, verbose=False):
    """Walk one library root. Returns (entries, stats)."""
    entries, stats = [], {'live_skipped': 0, 'proxy_skipped': 0, 'undated_dirs': 0, 'files_seen': 0}
    if not os.path.isdir(root):
        print(f'!! root not found / not mounted: {root}', file=sys.stderr); return entries, stats
    for dirpath, dirnames, filenames in os.walk(root):
        rel = os.path.relpath(dirpath, root)
        parts = [] if rel == '.' else rel.split(os.sep)
        # never descend into our own staging folder or system/non-dated folders
        if parts and parts[-1] in IGNORE_DIRS:
            dirnames[:] = []; continue
        if parts and parts[0] == 'hiking3d-staging':
            dirnames[:] = []; continue
        dirnames[:] = sorted(d for d in dirnames if d not in IGNORE_DIRS and not d.startswith('.'))
        period = path_period(parts)
        if period_outside(period, d_from, d_to):
            dirnames[:] = []; continue
        if period is None and parts:
            stats['undated_dirs'] += 1
        files = sorted(filenames)
        stems_photo = {os.path.splitext(f)[0].lower() for f in files if os.path.splitext(f)[1].lower() in PHOTO_EXT}
        for fn in files:
            if fn.startswith('.'): continue
            ext = os.path.splitext(fn)[1].lower(); stem = os.path.splitext(fn)[0]
            if ext == '.lrf': stats['proxy_skipped'] += 1; continue
            if kind == 'videos' and ext not in VIDEO_EXT: continue
            if kind == 'photos' and ext not in (PHOTO_EXT | VIDEO_EXT): continue
            # Live Photo companion .MOV sits next to a same-name .HEIC/.JPG -> not an independent video
            if kind == 'photos' and ext in ('.mov', '.mp4') and stem.lower() in stems_photo and not include_live:
                stats['live_skipped'] += 1; continue
            full = os.path.join(dirpath, fn)
            # choose the effective date: exact date-folder wins; otherwise month/year folders filter by file mtime
            if period and period[0] == 'day':
                fdate = period[1]
            else:
                try: fdate = file_local_date(full)
                except OSError: continue
                if fdate < d_from or fdate > d_to: continue
            stats['files_seen'] += 1
            entries.append({'src': full, 'name': fn, 'kind': 'video' if ext in VIDEO_EXT else 'photo', 'date': fdate.isoformat(), 'folder': rel})
    return entries, stats


def safe_stage_name(name, used):
    stem, ext = os.path.splitext(name); stem = re.sub(r'[^\w\-.]+', '_', stem, flags=re.UNICODE)
    cand = stem + ext.lower(); k = 2
    while cand.lower() in used:
        cand = f'{stem}__{k}{ext.lower()}'; k += 1
    used.add(cand.lower()); return cand


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--from', dest='d_from', required=True, help='start date YYYY-MM-DD (inclusive)')
    ap.add_argument('--to', dest='d_to', default=None, help='end date YYYY-MM-DD (inclusive; default = --from)')
    ap.add_argument('--photos-root', default='/Volumes/iphone18')
    ap.add_argument('--videos-root', default='/Volumes/photo/DJIMimo')
    ap.add_argument('--no-photos', action='store_true', help='skip the iPhone photo library')
    ap.add_argument('--no-videos', action='store_true', help='skip the DJI Mimo video library')
    ap.add_argument('--include-live', action='store_true', help='also stage Live Photo companion .MOV clips as standalone videos')
    ap.add_argument('--dest', default=None, help='staging folder (default /tmp/hiking3d-media-<from>_<to>)')
    ap.add_argument('--copy', action='store_true', help='copy files instead of symlinking (slower on SMB)')
    ap.add_argument('--dry-run', action='store_true')
    args = ap.parse_args()
    d_from = dt.date.fromisoformat(args.d_from); d_to = dt.date.fromisoformat(args.d_to or args.d_from)
    if d_to < d_from: raise SystemExit('--to is earlier than --from')
    dest = os.path.abspath(args.dest or f'/tmp/hiking3d-media-{d_from.isoformat()}_{d_to.isoformat()}')

    all_entries, stats_total = [], {'live_skipped': 0, 'proxy_skipped': 0}
    if not args.no_photos:
        e, st = collect(args.photos_root, 'photos', d_from, d_to, args.include_live)
        all_entries += e
        for k, v in st.items(): stats_total[k] = stats_total.get(k, 0) + v
    if not args.no_videos:
        e, st = collect(args.videos_root, 'videos', d_from, d_to, args.include_live)
        all_entries += e
        for k, v in st.items(): stats_total[k] = stats_total.get(k, 0) + v

    all_entries.sort(key=lambda x: (x['date'], x['folder'], x['name']))
    n_photo = sum(1 for x in all_entries if x['kind'] == 'photo'); n_video = len(all_entries) - n_photo
    if not args.dry_run:
        os.makedirs(dest, exist_ok=True)
        existing = [f for f in os.listdir(dest) if f not in ('media_sources.json',)]
        if existing:
            raise SystemExit(f'dest is not empty: {dest} (remove it first or choose a new --dest)')
        used = set()
        for ent in all_entries:
            staged = safe_stage_name(ent['name'], used)
            target = os.path.join(dest, staged)
            try:
                if args.copy: shutil.copy2(ent['src'], target)
                else: os.symlink(ent['src'], target)
            except OSError as ex:
                print(f'!! could not stage {ent["src"]}: {ex}', file=sys.stderr); continue
            ent['staged'] = staged
        json.dump({'from': d_from.isoformat(), 'to': d_to.isoformat(), 'photos_root': args.photos_root, 'videos_root': args.videos_root,
                   'items': all_entries}, open(os.path.join(dest, 'media_sources.json'), 'w'), ensure_ascii=False, indent=1)

    print(f'range {d_from} .. {d_to}: collected {len(all_entries)} items ({n_photo} photos, {n_video} videos); ignored {stats_total.get("live_skipped", 0)} Live-Photo .MOV, {stats_total.get("proxy_skipped", 0)} .LRF proxies')
    for ent in all_entries[:60]:
        print(f'  {ent["date"]}  {ent["kind"]:<5}  {ent["folder"]}/{ent["name"]}')
    if len(all_entries) > 60: print(f'  ... and {len(all_entries) - 60} more')
    if not args.dry_run:
        print(f'staged ({"copied" if args.copy else "symlinked"}) -> {dest}')
        print(f'next: python3 "$SK/scripts/bootstrap_project.py" --gpx <track.gpx> --media "{dest}" --out <project>')
    if not all_entries:
        print('warning: no media matched this date range (check mount points and date folders)', file=sys.stderr)


if __name__ == '__main__':
    main()
