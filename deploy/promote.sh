#!/usr/bin/env bash
set -euo pipefail
cd /opt/personal-os
umask 077
exec 9>deploy.lock
flock -n 9 || exit 0
# Fetch artifacts for a planned database cutover without starting services.
stage=
if [[ ${1:-} == --stage ]]; then
 stage=${2:?expected revision required}
 [[ $stage =~ ^[0-9a-f]{40}$ ]]
else
 [[ ! -e pg-hold && -e pg-enabled ]] || exit 0
 grep -q '^OS_DATABASE_URL=postgres' service.env
fi
test -d releases.git || git init --bare -q releases.git
repo=(git --git-dir=releases.git)
export GIT_TERMINAL_PROMPT=0
timeout 75 "${repo[@]}" fetch --no-tags --quiet --depth=1 https://github.com/Xiangrui2026/personal-os.git refs/heads/production
commit=$("${repo[@]}" rev-parse FETCH_HEAD)
export REVISION
REVISION=$("${repo[@]}" show "$commit:revision")
[[ $REVISION =~ ^[0-9a-f]{40}$ ]]
[[ -z $stage || $REVISION == "$stage" ]]
[[ $("${repo[@]}" show "$commit:storage") == postgres-v1 ]]
previous=$(cat current 2>/dev/null || true)
compose=(docker compose -p personal-os)
if [[ -z $stage && $previous == "$REVISION" ]]; then
  if [[ -z $("${compose[@]}" ps -q os) ]]; then
    "${compose[@]}" up --wait --wait-timeout 40 -d --pull never
  fi
  exit 0
fi
install -d -m 0700 -o 65532 -g 65532 pg-runtime
# Only the runtime files go into the container. No checkout or release hook runs on the host.
"${repo[@]}" archive --format=tar "$commit" personal-os web/dist | docker import - "personal-os:$REVISION"
if [[ -n $stage ]]; then
 echo "$commit" > "staged-$REVISION"
 echo "Prepared PostgreSQL release $REVISION"
 exit 0
fi
if ! "${compose[@]}" up --wait --wait-timeout 40 -d --pull never ||
   ! "${compose[@]}" exec -T os /personal-os --check; then
  if [[ $previous =~ ^[0-9a-f]{40}$ && -f pg-releases/$previous ]]; then
    REVISION="$previous" "${compose[@]}" up --wait --wait-timeout 40 -d --pull never
  fi
  exit 1
fi
install -d -m 0700 pg-releases
touch "pg-releases/$REVISION"
old=$(cat previous 2>/dev/null || true)
echo "$previous" > previous
echo "$REVISION" > current.new
mv current.new current
if [[ $old =~ ^[0-9a-f]{40}$ && $old != "$previous" && $old != "$REVISION" ]]; then
  docker image rm "personal-os:$old" || true
fi
echo "Deployed $REVISION"
