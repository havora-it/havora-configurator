# freehold-configurator – Havora Configurator

Statische Webseite, die mit einem Formular die Antwortdatei **`havora.yaml`** für die Einrichtung eines Havora-Servers erzeugt und sie vor dem Download vollständig gegen das Schema der gewählten Version prüft (ADR 0031 in `freehold-docs`).

- **Speichert nichts:** kein Server-Code, kein `localStorage`, keine Cookies, keine Analytics, keine Schriften oder Bibliotheken von außen, keine Verbindung (`connect-src 'none'`). Ergebnis ist ein Download; eine vorhandene Datei lässt sich lokal öffnen.
- **Keine Secrets:** Die Datei enthält höchstens Verweise `secret:<name>`; die Werte fragt die Einrichtung auf dem Server.
- **Ablauf:** Zielversion (Schema-Bündel) und Vorlage (Grundsystem, Standard; Stufen nach ADR 0045) → Module (Standardmodule abwählbar, abgewählte unter `modules.disabled`) → Kunde → Domain und Zertifikate → Server und Speicher (Platten optional als Vorgabe) → Zugang und Nutzer → Dienste → Weitere Einstellungen → Prüfen, Vorschau, Download mit kurzer Anleitung.
- **Sprachen:** Deutsch zuerst, Englisch für die Oberfläche; weitere Sprachen als `src/i18n/<sprache>.json` (fehlende Texte fallen auf Deutsch zurück; Feldtexte aus dem Schema über `i18n` der Bündel).
- Der Configurator ist **kein Modul** eines Havora-Servers (keine Abhängigkeit von havora-core, kein deb).

## Aufbau

| Pfad | Inhalt |
|---|---|
| `src/js/check.js` | Prüfung wie `havora answers check` (havora-core 0.50.1): Schema plus Querprüfungen ohne Server-Fakten, auch `allow_missing` |
| `src/js/form.js` | eigener Renderer: Formular aus dem Schema (Felder, Pflicht, Auswahl, Hilfetexte), kein Framework |
| `src/js/app.js` | Schritte, Vorlagen, Module, Datei öffnen, Prüfung, Download |
| `src/js/answers.js` | YAML lesen/schreiben in **YAML 1.1** wie PyYAML auf dem Server |
| `src/js/ip.js` | IP-Adressen und Netze wie Pythons `ipaddress` |
| `src/config/page.json` | Vorlagen, Schritte, welche Felder vorn stehen; neue Abschnitte landen ohne Änderung unter „Weitere Einstellungen“ |
| `src/i18n/` | Oberflächentexte |
| `vendor/npm/` | ajv, ajv-formats, yaml und Abhängigkeiten als unveränderte npm-Tarballs, Prüfsumme in `vendor/vendor.json` |
| `vendor/schema/` | Release-Asset von freehold-schema (Bündel und Testvektoren), Version und SHA256 in `bundles.json` |
| `tools/build.js` | Bau nach `dist/` |
| `deploy/` | Vorlagen: Caddyfile des Containers, Caddy, nginx, Apache, Quadlet |
| `Containerfile` | Image `havora-configurator/web` (Basis `havora-proxy/caddy`) |

### Technik

- **Prüfer vorkompiliert:** `tools/build.js` übersetzt das Schema jedes Bündels (Profile `prefill` und `full`) mit **Ajv standalone** in JavaScript. Die Seite erzeugt nie Code zur Laufzeit; die CSP braucht kein `unsafe-eval`.
- **Klassische Skripte**, keine ES-Module, Bündel als `.js` statt `fetch`: Die Seite läuft auch lokal geöffnet (`file://`). Die npm-Pakete bündelt ein kleiner eigener CommonJS-Bündler (`tools/cjs.js`).
- **Bündel:** alle Minor-Stände der aktuellen und der vorigen Hauptversion aus dem Release-Asset (`bundles.json`: `majors`); Vorschau-Bündel (aus havora-testing) sind auf der Seite als „Vorschau“ gekennzeichnet. Die Seite lädt das gewählte Bündel erst bei Bedarf (Skript mit SRI).
- **Querprüfungen:** in `check.js` nachgebaut. Damit beide Implementierungen gleich bleiben, laufen in der CI **alle Testvektoren** von havora-schema gegen den JavaScript-Prüfer in genau den gebauten Dateien (`tools/vectors.js`, gleicher Vergleich wie `tools/schema_ci.py vectors` in freehold-schema: gültig/ungültig, gemeldete Fehlerpfade, bei `allow_missing` die fehlenden Felder). Die Abschnittsregeln (`if`/`then` für optionale Module) nimmt der Bau aus dem Schema, weil die Querprüfung sie wie havora-core mit eigener Meldung am Abschnitt meldet. Die Modul-Stufen (ADR 0045: `stage` im Bündel, `modules.disabled`) prüfen ab Bündel 1.2 (havora-schema 0.1.3) die Testvektoren mit; `tools/stages-test.js` prüft zusätzlich mit erfundenen Modulen die Grenzfälle, darunter ältere Bündel (nur `tier: base|optional`), die die Seite wie bisher behandelt.

### Warum Node aus Debian und vendored Pakete

Gebaut wird im Container `debian:trixie` mit **nodejs aus Debian** (20.19). Die drei Bibliotheken liegen als npm-Tarballs im Repo (zusammen etwa 400 KB), mit Quelle, SRI-Prüfsumme und Lizenztext; Debian hat `ajv-formats` nicht und ältere `yaml`. Der Bau braucht damit weder npm noch Netz (außer `apt` für nodejs): reproduzierbar, prüfbar, und Selbstbetreiber bauen dasselbe. Aktualisieren: Tarball mit `npm pack <name>@<version>` holen, Prüfsumme (`integrity`) und Lizenz in `vendor/` eintragen, `THIRD-PARTY.md` anpassen, Tests laufen lassen.

## Bauen und testen

```sh
sh tests/run-in-container.sh          # podman, debian:trixie: Bau, Lint, Testvektoren, Browser-Test
# oder direkt (nodejs installiert):
node tools/build.js                   # → dist/
node tools/vectors.js                 # Testvektoren aus vendor/schema/
node tools/lint.js                    # Syntax, verbotene Schnittstellen, SRI/CSP, Header der Vorlagen, Texte
node tools/serve.js dist 8080         # nur zum Ausprobieren: http://127.0.0.1:8080/
node --experimental-websocket tools/browser-test.js dist chromium   # Durchlauf in Chromium headless
```

Der Browser-Test füllt mit Vorlage Standard alle Pflichtfelder aus, prüft, dass die Seite die Datei für gültig hält, prüft die erzeugte Datei unabhängig vom Formular noch einmal, schaltet auf Englisch und schlägt fehl bei CSP- bzw. SRI-Meldungen, Skriptfehlern oder einer Anfrage an fremde Adressen – einmal über HTTP mit den Headern (`index.html`, SRI) und einmal per `file://` (`offline.html`). Bildschirmfotos landen in `build/shots/` (CI: Artefakt `configurator`).

Neues Schema-Bündel: `tools/schema-update.sh <version>` (lädt das Release-Asset von freehold-schema, prüft die veröffentlichte Prüfsumme, passt `bundles.json` an), dann Tests und `VERSION` erhöhen.

## Betrieb

### 1. Auf dem eigenen Webserver

1. Release-Asset `havora-configurator-<version>.tar.gz` und `.sha256` aus den Releases dieses Repos laden und prüfen:
   ```sh
   sha256sum -c havora-configurator-<version>.tar.gz.sha256
   tar xzf havora-configurator-<version>.tar.gz
   (cd havora-configurator-<version> && sha256sum -c SHA256SUMS)
   sudo rsync -a --delete havora-configurator-<version>/ /srv/havora-configurator/
   ```
2. Header aus der passenden Vorlage übernehmen: `deploy/caddy-eigener-server.Caddyfile`, `deploy/nginx.conf`, `deploy/apache.conf`. Alle setzen dieselben Header (`tools/headers.js`, die CI prüft das):
   - `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`
   - `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Permissions-Policy` (alles aus außer `clipboard-write=(self)` für „Kopieren“), `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, `Strict-Transport-Security: max-age=63072000`
   - dieselbe CSP steht zusätzlich als `<meta>` in `index.html` (ohne `frame-ancestors`, das geht nur als Header); alle Skripte und das Stylesheet haben Subresource Integrity.
3. Prüfen:
   ```sh
   curl -sI https://config.example.org/ | grep -iE 'content-security|referrer|nosniff|permissions|cross-origin|strict-transport|x-frame'
   ```
   und die Adresse mit einem CSP-Prüfer ansehen (z. B. Mozilla Observatory, `csp-evaluator.withgoogle.com` mit der Richtlinie aus dem Header). In den Entwicklerwerkzeugen des Browsers: keine Meldung „Content Security Policy“, unter „Netzwerk“ nur Dateien der eigenen Adresse.

**Lokal ohne Webserver:** `offline.html` aus dem entpackten Archiv im Browser öffnen. Chromium lädt bei `file://` keine Skripte mit Prüfsumme (SRI braucht dort eine CORS-Anfrage, die es bei Dateien nicht gibt); `offline.html` ist deshalb dieselbe Seite ohne `integrity`, mit derselben CSP. `index.html` per `file://` zeigt nur einen Hinweis auf `offline.html`.

### 2. Container `havora-configurator/web`

Caddy (Basis `registry.havora-it.de/havora-proxy/caddy`) mit der Seite und Let's Encrypt per **HTTP-01**, Header fest im Caddyfile (`deploy/Caddyfile`), Nutzer ohne Root, Zertifikate unter `/data`. Der Container lauscht auf 8080 (HTTP, ACME) und 8443 (HTTPS); von außen müssen 80 und 443 dorthin zeigen.

```sh
podman run -d --name havora-configurator \
  -p 80:8080 -p 443:8443 \
  -e CONFIGURATOR_DOMAIN=config.example.org -e ACME_EMAIL=it@example.org \
  -v havora-configurator-data:/data --tmpfs /config --read-only \
  registry.havora-it.de/havora-configurator/web:0.1
```

- `CONFIGURATOR_DOMAIN` (Name, dessen A/AAAA auf den Server zeigt) und `ACME_EMAIL` (Kontakt für Let's Encrypt) sind Pflicht. `CONFIGURATOR_DOMAIN=http://:8080` nur für Tests ohne TLS.
- Rootless: Ports unter 1024 nicht per `ip_unprivileged_port_start`, sondern per nftables-Redirect 80 → 8080 und 443 → 8443 und `-p 8080:8080 -p 8443:8443`.
- Quadlet-Vorlage: `deploy/havora-configurator.container` (Healthcheck, `Notify=healthy`, `AutoUpdate=registry` in der Linie, Speichergrenzen).
- Tags: Linie = Minor des Configurators (`0.1`) und volle Version (`0.1.0`), nie `latest`. Das Image wird in **freehold-images** gebaut (`build_git` auf den Tag `v<version>` dieses Repos), gescannt, getestet und mit cosign signiert. Selbst bauen: `podman build -t havora-configurator/web .` (für einen Probebau ohne Zugang zur Registry: `--build-arg BASE=docker.io/library/caddy:2.11`).

### 3. Betrieb durch Spille IT

Dieselbe Container-Variante unter `config.havora-workspace.de`.

## Versionen

`VERSION` ist die Version der Seite (SemVer). Auf `main` legt die CI je neuer Version das Release `v<version>` mit `havora-configurator-<version>.tar.gz` und `.sha256` an; der Tag ist die Quelle des Images.

## Zielgruppe und bestimmungsgemäße Verwendung

Havora Workspace ist eine Software für Unternehmen, Selbstständige und Organisationen (Unternehmer im Sinne von § 14 BGB). Sie ist dafür bestimmt, von fachkundigem Personal oder einem IT-Dienstleister auf einem eigenen Server installiert und betrieben zu werden, und ausschließlich für berufliche Zwecke gedacht. Ein Angebot an Verbraucher besteht nicht.

Der Quellcode in diesem Repository wird unentgeltlich unter der AGPL-3.0-or-later veröffentlicht, ohne Gewährleistung im Rahmen dieser Lizenz. Wer die Software aus diesem Repository selbst installiert und betreibt, tut das in eigener Verantwortung; Support, Updates und Betrieb sind nur Gegenstand eines gesonderten Vertrags mit Spille IT Solutions oder einem anderen Dienstleister.

Eine Haftung ist ausgeschlossen, soweit dies gesetzlich zulässig ist; die zwingende gesetzliche Haftung, insbesondere nach dem Produkthaftungsgesetz, bleibt unberührt.

### Sicherheitsregeln

Der Betrieb setzt voraus, dass der Betreiber diese Regeln einhält:

- Betrieb nur mit eingerichteter und regelmäßig geprüfter Datensicherung.
- Automatische Updates und Snapshots nicht abschalten.
- Dienste nur bewusst nach außen freigeben.

Einzelheiten stehen im Handbuch für Administratoren unter „Sicherheitskonzept“ (freehold-docs: `handbuch/admin/sicherheitskonzept.md`).

### Sicherheitslücken melden

Vermutete Sicherheitslücken bitte vertraulich an security@havora-it.de melden, nicht als öffentliches Ticket. Ablauf und unterstützte Versionen stehen in [SECURITY.md](SECURITY.md).

### Intended use

Havora Workspace is intended for businesses, self-employed professionals and organisations, for professional use only, installed and operated by qualified staff or an IT service provider. It is not offered to consumers. The source code is published free of charge under AGPL-3.0-or-later without warranty as set out in that licence; self-installation from this repository is at your own responsibility. Liability is excluded to the extent permitted by law; mandatory statutory liability, in particular under product liability law, remains unaffected.

Security rules for operators: run the server only with a configured and regularly tested backup; do not disable automatic updates and snapshots; expose services to the internet only deliberately. Details: administrator handbook, “Security concept” (freehold-docs: `handbuch/admin/sicherheitskonzept.md`).

Please report suspected vulnerabilities privately to security@havora-it.de, not as a public issue; see [SECURITY.md](SECURITY.md).

## Lizenz

Eigener Code AGPL-3.0-or-later (`LICENSE`). Drittsoftware: `THIRD-PARTY.md`, auf der Seite unter „Quellcode und Lizenzen“. Logo und Name „Havora“ sind Marken und nicht von der Lizenz umfasst.
