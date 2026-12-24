#!/usr/bin/env bash
# Starts the production build against an empty database, then a migrated one.
# Usage: bun run build && bun run test:smoke
set -euo pipefail

cd "$(dirname "$0")/../build"
export NODE_ENV=production DB_PASSWORD=${DB_PASSWORD:-unused}
url="http://${HOST}:${PORT}/api/health/ready"
log=$(mktemp)
server=
silent=
worker=

finish() {
  for pid in $server $silent $worker; do kill "$pid" 2>/dev/null || true; done
  rm -f "$log" "$log.headers"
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

# Runs "node $2...", which must stop by itself with an error matching $1
expect_refusal() {
  local expected=$1
  shift
  node "$@" >"$log" 2>&1 &
  local pid=$!
  for _ in $(seq 1 60); do
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.25
  done
  if kill -0 "$pid" 2>/dev/null; then
    kill -9 "$pid"
    fail "the process should have stopped"
  fi
  if wait "$pid"; then fail "the exit code should not be zero"; fi
  grep -q "$expected" "$log" || fail "the error should mention $expected"
}

echo "1. An empty database is refused"
expect_refusal '"migrate"' bin/server.js
expect_refusal '"migrate"' ace.js worker

echo "2. A bad setting is refused by name"
APP_KEY=abc expect_refusal "APP_KEY" bin/server.js
STORAGE_DISK=s3 S3_BUCKET= expect_refusal "S3_BUCKET" bin/server.js
DB_PASSWORD= expect_refusal "DB_PASSWORD" bin/server.js
TZ=Foo expect_refusal "TZ" ace.js worker
RATE_GLOBAL_POINTS=0 expect_refusal "RATE_GLOBAL_POINTS" bin/server.js
RATE_GLOBAL_DURATION=0 expect_refusal "RATE_GLOBAL_DURATION" bin/server.js
LOG_RETENTION_DAYS=90 expect_refusal "LOG_RETENTION_DAYS" bin/server.js
TRUSTED_PROXIES=caddy expect_refusal "TRUSTED_PROXIES" bin/server.js
APP_URL=https://gadia.example.org/school expect_refusal "APP_URL" bin/server.js

echo "3. A database that never answers is refused"
silent_port=$((PORT + 1))
node -e "require('node:net').createServer((s) => s.on('error', () => {})).listen($silent_port, '127.0.0.1')" &
silent=$!
sleep 0.5
DB_HOST=127.0.0.1 DB_PORT=$silent_port expect_refusal "timeout" bin/server.js
DB_HOST=127.0.0.1 DB_PORT=$silent_port expect_refusal "timeout" ace.js worker
kill "$silent"

echo "4. A database that freezes after login is refused"
node ../tests/fixtures/freezing_proxy.mjs "$silent_port" "$DB_HOST" "$DB_PORT" &
silent=$!
sleep 0.5
DB_HOST=127.0.0.1 DB_PORT=$silent_port expect_refusal "No answer from the database" bin/server.js
DB_HOST=127.0.0.1 DB_PORT=$silent_port expect_refusal "No answer from the database" ace.js worker
kill "$silent"
silent=

echo "5. A migrated database is accepted"
node ace migration:run --force >"$log" 2>&1 || fail "migrations should run"
start
for _ in $(seq 1 40); do
  curl -fsS "$url" 2>/dev/null && ready=yes && break
  sleep 0.25
done
[ "${ready:-}" = yes ] || fail "the server should be ready"

echo
echo "   The fictional school is refused in production"
expect_refusal "production" ace.js demo:school
people=$(node --input-type=module -e "
  import pg from 'pg'
  const { DB_HOST: host, DB_PORT: port, DB_USER: user, DB_PASSWORD: password, DB_DATABASE: database } = process.env
  const client = new pg.Client({ host, port, user, password, database })
  await client.connect()
  const { rows } = await client.query('select count(*)::integer as total from people')
  process.stdout.write(String(rows[0].total))
  await client.end()
")
[ "$people" = 0 ] || fail "nobody should be added, found: $people"

echo "   The list of common passwords is delivered"
grep -qx motdepasse resources/common_passwords.txt || fail "the list of common passwords is missing"

echo "   A route without a rule, or with two, is refused by name"
cp start/routes.js "$log.routes"
printf '\n%s\n' "router.get('/api/forgotten', () => 1)" >>start/routes.js
PORT=$((PORT + 2)) expect_refusal "GET,HEAD /api/forgotten" bin/server.js
cp "$log.routes" start/routes.js
printf '\n%s\n' "router.get('/api/twice', () => 1).use([middleware.access('public'), middleware.access('signed_in')])" >>start/routes.js
PORT=$((PORT + 2)) expect_refusal "GET,HEAD /api/twice" bin/server.js
mv "$log.routes" start/routes.js

echo "6. A port already in use stops the second server"
expect_refusal "EADDRINUSE" bin/server.js

echo "7. Only a trusted proxy gives the address of the client"
# Prints the status of three requests, each announced from another address
statuses() {
  for i in 1 2 3; do
    curl -s -o /dev/null -w '%{http_code} ' -H "X-Forwarded-For: 203.0.113.$i" "${url%/health/ready}"
  done
}
# restart [NAME=value...]
restart() {
  kill "$server"
  wait "$server" || true
  env "$@" node bin/server.js >"$log" 2>&1 &
  server=$!
  for _ in $(seq 1 40); do
    curl -fs -o /dev/null "$url" && return
    sleep 0.25
  done
  fail "the server should restart"
}
restart RATE_GLOBAL_POINTS=1 TRUSTED_PROXIES=loopback
[ "$(statuses)" = "200 200 200 " ] || fail "each client should have its own limit"
restart RATE_GLOBAL_POINTS=1 TRUSTED_PROXIES=192.0.2.1
[ "$(statuses)" = "200 429 429 " ] || fail "an unknown proxy should be ignored"
restart RATE_GLOBAL_POINTS=
curl -s -D - -o /dev/null "${url%/health/ready}" | tr -d '\r' >"$log.headers"
grep -qi "^x-ratelimit-limit: 3000$" "$log.headers" || fail "the default limit should be 3000"

echo "8. The worker starts, then stops cleanly"
# From another folder: the jobs must still be found
build=$PWD
(cd / && TZ= exec node "$build/ace.js" worker) >"$log" 2>&1 &
worker=$!
for _ in $(seq 1 40); do
  grep -q "Starting worker" "$log" && break
  sleep 0.25
done
grep -q "Starting worker" "$log" || fail "the worker should start"
sleep 1
if grep -q "No jobs found" "$log"; then fail "the jobs should be found from any folder"; fi
kill "$worker"
wait "$worker" || fail "the worker should stop with exit code 0"
worker=

echo "9. A database used by a newer version is refused"
node --input-type=module -e "
  import pg from 'pg'
  const { DB_HOST: host, DB_PORT: port, DB_USER: user, DB_PASSWORD: password, DB_DATABASE: database } = process.env
  const client = new pg.Client({ host, port, user, password, database })
  await client.connect()
  await client.query(\"insert into adonis_schema (name, batch) values ('database/migrations/9999_future', 99)\")
  await client.end()
"
kill "$server"
wait "$server" || true
server=
expect_refusal "newer version" bin/server.js
expect_refusal "newer version" ace.js worker

echo "OK"
