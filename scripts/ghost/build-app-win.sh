#!/bin/sh
# Builds the Windows app (x64) into release/T3-Setup-Windows.zip, on a Mac too.
# Usage: build-app-win.sh [version]. Needs Node and vp; `vp install` must have run once.
set -eu
cd "$(dirname "$0")/../.."
# The one native part of T3 Code without an npm package, taken from the release this fork is based on.
base=v0.1.18-nightly.20261221.6587
monitor=native/resource-monitor/target/x86_64-pc-windows-msvc/release/t3-resource-monitor.exe
if [ ! -f "$monitor" ]; then
  mkdir -p "$(dirname "$monitor")"
  curl -fL -o release/base.zip "https://github.com/pingdotgg/t3code/releases/download/$base/t3-${base#v}-win32-x64.zip"
  unzip -qjo release/base.zip '*/t3-resource-monitor.exe' -d "$(dirname "$monitor")"
  rm release/base.zip
fi
out=release/ghost-resources-win
rm -rf "$out" release/win
mkdir -p "$out"
cp scripts/ghost/look/look.mjs scripts/ghost/look/subject.onnx scripts/ghost/look/preview.html "$out/"
cp -R scripts/ghost/look/passes "$out/passes"
cp -R assets/ghost/assistant "$out/assistant"
cp -R assets/ghost/ready-look "$out/ready-look"
sh scripts/ghost/notes-model.sh "$out"
T3CODE_DESKTOP_REUSE_RESOURCE_MONITOR=1 node scripts/build-desktop-artifact.ts --platform win \
  --target dir --arch x64 --build-version "${1:-1.0.0}" --output-dir release/win
mv release/win/win-unpacked "release/win/T3 Setup"
# Setup copies exactly these, so a full download folder around the app never comes along.
(cd "release/win/T3 Setup" && ls) >release/win/files.txt
mv release/win/files.txt "release/win/T3 Setup/resources/ghost/files.txt"
rm -f release/T3-Setup-Windows.zip
(cd release/win && zip -qry -X ../T3-Setup-Windows.zip "T3 Setup")
