---
title: "Accounts, sharing and administration"
description: >-
  Sign in, share files with colleagues or by link, open or close sign-up, and lock, reset or delete
  accounts as an administrator.
---

# Accounts { #accounts }

Everyone signs in with email address and password or, if the server offers it, through another
service such as [Kontext](kontext.md). The desktop app's local folder needs no account.

**Jump to:** [share](#sharing) · [sign-up](#sign-up) · [manage accounts](#managing-accounts) ·
[forgotten password](#for-administrators)

## Share a file or folder { #sharing }

1. Press **Share** in the file list. Only the owner can.
2. Enter the email address of an account and choose `view` or `edit`.

The other person finds it under **Shared with me**.

A share on a folder applies to everything inside it, and everything stays the property of its owner.

| | view | edit | owner |
|---|:-:|:-:|:-:|
| Open, download, see versions | ✓ | ✓ | ✓ |
| Save, restore a version, rename, create in a folder | | ✓ | ✓ |
| Move, move to trash, share | | | ✓ |

**Renaming** also needs access to the folder it is in. Someone you share a single file or
folder with can only change upper and lower case in its name.

!!! warning "An address is not proof of a person"
    On a server with passwords only, nobody confirms addresses. The share list then marks the account
    “address not confirmed”: check that it really is the person you mean.

With Kontext sign-in, you can share with an address that has no account yet. The share waits until that
person signs in through Kontext for the first time. An account with a password under that
address gets it only once it is connected to Kontext: **Sign in with Kontext**, then sign in once with the password.

### Share by link { #links }

Create a link with a role that holds 1, 7 or 30 days. It works for **everyone** who has it, until it
expires, you delete it or the file goes to the trash. A valid link also lets a new person create an
account, even if sign-up is closed.

## Change your password { #changing-the-password }

In **Settings → Password**, enter the current one and the new one twice (12 to 128 characters). This
signs out your other devices; access tokens stay valid until you revoke them. Three tries in ten seconds are the limit.
If the server does not answer, the new password may already be in effect.

If you sign in only through Kontext, change the password there.

## Who may sign up { #sign-up }

!!! warning "Create the first account before the server is public"
    On a new server the first account can be created by whoever comes first. It becomes the admin and
    takes over files from the time before accounts.

After that, sign-up is closed: new people come through a share link or Kontext. With
`SCHREIBZEUG_OPEN_SIGNUP=true`, anyone who can reach the server may create an account.
The variables are listed under [Settings](installation.md#settings).

## Manage accounts { #managing-accounts }

Admins find **Accounts** in the settings, with role, lock, last sign-in and space used. Per account:

- **Lock** or **Unlock.** A locked account cannot sign in or use tokens; after unlocking, its tokens work again.
- **While locked,** what it shared stays usable and its signature requests stay open.
- **Make admin** or **Remove admin role.** At least one admin who is not locked always remains.
- **Link to reset the password.** Pass it on yourself; it works once, for 24 hours, replaces earlier links and signs the account out.
- **Delete account.**

Only admins in the app can do this, never an access token. You cannot lock yourself. On a server updated from before admins, the oldest account became admin.

### Delete an account { #deleting-an-account }

!!! warning "Deleting cannot be undone"
    Only a [backup](backups.md) brings an account back. To merely keep someone out, **lock** it instead,
    or end their access at Kontext: a deleted person who signs in through Kontext gets a new, empty account.

The dialog first counts the files and signature requests and asks what to do with them:

- **Transfer to another account** (offered first): the files arrive in a folder named after the person; shares and links stay.
- **Delete for good:** at once, without the trash. This includes what **others** created in the account's folders, and open signature requests are cancelled.

Deleting for good ends editing sessions on these files at once, and unsaved changes are lost. Completed
signature requests and their signed PDFs go too.

Either way, the account's sessions, password, tokens and the shares with it are gone.

!!! warning "Reusing an address from Kontext"
    An account belongs to one person at Kontext. Before a new person gets the same address, delete the old account
    (transfer its files). Otherwise they cannot sign in to it.

If the server does not answer a deletion, the account may be gone anyway: check the list.

## Forgotten password or no admin left { #for-administrators }

There is no “forgot password” link, and the server does not send one by email. An admin creates a
[reset link](#managing-accounts). If the **only admin** is locked out, whoever runs the server uses
these commands.

??? note "Set a new password in the container"
    The password is read from the terminal, so it stays out of the shell history. With Compose, run this in
    `/opt/schreibzeug`:

    ```bash
    read -rsp "New password: " PASSWORD && export PASSWORD
    docker compose -f deploy/compose.yaml exec -w /app/apps/server -e EMAIL=anna@example.org -e PASSWORD schreibzeug bun -e '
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

    Without Compose, the first words of the `docker` line are `docker exec` instead of
    `docker compose -f deploy/compose.yaml exec`.

    Signed-in devices stay signed in. An account that signs in only through Kontext has no password; the
    script says so and changes nothing.

??? note "Make another account admin in the container"
    This also unlocks the account. With Compose, run this in `/opt/schreibzeug`:

    ```bash
    docker compose -f deploy/compose.yaml exec -w /app/apps/server -e EMAIL=anna@example.org schreibzeug bun -e '
    import { Database } from "bun:sqlite";
    const db = new Database("/data/schreibzeug.db");
    db.exec("PRAGMA busy_timeout = 5000");
    const { changes } = db
      .query("INSERT INTO account_status (user_id, role) SELECT id, ? FROM user WHERE email = lower(?) ON CONFLICT (user_id) DO UPDATE SET role = excluded.role, locked_at = NULL")
      .run("admin", process.env.EMAIL);
    console.log(changes === 1 ? "Admin now." : "No account under this address.");
    '
    ```

    Without Compose, start the command with `docker exec` instead of `docker compose -f deploy/compose.yaml exec`.

## Erase a person's data { #erasing-data }

For GDPR (DSGVO) Art. 17, an admin [deletes the account](#deleting-an-account) with its files, and
everyone deletes their own files for good [from the trash](files.md#trash). Transferring erases less.

Left to the operator:

- **Backups** made before, and what the person wrote into other people's documents.
- **Shares** still waiting for their address.
- **Signature data.** Name, address, status, times, reason for declining, when an [email](server-setup.md#email) with the link went out, the [log](pdf.md#audit-report), with IP addresses only if [turned on](server-setup.md#signing-log-ip), and the signature in the PDF stay until the file is deleted for good. This includes people without an account whom others asked to sign. The signed file and a separate audit report stay, with the names of the signers and the requester, the times, and whether a link was used in the requester's browser. After a transfer that includes the deleted account's name there, and its IP addresses in the log, if stored.
- **An account's random id**, without name or address, can remain in an editing session for a while.

How it works inside: [accounts](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/accounts-internals.md).
