#!/usr/bin/env bash
set -euo pipefail
cd /opt/personal-os
umask 077
file=/opt/maggot-iam/native/config/clients.json
client=personal-os
if [[ ! -e service.env ]]; then
  jq -e --arg c "$client" 'has($c)|not' "$file" >/dev/null
  {
    printf 'OIDC_SECRET=%s\n' "$(openssl rand -hex 32)"
    printf 'OS_MASTER_KEY=%s\n' "$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')"
  } > service.env.new
  mv service.env.new service.env
fi
hash=$(sed -n 's/^OIDC_SECRET=//p' service.env | tr -d '\n' | openssl dgst -sha256 -binary | openssl base64 -A | tr '+/' '-_' | tr -d '=')
entry=$(jq -cn --arg h "$hash" '{secret_hash:$h,redirects:["https://os.shitpool.click/callback"],browser_scopes:["profile"]}')
if jq -e --arg c "$client" 'has($c)' "$file" >/dev/null; then
  jq -e --arg c "$client" --argjson e "$entry" '.[$c]==$e' "$file" >/dev/null
  exit 0
fi
backup=$(mktemp)
trap 'rm -f "$backup"' EXIT
cp -p "$file" "$backup"
jq --arg c "$client" --argjson e "$entry" '.[$c]=$e' "$file" > "$file.os"
chown --reference="$file" "$file.os"
chmod --reference="$file" "$file.os"
cmp -s "$file" "$backup"
mv -f "$file.os" "$file"
container=maggot-native-identity-1
if docker restart --timeout 5 "$container" && curl -fsS --retry 6 --retry-all-errors --retry-delay 2 --max-time 5 'https://iam.shitpool.click/identity/realms/maggot-iam/.well-known/openid-configuration' | jq -e '.issuer=="https://iam.shitpool.click/identity/realms/maggot-iam"' >/dev/null; then
  echo "IAM client registered"
else
  cp -p "$backup" "$file"
  docker restart "$container"
  exit 1
fi
