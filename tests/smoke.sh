#!/usr/bin/env bash
# Starts the production build against an empty database, then a migrated one.
# Usage: bun run build && bun run test:smoke
set -euo pipefail

cd "$(dirname "$0")/../build"
export NODE_ENV=production
url="http://${HOST}:${PORT}/api/health/ready"
log=$(mktemp)
server=

finish() {
  if [ -n "$server" ]; then kill "$server" 2>/dev/null || true; fi
  rm -f "$log"
}
trap finish EXIT

fail() {
  echo "FAILED: $1"
  cat "$log"
  exit 1
}

start() {
  node bin/server.js >"$log" 2>&1 &
  server=$!
}

# Runs the server, which must stop by itself with an error matching $1
expect_refusal() {
  node bin/server.js >"$log" 2>&1 &
  local pid=$!
  for _ in $(seq 1 40); do
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.25
  done
  if kill -0 "$pid" 2>/dev/null; then
    kill -9 "$pid"
    fail "the server should have stopped"
  fi
  if wait "$pid"; then fail "the exit code should not be zero"; fi
  grep -q "$1" "$log" || fail "the error should mention $1"
}

echo "1. An empty database is refused"
expect_refusal "migration:run"

echo "2. A short APP_KEY is refused by name"
APP_KEY=abc expect_refusal "APP_KEY"

echo "3. A migrated database is accepted"
node ace migration:run --force >"$log" 2>&1 || fail "migrations should run"
start
for _ in $(seq 1 40); do
  curl -fsS "$url" 2>/dev/null && ready=yes && break
  sleep 0.25
done
[ "${ready:-}" = yes ] || fail "the server should be ready"

echo
echo "4. A port already in use stops the second server"
expect_refusal "EADDRINUSE"

echo "OK"
