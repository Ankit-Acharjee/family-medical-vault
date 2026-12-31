#!/usr/bin/env bash
# Usage on a fresh Ubuntu 24.04 VM: sudo FMV_DOMAIN=<site address> bash host-setup.sh
set -euo pipefail
: "${FMV_DOMAIN:?set FMV_DOMAIN}"
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a
for v in v4 v6; do
  echo "iptables-persistent iptables-persistent/autosave_$v boolean true" | debconf-set-selections
done

if [ ! -e /swapfile ] && [ "$(awk '/MemTotal/{print $2}' /proc/meminfo)" -lt 4000000 ]; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
apt-get update
apt-get install -y --no-install-recommends docker.io curl gnupg ca-certificates iptables-persistent
curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key |
  gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt \
  -o /etc/apt/sources.list.d/caddy-stable.list
apt-get update
apt-get install -y caddy

cat > /etc/docker/daemon.json <<'JSON'
{ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "5" } }
JSON
systemctl restart docker

# Oracle's Ubuntu image rejects everything but SSH in iptables.
for port in 80 443; do
  iptables -C INPUT -p tcp --dport "$port" -m conntrack --ctstate NEW -j ACCEPT 2>/dev/null ||
    iptables -I INPUT 5 -p tcp --dport "$port" -m conntrack --ctstate NEW -j ACCEPT
done
netfilter-persistent save

install -d -m 755 /srv/web
install -d -m 700 /etc/fmv
install -d /etc/systemd/system/caddy.service.d
printf '[Service]\nEnvironment=FMV_DOMAIN=%s\nEnvironment=FMV_WEB_ROOT=/srv/web\n' "$FMV_DOMAIN" \
  > /etc/systemd/system/caddy.service.d/fmv.conf
systemctl daemon-reload
