#!/bin/sh
# Bring node_modules up to date with package-lock.json before pm2 starts the apps,
# so a merged dependency change takes effect on the next boot or restart.
#
# npm records what it installed in node_modules/.package-lock.json. When
# package-lock.json is newer (a pull changed it) or that file is missing (no
# install yet), run a clean `npm ci`; otherwise node_modules is current and
# there's nothing to do.
set -e
cd "$(dirname "$0")/.."

if [ ! -f node_modules/.package-lock.json ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  echo "📦 package-lock.json changed since the last install: running npm ci"
  npm ci
  # Warn (don't fail the restart) if a dependency's install script isn't approved
  # in package.json "allowScripts": npm skipped it, and the package may not work.
  node scripts/check-install-scripts.js || echo "⚠️  Couldn't check install scripts (npm install-scripts ls failed)"
else
  echo "📦 node_modules is up to date"
fi
