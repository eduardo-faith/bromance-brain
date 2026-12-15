# Bromance Brain

Selbst gehostete **Chat-Website für den Bromance-Daddys-Transkript-Chat**.
Frage stellen → der n8n-Workflow *„Bromance Daddys - Chat"* sucht in den
indexierten Folgen (Qdrant) und antwortet nur auf Basis der Transkripte →
Antwort mit **Quellen-Badges** (zitierte Folgen + Zeitstempel).

Nuxt 4 + Nuxt UI, mit **persistentem Gesprächsverlauf** (mehrere Unterhaltungen,
einzeln löschbar) in einer SQLite-Datei. Gedacht für einen **Debian-13-LXC auf
Proxmox**, hinter einem Reverse Proxy unter einer eigenen Subdomain.

## Architektur

```
Browser ──> Nuxt (Nitro node-server, LXC) ──> n8n Chat-Webhook ──> Qdrant + LLM
                     │
                     └─ SQLite: Unterhaltungen + Nachrichten + Quellen
```

- Der Nitro-Server proxyt jede Frage an den n8n-Webhook, parst Antwort **und**
  die deterministische Quellen-Fußzeile und speichert beides.
- Kein Login (öffentlich) — hinter der Subdomain erreichbar.
- Backend-Details und Entscheidungen: siehe [`PLAN.md`](./PLAN.md).

## Installation

### 1. Debian-13-LXC anlegen (Proxmox VE Community Scripts)

Lege dir auf dem Proxmox-Host einen **Debian-13**-LXC an, z. B. mit den
[Proxmox VE Community Scripts](https://community-scripts.github.io/ProxmoxVE/)
(Kategorie *Operating System* → **Debian**; beim Erstellen Debian 13 wählen).
Empfehlung: 2 vCPU, **2 GB RAM + 2 GB Swap**, 6 GB Disk. Der **Build** (Nitro-
Bundling) ist speicherhungrig und braucht die 2 GB; **zur Laufzeit** genügt der
Node-Prozess mit ~256 MB. Zu wenig RAM → `JavaScript heap out of memory` beim
`pnpm build`.

> Speicher nachträglich erhöhen (auf dem **Proxmox-Host**, `<CTID>` = Container-ID):
> ```bash
> pct set <CTID> -memory 2048 -swap 2048
> pct reboot <CTID>
> ```

### 2. App im Container installieren

In der Konsole/SSH des LXC als `root`:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/eduardo-faith/bromance-brain/main/install/bromance-chat-install.sh)"
```

Das Skript installiert Node.js 24, holt den Quellcode, baut die App, **fragt die
n8n-Chat-Webhook-URL ab** (oder nimm sie vorab aus `NUXT_N8N_CHAT_WEBHOOK_URL`),
legt `/etc/bromance-chat.env` an, richtet den systemd-Dienst `bromance-chat` ein
und zeigt am Ende die URL `http://<container-ip>:3000`.

> Die Webhook-URL ist bewusst **nicht** im Repo hinterlegt (der Webhook ist
> ohne Auth erreichbar). Sie lebt nur serverseitig in `/etc/bromance-chat.env`.

### 3. Reverse Proxy / Subdomain

Es ist **kein** Proxy im Repo konfiguriert. Hänge die App in deinen Reverse Proxy
(Nginx Proxy Manager, Traefik, …) und leite die Subdomain auf den Container-Port:

```
bromance-brain.mesch.tech  ─>  http://<container-ip>:3000
```

TLS übernimmt der Proxy (Let's Encrypt). Die App selbst hat keine
Authentifizierung — wer die URL kennt, kann chatten.

## Aktualisieren

Im Container einfach:

```bash
update
```

Das aktualisiert **Debian-Pakete und die App**, installiert Abhängigkeiten neu,
baut die App und startet den Dienst neu. Vom Host aus: `pct exec <CTID> -- update`.

### Release-Argus: Versions-Erkennung + Update-Webhook

[Release-Argus](https://release-argus.io) kann die laufende Version mit der im
Repo überwachen und bei einer neuen `VERSION` automatisch das Update anstoßen.
Vollständiger Service-Block (Secret und `<container-ip>` ersetzen):

```yaml
service:
  bromance_chat:
    name: Bromance Daddys Chat
    options:
      interval: 10m
      semantic_versioning: true
    latest_version:
      # GitHub-Contents-API statt raw.githubusercontent.com: Letzteres liegt
      # hinter einem CDN-Cache und zeigt einen Versions-Bump sonst erst mit
      # Verzögerung (siehe CLAUDE.md).
      type: url
      url: https://api.github.com/repos/eduardo-faith/bromance-brain/contents/VERSION
      headers:
        - key: Accept
          value: application/vnd.github.raw
      # access_token: GITHUB_TOKEN   # optional, nur für höheres Rate-Limit nötig
    deployed_version:
      type: url
      url: http://<container-ip>:3000/health
      json: version
    webhook:
      bromance_chat_update:
        type: github
        url: http://<container-ip>:3000/api/system/update
        secret: '<NUXT_UPDATE_WEBHOOK_SECRET>'
        desired_status_code: 202
    dashboard:
      web_url: https://bromance-brain.mesch.tech
```

**Das Webhook-Secret** steht in `/etc/bromance-chat.env`
(`NUXT_UPDATE_WEBHOOK_SECRET`, bei der Installation automatisch erzeugt und
einmalig ausgegeben; ein bereits laufendes Deployment bekommt es beim nächsten
`update` nachträglich ergänzt):

```bash
grep NUXT_UPDATE_WEBHOOK_SECRET /etc/bromance-chat.env
```

`POST /api/system/update` erwartet ein GitHub-Webhook-Signatur-Header:

```
X-Hub-Signature-256: sha256=<HMAC-SHA256(body, NUXT_UPDATE_WEBHOOK_SECRET)>
```

`update` läuft im Hintergrund (eigene Session, übersteht den Dienst-Neustart),
Log unter `/var/log/bromance-chat-update.log`. `flock` (in `update`) verhindert
überlappende Läufe.

**Versionierungs-Policy** (wann `VERSION` hochgezählt wird, Format ohne
Zeilenumbruch): siehe [`CLAUDE.md`](./CLAUDE.md).

## Folgen & Shownotes synchronisieren

In der Sidebar gibt es den Button **„Folgen synchronisieren"**. Er holt den
Acast-RSS-Feed des Podcasts (`NUXT_ACAST_FEED_URL`), parst Titel + Shownotes
aller Folgen und speichert sie per `guid`-Upsert in der SQLite-Tabelle
`episodes`. Das ist schnell und ohne Rate-Limit (nur ein HTTP-GET + Upsert).

Anschließend stößt die App — sofern `NUXT_SHOWNOTES_INDEX_WEBHOOK_URL` gesetzt
ist — den n8n-**Shownotes-Index** an, der die Folgen über `GET /api/episodes`
liest, einbettet und nach Qdrant schreibt. Zwei Schutzmechanismen verhindern,
dass der öffentliche Button das (geteilte, limitierte) Embedding-Kontingent
verbrennt:

- **Skip-if-unchanged:** Der Reindex wird nur angestoßen, wenn sich der
  Feed-Inhalt (Hash über guid + Titel + Shownotes) seit dem letzten Sync
  tatsächlich geändert hat.
- **Cooldown:** Frühestens alle 10 Minuten wird erneut neu indiziert.

Der Sync aktualisiert die SQLite-Tabelle immer; nur der n8n-Reindex unterliegt
diesen Schranken.

## Konfiguration

Über `/etc/bromance-chat.env` (siehe [`.env.example`](./.env.example)):

| Variable | Zweck | Default |
|---|---|---|
| `NUXT_N8N_CHAT_WEBHOOK_URL` | n8n Chat-Webhook | der Bromance-Daddys-Chat-Webhook |
| `NUXT_DB_PATH` | Pfad zur SQLite-Datei | `/srv/bromance-chat/chat.db` |
| `NUXT_ACAST_FEED_URL` | Acast-RSS-Feed für den Folgen-Sync | der Bromance-Daddys-Feed |
| `NUXT_SHOWNOTES_INDEX_WEBHOOK_URL` | n8n Shownotes-Index-Webhook (leer = kein Reindex) | leer |
| `HOST` / `PORT` | Bind-Adresse des Node-Servers | `0.0.0.0` / `3000` |

Nach Änderungen: `systemctl restart bromance-chat`.

Der Verlauf liegt in `NUXT_DB_PATH` (persistent unter `/srv/bromance-chat`,
also außerhalb des Deploy-Verzeichnisses — Updates lassen ihn unberührt). Für
Backups genügt es, diese Datei zu sichern.

## Lokal starten (Entwicklung)

```bash
pnpm install          # kein Dependency-Build nötig (node:sqlite ist eingebaut)
cp .env.example .env  # ggf. Webhook-URL / DB-Pfad anpassen
pnpm dev              # http://localhost:3000
```

## REST-API (intern, vom Frontend genutzt)

| Methode | Pfad | Zweck |
|---|---|---|
| `GET` | `/api/sessions` | Unterhaltungen auflisten |
| `POST` | `/api/sessions` | Neue Unterhaltung anlegen |
| `DELETE` | `/api/sessions/:id` | Unterhaltung + Nachrichten löschen |
| `GET` | `/api/sessions/:id/messages` | Nachrichtenverlauf |
| `POST` | `/api/sessions/:id/messages` | Frage senden (JSON `{ "chatInput": "…" }`) → Antwort + Quellen |
| `POST` | `/api/episodes/sync` | Acast-Feed holen, Folgen + Shownotes in SQLite upserten, ggf. n8n-Reindex anstoßen |
| `GET` | `/api/episodes` | Alle Folgen (Titel + Shownotes) als JSON — vom n8n-Shownotes-Index gelesen |
| `GET` | `/api/episodes/status` | Zähler + letzter Sync-Zeitpunkt (für die UI) |

## Hinweise

- **Node 24+ erforderlich** (nutzt das eingebaute `node:sqlite`, kein nativer
  Build nötig).
- Antworten kommen ausschließlich aus den **indexierten** Transkript-Folgen;
  bei fehlender Abdeckung antwortet der Chat ehrlich „nichts gefunden". Mehr
  Folgen → bessere Abdeckung (Transkription/Index laufen separat).
