#!/bin/sh
# Builds the Mac app (Apple silicon) into release/app. Usage: build-app.sh [version]
# Needs Node, vp and the Xcode command line tools; `vp install` must have run once.
set -eu
cd "$(dirname "$0")/../.."
sh scripts/ghost/build-helpers.sh
exec node scripts/build-desktop-artifact.ts --platform mac --target dir --arch arm64 \
  --build-version "${1:-1.0.0}" --output-dir release/app
