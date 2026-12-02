<div align="center">

<h1>Schreibzeug – wie Google Docs, nur auf deinem eigenen Server</h1>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/editor-dark.png">
  <img src="docs/screenshots/editor-light.png" alt="Schreibzeug, ein selbst gehosteter Word-Editor im Browser: ein .docx-Dokument mit Werkzeugleiste für Absatzformat, Schrift, Größe, fett, kursiv, Farben, Listen und Ausrichtung" width="900">
</picture>

**Word-, Excel- und PowerPoint-Dateien bearbeiten – .docx, .xlsx, .pptx und PDF, Open Source**<br>
Gemeinsam in Echtzeit, im Browser oder als Desktop-App. Ohne Dokumentenserver und ohne Tracking. Made in Europe.

![Status: Beta](https://img.shields.io/badge/Status-Beta-orange)
[![CI](https://github.com/Speicherstadt/schreibzeug/actions/workflows/ci.yml/badge.svg)](https://github.com/Speicherstadt/schreibzeug/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Speicherstadt/schreibzeug?logo=github&label=release)](https://github.com/Speicherstadt/schreibzeug/releases/latest)
[![Lizenz: AGPL-3.0](https://img.shields.io/badge/Lizenz-AGPL--3.0-blue)](LICENSE)
[![Doku](https://img.shields.io/badge/Doku-schreibzeug.app-4f46e5?logo=zensical&logoColor=white)](https://schreibzeug.app/)
[![Docker Pulls](https://img.shields.io/docker/pulls/tristanteu/schreibzeug?logo=docker&logoColor=white)](https://hub.docker.com/r/tristanteu/schreibzeug)

[Warum?](#warum-schreibzeug) •
[Funktionen](#funktionen) •
[Schnellstart](#schnellstart) •
[FAQ](#faq) •
[Dokumentation](https://schreibzeug.app/) •
[Entwicklung](#entwicklung)

🖱️ **[Demo ausprobieren](https://schreibzeug.app/demo/)**: mit Beispieldateien, im Browser, ohne Installation •
🖼️ **[Rundgang in Bildern](https://schreibzeug.app/)**

<sub>English: like Google Docs, but on your own server: edit Word, Excel and PowerPoint files (.docx, .xlsx, .pptx) and PDFs in the browser or in a desktop app for Windows, macOS and Linux, together in real time, without a separate document server and without tracking. The editing engine is Euro-Office, the open-source fork of ONLYOFFICE, so files stay real Office files. The app is in German and English; the [documentation](https://schreibzeug.app/) is in German.</sub>

</div>

> [!WARNING]
> **Beta:** Schreibzeug wird noch stark weiterentwickelt. Vor jedem Update ein Backup machen
> ([Backups](https://schreibzeug.app/installation.html#backups)).

## Warum Schreibzeug?

**Fühlt sich vertraut an. Gehört dir.**

Office-Pakete aus der Cloud halten deine Dokumente auf fremden Servern und kosten pro Benutzer.
Selbst gehostete Office-Pakete brauchen meist einen eigenen Dokumentenserver neben Nextcloud.
Schreibzeug ist ein kleiner Server mit eigener Oberfläche und eigener Dateiverwaltung.

**Für wen?** Für alle, die die Kompatibilität einer ausgereiften Office-Engine mit einer Oberfläche wie bei
heutigen Web-Apps wollen, auf dem eigenen Server.

- **Digitale Souveränität (DSGVO)**: Deine Dokumente liegen auf deinem Server oder mit der
  Desktop-App auf deinem eigenen Rechner. Kein US-Anbieter dazwischen, also kein Zugriff über den
  US CLOUD Act; kein fremder Dokumentenserver, keine Telemetrie, und Open Source, also kann dir das
  niemand wegnehmen.
- **Echte Office-Dateien**: Eine .docx bleibt eine .docx, eine .xlsx eine .xlsx, eine .odt eine
  .odt – Word, Excel und LibreOffice öffnen sie wie vorher. Die Engine ist Euro-Office, der
  Open-Source-Fork von ONLYOFFICE; Tabellen, Änderungsverfolgung, Kommentare, Diagramme und
  Pivot-Tabellen kommen heil an.
- **Gemeinsam in Echtzeit**: Mehrere Leute in derselben Datei, mit Kommentaren live und dem Namen der
  anderen über ihrem Cursor, ohne Dokumentenserver.
- **KI, wenn du willst**: Claude Code und andere Assistenten finden, lesen und schreiben deine
  Dateien mit deinen Rechten; Änderungen an einem offenen Dokument brauchen deine Zustimmung und
  lassen sich rückgängig machen.
- **Einfach zu betreiben**: ein Container mit einer SQLite-Datenbank und einem Datenordner; wer den
  Ordner sichert, sichert alles.

## Funktionen

Kurz je Bereich; die Details stehen auf der verlinkten Seite der [Dokumentation](https://schreibzeug.app/).

| Bereich | Was Schreibzeug kann |
|---|---|
| 📝 [Dokumente](https://schreibzeug.app/engine.html#mail-merge) (.docx) | **Kommentare und Änderungsverfolgung**, Kopf- und Fußzeilen und Inhaltsverzeichnis, Rechtschreibprüfung auf Deutsch und Englisch, Vorlagen, **Serienbrief**, **E-Rechnungen** (ZUGFeRD), PDF und PDF/A |
| 📊 [Tabellen](https://schreibzeug.app/engine.html#spreadsheets) (.xlsx) | Formeln, Zahlenformate, Sortieren und Filter, fixierte Zeilen, **Diagramme**, **Pivot-Tabellen**, Auswahllisten, bedingte Formatierung, CSV |
| 📽️ [Präsentationen](https://schreibzeug.app/engine.html#presentations) (.pptx) | Folienlayouts, Formen, Designs, Übergänge, Sprechernotizen und eine **Bildschirmpräsentation** |
| 📄 [PDFs](https://schreibzeug.app/pdf.html) | **Formulare ausfüllen und unterschreiben**, von Hand oder **digital** mit deinem Zertifikat (nicht qualifiziert), Notizen und Markieren, **Schwärzen**, Seiten einfügen und entfernen, **Texterkennung (OCR)** für Scans |
| 🧾 [E-Rechnungen](https://schreibzeug.app/e-invoice.html) | **ZUGFeRD-Rechnungen** direkt aus einem Rechnungsdokument; E-Rechnungen in PDFs werden gelesen und angezeigt |
| 🗒️ [Markdown & Text](https://schreibzeug.app/text.html) (.md, .txt) | Eine **Live-Ansicht**, in der der Text Markdown bleibt, oder Quelle und Vorschau nebeneinander; Zeichenkodierung und Zeilenenden bleiben Byte für Byte |
| 📁 [Dateien & Teamarbeit](https://schreibzeug.app/files.html) | Ordner, Hochladen, zuletzt geöffnete Dateien und Papierkorb, **Versionen** zum Zurückholen, **Teilen** mit Konten oder per Link, **gemeinsam in Echtzeit** mit Cursorn, eine Kopie einer Datei öffnen, die **eine andere App** per Link übergibt, **im Archiv ablegen** als PDF/A |
| 🤖 [KI & Kontext](https://schreibzeug.app/mcp.html) | **MCP-Server** für Claude Code und andere MCP-Clients, mit deinen Rechten und mit Rückfrage, bevor er ein offenes Dokument ändert; **Anmeldung über [Kontext](https://github.com/Speicherstadt/kontext)** und Schreibzeug als dessen Dokumente-Modul |
| 🖥️ [Desktop-App](https://schreibzeug.app/desktop.html) | **Windows, macOS und Linux** (Tauri): die Dateien in deinem Dokumente-Ordner ganz ohne Server, per Doppelklick auf eine Office-Datei geöffnet, oder ein Fenster auf einen Schreibzeug-Server (noch nicht signiert) |

Außerdem: die Oberfläche auf [Deutsch oder Englisch](https://schreibzeug.app/architecture.html#interface-texts),
wie der Browser es wünscht oder in den Einstellungen gewählt;
[Barrierefreiheit](https://schreibzeug.app/accessibility.html): Menüs und Werkzeugleisten per Tastatur,
Unterstützung für Screenreader in Dokumenten, Tabellen und Präsentationen (nur wenn eingeschaltet, Strg+Alt+Z),
automatisch gegen WCAG 2.2 AA geprüft.

## Screenshots

<table>
  <tr>
    <td width="50%"><a href="docs/screenshots/files-light.png?raw=true"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/files-dark.png"><img src="docs/screenshots/files-light.png" alt="Dateiansicht von Schreibzeug: Ordner, Word-Dokumente, eine Tabelle und eine Präsentation mit letzter Änderung und Größe, Knöpfe für neuen Ordner, neue Datei und Hochladen"></picture></a><br><sub><b>Dateien</b>: Ordner und Dateien mit letzter Änderung und Größe</sub></td>
    <td width="50%"><a href="docs/screenshots/spreadsheet-light.png?raw=true"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/spreadsheet-dark.png"><img src="docs/screenshots/spreadsheet-light.png" alt="Selbst gehosteter Tabelleneditor für .xlsx-Dateien im Browser: Werkzeugleiste, Formelzeile und Raster mit Blatt-Reitern"></picture></a><br><sub><b>Tabelle</b>: .xlsx mit Formelzeile und Blatt-Reitern</sub></td>
  </tr>
  <tr>
    <td width="50%"><a href="docs/screenshots/presentation-light.png?raw=true"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/presentation-dark.png"><img src="docs/screenshots/presentation-light.png" alt="Präsentationseditor für .pptx-Dateien: Folienliste links, die Titelfolie eines Vortrags und die Werkzeugleiste darüber"></picture></a><br><sub><b>Präsentation</b>: Folienliste, Folie und Werkzeugleiste</sub></td>
    <td width="50%"><a href="docs/screenshots/pdf-light.png?raw=true"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/pdf-dark.png"><img src="docs/screenshots/pdf-light.png" alt="PDF-Editor im Browser: Werkzeuge zum Markieren, Zeichnen, für Notizen, Unterschrift und Schwärzen neben einem ausgefüllten Bestellformular"></picture></a><br><sub><b>PDF</b>: Formular ausfüllen, unterschreiben, schwärzen</sub></td>
  </tr>
  <tr>
    <td width="50%"><a href="docs/screenshots/comments-light.png?raw=true"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/comments-dark.png"><img src="docs/screenshots/comments-light.png" alt="Kommentare neben einem Word-Dokument in Schreibzeug, mit Antworten"></picture></a><br><sub><b>Kommentare</b>: neben dem Dokument, mit Antworten</sub></td>
    <td width="50%"><a href="docs/screenshots/share-light.png?raw=true"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/share-dark.png"><img src="docs/screenshots/share-light.png" alt="Einen Ordner mit einem anderen Konto oder per Link teilen, zum Bearbeiten oder Ansehen"></picture></a><br><sub><b>Teilen</b>: mit einem Konto oder per Link, zum Bearbeiten oder Ansehen</sub></td>
  </tr>
</table>

## Schreibzeug und die Alternativen

| | Was es ist | Was Schreibzeug anders macht |
|---|---|---|
| [ONLYOFFICE Docs](https://github.com/ONLYOFFICE/DocumentServer) / [Euro-Office](https://github.com/Euro-Office) | Office-Engine fürs gemeinsame Arbeiten mit einer Oberfläche wie Microsoft Office, meist in Nextcloud eingebettet | Dieselbe Engine, eine neue Oberfläche, eigene Dateiverwaltung, kein Dokumentenserver |
| [Collabora Online](https://github.com/CollaboraOnline/online) | LibreOffice im Browser, mit OpenDocument als Standardformat | Microsoft-Formate (.docx, .xlsx, .pptx) als Standardformat |
| [CryptPad](https://github.com/cryptpad/cryptpad) | Ende-zu-Ende verschlüsselte Suite fürs gemeinsame Arbeiten | Dateien bleiben einfache .docx, .xlsx und .pptx auf deinem Speicher |
| Microsoft 365 und andere | Office-Pakete in der Cloud | Selbst gehostet, Open Source, kein Preis pro Benutzer |

## Schnellstart

Schreibzeug läuft als zwei Container: die App (`tristanteu/schreibzeug`, amd64) mit einer SQLite-Datenbank und einem
Datenordner, und Caddy für HTTPS. Du brauchst einen Linux-Server oder VPS mit Docker oder Podman; ein Heimserver geht
auch. Ganz ohne Server gibt es die Desktop-App für Windows, macOS und Linux.

Keinen eigenen Server oder keine eigene IT? Schreibzeug gibt es [auf Anfrage gehostet](https://schreibzeug.app/hosted.html) oder über einen IT-Dienstleister aus dem [Partnerprogramm](https://speicherstadt.org/partner/).

Such dir den Weg aus, der zu dir passt:

- **Docker Compose:** Mit einer Domain, die auf den Server zeigt, und offenen Ports 80 und 443: Repository klonen,
  `deploy/.env` ausfüllen (Domain, Mail für Let's Encrypt, Version) und Schreibzeug starten, vorerst nur auf dem
  Server selbst. Das erste Konto legst du über einen SSH-Tunnel an, bevor jemand anderes den Server erreicht; erst
  dann startet Caddy, der das HTTPS-Zertifikat holt. Die Befehle stehen unter
  [Mit Docker Compose](https://schreibzeug.app/installation.html#with-docker-compose).
- **Nur auf dem eigenen Rechner ausprobieren:**
  `docker run -d -p 127.0.0.1:3000:3000 -v schreibzeug-data:/data tristanteu/schreibzeug`, dann http://localhost:3000.
- **Mit [Kontext](https://github.com/Speicherstadt/kontext):** Schreibzeug braucht keine eigene Installation, es kommt
  mit Kontext als dessen Dokumente.
- **Desktop-App:** Die Installer für Windows, macOS und Linux hängen an jedem
  [Release](https://github.com/Speicherstadt/schreibzeug/releases), siehe [Desktop-App](https://schreibzeug.app/desktop.html).
- **Von einem Agenten:** Gib Claude Code oder einem anderen Coding-Agenten dieses Repository und SSH-Zugang zu deinem
  Server und sag: „Setz Schreibzeug auf meinem Server auf, nach der [Installationsanleitung](https://schreibzeug.app/installation.html).“

Danach öffnest du `https://<deine Domain>`. Weitere Konten entstehen über Freigabe-Links oder, mit
`SCHREIBZEUG_OPEN_SIGNUP=true` in `deploy/.env`, durch jeden. Einstellungen, ein eigener Reverse Proxy, Backups und
Updates stehen in der [Installationsanleitung](https://schreibzeug.app/installation.html).

## FAQ

<details>
<summary><b>Braucht es einen ONLYOFFICE Document Server oder Nextcloud?</b></summary>

Nein. Die Euro-Office-Engine läuft im Browser, der Schreibzeug-Server speichert die Dateien und
reicht die Änderungen weiter; sonst ist nichts zu installieren. Wie das geht, steht unter [Engine](https://schreibzeug.app/engine.html).
</details>

<details>
<summary><b>Kann ich Schreibzeug offline nutzen, ohne Server?</b></summary>

Ja, mit der Desktop-App für Windows, macOS und Linux: Sie öffnet die Dateien in deinem
Dokumente-Ordner direkt. Siehe [Desktop-App](https://schreibzeug.app/desktop.html).
</details>

<details>
<summary><b>Können Claude oder andere KI-Assistenten meine Dokumente bearbeiten?</b></summary>

Ja, über den eingebauten MCP-Server und einen persönlichen Zugangsschlüssel, den du in den
Einstellungen anlegst. Ein Schlüssel lässt sich auf „Nur lesen“ beschränken; Änderungen an einem
offenen Dokument brauchen deine Zustimmung und lassen sich rückgängig machen. Siehe [MCP-Server](https://schreibzeug.app/mcp.html).
</details>

<details>
<summary><b>Kann ich E-Rechnungen mit ZUGFeRD oder XRechnung erstellen?</b></summary>

ZUGFeRD ja: Eine Rechnung aus dem Texteditor wird ein ZUGFeRD-PDF/A-3 mit Factur-X-XML (EN 16931).
XRechnung wird gelesen und angezeigt, aber noch nicht erstellt. Siehe [E-Rechnungen](https://schreibzeug.app/e-invoice.html).
</details>

<details>
<summary><b>Ist das sicher?</b></summary>

Prüf es selbst, der Code ist offen: Lass deinen Agenten Cloudflares [Security Audit Skill](https://github.com/cloudflare/security-audit-skill) oder
`/security-review` von Claude Code über dieses Repository laufen.
Sicherheitslücken meldest du vertraulich, wie in [SECURITY.md](SECURITY.md) beschrieben.
</details>

## Dokumentation

Alles im Detail, mit Suche: **[schreibzeug.app](https://schreibzeug.app/)**. Zum Einstieg
[jede Funktion im Detail](https://schreibzeug.app/overview.html) und [Konten und Teilen](https://schreibzeug.app/accounts.html),
zum Hintergrund [gemeinsames Bearbeiten](https://schreibzeug.app/collaboration.html), zu den Releases das
[Changelog](CHANGELOG.md) (Englisch), mit den Schritten, die ein Update braucht.

## Entwicklung

[![TypeScript](https://img.shields.io/badge/TypeScript-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Bun](https://img.shields.io/badge/Bun-000000?logo=bun&logoColor=white)](https://bun.sh)
[![Hono](https://img.shields.io/badge/Hono-e36002?logo=hono&logoColor=white)](https://hono.dev)
[![React](https://img.shields.io/badge/React-149eca?logo=react&logoColor=white)](https://react.dev)
[![TanStack](https://img.shields.io/badge/TanStack-Router%20%7C%20Query-ff4154?logo=reactquery&logoColor=white)](https://tanstack.com)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-06b6d4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
[![Vite](https://img.shields.io/badge/Vite-646cff?logo=vite&logoColor=white)](https://vite.dev)
[![SQLite](https://img.shields.io/badge/SQLite-Drizzle-003b57?logo=sqlite&logoColor=white)](https://orm.drizzle.team)
[![Tauri](https://img.shields.io/badge/Tauri-24c8db?logo=tauri&logoColor=white)](https://tauri.app)

Braucht [Bun](https://bun.sh) 1.4 oder neuer, unter Linux x86_64 zum Vorbereiten der Engine; die Datenbank ist eine SQLite-Datei.

```bash
git clone https://github.com/Speicherstadt/schreibzeug && cd schreibzeug
bun install
bun run dev              # http://localhost:5173, mit der API auf http://localhost:3000
```

Eine React-SPA mit TanStack Router und Query, Tailwind und Komponenten im Stil von shadcn; Euro-Office
`sdkjs` als Engine; ein Bun-Server mit Hono, Drizzle und SQLite; Tauri 3 (Alpha) für die Desktop-App.
Prüfungen und Tests: [Entwicklung](https://schreibzeug.app/development.html), das Zusammenspiel:
[Architektur](https://schreibzeug.app/architecture.html).

| Paket | Inhalt |
|---|---|
| `apps/web` | Die React-Oberfläche: Dateiseiten, Editor-Seite, typisierter API-Client, die Demo ohne Server |
| `apps/server` | Dateien-API auf Bun mit Hono, Drizzle und SQLite, Konten, das Relay für die Zusammenarbeit |
| `apps/local` | Der lokale Server der Desktop-App: dieselbe Dateien-API über einem Ordner auf dem Computer, ohne Konten |
| `apps/desktop` | Die Desktop-App (Tauri) für Windows, macOS und Linux |
| `packages/editor-core` | Der einzige Code, der `sdkjs` aufruft: lädt die Engine, öffnet und speichert Dateien, ohne Framework |
| `packages/text-editor` | Der Editor für Markdown- und reine Textdateien auf CodeMirror 6 |
| `packages/files-api` | Der Vertrag zwischen Server und Clients: Zod-Schemas für Namen, Knoten, Versionen und Fehler |
| `packages/mcp` | Die Werkzeuge des MCP-Servers: Dateien finden, lesen, verwalten und anlegen |
| `packages/einvoice` | E-Rechnungen: Rechnungs-XML in ZUGFeRD- und Factur-X-PDFs lesen, Factur-X-XML und ZUGFeRD-PDF/A-3 schreiben |
| `packages/pdf-ocr` | Durchsuchbare Scans: erkannter Text unsichtbar über Seiten ohne Text |
| `packages/pdf-sign` | Digitale Signaturen in PDFs mit einem PKCS#12-Zertifikat, Prüfen vorhandener Signaturen |
| `packages/ooxml` | Minimale Office-Open-XML-Pakete (.docx, .xlsx, .pptx) bauen und ihren Text, ihre Blätter und Folien lesen |

## Mitwirken

Fehler und Ideen gern als Issue, mit dem [Formular für Fehlerberichte](https://github.com/Speicherstadt/schreibzeug/issues/new?template=bug_report.yml); Pull Requests sind ebenso willkommen. Bei einem Darstellungs- oder Kompatibilitätsfehler bitte
eine Datei anhängen, die ihn zeigt (oder eine kleine, die ihn nachstellt), und sagen, welches
Programm sie erstellt hat. Vor einem Pull Request bitte
`bun run lint && bun run typecheck && bun run test` ausführen; die Prüfungen, Konventionen und wie
Beiträge lizenziert werden, stehen in [CONTRIBUTING.md](CONTRIBUTING.md) (Englisch).
Sicherheitslücken bitte vertraulich melden ([SECURITY.md](SECURITY.md)).

---

<div align="center">

⭐ **Gefällt dir Schreibzeug?** Ein [Stern auf GitHub](https://github.com/Speicherstadt/schreibzeug) hilft anderen, es zu finden.

[Fehler melden](https://github.com/Speicherstadt/schreibzeug/issues/new?template=bug_report.yml) &nbsp;·&nbsp; [Funktion vorschlagen](https://github.com/Speicherstadt/schreibzeug/issues/new?template=feature_request.yml)

Weitere Open-Source-Apps für deinen eigenen Server, etwa für Mail, Buchhaltung, ein Dokumentenarchiv und mehr: **[speicherstadt.org](https://speicherstadt.org)**

<sub>Lizenz: <a href="LICENSE">AGPL-3.0</a> · © Tristan Teufel und Mitwirkende · Spiegel: <a href="https://git.speicherstadt.org/speicherstadt/schreibzeug">git.speicherstadt.org</a><br>
Wer eine veränderte Version weitergibt oder für andere betreibt, muss ihren Quellcode unter der AGPL anbieten.<br>
Für IT-Dienstleister und Hoster: <a href="https://speicherstadt.org/partner/">Partnerprogramm</a>.<br>
Schreibzeug baut auf der Open-Source-Engine Euro-Office auf und steht in keiner Verbindung zu Euro-Office, ONLYOFFICE, Collabora, CryptPad, Microsoft oder Google; die Namen sind Marken ihrer Inhaber.</sub>

</div>
