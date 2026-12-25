# Changelog

What changed for people who use or run Schreibzeug, newest first. Images:
`tristanteu/schreibzeug:<version>` on Docker Hub (also `ghcr.io/speicherstadt/schreibzeug`);
installers: the [releases](https://github.com/Speicherstadt/schreibzeug/releases). How to update:
[installation](https://schreibzeug.app/installation.html#updates).

## Unreleased

- **PDFs, appending pages together**: when two people append a PDF at the same moment, all pages are in the
  saved file, and undo takes back only your own appended PDF. Before, pages of the other person could be
  missing in the file although both saw "Gespeichert". The editor also keeps working when someone undoes
  adding a page that another person has removed or moved.
- **Undo with several people** no longer deletes what someone else wrote. It could, in every editor, after
  one person alone had undone something already saved and then someone joined. In a spreadsheet, entries
  saved before that undo could also be missing for whoever joined later, and from the file.
- **Delete an account**: admins delete an account in the settings under “Accounts” and choose what
  happens to its files: transfer them to another account, with versions, shares, links and signature
  requests, or delete them for good at once. The dialog says beforehand how many files and signature
  requests there are. An admin can delete their own account as long as there is another admin who is
  not locked ([accounts](https://schreibzeug.app/accounts.html#deleting-an-account)). The database gets
  one column on the first start (migration 0011); nothing to do.
- **Deleting for good**: entries in the trash are deleted one by one ("Endgültig löschen") or all
  at once ("Papierkorb leeren"). With the new setting `SCHREIBZEUG_TRASH_DAYS` the server does so
  by itself after that many days, in every account and without announcing it to the users; without
  it nothing is deleted on its own ([files](https://schreibzeug.app/files.html#trash)).
  `deploy/compose.yaml` does not pass this setting on: add it under `environment:` of the
  `schreibzeug` service there, a value in `deploy/.env` alone does nothing.
- **Signed by the server**: after each signature through a link the server signs the PDF with a
  certificate of its own, so that a later change shows. Without any setup it makes a self-signed
  one on its first start, `signing-certificate.p12` in the data folder, which belongs in the
  backup. New settings: `SCHREIBZEUG_SIGNING_P12` and `SCHREIBZEUG_SIGNING_PASSWORD` for a
  certificate of your own (RSA), `SCHREIBZEUG_TSA_URL` for a timestamp on every signature of the
  server (while that service does not answer, no one can sign through a link)
  ([certificate](https://schreibzeug.app/installation.html#signing-certificate)). As above, with
  `deploy/compose.yaml` they go under `environment:`, and a certificate file needs a mount.
  Signing with a certificate file ("Digital signieren …") makes a PAdES signature now, too.
- **Typing goes on in the document** after the search bar or a dialog closes, after a menu, the
  context menu or a toolbar used with the mouse in an editor, and after an entry chosen in the menu
  bar with the keyboard; otherwise a button or list used with the keyboard keeps the focus or gets
  it back. On touch screens the document gets the focus back only after Escape. A new text box in a
  PDF takes what you type at once, and Ctrl+F with the search bar open puts the cursor back into
  the search field.
- **Light and dark theme**: checkboxes, radio buttons, date fields, lists and scrollbars follow it,
  and inside Kontext so does the formula bar of a sheet (not in Safari, where it still follows the
  device); errors have one red that stays readable in both.
- **Two comments on one cell**: when two people comment on the same cell of a sheet at the same moment, the
  second comment becomes a reply to the first, and both texts are in the file; before, one was lost when
  saving. Files that already have two comments on a cell stay as they are.
- **Saving a sheet with an open cell**: "Speichern", Ctrl+S and downloading take along what is typed in a
  cell not left yet, and typing goes on in it. If the cell cannot take the text yet, such as a formula just
  begun, it counts as unsaved and the browser asks before the tab closes. An open cell no longer makes a new
  version every few seconds.
- **Fixes**: "Ersetzen", "Alle ersetzen", Enter and the arrows of the search bar no longer collide
  with the search that waits for your typing to pause; autosave also waits while you type in a text
  box on a PDF page. After an undo and a restart of the server, "Gespeichert" no longer shows while
  the newest version still holds what was undone; the database gets one column on the first start
  (migration 0012), nothing to do.
- **Signing and requesting signatures**: an error from the server stays in view, the dialog for
  signing stays open while the signature is being sent (without an answer, for 30 seconds), and
  without a network it says so at once instead of sending later.
- **Two people in one cell**: whoever starts typing in a cell of a sheet first gets it. The other
  person's entry disappears at once, and both see the same value, as does the file; before, each kept
  seeing their own ([shared editing](https://schreibzeug.app/collaboration.html#two-in-one-cell)).
- **Security, shared editing**: one account can no longer keep the server so busy that everyone else
  has to wait. Each account gets a share of the server's time, and very large questions for locks cost
  less ([shared editing](https://schreibzeug.app/collaboration.html)).
- Added to the Home Screen or the Dock in Safari, Schreibzeug has its own icon.
- The engine is Euro-Office 9.3.10.
- Dependency updates (Bun 1.5 in the image).

**Upgrading:** behind your own nginx add `proxy_read_timeout 150s;` and reload it
([reverse proxy](https://schreibzeug.app/installation.html#behind-a-reverse-proxy)), otherwise an
open document loses its connection after 60 seconds without typing. With the Caddy from `deploy/`
there is nothing to do.

## 0.1.39 – 2026-12-20

- Desktop app: the AppImage carries its icon where the
  [AppImage catalog](https://appimage.github.io/Schreibzeug/) looks for it.
- Dependency updates.

## 0.1.38 – 2026-12-18

- Desktop app: its own start page, dialogs, error messages and the macOS menu are in English,
  unless the system is in German (before: German only)
  ([desktop](https://schreibzeug.app/desktop.html)).

## 0.1.37 – 2026-12-18

- Desktop app: the AppImage names search words and office categories for the AppImage catalog and
  software centers.

## 0.1.36 – 2026-12-18

- Desktop app: the AppImage carries a description, screenshots and links for the AppImage catalog.

## 0.1.35 – 2026-12-16

- **Signatures from others**: the owner of a PDF asks up to ten people to sign it, "Kommentieren →
  Unterschriften anfordern …". Each signs through a link without an account, in the fields set for
  them, or declines, which ends the request; if the owner chooses, one after another. Schreibzeug
  sends no mail: the owner passes the links on. When all have signed, the result is a new PDF
  beside the original ([PDFs](https://schreibzeug.app/pdf.html#signatures-from-others)).
- **Signing on this device**: "Hier unterschreiben lassen" opens a person's link in a new tab, to
  hand them your tablet or phone
  ([PDFs](https://schreibzeug.app/pdf.html#signing-on-this-device)).
- **Several digital signatures**: a signed PDF can be signed again, and the earlier signatures stay
  valid ([PDFs](https://schreibzeug.app/pdf.html#digital-signatures)).
- **Install as an app**: Schreibzeug from your server installs from the browser, in its own window
  with its own icon; it does not work offline
  ([installation](https://schreibzeug.app/installation.html#install-as-an-app)).
- **Searching and sorting**: a search field finds files and folders by name (key `/`); the file
  list sorts by name, date and size. Download and "Kopie erstellen" are new in the list; with
  rename, move, versions and trash they are in the "…" menu of each row
  ([files](https://schreibzeug.app/files.html#file-list)).
- **Versions** name who saved them, and "Ansehen" opens an older one read-only before you restore
  it ([files](https://schreibzeug.app/files.html#versions)). Versions saved before the update have
  no name.
- **Backup while the server runs**: `bun apps/server/src/backup.ts /data/backup` in the container
  ([installation](https://schreibzeug.app/installation.html#backups)).
- **Health check**: `/api/health` checks the database and the data folder and answers 503 with what
  failed, so the container turns unhealthy when one of them does
  ([installation](https://schreibzeug.app/installation.html#health-check)).
- **Content-Security-Policy**: the server sends it, with `nosniff` and `Referrer-Policy`, whatever
  proxy is in front; of these headers `deploy/Caddyfile` now sets only HSTS
  ([installation](https://schreibzeug.app/installation.html#hardening)).
- **Errors in the interface's language**: with the interface in English, the server's messages show
  in English too (a few, such as a name with a forbidden character, stay German), and a copy is
  named "(Copy)". The API's expected errors now carry a `code` (a request that fails validation
  has only its message); `message` stays German.
- **Shared editing survives a server restart**: the changes of an open session are written to the
  database as they come. After a restart, open editors reconnect and go on instead of reopening
  the document, and changes no saved version holds yet are not lost.
- **Accounts**: everyone with a password changes it in the settings; that signs out their other
  devices, personal access tokens stay valid. The first account of a server is admin: admins see
  “Accounts” in the settings, lock and unlock accounts (a locked account is out everywhere, also
  with an access token or through Kontext), pass on the admin role and make a link to reset
  someone's password, which they pass on themselves; it works once and for 24 hours.
- **Image for arm64**: `tristanteu/schreibzeug` runs on ARM servers and on a Raspberry Pi with a
  64-bit system, without emulation. Docker picks the right one; nothing to change.
- **On a phone**: signing out is in the menu behind your initials, at the top.
- **E-invoices** are checked for more: a VAT ID without its country prefix and required fields of
  control characters only are refused. The XML is now written by `@speicherstadt/einvoice`, as in
  Haben: it names the business process (BT-23), and without an IBAN it carries no payment
  reference (BT-83), also from the MCP tool `einvoice_xml`
  ([e-invoices](https://schreibzeug.app/e-invoice.html)).
- **Fixes**: a tab from an earlier session no longer marks a new shared session as saved; autosave
  waits while you type in a form field of a PDF; in Firefox the name box of a spreadsheet keeps the
  focus, and in Firefox and Safari the filter button opens its dialog; copy buttons say when
  copying failed.
- Desktop app: security fixes in serde_json
  ([RUSTSEC-2026-0649](https://rustsec.org/advisories/RUSTSEC-2026-0649.html),
  [RUSTSEC-2026-0650](https://rustsec.org/advisories/RUSTSEC-2026-0650.html)).

**Upgrading:**

- Make a backup first,
  [with the server stopped](https://schreibzeug.app/installation.html#with-the-server-stopped):
  0.1.32 has no backup script yet. On the first start the database is brought up to date
  (migrations 0006 to 0010: tables for signature requests, the author of each version, open
  editing sessions, admins) and never back: to return to 0.1.32, restore the backup.
- The update makes the oldest account of the server admin. To have someone else as admin, that
  admin passes the role on in the settings.
- With `deploy/`: after `git pull`, restart Caddy, so that it reads the new `Caddyfile`
  (`docker compose -f deploy/compose.yaml up -d --force-recreate caddy`).
- Your own reverse proxy passes `Content-Security-Policy`, `X-Content-Type-Options` and
  `Referrer-Policy` through instead of replacing them
  ([installation](https://schreibzeug.app/installation.html#behind-a-reverse-proxy)).
- Every browser loads the editing engine once again (about 15 MB compressed).

## 0.1.34 – 2026-12-16

Tagged only; no image or release was published. Its changes came out with 0.1.35.

## 0.1.33 – 2026-12-16

Tagged only; no image or release was published. Its changes came out with 0.1.35.

## 0.1.32 – 2026-12-07

- **Sign-in**: new passwords need at least 12 characters (before: 8). The limit on sign-in and
  sign-up tries is always on. A sign-in through OpenID Connect no longer links an existing account
  by its e-mail address alone, and the provider's tokens are no longer stored in the database.
- The MCP endpoint refuses requests from a foreign origin.

**Upgrading:** the 12 characters apply to passwords set from now on. With OpenID Connect
(Kontext), a person whose account has a password and is not linked yet signs in with the password
once; the sign-in page then links it.

## 0.1.31 – 2026-12-04

- **Documentation in English only**: [schreibzeug.app](https://schreibzeug.app/) and the README are
  English only; the German pages are gone. Links to the former German pages under `/de/` lead to the
  same page. The app itself stays in German and English.
- Dependency updates, among them a security fix in node-forge (1.4.4).

## 0.1.30 – 2026-11-27

- The navigation shows the version that runs, small beside "Schreibzeug". Drop-down lists have the
  same arrow everywhere, with room to the edge.

## 0.1.29 – 2026-11-24

- Desktop app: it registers as an editor for Office, OpenDocument, PDF, Markdown and text files and
  opens the file the system hands to it.

## 0.1.28 – 2026-11-24

- On a phone every editor runs in the engine's mobile mode: the keyboard opens after a tap and
  stays closed while scrolling, and touch targets, zoom and cell editing fit a finger. Tablets and
  computers stay as before.

## 0.1.27 – 2026-11-23

- iPhone and iPad: the keyboard opens after a tap into the text.

## 0.1.26 – 2026-11-23

- Shared text documents: each person's name over their cursor.
- Touch screens: smoother scrolling, pages drawn while they glide after a flick, and text in the
  mobile view at a readable size.

## 0.1.25 – 2026-11-20

No change for users: dependency updates.

## 0.1.24 – 2026-11-19

- **Documentation in German only**: [schreibzeug.app](https://schreibzeug.app/) and the README are
  German only; the English pages are gone. The app itself stays in German and English. (English
  again since 0.1.31.)

## 0.1.23 – 2026-11-19

Image only: the Linux installers failed to build, so there are no desktop installers and no GitHub
release. It brings the changes of 0.1.22:

- **Saving to an archive**: with the new settings `SCHREIBZEUG_ARCHIVE_URL` and
  `SCHREIBZEUG_ARCHIVE_TOKEN` (and optionally `SCHREIBZEUG_ARCHIVE_NAME`), "Datei → Im Archiv
  ablegen …" sends the saved version of a document as PDF/A, and on request the Office file too, to
  an archive such as Belegt, links to the new documents there and keeps that version. The token
  stays on the server; without the settings nothing changes
  ([files](https://schreibzeug.app/files.html#saving-to-an-archive)).
- **Opening a file from another app**: an app such as an archive can open
  `https://<schreibzeug>/open?url={url}&name={name}`; Schreibzeug fetches a copy of the file behind
  the link into your files and opens it in its editor, after signing in if needed. Only links on the
  origins in the new setting `SCHREIBZEUG_IMPORT_ORIGINS` are fetched; without it nothing changes
  ([files](https://schreibzeug.app/files.html#opening-a-file-from-another-app)).
- The engine is Euro-Office 9.3.8.
- The project moved to the Speicherstadt organization; the documentation is at
  [schreibzeug.app](https://schreibzeug.app/).

**Upgrading:** on GitHub's registry the image is now `ghcr.io/speicherstadt/schreibzeug`; older
versions stay at `ghcr.io/firsttris/schreibzeug`, which gets no new ones. Docker Hub
(`tristanteu/schreibzeug`) stays the same.

## 0.1.22 – 2026-11-18

Tagged only; the image job was refused before it started, so no image or release was published.
Its changes came out with 0.1.23.

## 0.1.21 – 2026-11-11

Image only: the Linux desktop build was cancelled, so there are no desktop installers and no
GitHub release.

- **Container hardening**: `deploy/compose.yaml` and the `docker run` examples start the server
  read-only except `/data` and `/tmp`, without capabilities and with `no-new-privileges`. The image
  leaves out the peer dependencies and with them the build tools (vite, vitest, drizzle-kit,
  esbuild): `node_modules` 314 instead of 432 MB. Your own `docker run` or compose file keeps
  working; take over the new flags to harden it
  ([installation](https://schreibzeug.app/installation.html#hardening)).
- **Image on Wolfi** instead of Debian, as Kontext: current system packages and few known
  vulnerabilities. The user `bun` keeps uid 1000; nothing to do on update.
- Security fixes in node-forge (1.4.3) and fast-xml-parser (5.12.0).

## 0.1.20 – 2026-11-10

Image only: the Linux installers failed to build, so there are no desktop installers and no GitHub
release.

- The documentation in German too, in the browser's language on a first visit.
- The converter is x2t 9.3.2+4; Caddy in `deploy/compose.yaml` is 2.11.9.

## 0.1.19 – 2026-11-04

No change for users: dependency updates.

## 0.1.18 – 2026-11-01

No change for users: dependency updates.

## 0.1.17 – 2026-11-01

- The engine is Euro-Office 9.3.7-1, the converter x2t 9.3.2+3; Caddy in `deploy/compose.yaml` is
  2.11.7.

## 0.1.16 – 2026-10-31

- Documents open faster, on a phone too: the engine loads while the file is converted, and the
  file list fetches it in advance.
- Printing works in Safari and in Chrome on Android: where the browser cannot print a PDF from the
  page, Schreibzeug prints the pages as pictures.

## 0.1.15 – 2026-10-30

No change for users: the README.

## 0.1.14 – 2026-10-30

No change for users: wording in the README and the documentation.

## 0.1.13 – 2026-10-30

- On a phone a PDF's pages take the width of the screen, without the page thumbnails beside them.
- A demo of the app without a server, in the browser.

## 0.1.12 – 2026-10-29

- **The interface in German and English**: the language chosen under *Einstellungen → Sprache*,
  else the browser's, else German.

## 0.1.11 – 2026-10-28

- **Keyboard**: F6 and Umschalt+F6 lead out of the document to the menu bar and the toolbar and
  back, as in Word and LibreOffice (Tab stays a tab in the document); each toolbar is one stop for
  Tab, with the arrow keys along its buttons
  ([accessibility](https://schreibzeug.app/accessibility.html)).

## 0.1.10 – 2026-10-28

- **Screen reader support**: *Hilfe → Unterstützung für Screenreader*, or Strg+Alt+Z in the
  document, lets the engine read out the text the cursor passes, a selection, a cell with its
  address, a slide's number and a picture's alternative text, in German. Off unless switched on,
  and then it costs nothing; remembered in the browser
  ([accessibility](https://schreibzeug.app/accessibility.html)).
- The menu bar works with the arrow keys, Home, End and Escape, as the ARIA menu bar pattern has
  it. Every page and editor is checked against WCAG 2.2 AA with axe-core.
- **Installing with Docker Compose**: `deploy/` holds `compose.yaml` (Schreibzeug and Caddy for
  HTTPS), `.env.example` and the `Caddyfile`; `git clone`, fill in `deploy/.env`, `docker compose
  up -d`, as with Kontext
  ([installation](https://schreibzeug.app/installation.html#with-docker-compose)).
  A server started with `docker run` keeps working as before.

## 0.1.9 – 2026-10-28

- **Versions are thinned out with age**: every version of the last day stays, then the newest per
  hour up to 30 days, per day up to a year, per week after that. "Version behalten" in the
  versions dialog keeps a version for good, and the newest always stays
  ([versions](https://schreibzeug.app/files.html#versions)). The bytes of dropped
  versions are removed every six hours.

**Upgrading:** the thinning applies to a file's older versions at its next save or restore, also
to versions saved before the update. To keep every version as before, set
`SCHREIBZEUG_VERSIONS=all` before you start the new image. The database gets a new column at
start (`apps/server/drizzle/0005_kept_versions.sql`).

## 0.1.8 – 2026-10-27

- On a phone the editor gives the document the room: the header is one row (back, name, save
  state, the editor's buttons, "Werkzeuge" and "Speichern"); menus, file buttons and toolbar show
  after a tap on "Werkzeuge". Text documents open in the engine's mobile view, so text is no
  longer shrunk to fit the page.

## 0.1.7 – 2026-10-27

- Storage at a glance: a bar at the foot of the navigation shows how full the server's drive is,
  the new "Speicher" section in the settings what your files, older versions and trash take, and a
  notice above the file pages warns when less than 1 GB is left.

## 0.1.6 – 2026-10-27

- Documents open faster, on a phone too: the server compresses the app and the editing engine and
  lets browsers keep the engine, and a file is converted while the engine loads.
- The file pages and the editor's header fit on a phone (from 0.1.5).

## 0.1.5 – 2026-10-27

Tagged only; no image or release was published. Its change came out with 0.1.6.

## 0.1.4 – 2026-10-26

- **Markdown notes and text files**: open, create and edit `.md` and `.txt` files, with live
  preview, split view and source view.
- Desktop app: no menu bar of its own on Windows and Linux; "Auf diesem Computer", "Ordner wählen …"
  and "Mit Server verbinden …" are in the ⋮ menu beside the name. On Linux the app brings Chromium
  (CEF) instead of WebKitGTK.
- Security fixes from an audit: changes made with a session cookie must come from Schreibzeug's own
  origin; sign-in tries are counted by an address the client cannot forge; code a document carries
  (macros, custom functions, PDF scripts) never runs; limits on request bodies, collaboration
  messages and archives; open editors close when the sign-in ends or access is taken away.
- New setting `SCHREIBZEUG_TRUSTED_PROXIES` for the reverse proxy in front of the server.

**Upgrading:**

- The server in the image now runs as the unprivileged user `bun` (uid 1000) instead of root. A
  data volume from an older image belongs to root; hand it over once with the container stopped
  ([installation](https://schreibzeug.app/installation.html#updates)), else the
  server stops at start with "attempt to write a readonly database".
- Behind an HTTPS proxy, set `SCHREIBZEUG_URL` to the address people open; without it sign-in and
  changes are refused (403).
- With sign-in through OpenID Connect (`OIDC_*`) the server no longer starts without
  `SCHREIBZEUG_URL`.
- Behind a proxy, name it in `SCHREIBZEUG_TRUSTED_PROXIES`, so the sign-in rate limit counts each
  client on its own.

## 0.1.3 – 2026-10-26

- The first published Docker image: the image build now installs the tools the engine's
  preparation needs.

## 0.1.2 – 2026-10-26

Tagged only; the image build failed (the build stage lacked the tools the engine's preparation
needs), so no image or release was published.

## 0.1.1 – 2026-10-26

The first tagged version; no image or release was published. What it holds came out with 0.1.3:

- Editors for documents (.docx), spreadsheets (.xlsx) and presentations (.pptx) on the Euro-Office
  engine, with real-time co-editing without a document server; OpenDocument files edited as they
  are, older formats opened as an Office copy.
- PDFs: fill in, comment, sign by hand or digitally, black out, rearrange pages, text recognition
  for scans, PDF/A export.
- E-invoices: a ZUGFeRD invoice from a Word invoice, the e-invoice inside a ZUGFeRD PDF as a card.
- Mail merge, templates, spell checking in German and English.
- Files with folders, versions and trash; accounts, sharing with accounts or by link.
- Sign-in through Kontext and Schreibzeug inside Kontext.
- The MCP server for AI assistants, with personal access tokens.
- The desktop app for Windows, macOS and Linux.
