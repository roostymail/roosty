#!/bin/sh
# Container hardening check (SEC-16).
#
#   scripts/check-hardening.sh <container>      inspects a running Roosty container
#   scripts/check-hardening.sh --file <compose> checks the roosty service of a compose file
#
# Both must show: read-only root filesystem, every Linux capability dropped,
# no-new-privileges, not privileged and not running as root.
set -eu
fail=0
ok() { printf '  ✓ %s\n' "$1"; }
bad() { printf '  ✗ %s\n' "$1"; fail=1; }
want() { # description, actual, expected
  if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (got: ${2:-nothing}, want: $3)"; fi
}

if [ "${1:-}" = "--file" ]; then
  file=${2:?compose file}
  cfg=$(docker compose -f "$file" config --format json)
  get() { printf '%s' "$cfg" | python3 -c "
import json, sys
s = json.load(sys.stdin)['services']['roosty']
v = s
for k in sys.argv[1].split('.'):
    v = v.get(k) if isinstance(v, dict) else None
print(json.dumps(v, sort_keys=True))" "$1"; }
  echo "Hardening of the roosty service in $file:"
  want "read-only root filesystem" "$(get read_only)" 'true'
  want "all capabilities dropped" "$(get cap_drop)" '["ALL"]'
  want "no capabilities added" "$(get cap_add)" 'null'
  want "no-new-privileges" "$(get security_opt)" '["no-new-privileges:true"]'
  want "not privileged" "$(get privileged)" 'null'
  case "$(get tmpfs)" in *'/tmp'*) ok "/tmp is a tmpfs" ;; *) bad "/tmp is not a tmpfs" ;; esac
  case "$(get user)" in 'null' | '"nonroot"' | '"65532'*) ok "does not override the image user with root" ;; *) bad "user is $(get user)" ;; esac
else
  c=${1:?container name or id}
  i() { docker inspect "$c" --format "$1"; }
  echo "Hardening of container $c:"
  want "read-only root filesystem" "$(i '{{.HostConfig.ReadonlyRootfs}}')" 'true'
  want "all capabilities dropped" "$(i '{{join .HostConfig.CapDrop ","}}')" 'ALL'
  want "no capabilities added" "$(i '{{join .HostConfig.CapAdd ","}}')" ''
  want "no-new-privileges" "$(i '{{join .HostConfig.SecurityOpt ","}}')" 'no-new-privileges:true'
  want "not privileged" "$(i '{{.HostConfig.Privileged}}')" 'false'
  case "$(i '{{.Config.User}}')" in '' | root | 0 | 0:*) bad "runs as root" ;; *) ok "runs as $(i '{{.Config.User}}')" ;; esac
  case "$(i '{{json .HostConfig.Tmpfs}}')" in *'/tmp'*) ok "/tmp is a tmpfs" ;; *) bad "/tmp is not a tmpfs" ;; esac
  if docker exec "$c" /roosty healthcheck >/dev/null 2>&1; then ok "healthy under these limits"; else bad "health check fails"; fi
fi
[ "$fail" -eq 0 ] || { echo "✗ container hardening incomplete"; exit 1; }
echo "✓ container hardened"
