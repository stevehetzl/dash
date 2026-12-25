#!/bin/sh
# Build the read-only EventKit helper (native/eventkit/main.swift) into
# data/dash-eventkit.app. Needs Xcode's command line tools; does nothing when the
# build is newer than its source.
#
# macOS grants access to whatever starts the helper: for the bot under pm2 that is
# "node", which needs Full Access in System Settings > Privacy & Security >
# Calendars and > Reminders.
set -e
cd "$(dirname "$0")/.."
SRC=native/eventkit
APP=data/dash-eventkit.app
BIN=$APP/Contents/MacOS/dash-eventkit

if [ -x "$BIN" ] && [ "$BIN" -nt "$SRC/main.swift" ] && [ "$BIN" -nt "$SRC/Info.plist" ]; then
  echo "dash-eventkit is up to date"
  exit 0
fi
mkdir -p "$APP/Contents/MacOS"
cp "$SRC/Info.plist" "$APP/Contents/Info.plist"
swiftc -O "$SRC/main.swift" -o "$BIN" \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker "$SRC/Info.plist"
codesign --force --sign - "$APP"
echo "built $APP"
