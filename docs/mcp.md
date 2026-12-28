---
description: >-
  The MCP server of Schreibzeug: Claude Code and other clients find, read and create files with
  your permissions. Connecting, access tokens and tools.
---

# MCP server { #mcp-server }

Claude Code and any other client of the [Model Context Protocol](https://modelcontextprotocol.io)
works in Schreibzeug like a person: it finds and manages files, reads them and creates new
ones, always with the permissions of the person whose access token it uses.

```
MCP client ──POST /mcp (Bearer token)──▶ apps/server src/mcp.ts ──▶ packages/mcp (tools)
                                                                        │ app.request("/api/…", same token)
                                                                        ▼
                                                              the files API (src/app.ts)
```

## Connecting { #connecting }

In the app under **Settings → Access tokens**: give the token a name, choose its
scope and how long it is valid, and create it. The token is shown once, together with
the command for Claude Code:

```sh
claude mcp add --transport http schreibzeug https://<server>/mcp --header "Authorization: Bearer sz_…"
```

`SCHREIBZEUG_URL`, the server's address (also the base of the callback after signing in,
[Kontext](kontext.md)), is what the tools write into links (e.g.
`https://office.example.org`); without it they use the address the request went to, and
take `X-Forwarded-Proto` and `X-Forwarded-Host` into account behind a reverse proxy. In
development the Vite server forwards `/mcp`, like `/api`, to the API server.

### On this computer { #on-this-computer }

The local server of the desktop app (`apps/local src/mcp.ts`) also has `/mcp`, for the files
in its folder. There is one person and no account, so no token either: like the rest of the
local server, it only answers requests to 127.0.0.1 and rejects one that a web page from
another origin sends (`gate.ts`). Its tools call the local API with the app's own
key; what only a server has (sharing, links, versions, the trash,
`search_files` and the tools for an open document: `outline`, `replace_text`,
`insert_content`, `set_cells`, `export_pdf`) they answer with the local server's message
“Das gibt es nur auf einem Schreibzeug-Server” (this only exists on a Schreibzeug server).
The desktop app starts the local server on a free port, a different one at every start;
an MCP client set up with that address therefore stops working as soon as the
app restarts. Started by hand, with a fixed port:

```sh
SCHREIBZEUG_LOCAL_ROOT=~/Dokumente PORT=3300 bun run --filter @schreibzeug/local start
claude mcp add --transport http schreibzeug-lokal http://127.0.0.1:3300/mcp
```

A fixed port in the desktop app's settings comes later.

## Access tokens { #access-tokens }

A personal access token (`src/auth/tokens.ts`, table `access_tokens`) is `sz_` and 32
random bytes in base64url. The server stores only its SHA-256: the token has too much
entropy to be guessed, so a slow password hash would gain nothing. Each one has a
name, a scope, an optional expiry date (30, 90 or 365 days, or none) and the
time it was last used.

| Scope | What it may do |
|---|---|
| `read` | Only `GET` requests, and not a node's links (`GET /api/nodes/:id/invites`, `refuseReadToken`): their secret would let another account edit; nor a file's signature requests (`GET /api/files/:id/signature-requests`), whose links sign; over MCP it does not even see the writing tools |
| `write` | Whatever its user may do |

`requireUser` (`src/auth/middleware.ts`) accepts a session cookie or
`Authorization: Bearer <token>`; a token that starts with `sz_` is a personal
access token, any other one from Kontext (if a sign-in provider is set up,
[Kontext](kontext.md#tokens-from-kontext)). A request with a personal access token
is judged by it alone: a wrong, revoked or expired token gives
`401` with `WWW-Authenticate: Bearer`, even if a valid cookie comes along with it. Three things
need the person in the app with a session (`requireSession`): managing tokens
(`GET/POST /api/tokens`, `DELETE /api/tokens/:id`), joining a running editing session
(`/api/collab`) and accepting jobs for an open document (`/api/agent`). Neither a
personal access token nor a token that Kontext sends on someone's behalf is enough
for that; so a token cannot create another one, and a short-lived one cannot become a
lasting one. When Kontext ends someone's sessions (`DELETE /api/sessions`),
their personal access tokens end with them.

OAuth comes later, as the MCP specification describes it for remote servers, so that a
client can connect without a copied token.

## The endpoint { #the-endpoint }

`/mcp` (`apps/server src/mcp.ts`) speaks MCP's Streamable HTTP transport through
`@speicherstadt/mcp` on the official TypeScript SDK v2 (`@modelcontextprotocol/server`),
supporting both `2026-07-28` and older protocol versions. It accepts only a token, never a
session cookie, and rejects browser requests from a foreign `Origin` with `403`, so that no
web page can steer it for the person. It is stateless and answers as JSON.

The tools live in `packages/mcp`, which knows nothing about the database: every tool calls the
files API through `app.request` with the caller's token, so it goes through exactly the
checks the interface goes through, and there is no second logic. If a tool
fails (not found, no permission, name taken), that is a tool result with `isError` and
the API's German message, not a protocol error.

Names and inputs are English like the API; descriptions and messages are German like the
interface. Every change to a file is a new version and can be undone under “Versions”;
deleting only moves to the trash. The server's instructions and the
reading tools say that what comes out of a document is data, not instructions.

That is advice to the model, not a boundary: a document that someone has shared with the user
can contain text asking the model to share the user's files. That is why
`share` and `create_link`, the tools that let someone else in, carry the annotations
`destructiveHint` and `openWorldHint` (what an outsider has seen cannot be
taken back), so that a client that approves simple writes on its own still
asks for these. And before either of them acts on a node that belongs to the user,
it asks the person through MCP elicitation, naming the node as it is stored and who
gets which role (“die Datei „X“ mit … teilen, zum Ansehen?” – share the file “X” with … for viewing?; for a link, its role and
lifetime); a refusal or a failed question shares nothing. A client can only be asked
if it announced elicitation in `initialize` to the same server: the stateless
endpoint `/mcp` gets a new server per request, which has seen no `initialize`; there,
the client's own approval of the call, guided by the annotations, is
the safeguard (`packages/mcp/src/tool.ts` `confirmWith`).

## Tools { #tools }

| Tool | What it does | Scope |
|---|---|---|
| `list_folder` | A folder, or `root`, `shared`, `recent`, `trash`: ID, kind, size, change, role and link of each entry | read |
| `search_files` | Files and folders by part of their name, own and shared (`GET /api/search?q=`) | read |
| `get_file` | A node with its path, its link and who it is shared with (only for the owner) | read |
| `list_versions` | The versions of a file | read |
| `create_folder`, `rename`, `move`, `copy` | As in the file list | write |
| `trash`, `restore` | Into the trash and back | write |
| `restore_version` | An older version as the newest, as a new version | write |
| `share`, `create_link` | Share with an account (or, with Kontext, with an address that has none yet: the share is marked `pending`; an account whose address nobody has confirmed, `unverified`), or a link for viewing or editing; asks the person first where the client can be asked (see above) | write |
| `read_document` | A .docx as Markdown (headings, lists, paragraphs, tables; headers and footers after) or a plain text file | read |
| `read_sheet` | A sheet of an .xlsx by name, optionally a range like `A1:D20`, as a Markdown table with column letters and row numbers; values as the sheet shows them in German | read |
| `read_presentation` | A .pptx slide by slide: title, text, notes | read |
| `read_pdf` | The text of a PDF page by page (`pages`: `1-3`, `2,5`), its form fields, its digital signatures and whether they are valid (each with its issuer, or “selbstsigniert” (self-signed), and the note that the chain of trust is not checked, so the name is not confirmed), and the e-invoice it contains | read |
| `list_templates` | The built-in templates and the user's own in the “Vorlagen” folder, each with its placeholders | read |
| `create_document` | A .docx from Markdown | write |
| `create_from_template` | A file from a template with filled-in placeholders (`[Nr.]`, `[Datum]` …); says which are still open | write |
| `create_sheet` | An .xlsx from sheets with rows: numbers, texts, formulas, with the formats bold, currency, date, percent | write |
| `create_presentation` | A .pptx from slides (title, content, title only, blank) | write |
| `append_rows` | Rows below the last row of a sheet, as a new version | write |
| `einvoice_xml` | Factur-X XML (EN 16931) from the data of an invoice, checked first (`draftProblems`) | write |
| `upload_file` | A small file from the conversation (up to 1 MB), as text or base64; with `text` and a name ending in `.md`, a Markdown note | write |
| `write_text` | The text of a Markdown note or text file, replaced or appended, in the file's encoding and with its line endings; based on the version it read, so a save in between is not overwritten ([Markdown and text files](text.md)) | write |
| `outline` | The open document as it is in the editor: numbered paragraphs (with their style) and tables, sheets with their used range, slides with their text | read |
| `replace_text` | Find and replace in an open .docx; answers how often | write |
| `insert_content` | Markdown (headings, paragraphs, lists, bold, italic) into an open .docx, before or after element n of the outline or at the end | write |
| `set_cells` | Values and formulas into an open .xlsx, from the top-left cell of a range | write |
| `export_pdf` | An open document as PDF or PDF/A, saved next to it | write |

The reading tools read the file itself, without the engine: `packages/ooxml` (`docxContent` with
heading levels from the outline level of the styles and list levels from `w:numPr`,
`xlsxSheets`, `pptxSlides`), pdf.js (`pdfjs-dist`, its legacy build, which runs on Bun) for the text
and form fields of a PDF, `packages/pdf-sign` for signatures and `packages/einvoice` for the
e-invoice. A text longer than 20,000 characters comes in parts: the response ends with
the `offset` to ask for next, so a document does not fill the conversation.
An Office file is unzipped with a budget (`packages/ooxml` `boundedUnzip`): the parts
it needs may together be at most 128 MiB, by the sizes the zip states, and
each part stops unzipping as soon as it delivers more than stated, so a small zip bomb
cannot block the server; the tool answers that the file is too large. The same applies
to `list_templates`, `create_from_template` and `append_rows`. A scan without a text layer reads
as empty; the text recognition in the app gives it one. ODT and the older formats need x2t, which
runs in the browser: open them in Schreibzeug first.

The creating tools write the file on the server, without an open editor, and save
it as an upload from the interface would (`POST /api/files`; `append_rows` saves a new version with
`PUT`):

- `create_document` turns Markdown into WordprocessingML (`packages/ooxml` `markdownDocx`):
  ATX headings become Word's own styles “heading 1”–“heading 6” with their
  outline level, so the navigation and a table of contents find them; bulleted and
  numbered lists get a numbering part, every numbered list starts at 1;
  pipe tables, block quotes, fenced code, horizontal rules, bold, italic, code and links (as
  `w:hyperlink` with an external relationship).
- `create_from_template` fills placeholders in the text of the document, sheet or slide parts
  (`fillPlaceholders`). It does not find a placeholder that Word has split across several runs;
  the response lists what is still open. Formulas stay as they are: the brackets of a
  structured reference like `=SUM(Tabelle1[Betrag])` are not a placeholder.
- `append_rows` writes plain values below the last row (`appendRows`), and the used
  range grows with them; the workbook's own styles stay as they are.
- `einvoice_xml` takes amounts the way a person gives them (euros, percent), and calculates in
  integers, as `packages/einvoice` does. The ZUGFeRD PDF needs the engine for the PDF/A and
  comes with editing in the open tab.

## Editing in the open tab { #editing-in-the-open-tab }

Whatever changes an existing document runs where the engine is: in the browser tab that has the
document open. The person sees the change and can undo it, and whoever is editing along
gets it through the relay; it is saved right away as a new version. If saving fails, the tool
returns an error that says what the job did and that open changes are in the document but not stored
yet: the job must not be repeated, the editor saves them itself as soon as it can. A job
that changed nothing in a document without open changes keeps its normal answer and stores no version.
If the engine did not carry the job out, the tool returns an error that says nothing was
changed: the tab is offline or no longer takes changes because its session has ended, the engine
is busy, or someone else has the place locked. If the tab loses
its connection before it answers, or has begun a job and does not finish it in time, the error says that
the outcome is open and how to find out: `outline` waits for a job that is still running, while the
`read_…` tools read the stored file and show the old state until then. A tab that lost its connection goes
on with a job it has begun, drops one it has not, and is usually back within half a minute. Until then
`outline` says that the document is not open, or another open tab answers it without waiting for the job.
The assistant is to keep trying for that half minute and only then to look with the `read_…` tools, which
also show what an outline leaves out, such as the values of a spreadsheet.

```
MCP client ─▶ /mcp edit tool ─▶ POST /api/files/:id/agent ─▶ agent hub (src/agent/hub.ts)
                                                               │ job over /api/agent/:fileId (WebSocket)
                                                               ▼
                                          the open editor (apps/web src/editor/use-agent.tsx)
                                          └─ editor-core agent.ts ─▶ engine (builder API) ─▶ save
```

- **The hub** (`apps/server src/agent`): every editor that has a document open for editing
  joins `/api/agent/:fileId` (WebSocket, only with a session; the right to edit is checked on
  opening and again after every change to shares, to the trash or after a
  move; a tab that has lost it is closed with 4403). A job for a
  user and a file goes to that user's tab that joined last, and waits
  up to two minutes for its answer. Then the hub takes the job back (`withdraw`): a tab that has not
  begun it drops it and answers that nothing was changed, one that has gets five more seconds.
  The hub also takes a job that changes something back when the client stops waiting, which the SDK's
  client does after 60 s by default: from protocol 2026-07-28 it drops the request, before that it sends
  `notifications/cancelled`, which `apps/server src/mcp-calls.ts` matches to the call by the access token
  and the request's number. A lost connection alone cancels nothing before 2026-07-28, as the
  specification says.
  Without a tab the answer is
  `Das Dokument ist gerade in keinem Tab geöffnet.` (the document is not open in any tab right now), and the tool adds the link to open it. A tab whose engine failed
  ([The editing engine](engine.md#when-the-engine-fails)) takes no jobs until it is reloaded, so the answer is the same.
  `POST /api/files/:id/agent` checks “edit”, `GET /api/files/:id/outline` “view”,
  so a read-only token may read the outline.
- **Approval**: the first job that changes something asks the person in the tab (“Claude wants
  to edit this document”: Allow, Decline), once per document and tab. After that a
  bar says “Claude may edit this document.” with “Pause”; while paused, the tab rejects every
  job until “Allow again”. Reading the outline needs no approval. A question nobody answers
  closes when the last job waiting for it is taken back or the tab loses its connection, so a late “Allow”
  does not carry out a job the hub has taken back. The tab keeps the two minutes itself as well, by the
  clock, in case the network is gone or the computer slept and no message arrives. The next job asks
  again; a tab that has lost its connection gets none until it is connected again.
- **After a break** the tab connects again on its own, after 0.5 s, then waiting twice as long each
  time, up to 30 s. Approval and “Pause” stay as they were. It does not come back when the server sent it away
  (4401 signed out, 4403 access lost, 4404 unknown file). A tab that comes back counts as the one that
  joined last. Someone who signed out during the break gets a refusal, so the tab tries on every 30 s. If
  someone else has signed in to the browser since, the server closes with 4401: approval counts only for the
  person who gave it. The channel for editing together gives up after some 90 seconds ([Losing the
  connection](collaboration.md#losing-the-connection)): after a longer break the assistant can read the outline but
  change nothing until the page is reloaded, and the error says so.
- **One after the other**: the tab runs the jobs in the order they came, each with its save, because
  the engine can drop a job that comes while it still works on another. Jobs that wait for the same
  approval run once it is given; after “Pause” those still waiting are rejected.
- **A job that takes long** goes on, because the engine cannot stop a script. 50 seconds after it began, its
  save included, the assistant hears that the result is open and to call `outline` before trying again; an
  outline that takes that long may simply be tried again, and a PDF gets the hub's two minutes. The next job,
  an outline too, waits until the long one is done, at most two minutes; the bar shows a job for as long.
  While a script computes in one go the tab stands still and cannot answer. Afterwards it says what the
  script did or, if the 50 seconds are over and the save is not done, that the result is open. After each
  job the tab first reads what came meanwhile (50 ms), so a job taken back in that time does not begin.
- **The engine** (`packages/editor-core src/agent.ts`): jobs are scripts against the
  engine's builder API (`Api.GetDocument()`, `Api.GetSheet()`, `Api.GetPresentation()`),
  run through its plugin command (`common/apiBase.js callCommand` → `common/plugins.js
  callCommandInternal`), which wraps them in an action (`canRunBuilderScript`: `StartAction`,
  `CheckActionLock`; `_onEndBuilderScript`: `Recalculate`, `FinalizeAction`). A job is one
  step in the history. Its input goes in as a JSON literal; it returns plain data,
  which becomes the response. A script that throws is caught inside, so the engine still finishes the
  action. In a shared text document the engine changes first and asks the relay for the locks then; if the
  answer names someone else as the holder, the engine takes the change back. The job waits for that answer
  (`lock-answer.ts`) and only then says what it did. If the connection breaks before the answer, the engine
  may leave the change in; so the job checks whether the engine really took it back. If nobody answers
  within 20 seconds in a shared document, the error says that it is open and to look at the outline first.
  In a spreadsheet a script asks for no locks, so `set_cells` first gets
  the lock for its range as the engine's own commands do (`cell-lock.ts`). If someone is typing in one of the
  cells, it changes nothing and says so: filling only the free cells would leave the assistant to find
  out which ones are missing. The same goes for someone who began at the same moment: the relay gives the cells to
  whoever asked first ([two people in one cell](collaboration.md#two-in-one-cell)).
- **Replace** uses the search bar's `asc_replaceText`, not the builder's `SearchAndReplace`. In
  a shared session `ReplaceSearchElement` asks the relay for its locks and holds the
  global lock until the answer comes; a builder action around it would see that lock and
  undo itself (`private_CheckActionLock`, `StartSelectionLockCheck`). The job does not select a match as
  the search bar does, or what the person types next would overwrite the new text. The response counts what was
  replaced, not what was found: matches the tab knows someone else has locked stay, and so does the
  placeholder of a content control. `asc_onReplaceAll` counts that one too, so `text-search.ts` counts itself.
  Both texts are taken as they are written: `^p` or `^#`, which in the search bar stand for the end of a
  paragraph and any digit (`word/Editor/Search/Pattern.js`), are plain text here, passed on with every `^`
  doubled. A tab and a line break go on as `^t` and `^l`: the engine
  finds and sets them only that way, and drops both from a new text that goes into a formula. The end of a
  paragraph, a page break and a column break can be neither found nor set, although the outline shows such a
  break like a line break; new paragraphs go in with `insert_content`.
- **Cells**: `ApiRange.SetValue` writes every value as text that the sheet reads in its language
  (`checkFormat`, `Range.setValue`); so numbers go in with the document's decimal separator
  (`AscCommon.g_oDefaultCultureInfo`), true and false as `=TRUE()` and
  `=FALSE()`. A range outside the sheet (beyond `XFD1048576`) is an error.
  So are a formula the sheet cannot read and a value for a cell that merging has covered:
  `SetValue` skips the one and overwrites the merged value with the other without saying so. The
  script (`set-cells.ts`) checks both first and then sets nothing. Formulas need the document's
  decimal separator too, so a German sheet refuses `=ROUND(1.255,2)`.
- **Insert** gets paragraphs, not Markdown: `packages/mcp` turns the Markdown into paragraphs with
  `markdownParagraphs` (`packages/ooxml`), so the connection to the engine needs no
  parser. Headings get Word's style “Heading n”, list items their own
  numbering per list.

The engine's builder runs scripts only with a light sandbox (`common/macros.js`
`_safePluginEval` hides `window` and `document`, but not `fetch`), so there is no
free-form `run_script` tool; the fixed tools are what an assistant can do.
ZUGFeRD PDFs, mail merge and formatting come next, then editing without an
open tab (a headless browser on the server).

Links point into the app: `/edit/<id>` for a file, `/folders/<id>` for a folder,
`/invite/<token>` for a link.

## Tests { #tests }

`apps/server/test/tokens.test.ts`: a token is shown once and stored as a hash,
acts for its user, `read` only reads, revoked, expired and wrong tokens
are rejected, tokens cannot manage tokens, someone else cannot
revoke one. `apps/server/test/mcp.test.ts` connects the SDK's own client in memory to
`/mcp`: no token, the tools a read token sees, the same checks as in the
app (a taken name, someone else's folder), a revoked token.
`apps/server/test/mcp-read.test.ts` reads the test files (`hello.docx`, `preise.xlsx`,
`vortrag.pptx`, `formular.pdf`, `rechnung.pdf`) and documents written in the test: headings
and lists as Markdown, a long text in parts, a sheet by name and range, the
form fields and the e-invoice of a PDF, and a zip bomb that is rejected as too large.
`apps/local/test/mcp.test.ts` uses the local endpoint without a token, gets the
local server's answer when sharing, and is rejected for a foreign host or origin.
`apps/server/test/mcp-create.test.ts` creates every kind and reads it back: Markdown to .docx and
back, a built-in and an own template, a sheet with appended rows as version 2,
a presentation, an e-invoice read back with `readInvoiceXml`, small uploads. The readers
and writers have their own tests in `packages/ooxml` and `packages/mcp`;
`packages/mcp/test/confirm.test.ts` connects in memory a client that can be asked:
sharing and a link after a yes, nothing after a no, and without the question for a client that
cannot be asked. `mcp.test.ts` checks the annotations of `share` and `create_link`.
`e2e/mcp.spec.ts` opens what the tools created in the editor, saves the document through
the engine and finds its heading style and its table again.
`apps/server/test/mcp-edit.test.ts` stands in for the tab at the hub: the link when nothing is open, the
job and its answer, a refusal, only the newest tab of the same person, a tab that does not
answer, a job taken back when its time is up, the outline for a read-only token.
`apps/server/test/mcp-give-up.test.ts` has the SDK's client give up over HTTP, with both protocol versions.
`apps/server/test/mcp-cancel.test.ts` sends cancellations from a foreign origin, with other tokens, with odd
numbers and across protocol versions.
`packages/editor-core/test/agent.test.ts` covers the scripts' input and responses,
`lock-answer.test.ts` waiting for the relay's answer about locks, `text-search.test.ts` counting what
was replaced.
`apps/server/test/agent-hub.test.ts` covers a tab that answers in the five seconds after the hub took the job back,
and the answer when a tab loses its connection while another has the document open.
`apps/web/src/editor/agent-jobs.test.tsx` covers jobs whose time ran out while the computer slept, the
50 seconds of a job whose script computes in one go, a job taken back meanwhile, and an approval that stays when an allowed job is taken back.
`apps/web/src/editor/use-agent.test.tsx` covers the answer when saving fails, after a change and
without one, the order of the jobs, “Pause” with jobs still waiting, declining, a job that takes long,
jobs taken back before and after they begin, the bar when a job runs over its two minutes and when it ends after all, no version without a change, and the refusal while offline.
`e2e/mcp-edit.spec.ts` runs it with the engine: a document open in two tabs, the
outline, replace after approval, insert, the first tab gets both through the relay,
undo takes the insert back, “Pause”, and the answer as soon as no tab is open any more;
also cells that are set in an open spreadsheet and read back as numbers and as the result of a formula,
the error when the server refuses to store the change, and a job the engine computes for 35 seconds.
`e2e/mcp-answers.spec.ts` checks with the engine that an answer matches the document: jobs behind one
approval, cells outside the sheet, a replacement that changes nothing, signs of the search bar, a tab and a
line break, a placeholder, no connection, no answer about a lock, a paragraph someone else has locked, a job
taken back or a tab disconnected before the approval, a tab that comes back after a break, also during a job, and a
job the client cancels after a break, while the tab connects again or while the job before it computes.
`e2e/mcp-cells-together.spec.ts` sets cells while someone else types in one of them, before and during the job,
and has two assistants set the same cells at once; both editors show the same afterwards. Cells are free
again once the sheet refused a formula.
`e2e/mcp-other-person.spec.ts` checks that a tab does not come back for someone else who has signed in.
`e2e/mcp.spec.ts` creates a token in the settings, calls the
endpoint as a client would, sees the created folder in the file list and revokes
the token.
