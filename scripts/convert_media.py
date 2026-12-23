#!/usr/bin/env python3
"""Convert attached photos & videos into web-ready assets and write data/media_manifest.json.

Photos: HEIC/HEIF/JPG/PNG/WEBP/TIFF -> 1600px JPEG (+ 640px thumb, orientation applied by sips/ffmpeg).
Videos: MP4/MOV/M4V/WEBM/AVI/MKV -> browser-friendly H.264 MP4 + poster thumbnail (+ 640px thumb).

Usage:
  python3 convert_media.py --media /path/to/photos_videos --project /path/to/new_project

Requires ffmpeg/ffprobe; sips (macOS) is preferred for HEIC/photos, ffmpeg is the fallback.
"""
import argparse, json, os, re, shutil, subprocess, sys
try:
    from PIL import Image, ImageOps
except Exception:
    Image = None


def natural_key(s):
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r'(\d+)', s)]


def run(cmd, **kw):
    return subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, **kw)


def sips_dims(path):
    r = run(['sips', '-g', 'pixelWidth', '-g', 'pixelHeight', path])
    w = h = 0
    for line in r.stdout.splitlines():
        if 'pixelWidth' in line: w = int(line.split(':')[-1].strip())
        if 'pixelHeight' in line: h = int(line.split(':')[-1].strip())
    return w, h


def safe_base(stem, used):
    b = re.sub(r'[^\w\-]+', '_', stem, flags=re.UNICODE).strip('_') or 'media'
    cand = b; k = 2
    while cand.lower() in used: cand = f'{b}_{k}'; k += 1
    used.add(cand.lower()); return cand


def convert_image(src, base, full_dir, thumb_dir, full_px, thumb_px, quality):
    full = os.path.join(full_dir, base + '.jpg'); thumb = os.path.join(thumb_dir, base + '.jpg')
    ok = False
    ext = os.path.splitext(src)[1].lower()
    # JPEG/PNG/etc: Pillow first, so EXIF orientation (e.g. 1920x1080 stored with orientation=6) is physically applied.
    if Image is not None and ext not in ('.heic', '.heif'):
        try:
            with Image.open(src) as im0:
                im = ImageOps.exif_transpose(im0).convert('RGB')
                im.thumbnail((full_px, full_px), Image.LANCZOS)
                im.save(full, 'JPEG', quality=quality, optimize=True)
                th = im.copy(); th.thumbnail((thumb_px, thumb_px), Image.LANCZOS)
                th.save(thumb, 'JPEG', quality=78, optimize=True)
            ok = os.path.exists(full) and os.path.exists(thumb)
        except Exception:
            ok = False
    # HEIC/HEIF (or Pillow missing): macOS sips handles HEIF rotation properties correctly.
    if not ok and shutil.which('sips'):
        r = run(['sips', '-s', 'format', 'jpeg', '-s', 'formatOptions', str(quality), '-Z', str(full_px), src, '--out', full])
        if r.returncode == 0 and os.path.exists(full) and os.path.getsize(full) > 500:
            run(['sips', '-s', 'format', 'jpeg', '-s', 'formatOptions', '78', '-Z', str(thumb_px), full, '--out', thumb])
            ok = os.path.exists(thumb)
    if not ok:  # ffmpeg fallback
        ff = shutil.which('ffmpeg')
        if ff:
            scale = f"scale='min({full_px},iw)':'min({full_px},ih)':force_original_aspect_ratio=decrease"
            r = run([ff, '-hide_banner', '-loglevel', 'error', '-y', '-i', src, '-vf', scale, '-q:v', '3', full])
            r2 = run([ff, '-hide_banner', '-loglevel', 'error', '-y', '-i', full, '-vf', f"scale='min({thumb_px},iw)':-2", '-q:v', '4', thumb])
            ok = r.returncode == 0 and r2.returncode == 0
    if not ok:
        raise RuntimeError(f'could not convert image {src}; install Pillow or convert manually')
    w, h = sips_dims(full)
    if not w or not h:
        r = run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', full])
        w, h = [int(v) for v in r.stdout.strip().split(',')[:2]]
    return {'type': 'image', 'full': f'media/{base}.jpg', 'thumb': f'media/thumbs/{base}.jpg', 'w': w, 'h': h}


def video_info(path):
    r = run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries',
             'stream=codec_name,width,height:stream_side_data=rotation:format=duration', '-of', 'json', path])
    try:
        d = json.loads(r.stdout); st = d['streams'][0]
        codec = st.get('codec_name', ''); w = int(st.get('width', 0)); h = int(st.get('height', 0))
        rot = 0
        for sd in st.get('side_data_list', []) or []:
            if 'rotation' in sd: rot = int(abs(float(sd['rotation'])))
        if rot in (90, 270): w, h = h, w
        dur = float(d.get('format', {}).get('duration', 0) or 0)
        return codec, w, h, dur
    except Exception:
        return '', 0, 0, 0.0


def convert_video(src, base, full_dir, thumb_dir, thumb_px):
    codec, w, h, dur = video_info(src)
    ext = os.path.splitext(src)[1].lower()
    out = os.path.join(full_dir, base + '.mp4'); thumb = os.path.join(thumb_dir, base + '.jpg')
    ff = shutil.which('ffmpeg')
    if ext == '.mp4' and codec == 'h264':
        shutil.copyfile(src, out)
    else:
        cmd = [ff, '-hide_banner', '-loglevel', 'error', '-y', '-i', src,
               '-vf', "scale='min(1920,iw)':-2", '-c:v', 'libx264', '-preset', 'fast', '-crf', '22',
               '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', out]
        r = run(cmd)
        if r.returncode != 0: raise RuntimeError('video transcode failed: ' + r.stderr[-300:])
        _, w, h, dur = video_info(out)
    ss = '0.8' if dur > 1.2 else '0'
    r = run([ff, '-hide_banner', '-loglevel', 'error', '-y', '-ss', ss, '-i', out, '-frames:v', '1',
             '-vf', f"scale='min({thumb_px},iw)':-2", '-q:v', '4', thumb])
    if r.returncode != 0 or not os.path.exists(thumb):
        run([ff, '-hide_banner', '-loglevel', 'error', '-y', '-i', out, '-frames:v', '1', '-q:v', '4', thumb])
    return {'type': 'video', 'full': f'media/{base}.mp4', 'thumb': f'media/thumbs/{base}.jpg', 'w': w or 1280, 'h': h or 720, 'duration': round(dur, 2)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--media', required=True, help='folder containing the attached photos & videos')
    ap.add_argument('--project', required=True, help='project folder (the template copy)')
    ap.add_argument('--full-px', type=int, default=1600)
    ap.add_argument('--thumb-px', type=int, default=640)
    ap.add_argument('--quality', type=int, default=84)
    args = ap.parse_args()

    full_dir = os.path.join(args.project, 'public', 'media'); thumb_dir = os.path.join(full_dir, 'thumbs')
    os.makedirs(thumb_dir, exist_ok=True)
    img_ext = {'.heic', '.heif', '.jpg', '.jpeg', '.png', '.webp', '.tif', '.tiff'}
    vid_ext = {'.mp4', '.mov', '.m4v', '.webm', '.avi', '.mkv'}
    files = []
    for fn in sorted(os.listdir(args.media), key=natural_key):
        if fn.startswith('.'): continue
        p = os.path.join(args.media, fn)
        if os.path.isfile(p) and os.path.splitext(fn)[1].lower() in (img_ext | vid_ext): files.append(p)
    if not files: raise SystemExit('no supported photos or videos found in ' + args.media)

    used = set(); items = []
    for i, src in enumerate(files):
        fn = os.path.basename(src); stem, ext = os.path.splitext(fn); base = safe_base(stem, used)
        try:
            if ext.lower() in vid_ext:
                meta = convert_video(src, base, full_dir, thumb_dir, args.thumb_px)
            else:
                meta = convert_image(src, base, full_dir, thumb_dir, args.full_px, args.thumb_px, args.quality)
            item = {'index': i + 1, 'src': os.path.abspath(src), 'filename': fn, 'base': base, **meta}
            items.append(item)
            print(f'  [{item["index"]:02d}] {fn} -> {meta["full"]} ({meta["w"]}x{meta["h"]})')
        except Exception as ex:
            print(f'  !! skipped {fn}: {ex}', file=sys.stderr)

    out = os.path.join(args.project, 'data', 'media_manifest.json'); os.makedirs(os.path.dirname(out), exist_ok=True)
    json.dump({'source_dir': os.path.abspath(args.media), 'items': items}, open(out, 'w'), ensure_ascii=False, indent=1)
    n_v = sum(1 for it in items if it['type'] == 'video')
    print(f'converted {len(items)} items ({len(items) - n_v} photos, {n_v} videos) -> {out}')


if __name__ == '__main__':
    main()
