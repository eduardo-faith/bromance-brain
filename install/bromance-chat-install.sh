#!/usr/bin/env bash
# Läuft INNERHALB des Debian-LXC. Installiert/aktualisiert die Bromance-Chat-App.
set -euo pipefail

REPO="${REPO:-https://github.com/eduardo-faith/bromance-brain.git}"
APP_DIR="/opt/bromance-chat"
DATA_DIR="/srv/bromance-chat"
ENV_FILE="/etc/bromance-chat.env"
SERVICE_FILE="/etc/systemd/system/bromance-chat.service"
NODE_MAJOR="24"            # node:sqlite ist ab Node 24 ohne Flag verfügbar
PORT="${PORT:-3000}"

echo ">>> Pakete installieren…"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq git curl ca-certificates >/dev/null

# Node.js systemweit über NodeSource (liegt dann unter /usr/bin/node).
if ! command -v node >/dev/null 2>&1 || [ "$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -lt "$NODE_MAJOR" ]; then
  echo ">>> Node.js ${NODE_MAJOR}.x installieren…"
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
# pnpm über das mit Node gelieferte corepack.
corepack enable
corepack prepare pnpm@latest --activate >/dev/null 2>&1 || true

id -u bromance &>/dev/null || useradd --system --home "$APP_DIR" --shell /usr/sbin/nologin bromance

echo ">>> Quellcode holen…"
git config --system --add safe.directory "$APP_DIR"
if [ -d "$APP_DIR/.git" ]; then
  # Deployment-Checkout exakt auf origin bringen – robust gegen lokale Drifts
  # an getrackten Dateien (z.B. von pnpm angefasste Konfig).
  git -C "$APP_DIR" fetch origin
  git -C "$APP_DIR" reset --hard origin/main
else
  git clone --depth 1 "$REPO" "$APP_DIR"
fi

echo ">>> Abhängigkeiten installieren & App bauen…"
cd "$APP_DIR"
# Keine Dependency-Build-Skripte nötig; das harte Abbrechen ist via
# strictDepBuilds:false in pnpm-workspace.yaml deaktiviert.
pnpm install --frozen-lockfile
# Node-Heap anheben – das Nitro-Bundling ist speicherhungrig; unter dem knappen
# Container-RAM dimensioniert Node den Heap sonst zu niedrig (OOM). Container
# braucht dafür >=2 GB RAM (+Swap); zur Laufzeit genügt viel weniger.
NODE_OPTIONS="--max-old-space-size=2048" pnpm build

mkdir -p "$DATA_DIR"
chown -R bromance:bromance "$DATA_DIR" "$APP_DIR"

if [ ! -f "$ENV_FILE" ]; then
  # Webhook-URL nicht im Repo hinterlegt – per Env vorgeben oder abfragen.
  WEBHOOK_URL="${NUXT_N8N_CHAT_WEBHOOK_URL:-}"
  if [ -z "$WEBHOOK_URL" ]; then
    read -rp "n8n Chat-Webhook-URL (z.B. https://n8n.example.com/webhook/<id>/chat): " WEBHOOK_URL
  fi
  cat > "$ENV_FILE" <<EOF
# n8n Chat-Webhook (POST { sessionId, action: "sendMessage", chatInput })
NUXT_N8N_CHAT_WEBHOOK_URL=$WEBHOOK_URL
# Persistenter SQLite-Store (überlebt Dienst-/Container-Neustarts)
NUXT_DB_PATH=$DATA_DIR/chat.db
HOST=0.0.0.0
PORT=$PORT
NODE_ENV=production
EOF
  chmod 640 "$ENV_FILE"
  chown root:bromance "$ENV_FILE"
  echo ">>> $ENV_FILE angelegt."
else
  echo ">>> $ENV_FILE existiert bereits – unverändert."
fi

if ! grep -q '^NUXT_UPDATE_WEBHOOK_SECRET=' "$ENV_FILE"; then
  WEBHOOK_SECRET="$(openssl rand -hex 32)"
  echo "NUXT_UPDATE_WEBHOOK_SECRET=$WEBHOOK_SECRET" >> "$ENV_FILE"
  echo ">>> Update-Webhook-Secret erzeugt (für Release-Argus o.ä., POST /api/system/update):"
  echo "    $WEBHOOK_SECRET"
fi
UPDATE_LOG_FILE="/var/log/bromance-chat-update.log"
touch "$UPDATE_LOG_FILE"
chown bromance:bromance "$UPDATE_LOG_FILE"
grep -q '^NUXT_UPDATE_LOG_FILE=' "$ENV_FILE" || echo "NUXT_UPDATE_LOG_FILE=$UPDATE_LOG_FILE" >> "$ENV_FILE"

install -m 0755 "$APP_DIR/scripts/update.sh" /usr/local/bin/update

install -m 0440 /dev/stdin /etc/sudoers.d/bromance-update <<'EOF'
bromance ALL=(root) NOPASSWD: /usr/local/bin/update
EOF
visudo -cf /etc/sudoers.d/bromance-update >/dev/null

echo ">>> systemd-Dienst einrichten…"
cat > "$SERVICE_FILE" <<EOF
[Unit]
Description=Bromance Daddys Chat (Nuxt + n8n)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=bromance
EnvironmentFile=$ENV_FILE
WorkingDirectory=$APP_DIR
ExecStart=/usr/bin/node $APP_DIR/.output/server/index.mjs
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable bromance-chat
systemctl restart bromance-chat

IP="$(hostname -I | awk '{print $1}')"
echo
echo "============================================================"
echo " Bromance Chat läuft:  http://${IP}:${PORT}"
echo " Update im Container:  update"
echo " Reverse Proxy (NPM/Traefik) auf  ${IP}:${PORT}  zeigen lassen"
echo " und bromance-brain.mesch.tech davor hängen."
echo "============================================================"
