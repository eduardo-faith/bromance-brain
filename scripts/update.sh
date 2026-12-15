#!/usr/bin/env bash
# Im Container als 'update' aufrufbar. Aktualisiert Debian-Pakete UND die App.
# flock verhindert, dass zwei Läufe sich überschneiden.
set -euo pipefail

exec 9>/tmp/bromance-chat-update.lock
flock -n 9 || { echo "Update läuft bereits." >&2; exit 1; }

APP_DIR="/opt/bromance-chat"
ENV_FILE="/etc/bromance-chat.env"

install -m 0440 /dev/stdin /etc/sudoers.d/bromance-update <<'EOF'
bromance ALL=(root) NOPASSWD: /usr/local/bin/update
EOF
visudo -cf /etc/sudoers.d/bromance-update >/dev/null

if [ -f "$ENV_FILE" ] && ! grep -q '^NUXT_UPDATE_WEBHOOK_SECRET=' "$ENV_FILE"; then
  WEBHOOK_SECRET="$(openssl rand -hex 32)"
  echo "NUXT_UPDATE_WEBHOOK_SECRET=$WEBHOOK_SECRET" >> "$ENV_FILE"
  echo ">>> Update-Webhook-Secret erzeugt (für Release-Argus o.ä., POST /api/system/update):"
  echo "    $WEBHOOK_SECRET"
fi
UPDATE_LOG_FILE="/var/log/bromance-chat-update.log"
touch "$UPDATE_LOG_FILE"
chown bromance:bromance "$UPDATE_LOG_FILE"
if [ -f "$ENV_FILE" ] && ! grep -q '^NUXT_UPDATE_LOG_FILE=' "$ENV_FILE"; then
  echo "NUXT_UPDATE_LOG_FILE=$UPDATE_LOG_FILE" >> "$ENV_FILE"
fi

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

# Sich selbst aus der frisch gezogenen Fassung neu installieren – sonst bleibt
# /usr/local/bin/update auf dem Stand des allerersten Installs stehen, egal
# wie oft 'update' danach läuft (dieses Skript aktualisiert nur die App, nie
# sich selbst, wenn man das nicht hier ausdrücklich tut).
install -m 0755 "$APP_DIR/scripts/update.sh" /usr/local/bin/update

echo ">>> Abhängigkeiten installieren & neu bauen…"
cd "$APP_DIR"
corepack enable
pnpm install --frozen-lockfile
NODE_OPTIONS="--max-old-space-size=2048" pnpm build
chown -R bromance:bromance "$APP_DIR"

systemctl restart bromance-chat
echo ">>> Dienst neu gestartet."
systemctl --no-pager --lines=0 status bromance-chat | head -3 || true
