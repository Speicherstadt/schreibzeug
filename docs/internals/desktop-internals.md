<a id="desktop-internals"></a>

# The desktop app, inside

For developers. For using it, see [Desktop app](https://schreibzeug.app/desktop.html).

## How it fits together

- **The start page** (`apps/desktop/index.html`, `src/main.ts`, `src/servers.ts`, `src/start.ts`) is the app's own
  page. “Open” starts the local server and opens the folder; “Change folder…” picks another one.

  For a server it completes what is typed (`schreibzeug.example.org` gets `https://`, `localhost:3000` or an address
  on the local network `http://`), checks that something answers at `/api/health`, and keeps the last five servers in
  its own storage.

  The next launch goes back to where the app last was: to the folder or to the newest server.
- **The server serves the web app**: when `SCHREIBZEUG_WEB_DIR` points to `apps/web/dist`, the API server answers
  every path that is not `/api` with the built app and unknown paths with `index.html` (`apps/server/src/web.ts`).

  The window loads the server's address directly, so sessions, the collaboration socket and the engine work exactly as
  in a browser on that server; no cross-origin requests, no second copy of the UI in the app.
- **The window** (`src-tauri/src/lib.rs`): downloads go to the Downloads folder (“Downloads” in the home directory
  where Linux has not set one up), without overwriting a file (`downloads.rs`).

  A page of the same server that opens a new window (a new or copied document) gets an app window in which the session
  applies; any other link (Ctrl+click on a link in a document, a click on one in a PDF) opens in the system browser,
  only for http, https and mailto.

  “On this computer”, “Choose folder…” and “Connect to server…” (back to the start page) are in the ⋮ menu next to the
  name at the bottom left; the window has no menu bar of its own, only macOS keeps one at the top of the screen.

  The app marks every page it shows (`window.schreibzeugDesktop`), and a command is a navigation to
  `https://desktop.schreibzeug.invalid/<command>`, which the window intercepts before it loads (`windows.rs`
  `desktop_action`), so neither the local pages nor a server's pages need native calls for it
  (`apps/web/src/desktop.ts`).
- **The local server** (`local.rs`): started on first use with a random key, stopped with the app. It ends when its
  stdin closes, so a crashed app leaves nothing running; the app stops it the same way, on every system, and kills it
  only if it has not ended in time.

  A new folder restarts it and closes the windows that showed the old one, after their editors
  [have saved](#closing-windows).

  The folder is stored in `settings.json` in the app's config folder (`settings.rs`); without an entry it is the
  system's Documents folder (the Windows Known Folder, `~/Documents` on macOS, the XDG one on Linux), called
  “Documents” or “Dokumente” in the app.
- **Content-Security-Policy**: the pages of a server and of the local server get the server's
  ([Hardening](https://schreibzeug.app/server-setup.html#hardening)): both serve the app with `webRoutes`, which sets it, and add the other
  headers with `securityHeaders` (`apps/server/src/security-headers.ts`), so the app and the engine run under the same
  rules as in a browser.

  A server of an older version sends only `frame-ancestors`.

  The start page keeps none (`"csp": null` in `tauri.conf.json`): it is the app's own page, shows no document and
  checks any address that is typed in, so a policy for it would have to allow requests to every server.
- **Language**: the app speaks German when the system's language is German and English otherwise.

  The web app inside it picks German or English from the same languages, but falls back to German (Paraglide's
  `baseLocale`) when the system lists neither, e.g. French.

  The start page picks it from `navigator.languages`, which the webview fills from the system (Chromium on Linux from
  `LANG` and the like, so `LANG=C.UTF-8` is English), and holds both texts (`src/texts.ts`; `index.html` itself is
  English).

  It tells the app with `set_locale`, so the folder dialog, the errors the start page shows, the name of the Documents
  folder and the macOS menu bar follow it (`src-tauri/src/texts.rs`); until then they are English.
- **Native calls only from the start page**: its commands (`open_local`, `local_folder`, `choose_folder`,
  `set_locale`, `take_opened`) belong to the app itself; the pages of a server or of the local server get none
  (`capabilities/default.json` grants only the core defaults, and only to the app's own window content).

The browser engine on Windows (WebView2, Chromium) and macOS (WebKit) is the system's. On Linux the app brings
Chromium itself (CEF, `tauri-runtime-cef` from Tauri 3) instead of WebKitGTK, which is slow with the editors' canvas
and differs from the browsers the web app is tested in. That makes the Linux packages about 170 MB larger.

A Linux build can contain only one engine (the WebKitGTK runtime builds on GTK 3, CEF on GTK 4), so the folder dialog
there goes through the XDG Desktop Portal (the desktop's own dialog) instead of GTK 3. Tauri 3 and its CEF runtime are
alpha versions.

Chromium, as CEF builds it, talks to Google on its own: Secure DNS probes, sign-in status, search, the translation
model, network time and component updates. The app turns all of that off (`runtime()` in `src-tauri/src/lib.rs`); a
net log of the app (`--log-net-log`) then shows only requests to the app's own pages and server.

In the Linux packages the bundler moves the app's binary to `/usr/share/Schreibzeug/` and leaves the local server in
`/usr/bin/`; the app looks in both places (`local.rs`).

### Closing windows

Only the open editor can save a document, and no runtime lets the page's `beforeunload` ask when a window closes (CEF's
`close_browser(1)`; wry drops the webview). So before a window closes, the app ends, another folder is shown or the main
window goes elsewhere, the app asks the pages concerned (`src-tauri/src/asking.rs`, `rounds.rs`, `ending.rs`):

1. It evaluates `window.schreibzeugMayClose?.()` in the page, again and again. On the first question the editor saves as
   when [leaving the document](collaboration-saving.md#leaving-the-document), with the same dialog if that fails
   (`apps/web/src/editor/use-save-before-close.ts`). The answers (`MayClose` in `apps/web/src/desktop.ts`):

   | Answer | Meaning | The app |
   |---|---|---|
   | `true`, or none | nothing is open, or it is saved, no text waits for the sign-in ([Saving](text-internals.md#saving)), nothing is being uploaded, and no failure is still to be shown | goes on |
   | `false` | the editor saves | waits, with a limit |
   | `"slow"` | after ten seconds the dialog asks whether to wait | as with `"asking"`; if the app ends, as with `false` |
   | `"asking"` | the save failed, text waits for the sign-in, files are being uploaded, or a failure was not shown yet, and a dialog asks | brings the window to the front and waits for the person |
   | `"stays"` | the person stays, or someone else changed the text file and that dialog is open | brings the window to the front, closes nothing, keeps the folder |

   The limit is five seconds if the app ends, otherwise 20, because an engine can be busy that long in a large document.
   Then it goes on without the page, also if the page no longer answers. If the computer slept meanwhile, the limit
   starts again.

   Meanwhile someone may have typed on in another window. So after a dialog, or a round of more than a second, the app
   asks again: after a dialog every page, otherwise once more and without those that did not answer in time. If the app
   ends, the five seconds hold for all rounds since the start or the last dialog together, but each further round gets
   at least one.

   “Close without saving” closes the document first: as long as its editor is in the session, the local server would
   wait for its save.

   The local server could not do this alone: it does not know of text an engine has not sent yet, nor of text files,
   which have no session. Pages of a Schreibzeug server are asked, too; an older one does not know the question, and its
   window closes at once.
2. Then the local server's stdin closes, if it has to stop. It asks the editors once more
   ([Stopping the server](collaboration-saving.md#stopping-the-server)), for what was typed since.

When the app ends, both together take about eight seconds (`STOP_TIMEOUT`), one or two more if a further round is
needed, counted from the last answer if a dialog was open. Then it kills the server. A second later the app ends its own
process, should the webviews still be there: CEF waits without limit for a page whose script hangs.

It ends with the last window that is not closing already. If the person stays in one of several, the app goes on with
that window, and it can be closed again at once; the others someone closed are saved and close. “Quit” in the macOS
menu then closes none. The waiting happens on threads of its own, so the windows stay usable.

If the main window was closed while another stayed open, another folder, “On this computer” and “Connect to server…”
open it again (`windows.rs` `navigate_main`, `close_other_windows`): the start page's commands need the window of that
name.

On macOS, “Quit” in the menu is an item of the app's own, because the predefined one ends the app at once. If macOS
ends the app without asking (from the Dock, at logout or shutdown) or Windows shuts down, no page can be asked any more
and only step 2 is left. On Linux, a signal such as SIGTERM ends the app at once, and its windows with it: what was
typed since the last save is lost.

## Files on this computer

`apps/local` is a small server for working without a Schreibzeug server: it speaks the part of the files API a single
person needs (the same routes and shapes as `apps/server`, from `@schreibzeug/files-api`), over a folder on the
computer, by default the system's Documents folder.

The web app is the same; it asks `/api/info` what kind of server it is talking to, names the top level after the
folder (“Documents”) for `local`, and leaves out what only makes sense with accounts.

- **Files are the files**: a folder in the app is a folder on the disk, a file is a file.

  New documents, uploads, copies, renaming and moving happen there; a save overwrites the file (first written under a
  temporary name next to it, then renamed). The new file takes over the group and the rights of the old one
  (`src/file-rights.ts`), and until then only the person can read it. If the group cannot be set, because the person is
  not in it, the new group and everyone else get only what both the old group and everyone else had. The new file
  belongs to whoever saved it. Access control lists and extended attributes are not taken over; on Linux the group can
  then have more rights than the list gave it. On Windows the new file has the rights of its folder.

  Hidden files, Office's `~$` lock files and `desktop.ini`/`Thumbs.db` are not listed, and a new file, folder or name
  that the list would hide is rejected (400) before anything happens on the disk.
- **What the system refuses** comes back as an answer with a code (`src/disk-errors.ts`, `src/disk-steps.ts`): no rights or a read-only drive
  (`EACCES`, `EPERM`, `EROFS`) as `folder_read_only`, `folder_unreadable` or `file_unreadable`, a full drive (`ENOSPC`,
  `EDQUOT`) as `disk_full`.

  If renaming or moving fails, the server tries whether the folders can be written to. If so, only the file is the reason
  (`entry_locked`): Windows refuses to replace one that is read-only or open in another program. One that cannot even be
  read is `file_in_use`. The errors of Windows are only simulated in the tests.

  A copy goes straight to its name and is removed if it fails: on macOS the copy of a locked file is locked too and could
  not be renamed.

  Recent files and the search by ID skip a subfolder that cannot be read.

  Deleting is up to the system's trash, which gives no reason: always `trash_failed`.
- **IDs**: the API names nodes by UUID; here a node's ID is a UUID v5 of its path below the top level, so a link stays
  the same after a restart.

  Renaming or moving keeps the ID as long as the server is running (`src/ids.ts`), so an open editor stays with its
  file. Deleting ends it, also for everything in a deleted folder: a new file at the same path gets another ID, so a
  window that still has the old one open cannot save over it. After a restart the new file has the usual ID of its path.
  What comes back out of the trash is known by its inode and time of creation, a file also by its last change, and gets
  its old ID back. A file gets a new one if it has further hard links or was changed before the app saw it again; so
  does anything on a drive without times of creation or where the inode changes on the way, such as FAT.
- **Deleting** moves to the system trash (`gio trash` on Linux, the Finder on macOS, the Recycle Bin on Windows;
  `src/trash.ts`) and only counts as done once the file is gone. A save of the file still under way is waited for.
  Windows that have the file open then say that it no longer exists and keep its text on the screen to download;
  Markdown and text files, which have no editing session, only with the next save. If someone takes the file back out
  of the trash in the file manager, they have to reload the page to go on.

  There is no trash page of its own, no sharing, no links, no versions to go back to, no search and no jobs for an
  open document; these routes answer “Das gibt es nur auf einem Schreibzeug-Server” (that only exists on a Schreibzeug
  server) (`src/app.ts`).

  The version number only counts the saves since the server started, which the editing session needs.
- **Storage**: `/api/storage` reports the space on the folder's drive and no usage of its
  own; the app shows no bar for it, the system's file manager does that, only the
  notice when less than 1 GB is free ([Files](files-internals.md#storage)).
- **Markdown and text files** open in the text editor ([Markdown and text files](https://schreibzeug.app/text.html)): a save only goes through
  as long as the file on the disk is still the bytes it came from, so a change by another program (an editor, a sync
  tool) is not overwritten; the editor asks instead.
- **Editing** uses the same relay as the server (`apps/server/src/collab`), so two windows on the same file edit
  together.

  A session opens the version it started at and plays its changes on top, even after saves have moved the file on; the
  folder keeps no older versions, so the server holds the bytes of each session's first version for as long as the
  session lasts (`src/session-bases.ts`), and serves them for `?version=` (a file written from outside before the
  session first loaded, with no change made yet, starts the session as it is).

  Images inserted while editing wait in a cache folder until the file is saved with them.
- **Only for this computer** (`src/gate.ts`): the server listens on 127.0.0.1 and wants the key the app generated at
  launch.

  The app opens `/api/local/unlock?token=…`, which leaves an HttpOnly cookie with SameSite=Strict; a request with a
  foreign hostname (DNS rebinding) or a change sent from a page of another site is rejected.
- **MCP** (`src/mcp.ts`): `/mcp` offers the same tools as a server ([MCP server](mcp-internals.md#on-this-computer)), without a
  key, behind the same check of host and origin; its tools reach the local API with the app's own key.

  The app starts the local server on a free port (`PORT=0`, `src-tauri/src/local.rs`), a different one at every
  launch, so an MCP client set up with the app's address stops working after the app restarts.

| Variable | Meaning |
|---|---|
| `SCHREIBZEUG_LOCAL_ROOT` | The folder shown; if not set, `~/Documents`, otherwise the home directory |
| `SCHREIBZEUG_LOCAL_ROOT_NAME` | What the app calls it; if not set, the folder's own name |
| `SCHREIBZEUG_LOCAL_TOKEN` | The key (at least 16 characters); if not set, a random one, printed with the unlock address |
| `PORT` | 0 (default): any free port |
| `SCHREIBZEUG_WEB_DIR` | The built web app, served next to the API |
| `SCHREIBZEUG_LOCAL_CACHE` | Where images wait until they are saved; by default a folder in the system's temp folder |
| `SCHREIBZEUG_MAX_UPLOAD_MB` | The largest file to upload or save; 512 by default |
| `SCHREIBZEUG_LOCAL_EXIT_WITH_STDIN` | `1`: exit when stdin closes; the desktop app sets this so the server ends with it (`src-tauri/src/local.rs`) |
| `USER`, `USERNAME` | The name shown for the one person; the name of the system account |

As soon as it listens, it prints `SCHREIBZEUG_LOCAL_READY http://127.0.0.1:<port>`. By hand, with the
web app's dev server in front:

```sh
SCHREIBZEUG_LOCAL_ROOT=~/Dokumente PORT=3300 bun run --filter @schreibzeug/local start
SCHREIBZEUG_API_URL=http://localhost:3300 bun run --filter @schreibzeug/web dev
# then open http://localhost:5173/api/local/unlock?token=<the printed token>
```

## Building

The app contains the built web app (`apps/web/dist`, with the engine) and the local server,
compiled with `bun build --compile` into one executable per platform (`scripts/sidecar.ts`, run by
Tauri into `src-tauri/binaries/` before every build). So build the web app first:

```sh
bun run engine:prepare && bun run build          # apps/web/dist (Linux x86_64 for the engine's fonts)
bun run --filter @schreibzeug/desktop desktop:dev     # the app against the start page's dev server
bun run --filter @schreibzeug/desktop desktop:build   # installer for this machine
```

The engine's fonts and the Bun runtime make the installers large (about 200 MB); slimming down the
fonts comes later.

Linux needs GTK 4.14 or newer (`libgtk-4-dev librsvg2-dev`; Ubuntu 24.04, Debian 13); Chromium (CEF, about 1 GB) is
downloaded by the first build, to `CEF_PATH` if set.

The workflow **Actions → Desktop app** builds the web app once on Linux and then all three platforms: AppImage, .deb
and .rpm; .msi and a setup .exe; a .dmg for Intel and Apple Silicon.

It runs every night on `main`, in a pull request that changes `apps/desktop/`, `apps/local/` or the workflow once it
is ready for review, and by hand, and keeps the installers as artifacts, so a failing build shows before the tag;
every release (**Actions → Bump version**, see [Development](https://schreibzeug.app/development.html#releases)) builds them as well and
attaches them to the GitHub release.

The version comes from `apps/desktop/package.json`, which the bump keeps at the release's version. The .rpm is
compressed with zstd at level 3 and the setup .exe with zlib (`tauri.conf.json`) instead of the bundler's defaults,
zstd at level 19 and LZMA, which each took about four minutes, for a slightly larger file.

The AppImage carries `src-tauri/linux/Schreibzeug.appdata.xml` as `usr/share/metainfo/Schreibzeug.appdata.xml`
(`bundle.linux.appimage.files`; the name follows the desktop entry). The AppImage catalog
([appimage.github.io](https://appimage.github.io/)) takes its description, screenshots and links from there, so update
it along with the README's features.

The catalog takes the icon named by the desktop entry's `Icon=` (`schreibzeug-desktop`) from a size folder under
`usr/share/icons`, which the bundler leaves out of the AppImage, so `bundle.linux.appimage.files` adds
`icons/128x128@2x.png` (256 × 256) as `usr/share/icons/hicolor/256x256/apps/schreibzeug-desktop.png`. Without it the
catalog falls back to `.DirIcon` and shows no icon, because a file whose name starts with a dot is not served.

### Patched Tauri CLI

Temporary, until Tauri fixes it ([#12](https://github.com/Speicherstadt/schreibzeug/issues/12)): the Tauri 3 alpha
bundler copies `libEGL.so` and `libGLESv2.so` from CEF into every Linux package, and CEF 154 no longer ships them, so
every Linux package fails.

On Linux, `apps/desktop/scripts/tauri.ts` therefore builds the Tauri CLI of the version in `package.json` from Tauri's
sources, with `apps/desktop/patches/*.patch` applied (once, into `src-tauri/target/patched-cli/`), and the desktop
package's scripts use it: `tauri` (`cd apps/desktop && bun run tauri …`; the root has no such script), `desktop:dev`
and `desktop:build` (the CI's `desktop` job and the nightly desktop build keep it in the cache of `main`, so a release
that runs on its tag and reads that cache finds it there instead of spending four minutes on it; all of them run on
Ubuntu 24.04, and the cache key names the runner image, because a CLI built on a newer Ubuntu needs a newer glibc);
Windows and macOS use the published CLI.

The script stops when a patch no longer applies to a new version: then check whether that release fixes the bug, and
remove the patch as described in `apps/desktop/patches/README.md`.

The builds are not signed yet. Windows SmartScreen shows “Unknown publisher” (“More info” → “Run anyway”). macOS
Gatekeeper refuses to open the app the first time; since macOS 15 (Sequoia), right-click → “Open” no longer gets past
it: try to open the app once and then allow it under “System Settings” → “Privacy & Security” → “Open Anyway”.

Linux packages need no signature.

## Opening a file

The app registers with the system as an editor for the formats Schreibzeug opens (`kindOf` in
`apps/web/src/lib/format.ts`): .docx, .doc, .rtf, .odt, .xlsx, .xls, .csv, .ods, .pptx, .ppt, .odp, .pdf, .md and .txt
(`bundle.fileAssociations` in `tauri.conf.json`, rank “Alternate”). That way it appears under “Open with” and can be
set as the default without pushing Word or LibreOffice aside.

Each association names its MIME type, because on Linux the package writes only that into the `.desktop` file; its
template (`src-tauri/linux/schreibzeug.desktop`) adds `%F` to `Exec`, otherwise the file manager does not pass the
file.

When the system opens a file with the app (double-click, “Open with”), the local server shows the file's folder, and
the window goes straight into the editor: macOS reports the file as `RunEvent::Opened`, Windows and Linux pass it as
an argument. The folder is remembered like a chosen one.

The app knows the address (`/edit/<id>`) without asking, because the ID of a file directly in the folder is the UUID
v5 of its name (`apps/local/src/ids.ts`, `src-tauri/src/opened.rs`). If the folder cannot be read, for example with an
attachment from Mail on macOS (protected container, “Operation not permitted”), the start page shows that as a
message.

The start page fetches the file that arrives before the start page has loaded itself (`take_opened`).
