<a id="kontext-internals"></a>

# Schreibzeug and Kontext, inside

For developers and operators. For setting it up, see [Schreibzeug in Kontext](https://schreibzeug.app/kontext.html).

[Kontext](https://github.com/Speicherstadt/kontext) (mail, calendar, contacts, tasks and chat on Stalwart) shows
Schreibzeug as its “Documents” module. Both remain separate services, each with its own sessions, data and releases;
they only meet through standards: OpenID Connect for sign-in, HTTP with bearer tokens between the servers and
`postMessage` between the two pages.

Without Kontext nothing changes: Schreibzeug looks and works as it does on its own.

```
kontext.firma.de (Kontext) ── frame ──▶ dokumente.firma.de (Schreibzeug)   postMessage both ways
Schreibzeug ── OpenID Connect ──▶ Kontext's provider (/api/auth)            the sign-in
Kontext's server ── bearer token ──▶ Schreibzeug's API (/api/nodes, /api/files, /api/signature-requests)   files, signature requests
```

Both run under one site (`kontext.firma.de`, `dokumente.firma.de`), so Schreibzeug's cookies
count in Kontext's frame (`SameSite=Lax`) and no third-party cookies are needed.

## Signing in through Kontext

Kontext is an OpenID Connect provider (`@better-auth/oauth-provider` from Better Auth), Schreibzeug
its client (Better Auth's Generic OAuth plugin, `apps/server/src/auth/auth.ts`): discovery
at `<OIDC_ISSUER>/.well-known/openid-configuration`, the code flow with PKCE, the client secret in
the `Authorization` header (`client_secret_basic`), the ID token checked against the provider's
keys. The callback is `/api/auth/callback/oidc` (Better Auth's `/callback/:id`), so
Kontext registers `<SCHREIBZEUG_URL>/api/auth/callback/oidc`.

- The sign-in page shows **Sign in with Kontext** (`OIDC_NAME`) above email and password.
- **In Kontext's frame**, someone without a session is signed in without being asked: the app tries once with
  `prompt=none` (`signInSilently` in `apps/web/src/router.tsx`).

  With a session at Kontext the browser comes straight back; without one, Kontext answers `login_required`, and the
  sign-in page appears.

  The attempt is remembered for the frame (`sessionStorage`), so it never ends up in a loop; when Kontext opens the
  frame again (`?embedded=kontext`), the next one is allowed.
- A new person gets an account; an existing account under that address is linked after signing in
  once with its password, see [Accounts](accounts-internals.md#sign-up).

The same works with other providers (Microsoft Entra, Google, Keycloak): issuer, client ID
and secret are all it takes.

## Embedded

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
  (`apps/server/src/security-headers.ts`, [Hardening](https://schreibzeug.app/server-setup.html#hardening)); the development
  server takes the same setting from its own `SCHREIBZEUG_EMBED_ORIGIN` (`apps/web/csp-plugin.ts`).

### Messages

Every message is `{ source, type, … }`. Schreibzeug only accepts them from its parent window at
`SCHREIBZEUG_EMBED_ORIGIN` and only sends them there (`embed/messages.ts`); Kontext checks
the same in the other direction (`src/features/documents/messages.ts` in Kontext).

| From | `type` | What |
|---|---|---|
| Schreibzeug | `ready` | The app is running; Kontext sends the theme |
| Schreibzeug | `route` | The page shown (`path`), for Kontext's address bar (`/documents/edit/…`) |
| Schreibzeug | `title` | The name of the open document, `null` if none is open |
| Schreibzeug | `unsaved` | Changes the server doesn't have yet, also text that waits for the sign-in ([Saving](text-internals.md#saving)); Kontext marks the module |
| Schreibzeug | `shortcut` | One of Kontext's keys (1–9, `?`), pressed outside a field; in the document, the engine's frame keeps the keys |
| Schreibzeug | `signature-request` | Someone asked for signatures: the request's `id` ([below](#signature-requests)) |
| Schreibzeug | `signed-out` | The answer to `logout` |
| Kontext | `theme` | `light` or `dark` |
| Kontext | `navigate` | Open a page of the app (`path`; only paths of the app, never another site) |
| Kontext | `logout` | Kontext signs out: Schreibzeug does too, before Kontext removes the frame |

## Tokens from Kontext

Where mail and documents touch (an attachment into a folder, a document onto an email), Kontext's server calls
Schreibzeug's API itself, never through the browser. It sends `Authorization: Bearer <token>`: a JWT that Kontext
signs with its provider keys for one person, valid for five minutes, with Kontext as the issuer and `SCHREIBZEUG_URL`
as the audience.

An ID token names the client ID as the audience and is rejected.

`apps/server/src/auth/bearer.ts` checks it against the keys from the provider's discovery document: signed with an
asymmetric algorithm (EdDSA, ES*, RS*, PS*), with `sub`, `iat` and `exp`, and no older than ten minutes; a token that
names a client (`azp` or `client_id`) must name `OIDC_CLIENT_ID`, so a token the provider created for another client
is rejected.

It finds the person by `sub` (the account that keeps the sign-in), otherwise by the address, otherwise it creates
them; the request then has exactly that person's rights. Matching by address requires strict checks: the account's
address must already be verified, the token must verify it too (`email_verified: true`), and the account must not
already belong to a different `sub`.

A new account from a token has its address verified and gets what was shared with it, also only with
`email_verified: true`; one that was created unverified is verified by the first later token that says so and gets
what was waiting for its address.

An account that someone registered with a password under a colleague's address is rejected, as is a new person at
Kontext who was given a former colleague's address; the first account from a token takes over the files from the time
before accounts, as with a sign-up.

`DELETE /api/sessions` with such a token signs this person out everywhere here (their sessions and their personal
access tokens for MCP clients, [MCP server](mcp-internals.md#access-tokens), disappear, and the sockets of their open editors
close: the editor stops relaying and shows that the session has ended).

Kontext calls it when someone leaves the company or is locked out, so Documents closes along with Kontext. For someone
without an account here it does nothing and creates none.

<a id="signature-requests"></a>

## Signature requests

Kontext is to send the links of a [signature request](pdf-signatures.md#signatures-from-others) by email, from the
person's own mailbox ([issue #106](https://github.com/Speicherstadt/schreibzeug/issues/106)). In the frame Schreibzeug
therefore never offers to [send them itself](pdf-signatures.md#links-by-email), also with a mail server: the request is
created without `mail`, so its links are in the answers. A request created with `mail`, in a tab outside Kontext, has
`token: null` for everyone who got an email. This is what
Schreibzeug offers for it; Kontext's side is still to come.

1. The person creates the request in the frame. The page posts `{ source: "schreibzeug", type: "signature-request", id }`
   to Kontext.
2. Kontext's server reads `GET /api/signature-requests/:id` with a [token for that person](#tokens-from-kontext): people,
   links, state of each, why someone declined, deadline ([Files API](https://schreibzeug.app/files-api.html#signing-owner)).
3. For the state later on it reads the same again, or `GET /api/signature-requests` for the person's newest 100.
   There is no message when someone signs.

The page's message holds no link, since a link lets its holder sign: the browser's part of Kontext does not need it. If
the answer to creating a request is lost, no message goes out although the request may exist; the list has it.

Who may read the links:

| Token | Reads them | Why |
|---|---|---|
| Kontext's token for a person | yes | It has exactly that person's rights ([above](#tokens-from-kontext)); the person may create requests and gets the links then anyway |
| Session, personal access token that may write | yes | The same |
| Read-only personal access token | no, `403` | [Access tokens](mcp-internals.md#access-tokens) |
| Someone else's, also with the file shared to them | no | Only the owner of the file: one request answers `404`, as for an id that does not exist, and the list holds only the person's own |

<a id="why-the-url-is-required"></a>

## Why `SCHREIBZEUG_URL` is required

With the OIDC settings the server does not start without it: Better Auth would otherwise take its base URL, and with
it the sign-in's `redirect_uri`, from the `Host` of every request (`apps/server/src/config.ts`).
