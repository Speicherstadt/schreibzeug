---
title: "Files API"
description: >-
  The HTTP API of Schreibzeug for files, versions, shares and signature requests, links from other apps and saving to
  an archive.
---

# The files API { #files-api }

For developers and operators who connect another program.

## API { #api }

Everything under `/api`; bodies are JSON unless stated otherwise. Every route except `/health`, `/info`, Better Auth's
`/auth/*`, `GET /invites/:token`, the routes under `/sign/:token` (the link alone, [below](#signing-routes)) and
`DELETE /sessions` (only with a token from Kontext, [Kontext](kontext-internals.md#tokens-from-kontext)) needs a session or a
personal access token and acts for its user ([Accounts](accounts.md), [MCP server](mcp-internals.md#access-tokens)).

Errors are `{ "error": { "kind", "message" } }`, where `kind` is one of `not_found` (404), `invalid` (400),
`unauthorized` (401), `forbidden` (403: the role is not enough), `not_a_folder` (422), `name_taken` and `conflict`
(409), `too_large` (413), `internal` (500), from `POST /files/import` also `link_expired` (410) and `upstream_failed`
(502), from `POST /files/:id/archive` also `upstream_failed` and `upstream_refused` (502), and from the routes under
`/sign/:token` also `too_many_requests` (429, [below](#signing-routes)).

An expected error also carries a `code` that names its message (`API_MESSAGES` in `packages/files-api`, or a refusal
of `packages/pdf-sign`), such as
`{ "kind": "name_taken", "code": "name_taken", "message": "In diesem Ordner gibt es schon etwas mit diesem Namen." }`:
the message is German, and the web app shows its own words for the code in the interface's language.

An error that names another one carries it as `cause` (`{ "code", "message" }`, so far only `archive_partly`). An
error without a code, such as a request that fails its schema, has only the message. A client reads a code it does not
know as a string and shows the message.

Only the uploads (`POST /files`, `PUT /files/:id/content`, `POST /files/:id/media`, `POST /files/:id/archive`) take
bodies up to `SCHREIBZEUG_MAX_UPLOAD_MB`.

Better Auth's `/auth/*` answers a body over 64 KB with `413` before reading it, and every other route one over 16 MB
(`src/limits.ts`): Bun's own limit is set for the uploads, and Better Auth reads a JSON body in full before it checks
who is asking.

Every node in a response carries `role`, what the user may do with it: `owner`, `edit` or
`view`.

| Route | What it does |
|---|---|
| `GET /nodes?parent=root\|<id>` | A folder: the folder, its path from the root (for a shared folder, from the folder that was shared), its children (folders first, by name) |
| `GET /nodes/:id` | A node |
| `PATCH /nodes/:id` | Rename (`name`; needs edit and the folder it is in, [Sharing](accounts-internals.md#sharing)) and/or move (`parentId`, owner only) |
| `POST /nodes/:id/trash` | Move to the trash |
| `POST /nodes/:id/restore` | Bring back from the trash |
| `DELETE /nodes/:id`, `DELETE /trash` | Delete an entry of the user's own trash for good, or all of them ([Trash](files-internals.md#trash)); `404` for a node that is not an entry there |
| `GET /trash`, `GET /recent` | What is in the trash; files by last change (both only the user's own) |
| `GET /storage` | How much space there is, [below](files-internals.md#storage) |
| `GET /search?q=` | Nodes whose name contains `q`, regardless of upper and lower case: the user's own and what is in or below what is shared with them, files first, at most 51 (one more than the 50 shown says the list was cut); each with `path`, the names of the folders it lies in, [below](files-internals.md#search) |
| `GET /nodes/:id/shares` | Who the node is shared with (owner only) |
| `PUT /nodes/:id/shares` | Share with the account behind `email` or change its `role` (`edit`, `view`) |
| `DELETE /nodes/:id/shares/:userId` | Revoke a share |
| `GET /shared` | What others have shared with the user, with `ownerName` |
| `GET /nodes/:id/invites` | The node's links that are still valid (owner only) |
| `POST /nodes/:id/invites` | A new link (`role`, `days`: 1, 7 or 30) |
| `DELETE /nodes/:id/invites/:token` | Delete a link |
| `GET /invites/:token` | What a link shares (`nodeName`, `kind`, `ownerName`, `role`, `expiresAt`); **no session needed** |
| `POST /invites/:token/accept` | Accept a link: a share with its role, never weaker than one the user already has |
| `POST /folders` | New folder (`parentId`, `name`) |
| `POST /files` | Upload (multipart: `file`, optional `parentId`) |
| `POST /files/import` | A copy of the file behind another app's link as a new file (`url`, optional `name`, `parentId`), [below](#opening-a-file-from-another-app) |
| `POST /files/blank` | New file (`parentId`, `name`, `format`: `docx`, `xlsx`, `pptx`, or `md` and `txt`, which are empty) |
| `GET /files/:id/content[?version=n]` | The bytes of the newest or a specific version, as a download (`Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`) |
| `PUT /files/:id/content` | Save: the body becomes a new version; from a shared session with `x-schreibzeug-session-save` and `x-schreibzeug-session-member` (409 if the relay knows the copy to be old; the edit role is checked first, so whoever lacks it gets 404/403, whatever state the session is in), see [Collaboration](collaboration-saving.md#saving). With `If-Match: "<sha256>"` only as long as the content of the newest version has this SHA-256, otherwise 409 (the text editor, [Markdown and text files](text.md#saving)); a malformed one gives 400 |
| `GET /files/:id/versions` | All versions, newest first, each with who saved it ([who saved a version](files-internals.md#version-authors)) |
| `POST /files/:id/media` | Store an image inserted into the file while editing (PNG, JPEG, GIF, BMP, by its first bytes); answers with its name, `<sha256>.<ext>`. Needs `edit` |
| `GET /files/:id/media/:name` | That image, for everyone who may see the file; only images that were inserted into this file, never another blob by its hash; with `X-Content-Type-Options: nosniff` |
| `POST /files/:id/copy` | A copy of the newest version, named “… (Kopie).docx” (“… (Copy).docx” when `Accept-Language` asks for English first, as the web app does in English), next to the original if the user may add something there, otherwise in their own files |
| `POST /files/:id/versions/:number/restore` | Make an older version the newest again (as a new version; the ones in between stay) |
| `PATCH /files/:id/versions/:number` | `{ "kept": true }` protects a version from [thinning](files-internals.md#versions), `false` releases it again (edit) |
| `POST /files/:id/archive` | Sends the newest version as PDF/A and/or the file itself to the archive and keeps it (edit), [below](#saving-to-an-archive) |
| `GET /health` | `{ "ok": true }` on HTTP 200. On the hosted server, HTTP 503 returns `{ "ok": false, "failed": [...] }` with one or both component names (`database`, `dataDir`). See [Health check](installation.md#the-image). |
| `GET /info` | `{ "mode": "server" }`, with `oidc: { name }` if a sign-in provider is set up, `embedOrigin` if a website may show the app in a frame ([Kontext](kontext.md)), and `archive: { name? }` if documents can be [saved to an archive](#saving-to-an-archive); the local server of the desktop app answers `{ "mode": "local", "rootName" }` ([Desktop app](desktop-internals.md#files-on-this-computer)). **No session needed** |

More routes, described where they belong:

| Route | Where |
|---|---|
| `GET /tokens`, `POST /tokens`, `DELETE /tokens/:id` | Personal access tokens, only with a session ([MCP server](mcp-internals.md#access-tokens)) |
| `POST /files/:id/agent`, `GET /files/:id/outline` | A job for the open editor ([MCP server](mcp-internals.md#editing-in-the-open-tab)) |
| `GET /collab/:fileId` (WebSocket) | The editing session of a file ([Collaboration](collaboration.md)) |
| `GET /agent/:fileId` (WebSocket) | An open editor that accepts jobs ([MCP server](mcp-internals.md#editing-in-the-open-tab)) |
| `DELETE /sessions` | Kontext signs someone out everywhere ([Kontext](kontext-internals.md#tokens-from-kontext)) |
| `POST /files/:id/signature-requests`, `GET /files/:id/signature-requests`, `GET /signature-requests/:id/content`, `DELETE /signature-requests/:id` | Requesting signatures on a PDF, owner only ([below](#signing-routes)) |
| `GET /sign/:token`, `GET /sign/:token/content`, `POST /sign/:token/sign`, `POST /sign/:token/decline` | Signing with a link, without a session ([below](#signing-routes)) |
| `/mcp` (outside `/api`) | The MCP endpoint ([MCP server](mcp-internals.md#the-endpoint)) |

### Requesting signatures { #signing-routes }

What they do is described under [Signatures from others](pdf-signatures.md#signatures-from-others). Bodies
and answers are the schemas in `packages/files-api/src/signing.ts`.

| Route | What it does |
|---|---|
| `POST /files/:id/signature-requests` | A request (`signers`: 1–10 of `{ name, email, fields }`, 1–20 fields each as `{ page, x, y, width, height }`, shares of the page as shown; `days`: 1, 7 or 30; `version`: the version the person saw; `ordered`: sign in the order of `signers`, default `false`). Owner only; `400` for a file that is not a PDF or fields the PDF does not take, `409` if a newer version was saved, or if the file's open editing session holds another version than `version` (it was saved from outside the editor the dialog runs in: open the file again) |
| `GET /files/:id/signature-requests` | The file's requests, newest first, each with `ordered` and each person with their link and status. Owner only, not with a token that may only read |
| `GET /signature-requests/:id/content` | The request's PDF as signed so far. Owner only |
| `DELETE /signature-requests/:id` | Cancels an open request; an ended one stays as it is. Owner only |
| `GET /sign/:token` | What the person learns: `fileName`, `requesterName`, `signerName`, `expiresAt`, their `fields`, `waitingFor` (how many before them have yet to sign, in a request in order; no names). **No session needed** |
| `GET /sign/:token/content` | The request's PDF, as a download. **No session needed** |
| `POST /sign/:token/sign` | `{ strokes }`: at most 1 MB, 200 strokes and 20,000 points; answers `{ completed }`, `409` while others before the person have yet to sign. **No session needed**, but a page of this server or a trusted origin |
| `POST /sign/:token/decline` | `{ reason? }` ends the request. **No session needed**, but a page of this server or a trusted origin |

Every route under `/sign/:token` answers `404` with the same message for a link that does not
hold, whatever the reason, and `429` with `Retry-After` when a link or a client address asks too
often ([how often](pdf-signatures.md#signatures-from-others)).

## Opening a file from another app { #opening-a-file-from-another-app }

Another app can hand over a file with a link, such as an archive's “Öffnen mit Schreibzeug” (open with Schreibzeug)
button. It opens `/open?url=<link>&name=<file name>` in the web app (both URL-encoded); the page asks the person to
sign in first if needed, has the server fetch the file (`POST /api/files/import`) and opens the new file in its
editor.

Schreibzeug edits a copy in the user's files; the original stays in the other app. Whoever manages the archive enters
`https://<schreibzeug>/open?url={url}&name={name}` as the address.

The server only fetches links on an origin from `SCHREIBZEUG_IMPORT_ORIGINS`
([Installation](installation.md#settings)); without the variable the route answers `404` and fetches nothing. A link
must be `http(s)`, without a user name or password, and lie exactly on one of these origins (`src/files/import.ts`),
so that nobody can make the server fetch addresses in its own network. Redirects are not followed.

The download may take 60 seconds and be at most `SCHREIBZEUG_MAX_UPLOAD_MB` in size, counted as the bytes arrive, not
by `Content-Length`. Then the file is stored like an upload.

The name is `name` if it is a valid name, otherwise the one from the response's `Content-Disposition`,
otherwise “Datei”; a name without a known extension gets the one for the `Content-Type`. If it is taken in the
folder, the file becomes “Name (2).ext”, “Name (3).ext” and so on.

| Response | When |
|---|---|
| `201` with the new node | Stored |
| `404 not_found` | `SCHREIBZEUG_IMPORT_ORIGINS` is not set |
| `403 forbidden` | The link's origin is not allowed |
| `410 link_expired` | The other app answered `404` or `410`: the link has expired or the file was deleted |
| `413 too_large` | Larger than `SCHREIBZEUG_MAX_UPLOAD_MB` |
| `502 upstream_failed` | Not reachable, too slow, a redirect or another error |

## Saving to an archive { #saving-to-an-archive }

A server can be set up with an archive that keeps finished documents as unalterable originals, such as a quote that
was sent or a signed contract, for example [Belegt](https://github.com/Speicherstadt/belegt), a self-hosted archive
for GoBD (German record-keeping rules).

Then the “File” menu of every editor that can create a PDF (documents, spreadsheets, presentations, PDFs) has the
entry “Save to archive…” (`Save to <name>…` with `SCHREIBZEUG_ARCHIVE_NAME`) for everyone who may edit the file.

The dialog sends the saved version as PDF/A, the same that “Download as PDF/A” creates
([PDF and printing](engine-documents.md#pdf-and-printing)), and, if wanted, the Office file itself; afterwards it links each new
document in the archive.

Changes not yet saved are saved first, so the archive gets a saved version, and that version is then
[kept](files-internals.md#versions): thinning never removes what is in the archive.

The browser creates the PDF/A and sends it with the version number to `POST /api/files/:id/archive` (multipart: `pdf`,
`original=true`, `version`).

The server checks the PDF briefly (it starts with `%PDF-`, at most `SCHREIBZEUG_MAX_UPLOAD_MB`), takes the original
from the blob store and sends each file as a document of its own to `<archive>/api/dokumente` (multipart field
`datei`, `Authorization: Bearer <SCHREIBZEUG_ARCHIVE_TOKEN>`, 60 seconds each; `src/files/archive.ts`).

Redirects are not followed, so the key only reaches `SCHREIBZEUG_ARCHIVE_URL`; it never goes to the browser, into a
response or into the log. The archive answers each document with JSON that contains its `id`; its page is
`<archive>/dokumente/<id>`. The response to the browser is
`{ "version", "documents": [{ "kind": "pdf" | "original", "name", "id", "url" }] }`.

Every upload is a new document in the archive, even if the same version goes twice.

Edit rather than view is required, because the version is kept. In the archive the key needs
the right “schreiben” (write); one that may only read is rejected.

| Response | When |
|---|---|
| `201` | In the archive; the version is kept |
| `400 invalid` | Nothing selected, or the body is not a PDF |
| `403 forbidden`, `404 not_found` | The user may only view the file or not at all; `404` also without `SCHREIBZEUG_ARCHIVE_URL` and `_TOKEN` |
| `409 conflict` | Someone has saved a newer version in the meantime; saving again sends that one |
| `413 too_large` | Larger than `SCHREIBZEUG_MAX_UPLOAD_MB`, or the archive answered `413` |
| `502 upstream_refused` | The archive answered `401` or `403`: whoever manages the server has to check the key |
| `502 upstream_failed` | Not reachable, too slow, a redirect, a response without `id`, or another error |

If the PDF went through and the original fails afterwards, the message says that the PDF is in the archive
(code `archive_partly`, with the original's error as `cause`), and the version is kept.

## Running it { #running-it }

| Variable | Default |
|---|---|
| `SCHREIBZEUG_DATA_DIR` | `data`: the database `schreibzeug.db`, the blobs in `blobs/`, the generated `auth-secret` and `signing-certificate.p12` |
| `PORT` | `3000` |
| `SCHREIBZEUG_MAX_UPLOAD_MB` | `512` |
| `SCHREIBZEUG_IMPORT_ORIGINS` | not set: no file is fetched from links, [above](#opening-a-file-from-another-app) |
| `SCHREIBZEUG_ARCHIVE_URL`, `SCHREIBZEUG_ARCHIVE_TOKEN`, `SCHREIBZEUG_ARCHIVE_NAME` | not set: nothing is saved to an archive, [above](#saving-to-an-archive) |
| `SCHREIBZEUG_SIGNING_P12`, `SCHREIBZEUG_SIGNING_PASSWORD`, `SCHREIBZEUG_TSA_URL` | not set: PDFs are signed with a self-signed certificate, without a timestamp ([Installation](server-setup.md#signing-certificate)) |
| `SCHREIBZEUG_OPEN_SIGNUP`, `SCHREIBZEUG_AUTH_SECRET`, `SCHREIBZEUG_TRUSTED_ORIGINS`, `SCHREIBZEUG_TRUSTED_PROXIES` | see [Accounts](accounts.md) |
| `SCHREIBZEUG_URL`, `SCHREIBZEUG_EMBED_ORIGIN`, `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_NAME` | see [Schreibzeug in Kontext](kontext.md#settings) |
| `SCHREIBZEUG_WEB_DIR` | not set: only the API. The built web app (`apps/web/dist`, after `bun run build`), served next to it, so that one address serves app and API (every file with `X-Content-Type-Options: nosniff`, so a browser never takes it for another type); the [desktop app](desktop.md) opens this address |

The image `tristanteu/schreibzeug` (`docker/Dockerfile`) contains the server and the built web app
with its engine, with the data in `/data` (`SCHREIBZEUG_WEB_DIR=/app/web`, port 3000). **Actions →
Release** publishes it on Docker Hub and as `ghcr.io/speicherstadt/schreibzeug` when a
`v*` tag is pushed; to build it yourself, `docker build -f docker/Dockerfile .`
([Installation](installation.md)).

`bun run server` starts it with reload; on startup it applies the migrations in `apps/server/drizzle`. After a change
to the schema, `bun run --filter @schreibzeug/server db:generate` writes the next migration. drizzle-kit 0.31 puts the
expressions of an SQLite index in quotes like column names; check generated indexes on expressions (such as
`nodes_name_per_parent` in `0000_init.sql`, corrected by hand).

It also leaves out `ON DELETE` of a column added with a reference (`0008_version_authors.sql`, added by hand).
