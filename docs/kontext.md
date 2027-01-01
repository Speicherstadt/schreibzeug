---
title: "Use Schreibzeug inside Kontext"
description: >-
  Sign in through Kontext or another OpenID Connect provider and show Schreibzeug as its Documents
  module: what to set and what changes.
---

# Schreibzeug in Kontext { #schreibzeug-in-kontext }

[Kontext](https://github.com/Speicherstadt/kontext) (mail, calendar, contacts, tasks and chat) shows
Schreibzeug as its **Documents** module. Both remain separate services. Without Kontext nothing changes.

Kontext's `deploy/compose.yaml` brings Schreibzeug along. There you only set `SCHREIBZEUG_URL` (a DNS record of
its own) and `SCHREIBZEUG_CLIENT_SECRET` in Kontext's `deploy/.env`, and keep `documents` in `COMPOSE_PROFILES`.

## Set it up yourself { #settings }

1. At the provider, register the callback `<SCHREIBZEUG_URL>/api/auth/callback/oidc`.
2. Set these variables on Schreibzeug:

    - `SCHREIBZEUG_URL`: Where browsers reach Schreibzeug; **without it the server does not start**
    - `OIDC_ISSUER`: The provider's issuer, for Kontext `https://kontext.firma.de/api/auth`
    - `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`: As registered; Kontext: `schreibzeug` and its `SCHREIBZEUG_CLIENT_SECRET`
    - `OIDC_NAME`: Name on the sign-in button, default `Kontext`
    - `SCHREIBZEUG_EMBED_ORIGIN`: The one origin that may show Schreibzeug in a frame

3. Run both under one site, such as `kontext.firma.de` and `dokumente.firma.de`, so no third-party cookies are needed.

Signing in also works with other providers such as Microsoft Entra, Google or Keycloak.

## Sign in { #signing-in-through-kontext }

The sign-in page shows **Sign in with Kontext** above email and password. Inside Kontext's frame, people
who are signed in there are signed in without being asked.

A new person gets an account. An existing account with that address is connected after signing in once
with its password ([Sign-up](accounts.md#sign-up)).

## Inside Kontext's window { #embedded }

Schreibzeug hides its own name and account menu, follows Kontext's light or dark theme, and offers
**Open in new tab** in the editor.

## Files in Kontext { #files-in-kontext }

Kontext puts documents into chats, tasks and events, and shares them for viewing as their owner.
Colleagues without an account yet get access at their first sign-in, if the provider confirms the address
(`email_verified`).

A shared mailbox (info@, rechnung@) gets its own account and a folder named after its address. Kontext
shares it with the mailbox's people; they find it under “Shared with me”. Nobody signs in as the mailbox.

## Request signatures { #signature-requests }

When someone [requests signatures](pdf.md#signatures-from-others) inside Kontext's window, Schreibzeug tells Kontext.
Kontext's server can then read the request with its links and send them by email, from the person's own mailbox.
Inside that window Schreibzeug itself sends no email, even with a [mail server](server-setup.md#email). Without a Kontext
version that does this, copy the links yourself. In a tab of its own Schreibzeug can [send them](pdf.md#links-by-email).

## When someone leaves { #sign-out }

When someone leaves or is locked out in Kontext, Kontext signs them out of Schreibzeug too: sessions and
access tokens end and open editors close.

How it works inside: [Kontext integration](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/kontext-internals.md).
