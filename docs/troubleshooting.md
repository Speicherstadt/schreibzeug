---
title: "Troubleshooting: sign-in, saving and startup"
description: >-
  Fix the common problems of a self-hosted Schreibzeug: 403 on sign-in, documents that do not open,
  a container that keeps restarting.
---

# Troubleshooting { #troubleshooting }

Whatever makes the server stop, it writes to its log. With Compose:

```bash
cd /opt/schreibzeug
docker compose -f deploy/compose.yaml logs schreibzeug
```

Without Compose: `docker logs schreibzeug`.

- **Sign-in fails, or saving, uploading and sharing answer with 403** (“Invalid origin”, “Diese Anfrage kommt nicht
  von Schreibzeug.” – this request does not come from Schreibzeug): behind an HTTPS proxy the server sees `http://`,
  so the browser's `https://` origin is not its own.

  Set `SCHREIBZEUG_URL` to the address people open (`apps/server/src/auth/origin.ts`).
- **The file list works, but documents do not open** (“The server cannot be
  reached.” in the editor): the proxy does not pass through WebSockets, which editing needs
  (`/api/collab/<file>`). Pass on `Upgrade` and `Connection` as in the
  [nginx example](server-setup.md#behind-a-reverse-proxy).
- **The container stops on startup or keeps restarting**, with “attempt to write a readonly database” or “unable to
  open database file” in the log: the data volume belongs to root, from an image before 0.1.4, or the folder mounted
  from the host does.

  Give it to uid 1000 ([Updates](backups.md#updating)).
- **The server does not start**, with “Invalid configuration” and “Signing in through OIDC
  (OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET) needs SCHREIBZEUG_URL”: set `SCHREIBZEUG_URL`
  (`apps/server/src/config.ts`). An invalid value for another setting stops it the same way
  and names the setting.
- **The server does not start**, with “The server cannot sign PDFs”: the line below names what is
  wrong with [the certificate](server-setup.md#signing-certificate).
- **Sign-in fails for everyone after a few attempts** (429, “Too many requests. Please
  try again later.”): the proxy is not named in `SCHREIBZEUG_TRUSTED_PROXIES`,
  so every client counts as the proxy ([proxy](server-setup.md#behind-a-reverse-proxy)).
