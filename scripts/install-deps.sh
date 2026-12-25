#!/bin/sh
# Bring node_modules up to date with package-lock.json before pm2 starts the apps,
# so a merged dependency change takes effect on the next boot or restart.
#
# npm records what it installed in node_modules/.package-lock.json. When
# package-lock.json is newer (a pull changed it) or that file is missing (no
# install yet), run a clean `npm ci`; otherwise node_modules is current and
# there's nothing to do.
#
# This always exits 0: pm2:boot chains it with `&&`, and a failed install (e.g.
# the network isn't up yet at login) must not keep the bot from starting. The
# tool loader skips any tool whose packages are missing, so the rest still runs.
cd "$(dirname "$0")/.." || exit 0

# The calendar and reminders helper; builds only when its source changed.
sh scripts/build-eventkit.sh || echo "⚠️  Could not build dash-eventkit: the calendar and tasks won't update" >&2

ATTEMPTS=3
RETRY_DELAY=20

if [ ! -f node_modules/.package-lock.json ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  echo "📦 package-lock.json changed since the last install: running npm ci"
  attempt=1
  while ! npm ci; do
    if [ "$attempt" -ge "$ATTEMPTS" ]; then
      echo "❌❌❌ npm ci failed $ATTEMPTS times: node_modules may be missing or out of date." >&2
      echo "❌❌❌ Starting pm2 anyway; tools that can't load will be skipped. Run 'npm run deps:install' once the network is up." >&2
      exit 0
    fi
    echo "⚠️  npm ci failed (attempt $attempt of $ATTEMPTS); retrying in ${RETRY_DELAY}s" >&2
    attempt=$((attempt + 1))
    sleep "$RETRY_DELAY"
  done
  # Warn (don't fail the restart) if a dependency's install script isn't approved
  # in package.json "allowScripts": npm skipped it, and the package may not work.
  node scripts/check-install-scripts.js || echo "⚠️  Couldn't check install scripts (npm install-scripts ls failed)"
else
  echo "📦 node_modules is up to date"
fi
exit 0
