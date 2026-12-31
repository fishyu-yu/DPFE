#!/usr/bin/env bash
# CI only. Start from the running prebuilt container and reuse its isolated volume.
set -euo pipefail
project="${COMPOSE_PROJECT_NAME:-$(docker compose config --format json | python -c 'import json,sys; print(json.load(sys.stdin)["name"])')}"
url="http://127.0.0.1:${PORT:-8010}"
work="$(mktemp -d)"
trap 'rm -f "$work/session" "$work/before" "$work/after"' EXIT
curl -fsS -c "$work/session" -X POST -H 'X-Study: 1' "$url/api/demo" > "$work/user"
check_progress() {
  curl -fsS -b "$work/session" "$url/api/home" | python -c '
import json, sys
home = json.load(sys.stdin)
assert home["user"] == json.load(open(sys.argv[1]))
assert home["state"]["runs"]["math"]["pos"] == 5
assert any(course["id"] == "math" for course in home["courses"])
' "$work/user"
}
check_progress
old=$(docker compose images -q dppffe)
docker tag "$old" "dpfe-rollback:$project"
printf 'services:\n  dppffe:\n    image: dpfe-rollback:%s\n' "$project" > "$work/rollback.yaml"
docker compose exec -T dppffe sha256sum /data/key > "$work/before"
docker compose stop
for name in backend lite; do
  mkdir "$work/$name"
  tar xzf ".build/releases/dpfe-$name.tar.gz" -C "$work/$name"
done
(
  cd "$work/backend"
  docker compose -p "$project" up --build --wait --force-recreate
  docker compose -p "$project" exec -T dppffe test ! -d /app/dist
  curl -fsS "$url/api/health"
  curl -fsS "$url/api/home" | python -c 'import json,sys; assert json.load(sys.stdin)["ai"]["limit"] == 17'
  check_progress
  docker compose -p "$project" stop
  export WEB_FRONTEND_ORIGIN=https://web.dpfe.test ALLOW_GUEST=1
  split=(docker compose -p "$project" -f compose.yaml -f deploy/compose.edgeone.yaml)
  "${split[@]}" up --build --wait --force-recreate
  "${split[@]}" exec -T dppffe test ! -d /app/dist
  test "$(curl -sS -o /dev/null -w '%{redirect_url}' "$url/")" = "$WEB_FRONTEND_ORIGIN/"
  curl -fsS -X OPTIONS "$url/api/auth/login" -H "Origin: $WEB_FRONTEND_ORIGIN" \
      -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: content-type,x-study' \
      -D - -o /dev/null | grep -iF "access-control-allow-origin: $WEB_FRONTEND_ORIGIN"
  check_progress
  "${split[@]}" stop
)
(
  cd "$work/lite"
  docker compose -p "$project" up --build --wait --force-recreate
  curl -fsS "$url/" | grep -q DPFE
  check_progress
  docker compose -p "$project" stop
)
docker compose -p "$project" -f compose.yaml -f "$work/rollback.yaml" up --no-build --wait --force-recreate
docker compose exec -T dppffe sha256sum /data/key > "$work/after"
cmp "$work/before" "$work/after"
curl -fsS "$url/api/home" | python -c 'import json,sys; assert json.load(sys.stdin)["ai"]["limit"] == 17'
check_progress
