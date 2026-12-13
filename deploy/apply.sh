#!/usr/bin/env bash
# Run from the verified release directory. Both .env files stay on the VPS.
set -euo pipefail

app=$1
proxy=$2
thought() {
  docker compose --env-file "$app/deploy/.env" -f "$app/deploy/compose.yaml" "$@"
}
criteria() {
  docker compose --env-file "$proxy/.env" -f "$proxy/compose.yaml" "$@"
}

rsync -a --checksum --delete --exclude .env --exclude /deploy/criteria/ server deploy "$app/"
thought up -d --wait db
# Check the new Nginx configuration in a disposable container first.
docker compose --env-file "$proxy/.env" -f deploy/criteria/compose.yaml \
  run --rm -T --no-deps workspace nginx -t
thought run --rm -T --build migrate
thought up -d --wait api

# Preserve the inode of the bind-mounted file so Nginx sees the new contents.
cp deploy/criteria/{compose.yaml,default.conf} "$proxy/"
criteria up -d --wait workspace
criteria exec -T workspace nginx -s reload
curl -fsS --retry 5 --retry-all-errors --max-time 10 -o /dev/null http://127.0.0.1:4183/criteria/
