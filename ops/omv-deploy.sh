#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
ROOT="$DEPLOY_ROOT"
PROJECT="$DEPLOY_PROJECT"
STATE="$DEPLOY_STATE_DIR"
REPO=https://github.com/konnai36/ishibashi.git
mkdir -p "$STATE"
exec 9>"$STATE/lock"
flock -n 9 || exit 0
cd "$ROOT"
g(){ git -c safe.directory="$ROOT" -C "$ROOT" "$@"; }
dc(){ docker compose --env-file "$ROOT/.env" -f "$ROOT/compose.yml" -p "$PROJECT" "$@"; }
say(){ printf '%s %s\n' "$(date -Is)" "$*"; }
die(){ say "STOP: $*"; exit 1; }
[[ -f .env && -f compose.yml ]] || die 'Missing .env or compose.yml'
[[ "$(g branch --show-current)" == main ]] || die 'Expected main branch'
[[ -z "$(g status --porcelain --untracked-files=no)" ]] || die 'Tracked local changes; review manually'
remote=$(g remote get-url origin)
[[ "$remote" == "$REPO" || "$remote" == https://github.com/konnai36/ishibashi || "$remote" == git@github.com:konnai36/ishibashi.git ]] || die 'Unexpected remote'
head=$(g rev-parse HEAD)
g fetch --no-tags "$REPO" refs/heads/main
target=$(g rev-parse FETCH_HEAD)
g merge-base --is-ancestor "$head" "$target" || die 'Non-fast-forward; review manually'
if [[ -f "$STATE/deployed" && "$(cat "$STATE/deployed")" == "$target" ]]; then exit 0; fi
if [[ -f "$STATE/failed" && "$(cat "$STATE/failed")" == "$target" ]]; then say 'Previous deployment failed; waiting for new commit or manual retry'; exit 0; fi
baseline=$head
if [[ -f "$STATE/deployed" ]]; then baseline=$(cat "$STATE/deployed"); fi
g diff --quiet "$baseline" "$target" -- compose.yml || die 'Production compose changed: manual review/deploy required'
if ! python3 - "$target" <<'PY'
import json,sys,urllib.request
sha=sys.argv[1]
url="https://api.github.com/repos/konnai36/ishibashi/actions/workflows/test.yml/runs?branch=main&event=push&head_sha="+sha+"&per_page=20"
try:
    req=urllib.request.Request(url,headers={"Accept":"application/vnd.github+json","User-Agent":"ishibashi-omv-deploy"})
    with urllib.request.urlopen(req,timeout=20) as res: runs=json.load(res)["workflow_runs"]
    runs=[r for r in runs if r["head_sha"]==sha and r["head_branch"]=="main" and r["event"]=="push"]
    if not runs or runs[0]["status"]!="completed" or runs[0]["conclusion"]!="success":
        print("CI has not passed for "+sha, file=sys.stderr);sys.exit(1)
except Exception as exc:
    print("CI query failed: "+str(exc),file=sys.stderr);sys.exit(1)
PY
then say 'No deploy: CI gate not satisfied'; exit 0; fi
cid=$(dc ps -q app)
[[ -n "$cid" && "$cid" != *$'\n'* ]] || die 'Expected one running existing production app; check project name'
[[ "$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$cid")" == "$ROOT" ]] || die 'Compose working directory mismatch'
[[ "$(docker inspect -f '{{.State.Running}}' "$cid")" == true ]] || die 'Production not running'
old_image=$(docker inspect -f '{{.Image}}' "$cid")
image=$(dc config --images)
[[ -n "$image" && "$image" != *$'\n'* ]] || die 'Expected one compose image'
backup="ishibashi-rollback:$PROJECT"
docker image tag "$old_image" "$backup"
if [[ "$head" != "$target" ]]; then g merge --ff-only "$target"; fi
healthy(){
  local id status
  for ((i=0;i<30;i++)); do
    id=$(dc ps -q app || true)
    if [[ -n "$id" ]]; then
      status=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id" 2>/dev/null || true)
      [[ "$status" == healthy ]] && return 0
    fi
    sleep 3
  done
  return 1
}
# Schema changes require separate review. Image rollback does not revert DB writes.
say "Building $target"
if ! dc build app; then printf '%s\n' "$target" > "$STATE/failed"; die 'Build failed; existing container left running'; fi
say 'Replacing app container'
if dc up -d --no-deps --no-build app && healthy; then
  printf '%s\n' "$target" > "$STATE/deployed"
  rm -f "$STATE/failed"
  say "DEPLOYED $target"
else
  printf '%s\n' "$target" > "$STATE/failed"
  say 'New release unhealthy; restoring prior image'
  docker image tag "$backup" "$image"
  if dc up -d --no-deps --no-build --force-recreate app && healthy; then
    say 'Previous image restored; source checkout remains at new revision'
  else
    say 'Rollback health check failed; operator intervention required'
  fi
  exit 1
fi
