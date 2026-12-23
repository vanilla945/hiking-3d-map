#!/bin/bash
# 导出《三峡龙脊 · 红叶行》微信成片：1280×720 / 30fps / H.264 + AAC（仅微信轻量版，不导出 1080p 母版）
set -euo pipefail
cd "$(dirname "$0")/../.."
curl -sf http://127.0.0.1:5173 >/dev/null || { echo "请先运行: npm run dev"; exit 1; }
node scripts/record/film.mjs
SPAN=$(python3 -c "import json; print(json.load(open('/tmp/wushan_frames/meta.json'))['span'])")
DUR=$(python3 -c "print(round(float('$SPAN') + 0.7, 2))")
python3 scripts/record/make_ambient.py /tmp/wushan_ambient.wav "$DUR"
mkdir -p output
ffmpeg -hide_banner -loglevel error -y -f concat -safe 0 -i /tmp/wushan_frames/list.txt -i /tmp/wushan_ambient.wav \
  -filter_complex "[0:v]fps=30,scale=1280:720:flags=lanczos[v];[1:a]highpass=f=50,lowshelf=g=-2.5:f=120,volume=0.86[a]" \
  -map "[v]" -map "[a]" -c:v libx264 -preset medium -crf 23 -maxrate 3200k -bufsize 6400k -pix_fmt yuv420p \
  -c:a aac -b:a 128k -ar 44100 -shortest -movflags +faststart \
  -metadata title="三峡龙脊 · 红叶行 — 3D 徒步旅行地图" "output/三峡龙脊-红叶行-微信成片.mp4"
rm -rf /tmp/wushan_frames /tmp/wushan_ambient.wav
echo "done -> output/三峡龙脊-红叶行-微信成片.mp4"
ls -lh output/
