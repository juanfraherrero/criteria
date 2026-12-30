#!/bin/sh
# Sets up a self-hosted Criteria server on this machine in one step: writes
# deploy/.env with fresh secrets (only if it doesn't exist), starts Postgres,
# migrates it, starts the API (and Caddy with HTTPS when --domain is given),
# creates your organization and prints its owner's token.
#
#   ./deploy/setup.sh --org "Acme" --owner your-github-login --domain criteria.acme.dev
#   ./deploy/setup.sh --org "Acme" --owner you --github-owner acme --open      # plain HTTP on :3000
#
# Options:
#   --org NAME            the organization's name (required)
#   --owner LOGIN         its first owner: your GitHub login (required)
#   --github-owner OWNER  a GitHub org/user whose repositories it owns (repeatable);
#                         its members also join on GitHub sign-in
#   --domain DOMAIN       serve https://DOMAIN with Caddy (DNS must point here,
#                         ports 80 and 443 open)
#   --open                no domain: listen on 0.0.0.0:3000 over plain HTTP
#                         (private networks only: records hold prompts and secrets)
#   --port PORT           the API's port (default 3000)
#   --db-port PORT        Postgres on 127.0.0.1 (default 5432; another if one runs here)
# Requires Docker with Compose. Run it again any time: it keeps deploy/.env and
# the data, applies new migrations, and reuses the organization.
set -eu
cd "$(dirname "$0")/.."

org="" owner="" domain="" open="" port=3000 dbport=5432 owners=""
while [ $# -gt 0 ]; do
  case "$1" in
    --org) org=$2; shift 2 ;;
    --owner) owner=$2; shift 2 ;;
    --github-owner) owners="$owners --github-owner $2"; shift 2 ;;
    --domain) domain=$2; shift 2 ;;
    --open) open=1; shift ;;
    --port) port=$2; shift 2 ;;
    --db-port) dbport=$2; shift 2 ;;
    -h|--help) sed -n '2,22p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option: $1 (see --help)" >&2; exit 2 ;;
  esac
done
[ -n "$org" ] && [ -n "$owner" ] || { echo "usage: $0 --org NAME --owner GITHUB_LOGIN [--domain DOMAIN | --open] (see --help)" >&2; exit 2; }

if docker compose version >/dev/null 2>&1; then dc="docker compose"
elif command -v docker-compose >/dev/null 2>&1; then dc="docker-compose"
else echo "Docker Compose is required: https://docs.docker.com/compose/install/" >&2; exit 1; fi
compose() { $dc -f deploy/compose.yaml --env-file deploy/.env "$@"; }

secret() {
  if command -v openssl >/dev/null 2>&1; then openssl rand -hex 24
  else LC_ALL=C tr -dc 'a-f0-9' </dev/urandom | head -c 48; fi
}

# A port another program holds makes Compose fail with a cryptic error.
in_use() { command -v nc >/dev/null 2>&1 && nc -z 127.0.0.1 "$1" >/dev/null 2>&1; }

if [ -f deploy/.env ]; then
  echo "keeping deploy/.env"
else
  if in_use "$dbport"; then
    echo "port $dbport is taken (another Postgres?): pass --db-port 5433" >&2; exit 1
  fi
  if [ -z "$domain" ] && in_use "$port"; then
    echo "port $port is taken: pass --port 3001" >&2; exit 1
  fi
  if [ -n "$domain" ]; then
    public="https://$domain" bind=127.0.0.1 trust=1
  elif [ -n "$open" ]; then
    host=$(hostname -I 2>/dev/null | awk '{print $1}')
    public="http://${host:-$(hostname)}:$port" bind=0.0.0.0 trust=
  else
    public="http://127.0.0.1:$port" bind=127.0.0.1 trust=
  fi
  umask 077
  cat > deploy/.env <<EOF
# Written by deploy/setup.sh. Keep it private and out of Git. See deploy/.env.example.
CRITERIA_ADMIN_PASSWORD=$(secret)
CRITERIA_WRITER_PASSWORD=$(secret)
CRITERIA_READER_PASSWORD=$(secret)
CRITERIA_DB_PORT=$dbport
CRITERIA_DOMAIN=$domain
CRITERIA_PUBLIC_URL=$public
CRITERIA_TRUST_PROXY=$trust
CRITERIA_API_BIND=$bind
CRITERIA_API_PORT=$port
CRITERIA_UI_SESSION_SECRET=$(secret)
CRITERIA_UI_PASSWORD_HASH=
CRITERIA_GITHUB_CLIENT_ID=
CRITERIA_GITHUB_CLIENT_SECRET=
CRITERIA_ANTHROPIC_API_KEY=
CRITERIA_VOYAGE_API_KEY=
CRITERIA_GITHUB_TOKEN=
CRITERIA_GITHUB_OWNER_TOKENS=
EOF
  echo "wrote deploy/.env (fresh secrets; add API keys there later)"
fi
# shellcheck disable=SC1091
. ./deploy/.env

echo "starting Postgres…"
compose up -d --build --wait db
echo "migrating…"
compose run --rm --build migrate >/dev/null
echo "starting the API…"
compose up -d --build --wait api
if [ -n "${CRITERIA_DOMAIN:-}" ]; then
  echo "starting Caddy for https://$CRITERIA_DOMAIN …"
  compose --profile https up -d caddy
fi

echo
# shellcheck disable=SC2086
compose exec -T api node dist/admin.js init --org "$org" --owner "$owner" $owners
url=${CRITERIA_PUBLIC_URL:-http://127.0.0.1:${CRITERIA_API_PORT:-3000}}
cat <<EOF

Criteria is running at $url

  UI         $url/ui        (sign in with the token above)
  Settings   $url/ui/settings   members, repositories, tokens

Each developer, once (macOS/Linux; install.ps1 on Windows):

  curl -fsSL https://raw.githubusercontent.com/juanfraherrero/criteria/main/install.sh | CRITERIA_SERVER=$url sh

A browser opens to approve the machine. Analysis needs API keys in deploy/.env
(CRITERIA_ANTHROPIC_API_KEY, CRITERIA_VOYAGE_API_KEY, CRITERIA_GITHUB_TOKEN), then:
  $dc -f deploy/compose.yaml --env-file deploy/.env up -d api
EOF
