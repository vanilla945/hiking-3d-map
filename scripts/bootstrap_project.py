#!/usr/bin/env python3
"""One-shot bootstrap for the hiking-3d-map skill.

Given a GPX track and an optional folder of attached photos/videos, this:
  1. copies the data-driven 3D template into a new project folder,
  2. converts photos & videos to web assets (+ manifest),
  3. downloads real DEM elevation for the padded route area,
  4. builds walk.json (route, hydrology, pace, stops, media matching) and a site.json skeleton,
  5. installs npm dependencies.

Usage:
  python3 bootstrap_project.py --gpx /path/track.gpx --media /path/photos_and_videos --out /path/my-trail-3d \
      [--title "地名 · 秋日山行"] [--place "重庆"] [--tz 8] [--season autumn] [--skip-install]

After it finishes, open the converted thumbnails, write titles.json + landmark/outfit edits in site.json,
then run `npm run dev`.
"""
import argparse, json, os, shutil, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
TEMPLATE = os.path.normpath(os.path.join(HERE, '..', 'assets', 'trail-3d-template'))
VENV = os.path.expanduser('~/.cache/hiking3d-venv')


def ensure_deps():
    try:
        import numpy  # noqa: F401
        from PIL import Image  # noqa: F401
        return
    except Exception:
        pass
    vpy = os.path.join(VENV, 'bin', 'python')
    if not os.path.exists(vpy):
        print('[deps] creating venv at', VENV)
        subprocess.check_call([sys.executable, '-m', 'venv', VENV])
        subprocess.check_call([vpy, '-m', 'pip', 'install', '-q', '--upgrade', 'pip'])
        subprocess.check_call([vpy, '-m', 'pip', 'install', '-q', 'pillow', 'numpy'])
    os.execv(vpy, [vpy, os.path.abspath(__file__)] + sys.argv[1:])


def run(cmd, **kw):
    print('$', ' '.join(cmd)); subprocess.check_call(cmd, **kw)


def main():
    ensure_deps()
    ap = argparse.ArgumentParser()
    ap.add_argument('--gpx', required=True)
    ap.add_argument('--media', default=None, help='folder with photos/videos (optional: track-only map still works)')
    ap.add_argument('--out', required=True, help='new project directory')
    ap.add_argument('--title', default=None)
    ap.add_argument('--place', default=None)
    ap.add_argument('--tz', type=float, default=8.0)
    ap.add_argument('--season', choices=['autumn', 'spring', 'summer', 'winter'], default=None)
    ap.add_argument('--pad', type=float, default=0.35, help='DEM padding fraction around the track')
    ap.add_argument('--skip-install', action='store_true')
    ap.add_argument('--force', action='store_true', help='allow copying into a non-empty directory')
    args = ap.parse_args()

    gpx = os.path.abspath(os.path.expanduser(args.gpx)); out = os.path.abspath(os.path.expanduser(args.out))
    if not os.path.exists(gpx): raise SystemExit('GPX not found: ' + gpx)
    if os.path.exists(out) and os.listdir(out) and not args.force:
        raise SystemExit(f'{out} exists and is not empty (use --force to overwrite template files there)')
    os.makedirs(out, exist_ok=True)
    print(f'[1/5] copying template -> {out}')
    shutil.copytree(TEMPLATE, out, dirs_exist_ok=True)
    os.makedirs(os.path.join(out, 'data'), exist_ok=True)

    if args.media:
        media = os.path.abspath(os.path.expanduser(args.media))
        if not os.path.isdir(media): raise SystemExit('media folder not found: ' + media)
        print('[2/5] converting photos & videos')
        run([sys.executable, os.path.join(HERE, 'convert_media.py'), '--media', media, '--project', out])
    else:
        print('[2/5] no media folder given — building a track-only map')

    print('[3/5] fetching real DEM elevation')
    run([sys.executable, os.path.join(HERE, 'fetch_dem.py'), '--gpx', gpx, '--out', os.path.join(out, 'data', 'dem_raw.json'), '--pad', str(args.pad)])

    print('[4/5] matching media, hydrology, pace & site skeleton')
    bw = [sys.executable, os.path.join(HERE, 'build_walk.py'), '--gpx', gpx, '--project', out, '--tz', str(args.tz)]
    if args.title: bw += ['--title', args.title]
    if args.place: bw += ['--place', args.place]
    if args.season: bw += ['--season', args.season]
    run(bw)

    if not args.skip_install:
        print('[5/5] npm install')
        run(['npm', 'install', '--no-audit', '--no-fund'], cwd=out)
    else:
        print('[5/5] skipped npm install')

    data = json.load(open(os.path.join(out, 'data', 'walk.json')))
    site = json.load(open(os.path.join(out, 'data', 'site.json')))
    s = data['summary']
    print('\n=== READY ===')
    print(f"project : {out}")
    print(f"route   : {s['name']} · {s['distKm']} km · {s['duration'] / 3600:.2f} h · +{s['gain']} m · {s['date']} · {s['season']}")
    print(f"media   : {len(data['media'])} items -> view thumbnails under {out}/public/media/thumbs/")
    print('NEXT (do these before delivering the map):')
    print('  1. Read the thumbnails/videos, then edit data/titles.json with concise, specific titles.')
    print('  2. Fill data/site.json: title / place / subtitle / gateText / startLabel, landmark list')
    print('     (kinds: summit, vista, bench, cows, limestone, meadow, rock), outfit colours in "character",')
    print('     season palette; rerun build_walk.py after editing titles.json (site.json edits need no rebuild).')
    print('  3. npm run dev  → inspect at desktop + mobile sizes, verify console is clean, then build.')
    print(f"  4. (optional) video export: see {os.path.normpath(os.path.join(HERE, '..', 'references', 'video-export.md'))}")


if __name__ == '__main__':
    main()
