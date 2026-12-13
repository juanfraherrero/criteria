#!/usr/bin/env bash
# Install as the forced command of the GitHub Actions SSH key.
set -euo pipefail

request=${SSH_ORIGINAL_COMMAND:-}
if [[ $request != check && ! $request =~ ^[0-9a-f]{40}$ ]]; then
  echo 'Expected check or a full commit ID.' >&2
  exit 1
fi

app=/opt/criteria
proxy=/opt/criteria-proxy
exec 9<"$app"
flock -w 60 9
IFS= read -r token
exec </dev/null
[[ $token =~ ^[A-Za-z0-9_.-]+$ ]]

# Pin the repository ID so a name change cannot redirect deployments.
# The job token is valid only during this run. Keep it out of files and argv.
github() {
  printf 'Authorization: Bearer %s\n' "$token" |
    curl -qfsSL --proto '=https' --max-time 90 --header @- \
      "https://api.github.com/repositories/1495213896/$1"
}

sha=$(github git/ref/heads/main | jq -er '.object.sha')
if [[ $request != check && $request != "$sha" ]]; then
  echo 'A newer commit is on main. Skipping this run.'
  exit 0
fi
github "actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=$sha&per_page=1" |
  jq -e --arg sha "$sha" '.workflow_runs[0] | .head_sha == $sha and .conclusion == "success"' >/dev/null ||
  { echo "CI has not passed for $sha." >&2; exit 1; }

release=$(mktemp -d)
trap 'rm -rf "$release"' EXIT
cd "$release"
github "tarball/$sha" | tar -xz --strip-components=1
unset token
[[ -w $app/server && -w $app/deploy && -w $proxy/default.conf && -w $proxy/compose.yaml ]]
docker compose --env-file "$app/deploy/.env" -f deploy/compose.yaml config -q
docker compose --env-file "$proxy/.env" -f deploy/criteria/compose.yaml config -q
docker info >/dev/null
echo "Verified main $sha, CI, Docker and both Compose configurations."
if [[ $request == check ]]; then
  echo 'Check only. No deployment.'
  exit 0
fi

bash deploy/apply.sh "$app" "$proxy"
echo "Deployed $sha."
