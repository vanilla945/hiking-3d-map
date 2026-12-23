#!/bin/bash
# Record and package the 3D journey film (1080p master + 720p WeChat light version).
# Prereq: dev server running on http://127.0.0.1:5173 (npm run dev), Google Chrome installed, ffmpeg + python3(numpy).
set -euo pipefail
cd "$(dirname "$0")/../.."
curl -sf http://127.0.0.1:5173 >/dev/null || { echo "请先在另一个终端运行: npm run dev"; exit 1; }
node scripts/record/film.mjs
python3 scripts/record/make_ambient.py /tmp/qs_ambient.wav
mkdir -p output
ffmpeg -hide_banner -loglevel error -y -f concat -safe 0 -i /tmp/qs_frames/list.txt \
  -fps_mode cfr -r 30 -c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p -movflags +faststart /tmp/qs_video_only.mp4
ffmpeg -hide_banner -loglevel error -y -i /tmp/qs_video_only.mp4 -i /tmp/qs_ambient.wav \
  -filter_complex "[1:a]highpass=f=50,lowshelf=g=-2.5:f=120,volume=0.86[a]" \
  -map 0:v:0 -map "[a]" -c:v copy -c:a aac -b:a 192k -ar 44100 -shortest -movflags +faststart \
  -metadata title="漆树堂 · 秋日山行 — 3D 徒步旅行地图" "output/漆树堂-秋日山行-3D旅行地图.mp4"
ffmpeg -hide_banner -loglevel error -y -i "output/漆树堂-秋日山行-3D旅行地图.mp4" -vf scale=1280:720 \
  -c:v libx264 -preset medium -crf 24 -maxrate 3200k -bufsize 6400k -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart \
  "output/漆树堂-秋日山行-3D旅行地图_微信轻量版.mp4"
rm -f /tmp/qs_video_only.mp4
echo "done -> output/"
ls -lh output/
