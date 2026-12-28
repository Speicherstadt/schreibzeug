---
description: >-
  Install Schreibzeug on your own server with Docker Compose: settings, reverse proxy, signing
  certificate, backups, updates and troubleshooting.
---

# Installation { #installation }

Schreibzeug is a server (Bun, `apps/server`) that serves the web app, the files API, the
relay for collaboration and the MCP endpoint over one port. Everything it
stores lives in one data folder: the SQLite database `schreibzeug.db`, the file contents
under `blobs/`, `auth-secret` and `signing-certificate.p12`.

No server of your own or no IT of your own? Schreibzeug is available hosted on request or through an
IT service provider from the partner program, see [Hosted or with a partner](hosted.md).

## With Docker Compose { #with-docker-compose }

The `deploy/` folder in the repository contains what a server needs: `compose.yaml` (the
Schreibzeug server and Caddy, which fetches the HTTPS certificate from Let's Encrypt), `.env.example` and
the `Caddyfile`. The programs come from Docker Hub; nothing is built on the server. On a
server with Docker (or Podman), a DNS record for the address and ports 80 and 443 open:

```bash
# The configuration (compose.yaml, .env.example, Caddyfile); the programs come from Docker Hub
git clone https://github.com/Speicherstadt/schreibzeug /opt/schreibzeug && cd /opt/schreibzeug
cp deploy/.env.example deploy/.env
nano deploy/.env                                          # domain, email for Let's Encrypt, version
docker compose -f deploy/compose.yaml up -d schreibzeug   # only Schreibzeug, on 127.0.0.1:3000
```

Create the first account before the server can be reached from outside: on a closed server
only the first account can be created freely, by whoever comes first. It becomes the admin:
it takes over the files from the time before accounts, if there are any, and manages the
others (locks them, passes on the admin role, makes links to reset a password;
[Managing accounts](accounts.md#managing-accounts)). After that, new accounts come through
links: every link that someone creates to share a file or folder opens sign-up for the
person who follows it. With `SCHREIBZEUG_OPEN_SIGNUP=true`, anyone who can reach the server may
sign up ([Accounts](accounts.md#sign-up)). If the port is on
127.0.0.1, open it through an SSH tunnel (`ssh -L 3000:127.0.0.1:3000 <server>`, then
`http://localhost:3000`), create the account, and then start Caddy too:

```bash
docker compose -f deploy/compose.yaml up -d               # Caddy too: https://<domain>
```

Caddy is the only proxy the server trusts (`SCHREIBZEUG_TRUSTED_PROXIES`, its fixed
address in `compose.yaml`), so that sign-in attempts are counted per client
([below](#behind-a-reverse-proxy)). Port 3000 stays on 127.0.0.1 for the tunnel.

With [Kontext](kontext.md) none of this is needed: Kontext's `deploy/compose.yaml` brings
Schreibzeug along as its “Documents”, signed in through Kontext.

### The image { #the-image }

The image `tristanteu/schreibzeug` (Docker Hub, also `ghcr.io/speicherstadt/schreibzeug`) is published for amd64 and
arm64 (an ARM server, a Raspberry Pi with a 64-bit system) with every release
(`.github/workflows/release.yml`, from `docker/Dockerfile`); Docker picks the right one.
Releases from before the move to the Speicherstadt organization stay under
`ghcr.io/firsttris/schreibzeug`, which gets no new versions; switch to Docker Hub or the new name.
Every release appears under three tags (`firsttris/workflows` `docker-release.yml`): its
version (`:0.1.7`), its minor version (`:0.1`, which moves along with the newest patch release)
and `:latest`; a pre-release such as `0.2.0-rc.1` gets its version and `:next` instead.
Pin a version, as `SCHREIBZEUG_VERSION` in `deploy/.env` does, instead of using
`:latest`: an update then happens when you want it, after a look at the
[changelog](https://github.com/Speicherstadt/schreibzeug/blob/main/CHANGELOG.md) and a backup
([Updates](#updates)).

The server in the image runs as the unprivileged user `bun` (uid 1000) and writes only to
`/data`. Run one server per data folder: the collaboration sessions and the jobs
for open documents live in the server's memory ([Collaboration](collaboration.md#saving)),
so a second instance on the same data would not see the editors of the first.

### Health check { #health-check }

`GET /api/health` checks that the database can be read and that the server can write to its
configured data folder. It returns HTTP 200 when both checks pass or HTTP 503 with the names of
the failed components. The image uses this endpoint to report container health. Docker Compose
inherits that check from the image.

### Hardening { #hardening }

`deploy/compose.yaml` starts the server hardened, and so do the `docker run` examples below: the
container's file system is read-only except for `/data` and `/tmp`
(`--read-only --tmpfs /tmp`), the process has no capabilities (`--cap-drop ALL`) and cannot
gain new privileges (`--security-opt no-new-privileges:true`); with Podman Quadlet
`ReadOnly=true`, `DropCapability=ALL` and `NoNewPrivileges=true`. The image contains only the
packages the server loads at runtime, no build tools; CI starts it hardened like this, for
amd64 and arm64, and checks that every import of the server resolves (`docker/check-imports.ts`).
The image runs on [Wolfi](https://github.com/wolfi-dev/os) instead of
Debian: current system packages and few known vulnerabilities; the user `bun` keeps uid 1000,
so existing volumes stay readable.

The server sends its own security headers with every answer, whatever proxy is in front
(`apps/server/src/security-headers.ts`):

- `Content-Security-Policy` for the app, the engine's frames and its workers: scripts only from
  the server itself (`script-src 'self'`), no plugins (`object-src 'none'`), no `<base>` or form to
  another site, framed only by itself and `SCHREIBZEUG_EMBED_ORIGIN`. A script a document smuggled
  into the page does not run. What it allows beyond that, each for a reason named in the code:
  `'wasm-unsafe-eval'` (the engine and the converter are WebAssembly; it compiles WebAssembly, not
  strings as JavaScript), the three inline scripts of the engine's frame pages by their hash,
  inline styles (sdkjs writes `style` attributes), `data:` and `blob:` pictures, `blob:` requests
  (a document's pictures) and a `blob:` frame (the PDF that is printed). No `'unsafe-inline'` for
  scripts. `'unsafe-eval'` only on the pages of the text, spreadsheet and presentation editors in
  the engine's frame: a job an assistant gives the open document ([MCP](mcp.md)) is a builder script
  that sdkjs runs from a string; the app page, the PDF editor and the workers don't get it. The API
  gets `default-src 'none'; frame-ancestors 'none'`.
- `X-Content-Type-Options: nosniff` and `Referrer-Policy: same-origin`.

A proxy in front passes them on ([Behind a reverse proxy](#behind-a-reverse-proxy)).

To build the image yourself from the repository:

```bash
git clone https://github.com/Speicherstadt/schreibzeug && cd schreibzeug
docker build -f docker/Dockerfile -t tristanteu/schreibzeug .
```

The build downloads the pinned Euro-Office release and generates its fonts with a
tool for Linux x86_64, so that build stage always runs on amd64, also for the arm64 image
(`--platform linux/arm64`). On an ARM machine every build needs QEMU for it; on an amd64
machine only the arm64 image does, for its last stage. It works the same with Podman.

### Without Compose { #without-compose }

One container, behind your own reverse proxy ([below](#behind-a-reverse-proxy)):

```bash
docker run -d --name schreibzeug --restart unless-stopped \
  -p 127.0.0.1:3000:3000 -v schreibzeug-data:/data \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
  -e SCHREIBZEUG_URL=https://office.example.org \
  -e SCHREIBZEUG_TRUSTED_PROXIES=172.16.0.0/12 \
  tristanteu/schreibzeug:0.1
```

The port is published only on 127.0.0.1, for the proxy on the same machine that adds
HTTPS. Docker writes its own firewall rules for a published port, ahead of ufw or
firewalld; `-p 3000:3000` would therefore put plain HTTP on the internet, whatever the firewall
says. Set `SCHREIBZEUG_URL` to the address people open: behind HTTPS the server rejects
sign-ins and changes without it, and signing in through an OpenID Connect provider
needs it. `SCHREIBZEUG_TRUSTED_PROXIES` names the proxy the way the server in the container
sees it: the Docker network ([below](#behind-a-reverse-proxy)). Here too the first account comes first,
through the tunnel, as above.

Just for trying it out on your own computer: `docker run -d -p 127.0.0.1:3000:3000 -v
schreibzeug-data:/data tristanteu/schreibzeug`, then http://localhost:3000.

## Install as an app { #install-as-an-app }

People can install Schreibzeug from their server like an app, with a window and an icon in
the dock or start menu of its own, without the [desktop app](desktop.md): in Chrome or Edge with
“Install Schreibzeug” in the address bar, in Safari on macOS with “Share → Add to Dock”
([Apple](https://support.apple.com/guide/safari/use-web-apps-ibrw9e991864/mac)), on iPhone
and iPad with “Share → Add to Home Screen”. In Safari the app gets the Schreibzeug icon. Firefox
can do this only on Windows, from version 143, by pinning the page to the taskbar
([release notes](https://www.firefox.com/en-US/firefox/143.0/releasenotes/)), not when installed
from the Microsoft Store.

The server only needs HTTPS (or `localhost`); browsers offer nothing over plain HTTP. The
installed app is the same web app: it needs the server, works only online and updates with
it. There is no service worker, so it keeps nothing more in the browser than a tab does (the
browser's cache of the engine and the app's scripts, and what the app stores itself). Inside [Kontext](kontext.md), in the desktop app and on its
local server nothing is offered; there Kontext or the desktop app is the app.

## Settings { #settings }

All settings are environment variables (`apps/server/src/config.ts`); the image sets
`PORT=3000`, `SCHREIBZEUG_DATA_DIR=/data` and `SCHREIBZEUG_WEB_DIR=/app/web`. With Compose, the settings listed in
`deploy/.env.example` go into `deploy/.env`; any other one goes under `environment` in `deploy/compose.yaml`, because
in `.env` alone it does not reach the server. `docker compose -f deploy/compose.yaml up -d` applies a change.

| Variable | Default | |
|---|---|---|
| `SCHREIBZEUG_DATA_DIR` | `data` | The data folder: database, file contents, secret, certificate |
| `PORT` | `3000` | The port the server listens on |
| `SCHREIBZEUG_URL` | – | The address people open, e.g. `https://office.example.org`: the base for signing in through Kontext (required with `OIDC_*`), the audience of the tokens from Kontext, the links the MCP tools return, and the origin the browser's changes must come from. Set it behind an HTTPS proxy: the server itself sees `http://`, so without it the browser's `https://` origin is rejected |
| `SCHREIBZEUG_MAX_UPLOAD_MB` | `512` | The largest file that can be uploaded or saved |
| `SCHREIBZEUG_AUTH_SECRET` | generated | Signs the session cookies (at least 32 characters); without the variable one is generated and stored in the data folder |
| `SCHREIBZEUG_OPEN_SIGNUP` | `false` | `true`: anyone who can reach the server may create an account |
| `SCHREIBZEUG_TRUSTED_ORIGINS` | – | Further origins whose pages may sign in and make changes with a session, separated by commas. Rarely needed: the origin a request goes to and `SCHREIBZEUG_URL` are trusted anyway, and the desktop app shows the server's own pages |
| `SCHREIBZEUG_TRUSTED_PROXIES` | – | The reverse proxies in front of the server, as the server sees them: IP addresses or CIDR ranges, separated by commas ([below](#behind-a-reverse-proxy)) |
| `SCHREIBZEUG_WEB_DIR` | – | The built web app, served next to the API (set in the image) |
| `SCHREIBZEUG_EMBED_ORIGIN` | – | The one website that may show Schreibzeug in a frame ([Kontext](kontext.md)) |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | – | Signing in through an OpenID Connect provider, all three together ([Kontext](kontext.md)) |
| `OIDC_NAME` | `Kontext` | The name on the sign-in button |
| `SCHREIBZEUG_IMPORT_ORIGINS` | – | The origins of other apps whose links may hand over a file, e.g. `https://archive.example.org`, separated by commas; Schreibzeug fetches only from these ([Opening a file from another app](files.md#opening-a-file-from-another-app)) |
| `SCHREIBZEUG_ARCHIVE_URL` | – | The origin of an archive that documents can be saved to, e.g. `https://archive.example.org` (without a path); together with `SCHREIBZEUG_ARCHIVE_TOKEN` ([Saving to an archive](files.md#saving-to-an-archive)) |
| `SCHREIBZEUG_ARCHIVE_TOKEN` | – | The archive's API key with the right to write documents there (with [Belegt](https://github.com/Speicherstadt/belegt): a token with the right “schreiben” (write) under “Quellen und Schnittstellen” (sources and interfaces)); a secret that stays on the server |
| `SCHREIBZEUG_ARCHIVE_NAME` | – | What the interface calls the archive (`Save to <name>…`); without the variable “archive” |
| `SCHREIBZEUG_SIGNING_P12` | generated | The path of a PKCS#12 file (`.p12`, `.pfx`) with the RSA key and certificate the server signs PDFs with ([below](#signing-certificate)); without the variable a self-signed one is made and stored in the data folder |
| `SCHREIBZEUG_SIGNING_PASSWORD` | – | The password of that file, a secret |
| `SCHREIBZEUG_TSA_URL` | – | The address of a timestamp service (RFC 3161), asked for every signature of the server; without it there is no timestamp |
| `SCHREIBZEUG_VERSIONS` | `thin` | `thin`: older versions are thinned out with age, kept ones stay ([Versions](files.md#versions)); `all`: every save is kept as a version |
| `SCHREIBZEUG_TRASH_DAYS` | `0` | After how many days the server deletes what is in the trash for good, in every account ([Trash](files.md#trash)); `0`: never |

## The certificate for signed PDFs { #signing-certificate }

When people sign a PDF through a link, the server signs it after each of them, so that a later
change shows ([PDFs](pdf.md#server-signature)). Nothing needs to be set up: on its first start the
server makes a self-signed certificate with the name “Schreibzeug” and keeps it as
`signing-certificate.p12` in the data folder, readable only by the server (mode 600). It does not
expire. PDF programs call its owner unknown.

With a certificate of your own, PDF programs show your name; whether they trust it depends on who
issued it. The PKCS#12 file needs an RSA key with its certificate; the authorities above may use other
keys. All certificates of the file go into the signature, except one with the same issuer and serial
number as the signer's; it has room for 16 KB, a timestamp included. If they do not fit, the server
starts, but no one can sign. Mount the file read-only and readable by uid 1000, for example:

```bash
  -v /etc/schreibzeug/company.p12:/run/secrets/company.p12:ro \
  -e SCHREIBZEUG_SIGNING_P12=/run/secrets/company.p12 \
  -e SCHREIBZEUG_SIGNING_PASSWORD=… \
```

With Compose, uncomment the line for the file under `volumes` in `deploy/compose.yaml` and set the path in the
container and the password in `deploy/.env`:

```bash
SCHREIBZEUG_SIGNING_P12=/run/secrets/company.p12
SCHREIBZEUG_SIGNING_PASSWORD='…'
```

- **A wrong password or an unusable file** stops the server on startup; it does not fall back to
  another certificate.
- **An expired certificate** does not stop it: everything else works, but no one can sign or
  request signatures until there is a new one. Every start writes the certificate and its dates
  to the log. The file is read on startup, so restart the server after replacing it. PDFs signed
  before keep their signature.
- **`SCHREIBZEUG_TSA_URL`** adds a timestamp by an independent service to every signature. While
  the service does not answer, no one can sign; people keep their drawing and try again. The service
  gets a hash, never the PDF. A name and password for it go into the address
  (`https://name:password@…`); the address never appears in the log.

## Behind a reverse proxy { #behind-a-reverse-proxy }

With Compose, `deploy/` brings a ready-made Caddy for this (`deploy/Caddyfile`); this
section is for your own proxy. Put Schreibzeug behind a proxy that terminates HTTPS
and passes WebSockets through: editing runs over `/api/collab/<file>`, jobs for an
open document over `/api/agent/<file>`. With Caddy:

```
office.example.org {
	reverse_proxy localhost:3000
}
```

With nginx: pass on `Upgrade` and `Connection`, append the address the request came from to
`X-Forwarded-For`, allow bodies as large as uploads may be, and wait longer than 60 seconds:

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    client_max_body_size 512m;
    proxy_read_timeout 150s;
}
```

By default nginx ends a connection on which the server sends nothing for 60 seconds
([`proxy_read_timeout`](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_read_timeout)).
An open document nobody types in would lose its connection every minute, and an assistant's job that waits
longer than that for approval would get `504 Gateway Time-out` although it still runs. A job may take two
minutes, so do not go below 130 seconds.

Name the proxy in `SCHREIBZEUG_TRUSTED_PROXIES` the way the server sees it: `127.0.0.1` if it
runs on the same machine, the Docker network (e.g. `172.16.0.0/12`) if the server runs in a
container and the proxy reaches it through a published port. Sign-in and
sign-up allow a few attempts per client in ten seconds (Better
Auth's rate limit). The server counts a client by the address of the connection and ignores what a client
writes into `X-Forwarded-For` itself; only behind a proxy named here does it take the
forwarded chain and count by the first address in it, seen from the right, that is none of the
proxies (`apps/server/src/auth/client-ip.ts`). If the setting is missing behind a proxy,
every client counts as the proxy, and they all share those few attempts. If there is a proxy in front,
publish the port only for it (`-p 127.0.0.1:3000:3000`), so nobody reaches the server
around it.

The server sets `Content-Security-Policy`, `X-Content-Type-Options` and `Referrer-Policy` itself
([Hardening](#hardening)); the proxy passes them on and adds `Strict-Transport-Security`, as
`deploy/Caddyfile` does. A proxy that replaces them with its own weakens the policy or breaks
the app (a `frame-ancestors` without Kontext, a `Referrer-Policy: no-referrer` on the page for signing).

The server compresses the app and the editing engine itself (Brotli or gzip) and tells
browsers to keep the engine for good
([opening fast](engine.md#opening-fast-on-a-phone-too)); the proxy needs no compression of its own
and must pass on `Cache-Control`, `ETag` and `Content-Encoding`, as Caddy and
nginx do with the settings above.

`client_max_body_size` matches `SCHREIBZEUG_MAX_UPLOAD_MB` (512 by default); if the files are
smaller, lower both, e.g. to `100m` and `100`, so the proxy rejects bodies that are too large before they
reach the server.

## Backups { #backups }

Back up while the server runs, with the script in the image. It first copies the database
consistently (SQLite's `VACUUM INTO`, including what is still in `schreibzeug.db-wal`), then exactly
the blobs that copy refers to, `auth-secret` and `signing-certificate.p12`. Should collection remove a blob in the meantime
(its version was thinned out or its file deleted for good, [Files](files.md#versions)), it copies
the database again. It writes into the data volume, so the volume needs room for a second copy of
the data. Then archive the copy with a throwaway container, here into the current folder, and remove
it from the volume. With Compose the volume is called `schreibzeug_schreibzeug-data` (the project name first):

```bash
cd /opt/schreibzeug
docker compose -f deploy/compose.yaml exec schreibzeug bun apps/server/src/backup.ts /data/backup
docker run --rm -v schreibzeug_schreibzeug-data:/data -v "$PWD":/backup alpine \
  sh -c "umask 077 && tar -czf /backup/schreibzeug-$(date +%F).tar.gz -C /data/backup . && rm -r /data/backup"
```

Without Compose:

```bash
docker exec schreibzeug bun apps/server/src/backup.ts /data/backup
docker run --rm -v schreibzeug-data:/data -v "$PWD":/backup alpine \
  sh -c "umask 077 && tar -czf /backup/schreibzeug-$(date +%F).tar.gz -C /data/backup . && rm -r /data/backup"
```

With a folder mounted from the host (`-v /srv/schreibzeug:/data`), archive the copy on the host
after the script: `sudo sh -c 'umask 077 && tar -czf schreibzeug-$(date +%F).tar.gz -C /srv/schreibzeug/backup .'`,
then `sudo rm -r /srv/schreibzeug/backup`.

`umask 077` makes the archive readable only by its owner: it holds every document,
`auth-secret` and the key the server signs with. The backup is complete only when the script ends with exit code 0. It never
overwrites: if the target exists, or none is given, it stops with exit code 2. Exit code 1
means the backup failed, and nothing is left under the target. The script works in a folder
`.backup.partial-…` next to the target and gives it the target's name only when it is complete;
if the script is interrupted, for instance because the container stops, delete that folder. The archive has the
layout of the data folder, so [Restore](#restore) unpacks it as it is.

With `SCHREIBZEUG_AUTH_SECRET` instead of `auth-secret`, keep its value with the backup: it signs
the session cookies, and without it everyone has to sign in again. A file named in
`SCHREIBZEUG_SIGNING_P12` is not in the backup either; keep it and its password.

### With the server stopped { #with-the-server-stopped }

Without the script, archive the whole volume with the server stopped: a copy of the database
file made while the server writes can miss what is still in `schreibzeug.db-wal`.

```bash
cd /opt/schreibzeug
docker compose -f deploy/compose.yaml stop schreibzeug
docker run --rm -v schreibzeug_schreibzeug-data:/data:ro -v "$PWD":/backup alpine \
  sh -c "umask 077 && tar -czf /backup/schreibzeug-$(date +%F).tar.gz -C /data ."
docker compose -f deploy/compose.yaml start schreibzeug
```

Without Compose, the same with `docker stop schreibzeug`, the volume `schreibzeug-data` and
`docker start schreibzeug`. A folder mounted from the host works the same way, with the
container stopped: `sudo sh -c 'umask 077 && tar -czf schreibzeug-$(date +%F).tar.gz -C /srv/schreibzeug .'`

### Restore { #restore }

With Compose the volume is the one named in `compose.yaml`, so the archive goes in there:
first back up what is in it now (above), then empty it and unpack, with the server stopped.
The `chown` gives everything, including the volume's top folder, to uid 1000, which the
server runs as:

```bash
cd /opt/schreibzeug
docker compose -f deploy/compose.yaml stop schreibzeug
docker run --rm -v schreibzeug_schreibzeug-data:/data -v "$PWD":/backup alpine \
  sh -c 'find /data -mindepth 1 -delete && tar -xzf /backup/schreibzeug-2026-10-27.tar.gz -C /data && chown -R 1000:1000 /data'
docker compose -f deploy/compose.yaml start schreibzeug
```

Without Compose, unpack the archive into a new, empty volume and start the container on it; the
old volume stays until you remove it. The `chown` gives everything, including the volume's top
folder, to uid 1000, which the server runs as:

```bash
docker rm -f schreibzeug
docker volume create schreibzeug-restored
docker run --rm -v schreibzeug-restored:/data -v "$PWD":/backup alpine \
  sh -c 'tar -xzf /backup/schreibzeug-2026-10-27.tar.gz -C /data && chown -R 1000:1000 /data'
```

Then start it as under [Without Compose](#without-compose), with `-v schreibzeug-restored:/data`.
In both cases: use the same image version the backup was made with, or a newer one
(the schema is moved forward on startup, never back).

## Updates { #updates }

What has changed and which updates need a step of their own is in the
[changelog](https://github.com/Speicherstadt/schreibzeug/blob/main/CHANGELOG.md). Make a
[backup](#backups) first: the database schema is brought up to date on startup
(`apps/server/drizzle`) and never back, so the backup is the way back to the older version.

With Compose, `git pull` fetches what has changed in `deploy/`, and the version in `.env` picks
the image:

```bash
cd /opt/schreibzeug && git pull
nano deploy/.env    # SCHREIBZEUG_VERSION to the new version, e.g. 0.1.9; new lines from .env.example
docker compose -f deploy/compose.yaml pull && docker compose -f deploy/compose.yaml up -d
```

`deploy/.env` is your own copy and does not change with `git pull`; `git diff ORIG_HEAD --
deploy/` shows what has changed there. Caddy has a fixed version in `compose.yaml`; a
new one comes with `git pull`.

Without Compose, you pull the new version and restart the container, with the same
settings:

```bash
docker pull tristanteu/schreibzeug:0.1
docker rm -f schreibzeug
docker run -d --name schreibzeug --restart unless-stopped \
  -p 127.0.0.1:3000:3000 -v schreibzeug-data:/data \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
  -e SCHREIBZEUG_URL=https://office.example.org \
  -e SCHREIBZEUG_TRUSTED_PROXIES=172.16.0.0/12 \
  tristanteu/schreibzeug:0.1
```

To switch to another minor version, change the tag in both places (e.g. to
`:0.2`).

Images up to 0.1.3 ran the server as root; since 0.1.4 it runs as `bun` (uid 1000). A
data volume from an older image belongs to root, and the server cannot write to it. Give it
to uid 1000 once, with the container stopped:

```bash
docker stop schreibzeug
docker run --rm --user root -v schreibzeug-data:/data tristanteu/schreibzeug:0.1 chown -R 1000:1000 /data
```

A folder mounted from the host (`-v /srv/schreibzeug:/data`) works the same way:
`sudo chown -R 1000:1000 /srv/schreibzeug`.

## Your own changes { #your-own-changes }

The AGPL requires that people who use a modified Schreibzeug over the network can get its
source code. The app links the source code in the editor under **Help → About Schreibzeug**, and
this link is fixed in the code: `SOURCE_URL` in `apps/web/src/editor/help-dialogs.tsx` points to
this repository. If you run a version with your own changes, point it to your source code
(your fork, in the version you run) before you build the image.

## Troubleshooting { #troubleshooting }

Whatever makes the server stop, it writes to its log: `docker logs schreibzeug`.

- **Sign-in fails, or saving, uploading and sharing answer with 403**
  (“Invalid origin”, “Diese Anfrage kommt nicht von Schreibzeug.” – this request does not come from Schreibzeug):
  behind an HTTPS proxy the server sees `http://`, so the browser's `https://` origin is not its own. Set
  `SCHREIBZEUG_URL` to the address people open (`apps/server/src/auth/origin.ts`).
- **The file list works, but documents do not open** (“The server cannot be
  reached.” in the editor): the proxy does not pass through WebSockets, which editing needs
  (`/api/collab/<file>`). Pass on `Upgrade` and `Connection` as in the
  [nginx example](#behind-a-reverse-proxy).
- **The container stops on startup or keeps restarting**, with “attempt to write a
  readonly database” or “unable to open database file” in the log: the data volume belongs to root, from
  an image before 0.1.4, or the folder mounted from the host does. Give it to uid 1000
  ([Updates](#updates)).
- **The server does not start**, with “Invalid configuration” and “Signing in through OIDC
  (OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET) needs SCHREIBZEUG_URL”: set `SCHREIBZEUG_URL`
  (`apps/server/src/config.ts`). An invalid value for another setting stops it the same way
  and names the setting.
- **The server does not start**, with “The server cannot sign PDFs”: the line below names what is
  wrong with [the certificate](#signing-certificate).
- **Sign-in fails for everyone after a few attempts** (429, “Too many requests. Please
  try again later.”): the proxy is not named in `SCHREIBZEUG_TRUSTED_PROXIES`,
  so every client counts as the proxy ([above](#behind-a-reverse-proxy)).
