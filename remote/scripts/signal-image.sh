#!/bin/sh
set -eu

image=openbot-remote-remote-api
report_image=openbot-remote-capacity-report
releases=/opt/openbot/releases

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

[ "$#" -ge 2 ] || fail "Usage: signal-image.sh <tag> <build home> [<home>...]"
tag="$1"
build_home="$2"
shift 2

commit="$(git rev-parse --verify --quiet "$tag^{commit}")" || fail "$tag is not a commit in this repository."
git show-ref --verify --quiet "refs/tags/$tag" || fail "$tag is not a tag. Deploy only a release tag."
release="$releases/$commit"

keep_running_image='
running=""
for service in remote-api remote-api-blue remote-api-green; do
  id="$(docker ps -q --filter label=com.docker.compose.project=openbot-remote --filter "label=com.docker.compose.service=$service")"
  [ -z "$id" ] && continue
  [ -z "$running" ] || { echo "more than one Signal process runs: finish the handoff first" >&2; exit 1; }
  running="$id"
done
[ -n "$running" ] || { echo "no running Signal"; exit 0; }
if docker image inspect "openbot-remote-api:before-$1" >/dev/null 2>&1; then
  echo "openbot-remote-api:before-$1 exists, kept"
else
  docker image tag "$(docker inspect "$running" --format "{{.Image}}")" "openbot-remote-api:before-$1"
  echo "tagged openbot-remote-api:before-$1"
fi'

describe_image='
raw="$(docker image inspect '"$image"' --format "{{json .Os}} {{json .Architecture}} {{json .RootFS.Layers}} {{json .Config.Env}} {{json .Config.Entrypoint}} {{json .Config.Cmd}} {{json .Config.WorkingDir}} {{json .Config.User}} {{json .Config.StopSignal}} {{json .Config.ExposedPorts}} {{json .Config.Healthcheck}}")"
[ -n "$raw" ]
content="$(printf "%s\n" "$raw" | sha256sum | cut -d" " -f1)"
env_lines="$(docker image inspect '"$image"' --format "{{range .Config.Env}}{{println .}}{{end}}")"
source_commit="$(printf "%s\n" "$env_lines" | sed -n "s/^OPENBOT_SOURCE_COMMIT=//p")"
printf "%s %s\n" "$content" "$source_commit"'

architecture="$(ssh "$build_home" uname -m)"
for home in "$@"; do
  [ "$(ssh "$home" uname -m)" = "$architecture" ] || fail "$home is not $architecture like $build_home. Nothing changed."
done
ssh "$build_home" "test -d '$release/remote'" || fail "Stage $commit in $release on $build_home first. Nothing changed."

for home in "$build_home" "$@"; do
  kept="$(printf '%s\n' "$keep_running_image" | ssh "$home" sh -es "$tag")" ||
    fail "$home: the running image was not kept as openbot-remote-api:before-$tag. Nothing was built or loaded."
  printf '%s: %s\n' "$home" "$kept"
done

printf 'Build on %s\n' "$build_home"
ssh "$build_home" "cd '$release' && remote/bin/dotenvx run --overload -f remote/.env.production -fk remote/.env.keys -- \
  docker compose -p openbot-remote -f remote/compose.yaml build --build-arg OPENBOT_SOURCE_COMMIT=$commit remote-api"

expected="$(printf '%s\n' "$describe_image" | ssh "$build_home" sh -eu)"
[ "${expected#* }" = "$commit" ] || fail "The image on $build_home has OPENBOT_SOURCE_COMMIT ${expected#* }, not $commit."
ssh "$build_home" "docker image tag $image $report_image"
printf '%s: content %s commit %s\n' "$build_home" "${expected% *}" "$commit"

for home in "$@"; do
  ssh "$build_home" "docker save $image | gzip -1" | ssh "$home" "gunzip | docker load >/dev/null"
  loaded="$(printf '%s\n' "$describe_image" | ssh "$home" sh -eu)"
  [ "$loaded" = "$expected" ] || fail "$home has content ${loaded% *} commit ${loaded#* }, not the image of $build_home. Do not deploy $home."
  ssh "$home" "docker image tag $image $report_image"
  printf '%s: content %s commit %s\n' "$home" "${loaded% *}" "$commit"
done
printf 'Each home has the same image. No running container changed.\n'
