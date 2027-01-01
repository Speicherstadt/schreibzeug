---
description: >-
  Develop Schreibzeug locally: requirements, commands and checks, the demo without a server,
  releases, dependency updates and the stack.
---

# Development { #development }

You need [Bun](https://bun.sh) 1.4 or newer and Linux x86_64. Preparing the editing engine
(`engine/scripts/prepare.ts`) downloads the pinned Euro-Office release, about 630 MB, unpacks it with `ar`, `tar -xJ`
and `unzip` (on Debian and Ubuntu: `binutils`, `xz-utils`, `unzip`) and runs its font generator, a Linux x86_64
binary.

`bun run dev` does this step first, so on macOS or Windows, work in a Linux VM or a container. The database is an
SQLite file; nothing else needs to be installed.

```bash
git clone https://github.com/Speicherstadt/schreibzeug && cd schreibzeug
bun install
bun run dev              # http://localhost:5173, with the API on http://localhost:3000
```

`bun run dev` first prepares the engine (`bun run engine:prepare`: downloads the pinned Euro-Office release and
generates its fonts; does nothing once it is up to date), then starts the server (data: `SCHREIBZEUG_DATA_DIR`) and
the web app together with `bun run --parallel dev:server dev:web` (not `bun run --filter`: that runs workspaces in the
order of their dependencies, and since `apps/web` depends on `apps/server`, it would wait for the server's
never-ending `dev` before starting Vite).

If Vite fails, the server is stopped too; a server that crashes waits for the next change under `bun --watch`, so Vite
keeps running. Ctrl+C stops both.

`bun run --parallel` pipes their output, so `dev` sets `FORCE_COLOR=1` when it runs in a terminal to keep the colors;
Vite's keyboard shortcuts (`h`, `r`, `o`, `q`) only work when it runs alone: `bun run dev:web` in one terminal,
`bun run dev:server` (or `bun run server`) in another.

The Vite server forwards `/api` (with WebSockets) and `/mcp` to the API server.

## Checks { #checks }

```bash
bun run engine:prepare   # once and after a change in engine/: build and E2E need the engine
bunx playwright install chromium   # once: Playwright's browser for the E2E tests
bun run lint             # Biome, then checks (file size, interface texts, cycles)
bun run typecheck        # tsc in every workspace
bun run i18n:check       # every interface text in German and English
bun run test             # Vitest on Bun: unit and integration tests (SQLite)
bun run test:e2e         # Playwright with the real engine: E2E and format fidelity
bun run build            # the web app
(cd website && bun install --frozen-lockfile && bun run build && bun run check:dist)  # this documentation
```

Some unit tests use Poppler (Debian and Ubuntu: `poppler-utils`): `pdfsig` compares the PDF
signatures, `pdftoppm` renders a signature drawn into a field, `pdftotext` and `pdffonts` read the audit
report; without them, these tests are
skipped locally, and the CI installs them.

`bun run build` and the E2E tests don't prepare the engine themselves, and the build silently leaves it out if
`engine/dist` is missing (`apps/web/engine-plugin.ts`): the app then builds but opens no document. Without
Playwright's own browser download you can use an installed Chromium:
`PLAYWRIGHT_CHROMIUM_PATH=/path/to/chrome bun run test:e2e`.

A spec that opens windows of its own (`openAs`, `browser.newContext()`) imports `test` from `e2e/test.ts`, which
closes them after every test; Playwright leaves them open. The CI (`.github/workflows/ci.yml`) runs all of this, the
E2E suite in eight shards, plus the Rust checks of the desktop app and a validation of the e-invoices against EN 16931
and PDF/A-3.

Draft pull requests and changes only to Markdown or `docs/` don't start it; “Ready for review” does. The Rust checks
only run in a pull request if it changes `apps/desktop/` or `ci.yml` (they need GTK from the runners' Ubuntu mirror,
which sometimes takes ten minutes); on `main` and before a release, always.

The specs of the main flows also run in Firefox and WebKit, every night on `main` (`browsers.yml`,
[its latest runs](https://github.com/Speicherstadt/schreibzeug/actions/workflows/browsers.yml?query=branch%3Amain)); a
failure there becomes an issue of its own, and the test is marked with
`test.fail(browserName === "<browser>", "#<issue>")` until it is fixed, so a fix shows as a failure too. Comparing
pictures (format fidelity, screenshots) stays with Chromium.

The installers themselves are built by `desktop.yml` every night on `main` and in a pull request that changes
`apps/desktop/`, `apps/local/` or that workflow, so a failing build on Windows, macOS or Linux shows before the tag;
before a release, its last run on `main` should be green.

`checks` ([firsttris/workflows](https://github.com/firsttris/workflows#checks), configured in `checks.json`) fails on
a source file over 400 lines that is not listed in `.checks/large-files.txt`; these older files are split in a
separate change. It also fails on a cycle of imports between modules (the folders under `packages/` and `apps/*/src/`)
and on a `let` outside tests that is not listed in `.checks/let.txt`.

Biome points out functions over 80 lines, and in a pull request the “PR-Regeln” workflow names a function that is new
or has grown past that, plus code without docs and a fix without a test
([Contributing](mitwirken.md#automatische-pruefungen)).

All scripts of the root `package.json`:

| Script | What it does |
|---|---|
| `dev` | Prepares the engine, then runs the server and the web app's dev server together |
| `server` | The server alone, restarting on changes |
| `engine:prepare` | The engine in `engine/dist` (`--force` to prepare it again) |
| `build` | The web app in `apps/web/dist`, with the prepared engine copied in |
| `build:demo` | The [demo](#the-demo) in `apps/web/dist-demo`, for GitHub Pages under `/demo/` |
| `preview` | The built web app on http://localhost:4173, with `/api` and `/mcp` forwarded as with `dev` |
| `typecheck`, `lint` | The interface texts compiled, then `tsc -b`; Biome, then `checks` |
| `i18n`, `i18n:check` | Compiles the interface texts (`apps/web/messages`) with Paraglide; the same, then the check that every text exists in German and English and none is in the code (a separate step in the CI) ([Interface texts](architecture.md#interface-texts)) |
| `format` | Biome with `--write`: fixes the formatting and whatever else it can |
| `test`, `test:watch` | Vitest once, with the check that every interface text exists in German and English; Vitest watching the files |
| `test:e2e` | Playwright, the projects `chromium` (the specs) and `fidelity`; a spec path after it runs only that spec |
| `test:browsers` | Playwright, the projects `firefox` and `webkit`: the specs of the main flows in those browsers (`otherBrowserSpecs` in `e2e/playwright.config.ts`); `bunx playwright install firefox webkit` once |
| `test:fidelity`, `fidelity:update` | Only the format fidelity project; the same, with new reference images |
| `screenshots` | The images in `docs/screenshots` (`e2e/screenshots.shot.ts`) |
| `test-files` | Rewrites the test documents in `test-files/` (`test-files/make.ts`) |

## The demo { #the-demo }

The [demo](https://schreibzeug.app/demo/) is the web app without a server: a separate
build (`bun run build:demo`, Vite mode `demo`, into `apps/web/dist-demo`) answers the app's
requests to `/api` in the page itself (`apps/web/src/demo/`). The engine runs in the browser
anyway; the server only stores the files and relays the editing sessions, and both run here in the
page:

- **The API** is the desktop app's local API (`apps/local` `createLocalApp`,
  [Desktop app](desktop.md#files-on-this-computer)) over files in memory (`src/demo/folder.ts`) instead of a folder on
  disk, with a gate that lets everyone in (the page is the server).

  So the app sees `/api/info` answer with `local` and leaves out what only a server has, as on the computer: accounts,
  sharing, versions, the trash, access tokens.
- **The editing session** is the server's own hub (`apps/server/src/collab/hub.ts`) behind the same route for
  collaboration. `src/demo/page-socket.ts` is the WebSocket between them: Hono's WebSocket helper on the API's side,
  what `joinSession` (`packages/editor-core/src/collab.ts`) expects from a browser WebSocket on the app's side.

  The editors open, save and autosave exactly as on a server.
- **Images** inserted into a document are shown from blob URLs
  (`src/demo/media.ts`): the engine loads them from an `<img>` in its frame, which no
  replaced `fetch` reaches.
- **Start:** `src/main.tsx` imports `src/demo/install.ts` before the first request. It fills the folder with test
  files (`test-files/angebot.docx`, `preise.xlsx`, `vortrag.pptx`, `notiz.md`, `formular.pdf`), replaces
  `window.fetch` and `window.WebSocket` for the requests to `/api` and gives the app the blob URLs for images.

  `import.meta.env.MODE === "demo"` is written out at every check, so that Vite leaves the demo out of every other
  build.
- **What it can't do:** The files are gone when the tab is reloaded; nobody else can
  join an editing session; uploads and new files live in the same memory.
- **Paths:** The routes come after the `#` (`createHashHistory`), since GitHub Pages has no fallback to `index.html`;
  the app, the engine (`engine-plugin.ts` `underBase`) and text recognition live under Vite's `base`, `/demo/` (a
  different one with `DEMO_BASE=/ bun run build:demo`).

  The build contains the whole engine, about 350 MB, of which the browser loads what it opens.
- **Publishing:** `docs.yml` builds it on every push to `main` with the engine from the CI's cache
  and puts it under `/demo/` in the site.
- **Tests:** `apps/web/src/demo/*.test.ts` (the folder, the API with its WebSocket),
  `e2e/demo.spec.ts` on the dev server in demo mode under the same path
  (`bunx vite --mode demo`).

## The documentation website { #documentation-website }

`docs/` is published as <https://schreibzeug.app/>, in English (three pages also in German, see below), one file per page (`docs/x.md`), built with
[Astro Starlight](https://starlight.astro.build/) from `website/` and the package
[`@speicherstadt/docs`](https://github.com/Speicherstadt/bausteine/tree/main/packages/docs). `website/` is not a
workspace: it has its own `package.json` and lockfile. The home page is the tour in pictures, `overview.md` the
overview.

Three pages are in German too, under `/de/`: `docs/de/index.md`, `overview.md` and `hosted.md`, with the same anchors.
Change them in the same pull request as the English page; changed text alone fails no check. Their pictures show the
German app ([Screenshots](architecture.md#screenshots)). Under `/de/`, every other page shows the
English text with a notice and a canonical link to the English page, so former German addresses keep working. Fonts come from the site itself, so it
loads nothing from Google Fonts or a CDN; the footer links the Impressum (legal notice) and privacy policy
(`website/src/footer.ts`).

```bash
cd website
bun install --frozen-lockfile
bun run dev         # preview while writing
bun run build && bun run typecheck && bun run check:dist
```

A new page in `docs/` needs a `description:` in its front matter and its entry in `website/src/nav.ts`.

## Database changes { #database-changes }

`bun run server` starts the server with reload; on startup it applies the migrations in `apps/server/drizzle`.
After a change to the schema, `bun run --filter @schreibzeug/server db:generate` writes the next migration.

Check the generated file, because drizzle-kit 0.31:

- **puts the expressions of an SQLite index in quotes** like column names; `nodes_name_per_parent` in `0000_init.sql` is corrected by hand.
- **leaves out `ON DELETE`** of a column added with a reference; `0008_version_authors.sql` has it added by hand.

## Releases { #releases }

The release is one click: **Actions → Bump version → Run workflow**, with `patch`, `minor` or `major` (or a
prerelease: `preminor` gives `v0.2.0-rc.1`, `prerelease` the next candidate, `patch` then `v0.2.0`). It raises the
version in `package.json`, `apps/desktop/package.json` and `apps/desktop/src-tauri/Cargo.toml` (with `Cargo.lock`),
commits “Release vX.Y.Z” to `main`, tags it and starts `release.yml` on the tag.

For a final version, not a release candidate, a second commit then sets `SCHREIBZEUG_VERSION` in
`deploy/.env.example`; it is not part of the tag, and it stays if the release fails afterwards.

`release.yml` skips the checks if `main`'s CI has already passed on the commit before the release commit (so after a
merge, wait for `main`'s CI, otherwise the release runs the checks again), and builds the Docker image and the desktop
app at the same time.

The image is published as soon as the checks pass, a few minutes after the tag, without waiting for the installers
(about a quarter of an hour); the GitHub release with the installers attached follows once both are there. A failed
installer build leaves the image published and creates no GitHub release.

The shared workflows come from [firsttris/workflows](https://github.com/firsttris/workflows) (`bump-version.yml`,
`tested-on-main.yml`, `docker-release.yml`, `github-release.yml`).

`CHANGELOG.md` collects what is not released yet under `## Unreleased` ([Contributing](mitwirken.md)). The release
does not wait for the changelog and does not change it.

After a final version, whoever released it opens a pull request that renames that heading to `## X.Y.Z – <date>`,
starts a new `## Unreleased` above it and adds what pull requests without an entry brought, such as updates from bots;
entries merged after the tag stay under `Unreleased`.

A version without a change for users says so in one line, and so does a tag that published nothing. A release
candidate gets no section of its own.

| Workflow | What it does |
|---|---|
| `bump.yml` | **Actions → Bump version**: the next version, its tag, the release on it and `deploy/.env.example` |
| `release.yml` | On a tag `vX.Y.Z`: the checks (unless `main` has run them), the desktop app, the Docker image (`docker/Dockerfile`, amd64 and arm64) and the GitHub release |
| `desktop.yml` | **Actions → Desktop app** builds the desktop app for Windows, macOS and Linux, unsigned for now; also every night on `main` and in pull requests (see [Checks](#checks)), and in every release (the only run that publishes them) |
| `browsers.yml` | **Actions → Browsers** runs the specs of the main flows in Firefox and WebKit; every night on `main` and in a pull request that changes the workflow (see [Checks](#checks)) |
| `screenshots.yml` | **Actions → Update screenshots** takes the images for the README and the documentation as well as the references for format fidelity; also after each successful release, if something that shapes the look changed since the last images ([Screenshots](architecture.md#screenshots)), and then `docs.yml` publishes them |
| `engine-pin.yml` | On a Renovate branch that moves the engine or the converter forward: sets `asset` and `sha256` of the new release in `engine/engine.json` and starts the CI on that commit |
| `docs.yml` | Publishes this documentation and the [demo](#the-demo) on every push to `main` to GitHub Pages (a pull request that changes `docs/` or `website/` only builds and checks the documentation): see [The documentation website](#documentation-website) |

## Dependency updates { #dependency-updates }

[Renovate](https://github.com/apps/renovate) (`.github/renovate.json5`) opens a pull request for
every new release of what Schreibzeug builds on and lists what is open in the
“Dependency Dashboard” issue. None of them merges itself:

| Pull request | What it moves |
|---|---|
| Euro-Office engine | the engine's `version` in `engine/engine.json` (releases of the Euro-Office Document Server; release candidates are left out); `engine-pin.yml` adds `asset` and `sha256`. Like every engine update, it only passes if the format fidelity screenshots stay the same |
| x2t converter | `converter.version` in `engine/engine.json` (cryptpad/onlyoffice-x2t-wasm), the same way |
| Tauri | the Tauri 3 alphas of `apps/desktop` (crates and npm packages together); `scripts/tauri.ts` aborts if the CLI patch no longer fits ([Patched Tauri CLI](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/desktop-internals.md#patched-tauri-cli)) |
| Bun | the Bun images in `docker/Dockerfile`, `BUN_VERSION` in the workflows and `@types/bun` |
| Caddy | the reverse proxy in `deploy/compose.yaml` |
| Mustang CLI | the validator of the `einvoice` job in `ci.yml`; Renovate cannot update its SHA-256 (see below) |
| KoSIT validator and XRechnung configuration | `KOSIT_VALIDATOR` and `KOSIT_XRECHNUNG` of the same job, together; Renovate cannot update their SHA-256 (see below) |

The `einvoice` job checks `mustang.jar` against a fixed SHA-256 before it runs it. Maven Central publishes no SHA-256
(only `.md5` and `.sha1`), so Renovate cannot update the value. In the Renovate pull request, download the new JAR,
check its `sha1sum` against the `.sha1` file next to it on Maven Central, and put its `sha256sum` in the "Mustang-CLI"
step of `ci.yml`.

The job fails until then; that is the point of the check.

The `einvoice` job also checks the KoSIT JAR and configuration against fixed SHA-256 values. KoSIT's GitHub releases
show the SHA-256 next to each file: in the Renovate pull request, put the new values in the "KoSIT validator" step of
`ci.yml`. The configuration's file name also holds the XRechnung version, which is changed by hand.

Everything else (the remaining packages, the actions, the images) comes with the shared settings of
[firsttris/workflows](https://github.com/firsttris/workflows#renovate-in-every-project): minor and
patch updates on the 1st of the month in one pull request that Renovate merges itself when the CI
is green, major updates only when they are ticked in the Dependency Dashboard, security fixes
right away.

## Stack { #stack }

A React SPA with TanStack Router and Query, Tailwind and components in the style of shadcn (`apps/web`); Euro-Office
`sdkjs` as the editing engine, driven only from `packages/editor-core`; a Bun server with Hono, Drizzle and SQLite
(`apps/server`); Tauri 3 (alpha) for the desktop app (`apps/desktop`).

Why it is built this way: [Architecture](architecture.md); how the interface talks to the engine:
[The editing engine](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/engine.md).
