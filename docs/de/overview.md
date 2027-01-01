---
title: "Doku: installieren, nutzen und entwickeln"
description: >-
  Hier geht es los: Schreibzeug auf dem eigenen Server installieren, mit Dokumenten, Tabellen,
  Folien und PDFs arbeiten, betreiben oder mitentwickeln.
---

# Dokumentation { #schreibzeug }

Schreibzeug ist ein selbst gehostetes Open-Source-Office für Dokumente, Tabellen, Präsentationen und
PDFs, im Browser oder als Desktop-App. Deine Dateien bleiben .docx, .xlsx, .pptx, .odt, .ods, .odp und
.pdf, dazu Markdown- und Textdateien.

Einen Rundgang in Bildern findest du auf der [Startseite](index.md), zum Ausprobieren mit
Beispieldateien und ohne Server die [Demo](https://schreibzeug.app/demo/). Außer der
Startseite und [Gehostet oder mit Partner](hosted.md) gibt es die verlinkten Seiten nur auf Englisch.

## Einrichten { #start-here }

<div class="grid cards" markdown>

- :material-server-outline:{ .lg .middle } **[Installation](../installation.md)**

    ---

    Docker Compose, HTTPS, erstes Konto · [Gehostet oder mit Partner](hosted.md)

- :material-database-outline:{ .lg .middle } **[Sicherungen und Updates](../backups.md)**

    ---

    Sichern, wiederherstellen, auf eine neue Version wechseln

- :material-shield-check-outline:{ .lg .middle } **[Proxy und Zertifikat](../server-setup.md)**

    ---

    Eigener Reverse Proxy, Härtung, Signaturzertifikat

- :material-login:{ .lg .middle } **[Anmeldung mit Kontext](../kontext.md)**

    ---

    OpenID Connect, Schreibzeug als „Dokumente“

- :material-monitor:{ .lg .middle } **[Desktop-App](../desktop.md)**

    ---

    Dateien auf deinem Rechner, ohne Server

- :material-lifebuoy:{ .lg .middle } **[Fehlersuche](../troubleshooting.md)**

    ---

    Anmeldung schlägt fehl, Dokumente öffnen nicht

</div>

## Nutzen { #using-it }

<div class="grid cards" markdown>

- :material-file-word-outline:{ .lg .middle } **[Dokumente, Tabellen und Folien](../editors.md)**

    ---

    Formate, Serienbrief, Diagramme, Bildschirmpräsentation, Drucken

- :material-file-document-outline:{ .lg .middle } **[Dateien und Versionen](../files.md)**

    ---

    Ordner, Wiederherstellen, Papierkorb, Vorlagen, Archiv

- :material-account-group-outline:{ .lg .middle } **[Zusammenarbeiten](../collaboration.md)**

    ---

    Mehrere Personen, Kommentare, verlorene Verbindung

- :material-file-certificate-outline:{ .lg .middle } **[PDFs](../pdf.md)**

    ---

    Formulare, Unterschriften, Schwärzen, Scans

- :material-language-markdown-outline:{ .lg .middle } **[Markdown- und Textdateien](../text.md)**

    ---

    Markdown schreiben, die Datei bleibt, wie sie ist

- :material-receipt-text-outline:{ .lg .middle } **[E-Rechnungen](../e-invoice.md)**

    ---

    ZUGFeRD aus deiner Rechnung

</div>

### Konten, Assistenten und Zugang { #accounts-and-help }

<div class="grid cards" markdown>

- :material-key-outline:{ .lg .middle } **[Konten und Freigaben](../accounts.md)**

    ---

    Teilen, Registrierung, Konten verwalten

- :material-robot-outline:{ .lg .middle } **[KI-Assistenten](../mcp.md)**

    ---

    Claude Code und andere MCP-Programme

- :material-human:{ .lg .middle } **[Barrierefreiheit](../accessibility.md)**

    ---

    Tastatur, Screenreader, hoher Kontrast

</div>

## Entwickeln { #how-it-is-built }

<div class="grid cards" markdown>

- :material-sitemap-outline:{ .lg .middle } **[Architektur](../architecture.md)**

    ---

    Wie die Teile zusammenspielen · [Dateien-API](../files-api.md)

- :material-code-tags:{ .lg .middle } **[Entwicklung](../development.md)**

    ---

    Aus dem Quellcode bauen, Prüfungen, Releases

- :material-source-pull:{ .lg .middle } **[Mitwirken](../mitwirken.md)**

    ---

    Fehler melden, eine Aufgabe übernehmen

</div>

## Browser { #browsers }

Aktuelle Desktop-Versionen dieser Browser funktionieren:

| Browser | Getestet |
|---|---|
| Chrome, Edge und andere Chromium-Browser | bei jeder Änderung, alle End-to-End-Tests |
| Firefox | jede Nacht die wichtigsten Abläufe in jedem Editor, zwei Personen in einer Datei, die Dateiseiten |
| Safari | jede Nacht in Playwrights WebKit unter Linux, dieselben Abläufe |

Die Desktop-App nutzt unter Windows WebView2, unter macOS WebKit und unter Linux ihr eigenes Chromium.
