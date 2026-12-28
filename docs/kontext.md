---
description: >-
  Schreibzeug as the “Documents” module in Kontext: sign-in with OpenID Connect, the embedded
  view, access tokens and the settings for both.
---

# Schreibzeug in Kontext { #schreibzeug-in-kontext }

[Kontext](https://github.com/Speicherstadt/kontext) (mail, calendar, contacts, tasks and chat on
Stalwart) shows Schreibzeug as its “Documents” module. Both remain separate services, each with
its own sessions, data and releases; they only meet through standards: OpenID Connect for
sign-in, HTTP with bearer tokens between the servers and `postMessage` between the two pages.
Without Kontext nothing changes: Schreibzeug looks and works as it does on its own.

```
kontext.firma.de (Kontext) ── frame ──▶ dokumente.firma.de (Schreibzeug)   postMessage both ways
Schreibzeug ── OpenID Connect ──▶ Kontext's provider (/api/auth)            the sign-in
Kontext's server ── bearer token ──▶ Schreibzeug's API (/api/nodes, /api/files)   files
```

Both run under one site (`kontext.firma.de`, `dokumente.firma.de`), so Schreibzeug's cookies
count in Kontext's frame (`SameSite=Lax`) and no third-party cookies are needed.

## Signing in through Kontext { #signing-in-through-kontext }

Kontext is an OpenID Connect provider (`@better-auth/oauth-provider` from Better Auth), Schreibzeug
its client (Better Auth's Generic OAuth plugin, `apps/server/src/auth/auth.ts`): discovery
at `<OIDC_ISSUER>/.well-known/openid-configuration`, the code flow with PKCE, the client secret in
the `Authorization` header (`client_secret_basic`), the ID token checked against the provider's
keys. The callback is `/api/auth/callback/oidc` (Better Auth's `/callback/:id`), so
Kontext registers `<SCHREIBZEUG_URL>/api/auth/callback/oidc`.

- The sign-in page shows **Sign in with Kontext** (`OIDC_NAME`) above email and password.
- **In Kontext's frame**, someone without a session is signed in without being asked: the app
  tries once with `prompt=none` (`signInSilently` in `apps/web/src/router.tsx`). With a
  session at Kontext the browser comes straight back; without one, Kontext answers
  `login_required`, and the sign-in page appears. The attempt is remembered for the frame
  (`sessionStorage`), so it never ends up in a loop; when Kontext opens the frame again
  (`?embedded=kontext`), the next one is allowed.
- A new person gets an account; an existing account under that address is linked after signing in
  once with its password, see [Accounts](accounts.md#sign-up).

The same works with other providers (Microsoft Entra, Google, Keycloak): issuer, client ID
and secret are all it takes.

## Embedded { #embedded }

Kontext opens the frame at `<page>?embedded=kontext`. Schreibzeug only counts as embedded in a
frame, only when `SCHREIBZEUG_EMBED_ORIGIN` is set, and remembers it for the frame
(`apps/web/src/embed/`). Then:

- the shell shows no name, no account field and no sign-out (Kontext has those); file pages
  and the editor fill the frame; the editor has **Open in new tab**;
- light or dark follows Kontext (`data-theme` on `<html>`; without Kontext, `public/theme.js` sets it
  from the device); the browser's own controls and a spreadsheet's formula bar in the engine's frame
  go along through `color-scheme` (`apps/web/src/styles.css`);
- the server allows embedding in a frame only to itself and this origin: its
  `Content-Security-Policy` ends in `frame-ancestors 'self' <SCHREIBZEUG_EMBED_ORIGIN>`
  (`apps/server/src/security-headers.ts`, [Hardening](installation.md#hardening)); the development
  server takes the same setting from its own `SCHREIBZEUG_EMBED_ORIGIN` (`apps/web/csp-plugin.ts`).

### Messages { #messages }

Every message is `{ source, type, … }`. Schreibzeug only accepts them from its parent window at
`SCHREIBZEUG_EMBED_ORIGIN` and only sends them there (`embed/messages.ts`); Kontext checks
the same in the other direction (`src/features/documents/messages.ts` in Kontext).

| From | `type` | What |
|---|---|---|
| Schreibzeug | `ready` | The app is running; Kontext sends the theme |
| Schreibzeug | `route` | The page shown (`path`), for Kontext's address bar (`/documents/edit/…`) |
| Schreibzeug | `title` | The name of the open document, `null` if none is open |
| Schreibzeug | `unsaved` | Changes the server doesn't have yet; Kontext marks the module |
| Schreibzeug | `shortcut` | One of Kontext's keys (1–9, `?`), pressed outside a field; in the document, the engine's frame keeps the keys |
| Schreibzeug | `signed-out` | The answer to `logout` |
| Kontext | `theme` | `light` or `dark` |
| Kontext | `navigate` | Open a page of the app (`path`; only paths of the app, never another site) |
| Kontext | `logout` | Kontext signs out: Schreibzeug does too, before Kontext removes the frame |

## Tokens from Kontext { #tokens-from-kontext }

Where mail and documents touch (an attachment into a folder, a document onto an email), Kontext's
server calls Schreibzeug's API itself, never through the browser. It sends
`Authorization: Bearer <token>`: a JWT that Kontext signs with its provider keys for one person,
valid for five minutes, with Kontext as the issuer and `SCHREIBZEUG_URL` as the audience. An
ID token names the client ID as the audience and is rejected. `apps/server/src/auth/bearer.ts`
checks it against the keys from the provider's discovery document: signed with an
asymmetric algorithm (EdDSA, ES*, RS*, PS*), with `sub`, `iat` and `exp`, and no older than
ten minutes; a token that names a client (`azp` or `client_id`) must name `OIDC_CLIENT_ID`,
so a token the provider created for another client is rejected.
It finds the person by `sub` (the account that keeps the sign-in), otherwise by the address,
otherwise it creates them; the request then has exactly that person's rights. Matching by address
requires strict checks: the account's address must already be verified, the token must
verify it too (`email_verified: true`), and the account must not already belong to a different
`sub`. A new account from a token has its address verified and gets what was shared with it,
also only with `email_verified: true`; one that was created unverified is verified by the first
later token that says so and gets what was waiting for its address. An account that someone
registered with a password under a colleague's address is rejected, as is a new person at Kontext
who was given a former colleague's address; the first account from a token takes over the files
from the time before accounts, as with a sign-up.

`DELETE /api/sessions` with such a token signs this person out everywhere here (their sessions
and their personal access tokens for MCP clients, [MCP server](mcp.md#access-tokens),
disappear, and the sockets of their open editors close: the editor stops relaying
and shows that the session has ended). Kontext calls it when someone leaves the company or
is locked out, so Documents closes along with Kontext. For someone without an account here it does
nothing and creates none.

## Files in Kontext { #files-in-kontext }

Kontext puts files from Documents where they belong: as a card in its chat, linked
to a task, attached to an event. Each opens `/documents/edit/<id>` in the module. So that the
people there may open them, Kontext's server shares the file with them for viewing, as its
owner, with the owner's token (`PUT /api/nodes/:id/shares`). Colleagues who have never opened
Documents don't have an account yet; their share waits for their address and applies from their
first sign-in through Kontext ([Accounts](accounts.md#sharing)).

A shared mailbox from Kontext (info@, rechnung@) is a person here too: Kontext
sends tokens for it (subject `mailbox:<account id>`, the mailbox's address), so it gets
its own account with a folder named after its address. Kontext keeps this folder
shared with the mailbox's people (members `edit`, readers `view`) and withdraws the share
when someone leaves; they find it under “Shared with me”. Nobody signs in
as the mailbox: it has no password and no sign-in through Kontext.

## Settings { #settings }

| Variable | |
|---|---|
| `SCHREIBZEUG_URL` | Where browsers reach Schreibzeug (`https://dokumente.firma.de`): Better Auth's base URL (the callback) and the audience of Kontext's tokens. Required with the OIDC settings: the server doesn't start without it, so the callback never follows the `Host` a request names |
| `OIDC_ISSUER` | The provider's issuer, for Kontext `https://kontext.firma.de/api/auth` |
| `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | As registered with the provider; Kontext: `schreibzeug` and its `SCHREIBZEUG_CLIENT_SECRET` |
| `OIDC_NAME` | The name on the button, default `Kontext` |
| `SCHREIBZEUG_EMBED_ORIGIN` | The one origin that may show Schreibzeug in a frame (`https://kontext.firma.de`) |

Signing in through the provider needs issuer, client ID and secret; without them there is only email
and password. With them it also needs `SCHREIBZEUG_URL`, otherwise the server doesn't start:
otherwise Better Auth would take its base URL, and with it the sign-in's `redirect_uri`, from the
`Host` of every request (`apps/server/src/config.ts`). Kontext's `deploy/compose.yaml` runs
Schreibzeug with the `documents` profile, from the image `tristanteu/schreibzeug`
(`docker/Dockerfile`; **Release** publishes it to Docker Hub and GHCR when a `v*` tag is
pushed, [Installation](installation.md)).

## Tests { #tests }

`apps/server/test/pending-shares.test.ts`: a share to an address that is waiting applies as soon as
the person comes through Kontext, never goes to a sign-up with a password (not even one created
before the share), but applies once that account is connected to Kontext, waits
for a token without `email_verified` and can be withdrawn.
`apps/server/test/bearer.test.ts`: tokens matched by subject, found through a verified address,
never for a password account under someone else's address or for a second subject,
a new account, the files from the time before accounts, ending a person's sessions,
`email_verified`, rejected audience, issuer, subject, other clients (`azp`, `client_id`),
missing expiry, age and garbage data; `apps/server/test/security-headers.test.ts`: `frame-ancestors`;
`apps/web/src/embed/messages.test.ts`: checks of origin and window, when the app counts as
embedded, paths and keys. `e2e/kontext.spec.ts` runs against a stand-in for Kontext
(`e2e/fake-kontext.ts`: discovery, authorize with PKCE and `prompt=none`, token, userinfo,
keys and a page with the frame) and a separate server that signs in through it
(`e2e/kontext-server.ts`): Sign in with Kontext, the frame with silent sign-in, theme,
navigation and sign-out, the sign-in page when nobody is signed in at Kontext, an account with a
password that is connected after signing in with the password, and the parameter without a frame.
