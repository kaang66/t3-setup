#!/bin/sh
# Builds everything the assistant ships beside its code into release/ghost-resources, where
# build-desktop-artifact.ts picks it up. Needs the Xcode command line tools.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
out="$here/../../release/ghost-resources"
rm -rf "$out"
mkdir -p "$out"
helper() {
  app="$out/$1.app"
  mkdir -p "$app/Contents/MacOS"
  cp "$here/$2/Info.plist" "$app/Contents/Info.plist"
  swiftc -O -target arm64-apple-macos14.0 -o "$app/Contents/MacOS/$1" "$here/$2/$2.swift"
  codesign --force --sign - "$app"
}
helper AssistantCalendar calendar &
helper AssistantControl mac &
swiftc -O -target arm64-apple-macos14.0 -o "$out/look" "$here/look/look.swift" &
wait
cp "$here/mac/mac-control.mjs" "$out/"
cp -R "$here/look/passes" "$out/passes"
cp -R "$here/../../assets/ghost/assistant" "$out/assistant"
cp -R "$here/../../assets/ghost/ready-look" "$out/ready-look"
cp "$here/look/preview.html" "$out/"
sh "$here/notes-model.sh" "$(cd "$out" && pwd)"
for file in look AssistantCalendar.app/Contents/MacOS/AssistantCalendar AssistantControl.app/Contents/MacOS/AssistantControl; do
  [ -x "$out/$file" ] || { echo "$file was not built" >&2; exit 1; }
done
