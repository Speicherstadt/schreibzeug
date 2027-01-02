---
title: "Self-host with Docker Compose"
description: >-
  Run Schreibzeug on your own server: HTTPS with Caddy, the first admin account, a single container
  without Compose, and all settings.
---

# Installation { #installation }

One container serves the app and stores everything in one data folder. You need a server with Docker or
Podman, a DNS record for its address, and ports 80 and 443 open.

No server or IT of your own? See [Hosted or with a partner](hosted.md). With [Kontext](kontext.md) you
skip the installation steps, as its `deploy/compose.yaml` brings Schreibzeug along; its data is part of
[Kontext's backup](https://github.com/Speicherstadt/kontext/blob/main/docs/installation-backups.md).

## Install with Docker Compose { #with-docker-compose }

!!! warning "Create the first account before the server is public"
    On a new server the first account can be created by whoever comes first. It becomes the admin and
    takes over files from the time before accounts.
    So start only Schreibzeug first, and Caddy after you have your account.

1. **Get the files** and set domain, email for Let's Encrypt and version:

    ```bash
    # The configuration (compose.yaml, .env.example, Caddyfile); the programs come from Docker Hub
    git clone https://github.com/Speicherstadt/schreibzeug /opt/schreibzeug && cd /opt/schreibzeug
    cp deploy/.env.example deploy/.env
    nano deploy/.env                                          # domain, email for Let's Encrypt, version
    ```

2. **Start only Schreibzeug**, on 127.0.0.1:3000:

    ```bash
    docker compose -f deploy/compose.yaml up -d schreibzeug
    ```

3. **Create your account** through an SSH tunnel: `ssh -L 3000:127.0.0.1:3000 <server>`, then open
   `http://localhost:3000`.
4. **Start Caddy too:**

    ```bash
    docker compose -f deploy/compose.yaml up -d               # Caddy too: https://<domain>
    ```

Caddy is the only proxy the server trusts (`SCHREIBZEUG_TRUSTED_PROXIES`, its fixed address in
`compose.yaml`), so sign-in attempts are counted per client. Port 3000 stays on 127.0.0.1 for the tunnel.

After that, new people join through [share links](accounts.md#sharing), which open sign-up for whoever
follows them. To let anyone sign up, set `SCHREIBZEUG_OPEN_SIGNUP=true` ([Sign-up](accounts.md#sign-up)).

Next: set up [backups](backups.md).

## Without Compose { #without-compose }

One container behind your own [reverse proxy](server-setup.md#behind-a-reverse-proxy).

!!! warning "Create your account before the proxy forwards to port 3000"
    On a new server the first account can be created by whoever comes first. Use the SSH tunnel, as above.

```bash
docker run -d --name schreibzeug --restart unless-stopped \
  -p 127.0.0.1:3000:3000 -v schreibzeug-data:/data \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
  -e SCHREIBZEUG_URL=https://office.example.org \
  -e SCHREIBZEUG_TRUSTED_PROXIES=172.16.0.0/12 \
  tristanteu/schreibzeug:0.1
```

- **Keep the port on 127.0.0.1.** Docker's firewall rules come before ufw or firewalld: `-p 3000:3000` would put plain HTTP on the internet.
- **Set `SCHREIBZEUG_URL`** to the address people open. Behind HTTPS the server rejects sign-ins and changes without it.
- **Set `SCHREIBZEUG_TRUSTED_PROXIES`** to the proxy as the container sees it, usually the Docker network.

Just to try it on your own computer:

```bash
docker run -d -p 127.0.0.1:3000:3000 -v schreibzeug-data:/data tristanteu/schreibzeug
```

Then open `http://localhost:3000`.

## Settings { #settings }

All settings are environment variables. With Compose, those listed in `deploy/.env.example` go into
`deploy/.env`. **Any other one goes under `environment` in `deploy/compose.yaml`**, or it does not reach
the server. Apply with `docker compose -f deploy/compose.yaml up -d`.

### Server and accounts { #settings-server }

- **`SCHREIBZEUG_URL`**: The address people open. Set it behind an HTTPS proxy; required for Kontext sign-in
- **`SCHREIBZEUG_DATA_DIR`** (default `data`): Data folder: database, files, secret, certificate
- **`PORT`** (default `3000`): Port the server listens on
- **`SCHREIBZEUG_MAX_UPLOAD_MB`** (default `512`): Largest file to upload or save
- **`SCHREIBZEUG_OPEN_SIGNUP`** (default `false`): `true`: anyone who reaches the server may create an account
- **`SCHREIBZEUG_AUTH_SECRET`** (default generated): Signs session cookies, at least 32 characters; stored in the data folder if unset
- **`SCHREIBZEUG_TRUSTED_ORIGINS`**: Further origins that may sign in and make changes, comma-separated; rarely needed
- **`SCHREIBZEUG_TRUSTED_PROXIES`**: Reverse proxies as the server sees them: IPs or CIDR ranges ([proxy](server-setup.md#behind-a-reverse-proxy))
- **`SCHREIBZEUG_WEB_DIR`**: The built web app, served next to the API (set in the image)

The image sets `PORT=3000`, `SCHREIBZEUG_DATA_DIR=/data` and `SCHREIBZEUG_WEB_DIR=/app/web`.

### Files and retention { #settings-files }

- **`SCHREIBZEUG_VERSIONS`** (default `thin`): `thin`: old versions are [thinned out](files.md#versions); `all`: every save is kept
- **`SCHREIBZEUG_TRASH_DAYS`** (default `0`): Delete [trash](files.md#trash) for good after this many days, in every account; `0`: never
- **`SCHREIBZEUG_IMPORT_ORIGINS`**: Other apps whose links may [hand over a file](files-api.md#opening-a-file-from-another-app), comma-separated
- **`SCHREIBZEUG_ARCHIVE_URL`**: Origin of an [archive](files-api.md#saving-to-an-archive), without a path; needs the token too
- **`SCHREIBZEUG_ARCHIVE_TOKEN`**: The archive's API key with the right to write; a secret that stays on the server
- **`SCHREIBZEUG_ARCHIVE_NAME`**: What the interface calls the archive; without it “archive”

With [Belegt](https://github.com/Speicherstadt/belegt), the archive key is a token with the right
“schreiben” (write) under “Quellen und Schnittstellen”.

### Signing and sign-in { #settings-signing }

- **`SCHREIBZEUG_SIGNING_P12`** (default generated): PKCS#12 file the server [signs PDFs](server-setup.md#signing-certificate) with
- **`SCHREIBZEUG_SIGNING_PASSWORD`**: Password of that file, a secret
- **`SCHREIBZEUG_TSA_URL`**: Timestamp service (RFC 3161) for every signature of the server
- **`SCHREIBZEUG_SIGNING_LOG_IP`** (default `false`): `true`: the log of signature requests [stores IP addresses](server-setup.md#signing-log-ip)
- **`SCHREIBZEUG_SMTP_URL`, `SCHREIBZEUG_SMTP_PASSWORD`, `SCHREIBZEUG_SMTP_FROM`**: Mail server and sender for [links to sign by email](server-setup.md#email); without them the server sends none
- **`OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`**: Sign-in through OpenID Connect, all three together ([Kontext](kontext.md))
- **`OIDC_NAME`** (default `Kontext`): Name on the sign-in button
- **`SCHREIBZEUG_EMBED_ORIGIN`**: The one website that may show Schreibzeug in a frame

## Install as an app { #install-as-an-app }

People can install Schreibzeug from your server with its own window and icon, without the
[desktop app](desktop.md). The server needs HTTPS (or `localhost`); the app works only online.

| Browser | How |
|---|---|
| Chrome, Edge | “Install Schreibzeug” in the address bar |
| Safari on macOS | [Share → Add to Dock](https://support.apple.com/guide/safari/use-web-apps-ibrw9e991864/mac) |
| iPhone, iPad | Share → Add to Home Screen |
| Firefox | Windows only, [from version 143](https://www.firefox.com/en-US/firefox/143.0/releasenotes/), pin to taskbar; not the Microsoft Store version |

It keeps nothing more in the browser than a tab does, and updates with the server. Inside Kontext, the
desktop app and its local server it is not offered.

## The image { #the-image }

`tristanteu/schreibzeug` on Docker Hub, also `ghcr.io/speicherstadt/schreibzeug`, for amd64 and arm64.
Releases from before the move to Speicherstadt stay under `ghcr.io/firsttris/schreibzeug`, which gets no
new versions.

- **Tags:** the version (`:0.1.7`), the minor version (`:0.1`, moves with patches) and `:latest`; a pre-release gets its version and `:next`.
- **Pin a version** (`SCHREIBZEUG_VERSION`), so an update happens when you want it, after the [changelog](https://github.com/Speicherstadt/schreibzeug/blob/main/CHANGELOG.md) and a backup.
- **One server per data folder.** A second instance would not see the first one's editors.

??? note "Health check"
    `GET /api/health` checks that the database can be read and the data folder written. It answers 200, or
    503 with the failed parts. The image and Compose use it.

??? note "Build the image yourself"
    ```bash
    git clone https://github.com/Speicherstadt/schreibzeug && cd schreibzeug
    docker build -f docker/Dockerfile -t tristanteu/schreibzeug .
    ```

    The build downloads the pinned Euro-Office release and generates its fonts with a tool for Linux x86_64, so that
    stage always runs on amd64 (`--platform linux/arm64` for the arm64 image). On ARM every build needs QEMU for it;
    on amd64 only the arm64 image does, for its last stage. Podman works too.

## Backups { #backups }

Back up with the script in the image while the server runs, and always before an update. Commands and
restore: [Backups and updates](backups.md).

## Updates { #updates }

Make a backup first: the database is upgraded on startup and never back. Documents can stay open: the server has
their editors save before it stops. Steps: [Updates](backups.md#updating).

## Your own changes { #your-own-changes }

The AGPL requires that people who use a modified Schreibzeug over the network can get its source code.
The link under **Help → About Schreibzeug** is fixed in the code. Before you build your own image, point
`SOURCE_URL` in `apps/web/src/editor/help-dialogs.tsx` to your source.
