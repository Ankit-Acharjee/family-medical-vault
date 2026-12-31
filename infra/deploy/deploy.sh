#!/usr/bin/env bash
# Usage: infra/deploy/deploy.sh ubuntu@<vm-ip>  (secrets live in /etc/fmv/api.env on the VM)
set -euo pipefail
target="${1:?usage: deploy.sh <ssh-target>}"
ssh_opts=(-i "${FMV_SSH_KEY:-$HOME/.ssh/fmv_oracle}" -o StrictHostKeyChecking=accept-new)
cd "$(git rev-parse --show-toplevel)"
[ -z "$(git status --porcelain)" ] || { echo 'commit or stash changes first' >&2; exit 1; }
rev="$(git rev-parse --short HEAD)"

ssh "${ssh_opts[@]}" "$target" 'sudo test -s /etc/fmv/api.env' ||
  { echo 'create /etc/fmv/api.env on the VM first (mode 600, KEY=value, no quotes)' >&2; exit 1; }
pnpm --filter @fmv/web build
git archive --format=tar HEAD | ssh "${ssh_opts[@]}" "$target" \
  "rm -rf ~/fmv-src && mkdir ~/fmv-src && tar -x -C ~/fmv-src"
COPYFILE_DISABLE=1 tar --no-xattrs --no-mac-metadata -C apps/web/dist -cf - . |
  ssh "${ssh_opts[@]}" "$target" "rm -rf ~/fmv-web && mkdir ~/fmv-web && tar -x -C ~/fmv-web"

ssh "${ssh_opts[@]}" "$target" sudo bash -s "$rev" <<'REMOTE'
set -euo pipefail
rev="$1"
home="$(getent passwd "${SUDO_USER:-ubuntu}" | cut -d: -f6)"
docker build -q -t "fmv-api:$rev" -f "$home/fmv-src/apps/server/Dockerfile" "$home/fmv-src"

mem="$(awk '/MemTotal/{print ($2 < 2000000) ? "640m" : "1g"}' /proc/meminfo)"
start() {
  docker run -d --name fmv-api --restart unless-stopped --read-only --tmpfs /tmp \
    --memory "$mem" -p 127.0.0.1:3000:3000 --env-file /etc/fmv/api.env "$1" >/dev/null
}
healthy() {
  for _ in $(seq 45); do
    [ "$(docker inspect -f '{{.State.Health.Status}}' fmv-api 2>/dev/null)" = healthy ] && return 0
    sleep 2
  done
  return 1
}
prev="$(docker inspect -f '{{.Config.Image}}' fmv-api 2>/dev/null || true)"
docker stop -t 30 fmv-api >/dev/null 2>&1 || true
docker rm fmv-api >/dev/null 2>&1 || true
start "fmv-api:$rev"
if ! healthy; then
  docker logs --tail 40 fmv-api >&2 || true
  docker rm -f fmv-api >/dev/null
  [ -n "$prev" ] && start "$prev" && healthy && echo "rolled back to $prev" >&2
  exit 1
fi

rm -rf /srv/web.new /srv/web.old
cp -a "$home/fmv-web" /srv/web.new
if [ -d /srv/web ]; then mv /srv/web /srv/web.old; fi
mv /srv/web.new /srv/web
install -m 644 "$home/fmv-src/infra/deploy/Caddyfile" /etc/caddy/Caddyfile
systemctl reload-or-restart caddy

docker images fmv-api --format '{{.Repository}}:{{.Tag}}' |
  grep -vx -e "fmv-api:$rev" -e "${prev:-none}" | xargs -r docker rmi >/dev/null || true
docker builder prune -f --filter until=168h >/dev/null
echo "deployed $rev"
REMOTE
