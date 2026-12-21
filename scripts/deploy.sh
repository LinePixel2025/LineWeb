#!/usr/bin/env bash
# Remote worker for scripts/deploy-low-memory.ps1. Keep this file ASCII for Windows PowerShell.
set -euo pipefail
umask 077
app=/opt/lineweb
service=lineweb-server-1
base=node:22-alpine
origin=http://127.0.0.1:18780
mode=${1:-check}
cd "$app"

fail() { echo "$*" >&2; exit 1; }
guard() {
    local available swap pressure
    available=$(awk '/^MemAvailable:/ {print int($2/1024)}' /proc/meminfo)
    swap=$(awk '/^SwapFree:/ {print int($2/1024)}' /proc/meminfo)
    pressure=$(awk '/^full / {split($2,a,"=");print a[2]}' /proc/pressure/memory)
    echo "Available: ${available} MiB; swap free: ${swap} MiB; PSI full avg10: $pressure%"
    (( available >= 512 && swap >= 512 )) || fail "Insufficient headroom"
    awk -v p="$pressure" 'BEGIN {exit !(p != "" && p < 2)}' || fail "Memory pressure too high"
    [[ $(awk '/^oom_kill / {print $2}' /proc/vmstat) == "$oom" ]] || fail "New OOM event"
}
health() {
    curl -fsS --max-time 8 "$1/api/health" |
        python3 -c 'import json,sys; h=json.load(sys.stdin);sys.exit(h.get("status")!="ok" or h.get("db")!="connected")'
}
up() {
    docker compose --project-directory "$app" -p lineweb -f "$1" up -d --no-build --no-deps --pull never --wait --wait-timeout 100 server
}
oom=$(awk '/^oom_kill / {print $2}' /proc/vmstat)
exec 9<"$app"
flock -n 9 || fail "Another LineWeb release is running"
guard
systemctl is-active --quiet earlyoom || fail "earlyoom inactive"
git diff --quiet HEAD || fail "Production checkout has tracked changes"
docker image inspect "$base" >/dev/null
docker compose config -q
[[ $(docker compose config --images) == lineweb-server ]] || fail "Unexpected Compose project"
[[ $(docker inspect -f '{{.HostConfig.Memory}}' "$service") == 536870912 ]] || fail "Unexpected memory limit"
docker exec "$service" test -f /var/lib/lineweb/.db-initialized
health "$origin"
old=$(docker inspect -f '{{.Image}}' "$service")
[[ $(docker image inspect -f '{{.Id}}' lineweb-server:latest) == "$old" ]] || fail "Image tag drift"
echo "Current image $old"
if [[ $mode == check ]]; then exit 0; fi
[[ $mode == publish && $# == 5 ]] || fail "Use the PowerShell launcher"
rev=$2 stage=$3 digest=$4 index=$5
[[ $rev =~ ^[a-f0-9]{40}$ && $digest =~ ^[a-f0-9]{64}$ && $index =~ ^[a-f0-9]{64}$ ]] || fail "Invalid digest"
[[ $stage =~ ^/root/lineweb-stage\.[a-zA-Z0-9]{8}$ && $(realpath -e "$stage") == "$stage" ]] || fail "Invalid stage"
printf '%s  %s\n' "$digest" "$stage/client.tar.gz" | sha256sum -c -
(( $(df -Pm "$stage" | awk 'NR==2{print $4}') >= 3072 )) || fail "Need 3 GiB free disk"
git fetch deploy master
[[ $(git rev-parse FETCH_HEAD) == "$rev" ]] || fail "Remote revision changed"
git merge-base --is-ancestor HEAD "$rev" || fail "Not a fast-forward"
git diff --quiet -I '^[[:space:]]*#' HEAD "$rev" -- docker-compose.yml &&
git diff --quiet HEAD "$rev" -- server/prisma/schema.prisma server/scripts/docker-entrypoint.sh ||
    fail "Schema, Compose or entrypoint changed: review separately"
build="$stage/build"
mkdir "$build" "$build/client-dist"
cleanup() {
    # The staging directory was created by mktemp, never target the live checkout.
    if [[ $(realpath -e "$stage") == "$stage" && $build == "$stage/build" ]]; then
        rm -rf --one-file-system -- "$build"
        rm -f -- "$stage/client.tar.gz"
    fi
}
trap cleanup EXIT
git show "$rev:Dockerfile.low-memory" > "$build/Dockerfile"
git archive "$rev" server | tar -xf - -C "$build"
tar -xzf "$stage/client.tar.gz" -C "$build/client-dist"
printf '%s  %s\n' "$index" "$build/client-dist/index.html" | sha256sum -c -
limits=(--rm --memory=288m --memory-swap=480m --cpus=0.75 --pids-limit=96)
guard
# Only reuse immutable production dependencies with identical inputs and base layers.
same_base() {
    docker image inspect --format '{{json .RootFS.Layers}}' "$base" "$old" |
        python3 -c 'import json,sys; base,old=map(json.loads,sys.stdin);sys.exit(not base or base!=old[:len(base)])'
}
if same_base && docker run "${limits[@]}" --network none --entrypoint sh \
    -v "$build/server:/candidate:ro" "$old" -ec '
    for f in package.json package-lock.json .npmrc; do cmp "$f" "/candidate/$f" || exit 1; done
    test -x node_modules/.bin/prisma && test -x node_modules/.bin/tsx'; then
    echo "Reusing dependencies from verified production image $old"
    docker run "${limits[@]}" --network none --entrypoint sh \
        -v "$build/server:/candidate" "$old" -ec 'cp -a node_modules /candidate/'
else
    docker run "${limits[@]}" -v "$build/server:/app/server" -w /app/server \
        -e NODE_OPTIONS=--max-old-space-size=180 -e PRISMA_SKIP_POSTINSTALL_GENERATE=true "$base" sh -ec '
    npm ci --omit=dev --no-audit --no-fund --maxsockets=4 --fetch-retries=1 --fetch-timeout=60000
    cp node_modules/@prisma/engines/libquery_engine-linux-musl-*.so.node node_modules/prisma/
    '
fi
guard
docker run "${limits[@]}" --network none -v "$build/server:/app/server" -w /app/server "$base" sh -ec '
    sed "s/provider = \"sqlite\"/provider = \"postgresql\"/" prisma/schema.prisma > prisma/schema.pg.prisma
    node_modules/.bin/prisma generate --schema=prisma/schema.pg.prisma
    node -e "require(\"sharp\");require(\"@prisma/client\")"
    '
# Reuse Bash only when the running and build environments match.
[[ $(docker exec "$service" cat /etc/alpine-release) == "$(docker run "${limits[@]}" --network none "$base" cat /etc/alpine-release)" ]] ||
    fail "Alpine version mismatch"
mkdir -p "$build/runtime/bin" "$build/runtime/usr/lib"
for lib in /bin/bash /usr/lib/libreadline.so.8 /usr/lib/libncursesw.so.6; do
    docker cp -L "$service:$lib" "$build/runtime$lib"
done
guard
image="lineweb-server:${rev:0:12}-${stage##*.}"
docker build --network=none --pull=false --label "org.opencontainers.image.revision=$rev" -t "$image" "$build"
docker run "${limits[@]}" --network none --entrypoint /bin/bash "$image" -ec '
    test -x /usr/local/bin/docker-entrypoint.sh
    bash -n /usr/local/bin/docker-entrypoint.sh
    test -f /app/client/dist/index.html
    test -x node_modules/.bin/tsx
    node -e "require(\"sharp\");require(\"@prisma/client\")"
    '
guard
[[ $(docker inspect -f '{{.Image}}' "$service") == "$old" ]] || fail "Running image changed"
rollback="lineweb-server:rollback-${stage##*.}"
docker tag "$old" "$rollback"
cp docker-compose.yml "$stage/rollback.yml"
echo "Rollback image $rollback; Compose file $stage/rollback.yml"
restore() {
    local rc=$?
    trap - EXIT HUP INT TERM
    echo "Release failed, restoring $rollback" >&2
    docker tag "$rollback" lineweb-server:latest
    up "$stage/rollback.yml"
    health "$origin"
    echo "Previous release restored" >&2
    cleanup
    exit "$rc"
}
trap restore EXIT
trap 'exit 1' HUP INT TERM
docker tag "$image" lineweb-server:latest
up "$app/docker-compose.yml"
[[ $(docker inspect -f '{{.Image}}' "$service") == "$(docker image inspect -f '{{.Id}}' "$image")" ]]
health "$origin"
health https://120.24.223.65
[[ $(curl -fsS --max-time 8 "$origin/" | sha256sum | cut -d' ' -f1) == "$index" ]]
curl -fsS --max-time 8 "$origin/api/features" |
    python3 -c 'import json,sys;sys.exit(set(json.load(sys.stdin)["features"])!=set("posts comments pages aiAssistant webProxy calculator oauthApps registration".split()))'
guard
git merge --ff-only "$rev"
trap - HUP INT TERM
trap cleanup EXIT
echo "Published $rev"
