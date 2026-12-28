---
description: >-
  Accounts in Schreibzeug: sign-in by email or through Kontext, changing the password, sharing
  files, sign-up and account management for administrators.
---

# Accounts { #accounts }

Everyone signs in with an email address and password or, where the server offers it, through
another service such as Kontext ([Schreibzeug in Kontext](kontext.md)). The accounts are
[Better Auth](https://www.better-auth.com/) on the Schreibzeug server (`apps/server/src/auth`),
stored in the app's own SQLite database through Better Auth's Drizzle adapter.

## Server { #server }

| Part | Where |
|---|---|
| Better Auth's routes: sign-up, sign-in, sign-out, session | `/api/auth/*`, mounted in `src/app.ts` |
| Its tables `user`, `session`, `account`, `verification` | `src/db/auth-schema.ts`, as Better Auth's Drizzle schema generator writes them |
| The session check before every other route | `src/auth/middleware.ts` (`requireUser`); without a session the answer is `401` with `kind: "unauthorized"`. A bearer token from Kontext counts as well ([Schreibzeug in Kontext](kontext.md#tokens-from-kontext)) |
| Personal access tokens for MCP clients | `src/auth/tokens.ts`, `/api/tokens`; a request with `Authorization: Bearer sz_…` acts for the token's user, see [the MCP server](mcp.md#access-tokens) |

The session is a cookie named `schreibzeug.session_token` (and so on,
`advanced.cookiePrefix`): next to Kontext on one host, as `localhost` in development,
Better Auth's default names would let each sign-in replace the other, because cookies know
no ports. Better Auth checks the `Origin` of requests that carry one against its
trusted origins; Schreibzeug trusts its own origin, under whatever hostname the
server is reached, and those in `SCHREIBZEUG_TRUSTED_ORIGINS`. The desktop app needs
none: its window shows the server's own pages ([Desktop app](desktop.md#how-it-fits-together)).

The rest of the API checks the same for requests that come with the session cookie: whatever changes something
(every method except `GET`, `HEAD` and `OPTIONS`) and the WebSocket upgrades of the relay
(`/api/collab`) and the editor jobs (`/api/agent`) must come from the request's own origin,
from `SCHREIBZEUG_URL` or `SCHREIBZEUG_TRUSTED_ORIGINS`, otherwise the answer is `403`
(`src/auth/origin.ts`). The cookie is `SameSite=Lax`, so the browser also sends it from another
origin of the same site, such as another subdomain next to Kontext or another port
of the host; without the check, a page there could upload as the person, move to the trash
or join a running session. After checking configured trusted origins against `Origin`,
the server checks `Sec-Fetch-Site` (only `same-origin` passes), then `Origin`, and finally
`Referer`; a request with none of these three headers comes from no browser page. Personal
access tokens and Kontext's tokens are not checked: a browser never sends them on
its own.

Every node has an `owner_id`. Every query in `src/files/repository.ts` takes the signed-in
user and asks `src/files/access.ts` what they may do with the node; a file they
have no access to is “not found”, just like one that does not exist. Names at the
top level are unique per owner.

The collaboration relay needs a session too: the WebSocket upgrade carries the cookie.
Every connection is checked against the file, even if the file's session is already open, and
the relay replaces the user the engine announces in `auth` with the signed-in one, so
the names on cursors and comments are genuine. The socket stays bound to the sign-in session
it came with (`src/sockets.ts`): when that session ends (sign-out, a revoked session,
a password change that signs out the other devices; Better Auth's `databaseHooks.session.delete`)
or Kontext signs the person out everywhere, the relay and the job socket close the person's sockets
(code 4401), and the engine shows that the session has ended. A change to
shares, to the trash or a move checks every open socket against the file again
([Collaboration](collaboration.md#messages)).

## Changing the password { #changing-the-password }

Everyone with a password changes it in the settings, under “Password”: the current one, then the
new one twice. The page uses Better Auth's `POST /api/auth/change-password`; only the signed-in
person's own password changes, with a session cookie only (neither a personal access token nor a
token from Kontext will do), and the current password must be right. Guessing is limited like
signing in: three tries in ten seconds per client. The new password follows the
same rules as at sign-up (12 to 128 characters). Without a network the change
fails at once and is never sent later. If only the answer is lost, the message says that the new password may
already hold. The same goes for setting one through a reset link.

A changed password signs out every other device, whatever the request asks: the server sets
`revokeOtherSessions` itself (`src/auth/auth.ts`), because whoever changes it because someone else
knows it must not leave that person signed in. Better Auth ends all the person's sessions, which
closes the sockets of their open editors (code 4401, [Server](#server)), and gives the device that
changed it a new session. Personal access tokens stay valid; they are listed beside it and revoked
there ([the MCP server](mcp.md#access-tokens)).

An account that signs in only through Kontext has no password here; the settings say so and that
it is changed there.

## Sharing { #sharing }

The owner shares a folder or a file with the account behind an email address, as
`edit` or `view` (table `shares`; `src/files/shares.ts`). The person needs an account, unless
the server signs in through Kontext: then a share to an address without an account waits (table
`pending_shares`; the share dialog says “No account yet”) and becomes a share as soon as that
address gets an account the provider has confirmed, at its first sign-in through Kontext
or with the first token from Kontext for it (`claimPendingShares`). A sign-up with a
password never gets it, because anyone could sign up with someone else's address. Kontext
uses this when a document goes into a chat, a task or an event
([Schreibzeug in Kontext](kontext.md#files-in-kontext)).

An address is not an identity until someone has confirmed it. A sign-up with a password
stores any address unconfirmed, even that of a colleague who has no account yet; a share
by address must therefore not silently land with whoever registered it first:

- Where the server signs in through Kontext, a share only goes to an account whose address is confirmed.
  An account with a password under that address does not get it; the share waits as above
  (“No account yet”) until the address is confirmed by linking the account to Kontext
  ([Sign-up](#sign-up)). A share such an account already has still changes its role
  in place.
- On a server with passwords only, nothing is confirmed, so a share goes as before to
  the account with the address, but the share list marks it (`unverified` in
  `GET /api/nodes/:id/shares`; the dialog says “address not confirmed”), so the owner
  sees that the account is not provably the person.

A share on a folder applies to everything below it; the user's role on a node is
“owner” or the strongest share on the node or on a folder above it, found with a
recursive query (`roleOf`).

| | view | edit | owner |
|---|:-:|:-:|:-:|
| Open, download, see versions | ✓ | ✓ | ✓ |
| Save, restore a version, rename, create in a folder | | ✓ | ✓ |
| Move, move to trash, share | | | ✓ |

Everything stays the property of its owner: what an editor creates in a shared folder
belongs to the folder's owner, and moving happens only within the owner's own
folders. A weaker role than needed is answered with `403 forbidden`. Renaming
also needs the folder the node is in (the top level counts as its
owner's): names are unique per folder, so a collision would reveal to someone with a share
on a single node which names lie next to it. A node shared on its own
keeps its name for the other person; only a change of upper and lower case goes
through. Trash and recently opened files list only the user's own nodes; “Shared
with me” (`GET /api/shared`) lists what has been shared with them, and the path of a
shared folder starts at the folder that was shared, each folder in it with the role
the user has on it.

### Links { #links }

Instead of an address, the owner can create a link (`src/files/invites.ts`, table
`invites`): a random 24-byte token, a role and an expiry after 1, 7 or 30 days. It
applies to everyone who opens it until it expires or the owner deletes it, and ends when the
node goes to the trash.

The link opens `/invite/<token>` in the web app, which shows who is sharing what (`GET
/api/invites/:token` needs no session). Anyone without a session signs in or creates an
account and comes back; “Accept invitation” adds a share with the link's role
or keeps a stronger one the user already has. A valid link also opens a
closed sign-up: the page sends its token in the `x-schreibzeug-invite` header, and the
sign-up hook in `src/auth/auth.ts` lets this one account in. This account is made for the
link: the hook accepts the link with the sign-up, so the person arrives with the share
(“Accept invitation” changes nothing afterwards). The address it was registered with is
not confirmed by the link, because the link names no address; it counts as above.

In the editor, the relay takes the role for each connection from the database. A viewer joins with
`mode: "view"`, whatever the client says, and the relay discards whatever would change the document
(`getLock`, `saveChanges`, `isSaveLock`, the save messages; DocsCoServer rejects the first
three from viewers as well). The web app opens the file read-only
(`put_Mode("view")`, `asc_setViewMode`, for a PDF also `asc_setPdfViewer`), without toolbar and
saving; with fast co-editing the engine is then a live viewer and shows the others' changes
as they come.

A viewer, and anyone looking at an [older version](files.md#looking-at-a-version), can still read the
comments and every sheet that is not hidden: the comments panel lists the comments and their replies and
leads to their places, without the fields and buttons that change them; the sheet tabs switch between the
sheets, without adding, renaming or deleting.

## Sign-up { #sign-up }

| Variable | Default | |
|---|---|---|
| `SCHREIBZEUG_OPEN_SIGNUP` | `false` | `true`: anyone who can reach the server may create an account. Otherwise only the first account can be created there. |
| `SCHREIBZEUG_AUTH_SECRET` | generated | Signs the session cookies, at least 32 characters. Without it, the server generates one on first start and keeps it in `SCHREIBZEUG_DATA_DIR/auth-secret` (mode 600). |
| `SCHREIBZEUG_TRUSTED_ORIGINS` | – | Further origins that may sign in and change things with a session, separated by commas. |
| `SCHREIBZEUG_TRUSTED_PROXIES` | – | The reverse proxies in front of the server (addresses or CIDR ranges). Sign-in and sign-up allow a few attempts per client in ten seconds; a client is the address of the connection, behind these proxies the first forwarded address that is none of them, never an `X-Forwarded-For` a client sends itself (`src/auth/client-ip.ts`, [Installation](installation.md#behind-a-reverse-proxy)). |

The first account takes over the files from the time before accounts (nodes without an owner), so
an existing installation keeps its files.

Signing in through Kontext also opens a closed sign-up: for everyone
Kontext knows belongs to the company (the sign-up hook lets Better Auth's callback
`/callback/:id` in). Implicit linking by email address is disabled (`@speicherstadt/auth-baseline`,
`disableImplicitLinking: true`): when an unlinked account already exists for that address,
Better Auth answers `account_not_linked`, the sign-in page says so, and signing in with the
password links Kontext right afterwards (`linkSocial`, only for the same address). When Kontext
confirms the address (`email_verified: true` in its ID token or userinfo, nothing else counts), it counts as confirmed, and what was shared with
it no longer waits; an address the provider does not confirm stays
unconfirmed and gets nothing through it. An account has exactly one person at Kontext: a second
`sub` is not linked (the account hook in `src/auth/auth.ts`), so that an address given to
someone new does not pass on the previous person's files. From then on the
account is found by Kontext's `sub`, so a changed address keeps it. The variables
are in [Schreibzeug in Kontext](kontext.md#settings).

## Managing accounts { #managing-accounts }

An account is either an admin or not. The first account of a server is admin; on a server that
already had accounts, migration 0010 makes the oldest one admin. Admins pass the role on and take
it away again, but there is always one admin who is not locked: the server refuses to take the role
from the last one (`last_admin`), and an admin cannot lock their own account (`lock_self`).

Admins see “Accounts” in the settings: every account with name, address, role, whether it is
locked, its last sign-in and the room its files take (all versions and the trash, as in
“Storage”). In the menu of each row:

- **Lock** and **Unlock**. A locked account is out on every way in: Better Auth creates no session
  for it (`databaseHooks.session.create.before` in `src/auth/auth.ts`, the sign-in page says
  “This account is locked”), its sessions end and their editors close, and `requireUser` refuses its
  personal access tokens and Kontext's tokens for it with `403 account_locked`
  (`src/auth/middleware.ts`). What it shared stays usable for the others, its signature requests stay
  open, and its tokens work again once it is unlocked.
- **Make admin** and **Remove admin role**.
- **Link to reset the password**, only for an account with a password: one that signs in only
  through Kontext changes it there. The admin passes the link on themselves (the server sends no
  email). It opens `/reset/<token>` in the app, works once and for 24 hours, ends the links made
  for the account before it, and signs the account out everywhere. It is Better Auth's
  `POST /api/auth/reset-password` with a token the server keeps only as a SHA-256 hash
  (`verification.storeIdentifier`, `src/accounts/reset-links.ts`).
- **Delete account** ([below](#deleting-an-account)), also the admin's own as long as there is another
  admin who is not locked.

The routes are `/api/admin/accounts` (`src/accounts/routes.ts`): only for admins (`403 admin_only`)
and only with a session in the app, never with a personal access token or a token from Kontext
(`403 app_only`). `GET /api/me` tells the app the signed-in person's role. Role, lock and last
sign-in live in the table `account_status` (`src/db/schema.ts`), beside Better Auth's own tables;
without a row an account is an ordinary one.

The decisions behind this (#153) are listed in `src/accounts/policy.ts`: the oldest account as admin
(`makeFirstAdmin` in `src/accounts/status.ts` and migration 0010), how long a link holds and that it
signs out everywhere, and what a locked account keeps. With Kontext as sign-in the page stays the same.

### Deleting an account { #deleting-an-account }

The dialog first says how many files the account has, the trash included, and how many signature
requests, and asks what should happen to the files:

- **Transfer to another account**, offered first: the admin chooses one that is not locked. The files
  arrive in a folder of their own, “Dateien von Anna Berger” (“Files of …” when the admin uses the
  app in English), so no name collides; what was in the trash is in the new owner's trash. Versions,
  images, shares and links stay as they are, and signature requests go on under the new owner. A share
  the new owner had on one of the files ends, because the file is theirs now. Editors others have open
  on the files stay open.
- **Delete for good**: at once, without the trash, as [there](files.md#trash); the bytes go with the
  next [collection](files.md#versions). Open signature requests are cancelled (their links stop
  working), completed ones go too, and so do the signed PDFs, which are files of the account. What
  others created or saved in the account's folders belongs to the account ([Sharing](#sharing)) and
  goes with it; the dialog says in how many files others have saved, as far as the versions still there
  name them ([who saved a version](files.md#version-authors)). Editing sessions on the files end at once,
  for everyone, and what no version holds yet is lost. If one of the dialog's numbers (files, those
  others saved in, signature requests, open ones) has changed by the time the admin confirms, nothing is
  deleted, and the dialog counts again. A new version the account saves itself does not count, unless it
  [thins out](files.md#versions) the last one someone else saved. Without files there is nothing to
  choose; empty folders go with the account.

Either way the account's sessions, password, link to Kontext, personal access tokens and reset links,
its role, and what others shared with it are gone, and its open editors close. The versions it saved in
files that stay, transferred or other people's, say “Deleted account”
([who saved a version](files.md#version-authors)). It happens in one transaction
(`src/accounts/delete.ts`): if a step fails, nothing has changed. There is no way back but a
[backup](installation.md#backups), and backups made before still hold everything.

Without a network, deleting fails at once, and the app does not send the request later on its own. If no
answer comes back, because the connection breaks or a proxy gives up, the account may be gone all the same;
the message says so, and reloading the page shows it.

Deleting does not keep the person out. Whoever signs in through Kontext again, or for whom Kontext
sends a token, gets a new account: empty, not admin, and with none of the old shares, only what is shared
with their address from then on or was still waiting for it. Where [sign-up](#sign-up) is open, a new
account with a password is possible too. To keep someone out, lock the account or end their access at
Kontext.

The routes are `GET /api/admin/accounts/:id/contents` (the numbers) and
`POST /api/admin/accounts/:id/delete` with `{ "files": { "action": "transfer", "to": "<account id>" } }`
or `{ "files": { "action": "delete", "seen": <the numbers> } }`. The second refuses the last admin
(`last_admin`), a new owner who is missing, locked or the account itself (`transfer_target`), and
numbers that no longer match (`account_changed`), each with `409`.

## For administrators { #for-administrators }

What is left to whoever runs the server:

- **No “forgot password”**: the sign-in page has no password reset and the server
  sends no email. Whoever knows their password changes it in the settings
  ([Changing the password](#changing-the-password)); for anyone who has forgotten
  theirs an admin makes a link ([Managing accounts](#managing-accounts)). If the only admin has
  forgotten theirs, the operator sets a new one in the container. The script hashes it
  the way Better Auth does (`better-auth/crypto` `hashPassword`) and writes it into the row
  of the `account` table for the address with the provider `credential` (`src/db/auth-schema.ts`); Better
  Auth stores addresses in lowercase:

  ```bash
  read -rsp "New password: " PASSWORD && export PASSWORD
  docker exec -w /app/apps/server -e EMAIL=anna@example.org -e PASSWORD schreibzeug bun -e '
  import { Database } from "bun:sqlite";
  import { hashPassword } from "better-auth/crypto";
  const { EMAIL, PASSWORD } = process.env;
  if (!EMAIL || !PASSWORD || PASSWORD.length < 12) throw new Error("Needs EMAIL and a PASSWORD of at least 12 characters.");
  const db = new Database("/data/schreibzeug.db");
  db.exec("PRAGMA busy_timeout = 5000");
  const { changes } = db
    .query("UPDATE account SET password = ?, updated_at = ? WHERE provider_id = ? AND user_id = (SELECT id FROM user WHERE email = lower(?))")
    .run(await hashPassword(PASSWORD), Date.now(), "credential", EMAIL);
  console.log(changes === 1 ? "Password changed." : "No account with a password under this address.");
  '
  unset PASSWORD
  ```

  `-w /app/apps/server` runs it where `better-auth` is installed; the password is read from the
  terminal and so stays out of the shell history. Signed-in devices stay
  signed in. An account that signs in only through Kontext has no password; the script says so
  and changes nothing.
- **Another admin**: if the only admin is gone or locked out, the operator makes another
  account admin in the container:

  ```bash
  docker exec -w /app/apps/server -e EMAIL=anna@example.org schreibzeug bun -e '
  import { Database } from "bun:sqlite";
  const db = new Database("/data/schreibzeug.db");
  db.exec("PRAGMA busy_timeout = 5000");
  const { changes } = db
    .query("INSERT INTO account_status (user_id, role) SELECT id, ? FROM user WHERE email = lower(?) ON CONFLICT (user_id) DO UPDATE SET role = excluded.role, locked_at = NULL")
    .run("admin", process.env.EMAIL);
  console.log(changes === 1 ? "Admin now." : "No account under this address.");
  '
  ```

  It also unlocks the account.
- **Erasing a person's data** (GDPR (DSGVO) Art. 17): an admin
  [deletes the account](#deleting-an-account) with its files, and everyone deletes their own files for
  good [from the trash](files.md#trash). Transferring erases less: the files stay, in a folder with the
  person's name. A file the account had open keeps the account's random id, without name or address, in
  its [editing session](collaboration.md#restarting-the-server) until someone changes and saves the file
  in a later one, or the server starts more than an hour after the last one ended. Left to the operator are
  backups made before, what the person wrote into other people's documents, shares still waiting for
  their address, and whoever others asked to sign a PDF, with or without an account
  ([PDFs](pdf.md#signatures-from-others)): their name, email address, status, times and reason for
  declining stay in `signature_signers`, their signature in the request's PDF, also after the request has
  ended, until the file it was made for is deleted for good; the signed file at the end is a file of its
  own and stays.

## Web app { #web-app }

`src/api/account.ts` wraps Better Auth's client (`better-auth/client`); TanStack Query
keeps track of who is signed in. Every page except `/login`, `/invite/:token` (a link someone
shared, [Links](#links)), `/reset/:token` (a link to reset a password,
[Managing accounts](#managing-accounts)) and `/sign/:token` (a link to sign a PDF,
[PDFs](pdf.md#signatures-from-others)) sits under a route that first reads the session and sends
everyone without a session to `/login?redirect=…` (`src/router.tsx`). A `401`
on a later query or mutation of TanStack Query does the same, and the sign-in leads back to the page
that was open (`src/main.tsx`). It comes at once, without waiting for a query's retries; only the editor
waits for them, because signing in in another tab lets a retry succeed. Unsaved text of a text file waits for the
same person to sign in again ([Markdown and text files](text.md#saving)).
A save in an editor calls the API directly and only shows the error. The editor opens documents as the
signed-in user; the navigation shows the name and the way out. On a phone, where the side menu is a bar, they sit
behind a button with the person's initials at the right end of the top row (`AccountMenu` in `src/shell.tsx`); it is
not there in Kontext's frame or when working on this computer, where nobody signs in.

## Tests { #tests }

`apps/server/test/accounts.test.ts`: no session, no API; each person sees only their files;
closed sign-up and the takeover of old files; the secret file. `apps/server/test/password.test.ts`
changes a password and tries to get around it: without or with a wrong current password, for
someone else, without a session or with a token, from another origin, by guessing; and that the
other devices are signed out and their editors closed. The server tests keep Better Auth's origin
check on, as in production (it is off under `NODE_ENV=test` or with `TEST` set otherwise).
`apps/server/test/admin.test.ts` covers managing accounts and the attacks on it: someone who is
not admin on every admin route, an admin with a personal access token or a token from Kontext, a
locked account with its session, a new sign-in, a personal access token, a token from Kontext and
an open editor, the last admin giving up the role, a reset link used twice or too late, and
migration 0010; `e2e/admin.spec.ts` locks, unlocks, passes on the role and resets a password
through a link in the app. `apps/server/test/account-delete.test.ts` covers deleting an account: what
is transferred and what goes, that no table still names the account (the editing sessions above
excepted), that a failing step changes
nothing, and two admins deleting each other; `account-delete-live.test.ts` does it with editors open,
a signature being written and the person coming back through Kontext, and
`e2e/account-delete.spec.ts` in the app. The server tests
register an account in their harness. In the E2E run (`SCHREIBZEUG_OPEN_SIGNUP=true`)
each test registers its own account through the API (`e2e/app.ts`); `e2e/accounts.spec.ts` goes through the
form, signs out and back in (on a phone, with a 360 px screen, by tapping and with the keyboard), checks that someone else's folder is not
found, and changes the password in the settings while a second device is signed out. `apps/server/test/shares.test.ts` covers the roles, shares on folders, the
revoking of a share, the trash and the marking of an unconfirmed address;
`apps/server/test/edge.test.ts` the size limits for bodies, the address the sign-in rate limit
counts, and the origin check for cookie requests and WebSocket upgrades;
`e2e/sharing.spec.ts` shares a folder between two accounts: read-only with live changes
and for editing; and someone without an account follows a link, signs up and accepts it.
`e2e/view-only.spec.ts` reads comments in all four editors and switches sheets as a viewer; in an older
version it reads the comments of a document and switches the sheets of a spreadsheet.
`apps/server/test/invites.test.ts` covers links: reading one without a session, accepting, roles that
never get weaker, deleting, expiry, the trash and a closed sign-up that only
a valid link opens and that accepts that link.
