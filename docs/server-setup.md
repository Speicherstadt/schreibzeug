---
title: "Reverse proxy, hardening and certificate"
description: >-
  Put Schreibzeug behind your own HTTPS proxy with WebSockets, know what the container is locked
  down to, and sign PDFs with your certificate.
---

# Proxy, hardening and certificate { #server-setup }

For operators who run their own proxy or want their own name on signed PDFs. With Compose, Caddy is
already set up.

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
([`proxy_read_timeout`](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_read_timeout)). An open
document nobody types in would lose its connection every minute, and an assistant's job that waits longer than that
for approval would get `504 Gateway Time-out` although it still runs.

A job may take two minutes, so do not go below 130 seconds.

Name the proxy in `SCHREIBZEUG_TRUSTED_PROXIES` the way the server sees it: `127.0.0.1` if it runs on the same
machine, the Docker network (e.g. `172.16.0.0/12`) if the server runs in a container and the proxy reaches it through
a published port. Sign-in and sign-up allow a few attempts per client in ten seconds (Better Auth's rate limit).

The server counts a client by the address of the connection and ignores what a client writes into `X-Forwarded-For`
itself; only behind a proxy named here does it take the forwarded chain and count by the first address in it, seen
from the right, that is none of the proxies (`apps/server/src/auth/client-ip.ts`).

If the setting is missing behind a proxy, every client counts as the proxy: they all share those few attempts, and the
[log of a signature request](pdf.md#audit-report) shows the proxy's address for everyone.
If there is a proxy in front, publish the port only for it (`-p 127.0.0.1:3000:3000`), so nobody reaches the server
around it.

The server sets `Content-Security-Policy`, `X-Content-Type-Options` and `Referrer-Policy` itself
([Hardening](#hardening)); the proxy passes them on and adds `Strict-Transport-Security`, as
`deploy/Caddyfile` does. A proxy that replaces them with its own weakens the policy or breaks
the app (a `frame-ancestors` without Kontext, a `Referrer-Policy: no-referrer` on the page for signing).

The server compresses the app and the editing engine itself (Brotli or gzip) and tells
browsers to keep the engine for good
([opening fast](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/engine.md#opening-fast-on-a-phone-too)); the proxy needs no compression of its own
and must pass on `Cache-Control`, `ETag` and `Content-Encoding`, as Caddy and
nginx do with the settings above.

`client_max_body_size` matches `SCHREIBZEUG_MAX_UPLOAD_MB` (512 by default); if the files are
smaller, lower both, e.g. to `100m` and `100`, so the proxy rejects bodies that are too large before they
reach the server.

## The certificate for signed PDFs { #signing-certificate }

When people sign a PDF through a link, the server signs it after each of them, so that a later change shows
([PDFs](pdf.md#server-signature)). Nothing needs to be set up: on its first start the server makes a self-signed
certificate with the name “Schreibzeug” and keeps it as `signing-certificate.p12` in the data folder, readable only by
the server (mode 600).

It does not expire. PDF programs call its owner unknown.

With a certificate of your own, PDF programs show your name; whether they trust it depends on who issued it. The
PKCS#12 file needs an RSA key with its certificate; certificate authorities may use other key types.

All certificates of the file go into the signature, except one with the same issuer and serial number as the signer's;
it has room for 16 KB, a timestamp included. If they do not fit, the server starts, but no one can sign. Mount the
file read-only and readable by uid 1000, for example:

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
- **An expired certificate** does not stop it: everything else works, but no one can sign or request signatures until
  there is a new one. Every start writes the certificate and its dates to the log.

  The file is read on startup, so restart the server after replacing it. PDFs signed before keep their signature.
- **`SCHREIBZEUG_TSA_URL`** adds a timestamp by an independent service to every signature. While the service does not
  answer, no one can sign; people keep their drawing and try again. The service gets a hash, never the PDF.

  A name and password for it go into the address (`https://name:password@…`); the address never appears in the log.

## Links to sign by email { #email }

With a mail server, Schreibzeug sends each person their [link to sign](pdf.md#signatures-from-others) itself. That is
the only email it sends. It needs `SCHREIBZEUG_URL`, because the links start with it. With Compose, set this in
`deploy/.env`:

```bash
SCHREIBZEUG_SMTP_URL=smtp://user@mail.example.org
SCHREIBZEUG_SMTP_PASSWORD='…'
SCHREIBZEUG_SMTP_FROM='Schreibzeug <noreply@example.org>'
```

| Address | Connection |
|---|---|
| `smtp://user@host` | STARTTLS, port 587 |
| `smtps://user@host` | TLS from the start, port 465 |
| `smtp://host?tls=no` | Not encrypted, port 25, without a user: only for a server in your own network |

- **The user** may be an address: write its `@` as `%40`, as in `smtp://office%40example.org@mail.example.org`.
- **The password** goes into its own variable, never into the address. A server without sign-in needs neither.
- **The sender** must be an address the mail server lets this user send from.
- **Encryption is required.** If the server offers none, or its certificate is not valid, the email is not sent and the
  password stays here.
- **Incomplete or wrong settings** stop the server on startup. It does not try the connection then; if sending fails
  later, the reason is in the server's output, without address and link.
- **At most 50 emails per account in 24 hours,** sent again and failed ones included. An email
  [in order](pdf.md#links-by-email) that would exceed it when it is due is not sent; the requester can send it again
  later. The number is in the database, so a restart does not reset it. It is per account: with `SCHREIBZEUG_OPEN_SIGNUP=true` anyone can create more accounts and
  send from your address, so better leave that off.
- **What is in it:** who asks, the name of the document, the link and the deadline, as text, in the language that person
  uses, without “du” or “Sie”. Apart from their own name and
  the document's, at most 80 characters each, they cannot add text.

The mail provider learns the address, both names and the link. Name it in your [privacy notice](#signing-privacy).

## Signature requests and privacy { #signing-privacy }

Whoever gets a [link to sign](pdf.md#signatures-from-others) needs no account, and the page lists what the server stores
about them. **Your privacy notice should name:** name, email address if the requester entered one, when the link was
first opened, whether and when they signed or declined, whether the browser was signed in as the requester, a reason
for declining, the drawn signature in the PDF, IP addresses if you turn them on, when an [email](#email) with the link
went out and through which mail provider, the purpose (evidence), who can see it, and how long it stays.

- **It stays** until the file is deleted for good. The signed PDF and a separate audit report are files of their own, so
  name, times, signature and the note on the browser stay there longer, also with everyone who got them. Those who open
  their link later see the earlier signatures, with names and times, before that.
- **The bytes of a deleted PDF** go a few hours later, when the server next clears unused files.
- **Backups outlast the deletion.** The page says only that they can; name how long you keep yours.
- **The first opening is stored before the page can say so,** because loading the page is the opening. Whoever sends
  the link can say it beforehand.

## IP addresses in the signature log { #signing-log-ip }

The [log of a signature request](pdf.md#audit-report) stores no IP addresses. With `SCHREIBZEUG_SIGNING_LOG_IP=true`
(with Compose in `deploy/.env`) it stores the address of everyone who opens a link, signs or declines, and of the owner
who requests or cancels. In the app only the owner of the file sees them; they are never in the signed PDF.

- **The page to sign says so:** with the setting, that the address is stored, how long, and who can see it; without it,
  nothing about addresses, unless one is still stored for that person. Name it in your [privacy notice](#signing-privacy).
- **How long:** until the file is deleted for good, like the rest of the log.
- **Behind your own proxy,** set `SCHREIBZEUG_TRUSTED_PROXIES`, or every entry has the proxy's address.
- **Turning it on** does not fill in earlier entries; those stay without an address.
- **Turning it off** stops storing and showing addresses at once. Those already stored stay in the database, go with
  their files, and show again if you turn the setting back on. On each start, the server's output says how many there are.

  To delete them now, stop the server, make a [backup](backups.md#backing-up) and run
  `sqlite3 schreibzeug.db "PRAGMA secure_delete = ON; UPDATE signature_events SET ip = NULL"` in the data folder.
  Without `secure_delete`, parts of the old entries can stay readable in the file. Older backups still hold them.

Either way, the server counts requests per address for a minute to slow down guessing, in memory only.

## Hardening { #hardening }

`deploy/compose.yaml` starts the server hardened, and so do the `docker run` commands in
[Installation](installation.md#without-compose) and [Updates](backups.md#updating): the container's file
system is read-only except for `/data` and `/tmp` (`--read-only --tmpfs /tmp`), the process has no capabilities
(`--cap-drop ALL`) and cannot gain new privileges (`--security-opt no-new-privileges:true`); with Podman Quadlet
`ReadOnly=true`, `DropCapability=ALL` and `NoNewPrivileges=true`.

The image contains only the packages the server loads at runtime, no build tools; CI starts it hardened like this, for
amd64 and arm64, and checks that every import of the server resolves (`docker/check-imports.ts`). The image runs on
[Wolfi](https://github.com/wolfi-dev/os) instead of Debian: current system packages and few known vulnerabilities; the
user `bun` keeps uid 1000, so existing volumes stay readable.

The server sends its own security headers with every answer, whatever proxy is in front
(`apps/server/src/security-headers.ts`):

- `Content-Security-Policy` for the app, the engine's frames and its workers: scripts only from the server itself
  (`script-src 'self'`), no plugins (`object-src 'none'`), no `<base>` or form to another site, framed only by itself
  and `SCHREIBZEUG_EMBED_ORIGIN`.

  A script a document smuggled into the page does not run.

  What it allows beyond that, each for a reason named in the code: `'wasm-unsafe-eval'` (the engine and the converter
  are WebAssembly; it compiles WebAssembly, not strings as JavaScript), the three inline scripts of the engine's frame
  pages by their hash, inline styles (sdkjs writes `style` attributes), `data:` and `blob:` pictures, `blob:` requests
  (a document's pictures) and a `blob:` frame (the PDF that is printed).

  No `'unsafe-inline'` for scripts.

  `'unsafe-eval'` only on the pages of the text, spreadsheet and presentation editors in the engine's frame: a job an
  assistant gives the open document ([MCP](mcp.md)) is a builder script that sdkjs runs from a string; the app page,
  the PDF editor and the workers don't get it.

  The API gets `default-src 'none'; frame-ancestors 'none'`.
- `X-Content-Type-Options: nosniff` and `Referrer-Policy: same-origin`.

A proxy in front passes them on ([Behind a reverse proxy](#behind-a-reverse-proxy)).
