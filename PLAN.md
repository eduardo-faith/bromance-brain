# Bromance Daddys Chat – Umsetzungsplan

Eine Web-App, über die man mit dem bestehenden n8n-Workflow
**„Bromance Daddys - Chat"** (`workflow:ODc1maXFTGb1xQgJ`) chatten kann.
Gehostet als eigener, schlanker LXC über Proxmox (Vorbild: transcriber-LXC).

---

## 1. Entscheidungen (bereits festgelegt)

| Thema            | Entscheidung                                                         |
| ---------------- | ------------------------------------------------------------------- |
| UI-Framework     | Nuxt 4 + `@nuxt/ui` (v4, Chat-Komponenten), passend zum curalando-Stack |
| Zugriffsschutz   | Öffentlich, kein Login (Webhook ist `public: true`)                 |
| Verlauf          | Mehrere Unterhaltungen mit Sidebar                                   |
| Storage          | Serverseitig persistent via **SQLite** (Nitro/Node-Server im LXC)   |
| Sessions löschen | Ja – `DELETE`-Route + Löschen-Button pro Unterhaltung in der Sidebar |
| Quellen-Anzeige  | Eigene UI-Badges/Chips unter jeder Antwort                          |
| Branding         | „Bromance Daddys Chat", dunkles/warmes Theme (siehe `index.html`)   |
| Hosting          | Eigener LXC, eigene Subdomain, sonst Setup wie transcriber           |

**Folge aus „Storage serverseitig":** Das Deployment ist *kein* rein statischer
Build mehr, sondern ein kleiner Nuxt-Nitro-Node-Prozess. SQLite bleibt eine
einzelne Datei (kein DB-Server) → weiterhin schlank.

---

## 2. Backend-Anbindung (n8n) — VERIFIZIERT (Testlauf 2026-12-13, Exec 18243)

- Ziel-Workflow: **Bromance Daddys - Chat** (`ODc1maXFTGb1xQgJ`), publiziert, aktiv.
- Trigger-Node: `Chat-Anfrage empfangen` (`@n8n/n8n-nodes-langchain.chatTrigger`,
  `public: true`, `responseMode: "lastNode"`, webhookId `YOUR-WEBHOOK-ID`).
- Public-Chat-Endpoint (POST): `https://n8n.mesch.tech/webhook/YOUR-WEBHOOK-ID/chat`
  (Default für `NUXT_N8N_CHAT_WEBHOOK_URL`; per Env überschreibbar.)

**Request** (vom @n8n/chat-Protokoll; wir nutzen nur `sendMessage`):
```json
{ "sessionId": "<uuid>", "action": "sendMessage", "chatInput": "..." }
```

**Response** (letzter Node `6a`, als JSON):
```json
{ "output": "<markdown-antwort>", "text": "<identisch zu output>" }
```

- Die `sessionId` dürfen wir selbst vergeben → entspricht direkt unserer
  `sessions.id`. Damit nutzt n8n ggf. dieselbe Session für sein eigenes Memory.
- n8n-Host als `NUXT_N8N_CHAT_WEBHOOK_URL` per Env konfigurieren (nicht hardcoden).

### Quellen-Parsing (wichtig!)
Die Antwort enthält die Quellen **doppelt**:
1. Das LLM schreibt selbst einen `**Quellen:**`-Markdown-Block *in* den Text.
2. Node `6a` hängt zusätzlich eine **deterministische, maschinenlesbare** Zeile an:
   `Quellen: Folge 4 ("Babys und schlafen in der Nacht"), 00:22:32-00:23:06 | Folge 1 ("Die Geburt"), 00:50:35-00:51:12`

**Parser-Strategie im Nitro-Server:**
- Die letzte Zeile, die mit `Quellen: ` beginnt, abtrennen und per ` | ` splitten;
  je Eintrag Muster `Folge (\d+) \("(.+?)"\), (\S+)-(\S+)` →
  `{ episodeNumber, episodeTitle, startTime, endTime }` → als JSON in `messages.sources`.
- Diese Zeile aus dem gespeicherten Antworttext **entfernen**, damit die Quellen
  nur einmal (als UI-Badges) erscheinen.
- **Entscheidung (bestätigt): Quellen nur als Badges, n8n-Prompt wird angepasst.**

  Im Test zeigte sich: das LLM zitiert Quellen im Fließtext in **wechselndem,
  nicht-deterministischem** Format (mal `**Quellen:**`-Block, mal inline
  `*Quelle: Folge 4 (…)*` pro Stichpunkt). Zuverlässiges Herausschneiden aus dem
  Text ist nicht möglich.

  **Lösung (bestätigt): Node 3 (`3. Top-K Retrieval und Prompt bauen`) anpassen,**
  sodass das Modell angewiesen wird, **keine** Quellen in den Antworttext zu
  schreiben. Die Quellen kommen dann ausschließlich aus der deterministischen
  Schlusszeile von Node `6a`.
  - Prompt-Regel ändern: statt „Nenne am Ende immer die Quellfolge(n)…" →
    „Nenne KEINE Quellenangaben, Folgennummern oder Zeitstempel im Antworttext –
    diese werden automatisch separat angehängt."
  - Schluss-Zeile des Prompts: statt „Antwort (inkl. Quellenangabe am Ende):" →
    „Antwort (OHNE Quellenangabe):".
  - **Achtung:** Workflow ist publiziert → Änderung ist zunächst nur Draft;
    muss **re-publiziert** werden, damit der Live-Webhook sie nutzt
    (eigener Bestätigungsschritt, siehe Abschnitt 8).

  **Frontend-Parser danach einfach & robust:**
  - Deterministische Schlusszeile `Quellen: …` abtrennen → Badges.
  - Rest = sauberer Antworttext (keine Quellen mehr drin).
- Kein-Treffer-Fall (Node `5b`): Antwort = „Ich habe dazu nichts in den
  Transkripten gefunden." → keine `Quellen:`-Zeile, `sources` = null.

---

## 3. Datenmodell (SQLite)

```sql
CREATE TABLE sessions (
  id          TEXT PRIMARY KEY,      -- uuid, auch als n8n sessionId genutzt
  title       TEXT NOT NULL,         -- aus erster Frage abgeleitet
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE messages (
  id          TEXT PRIMARY KEY,
  session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  role        TEXT NOT NULL,         -- 'user' | 'assistant'
  content     TEXT NOT NULL,
  sources     TEXT,                  -- JSON-Array der zitierten Folgen (nullable)
  created_at  TEXT NOT NULL
);

CREATE INDEX idx_messages_session ON messages(session_id, created_at);
```

- Treiber: **`node:sqlite`** (in Node 26 eingebaut, synchrone API wie
  better-sqlite3, **kein nativer Compile-Schritt** – wichtig, weil in der
  Umgebung/im LXC kein C-Toolchain vorhanden ist und es für Node 26 kein
  passendes better-sqlite3-Prebuilt gibt).
- DB-Datei außerhalb des Build-Verzeichnisses, z. B. `/var/lib/bromance-chat/chat.db`,
  Pfad per `NUXT_DB_PATH`. `PRAGMA foreign_keys = ON` beim Öffnen.

---

## 4. API-Routen (Nitro `server/api`)

| Methode + Pfad                          | Zweck                                                        |
| --------------------------------------- | ------------------------------------------------------------ |
| `GET /api/sessions`                     | Alle Unterhaltungen (id, title, updated_at) für die Sidebar  |
| `POST /api/sessions`                    | Neue Unterhaltung anlegen → gibt id zurück                   |
| `DELETE /api/sessions/:id`              | Unterhaltung + alle Nachrichten löschen (Cascade)            |
| `GET /api/sessions/:id/messages`        | Nachrichtenverlauf einer Unterhaltung                        |
| `POST /api/sessions/:id/messages`       | Frage senden → an n8n weiterleiten, Antwort+Quellen speichern, beides zurückgeben; Titel bei erster Nachricht setzen |

---

## 5. Frontend (Nuxt + @nuxt/ui)

- Layout wie im Mock `index.html`: Sidebar (Unterhaltungen) + Chat-Spalte.
- Chat-Darstellung mit `@nuxt/ui`-Chat-Komponenten; Mock-Styles als Design-Referenz.
- Sidebar:
  - „+ Neue Unterhaltung"-Button
  - Liste der Sessions (aktive hervorgehoben)
  - **Löschen-Button pro Eintrag** (mit kurzer Bestätigung)
  - Mobil über ☰ ein-/ausklappbar
- Nachrichten: User-Bubble rechts, Assistant-Bubble links, Tipp-Indikator
  während der Antwort.
- Quellen **ausschließlich** als klickbare Badge-Chips unter der Assistant-Antwort
  (beide Quellen-Abschnitte werden serverseitig aus dem Text entfernt, siehe 2).
- „Kein Treffer"-Fall als eigener, unaufdringlicher Hinweis-Stil.
- Dunkles Theme als Standard (Branding-Farben aus dem Mock übernehmen).

---

## 6. Projekt-Setup

- Nuxt 4 Projekt im Repo-Root (`/root/bromance-brain`).
- `nuxt.config.ts`: `modules: ['@nuxt/ui']`, `nitro.preset: 'node-server'`.
- Abhängigkeiten: `nuxt`, `@nuxt/ui`, `@iconify-json/lucide`, `better-sqlite3`.
- `runtimeConfig`: `n8nChatWebhookUrl`, `dbPath` (beide per Env überschreibbar).
- `.env.example` mit `NUXT_N8N_CHAT_WEBHOOK_URL`
  (= `https://n8n.mesch.tech/webhook/YOUR-WEBHOOK-ID/chat`)
  und `NUXT_DB_PATH`.
- `index.html` (aktueller Mock) bleibt als Design-Referenz im Repo.

---

## 7. Hosting – eigener LXC über Proxmox

1. Neuer schlanker LXC (Debian, wie transcriber-Setup), eigener Hostname.
2. Node LTS installieren (für Nitro-Node-Server).
3. App bauen (`nuxt build`) → `.output/server/index.mjs`.
4. Als `systemd`-Service starten (Auto-Restart, fester Port, Env-Datei mit
   Webhook-URL + DB-Pfad).
5. DB-Verzeichnis `/var/lib/bromance-chat/` anlegen (persistent, außerhalb Deploy).
6. Reverse Proxy / eigene Subdomain analog transcriber (TLS).
7. Backup der SQLite-Datei in die bestehende Backup-Routine aufnehmen.

**Begründung eigener LXC statt transcriber mitbenutzen:** andere Last/Lebenszyklus
(transcriber = schwere, lange Jobs; Chat = kleiner Dauerprozess); saubere
Isolation, Chat bleibt bei transcriber-Neustarts/Updates unberührt.

---

## 8. Reihenfolge der Umsetzung

1. ✅ **ERLEDIGT (2026-12-13):** n8n-Webhook-Schema verifiziert (Request + Response
   + Quellen-Format). Node-3-Prompt angepasst (keine Quellen mehr im Antworttext),
   Workflow re-publiziert (liveVersion `1ce3209a-…`) und Live-Endpoint getestet:
   Antworttext ist quellenfrei, nur noch die deterministische `Quellen:`-Schlusszeile.
2. ✅ **ERLEDIGT:** Nuxt-4-Projekt + `@nuxt/ui` aufgesetzt (Nitro node-server).
   SQLite über `node:sqlite` statt better-sqlite3 (kein nativer Build nötig).
3. ✅ **ERLEDIGT:** SQLite-Schema + DB-Helper (`server/utils/db.ts`).
4. ✅ **ERLEDIGT:** API-Routen (Sessions CRUD + Nachrichten/n8n-Proxy),
   Quellen-Parser (`server/utils/sources.ts`).
5. ✅ **ERLEDIGT:** Frontend `app/app.vue` nach Mock, inkl. Löschen-Funktion
   und Quellen-Badges.
6. ✅ **ERLEDIGT:** Lokal end-to-end getestet gegen den echten n8n-Webhook –
   Session anlegen/listen/löschen, Frage senden, Quellen-Parsing in Badges,
   Kein-Treffer-Fall. Alles funktioniert. (Treffer/Nicht-Treffer schwankt
   backendseitig durch die freien OpenRouter-Modelle – nicht die App.)
   **Treffervarianz behoben (2026-12-13):** Diagnose ergab, dass das Retrieval
   deterministisch ist (Scores stabil) – die Varianz kam allein vom LLM-Ermessen
   bei schwachem Kontext (absoluter Schwellwert 0.05 war zu niedrig, LLM lief
   immer). Fix im Workflow + re-publiziert (liveVersion `e054a1a8-…`):
   - Node 3 `ABSOLUTE_THRESHOLD` 0.05 → **0.38** (echte Folgen ~0.50, schwach/
     off-topic ~0.26–0.30 → laufen jetzt deterministisch in den LLM-freien
     Kein-Treffer-Pfad Node 5b).
   - Chat-Modell `temperature` 0.2 → **0** (deterministische Antworten).
   - Verifiziert: „Spielplatz" 4/4 konsistent „nichts gefunden", „Erstausstattung"
     3/3 identische Antwort.
   - **Tradeoff/Hinweis:** nur stark relevante Fragen (zu den 4 indexierten
     Folgen) werden beantwortet; der eigentliche Hebel für mehr Abdeckung ist,
     mehr Folgen zu indexieren (Transkriptions-Backlog, separate Aufgabe).
   - **Korrektur (2026-12-15): Schwellwert 0.38 → 0.28** (liveVersion
     `d9a49f1e-…`). 0.38 war zu streng: auch die relevante Frage „Was ist eine
     Federwiege?" (Score 0.355) fiel durch → Website zeigte bei (fast) jeder
     Frage „nichts gefunden". Bei 0.28: Erstausstattung (0.505) ✓, Federwiege
     (0.355) ✓, Spielplatz (0.298) erreicht das LLM, das ehrlich „nichts
     gefunden" sagt (keine echte Spielplatz-Folge indexiert), Autoreifen
     (0.260) wird in ~1 s deterministisch abgewiesen (Node 5b, ohne LLM).
     Antwortzeiten der LLM-Antworten: 15–27 s → **Reverse-Proxy-Timeout ≥ 60 s**
     setzen (sonst 502).
   - **Natürlicherer Verlauf (2026-12-15, Workflow liveVersion `bcdd31c4-…`):**
     Die App sendet jetzt die letzten 8 Nachrichten als `history` sowie eine aus
     dem Verlauf angereicherte, eigenständige `searchQuery` an n8n (Embedding
     nutzt `searchQuery`). Dadurch funktionieren Folge-Fragen („Sonst noch Tipps
     für Reisen oder Urlaub?", vorher Score 0.417 + LLM-Ablehnung) und Kurzwörter
     („Urlaub" 0.267, „Reisen" 0.141, vorher Schwellwert-5b) jetzt. Node 3 bekommt
     den Verlauf in den Prompt; Teil-Treffer werden benannt statt pauschal
     abgelehnt. Meta-Beschwerden („hast du doch eben geschrieben!?") werden
     deterministisch aus dem Verlauf beantwortet (~0,6 s, mit Zitat) statt über
     das ~100-s-LLM (Timeout-Gefahr). App-seitiges n8n-Timeout: 180 s;
     **Reverse-Proxy-Timeout ≥ 120 s** empfohlen (LLM-Antworten teils >60 s).
     End-to-end mit der Federwiegen-Unterhaltung verifiziert. Die App-Änderungen
     (history/searchQuery/Timeout) wirken im LXC erst nach `update`.
   - Weiter offen (Hebel): Hybrid-/Stichwortsuche + Titel im Embedding-Text beim
     Indexieren; mehr Folgen indexieren; Streaming gegen die Wartezeit.
7. ✅ **Deployment-Artefakte erstellt** (im transcriber-Stil):
   - `install/bromance-chat-install.sh` — läuft im LXC, installiert Node 24,
     klont, baut, legt `/etc/bromance-chat.env` + systemd-Dienst `bromance-chat`
     an. Aufruf per `curl … | bash` (siehe README).
   - `scripts/update.sh` — der `update`-Befehl (apt + git pull + build + restart,
     mit `flock`).
   - `VERSION` (0.1.0), README mit LXC-/Proxy-/Konfig-Anleitung.
   - App: `/opt/bromance-chat`, Daten: `/srv/bromance-chat/chat.db` (persistent),
     Port 3000. Reverse Proxy (NPM/Traefik) leitet `bromance-brain.mesch.tech`
     auf `<container-ip>:3000`, TLS am Proxy.
   **Noch auszuführen (durch den Nutzer):** Debian-13-LXC anlegen, Install-Skript
   laufen lassen, Subdomain im Proxy eintragen.
8. Backup: regelmäßig `/srv/bromance-chat/chat.db` sichern (eine Datei).
