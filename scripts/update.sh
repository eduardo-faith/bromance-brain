#!/usr/bin/env bash
# Im Container als 'update' aufrufbar. Aktualisiert Debian-Pakete UND die App.
# flock verhindert, dass zwei Läufe sich überschneiden.
set -euo pipefail

exec 9>/tmp/bromance-chat-update.lock
flock -n 9 || { echo "Update läuft bereits." >&2; exit 1; }

APP_DIR="/opt/bromance-chat"

echo ">>> Debian-Pakete aktualisieren…"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get -y -qq full-upgrade
apt-get -y -qq autoremove

if [ ! -d "$APP_DIR/.git" ]; then
  echo "Keine App-Installation unter $APP_DIR gefunden." >&2
  exit 1
fi

echo ">>> App aktualisieren…"
CURRENT="$(git -C "$APP_DIR" rev-parse --short HEAD 2>/dev/null || echo '?')"
git -C "$APP_DIR" fetch --quiet origin
# Hart auf origin/main – robust gegen lokale Drifts an getrackten Dateien.
git -C "$APP_DIR" reset --hard --quiet origin/main
NEW="$(git -C "$APP_DIR" rev-parse --short HEAD)"

if [ "$CURRENT" = "$NEW" ]; then
  echo ">>> App bereits aktuell ($CURRENT)."
else
  echo ">>> App-Update: $CURRENT -> $NEW"
fi

echo ">>> Abhängigkeiten installieren & neu bauen…"
cd "$APP_DIR"
corepack enable
pnpm install --frozen-lockfile
NODE_OPTIONS="--max-old-space-size=2048" pnpm build
chown -R bromance:bromance "$APP_DIR"

systemctl restart bromance-chat
echo ">>> Dienst neu gestartet."
systemctl --no-pager --lines=0 status bromance-chat | head -3 || true
