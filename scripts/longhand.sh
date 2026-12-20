#!/bin/bash
# Starts Longhand on this Mac only, listening on 127.0.0.1:3210, and opens it in the browser.
# Builds it first when the code has changed.
set -euo pipefail

cd "$(dirname "$0")/.."
export NEXT_TELEMETRY_DISABLED=1
export NODE_ENV=production

if [ ! -f .env.local ]; then
  echo "There is no .env.local yet. Run scripts/setup-db.sh first." >&2
  exit 1
fi
if nc -z 127.0.0.1 3210 2>/dev/null; then
  echo "Something is already running on port 3210. If it is Longhand, stop it there first." >&2
  exit 1
fi

if [ ! -f .next/BUILD_ID ] ||
  [ -n "$(find src public next.config.ts package.json pnpm-lock.yaml tsconfig.json -newer .next/BUILD_ID -print -quit)" ]; then
  echo "Building Longhand. This takes a moment."
  node_modules/.bin/next build
fi

# Passkeys and sign-in only work at this address, not at the 127.0.0.1 one that Next prints.
origin=$(sed -n 's/^APP_ORIGIN=//p' .env.local | head -n 1 | tr -d "\"'")
origin=${origin:-http://longhand.localhost:3210}
echo "Open Longhand at $origin"
case "$origin" in
  http://* | https://*)
    (
      for _ in $(seq 60); do
        if nc -z 127.0.0.1 3210 2>/dev/null; then
          open "$origin"
          break
        fi
        sleep 0.5
      done
    ) &
    ;;
esac

exec node_modules/.bin/next start --hostname 127.0.0.1 --port 3210
