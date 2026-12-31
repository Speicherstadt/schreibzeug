---
title: "Backups, restore and updates"
description: >-
  Back up a running Schreibzeug server consistently, restore it into an empty volume and update to a
  new version without losing data.
---

# Backups and updates { #backups-and-updates }

Back up while the server runs, and always before an update.

!!! warning "A backup is as sensitive as the server"
    It holds every document, `auth-secret` and the key the server signs with. The commands below set
    `umask 077`, so only its owner can read the archive.

## Back up { #backing-up }

The script in the image first copies the database consistently (SQLite's
`VACUUM INTO`, including what is still in `schreibzeug.db-wal`), then exactly the blobs that copy refers to,
`auth-secret` and `signing-certificate.p12`.

Should collection remove a blob in the meantime (its version was thinned out or its file deleted for good,
[Files](files.md#versions)), it copies the database again. It writes into the data volume, so the volume needs room
for a second copy of the data.

Then archive the copy with a throwaway container, here into the current folder, and remove it from the volume. With
Compose the volume is called `schreibzeug_schreibzeug-data` (the project name first):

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

The backup is complete only when the script ends with exit code 0. It never overwrites: if the target exists, or none
is given, it stops with exit code 2. Exit code 1 means the backup failed, and nothing is left under the target.

The script works in a folder `.backup.partial-…` next to the target and gives it the target's name only when it is
complete; if the script is interrupted, for instance because the container stops, delete that folder. The archive has
the layout of the data folder, so [Restore](#restore) unpacks it as it is.

With `SCHREIBZEUG_AUTH_SECRET` instead of `auth-secret`, keep its value with the backup: it signs
the session cookies, and without it everyone has to sign in again. A file named in
`SCHREIBZEUG_SIGNING_P12` is not in the backup either; keep it and its password.

## With the server stopped { #with-the-server-stopped }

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

## Restore { #restore }

!!! warning "Restoring empties the volume"
    - **Back up** what is in it now ([above](#backing-up)) before you start.
    - **Use the image version** the backup was made with, or a newer one: the schema never goes back.

In the first line of the commands, replace `schreibzeug-YYYY-MM-DD.tar.gz` with the name of your archive
(`ls schreibzeug-*.tar.gz`). If the archive cannot be read, nothing is deleted.

With Compose the volume is the one named in `compose.yaml`, so the archive goes in there: empty it
and unpack, with the server stopped.
The `chown` gives everything, including the volume's top folder, to uid 1000, which the
server runs as:

```bash
ARCHIVE=schreibzeug-YYYY-MM-DD.tar.gz
cd /opt/schreibzeug
docker compose -f deploy/compose.yaml stop schreibzeug
docker run --rm -e ARCHIVE="$ARCHIVE" -v schreibzeug_schreibzeug-data:/data -v "$PWD":/backup alpine \
  sh -c 'tar -tzf "/backup/$ARCHIVE" >/dev/null && find /data -mindepth 1 -delete &&
    tar -xzf "/backup/$ARCHIVE" -C /data && chown -R 1000:1000 /data'
docker compose -f deploy/compose.yaml start schreibzeug
```

Without Compose, unpack the archive into a volume of its own and start the container on it; the
volume `schreibzeug-data` stays until you remove it. The `chown` gives everything, including the volume's top
folder, to uid 1000, which the server runs as:

```bash
ARCHIVE=schreibzeug-YYYY-MM-DD.tar.gz
docker stop schreibzeug
docker volume create schreibzeug-restored
docker run --rm -e ARCHIVE="$ARCHIVE" -v schreibzeug-restored:/data -v "$PWD":/backup alpine \
  sh -c 'tar -tzf "/backup/$ARCHIVE" >/dev/null && find /data -mindepth 1 -delete &&
    tar -xzf "/backup/$ARCHIVE" -C /data && chown -R 1000:1000 /data' && docker rm schreibzeug
```

If the archive cannot be read, the old container is still there: `docker start schreibzeug`. Never start a
container on a volume the command did not fill.

Then start it as under [Without Compose](installation.md#without-compose), with `-v schreibzeug-restored:/data`.
From then on, write `schreibzeug-restored` wherever this page says `schreibzeug-data`.

## Update { #updating }

What has changed and which updates need a step of their own is in the
[changelog](https://github.com/Speicherstadt/schreibzeug/blob/main/CHANGELOG.md). Make a
[backup](#backing-up) first: the database schema is brought up to date on startup
(`apps/server/drizzle`) and never back, so the backup is the way back to the older version.

Documents can stay open. When it is told to stop, the server has the open editors save, for five seconds at most,
and they reconnect if it is back within about 90 seconds; after that, the documents have to be reopened. Stopping
takes up to eight seconds in all, less than the ten Docker and Podman give it. Stop it with `docker stop`, not
`docker rm -f`, which ends it at once.

!!! warning "Coming from an image up to 0.1.3? Change the owner of the data first"
    Those images ran the server as root; newer ones run it as uid 1000 and cannot write to old data. Run this
    once, before the update commands.

    With Compose:

    ```bash
    cd /opt/schreibzeug
    docker compose -f deploy/compose.yaml stop schreibzeug
    docker run --rm --user root -v schreibzeug_schreibzeug-data:/data tristanteu/schreibzeug:0.1 chown -R 1000:1000 /data
    ```

    Without Compose:

    ```bash
    docker stop schreibzeug
    docker run --rm --user root -v schreibzeug-data:/data tristanteu/schreibzeug:0.1 chown -R 1000:1000 /data
    ```

    For a folder mounted from the host: `sudo chown -R 1000:1000 /srv/schreibzeug`.

With Compose, `git pull` fetches what has changed in `deploy/`, and the version in `.env` picks
the image:

```bash
cd /opt/schreibzeug && git pull
nano deploy/.env    # set SCHREIBZEUG_VERSION to the new release; add new lines from .env.example
docker compose -f deploy/compose.yaml pull && docker compose -f deploy/compose.yaml up -d
```

`deploy/.env` is your own copy and does not change with `git pull`; `git diff ORIG_HEAD --
deploy/` shows what has changed there. Caddy has a fixed version in `compose.yaml`; a
new one comes with `git pull`.

Without Compose, you pull the new version and restart the container, with the same
settings:

```bash
docker pull tristanteu/schreibzeug:0.1
docker stop schreibzeug && docker rm schreibzeug
docker run -d --name schreibzeug --restart unless-stopped \
  -p 127.0.0.1:3000:3000 -v schreibzeug-data:/data \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
  -e SCHREIBZEUG_URL=https://office.example.org \
  -e SCHREIBZEUG_TRUSTED_PROXIES=172.16.0.0/12 \
  tristanteu/schreibzeug:0.1
```

To switch to another minor version, change the tag in both places (e.g. to
`:0.2`).
