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

echo "1. An empty database is refused"
start
for _ in $(seq 1 40); do
  kill -0 "$server" 2>/dev/null || break
  sleep 0.25
done
if kill -0 "$server" 2>/dev/null; then fail "the server should have stopped"; fi
if wait "$server"; then fail "the exit code should not be zero"; fi
server=
grep -q "migration:run" "$log" || fail "the message should explain how to migrate"

echo "2. A migrated database is accepted"
node ace migration:run --force >"$log" 2>&1 || fail "migrations should run"
start
for _ in $(seq 1 40); do
  curl -fsS "$url" 2>/dev/null && ready=yes && break
  sleep 0.25
done
[ "${ready:-}" = yes ] || fail "the server should be ready"

echo
echo "OK"
