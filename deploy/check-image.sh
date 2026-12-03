#!/usr/bin/env bash
set -euo pipefail
suffix="$(date +%s)-$$"
network="hireflow-ci-$suffix"
db="$network-db"
api="$network-api"
cleanup() {
  docker logs "$api" 2>/dev/null || true
  docker rm -fv "$api" "$db" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
}
trap cleanup EXIT
docker network create "$network" >/dev/null
docker run -d --network "$network" --name "$db" -e POSTGRES_PASSWORD=local-ci-only postgres:16-alpine >/dev/null
for i in {1..45}; do
  if docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
  sleep 2
done
docker exec "$db" pg_isready -h 127.0.0.1 -U postgres
docker run -d --network "$network" --name "$api" \
  -e "DATABASE_URL=postgresql://postgres:local-ci-only@$db:5432/postgres" \
  -e JWT_SECRET=ci-fixture-only-not-used-in-production "${1:-hireflow-backend:ci}" \
  sh -ec 'test ! -e .env && test ! -e .env.production && ! command -v npm && test "$(id -u)" -ne 0 && ./node_modules/.bin/prisma migrate deploy && exec node dist/main.js' >/dev/null
for i in {1..45}; do
  if docker exec "$api" node -e 'fetch("http://127.0.0.1:3000/api/v1/health").then(async r=>{if(!r.ok||(await r.json()).status!=="ok")process.exitCode=1}).catch(()=>{process.exitCode=1})' 2>/dev/null; then
    exit 0
  fi
  sleep 2
done
exit 1
