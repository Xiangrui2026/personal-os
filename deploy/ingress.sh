#!/usr/bin/env bash
set -euo pipefail
proxy=shit-pool-web-1
endpoint=http://127.0.0.1:2019
site=os.shitpool.click
id=personal-os-v1
if ! getent ahostsv4 "$site" >/dev/null; then
  echo "Awaiting DNS for $site"
  exit 0
fi
if ! docker inspect "$proxy" | jq -e '.[0].NetworkSettings.Networks["maggot-iam-ingress"]' >/dev/null; then
  docker network connect --gw-priority -1 maggot-iam-ingress "$proxy"
fi
config=$(docker exec "$proxy" wget -qO- "$endpoint/config/apps/http/servers")
server=$(jq -er '[to_entries[]|select(any(.value.listen[]?;endswith(":443")))|.key]|if length==1 then .[0] else error("TLS server") end' <<<"$config")
if jq -e --arg id "$id" 'any(.. |objects; .["@id"]?==$id)' <<<"$config" >/dev/null;then exit 0;fi
if jq -e --arg site "$site" 'any(..|objects|.host[]?; .==$site)' <<<"$config" >/dev/null; then echo "Existing route" >&2;exit 1;fi
route=$(printf '%s {\n encode gzip\n reverse_proxy personal-os:8065\n}\n' "$site" | docker exec -i "$proxy" caddy adapt --config /dev/stdin --adapter caddyfile | jq -ce --arg id "$id" '.apps.http.servers[].routes[0]|.["@id"]=$id')
pid=$(docker inspect -f '{{.State.Pid}}' "$proxy")
printf '%s' "$route" | nsenter --target "$pid" --net curl -fsS --max-time 10 -X POST -H 'Content-Type: application/json' --data-binary @- "$endpoint/config/apps/http/servers/$server/routes"
